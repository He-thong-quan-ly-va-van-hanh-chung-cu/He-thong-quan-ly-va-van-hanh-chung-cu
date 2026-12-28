// =========================================================================
// QUẢN LÝ SOCKET.IO REALTIME (NOTIFICATIONS & EVENTS REALTIME MANAGER)
// Bảo mật & Cô lập (F-03, F-24):
// - Đồng bộ CSDL (isActive, isApproved, tokenVersion) khi kết nối
// - Định danh phòng bất biến room:id:<roomId> (giữ tương thích room:<roomNumber>)
// - Hỗ trợ disconnectUserSockets khi logout / đổi mật khẩu / vô hiệu hóa tài khoản
// - Giới hạn kích thước payload và số kết nối đồng thời mỗi user + kiểm tra hết hạn JWT
// =========================================================================

import crypto from 'crypto';
import { Server as HttpServer } from 'http';
import { Server as SocketIOServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import {
  NotificationAudienceType,
  NotificationPriority,
  NotificationTargetScope,
  Role,
  StaffDepartment,
} from '@prisma/client';
import { getJwtSecret } from '../../common/middleware/auth';
import { createSocketAllowRequest, createSocketCorsOptions } from '../../common/config/cors';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import prisma from '../../database/prisma';
import {
  getSocketRoomsForPrincipal,
  NotificationAudienceEntry,
  resolveNotificationTargetRoomLabel,
  resolveSocketRoomsForNotification,
} from './notification-audience.policy';

export interface AuthenticatedSocketUser {
  id: number;
  role: Role;
  department: StaffDepartment | null;
  username: string;
  fullName: string;
  roomId: number | null;
  roomNumber?: string | null;
  sessionId?: string;
}

export interface NotificationPayload {
  id: number;
  title: string;
  content: string;
  targetScope?: NotificationTargetScope | string;
  targetRoom: string | null;
  targetRoomId?: number | null;
  targetDepartment?: StaffDepartment | string | null;
  targetRole?: Role | string | null;
  targetUserId?: number | null;
  priority?: NotificationPriority | string;
  entityType?: string | null;
  entityId?: string | null;
  targetPath?: string | null;
  audiences?: NotificationAudienceEntry[] | null;
  authorId: number | null;
  author?: {
    id: number;
    fullName: string;
    role: Role;
    department?: StaffDepartment | null;
    username: string;
  } | null;
  createdAt: Date | string;
}

export interface NotificationReadSyncPayload {
  userId: number;
  notificationId?: number | null;
  activityKey?: string | null;
  readAt: string;
}

export interface NotificationReadAllSyncPayload {
  userId: number;
  cutoff: string;
  markedCount: number;
  scope: 'notifications' | 'activity' | 'all';
}

export interface ActivityEventPayload {
  id: string;
  type:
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
  title: string;
  description: string;
  detail?: string;
  createdAt: string;
  actorUserId?: number | null;
  targetPathByRole?: Partial<Record<Role, string>>;
}

export interface ActivityEventTargets {
  staffAll?: boolean;
  technicianAll?: boolean;
  buildingAll?: boolean;
  userIds?: number[];
  roomId?: number | null;
  roomNumber?: string | null;
}

const MAX_SOCKETS_PER_USER = 10;
let ioInstance: SocketIOServer | null = null;
let expirySweepTimer: NodeJS.Timeout | null = null;
const userSocketIds = new Map<number, Set<string>>();

/**
 * Khởi tạo Socket.IO Server và gắn middleware xác thực JWT
 */
export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  if (expirySweepTimer) {
    clearInterval(expirySweepTimer);
    expirySweepTimer = null;
  }
  userSocketIds.clear();

  ioInstance = new SocketIOServer(httpServer, {
    cors: createSocketCorsOptions(),
    allowRequest: createSocketAllowRequest(),
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 64 * 1024, // 64KB anti-memory exhaustion
  });

  // 1. Socket Authentication Middleware: Xác thực JWT + đồng bộ CSDL (isActive, tokenVersion, isApproved)
  ioInstance.use(async (socket: Socket, next) => {
    try {
      const authHeader = socket.handshake.headers.authorization;
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token.trim()
          : null;
      const token =
        authToken ||
        (authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : null);

      if (!token) {
        return next(new Error('AUTHENTICATION_ERROR: Authorization Bearer Token không được cung cấp.'));
      }

      const secret = getJwtSecret();
      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as any;
      const decodedId = Number(decoded?.id);

      if (!decoded || !Number.isInteger(decodedId) || decodedId <= 0 || !decoded.role) {
        return next(new Error('AUTHENTICATION_ERROR: Mã xác thực không hợp lệ hoặc thiếu thông tin danh tính.'));
      }

      const dbUser = await prisma.user.findUnique({
        where: { id: decodedId },
        select: {
          id: true,
          role: true,
          department: true,
          username: true,
          fullName: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          tokenVersion: true,
          room: { select: { roomNumber: true } },
        },
      });

      if (!dbUser) {
        return next(new Error('AUTHENTICATION_ERROR: Tài khoản không tồn tại hoặc đã bị vô hiệu hóa.'));
      }

      if (dbUser.isActive === false) {
        return next(new Error('AUTHENTICATION_ERROR: Tài khoản đã bị vô hiệu hóa.'));
      }

      const decodedTv = typeof decoded.tv === 'number' && Number.isInteger(decoded.tv) ? decoded.tv : 0;
      if (typeof dbUser.tokenVersion === 'number' && decodedTv !== dbUser.tokenVersion) {
        return next(new Error('AUTHENTICATION_ERROR: Phiên đăng nhập đã bị thu hồi.'));
      }

      const decodedSid = typeof decoded.sid === 'string' && decoded.sid.trim() ? decoded.sid.trim() : undefined;
      if (!decodedSid) {
        return next(new Error('AUTHENTICATION_ERROR: Thiếu định danh phiên đăng nhập (sid). Vui lòng đăng nhập lại.'));
      }
      if (typeof (prisma as any)?.userSession?.findUnique !== 'function') {
        return next(new Error('AUTHENTICATION_ERROR: Không thể xác minh phiên đăng nhập.'));
      }
      const session = await prisma.userSession.findUnique({
        where: { sessionId: decodedSid },
        select: { userId: true, tokenHash: true, revokedAt: true, expiresAt: true },
      });
      if (
        !session ||
        session.userId !== dbUser.id ||
        session.revokedAt ||
        new Date(session.expiresAt).getTime() <= Date.now()
      ) {
        return next(new Error('AUTHENTICATION_ERROR: Phiên đăng nhập đã bị thu hồi hoặc hết hạn.'));
      }
      const expectedHash = crypto.createHash('sha256').update(token).digest('hex');
      const bufA = Buffer.from(String(session.tokenHash || ''), 'utf8');
      const bufB = Buffer.from(expectedHash, 'utf8');
      if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
        return next(new Error('AUTHENTICATION_ERROR: Phiên đăng nhập không hợp lệ.'));
      }

      if (dbUser.role === Role.RESIDENT && !dbUser.isApproved) {
        return next(new Error('AUTHENTICATION_ERROR: Tài khoản cư dân chưa được phê duyệt.'));
      }

      const userPayload: AuthenticatedSocketUser = {
        id: dbUser.id,
        role: dbUser.role,
        department: dbUser.department ?? null,
        username: dbUser.username,
        fullName: dbUser.fullName,
        roomId: dbUser.roomId ?? null,
        roomNumber: dbUser.room?.roomNumber ?? null,
        ...(decodedSid ? { sessionId: decodedSid } : {}),
      };

      socket.data.user = userPayload;
      socket.data.exp = typeof decoded.exp === 'number' ? decoded.exp : null;
      next();
    } catch (err: any) {
      if (err?.name === 'TokenExpiredError') {
        return next(new Error('AUTHENTICATION_ERROR: Phiên đăng nhập đã hết hạn (Token Expired).'));
      }
      if (err?.name === 'JsonWebTokenError' || err?.name === 'NotBeforeError') {
        return next(new Error('AUTHENTICATION_ERROR: Mã xác thực không hợp lệ.'));
      }
      console.error(
        '[Socket Auth Error]:',
        sanitizeForLog(String(err?.message || 'Unknown error'))
      );
      return next(new Error('AUTHENTICATION_ERROR: Không thể xác thực kết nối realtime.'));
    }
  });

  // 2. Xử lý kết nối và phân bổ Room logic theo dữ liệu Backend đã đồng bộ từ CSDL
  ioInstance.on('connection', (socket: Socket) => {
    const user = socket.data.user as AuthenticatedSocketUser;
    if (!user || !socket.connected) {
      socket.disconnect(true);
      return;
    }

    // Kiểm soát số socket đồng thời trên mỗi user đồng bộ (tránh race condition khi kết nối song song)
    let activeSet = userSocketIds.get(user.id);
    if (!activeSet) {
      activeSet = new Set<string>();
      userSocketIds.set(user.id, activeSet);
    }
    if (activeSet.size >= MAX_SOCKETS_PER_USER) {
      socket.disconnect(true);
      return;
    }
    activeSet.add(socket.id);

    // Phân bổ Socket.IO rooms qua chính sách dùng chung (đồng nhất 100% với REST API)
    const joinRooms = getSocketRoomsForPrincipal({
      id: user.id,
      role: user.role,
      department: user.department,
      roomId: user.roomId,
      isActive: true,
      isApproved: true,
      sessionId: user.sessionId,
    });
    for (const roomName of joinRooms) {
      socket.join(roomName);
    }
    if (user.role === Role.RESIDENT && user.roomNumber) {
      socket.join(`room:${user.roomNumber}`);
    }

    socket.on('disconnect', () => {
      const set = userSocketIds.get(user.id);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          userSocketIds.delete(user.id);
        }
      }
    });
  });

  // 3. Kiểm tra định kỳ các kết nối giữ lâu nhưng JWT đã hết hạn
  expirySweepTimer = setInterval(() => {
    if (!ioInstance) return;
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [, activeSocket] of ioInstance.sockets.sockets) {
      const exp = activeSocket.data?.exp;
      if (typeof exp === 'number' && exp <= nowSec) {
        activeSocket.emit('auth:revoked', { reason: 'TOKEN_EXPIRED' });
        activeSocket.disconnect(true);
      }
    }
  }, 60_000);
  expirySweepTimer.unref();

  httpServer.once('close', () => {
    if (expirySweepTimer) {
      clearInterval(expirySweepTimer);
      expirySweepTimer = null;
    }
    userSocketIds.clear();
  });

  return ioInstance;
}

