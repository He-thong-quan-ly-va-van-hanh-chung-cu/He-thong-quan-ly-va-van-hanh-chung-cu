// =========================================================================
// TỰ ĐỘNG SINH HÓA ĐƠN SỬA CHỮA CÓ PHÍ (REPAIR INVOICE) TỪ BÁO GIÁ ACCEPTED
// Gọi TRONG CÙNG TRANSACTION khi Ticket PAID_REPAIR chuyển COMPLETED -> CLOSED
// Quy tắc bất biến:
// - Chỉ tạo khi có TicketQuote.status === ACCEPTED & Ticket đã nghiệm thu CLOSED
// - Idempotent tuyệt đối qua sourceQuoteId @unique và sourceQuoteLineId @unique
// - Khởi tạo ở trạng thái PENDING_APPROVAL (Kế toán phải duyệt trước khi ISSUED)
// - Tuyệt đối không tự gộp vào hóa đơn MONTHLY.
// =========================================================================

import {
  AuditSeverity,
  InvoiceKind,
  InvoiceLineCategory,
  InvoiceLineSourceType,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
  TicketQuoteStatus,
  TicketStatus,
  TicketType,
} from '@prisma/client';
import { writeAuditLog } from '../audit/audit.service';
import { recordTicketHistory } from '../tickets/tickets.history';
import { dateToPeriod, resolveBuildingTimezone } from '../finance/finance.policy';

export interface CreateRepairInvoiceResult {
  created: boolean;
  invoice: any | null;
  reason?: string;
}

export async function createRepairInvoiceFromAcceptedQuoteTx(
  tx: any,
  options: {
    ticketId: number;
    actorUserId: number;
    auditCtx: any;
  }
): Promise<CreateRepairInvoiceResult> {
  const { ticketId, actorUserId, auditCtx } = options;

  const ticket = await tx.ticket.findUnique({
    where: { id: ticketId },
    select: {
      id: true,
      ticketType: true,
      status: true,
      roomId: true,
      residentId: true,
    },
  });

  if (!ticket || ticket.ticketType !== TicketType.PAID_REPAIR) {
    return { created: false, invoice: null, reason: 'NOT_PAID_REPAIR' };
  }
  if (ticket.status !== TicketStatus.CLOSED) {
    return { created: false, invoice: null, reason: 'TICKET_NOT_CLOSED' };
  }
  if (!ticket.roomId) {
    return { created: false, invoice: null, reason: 'TICKET_NO_ROOM' };
  }

  const acceptedQuote = await tx.ticketQuote.findFirst({
    where: {
      ticketId,
      status: TicketQuoteStatus.ACCEPTED,
    },
    include: {
      lines: { orderBy: { id: 'asc' } },
    },
    orderBy: { version: 'desc' },
  });

  if (!acceptedQuote) {
    return { created: false, invoice: null, reason: 'NO_ACCEPTED_QUOTE' };
  }

  // Bảo vệ toàn vẹn nguồn gốc: báo giá phải được chính cư dân tạo phiếu phản hồi (nếu có)
  if (acceptedQuote.respondedById && acceptedQuote.respondedById !== ticket.residentId) {
    return { created: false, invoice: null, reason: 'QUOTE_RESIDENT_MISMATCH' };
  }

  // Idempotency check
  const existing = await tx.invoice.findUnique({
    where: { sourceQuoteId: acceptedQuote.id },
    include: { lineItems: true },
  });
  if (existing) {
    return { created: false, invoice: existing, reason: 'ALREADY_EXISTS' };
  }

  const now = new Date();
  const buildingTimezone = await resolveBuildingTimezone(tx);
  const billingPeriod = dateToPeriod(now, buildingTimezone);
  const dueDate = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);

  const linesData = acceptedQuote.lines.map((ql: any) => ({
    category: InvoiceLineCategory.REPAIR,
    description: `${ql.description} (Phiếu #${ticket.id} · BG v${acceptedQuote.version})`,
    quantity: ql.quantity,
    unit: ql.unit,
    unitPrice: ql.unitPrice,
    lineTotal: ql.lineTotal,
    sourceType: InvoiceLineSourceType.REPAIR_QUOTE,
    sourceQuoteLineId: ql.id,
    snapshotMeta: {
      ticketId: ticket.id,
      quoteId: acceptedQuote.id,
      quoteVersion: acceptedQuote.version,
      quoteLineCategory: ql.category ?? null,
    },
  }));

  const repairTotal = linesData.reduce(
    (sum: Prisma.Decimal, l: any) => sum.plus(new Prisma.Decimal(l.lineTotal)),
    new Prisma.Decimal('0.00')
  ).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

  let invoice: any;
  try {
    invoice = await tx.invoice.create({
      data: {
        roomId: ticket.roomId,
        month: billingPeriod,
        invoiceKind: InvoiceKind.REPAIR,
        workflowStatus: InvoiceWorkflowStatus.PENDING_APPROVAL,
        billingCycleKey: null,
        sourceQuoteId: acceptedQuote.id,
        managementFee: new Prisma.Decimal('0.00'),
        parkingFee: new Prisma.Decimal('0.00'),
        waterFee: new Prisma.Decimal('0.00'),
        electricFee: new Prisma.Decimal('0.00'),
        repairFee: repairTotal,
        otherFee: new Prisma.Decimal('0.00'),
        adjustmentTotal: new Prisma.Decimal('0.00'),
        totalAmount: repairTotal,
        paidAmount: new Prisma.Decimal('0.00'),
        dueDate,
        status: InvoiceStatus.UNPAID,
        createdById: acceptedQuote.createdById,
        lineItems: {
          create: linesData,
        },
      },
      include: { lineItems: true, room: true },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const raced = await tx.invoice.findUnique({
        where: { sourceQuoteId: acceptedQuote.id },
        include: { lineItems: true },
      });
      return { created: false, invoice: raced, reason: 'ALREADY_EXISTS_RACE' };
    }
    throw err;
  }

  await recordTicketHistory(tx, {
    ticketId,
    actorUserId,
    eventType: 'REPAIR_INVOICE_CREATED',
    content: `Đã tự động lập hóa đơn sửa chữa #${invoice.id} (${repairTotal.toFixed(2)} VND) ở trạng thái chờ phê duyệt kế toán.`,
    metadata: { invoiceId: invoice.id, quoteId: acceptedQuote.id, quoteVersion: acceptedQuote.version },
    isInternal: false,
  });

  await writeAuditLog(
    {
      ...auditCtx,
      action: 'REPAIR_INVOICE_CREATED_FROM_QUOTE',
      entityType: 'Invoice',
      entityId: invoice.id,
      severity: AuditSeverity.WARNING,
      afterData: {
        invoiceKind: InvoiceKind.REPAIR,
        workflowStatus: InvoiceWorkflowStatus.PENDING_APPROVAL,
        ticketId,
        sourceQuoteId: acceptedQuote.id,
        roomId: ticket.roomId,
        totalAmount: repairTotal.toFixed(2),
        lineCount: linesData.length,
      },
    },
    tx
  );

  return { created: true, invoice };
}
