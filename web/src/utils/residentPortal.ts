// =========================================================================
// TIỆN ÍCH & KIỂU DỮ LIỆU PORTAL CƯ DÂN (RESIDENT PORTAL HELPERS)
// Đồng bộ nghiệp vụ từ ứng dụng Cư dân sang Web Portal.
// =========================================================================

import { validateWebPassword } from './auth.ts';
export {
  formatResidentMoney,
  computeResidentRemainingAmount,
} from './money.ts';

export type ResidentTicketStatus =
  | 'PENDING'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CLOSED'
  | 'CANCELLED';

export type TicketTypeValue = 'BUILDING_MAINTENANCE' | 'PAID_REPAIR';
export type TicketPriorityValue = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TicketSlaStatusValue = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'MET' | 'NONE';

export interface ResidentRoomInfo {
  id: number;
  roomNumber: string;
  floor: number;
  area: string | number;
  status: string;
}

export interface ResidentProfile {
  id: number;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: string;
  isApproved: boolean;
  isActive?: boolean;
  roomId: number | null;
  room?: ResidentRoomInfo | null;
}

export interface ResidentPaymentRecord {
  id: number;
  amount: string | number;
  paidAt: string;
  paymentMethod: string;
  transactionCode?: string | null;
  note?: string | null;
}

export interface ResidentInvoiceLineItem {
  id: number;
  category: string;
  description: string;
  quantity: string | number;
  unit: string;
  unitPrice: string | number;
  lineTotal: string | number;
  sourceType?: string;
}

export interface ResidentInvoiceAdjustment {
  id: number;
  adjustmentType: 'DEBIT' | 'CREDIT';
  amount: string | number;
  reason: string;
  status: string;
  postedAt?: string | null;
}

export interface ResidentInvoice {
  id: number;
  month: string;
  invoiceKind?: 'MONTHLY' | 'REPAIR';
  workflowStatus?: 'DRAFT' | 'PENDING_APPROVAL' | 'ISSUED' | 'VOIDED';
  managementFee: string | number;
  parkingFee: string | number;
  waterFee: string | number;
  electricFee?: string | number;
  repairFee?: string | number;
  otherFee: string | number;
  adjustmentTotal?: string | number;
  totalAmount: string | number;
  paidAmount: string | number;
  status: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  dueDate: string | null;
  payments?: ResidentPaymentRecord[] | null;
  lineItems?: ResidentInvoiceLineItem[] | null;
  adjustments?: ResidentInvoiceAdjustment[] | null;
}

export interface ResidentVietQr {
  invoiceId: number;
  roomNumber?: string;
  totalAmount?: string | number;
  paidAmount: string | number;
  remainingAmount: string | number;
  isFullyPaid: boolean;
  bankId?: string | null;
  accountNo?: string | null;
  accountName?: string | null;
  transferContent?: string | null;
  vietQrUrl: string | null;
}

export interface ResidentNotice {
  id: number;
  title: string;
  content: string;
  targetRoom: string | null;
  targetRoomId?: number | null;
  targetScope?: string;
  targetDepartment?: string | null;
  priority?: string;
  entityType?: string | null;
  targetPath?: string | null;
  isRead?: boolean;
  readAt?: string | null;
  createdAt: string;
  author?: {
    id?: number;
    fullName?: string | null;
    username?: string | null;
    role?: string;
  } | null;
}

export interface ResidentTicket {
  id: number;
  title: string | null;
  category: string;
  description: string;
  mediaUrl?: string | null;
  mediaUrls?: string[];
  mediaAssets?: Array<{ id?: number; publicId?: string; url: string; resourceType?: string; purpose?: string }>;
  completedMediaUrl?: string | null;
  status: ResidentTicketStatus;
  ticketType?: TicketTypeValue;
  priority?: TicketPriorityValue;
  slaDueAt?: string | null;
  slaStatus?: TicketSlaStatusValue;
  cancellationReason?: string | null;
  residentId: number;
  roomId: number | null;
  isDuplicate: boolean;
  createdAt: string;
  updatedAt: string;
  rating: number | null;
  ratingComment: string | null;
  materials?: string | null;
  room?: { id?: number; roomNumber: string; floor?: number } | null;
  technician?: { id?: number; fullName: string; phone: string | null } | null;
}

export interface ResidentFeedback {
  id: number;
  title: string;
  content: string;
  reply: string | null;
  isResolved: boolean;
  createdAt: string;
  repliedAt: string | null;
}

export const RESIDENT_TICKET_STEPS: { status: ResidentTicketStatus; label: string }[] = [
  { status: 'PENDING', label: 'Mới gửi' },
  { status: 'ASSIGNED', label: 'Đã gán thợ' },
  { status: 'IN_PROGRESS', label: 'Đang sửa' },
  { status: 'COMPLETED', label: 'Đã sửa xong' },
  { status: 'CLOSED', label: 'Đóng phiếu' },
];