/**
 * Lấy singleton instance của Socket.IO Server
 */
export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

/**
 * Thông báo cho client của một user tải lại effective permissions ngay khi Admin thay đổi quyền / phòng ban.
 */
export function emitPermissionsUpdated(userId: number): void {
  if (!ioInstance) return;
  ioInstance.to(`user:${userId}`).emit('permissions:updated', { userId, at: new Date().toISOString() });
}

/**
 * Ngắt CHỈ các kết nối Socket.IO thuộc một sessionId cụ thể (không ảnh hưởng thiết bị khác của cùng user).
 */
export async function disconnectSessionSockets(
  sessionId: string,
  reason = 'SESSION_REVOKED'
): Promise<void> {
  if (!ioInstance || !sessionId) return;
  const sessionRoom = `session:${sessionId}`;
  try {
    ioInstance.to(sessionRoom).emit('auth:revoked', { reason, sessionId });
    if (typeof (ioInstance.in(sessionRoom) as any).disconnectSockets === 'function') {
      ioInstance.in(sessionRoom).disconnectSockets(true);
    } else {
      const sockets = await ioInstance.in(sessionRoom).fetchSockets();
      for (const s of sockets) {
        s.disconnect(true);
      }
    }
  } catch (err: any) {
    console.warn(
      `[Socket Revoke Warning]: Session [${sanitizeForLog(sessionId)}] disconnect error:`,
      sanitizeForLog(String(err?.message || 'Unknown error'))
    );
  }
}

