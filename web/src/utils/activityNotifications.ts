// =========================================================================
// TIỆN ÍCH THUẦN CHO CHUÔNG THÔNG BÁO HOẠT ĐỘNG & DEEP-LINK (PROMPT 8/10)
// Giữ nguyên các pure exports cho tương thích design-system-dashboard.test.js & auth-rbac.test.js.
// Trạng thái đã đọc chính thức được lưu trên PostgreSQL (NotificationRead).
// =========================================================================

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

export type NotificationPriorityValue = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';

export interface ActivityItem {
  id: string;
  type: ActivityEventType;
  title: string;
  description: string;
  detail?: string;
  createdAt: string;
  actorUserId?: number | null;
  targetPath: string;
  notificationId?: number | null;
  priority?: NotificationPriorityValue | string;
  entityType?: string;
  isRead?: boolean;
  readAt?: string | null;
}

export interface ActivityReadState {
  lastReadAt: string;
  readIds: string[];
}

export const ACTIVITY_READ_STORAGE_PREFIX = 'activity_read_state_v1:';
export const DEFAULT_UNREAD_WINDOW_MS = 24 * 60 * 60 * 1000;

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
  '/technician',
  '/admin',
  '/resident',
];

export function isSafeInternalTargetPath(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 250) return false;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  const lower = trimmed.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('data:') || lower.includes('vbscript:') || trimmed.includes('://')) {
    return false;
  }
  const pathname = trimmed.split('?')[0].split('#')[0];
  if (pathname.split('/').some((seg) => seg === '..')) return false;
  return ALLOWED_NOTIFICATION_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function getNotificationPriorityMeta(priority?: string | null): {
  label: string;
  className: string;
} {
  switch (String(priority || 'NORMAL').toUpperCase()) {
    case 'URGENT':
      return { label: 'Khẩn cấp', className: 'bg-rose-100 text-rose-700 border border-rose-200' };
    case 'HIGH':
      return { label: 'Cao', className: 'bg-amber-100 text-amber-800 border border-amber-200' };
    case 'LOW':
      return { label: 'Thấp', className: 'bg-slate-100 text-slate-600 border border-slate-200' };
    default:
      return { label: 'Bình thường', className: 'bg-sky-50 text-sky-700 border border-sky-200' };
  }
}

export function createDefaultReadState(now: number = Date.now()): ActivityReadState {
  return {
    lastReadAt: new Date(now - DEFAULT_UNREAD_WINDOW_MS).toISOString(),
    readIds: [],
  };
}

export function isActivityItemUnread(
  item: Pick<ActivityItem, 'id' | 'createdAt' | 'actorUserId' | 'isRead'>,
  currentUserId: number | null | undefined,
  readState: ActivityReadState
): boolean {
  if (!item || !item.id) return false;
  if (typeof item.isRead === 'boolean') {
    return !item.isRead;
  }
  if (currentUserId && item.actorUserId && item.actorUserId === currentUserId) {
    return false;
  }
  if (Array.isArray(readState.readIds) && readState.readIds.includes(item.id)) {
    return false;
  }
  const itemMs = new Date(item.createdAt).getTime();
  const cutoffMs = new Date(readState.lastReadAt).getTime();
  if (Number.isNaN(itemMs)) return false;
  if (Number.isNaN(cutoffMs)) return true;
  return itemMs > cutoffMs;
}

export function countUnreadActivities(
  items: ReadonlyArray<Pick<ActivityItem, 'id' | 'createdAt' | 'actorUserId' | 'isRead'>>,
  currentUserId: number | null | undefined,
  readState: ActivityReadState
): number {
  let count = 0;
  for (const item of items) {
    if (isActivityItemUnread(item, currentUserId, readState)) {
      count += 1;
    }
  }
  return count;
}

export function formatRelativeTimeVi(isoDate: string | null | undefined, nowMs: number = Date.now()): string {
  if (!isoDate) return '';
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return '';

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    const remMin = diffMin % 60;
    return remMin > 0 && diffHour < 6 ? `${diffHour} giờ ${remMin} phút trước` : `${diffHour} giờ trước`;
  }

  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} ngày trước`;

  return new Date(ts).toLocaleDateString('vi-VN');
}

export function getActivitySeeAllPath(_role?: string | null): string {
  return '/notifications';
}

export function getActivityTypeLabel(type: ActivityEventType): string {
  switch (type) {
    case 'TICKET_CREATED':
    case 'TICKET_ASSIGNED':
    case 'TICKET_UPDATED':
    case 'TICKET_RATED':
      return 'Sự cố kỹ thuật';
    case 'FEEDBACK_CREATED':
    case 'FEEDBACK_REPLIED':
      return 'Góp ý & Phản ánh';
    case 'INVOICE_CREATED':
    case 'PAYMENT_RECORDED':
      return 'Hóa đơn & Thu phí';
    case 'NOTIFICATION_POSTED':
      return 'Thông báo tòa nhà';
    case 'USER_CREATED':
      return 'Tài khoản hệ thống';
    default:
      return 'Hoạt động hệ thống';
  }
}
