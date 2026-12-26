// =========================================================================
// KIỂU DỮ LIỆU ĐỐI TƯỢNG THÔNG BÁO (ANNOUNCEMENTS TYPES)
// =========================================================================

export interface NotificationAuthor {
  id: number;
  fullName?: string | null;
  role?: string;
  username?: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  content: string;
  targetScope?: 'BUILDING' | 'ROOM' | 'DEPARTMENT' | 'ROLE' | 'USER' | 'MULTI' | 'UNRESOLVED_LEGACY';
  targetDepartment?: string | null;
  targetRole?: string | null;
  targetUserId?: number | null;
  targetRoom?: string | null;
  targetRoomId?: number | null;
  priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  entityType?: string | null;
  targetPath?: string | null;
  isRead?: boolean;
  readAt?: string | null;
  authorId?: number | null;
  author?: NotificationAuthor | null;
  createdAt: string;
}

export interface RoomOption {
  id: number;
  roomNumber: string;
  floor?: number;
}

export const TECHNICIAN_NOTIFICATION_TARGET = 'TECHNICIAN';

export type ScopeFilterType = 'ALL' | 'GENERAL' | 'TARGETED' | 'TECHNICIAN';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiErrorShape {
  status?: number;
  message?: string;
  data?: unknown;
}