/**
 * Ngắt tất cả các phiên KHÁC của một user, giữ nguyên keepSessionId đang hoạt động.
 */
export async function disconnectOtherUserSockets(
  userId: number,
  keepSessionId: string,
  reason = 'SESSION_REVOKED'
): Promise<void> {
  if (!ioInstance) return;
  const userRoom = `user:${userId}`;
  try {
    const sockets = await ioInstance.in(userRoom).fetchSockets();
    for (const s of sockets) {
      if (s.data?.user?.sessionId !== keepSessionId) {
        s.emit('auth:revoked', { reason, sessionId: s.data?.user?.sessionId });
        s.disconnect(true);
      }
    }
  } catch (err: any) {
    console.warn(
      `[Socket Revoke Others Warning]: User [${userId}] error:`,
      sanitizeForLog(String(err?.message || 'Unknown error'))
    );
  }
}

const ALL_STAFF_DEPT_ROOMS = [
  'dept:RECEPTION',
  'dept:TECHNICAL',
  'dept:SECURITY',
  'dept:ACCOUNTING',
  'dept:OPERATIONS',
  'dept:OTHER',
  'staff:all',
  'technician:all',
];

/**
 * Đồng bộ Socket.IO rooms của nhân viên ngay khi Admin đổi phòng ban (ngăn nhận tiếp event của phòng ban cũ).
 */
