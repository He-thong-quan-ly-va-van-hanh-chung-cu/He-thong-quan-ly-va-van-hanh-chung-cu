// =========================================================================
// GENERATOR DỮ LIỆU ĐƠN ĐỊNH CHO REPORTING CENTER, BQT & EXPORT (PROMPT 9/10)
//   - Hoàn toàn đơn định (deterministic), không dùng random/Date.now()
//   - Zero PII thực tế (email @example.invalid, phone = null)
//   - Sử dụng Prisma.Decimal chính xác 2/3 chữ số thập phân
// =========================================================================

import {
  ExpenseVoucherStatus,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  PaymentReversalStatus,
  Prisma,
  TicketStatus,
} from '@prisma/client';

export interface ReportingBqtDatasetInput {
  roomIds: number[];
  makerUserId: number;
  bqtUserId: number;
  adminUserId: number;
  expenseThreshold?: string;
}

export interface ReportingInvoiceFixture {
  code: string;
  roomId: number;
  month: string;
  workflowStatus: InvoiceWorkflowStatus;
  paymentStatus: InvoiceStatus;
  totalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  issuedAt: Date;
  dueDate: Date;
  payments: Array<{
    code: string;
    amount: Prisma.Decimal;
    paidAt: Date;
    reversals: Array<{
      amount: Prisma.Decimal;
      status: PaymentReversalStatus;
      postedAt: Date | null;
    }>;
  }>;
}

export interface ReportingTicketFixture {
  code: string;
  title: string;
  status: TicketStatus;
  createdAt: Date;
  slaDueAt: Date | null;
  completedAt: Date | null;
}

export interface ReportingInventoryFixture {
  sku: string;
  name: string;
  quantityOnHand: Prisma.Decimal;
  minimumStock: Prisma.Decimal;
}

export interface ReportingExpenseFixture {
  voucherNumber: string;
  amount: Prisma.Decimal;
  status: ExpenseVoucherStatus;
  createdById: number;
  approvedById: number | null;
  payeeEmail: string;
  payeePhone: string | null;
}

export interface ReportingBqtDataset {
  cutoffDate: Date;
  expenseThreshold: Prisma.Decimal;
  invoices: ReportingInvoiceFixture[];
  tickets: ReportingTicketFixture[];
  inventoryItems: ReportingInventoryFixture[];
  expenseVouchers: ReportingExpenseFixture[];
  formulaInjectionSamples: string[];
}

