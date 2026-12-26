// =========================================================================
// KIỂU DỮ LIỆU MODULE HÓA ĐƠN & THANH TOÁN (BILLING TYPES)
// Prompt 4/10: Tách riêng electricFee/repairFee/otherFee/adjustmentTotal,
//              InvoiceLineItem, InvoiceAdjustment, PaymentReversal, workflowStatus.
// =========================================================================

export type InvoiceStatusType = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
export type InvoiceKindType = 'MONTHLY' | 'REPAIR';
export type InvoiceWorkflowStatusType = 'DRAFT' | 'PENDING_APPROVAL' | 'ISSUED' | 'VOIDED';
export type PaymentMethodType = 'VIETQR' | 'BANK_TRANSFER' | 'CASH';

export interface InvoiceLineItemRecord {
  id: number;
  category: string;
  description: string;
  quantity: number | string;
  unit: string;
  unitPrice: number | string;
  lineTotal: number | string;
  sourceType: string;
}

export interface InvoiceAdjustmentRecord {
  id: number;
  adjustmentType: 'DEBIT' | 'CREDIT';
  amount: number | string;
  reason: string;
  rejectionReason?: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'POSTED';
  createdById: number;
  approvedById?: number | null;
  createdAt: string;
  postedAt?: string | null;
}

export interface PaymentReversalRecord {
  id: number;
  paymentId: number;
  amount: number | string;
  reason: string;
  rejectionReason?: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'POSTED';
  createdById: number;
  approvedById?: number | null;
  createdAt: string;
  postedAt?: string | null;
}

export interface PaymentRecord {
  id: number;
  invoiceId: number;
  amount: number | string;
  paymentMethod: PaymentMethodType | string;
  transactionCode?: string | null;
  note?: string | null;
  paidAt: string;
  recordedById?: number | null;
  reversals?: PaymentReversalRecord[] | null;
}

export interface InvoiceItem {
  id: number;
  roomId: number;
  month: string; // YYYY-MM
  invoiceKind?: InvoiceKindType;
  workflowStatus?: InvoiceWorkflowStatusType;
  billingCycleKey?: string | null;
  sourceQuoteId?: number | null;
  createdById?: number | null;
  approvedById?: number | null;
  managementFee: number | string;
  parkingFee: number | string;
  waterFee: number | string;
  electricFee?: number | string;
  repairFee?: number | string;
  otherFee: number | string;
  adjustmentTotal?: number | string;
  totalAmount: number | string;
  paidAmount: number | string;
  dueDate?: string | null;
  voidReason?: string | null;
  status: InvoiceStatusType;
  createdAt: string;
  updatedAt: string;
  room?: {
    id: number;
    roomNumber: string;
    floor?: number;
    area?: number;
  } | null;
  payments?: PaymentRecord[] | null;
  lineItems?: InvoiceLineItemRecord[] | null;
  adjustments?: InvoiceAdjustmentRecord[] | null;
}

export interface VietQrData {
  invoiceId: number;
  roomNumber: string;
  totalAmount: number | string;
  paidAmount: number | string;
  remainingAmount: number | string;
  isFullyPaid: boolean;
  bankId?: string | null;
  accountNo?: string | null;
  accountName?: string | null;
  transferContent?: string | null;
  vietQrUrl: string | null;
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
  code?: string;
  retryAfter?: number;
  requestId?: string;
  message?: string;
  data?: unknown;
  raw?: unknown;
}

export interface CreateInvoiceFormData {
  roomId: string;
  month: string;
  dueDate: string;
  managementFee: string;
  parkingFee: string;
  waterFee: string;
  electricFee: string;
  repairFee: string;
  otherFee: string;
}

export interface PayFormData {
  paidAmount: string;
  paymentMethod: PaymentMethodType;
  transactionCode: string;
  note: string;
}
