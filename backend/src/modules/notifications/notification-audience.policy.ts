// =========================================================================
// CHÍNH SÁCH ĐỐI TƯỢNG NHẬN THÔNG BÁO DÙNG CHUNG (SINGLE SOURCE OF TRUTH)
// Prompt 8/10:
//   - REST API (notifications.service.ts), Activity Feed (activity.service.ts),
//     Socket.IO (notifications.socket.ts) và Contract Reminders PHẢI dùng chung
//     cùng một tập quy tắc tại đây.
//   - Loại bỏ magic string 'TECHNICIAN' / 'INTERNAL_CONTRACTS' trong luồng mới.
//   - Fail-closed: UNRESOLVED_LEGACY không bao giờ phát hoặc trả về inbox.
// =========================================================================

import {
  NotificationAudienceType,
  NotificationTargetScope,
  Role,
  StaffDepartment,
} from '@prisma/client';

export interface NotificationAudiencePrincipal {
  id: number;
  role: Role | string;
  department?: StaffDepartment | string | null;
  roomId?: number | null;
  isActive?: boolean;
  isApproved?: boolean;
}

export interface NotificationAudienceEntry {
  targetType: NotificationAudienceType;
  targetRole?: Role | null;
  targetDepartment?: StaffDepartment | null;
  targetRoomId?: number | null;
  targetUserId?: number | null;
  audienceKey?: string;
}

export interface NotificationAudienceTarget {
  id?: number;
  targetScope: NotificationTargetScope | string;
  targetRoomId?: number | null;
  targetDepartment?: StaffDepartment | string | null;
  targetRole?: Role | string | null;
  targetUserId?: number | null;
  audiences?: NotificationAudienceEntry[] | null;
}

export const RESERVED_ROOM_NUMBERS = new Set(['TECHNICIAN', 'INTERNAL_CONTRACTS']);

export const INTERNAL_CONTRACTS_AUDIENCES: Array<{
  audienceKey: string;
  targetType: NotificationAudienceType;
  targetRole: Role | null;
  targetDepartment: StaffDepartment | null;
  targetRoomId: number | null;
  targetUserId: number | null;
}> = [
  {
    audienceKey: 'ROLE:ADMIN',
    targetType: NotificationAudienceType.ROLE,
    targetRole: Role.ADMIN,
    targetDepartment: null,
    targetRoomId: null,
    targetUserId: null,
  },
  {
    audienceKey: 'ROLE:BQT',
    targetType: NotificationAudienceType.ROLE,
    targetRole: Role.BQT,
    targetDepartment: null,
    targetRoomId: null,
    targetUserId: null,
  },
  {
    audienceKey: 'DEPT:ACCOUNTING',
    targetType: NotificationAudienceType.DEPARTMENT,
    targetRole: null,
    targetDepartment: StaffDepartment.ACCOUNTING,
    targetRoomId: null,
    targetUserId: null,
  },
  {
    audienceKey: 'DEPT:OPERATIONS',
    targetType: NotificationAudienceType.DEPARTMENT,
    targetRole: null,
    targetDepartment: StaffDepartment.OPERATIONS,
    targetRoomId: null,
    targetUserId: null,
  },
];

export const ALLOWED_NOTIFICATION_PATH_PREFIXES = [
  '/dashboard',
  '/notifications',
  '/announcements',
  '/account',
  '/tickets',
  '/quotes',
  '/emergency',
  '/billing',
  '/finance',
  '/meters',
  '/rooms',
  '/residents',
  '/households',
  '/vehicles',
  '/documents',
  '/feedback',
  '/assets',
  '/maintenance',
  '/inventory',
  '/vendors',
  '/contracts',
  '/operations',
  '/security',
  '/reports',
  '/bqt',
  '/technician',
  '/admin',
  '/resident',
];

/**
 * Kiểm duyệt đường dẫn nội bộ (targetPath) theo allowlist.
 * Chặn URL bên ngoài, javascript:, data:, protocol-relative //, path traversal ..
 */