export function generateReportingBqtDataset(input: ReportingBqtDatasetInput): ReportingBqtDataset {
  if (!input.roomIds || input.roomIds.length === 0) {
    throw new Error('generateReportingBqtDataset requires at least one roomId');
  }
  const r0 = input.roomIds[0];
  const r1 = input.roomIds[1] ?? r0;
  const threshold = new Prisma.Decimal(input.expenseThreshold ?? '5000000.00');
  const cutoffDate = new Date('2026-12-31T23:59:59.000Z');

  return {
    cutoffDate,
    expenseThreshold: threshold,
    invoices: [
      {
        code: 'RPT-INV-NOTDUE',
        roomId: r0,
        month: '2026-12',
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        paymentStatus: InvoiceStatus.PARTIALLY_PAID,
        totalAmount: new Prisma.Decimal('1500000.00'),
        paidAmount: new Prisma.Decimal('500000.00'),
        issuedAt: new Date('2026-12-15T00:00:00.000Z'),
        dueDate: new Date('2027-01-10T00:00:00.000Z'),
        payments: [
          {
            code: 'RPT-PAY-01',
            amount: new Prisma.Decimal('800000.00'),
            paidAt: new Date('2026-12-20T00:00:00.000Z'),
            reversals: [
              {
                amount: new Prisma.Decimal('300000.00'),
                status: PaymentReversalStatus.POSTED,
                postedAt: new Date('2026-12-22T00:00:00.000Z'),
              },
              {
                amount: new Prisma.Decimal('100000.00'),
                status: PaymentReversalStatus.PENDING_APPROVAL,
                postedAt: null,
              },
            ],
          },
        ],
      },
      {
        code: 'RPT-INV-D1_30',
        roomId: r0,
        month: '2026-11',
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('950000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-11-25T00:00:00.000Z'),
        dueDate: new Date('2026-12-15T00:00:00.000Z'),
        payments: [],
      },
      {
        code: 'RPT-INV-D31_60',
        roomId: r1,
        month: '2026-10',
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('1200000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-10-25T00:00:00.000Z'),
        dueDate: new Date('2026-11-15T00:00:00.000Z'),
        payments: [],
      },
      {
        code: 'RPT-INV-D61_90',
        roomId: r1,
        month: '2026-09',
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('1100000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-09-25T00:00:00.000Z'),
        dueDate: new Date('2026-10-15T00:00:00.000Z'),
        payments: [],
      },
      {
        code: 'RPT-INV-OVER90',
        roomId: r1,
        month: '2026-07',
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('2000000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-07-25T00:00:00.000Z'),
        dueDate: new Date('2026-08-15T00:00:00.000Z'),
        payments: [],
      },
      {
        code: 'RPT-INV-DRAFT-EXCL',
        roomId: r0,
        month: '2026-12',
        workflowStatus: InvoiceWorkflowStatus.DRAFT,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('500000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-12-20T00:00:00.000Z'),
        dueDate: new Date('2027-01-20T00:00:00.000Z'),
        payments: [],
      },
      {
        code: 'RPT-INV-VOID-EXCL',
        roomId: r0,
        month: '2026-12',
        workflowStatus: InvoiceWorkflowStatus.VOIDED,
        paymentStatus: InvoiceStatus.UNPAID,
        totalAmount: new Prisma.Decimal('750000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        issuedAt: new Date('2026-12-05T00:00:00.000Z'),
        dueDate: new Date('2026-12-20T00:00:00.000Z'),
        payments: [],
      },
    ],
    tickets: [
      {
        code: 'RPT-TKT-SLA-MET',
        title: 'Sửa đèn hành lang tầng 2',
        status: TicketStatus.COMPLETED,
        createdAt: new Date('2026-12-01T08:00:00.000Z'),
        slaDueAt: new Date('2026-12-02T08:00:00.000Z'),
        completedAt: new Date('2026-12-01T18:00:00.000Z'),
      },
      {
        code: 'RPT-TKT-SLA-BREACH',
        title: 'Kiểm tra rò rỉ van nước',
        status: TicketStatus.COMPLETED,
        createdAt: new Date('2026-12-01T08:00:00.000Z'),
        slaDueAt: new Date('2026-12-02T08:00:00.000Z'),
        completedAt: new Date('2026-12-03T10:00:00.000Z'),
      },
      {
        code: 'RPT-TKT-NO-SLA',
        title: 'Hỗ trợ kiểm tra ổ cắm (không SLA)',
        status: TicketStatus.CLOSED,
        createdAt: new Date('2026-12-02T08:00:00.000Z'),
        slaDueAt: null,
        completedAt: new Date('2026-12-02T12:00:00.000Z'),
      },
      {
        code: 'RPT-TKT-CANCELLED',
        title: 'Yêu cầu cư dân hủy',
        status: TicketStatus.CANCELLED,
        createdAt: new Date('2026-12-03T08:00:00.000Z'),
        slaDueAt: new Date('2026-12-04T08:00:00.000Z'),
        completedAt: null,
      },
    ],
    inventoryItems: [
      {
        sku: 'RPT-SKU-LED-01',
        name: 'Bóng đèn LED 18W',
        quantityOnHand: new Prisma.Decimal('24.000'),
        minimumStock: new Prisma.Decimal('10.000'),
      },
      {
        sku: 'RPT-SKU-VALVE-02',
        name: 'Van khóa đồng DN20',
        quantityOnHand: new Prisma.Decimal('3.000'),
        minimumStock: new Prisma.Decimal('5.000'),
      },
    ],
    expenseVouchers: [
      {
        voucherNumber: 'RPT-PC-LOW-01',
        amount: new Prisma.Decimal('2500000.00'),
        status: ExpenseVoucherStatus.APPROVED,
        createdById: input.makerUserId,
        approvedById: input.adminUserId,
        payeeEmail: 'vendor-low@example.invalid',
        payeePhone: null,
      },
      {
        voucherNumber: 'RPT-PC-HIGH-PENDING-BQT',
        amount: new Prisma.Decimal('12000000.00'),
        status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL,
        createdById: input.makerUserId,
        approvedById: null,
        payeeEmail: 'vendor-high@example.invalid',
        payeePhone: null,
      },
      {
        voucherNumber: 'RPT-PC-HIGH-APPROVED-BQT',
        amount: new Prisma.Decimal('18500000.00'),
        status: ExpenseVoucherStatus.APPROVED,
        createdById: input.makerUserId,
        approvedById: input.bqtUserId,
        payeeEmail: 'vendor-elevator@example.invalid',
        payeePhone: null,
      },
    ],
    formulaInjectionSamples: [
      "=CMD|' /C calc'!A0",
      '+1+1',
      '-2+3',
      '@SUM(A1:A2)',
      '\t=HYPERLINK("http://example.invalid","x")',
    ],
  };
}