export const TICKET_TYPE_LABELS: Record<TicketTypeValue, string> = {
  BUILDING_MAINTENANCE: 'Sự cố chung cư (Miễn phí)',
  PAID_REPAIR: 'Sửa chữa có phí (Cần báo giá)',
};

export const TICKET_PRIORITY_LABELS: Record<TicketPriorityValue, string> = {
  LOW: 'Thấp',
  MEDIUM: 'Trung bình',
  HIGH: 'Cao',
  URGENT: 'Khẩn cấp',
};

export const TICKET_SLA_LABELS: Record<TicketSlaStatusValue, string> = {
  ON_TRACK: 'Đúng hạn',
  AT_RISK: 'Sắp đến hạn',
  OVERDUE: 'Quá hạn SLA',
  MET: 'Đạt SLA',
  NONE: 'Không áp dụng',
};

export const RESIDENT_INVOICE_STATUS_LABELS: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PARTIALLY_PAID: 'Thanh toán một phần',
  PAID: 'Đã hoàn thành thanh toán',
};

export const RESIDENT_ROOM_STATUS_LABELS: Record<string, string> = {
  OCCUPIED: 'Đang có cư dân ở',
  VACANT: 'Phòng trống',
  MAINTENANCE: 'Đang bảo trì',
};

export function getResidentRoomStatusLabel(status?: string | null): string {
  if (!status) return 'Chưa xác định';
  return RESIDENT_ROOM_STATUS_LABELS[status] ?? status;
}

export function getResidentTicketStatusLabel(status: string): string {
  if (status === 'CANCELLED') return 'Đã hủy';
  return RESIDENT_TICKET_STEPS.find((step) => step.status === status)?.label ?? status;
}

export function isValidResidentMonth(value: string): boolean {
  return value === '' || /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/**
 * Chuẩn hóa kỳ hóa đơn từ `YYYY-MM` hoặc `MM/YYYY` (cho phép khoảng trắng thừa).
 */
export function normalizeResidentMonth(value: string): string | null {
  const text = value.trim();
  if (!text) return '';
  const yearFirst = /^(\d{4})(?:\s*[-/]\s*|\s+)(\d{1,2})$/.exec(text);
  const monthFirst = /^(\d{1,2})(?:\s*[-/]\s*|\s+)(\d{4})$/.exec(text);
  if (!yearFirst && !monthFirst) return null;
  const year = yearFirst ? yearFirst[1] : monthFirst![2];
  const month = yearFirst ? yearFirst[2] : monthFirst![1];
  const result = `${year}-${month.padStart(2, '0')}`;
  return isValidResidentMonth(result) ? result : null;
}

export function formatResidentDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('vi-VN');
}

export function formatResidentDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN');
}

export type ResidentInvoiceDueState = 'paid' | 'overdue' | 'due_soon' | 'normal' | 'none';

export interface ResidentInvoiceDueInfo {
  state: ResidentInvoiceDueState;
  daysDiff: number | null;
  label: string;
  shortLabel: string;
  isAlert: boolean;
}

const MS_PER_DAY = 86_400_000;

/**
 * Đánh giá thời hạn thanh toán hóa đơn cư dân theo ngày lịch địa phương.
 * Cảnh báo khung đỏ khi hóa đơn chưa thanh toán đã quá hạn (daysDiff < 0)
 * hoặc còn tối đa 1 ngày đến hạn kết toán (daysDiff === 0 || daysDiff === 1).
 */
export function getResidentInvoiceDueInfo(
  invoice: Pick<ResidentInvoice, 'status' | 'dueDate'>,
  now: Date = new Date()
): ResidentInvoiceDueInfo {
  if (invoice.status === 'PAID') {
    return {
      state: 'paid',
      daysDiff: null,
      label: 'Đã hoàn thành thanh toán',
      shortLabel: 'Đã hoàn thành thanh toán',
      isAlert: false,
    };
  }

  if (!invoice.dueDate) {
    return {
      state: 'none',
      daysDiff: null,
      label: 'Chưa có hạn thanh toán',
      shortLabel: 'Chưa thiết lập',
      isAlert: false,
    };
  }

  const due = new Date(invoice.dueDate);
  if (Number.isNaN(due.getTime())) {
    return {
      state: 'none',
      daysDiff: null,
      label: 'Chưa có hạn thanh toán',
      shortLabel: 'Chưa thiết lập',
      isAlert: false,
    };
  }

  const dueUtcDay = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  const nowUtcDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const daysDiff = Math.round((dueUtcDay - nowUtcDay) / MS_PER_DAY);

  if (daysDiff < 0) {
    const overdueDays = Math.abs(daysDiff);
    return {
      state: 'overdue',
      daysDiff,
      label: `Quá hạn thanh toán ${overdueDays} ngày`,
      shortLabel: `Quá hạn ${overdueDays} ngày`,
      isAlert: true,
    };
  }

  if (daysDiff === 0) {
    return {
      state: 'due_soon',
      daysDiff: 0,
      label: 'Hết hạn thanh toán hôm nay',
      shortLabel: 'Hết hạn hôm nay',
      isAlert: true,
    };
  }

  if (daysDiff === 1) {
    return {
      state: 'due_soon',
      daysDiff: 1,
      label: 'Còn 1 ngày đến hạn thanh toán',
      shortLabel: 'Còn 1 ngày',
      isAlert: true,
    };
  }

  return {
    state: 'normal',
    daysDiff,
    label: `Còn ${daysDiff} ngày đến hạn thanh toán`,
    shortLabel: `Còn ${daysDiff} ngày`,
    isAlert: false,
  };
}

