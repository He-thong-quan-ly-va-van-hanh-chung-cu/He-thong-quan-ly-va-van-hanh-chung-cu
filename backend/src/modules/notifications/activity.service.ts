// =========================================================================
// DỊCH VỤ ACTIVITY FEED & TRẠNG THÁI ĐỌC SERVER-SIDE (PROMPT 8/10)
//   - Dùng chung buildNotificationAudienceWhere() với REST & Socket.IO
//   - Dùng Room.id (targetRoomId) bất biến — TUYỆT ĐỐI không so sánh roomNumber string
//   - Đọc trạng thái đã đọc trực tiếp từ NotificationRead (PostgreSQL)
//   - Khóa activityKey ổn định & deterministic
// =========================================================================

import { NotificationPriority, PrismaClient, Role, StaffDepartment } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { getEffectivePermissionsForRequest } from '../../common/middleware/auth';
import {
  buildNotificationAudienceWhere,
  resolveNotificationTargetRoomLabel,
} from './notification-audience.policy';

export type ActivityEventType =
  | 'TICKET_CREATED'
  | 'TICKET_ASSIGNED'
  | 'TICKET_UPDATED'
  | 'TICKET_RATED'
  | 'FEEDBACK_CREATED'
  | 'FEEDBACK_REPLIED'
  | 'INVOICE_CREATED'
  | 'PAYMENT_RECORDED'
  | 'NOTIFICATION_POSTED'
  | 'USER_CREATED';

export interface ActivityNotificationItem {
  id: string;
  type: ActivityEventType;
  title: string;
  description: string;
  detail?: string;
  createdAt: string;
  actorUserId: number | null;
  targetPath: string;
  notificationId?: number | null;
  priority?: NotificationPriority | string;
  entityType?: string;
  isRead: boolean;
  readAt: string | null;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const TICKET_STATUS_VI: Record<string, string> = {
  PENDING: 'Chờ tiếp nhận',
  ASSIGNED: 'Đã phân công',
  IN_PROGRESS: 'Đang sửa chữa',
  COMPLETED: 'Đã sửa xong',
  CLOSED: 'Đã đóng',
  CANCELLED: 'Đã hủy',
};

const INVOICE_STATUS_VI: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PARTIALLY_PAID: 'Thanh toán một phần',
  PAID: 'Đã hoàn thành thanh toán',
};