export function validateNotificationTargetPath(raw: unknown): {
  isValid: boolean;
  value: string | null;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { isValid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { isValid: false, value: null, error: 'Đường dẫn đích (targetPath) phải là chuỗi.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { isValid: true, value: null };
  if (trimmed.length > 250) {
    return { isValid: false, value: null, error: 'Đường dẫn đích vượt quá 250 ký tự.' };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F\\]/.test(trimmed)) {
    return { isValid: false, value: null, error: 'Đường dẫn đích chứa ký tự điều khiển không hợp lệ.' };
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return { isValid: false, value: null, error: 'Đường dẫn đích phải là đường dẫn nội bộ bắt đầu bằng "/".' };
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('data:') || lower.includes('vbscript:') || trimmed.includes('://')) {
    return { isValid: false, value: null, error: 'Đường dẫn đích không được chứa giao thức bên ngoài.' };
  }
  const pathname = trimmed.split('?')[0].split('#')[0];
  if (pathname.split('/').some((seg) => seg === '..')) {
    return { isValid: false, value: null, error: 'Đường dẫn đích không được chứa "..".' };
  }
  const allowed = ALLOWED_NOTIFICATION_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!allowed) {
    return { isValid: false, value: null, error: `Đường dẫn đích [${pathname}] không nằm trong danh sách cho phép.` };
  }
  return { isValid: true, value: trimmed };
}

/**
 * Sinh khóa audience deterministic để đảm bảo UNIQUE(notificationId, audienceKey).
 */
export function buildAudienceKey(entry: NotificationAudienceEntry): string {
  switch (entry.targetType) {
    case NotificationAudienceType.ROLE:
      if (!entry.targetRole) throw new Error('ROLE audience yêu cầu targetRole.');
      return `ROLE:${entry.targetRole}`;
    case NotificationAudienceType.DEPARTMENT:
      if (!entry.targetDepartment) throw new Error('DEPARTMENT audience yêu cầu targetDepartment.');
      return `DEPT:${entry.targetDepartment}`;
    case NotificationAudienceType.ROOM:
      if (!entry.targetRoomId || !Number.isInteger(entry.targetRoomId) || entry.targetRoomId <= 0) {
        throw new Error('ROOM audience yêu cầu targetRoomId nguyên dương.');
      }
      return `ROOM:${entry.targetRoomId}`;
    case NotificationAudienceType.USER:
      if (!entry.targetUserId || !Number.isInteger(entry.targetUserId) || entry.targetUserId <= 0) {
        throw new Error('USER audience yêu cầu targetUserId nguyên dương.');
      }
      return `USER:${entry.targetUserId}`;
    default:
      throw new Error(`targetType không hợp lệ: ${String(entry.targetType)}`);
  }
}

export function normalizeAudienceEntries(entries: NotificationAudienceEntry[]) {
  const map = new Map<string, ReturnType<typeof toAudienceRow>>();
  for (const raw of entries) {
    const row = toAudienceRow(raw);
    map.set(row.audienceKey, row);
  }
  return Array.from(map.values());
}

function toAudienceRow(entry: NotificationAudienceEntry) {
  const audienceKey = buildAudienceKey(entry);
  return {
    audienceKey,
    targetType: entry.targetType,
    targetRole: entry.targetType === NotificationAudienceType.ROLE ? (entry.targetRole ?? null) : null,
    targetDepartment:
      entry.targetType === NotificationAudienceType.DEPARTMENT ? (entry.targetDepartment ?? null) : null,
    targetRoomId: entry.targetType === NotificationAudienceType.ROOM ? (entry.targetRoomId ?? null) : null,
    targetUserId: entry.targetType === NotificationAudienceType.USER ? (entry.targetUserId ?? null) : null,
  };
}

/**
 * Xây dựng Prisma WHERE clause xác định chính xác tập Notification mà principal được phép nhận.
 * Fail-closed: UNRESOLVED_LEGACY không bao giờ khớp.
 */