export function isSafeHttpsQrUrl(value: string | null | undefined): boolean {
  return typeof value === 'string' && /^https:\/\/[^\s]+$/i.test(value.trim());
}

export function friendlyVietQrError(rawError: string): string {
  if (!rawError) return '';
  if (
    rawError.includes('BQL_BANK_ID') ||
    rawError.includes('BQL_ACCOUNT_NO') ||
    rawError.includes('ALLOW_DEMO_VIETQR') ||
    rawError.includes('tài khoản ngân hàng')
  ) {
    return 'Dịch vụ tạo mã QR thanh toán tạm thời chưa sẵn sàng. Vui lòng liên hệ Ban quản lý để nhận thông tin chuyển khoản.';
  }
  return rawError;
}

export function validateResidentPasswordChange(
  current: string,
  next: string,
  confirm: string
): string | null {
  if (!current) return 'Nhập mật khẩu hiện tại.';
  const policyErr = validateWebPassword(next, 'Mật khẩu mới');
  if (policyErr) return policyErr;
  if (next === current) return 'Mật khẩu mới phải khác mật khẩu hiện tại.';
  if (next !== confirm) return 'Xác nhận mật khẩu không khớp.';
  return null;
}

export function validateResidentTicketInput(
  title: string,
  category: string,
  description: string
): string {
  if (title.trim().length > 100) return 'Tiêu đề không được vượt quá 100 ký tự.';
  if (!category.trim() || category.trim().length > 50) return 'Danh mục cần từ 1 đến 50 ký tự.';
  if (description.trim().length < 5 || description.trim().length > 2000) {
    return 'Mô tả cần từ 5 đến 2000 ký tự.';
  }
  return '';
}

export function validateResidentFeedbackInput(title: string, content: string): string {
  if (title.trim().length < 3 || title.trim().length > 200) return 'Tiêu đề cần từ 3 đến 200 ký tự.';
  if (content.trim().length < 5 || content.trim().length > 2000) return 'Nội dung cần từ 5 đến 2000 ký tự.';
  if (
    [title, content].some(
      (value) => /data:(image|video|application)\/[a-zA-Z0-9.+-]+;base64,/i.test(value) || value.includes(';base64,')
    )
  ) {
    return 'Không gửi dữ liệu Base64 trong góp ý.';
  }
  return '';
}

export const RESIDENT_REWORK_REASON_MIN = 5;
export const RESIDENT_REWORK_REASON_MAX = 500;

export function validateResidentReworkReason(reason: string): string {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (trimmed.length < RESIDENT_REWORK_REASON_MIN) {
    return `Vui lòng nhập lý do yêu cầu sửa lại (tối thiểu ${RESIDENT_REWORK_REASON_MIN} ký tự).`;
  }
  if (trimmed.length > RESIDENT_REWORK_REASON_MAX) {
    return `Lý do yêu cầu sửa lại tối đa ${RESIDENT_REWORK_REASON_MAX} ký tự.`;
  }
  if (/data:(image|video|application)\/[a-zA-Z0-9.+-]+;base64,/i.test(trimmed) || trimmed.includes(';base64,')) {
    return 'Lý do yêu cầu sửa lại không được chứa dữ liệu Base64.';
  }
  return '';
}

export function buildResidentReworkPayload(reworkReason: string): {
  status: 'IN_PROGRESS';
  reworkReason: string;
} {
  return {
    status: 'IN_PROGRESS',
    reworkReason: String(reworkReason || '').trim(),
  };
}

export function validateResidentRatingInput(
  status: string | undefined,
  rating: number,
  accepted: boolean,
  comment: string
): string {
  if (status !== 'COMPLETED') return 'Phiếu chưa sẵn sàng nghiệm thu.';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return 'Chọn điểm đánh giá từ 1 đến 5 sao.';
  }
  if (!accepted) return 'Vui lòng xác nhận đã kiểm tra việc sửa chữa.';
  if (comment.length > 500) return 'Nhận xét tối đa 500 ký tự.';
  return '';
}
