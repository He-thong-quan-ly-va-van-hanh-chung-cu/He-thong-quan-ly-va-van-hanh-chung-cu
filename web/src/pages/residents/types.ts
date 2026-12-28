// =========================================================================
// KIỂU DỮ LIỆU MODULE CĂN HỘ & CƯ DÂN (RESIDENTS & ROOMS TYPES) — Prompt 5/10
// =========================================================================

export type RoomStatusType = 'VACANT' | 'OCCUPIED' | 'MAINTENANCE';
export type RoomTypeValue =
  | 'STUDIO'
  | 'ONE_BEDROOM'
  | 'TWO_BEDROOM'
  | 'THREE_BEDROOM'
  | 'PENTHOUSE'
  | 'SHOPHOUSE'
  | 'OTHER';

export const ROOM_TYPE_LABELS: Record<RoomTypeValue, string> = {
  STUDIO: 'Studio',
  ONE_BEDROOM: '1 Phòng ngủ',
  TWO_BEDROOM: '2 Phòng ngủ',
  THREE_BEDROOM: '3 Phòng ngủ',
  PENTHOUSE: 'Penthouse',
  SHOPHOUSE: 'Shophouse',
  OTHER: 'Khác',
};

export interface RoomItem {
  id: number;
  roomNumber: string;
  floor: number;
  area: number;
  type?: RoomTypeValue;
  status: RoomStatusType;
  isArchived?: boolean;
  archivedAt?: string | null;
  archiveReason?: string | null;
  residentCount?: number;
  householdMemberCount?: number;
  occupantCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ResidentItem {
  id: number;
  username: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  role: string;
  roomId?: number | null;
  isApproved: boolean;
  isActive?: boolean;
  createdAt: string;
  room?: {
    id: number;
    roomNumber: string;
    floor: number;
    area: number;
    type?: RoomTypeValue;
    status?: string;
    isArchived?: boolean;
  } | null;
}

export interface RoomFormData {
  roomNumber: string;
  floor: string;
  area: string;
  type: RoomTypeValue;
  status: RoomStatusType;
}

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
  raw?: unknown;
}