export function buildNotificationAudienceWhere(principal: NotificationAudiencePrincipal): Record<string, any> {
  if (principal.isActive === false) {
    return { id: -1 };
  }
  const role = principal.role as Role;
  if (role === Role.RESIDENT && principal.isApproved === false) {
    return { id: -1 };
  }

  const branches: Array<Record<string, any>> = [
    { targetScope: NotificationTargetScope.BUILDING },
    { targetScope: NotificationTargetScope.USER, targetUserId: principal.id },
    { targetScope: NotificationTargetScope.ROLE, targetRole: role },
  ];

  const multiOr: Array<Record<string, any>> = [
    { targetType: NotificationAudienceType.USER, targetUserId: principal.id },
    { targetType: NotificationAudienceType.ROLE, targetRole: role },
  ];

  if (role === Role.RESIDENT && principal.roomId && Number.isInteger(principal.roomId) && principal.roomId > 0) {
    branches.push({ targetScope: NotificationTargetScope.ROOM, targetRoomId: principal.roomId });
    multiOr.push({ targetType: NotificationAudienceType.ROOM, targetRoomId: principal.roomId });
  }

  if (role === Role.STAFF && principal.department && principal.department !== StaffDepartment.UNASSIGNED) {
    const dept = principal.department as StaffDepartment;
    branches.push({ targetScope: NotificationTargetScope.DEPARTMENT, targetDepartment: dept });
    multiOr.push({ targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: dept });
  }

  branches.push({
    targetScope: NotificationTargetScope.MULTI,
    audiences: { some: { OR: multiOr } },
  });

  return { OR: branches };
}

/**
 * Đánh giá in-memory tương đương 100% với buildNotificationAudienceWhere.
 */
export function canPrincipalReceiveNotification(
  principal: NotificationAudiencePrincipal,
  notification: NotificationAudienceTarget
): boolean {
  if (principal.isActive === false) return false;
  const role = principal.role as Role;
  if (role === Role.RESIDENT && principal.isApproved === false) return false;

  const scope = notification.targetScope as NotificationTargetScope;
  switch (scope) {
    case NotificationTargetScope.BUILDING:
      return true;
    case NotificationTargetScope.ROOM:
      return role === Role.RESIDENT && Boolean(principal.roomId) && principal.roomId === notification.targetRoomId;
    case NotificationTargetScope.DEPARTMENT:
      return (
        role === Role.STAFF &&
        Boolean(principal.department) &&
        principal.department !== StaffDepartment.UNASSIGNED &&
        principal.department === notification.targetDepartment
      );
    case NotificationTargetScope.ROLE:
      return role === notification.targetRole;
    case NotificationTargetScope.USER:
      return principal.id === notification.targetUserId;
    case NotificationTargetScope.MULTI: {
      const list = Array.isArray(notification.audiences) ? notification.audiences : [];
      return list.some((a) => {
        if (a.targetType === NotificationAudienceType.USER) return a.targetUserId === principal.id;
        if (a.targetType === NotificationAudienceType.ROLE) return a.targetRole === role;
        if (a.targetType === NotificationAudienceType.ROOM) {
          return role === Role.RESIDENT && Boolean(principal.roomId) && a.targetRoomId === principal.roomId;
        }
        if (a.targetType === NotificationAudienceType.DEPARTMENT) {
          return (
            role === Role.STAFF &&
            Boolean(principal.department) &&
            principal.department !== StaffDepartment.UNASSIGNED &&
            a.targetDepartment === principal.department
          );
        }
        return false;
      });
    }
    case NotificationTargetScope.UNRESOLVED_LEGACY:
    default:
      return false;
  }
}

/**
 * Tập Socket.IO rooms mà một principal gia nhập khi kết nối.
 * Bảo đảm đồng nhất tuyệt đối với resolveSocketRoomsForNotification().
 */
export function getSocketRoomsForPrincipal(
  principal: NotificationAudiencePrincipal & { sessionId?: string }
): string[] {
  const rooms = new Set<string>();
  rooms.add(`user:${principal.id}`);
  if (principal.sessionId) rooms.add(`session:${principal.sessionId}`);

  if (principal.isActive === false) return Array.from(rooms);
  if (principal.role === Role.RESIDENT && principal.isApproved === false) {
    return Array.from(rooms);
  }

  rooms.add('building:all');
  rooms.add(`role:${principal.role}`);

  if (
    principal.role === Role.STAFF &&
    principal.department &&
    principal.department !== StaffDepartment.UNASSIGNED
  ) {
    rooms.add(`dept:${principal.department}`);
    if (principal.department === StaffDepartment.TECHNICAL) {
      rooms.add('technician:all');
    } else if (
      principal.department === StaffDepartment.RECEPTION ||
      principal.department === StaffDepartment.OPERATIONS ||
      principal.department === StaffDepartment.ACCOUNTING
    ) {
      rooms.add('staff:all');
    }
  } else if (principal.role === Role.ADMIN) {
    rooms.add('staff:all');
  }

  if (principal.role === Role.RESIDENT && principal.roomId && principal.roomId > 0) {
    rooms.add(`room:id:${principal.roomId}`);
  }

  return Array.from(rooms);
}