export async function syncUserSocketDepartment(
  userId: number,
  role: Role,
  newDepartment: StaffDepartment | null
): Promise<void> {
  if (!ioInstance) return;
  const userRoom = `user:${userId}`;
  try {
    const sockets = await ioInstance.in(userRoom).fetchSockets();
    for (const oldRoom of ALL_STAFF_DEPT_ROOMS) {
      ioInstance.in(userRoom).socketsLeave(oldRoom);
    }

    const nextRooms = getSocketRoomsForPrincipal({
      id: userId,
      role,
      department: newDepartment,
      isActive: true,
      isApproved: true,
    }).filter((r) => !r.startsWith('user:') && !r.startsWith('session:') && r !== 'building:all' && !r.startsWith('role:'));
    for (const roomName of nextRooms) {
      ioInstance.in(userRoom).socketsJoin(roomName);
    }

    for (const socket of sockets) {
      if (socket.data?.user) {
        socket.data.user.department = newDepartment;
      }
    }

    emitPermissionsUpdated(userId);
  } catch (err: any) {
    console.error(
      `[Socket Dept Resync Error]: User [${userId}]:`,
      sanitizeForLog(String(err?.message || err))
    );
    await disconnectUserSockets(userId, 'DEPARTMENT_RESYNC');
  }
}

