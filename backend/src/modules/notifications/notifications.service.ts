// =========================================================================
// DỊCH VỤ QUẢN LÝ THÔNG BÁO TÒA NHÀ & TRẠNG THÁI ĐÃ ĐỌC (PROMPT 8/10)
//   - Nguồn dữ liệu có thẩm quyền về audience & read state: PostgreSQL
//   - Dùng chung notification-audience.policy.ts với Activity & Socket.IO
//   - Đồng bộ realtime notification:read / notification:read-all qua user:<id>
// =========================================================================

import {
  NotificationAudienceType,
  NotificationPriority,
  NotificationTargetScope,
  PrismaClient,
  Role,
  StaffDepartment,
} from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { AuthUser } from '../../common/types/auth';
import { hasRequestPermission } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import {
  buildNotificationAudienceWhere,
  canPrincipalReceiveNotification,
  NotificationAudiencePrincipal,
  normalizeAudienceEntries,
  RESERVED_ROOM_NUMBERS,
  validateNotificationTargetPath,
} from './notification-audience.policy';
import {
  emitNewNotification,
  emitNotificationReadAllSync,
  emitNotificationReadSync,
  NotificationPayload,
} from './notifications.socket';
import { getRecentActivityForUser } from './activity.service';

export interface CreateNotificationParams {
  title: string;
  content: string;
  targetScope?: NotificationTargetScope;
  targetRoom?: string | null;
  targetRoomId?: number | null;
  targetDepartment?: StaffDepartment | null;
  targetRole?: Role | null;
  targetUserId?: number | null;
  audiences?: ReturnType<typeof normalizeAudienceEntries>;
  priority?: NotificationPriority;
  entityType?: string | null;
  entityId?: string | null;
  targetPath?: string | null;
  authorId: number;
}

export interface GetNotificationsParams {
  user: AuthUser;
  page?: number;
  limit?: number;
  targetRoom?: string;
  targetScope?: NotificationTargetScope;
  priority?: NotificationPriority;
  readStatus?: 'all' | 'read' | 'unread';
  entityType?: string;
  view?: 'inbox' | 'managed';
}

async function resolvePrincipalFromDb(
  user: AuthUser,
  prisma: PrismaClient
): Promise<NotificationAudiencePrincipal> {
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      id: true,
      role: true,
      department: true,
      roomId: true,
      isActive: true,
      isApproved: true,
    },
  });
  if (!dbUser || !dbUser.isActive) {
    const error: any = new Error('Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.');
    error.statusCode = 403;
    throw error;
  }
  if (dbUser.role === Role.RESIDENT && !dbUser.isApproved) {
    const error: any = new Error('Tài khoản cư dân không hợp lệ hoặc chưa được phê duyệt.');
    error.statusCode = 403;
    throw error;
  }
  return dbUser;
}

/**
 * Ghi nhận bản ghi NotificationRead một cách nguyên tử & an toàn khi chạy đồng thời (dual-tab).
 * Sử dụng createMany({ skipDuplicates: true }) -> INSERT ... ON CONFLICT DO NOTHING trên PostgreSQL
 * để tránh lỗi P2002 mà Prisma upsert() có thể gặp khi update rỗng dưới concurrency.
 */
async function ensureNotificationReadRow(
  prisma: PrismaClient,
  target: { userId: number; notificationId: number } | { userId: number; activityKey: string }
): Promise<{ readAt: Date }> {
  const now = new Date();
  await prisma.notificationRead.createMany({
    data: [{ ...target, readAt: now }],
    skipDuplicates: true,
  });

  const existing =
    'notificationId' in target
      ? await prisma.notificationRead.findUnique({
          where: {
            userId_notificationId: {
              userId: target.userId,
              notificationId: target.notificationId,
            },
          },
          select: { readAt: true },
        })
      : await prisma.notificationRead.findUnique({
          where: {
            userId_activityKey: {
              userId: target.userId,
              activityKey: target.activityKey,
            },
          },
          select: { readAt: true },
        });

  return { readAt: existing?.readAt ?? now };
}