/**
 * Phân giải danh sách Socket.IO room đích cho một Notification.
 * TUYỆT ĐỐI không gửi DEPARTMENT:TECHNICAL vào staff:all và không gửi riêng tư vào building:all.
 */
export function resolveSocketRoomsForNotification(notification: NotificationAudienceTarget): string[] {
  const rooms = new Set<string>();
  const scope = notification.targetScope as NotificationTargetScope;

  switch (scope) {
    case NotificationTargetScope.BUILDING:
      rooms.add('building:all');
      break;
    case NotificationTargetScope.ROOM:
      if (notification.targetRoomId && notification.targetRoomId > 0) {
        rooms.add(`room:id:${notification.targetRoomId}`);
      }
      break;
    case NotificationTargetScope.DEPARTMENT:
      if (notification.targetDepartment && notification.targetDepartment !== StaffDepartment.UNASSIGNED) {
        rooms.add(`dept:${notification.targetDepartment}`);
      }
      break;
    case NotificationTargetScope.ROLE:
      if (notification.targetRole) {
        rooms.add(`role:${notification.targetRole}`);
      }
      break;
    case NotificationTargetScope.USER:
      if (notification.targetUserId && notification.targetUserId > 0) {
        rooms.add(`user:${notification.targetUserId}`);
      }
      break;
    case NotificationTargetScope.MULTI: {
      const list = Array.isArray(notification.audiences) ? notification.audiences : [];
      for (const a of list) {
        if (a.targetType === NotificationAudienceType.ROLE && a.targetRole) {
          rooms.add(`role:${a.targetRole}`);
        } else if (
          a.targetType === NotificationAudienceType.DEPARTMENT &&
          a.targetDepartment &&
          a.targetDepartment !== StaffDepartment.UNASSIGNED
        ) {
          rooms.add(`dept:${a.targetDepartment}`);
        } else if (a.targetType === NotificationAudienceType.ROOM && a.targetRoomId && a.targetRoomId > 0) {
          rooms.add(`room:id:${a.targetRoomId}`);
        } else if (a.targetType === NotificationAudienceType.USER && a.targetUserId && a.targetUserId > 0) {
          rooms.add(`user:${a.targetUserId}`);
        }
      }
      break;
    }
    case NotificationTargetScope.UNRESOLVED_LEGACY:
    default:
      break;
  }

  return Array.from(rooms);
}

/**
 * Helper phát hiện targetRoom legacy string khi kiểm tra/cảnh báo tương thích.
 */
export function resolveNotificationTargetRoomLabel(notification: {
  targetScope?: NotificationTargetScope | string;
  targetRoom?: string | null;
  targetDepartment?: StaffDepartment | string | null;
  targetRole?: Role | string | null;
  targetUserId?: number | null;
  room?: { roomNumber?: string | null } | null;
}): string {
  if (notification.targetScope === NotificationTargetScope.BUILDING) return 'Toàn tòa nhà';
  if (notification.targetScope === NotificationTargetScope.ROOM) {
    return notification.room?.roomNumber || notification.targetRoom || 'Căn hộ cụ thể';
  }
  if (notification.targetScope === NotificationTargetScope.DEPARTMENT) {
    return `Bộ phận ${notification.targetDepartment || ''}`.trim();
  }
  if (notification.targetScope === NotificationTargetScope.ROLE) {
    return `Vai trò ${notification.targetRole || ''}`.trim();
  }
  if (notification.targetScope === NotificationTargetScope.USER) {
    return `Tài khoản #${notification.targetUserId ?? ''}`;
  }
  if (notification.targetScope === NotificationTargetScope.MULTI) {
    return 'Nhóm nội bộ đã chỉ định';
  }
  return 'Chưa xác định (Legacy)';
}