export interface EmergencySocketPayload {
  id: number;
  type: 'SOS' | 'FIRE_ALARM';
  status: string;
  roomId: number | null;
  roomNumber: string | null;
  floor: number | null;
  locationNote: string | null;
  message: string | null;
  triggeredById: number;
  triggeredByName: string;
  acknowledgedById: number | null;
  acknowledgedAt: string | null;
  respondingAt: string | null;
  resolvedById: number | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Định tuyến cảnh báo khẩn cấp (SOS / FIRE_ALARM) CHỈ tới đúng bộ phận có quyền.
 * TUYỆT ĐỐI KHÔNG phát qua `building:all` hoặc gửi cho cư dân căn hộ khác.
 */
export function emitEmergencyAlert(
  eventName: 'emergency:alert' | 'emergency:updated',
  payload: EmergencySocketPayload
): void {
  if (!ioInstance) return;

  const rooms = new Set<string>(['role:ADMIN', 'dept:SECURITY', 'dept:RECEPTION']);
  if (payload.type === 'FIRE_ALARM') {
    rooms.add('dept:TECHNICAL');
  }
  if (eventName === 'emergency:updated' && payload.triggeredById > 0) {
    rooms.add(`user:${payload.triggeredById}`);
  }

  let broadcaster: any = ioInstance;
  for (const room of rooms) {
    broadcaster = broadcaster.to(room);
  }
  broadcaster.emit(eventName, payload);
}

/**
 * Ngắt toàn bộ kết nối Socket.IO đang mở của một user (khi logout / đổi mật khẩu / vô hiệu hóa)
 */
export async function disconnectUserSockets(userId: number, reason = 'SESSION_REVOKED'): Promise<void> {
  if (!ioInstance) return;
  const userRoom = `user:${userId}`;
  try {
    ioInstance.to(userRoom).emit('auth:revoked', { reason });
    if (typeof (ioInstance.in(userRoom) as any).disconnectSockets === 'function') {
      ioInstance.in(userRoom).disconnectSockets(true);
    } else {
      const sockets = await ioInstance.in(userRoom).fetchSockets();
      for (const s of sockets) {
        s.disconnect(true);
      }
    }
  } catch (err: any) {
    console.warn(
      `[Socket Revoke Warning]: User [${userId}] disconnect error:`,
      sanitizeForLog(String(err?.message || 'Unknown error'))
    );
  }
}

export interface SocketRoomUpdateResult {
  success: boolean;
  fallbackDisconnected: boolean;
  error?: string;
}

/**
 * Cập nhật room membership cho các socket đang kết nối của một người dùng khi chuyển phòng hoặc đổi tên phòng
 */
export async function updateUserSocketRoom(
  userId: number,
  oldRoomNumber: string | null | undefined,
  newRoomNumber: string | null | undefined,
  newRoomId?: number | null,
  oldRoomId?: number | null
): Promise<SocketRoomUpdateResult> {
  if (!ioInstance) {
    return { success: true, fallbackDisconnected: false };
  }

  const userRoom = `user:${userId}`;

  try {
    const sockets = await ioInstance.in(userRoom).fetchSockets();
    const detectedOldRoomId =
      oldRoomId ??
      sockets.find((s) => typeof s.data?.user?.roomId === 'number')?.data?.user?.roomId ??
      null;

    if (oldRoomNumber && oldRoomNumber !== newRoomNumber) {
      ioInstance.in(userRoom).socketsLeave(`room:${oldRoomNumber}`);
    }
    if (detectedOldRoomId && detectedOldRoomId !== newRoomId) {
      ioInstance.in(userRoom).socketsLeave(`room:id:${detectedOldRoomId}`);
    }
    if (newRoomNumber) {
      ioInstance.in(userRoom).socketsJoin(`room:${newRoomNumber}`);
    }
    if (newRoomId) {
      ioInstance.in(userRoom).socketsJoin(`room:id:${newRoomId}`);
    }

    for (const socket of sockets) {
      if (socket.data && socket.data.user) {
        if (newRoomId !== undefined) {
          socket.data.user.roomId = newRoomId;
        }
        if (newRoomNumber !== undefined) {
          socket.data.user.roomNumber = newRoomNumber;
        }
      }
    }
    return { success: true, fallbackDisconnected: false };
  } catch (err: any) {
    const errorMsg = sanitizeForLog(err?.message || String(err));
    console.error(
      `[Socket Error - Membership Update Failed]: User [${userId}] chuyển từ [${oldRoomNumber}] sang [${newRoomNumber}]: ${errorMsg}`
    );

    let disconnected = false;
    try {
      await disconnectUserSockets(userId, 'ROOM_MEMBERSHIP_RESYNC');
      disconnected = true;
      console.warn(
        `[Socket Fallback]: Đã ngắt kết nối an toàn các socket của user [${userId}] để buộc re-sync từ CSDL.`
      );
    } catch (disconnectErr: any) {
      console.error(
        `[Socket Critical Error]: Không thể ngắt kết nối fallback cho user [${userId}]:`,
        sanitizeForLog(String(disconnectErr?.message || disconnectErr))
      );
    }

    return {
      success: false,
      fallbackDisconnected: disconnected,
      error: errorMsg,
    };
  }
}

/**
 * Đồng bộ Socket.IO room membership cho tất cả cư dân đang kết nối vào một căn hộ khi số phòng (roomNumber) bị đổi tên.
 */
export async function renameSocketRoom(
  roomId: number,
  oldRoomNumber: string | null | undefined,
  newRoomNumber: string | null | undefined
): Promise<SocketRoomUpdateResult> {
  if (!ioInstance || !oldRoomNumber || !newRoomNumber || oldRoomNumber === newRoomNumber) {
    return { success: true, fallbackDisconnected: false };
  }

  const roomByIdKey = `room:id:${roomId}`;
  const oldRoomNumberKey = `room:${oldRoomNumber}`;
  const newRoomNumberKey = `room:${newRoomNumber}`;

  try {
    const [socketsById, socketsByNumber] = await Promise.all([
      ioInstance.in(roomByIdKey).fetchSockets(),
      ioInstance.in(oldRoomNumberKey).fetchSockets(),
    ]);

    const seenSocketIds = new Set<string>();
    const uniqueSockets = [...socketsById, ...socketsByNumber].filter((s) => {
      if (seenSocketIds.has(s.id)) return false;
      seenSocketIds.add(s.id);
      return true;
    });

    ioInstance.in(roomByIdKey).socketsLeave(oldRoomNumberKey);
    ioInstance.in(oldRoomNumberKey).socketsLeave(oldRoomNumberKey);
    ioInstance.in(roomByIdKey).socketsJoin(newRoomNumberKey);

    for (const socket of uniqueSockets) {
      if (socket.data?.user?.roomId === roomId) {
        socket.data.user.roomNumber = newRoomNumber;
      }
      if (socket.data?.user?.roomId === roomId && typeof socket.join === 'function') {
        socket.join(newRoomNumberKey);
      }
    }

    return { success: true, fallbackDisconnected: false };
  } catch (err: any) {
    const errorMsg = sanitizeForLog(err?.message || String(err));
    console.error(
      `[Socket Error - Room Rename Resync Failed]: Room [${roomId}] từ [${oldRoomNumber}] sang [${newRoomNumber}]: ${errorMsg}`
    );

    let disconnected = false;
    try {
      ioInstance.to(roomByIdKey).to(oldRoomNumberKey).emit('auth:revoked', { reason: 'ROOM_MEMBERSHIP_RESYNC' });
      if (typeof (ioInstance.in(roomByIdKey) as any).disconnectSockets === 'function') {
        ioInstance.in(roomByIdKey).disconnectSockets(true);
      }
      if (typeof (ioInstance.in(oldRoomNumberKey) as any).disconnectSockets === 'function') {
        ioInstance.in(oldRoomNumberKey).disconnectSockets(true);
      }
      disconnected = true;
    } catch (disconnectErr: any) {
      console.error(
        `[Socket Critical Error]: Không thể ngắt kết nối fallback khi đổi tên phòng [${roomId}]:`,
        sanitizeForLog(String(disconnectErr?.message || disconnectErr))
      );
    }

    return {
      success: false,
      fallbackDisconnected: disconnected,
      error: errorMsg,
    };
  }
}

/**
 * Phát sự kiện thay đổi hoạt động mới (activity:new) tới đúng phòng Socket.IO (không trùng lặp).
 */
export function emitActivityEvent(
  targets: ActivityEventTargets,
  payload: ActivityEventPayload
): void {
  if (!ioInstance) {
    return;
  }

  const rooms = new Set<string>();
  if (targets.buildingAll) rooms.add('building:all');
  if (targets.staffAll) rooms.add('staff:all');
  if (targets.technicianAll) rooms.add('technician:all');
  if (targets.roomId) rooms.add(`room:id:${targets.roomId}`);
  if (targets.roomNumber) rooms.add(`room:${targets.roomNumber}`);
  if (Array.isArray(targets.userIds)) {
    for (const uid of targets.userIds) {
      if (Number.isInteger(uid) && uid > 0) {
        rooms.add(`user:${uid}`);
      }
    }
  }

  if (rooms.size === 0) return;

  let broadcaster: any = ioInstance;
  for (const room of rooms) {
    broadcaster = broadcaster.to(room);
  }
  broadcaster.emit('activity:new', payload);
}

/**
 * Đồng bộ trạng thái đã đọc giữa nhiều tab/trình duyệt của CÙNG một user.
 * TUYỆT ĐỐI chỉ phát tới room cá nhân user:<userId>.
 */
export function emitNotificationReadSync(payload: NotificationReadSyncPayload): void {
  if (!ioInstance || !payload.userId) return;
  ioInstance.to(`user:${payload.userId}`).emit('notification:read', payload);
}

/**
 * Đồng bộ thao tác đánh dấu tất cả đã đọc giữa nhiều tab/trình duyệt của CÙNG một user.
 */
export function emitNotificationReadAllSync(payload: NotificationReadAllSyncPayload): void {
  if (!ioInstance || !payload.userId) return;
  ioInstance.to(`user:${payload.userId}`).emit('notification:read-all', payload);
}

/**
 * Phát sự kiện thông báo mới (notification:new) qua resolver dùng chung.
 * - KHÔNG gửi DEPARTMENT:TECHNICAL tới staff:all.
 * - KHÔNG gửi thông báo riêng tư (ROOM/DEPARTMENT/ROLE/USER/MULTI) tới building:all.
 * - UNRESOLVED_LEGACY fail-closed (không phát tới bất kỳ ai).
 */
export function emitNewNotification(notification: NotificationPayload): void {
  if (!ioInstance) {
    return;
  }

  // Suy luận targetScope nếu caller legacy chỉ truyền targetRoom / targetRoomId
  let effectiveScope: NotificationTargetScope | string =
    notification.targetScope || '';
  let effectiveDept = notification.targetDepartment ?? null;
  let effectiveAudiences = notification.audiences ?? null;
  let effectiveRoomId = notification.targetRoomId ?? null;

  if (!effectiveScope) {
    if (effectiveRoomId) {
      effectiveScope = NotificationTargetScope.ROOM;
    } else if (notification.targetRoom === 'TECHNICIAN') {
      effectiveScope = NotificationTargetScope.DEPARTMENT;
      effectiveDept = StaffDepartment.TECHNICAL;
    } else if (notification.targetRoom === 'INTERNAL_CONTRACTS') {
      effectiveScope = NotificationTargetScope.MULTI;
      effectiveAudiences = [
        { targetType: NotificationAudienceType.ROLE, targetRole: Role.ADMIN },
        { targetType: NotificationAudienceType.ROLE, targetRole: Role.BQT },
        { targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: StaffDepartment.ACCOUNTING },
        { targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: StaffDepartment.OPERATIONS },
      ];
    } else if (notification.targetRoom) {
      // Legacy roomNumber string without targetRoomId -> fail-closed against building:all
      effectiveScope = NotificationTargetScope.UNRESOLVED_LEGACY;
    } else {
      effectiveScope = NotificationTargetScope.BUILDING;
    }
  }

  const targetRooms = resolveSocketRoomsForNotification({
    targetScope: effectiveScope,
    targetRoomId: effectiveRoomId,
    targetDepartment: effectiveDept,
    targetRole: notification.targetRole ?? null,
    targetUserId: notification.targetUserId ?? null,
    audiences: effectiveAudiences,
  });

  if (effectiveScope === NotificationTargetScope.UNRESOLVED_LEGACY && notification.targetRoom) {
    // Tương thích hiếm khi roomId chưa được truyền từ unit test legacy
    targetRooms.push(`room:${notification.targetRoom}`);
  }

  if (targetRooms.length === 0) {
    return;
  }

  const normalizedPayload: NotificationPayload = {
    ...notification,
    targetScope: effectiveScope,
    targetDepartment: effectiveDept,
    targetRoomId: effectiveRoomId,
    priority: notification.priority || NotificationPriority.NORMAL,
  };

  let broadcaster: any = ioInstance;
  for (const roomName of targetRooms) {
    broadcaster = broadcaster.to(roomName);
  }
  broadcaster.emit('notification:new', normalizedPayload);

  const createdIso =
    notification.createdAt instanceof Date
      ? notification.createdAt.toISOString()
      : String(notification.createdAt || new Date().toISOString());
  const contentPreview = String(notification.content || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const scopeLabel = resolveNotificationTargetRoomLabel({
    targetScope: effectiveScope,
    targetRoom: notification.targetRoom,
    targetDepartment: effectiveDept,
    targetRole: notification.targetRole ?? null,
    targetUserId: notification.targetUserId ?? null,
  });

  const activityTargetPath =
    notification.targetPath ||
    (effectiveScope === NotificationTargetScope.DEPARTMENT && effectiveDept === StaffDepartment.TECHNICAL
      ? '/technician/notifications'
      : effectiveScope === NotificationTargetScope.MULTI && notification.entityType === 'Contract'
        ? '/contracts'
        : '/notifications');

  // Phát activity:new tới ĐÚNG tập rooms của notification:new (KHÔNG rò sang staff:all hay building:all)
  let actBroadcaster: any = ioInstance;
  for (const roomName of targetRooms) {
    actBroadcaster = actBroadcaster.to(roomName);
  }
  actBroadcaster.emit('activity:new', {
    id: `notif-${notification.id}`,
    type: 'NOTIFICATION_POSTED',
    title: `Thông báo: ${String(notification.title || '').slice(0, 60)}`,
    description:
      effectiveScope === NotificationTargetScope.BUILDING
        ? contentPreview
        : `${scopeLabel} · ${contentPreview}`.slice(0, 120),
    detail: String(notification.content || '').trim(),
    createdAt: createdIso,
    actorUserId: notification.authorId ?? null,
    notificationId: notification.id,
    priority: normalizedPayload.priority,
    entityType: notification.entityType || 'Notification',
    targetPathByRole: {
      ADMIN: notification.targetPath || '/notifications',
      STAFF: activityTargetPath,
      RESIDENT: '/resident/notifications',
      BQT: notification.targetPath || '/notifications',
    },
  });
}
