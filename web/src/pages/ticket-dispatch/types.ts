// =========================================================================
// KIỂU DỮ LIỆU & HELPER CHO TRANG ĐIỀU PHỐI SỰ CỐ (TICKET DISPATCH)
// =========================================================================

export type TicketStatusType = 'PENDING' | 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CLOSED' | 'CANCELLED';
export type TicketTypeValue = 'BUILDING_MAINTENANCE' | 'PAID_REPAIR';
export type TicketPriorityValue = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TicketSlaStatusValue = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'MET' | 'NONE';

export interface TicketRoomRelation {
  id: number;
  roomNumber: string;
  floor?: number;
}

export interface TicketResidentRelation {
  id: number;
  fullName: string;
  phone?: string | null;
  email?: string | null;
}

export interface TicketTechnicianRelation {
  id: number;
  fullName: string;
  phone?: string | null;
  username?: string;
  role?: string;
}

export interface TicketItem {
  id: number;
  title?: string | null;
  category: string;
  description: string;
  mediaUrl?: string | null;
  mediaUrls?: string[];
  mediaAssets?: Array<{ id?: number; publicId?: string; url: string; resourceType?: string; purpose?: string }>;
  completedMediaUrl?: string | null;
  status: TicketStatusType;
  ticketType?: TicketTypeValue;
  priority?: TicketPriorityValue;
  slaDueAt?: string | null;
  slaStatus?: TicketSlaStatusValue;
  cancellationReason?: string | null;
  roomId?: number | null;
  residentId: number;
  technicianId?: number | null;
  isDuplicate: boolean;
  createdAt: string;
  updatedAt: string;
  room?: TicketRoomRelation | null;
  resident?: TicketResidentRelation | null;
  technician?: TicketTechnicianRelation | null;
}

export interface TechnicianUser {
  id: number;
  username: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  role: string;
  isActive?: boolean;
}

export interface RoomOption {
  id: number;
  roomNumber: string;
  floor: number;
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

export function isSafeMediaUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  return lower.startsWith('http://') || lower.startsWith('https://');
}