function safeIso(value: Date | string | null | undefined): string {
  if (!value) return new Date(0).toISOString();
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

function truncateText(text: string | null | undefined, maxLen = 100): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export async function getRecentActivityWithReadState(
  user: {
    id: number;
    role: Role;
    department?: StaffDepartment | null;
    roomId?: number | null;
    permissions?: string[];
  },
  rawLimit = DEFAULT_LIMIT,
  prisma: PrismaClient = defaultPrisma
): Promise<{ items: ActivityNotificationItem[]; unreadCount: number }> {
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(Number(rawLimit) || DEFAULT_LIMIT)));
  const perSource = Math.min(15, limit);
  const rawItems: Array<Omit<ActivityNotificationItem, 'isRead' | 'readAt'>> = [];

  const perms = getEffectivePermissionsForRequest(user);
  const canViewAllTickets = perms.includes('tickets.view_all');
  const canViewFeedback = perms.includes('feedback.view');
  const canViewAllInvoices = perms.includes('invoices.view_all');
  const isTechStaff =
    user.role === Role.STAFF &&
    (user.department === StaffDepartment.TECHNICAL || (!canViewAllTickets && perms.includes('workorders.view')));

  // Resolve fresh resident roomId from DB (fail-closed on stale JWT)
  let resolvedRoomId = user.roomId ?? null;
  let isApproved = true;
  if (user.role === Role.RESIDENT) {
    const dbResident = await prisma.user.findUnique({
      where: { id: user.id },
      select: { roomId: true, isApproved: true, isActive: true },
    });
    if (!dbResident || !dbResident.isActive || !dbResident.isApproved) {
      return { items: [], unreadCount: 0 };
    }
    resolvedRoomId = dbResident.roomId ?? null;
    isApproved = dbResident.isApproved;
  }

  const notifAudienceWhere = buildNotificationAudienceWhere({
    id: user.id,
    role: user.role,
    department: user.department ?? null,
    roomId: resolvedRoomId,
    isActive: true,
    isApproved,
  });

  if (user.role === Role.STAFF && !isTechStaff) {
    const [tickets, feedbacks, payments, notifications] = await Promise.all([
      canViewAllTickets
        ? prisma.ticket.findMany({
            take: perSource,
            orderBy: { updatedAt: 'desc' },
            include: {
              room: { select: { roomNumber: true } },
              resident: { select: { id: true, fullName: true } },
            },
          })
        : Promise.resolve([]),
      canViewFeedback
        ? prisma.feedback.findMany({
            take: perSource,
            orderBy: { createdAt: 'desc' },
            include: {
              room: { select: { roomNumber: true } },
              resident: { select: { id: true, fullName: true } },
            },
          })
        : Promise.resolve([]),
      canViewAllInvoices
        ? prisma.payment.findMany({
            take: perSource,
            orderBy: { paidAt: 'desc' },
            include: {
              invoice: {
                select: {
                  id: true,
                  month: true,
                  room: { select: { roomNumber: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      prisma.notification.findMany({
        where: notifAudienceWhere,
        take: perSource,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { room: { select: { roomNumber: true } } },
      }),
    ]);

    for (const t of tickets) {
      const roomLabel = t.room?.roomNumber ? `Phòng ${t.room.roomNumber}` : 'Khu vực chung';
      const statusLabel = TICKET_STATUS_VI[t.status] || t.status;
      const ticketActorUserId =
        t.status === 'PENDING'
          ? t.residentId
          : t.status === 'IN_PROGRESS' || t.status === 'COMPLETED'
            ? t.technicianId ?? null
            : t.status === 'CLOSED'
              ? t.residentId
              : null;
      rawItems.push({
        id: `ticket-${t.id}-${t.status}`,
        type: t.status === 'PENDING' ? 'TICKET_CREATED' : 'TICKET_UPDATED',
        title: `Phiếu sự cố #${t.id}: ${truncateText(t.title || t.category, 60)}`,
        description: `${roomLabel} · ${statusLabel} · ${t.resident?.fullName || 'Cư dân'}`,
        detail: String(t.description || '').trim() || `${roomLabel} · ${statusLabel}`,
        createdAt: safeIso(t.updatedAt),
        actorUserId: ticketActorUserId,
        targetPath: '/tickets/dispatch',
        priority: t.priority === 'URGENT' ? NotificationPriority.URGENT : t.priority === 'HIGH' ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
        entityType: 'Ticket',
      });
    }

    for (const fb of feedbacks) {
      const roomLabel = fb.room?.roomNumber ? `Phòng ${fb.room.roomNumber}` : 'Chung';
      rawItems.push({
        id: `feedback-${fb.id}`,
        type: 'FEEDBACK_CREATED',
        title: `Góp ý mới: ${truncateText(fb.title, 60)}`,
        description: `${roomLabel} · ${fb.resident?.fullName || 'Cư dân'}`,
        detail: String(fb.content || '').trim() || `${roomLabel} · ${fb.resident?.fullName || 'Cư dân'}`,
        createdAt: safeIso(fb.createdAt),
        actorUserId: fb.residentId,
        targetPath: '/feedback',
        priority: NotificationPriority.NORMAL,
        entityType: 'Feedback',
      });
    }

    for (const pay of payments) {
      const roomLabel = pay.invoice?.room?.roomNumber ? `Phòng ${pay.invoice.room.roomNumber}` : 'Căn hộ';
      const monthLabel = pay.invoice?.month ? ` kỳ ${pay.invoice.month}` : '';
      const formattedAmount = Number(pay.amount).toLocaleString('vi-VN');
      rawItems.push({
        id: `payment-${pay.id}`,
        type: 'PAYMENT_RECORDED',
        title: `Ghi nhận thanh toán ${roomLabel}${monthLabel}`,
        description: `Số tiền: ${formattedAmount} ₫`,
        detail: `Đã ghi nhận thanh toán ${formattedAmount} ₫ cho ${roomLabel}${monthLabel}.`,
        createdAt: safeIso(pay.paidAt),
        actorUserId: (pay as any).recordedById ?? null,
        targetPath: '/billing',
        priority: NotificationPriority.NORMAL,
        entityType: 'Payment',
      });
    }

    for (const n of notifications) {
      rawItems.push({
        id: `notif-${n.id}`,
        type: 'NOTIFICATION_POSTED',
        title: `Thông báo: ${truncateText(n.title, 60)}`,
        description: resolveNotificationTargetRoomLabel(n),
        detail: String(n.content || '').trim(),
        createdAt: safeIso(n.createdAt),
        actorUserId: n.authorId ?? null,
        targetPath: n.targetPath || (n.entityType === 'Contract' ? '/contracts' : '/notifications'),
        notificationId: n.id,
        priority: n.priority,
        entityType: n.entityType || 'Notification',
      });
    }
  } else if (isTechStaff) {
    const [tickets, notifications] = await Promise.all([
      prisma.ticket.findMany({
        where: { technicianId: user.id },
        take: perSource,
        orderBy: { updatedAt: 'desc' },
        include: { room: { select: { roomNumber: true } } },
      }),
      prisma.notification.findMany({
        where: notifAudienceWhere,
        take: perSource,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { room: { select: { roomNumber: true } } },
      }),
    ]);

    for (const t of tickets) {
      const roomLabel = t.room?.roomNumber ? `Phòng ${t.room.roomNumber}` : 'Khu vực chung';
      const statusLabel = TICKET_STATUS_VI[t.status] || t.status;
      rawItems.push({
        id: `ticket-${t.id}-${t.status}`,
        type: t.status === 'ASSIGNED' ? 'TICKET_ASSIGNED' : 'TICKET_UPDATED',
        title: `Công việc #${t.id}: ${truncateText(t.title || t.category, 60)}`,
        description: `${roomLabel} · ${statusLabel}`,
        detail: String(t.description || '').trim() || `${roomLabel} · ${statusLabel}`,
        createdAt: safeIso(t.updatedAt),
        actorUserId: null,
        targetPath: '/technician/tasks',
        priority: t.priority === 'URGENT' ? NotificationPriority.URGENT : t.priority === 'HIGH' ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
        entityType: 'Ticket',
      });
    }

    for (const n of notifications) {
      rawItems.push({
        id: `notif-${n.id}`,
        type: 'NOTIFICATION_POSTED',
        title: `Thông báo: ${truncateText(n.title, 60)}`,
        description: truncateText(n.content, 80),
        detail: String(n.content || '').trim(),
        createdAt: safeIso(n.createdAt),
        actorUserId: n.authorId ?? null,
        targetPath: n.targetPath || '/technician/notifications',
        notificationId: n.id,
        priority: n.priority,
        entityType: n.entityType || 'Notification',
      });
    }
  } else if (user.role === Role.RESIDENT) {
    const [notifications, tickets, invoices, repliedFeedbacks] = await Promise.all([
      // Dùng chính sách chung dựa trên targetRoomId & targetScope (KHÔNG dùng string roomNumber)
      prisma.notification.findMany({
        where: notifAudienceWhere,
        take: perSource,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { room: { select: { roomNumber: true } } },
      }),
      prisma.ticket.findMany({
        where: resolvedRoomId
          ? { OR: [{ residentId: user.id }, { roomId: resolvedRoomId }] }
          : { residentId: user.id },
        take: perSource,
        orderBy: { updatedAt: 'desc' },
      }),
      resolvedRoomId
        ? prisma.invoice.findMany({
            where: { roomId: resolvedRoomId },
            take: perSource,
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      prisma.feedback.findMany({
        where: { residentId: user.id, reply: { not: null } },
        take: perSource,
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    for (const n of notifications) {
      rawItems.push({
        id: `notif-${n.id}`,
        type: 'NOTIFICATION_POSTED',
        title: `Thông báo: ${truncateText(n.title, 60)}`,
        description: truncateText(n.content, 80),
        detail: String(n.content || '').trim(),
        createdAt: safeIso(n.createdAt),
        actorUserId: n.authorId ?? null,
        targetPath: n.targetPath || '/resident/notifications',
        notificationId: n.id,
        priority: n.priority,
        entityType: n.entityType || 'Notification',
      });
    }

    for (const t of tickets) {
      const statusLabel = TICKET_STATUS_VI[t.status] || t.status;
      rawItems.push({
        id: `ticket-${t.id}-${t.status}`,
        type: 'TICKET_UPDATED',
        title: `Phiếu #${t.id}: ${truncateText(t.title || t.category, 60)}`,
        description: `Trạng thái: ${statusLabel}`,
        detail: String(t.description || '').trim() || `Trạng thái: ${statusLabel}`,
        createdAt: safeIso(t.updatedAt),
        actorUserId: t.status === 'PENDING' ? t.residentId : null,
        targetPath: '/resident/tickets',
        priority: NotificationPriority.NORMAL,
        entityType: 'Ticket',
      });
    }

    for (const inv of invoices) {
      const formattedTotal = Number(inv.totalAmount).toLocaleString('vi-VN');
      const statusLabel = INVOICE_STATUS_VI[inv.status] || inv.status;
      rawItems.push({
        id: `invoice-${inv.id}`,
        type: 'INVOICE_CREATED',
        title: `Hóa đơn tháng ${inv.month}`,
        description: `Tổng tiền: ${formattedTotal} ₫`,
        detail: `Hóa đơn kỳ ${inv.month} — Tổng tiền: ${formattedTotal} ₫ — Trạng thái: ${statusLabel}`,
        createdAt: safeIso(inv.createdAt),
        actorUserId: null,
        targetPath: '/resident/invoices',
        priority: NotificationPriority.NORMAL,
        entityType: 'Invoice',
      });
    }

    for (const fb of repliedFeedbacks) {
      const repliedIso = safeIso(fb.repliedAt || fb.updatedAt);
      rawItems.push({
        id: `feedback-reply-${fb.id}`,
        type: 'FEEDBACK_REPLIED',
        title: `Phản hồi góp ý: ${truncateText(fb.title, 60)}`,
        description: truncateText(fb.reply, 80),
        detail: String(fb.reply || '').trim(),
        createdAt: repliedIso,
        actorUserId: fb.repliedById ?? null,
        targetPath: '/resident/feedback',
        priority: NotificationPriority.NORMAL,
        entityType: 'Feedback',
      });
    }
  } else if (user.role === Role.ADMIN || user.role === Role.BQT) {
    const [users, tickets, notifications] = await Promise.all([
      user.role === Role.ADMIN
        ? prisma.user.findMany({
            take: perSource,
            orderBy: { createdAt: 'desc' },
            select: { id: true, fullName: true, username: true, role: true, department: true, createdAt: true },
          })
        : Promise.resolve([]),
      prisma.ticket.findMany({
        take: perSource,
        orderBy: { updatedAt: 'desc' },
        include: { room: { select: { roomNumber: true } } },
      }),
      prisma.notification.findMany({
        where: notifAudienceWhere,
        take: perSource,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { room: { select: { roomNumber: true } } },
      }),
    ]);

    for (const u of users) {
      rawItems.push({
        id: `user-${u.id}`,
        type: 'USER_CREATED',
        title: `Tài khoản mới: ${truncateText(u.fullName, 50)}`,
        description: `${u.username} · Vai trò: ${u.role}`,
        detail: `Tài khoản ${u.fullName} (${u.username}) với vai trò ${u.role} đã được tạo trong hệ thống.`,
        createdAt: safeIso(u.createdAt),
        actorUserId: u.id,
        targetPath: '/admin/staff',
        priority: NotificationPriority.NORMAL,
        entityType: 'User',
      });
    }

    for (const t of tickets) {
      const roomLabel = t.room?.roomNumber ? `Phòng ${t.room.roomNumber}` : 'Khu vực chung';
      rawItems.push({
        id: `ticket-${t.id}-${t.status}`,
        type: t.status === 'PENDING' ? 'TICKET_CREATED' : 'TICKET_UPDATED',
        title: `Phiếu sự cố #${t.id}: ${truncateText(t.title || t.category, 60)}`,
        description: `${roomLabel} · ${TICKET_STATUS_VI[t.status] || t.status}`,
        detail: String(t.description || '').trim() || `${roomLabel} · ${TICKET_STATUS_VI[t.status] || t.status}`,
        createdAt: safeIso(t.updatedAt),
        actorUserId: t.residentId,
        targetPath: '/tickets/dispatch',
        priority: t.priority === 'URGENT' ? NotificationPriority.URGENT : t.priority === 'HIGH' ? NotificationPriority.HIGH : NotificationPriority.NORMAL,
        entityType: 'Ticket',
      });
    }

    for (const n of notifications) {
      rawItems.push({
        id: `notif-${n.id}`,
        type: 'NOTIFICATION_POSTED',
        title: `Thông báo: ${truncateText(n.title, 60)}`,
        description: resolveNotificationTargetRoomLabel(n),
        detail: String(n.content || '').trim(),
        createdAt: safeIso(n.createdAt),
        actorUserId: n.authorId ?? null,
        targetPath: n.targetPath || (n.entityType === 'Contract' ? '/contracts' : '/notifications'),
        notificationId: n.id,
        priority: n.priority,
        entityType: n.entityType || 'Notification',
      });
    }
  }

  // Dedupe & sort newest first
  const uniqueMap = new Map<string, Omit<ActivityNotificationItem, 'isRead' | 'readAt'>>();
  for (const item of rawItems) {
    if (!uniqueMap.has(item.id)) uniqueMap.set(item.id, item);
  }
  const sorted = Array.from(uniqueMap.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);

  // Hydrate server-authoritative read state from PostgreSQL NotificationRead
  const notifIds = sorted
    .map((i) => i.notificationId)
    .filter((id): id is number => typeof id === 'number' && id > 0);
  const activityKeys = sorted
    .filter((i) => !i.notificationId)
    .map((i) => i.id);

  const readByNotifId = new Map<number, Date>();
  const readByActivityKey = new Map<string, Date>();

  if (notifIds.length > 0 || activityKeys.length > 0) {
    const readOr: Array<Record<string, any>> = [];
    if (notifIds.length > 0) readOr.push({ notificationId: { in: notifIds } });
    if (activityKeys.length > 0) readOr.push({ activityKey: { in: activityKeys } });

    const reads = await prisma.notificationRead.findMany({
      where: { userId: user.id, OR: readOr },
      select: { notificationId: true, activityKey: true, readAt: true },
    });
    for (const r of reads) {
      if (r.notificationId) readByNotifId.set(r.notificationId, r.readAt);
      if (r.activityKey) readByActivityKey.set(r.activityKey, r.readAt);
    }
  }

  const hydrated: ActivityNotificationItem[] = sorted.map((item) => {
    const readDate = item.notificationId
      ? readByNotifId.get(item.notificationId)
      : readByActivityKey.get(item.id);
    return {
      ...item,
      isRead: Boolean(readDate),
      readAt: readDate ? readDate.toISOString() : null,
    };
  });

  const unreadCount = hydrated.filter((item) => !item.isRead).length;
  return { items: hydrated, unreadCount };
}

export async function getRecentActivityForUser(
  user: {
    id: number;
    role: Role;
    department?: StaffDepartment | null;
    roomId?: number | null;
    permissions?: string[];
  },
  rawLimit = DEFAULT_LIMIT,
  prisma: PrismaClient = defaultPrisma
): Promise<ActivityNotificationItem[]> {
  const { items } = await getRecentActivityWithReadState(user, rawLimit, prisma);
  return items;
}