export class NotificationService {
  /**
   * Tạo thông báo mới theo targetScope chuẩn hóa và phát sự kiện realtime
   */
  static async createNotification(
    params: CreateNotificationParams,
    prisma: PrismaClient = defaultPrisma
  ) {
    const {
      title,
      content,
      targetRoom,
      targetRoomId: rawRoomId = null,
      targetDepartment = null,
      targetRole = null,
      targetUserId = null,
      audiences = [],
      priority = NotificationPriority.NORMAL,
      entityType = 'Notification',
      entityId = null,
      targetPath = null,
      authorId,
    } = params;

    if (targetRoom && RESERVED_ROOM_NUMBERS.has(targetRoom.trim().toUpperCase())) {
      const error: any = new Error(
        `Không chấp nhận mã đích cũ [${targetRoom}]. Vui lòng dùng targetScope chuẩn hóa.`
      );
      error.statusCode = 400;
      throw error;
    }

    const pathCheck = validateNotificationTargetPath(targetPath);
    if (!pathCheck.isValid) {
      const error: any = new Error(pathCheck.error || 'targetPath không hợp lệ.');
      error.statusCode = 400;
      throw error;
    }

    const scope: NotificationTargetScope =
      params.targetScope ||
      (rawRoomId || targetRoom ? NotificationTargetScope.ROOM : NotificationTargetScope.BUILDING);

    let resolvedRoomId: number | null = null;
    let resolvedRoomNumber: string | null = null;

    if (scope === NotificationTargetScope.ROOM) {
      const room = rawRoomId
        ? await prisma.room.findUnique({ where: { id: rawRoomId }, select: { id: true, roomNumber: true } })
        : targetRoom
          ? await prisma.room.findUnique({ where: { roomNumber: targetRoom }, select: { id: true, roomNumber: true } })
          : null;
      if (!room) {
        const error: any = new Error(
          `Căn hộ đích [${targetRoom || rawRoomId}] không tồn tại trong hệ thống tòa nhà.`
        );
        error.statusCode = 400;
        throw error;
      }
      resolvedRoomId = room.id;
      resolvedRoomNumber = room.roomNumber;
    }

    if (scope === NotificationTargetScope.USER) {
      const recipient = targetUserId
        ? await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, isActive: true } })
        : null;
      if (!recipient || !recipient.isActive) {
        const error: any = new Error('Người nhận (targetUserId) không tồn tại hoặc đã bị vô hiệu hóa.');
        error.statusCode = 400;
        throw error;
      }
    }

    if (scope === NotificationTargetScope.ROLE && targetRole === Role.BQT) {
      const error: any = new Error('Không thể tạo thông báo nhắm tới vai trò BQT đã ngừng hoạt động.');
      error.statusCode = 400;
      throw error;
    }

    if (scope === NotificationTargetScope.MULTI) {
      if (!audiences || audiences.length === 0) {
        const error: any = new Error('Thông báo MULTI yêu cầu ít nhất một audience hợp lệ.');
        error.statusCode = 400;
        throw error;
      }
      // Verify referenced rooms/users exist and reject legacy BQT role
      for (const a of audiences) {
        if (a.targetType === NotificationAudienceType.ROLE && a.targetRole === Role.BQT) {
          const error: any = new Error('Không thể tạo thông báo nhắm tới vai trò BQT đã ngừng hoạt động.');
          error.statusCode = 400;
          throw error;
        }
        if (a.targetType === NotificationAudienceType.ROOM && a.targetRoomId) {
          const room = await prisma.room.findUnique({ where: { id: a.targetRoomId }, select: { id: true } });
          if (!room) {
            const error: any = new Error(`Căn hộ audience #${a.targetRoomId} không tồn tại.`);
            error.statusCode = 400;
            throw error;
          }
        }
        if (a.targetType === NotificationAudienceType.USER && a.targetUserId) {
          const u = await prisma.user.findUnique({ where: { id: a.targetUserId }, select: { id: true, isActive: true } });
          if (!u || !u.isActive) {
            const error: any = new Error(`Người dùng audience #${a.targetUserId} không tồn tại.`);
            error.statusCode = 400;
            throw error;
          }
        }
      }
    }

    const notification = await prisma.notification.create({
      data: {
        title,
        content,
        targetScope: scope,
        targetRoom: scope === NotificationTargetScope.ROOM ? resolvedRoomNumber : null,
        targetRoomId: scope === NotificationTargetScope.ROOM ? resolvedRoomId : null,
        targetDepartment: scope === NotificationTargetScope.DEPARTMENT ? targetDepartment : null,
        targetRole: scope === NotificationTargetScope.ROLE ? targetRole : null,
        targetUserId: scope === NotificationTargetScope.USER ? targetUserId : null,
        priority,
        entityType: entityType || 'Notification',
        entityId: entityId || null,
        targetPath: pathCheck.value,
        authorId,
        ...(scope === NotificationTargetScope.MULTI
          ? { audiences: { create: audiences } }
          : {}),
      },
      include: {
        author: {
          select: {
            id: true,
            fullName: true,
            role: true,
            department: true,
            username: true,
          },
        },
        room: { select: { id: true, roomNumber: true } },
        audiences: true,
      },
    });

    try {
      const payload: NotificationPayload = {
        id: notification.id,
        title: notification.title,
        content: notification.content,
        targetScope: notification.targetScope,
        targetRoom: notification.targetRoom,
        targetRoomId: notification.targetRoomId,
        targetDepartment: notification.targetDepartment,
        targetRole: notification.targetRole,
        targetUserId: notification.targetUserId,
        priority: notification.priority,
        entityType: notification.entityType,
        entityId: notification.entityId,
        targetPath: notification.targetPath,
        audiences: notification.audiences,
        authorId: notification.authorId,
        author: notification.author,
        createdAt: notification.createdAt,
      };
      emitNewNotification(payload);
    } catch (socketErr: any) {
      console.warn(
        '[NotificationService Warning]: Phát sự kiện Socket.IO gặp lỗi:',
        sanitizeForLog(String(socketErr?.message || 'Unknown error'))
      );
    }

    return { ...notification, isRead: false, readAt: null as Date | null };
  }

  /**
   * Lấy danh sách thông báo theo phân quyền (inbox hoặc managed) kèm isRead / readAt từ PostgreSQL
   */
  static async getNotifications(
    params: GetNotificationsParams,
    prisma: PrismaClient = defaultPrisma
  ) {
    const {
      user,
      page = 1,
      limit = 20,
      targetRoom,
      targetScope,
      priority,
      readStatus = 'all',
      entityType,
      view = 'inbox',
    } = params;
    const skip = (page - 1) * limit;

    const canManage =
      user.role === Role.ADMIN ||
      hasRequestPermission(user, 'notifications.create');

    if (view === 'managed' && !canManage) {
      const error: any = new Error('Bạn không có quyền xem toàn bộ danh sách quản trị thông báo.');
      error.statusCode = 403;
      throw error;
    }

    const andConditions: Array<Record<string, any>> = [];

    if (view === 'inbox') {
      const principal = await resolvePrincipalFromDb(user, prisma);
      andConditions.push(buildNotificationAudienceWhere(principal));
    }

    if (targetRoom && canManage) {
      const room = await prisma.room.findUnique({ where: { roomNumber: targetRoom }, select: { id: true } });
      if (room) {
        andConditions.push({ OR: [{ targetRoomId: room.id }, { targetRoom }] });
      } else {
        andConditions.push({ targetRoom });
      }
    }

    if (targetScope) {
      andConditions.push({ targetScope });
    }
    if (priority) {
      andConditions.push({ priority });
    }
    if (entityType) {
      andConditions.push({ entityType });
    }
    if (readStatus === 'read') {
      andConditions.push({ reads: { some: { userId: user.id } } });
    } else if (readStatus === 'unread') {
      andConditions.push({ reads: { none: { userId: user.id } } });
    }

    const where = andConditions.length > 0 ? { AND: andConditions } : {};

    const [total, notifications] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          author: {
            select: {
              id: true,
              fullName: true,
              role: true,
              username: true,
            },
          },
          room: { select: { id: true, roomNumber: true } },
          audiences: true,
          reads: {
            where: { userId: user.id },
            select: { readAt: true },
            take: 1,
          },
        },
      }),
    ]);

    const enriched = notifications.map((n) => {
      const readRecord = Array.isArray((n as any).reads) ? (n as any).reads[0] : undefined;
      const { reads: _ignored, ...rest } = n as any;
      return {
        ...rest,
        isRead: Boolean(readRecord),
        readAt: readRecord?.readAt ?? null,
      };
    });

    return {
      notifications: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  /**
   * Đếm số thông báo & activity chưa đọc trực tiếp từ PostgreSQL (KHÔNG dùng localStorage)
   */
  static async getUnreadCount(user: AuthUser, prisma: PrismaClient = defaultPrisma) {
    const principal = await resolvePrincipalFromDb(user, prisma);
    const audienceWhere = buildNotificationAudienceWhere(principal);

    const [notificationUnreadCount, activityItems] = await Promise.all([
      prisma.notification.count({
        where: {
          AND: [audienceWhere, { reads: { none: { userId: user.id } } }],
        },
      }),
      getRecentActivityForUser(
        {
          id: user.id,
          role: principal.role as Role,
          department: (principal.department as StaffDepartment | null) ?? null,
          roomId: principal.roomId ?? null,
          permissions: user.permissions,
        },
        50,
        prisma
      ),
    ]);

    const activityOnlyUnread = activityItems.filter(
      (item) => item.type !== 'NOTIFICATION_POSTED' && !item.isRead
    ).length;

    return {
      notificationUnreadCount,
      activityUnreadCount: activityOnlyUnread,
      unreadCount: notificationUnreadCount + activityOnlyUnread,
    };
  }

  /**
   * Đánh dấu một Notification đã đọc (idempotent, chỉ recipient hợp lệ)
   */
  static async markNotificationRead(
    user: AuthUser,
    notificationId: number,
    prisma: PrismaClient = defaultPrisma
  ) {
    const principal = await resolvePrincipalFromDb(user, prisma);
    const notification = await prisma.notification.findUnique({
      where: { id: notificationId },
      include: { audiences: true },
    });
    if (!notification) {
      const error: any = new Error('Không tìm thấy thông báo.');
      error.statusCode = 404;
      throw error;
    }
    if (!canPrincipalReceiveNotification(principal, notification)) {
      const error: any = new Error('Bạn không có quyền truy cập thông báo này.');
      error.statusCode = 403;
      throw error;
    }

    const readRow = await ensureNotificationReadRow(prisma, {
      userId: user.id,
      notificationId,
    });

    emitNotificationReadSync({
      userId: user.id,
      notificationId,
      activityKey: `notif-${notificationId}`,
      readAt: readRow.readAt.toISOString(),
    });

    return { notificationId, isRead: true, readAt: readRow.readAt };
  }

  /**
   * Duyệt cursor theo batch để đánh dấu toàn bộ Notification chưa đọc <= cutoff.
   * Không có giới hạn cứng 5.000 dòng và không nạp toàn bộ danh sách vào RAM.
   */
  private static async markNotificationsReadInBatches(
    prisma: PrismaClient,
    userId: number,
    audienceWhere: Record<string, any>,
    cutoff: Date,
    serverNow: Date,
    batchSize = 1000
  ): Promise<number> {
    let lastId = 0;
    let totalMarked = 0;

    while (true) {
      const batch = await prisma.notification.findMany({
        where: {
          AND: [
            audienceWhere,
            { id: { gt: lastId } },
            { createdAt: { lte: cutoff } },
            { reads: { none: { userId } } },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: batchSize,
      });

      if (batch.length === 0) break;

      const res = await prisma.notificationRead.createMany({
        data: batch.map((n) => ({
          userId,
          notificationId: n.id,
          readAt: serverNow,
        })),
        skipDuplicates: true,
      });
      totalMarked += res.count;
      lastId = batch[batch.length - 1].id;

      if (batch.length < batchSize) break;
    }

    return totalMarked;
  }

  /**
   * Đánh dấu tất cả Notification thuộc audience có createdAt <= cutoff là đã đọc.
   * Không giới hạn 5.000 bản ghi; xử lý cursor theo batch O(1000) RAM, an toàn concurrency.
   * Không đánh dấu thông báo được tạo SAU cutoff!
   */
  static async markAllNotificationsRead(
    user: AuthUser,
    beforeIso?: string | null,
    prisma: PrismaClient = defaultPrisma,
    batchSize = 1000
  ) {
    const principal = await resolvePrincipalFromDb(user, prisma);
    const serverNow = new Date();
    let cutoff = serverNow;
    if (beforeIso) {
      const parsed = new Date(beforeIso);
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() <= serverNow.getTime()) {
        cutoff = parsed;
      }
    }

    const audienceWhere = buildNotificationAudienceWhere(principal);
    const markedCount = await this.markNotificationsReadInBatches(
      prisma,
      user.id,
      audienceWhere,
      cutoff,
      serverNow,
      batchSize
    );

    emitNotificationReadAllSync({
      userId: user.id,
      cutoff: cutoff.toISOString(),
      markedCount,
      scope: 'notifications',
    });

    return { cutoff: cutoff.toISOString(), markedCount };
  }

  /**
   * Đánh dấu một Activity item đã đọc trên PostgreSQL
   */
  static async markActivityRead(
    user: AuthUser,
    activityKey: string,
    prisma: PrismaClient = defaultPrisma
  ) {
    const notifMatch = /^notif-(\d+)$/.exec(activityKey);
    if (notifMatch) {
      const res = await this.markNotificationRead(user, Number(notifMatch[1]), prisma);
      return { activityKey, ...res };
    }

    const principal = await resolvePrincipalFromDb(user, prisma);
    const items = await getRecentActivityForUser(
      {
        id: user.id,
        role: principal.role as Role,
        department: (principal.department as StaffDepartment | null) ?? null,
        roomId: principal.roomId ?? null,
        permissions: user.permissions,
      },
      50,
      prisma
    );

    const matched = items.find((item) => item.id === activityKey);
    if (!matched) {
      const error: any = new Error('Không tìm thấy hoạt động hoặc bạn không thuộc phạm vi xem.');
      error.statusCode = 404;
      throw error;
    }

    const readRow = await ensureNotificationReadRow(prisma, {
      userId: user.id,
      activityKey,
    });

    emitNotificationReadSync({
      userId: user.id,
      activityKey,
      readAt: readRow.readAt.toISOString(),
    });

    return { activityKey, isRead: true, readAt: readRow.readAt };
  }

  /**
   * Đánh dấu tất cả Notification + Activity thuộc scope <= cutoff là đã đọc.
   * Xử lý toàn bộ Notification qua cursor-batch (không giới hạn 5.000 dòng).
   */
  static async markAllActivitiesRead(
    user: AuthUser,
    beforeIso?: string | null,
    prisma: PrismaClient = defaultPrisma,
    batchSize = 1000
  ) {
    const principal = await resolvePrincipalFromDb(user, prisma);
    const serverNow = new Date();
    let cutoff = serverNow;
    if (beforeIso) {
      const parsed = new Date(beforeIso);
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() <= serverNow.getTime()) {
        cutoff = parsed;
      }
    }

    const audienceWhere = buildNotificationAudienceWhere(principal);
    const [notifMarkedCount, activityItems] = await Promise.all([
      this.markNotificationsReadInBatches(
        prisma,
        user.id,
        audienceWhere,
        cutoff,
        serverNow,
        batchSize
      ),
      getRecentActivityForUser(
        {
          id: user.id,
          role: principal.role as Role,
          department: (principal.department as StaffDepartment | null) ?? null,
          roomId: principal.roomId ?? null,
          permissions: user.permissions,
        },
        50,
        prisma
      ),
    ]);

    const activityRows: Array<{
      userId: number;
      activityKey: string;
      readAt: Date;
    }> = [];

    for (const item of activityItems) {
      if (item.type === 'NOTIFICATION_POSTED' || item.isRead) continue;
      const itemTime = new Date(item.createdAt).getTime();
      if (!Number.isNaN(itemTime) && itemTime <= cutoff.getTime()) {
        activityRows.push({ userId: user.id, activityKey: item.id, readAt: serverNow });
      }
    }

    let activityMarkedCount = 0;
    if (activityRows.length > 0) {
      const res = await prisma.notificationRead.createMany({
        data: activityRows,
        skipDuplicates: true,
      });
      activityMarkedCount = res.count;
    }

    const markedCount = notifMarkedCount + activityMarkedCount;

    emitNotificationReadAllSync({
      userId: user.id,
      cutoff: cutoff.toISOString(),
      markedCount,
      scope: 'all',
    });

    return { cutoff: cutoff.toISOString(), markedCount };
  }

  /**
   * Import một lần trạng thái đọc legacy từ localStorage của CHÍNH user đang đăng nhập.
   * Chỉ giao với notification/activity hợp lệ thuộc audience của caller; duyệt cursor-batch hoàn toàn idempotent.
   */
  static async importLegacyActivityReadState(
    user: AuthUser,
    input: { readIds: string[]; lastReadAt: Date | null },
    prisma: PrismaClient = defaultPrisma,
    batchSize = 1000
  ) {
    const principal = await resolvePrincipalFromDb(user, prisma);
    const serverNow = new Date();
    const clampedLastReadAt =
      input.lastReadAt && input.lastReadAt.getTime() <= serverNow.getTime()
        ? input.lastReadAt
        : null;

    const audienceWhere = buildNotificationAudienceWhere(principal);
    const readIdSet = new Set(input.readIds);
    let importedCount = 0;
    const authorizedNotifIds = new Set<number>();

    // Cursor-batch qua toàn bộ notification thuộc audience (không bỏ sót khi > 1.000)
    let lastId = 0;
    while (true) {
      const batch = await prisma.notification.findMany({
        where: { AND: [audienceWhere, { id: { gt: lastId } }] },
        select: { id: true, createdAt: true },
        orderBy: { id: 'asc' },
        take: batchSize,
      });
      if (batch.length === 0) break;

      const batchRows: Array<{ userId: number; notificationId: number; readAt: Date }> = [];
      for (const n of batch) {
        authorizedNotifIds.add(n.id);
        const byId = readIdSet.has(`notif-${n.id}`);
        const byCursor = clampedLastReadAt
          ? n.createdAt.getTime() <= clampedLastReadAt.getTime()
          : false;
        if (byId || byCursor) {
          batchRows.push({ userId: user.id, notificationId: n.id, readAt: serverNow });
        }
      }

      if (batchRows.length > 0) {
        const res = await prisma.notificationRead.createMany({
          data: batchRows,
          skipDuplicates: true,
        });
        importedCount += res.count;
      }

      lastId = batch[batch.length - 1].id;
      if (batch.length < batchSize) break;
    }

    const activityItems = await getRecentActivityForUser(
      {
        id: user.id,
        role: principal.role as Role,
        department: (principal.department as StaffDepartment | null) ?? null,
        roomId: principal.roomId ?? null,
        permissions: user.permissions,
      },
      50,
      prisma
    );

    const activityRows: Array<{ userId: number; activityKey: string; readAt: Date }> = [];
    for (const item of activityItems) {
      if (item.type === 'NOTIFICATION_POSTED') {
        const nid = item.notificationId;
        if (nid && authorizedNotifIds.has(nid)) continue;
      }
      const itemTime = new Date(item.createdAt).getTime();
      const byId = readIdSet.has(item.id);
      const byCursor =
        clampedLastReadAt && !Number.isNaN(itemTime) ? itemTime <= clampedLastReadAt.getTime() : false;
      if (byId || byCursor) {
        activityRows.push({ userId: user.id, activityKey: item.id, readAt: serverNow });
      }
    }

    if (activityRows.length > 0) {
      const res = await prisma.notificationRead.createMany({
        data: activityRows,
        skipDuplicates: true,
      });
      importedCount += res.count;
    }

    return { importedCount };
  }
}
