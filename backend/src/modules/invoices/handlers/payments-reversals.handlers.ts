// =========================================================================
// HANDLERS ĐẢO GIAO DỊCH THANH TOÁN (PaymentReversal)
// - Tuyệt đối KHÔNG xóa hoặc update bản ghi Payment gốc
// - Maker-Checker bắt buộc + row lock cả Invoice và Payment
// - Khi duyệt: tính lại Invoice.paidAmount = SUM(Payment) - SUM(Reversal POSTED)
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  PaymentReversalStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { parsePositiveInt } from '../../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import {
  assertMakerChecker,
  assertPeriodOpen,
  computeNetPaidAmountTx,
  dateToPeriod,
  deriveInvoicePaymentStatus,
  parseStrictDecimal,
  roundVndHalfUp,
} from '../../finance/finance.policy';

export async function createPaymentReversalHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    const paymentId = parsePositiveInt(req.params.paymentId);
    if (!invoiceId || !paymentId) {
      return res.status(400).json({ success: false, data: null, message: 'ID hóa đơn hoặc giao dịch không hợp lệ.' });
    }

    const rawAmount = parseStrictDecimal(req.body?.amount, 2);
    if (!rawAmount || rawAmount.lte(0)) {
      return res.status(400).json({ success: false, data: null, message: 'Số tiền đề xuất đảo phải lớn hơn 0.' });
    }
    const amount = roundVndHalfUp(rawAmount);

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do đảo giao dịch bắt buộc từ 5 đến 500 ký tự.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${paymentId} AND "invoiceId" = ${invoiceId} FOR UPDATE`;

      const payment = await tx.payment.findFirst({
        where: { id: paymentId, invoiceId },
        include: {
          reversals: {
            where: {
              status: {
                in: [
                  PaymentReversalStatus.PENDING_APPROVAL,
                  PaymentReversalStatus.APPROVED,
                  PaymentReversalStatus.POSTED,
                ],
              },
            },
          },
        },
      });
      if (!payment) {
        throw new Error('NOT_FOUND: Không tìm thấy giao dịch thanh toán thuộc hóa đơn này.');
      }

      await assertPeriodOpen(dateToPeriod(new Date()), tx);

      const alreadyReserved = payment.reversals.reduce(
        (sum: Prisma.Decimal, r: any) => sum.plus(new Prisma.Decimal(r.amount)),
        new Prisma.Decimal('0.00')
      );
      const refundable = new Prisma.Decimal(payment.amount).minus(alreadyReserved);
      if (amount.gt(refundable)) {
        throw new Error(
          `INVALID_AMOUNT: Số tiền đề xuất đảo (${amount.toFixed(2)} VND) vượt quá số tiền chưa đảo của giao dịch (${refundable.toFixed(2)} VND).`
        );
      }

      const rev = await tx.paymentReversal.create({
        data: {
          paymentId,
          amount,
          reason,
          status: PaymentReversalStatus.PENDING_APPROVAL,
          createdById: req.user!.id,
        },
        include: {
          createdBy: { select: { id: true, fullName: true, role: true, department: true } },
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PAYMENT_REVERSAL_CREATED',
          entityType: 'PaymentReversal',
          entityId: rev.id,
          severity: AuditSeverity.WARNING,
          afterData: { invoiceId, paymentId, amount: amount.toFixed(2), reason },
          reason,
        },
        tx
      );

      return rev;
    });

    return res.status(201).json({
      success: true,
      data: created,
      message: 'Đã tạo đề xuất đảo giao dịch, đang chờ người khác phê duyệt (Maker-Checker).',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[PaymentReversal - POST]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lập đề xuất đảo giao dịch.' });
  }
}

export async function approvePaymentReversalHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    const paymentId = parsePositiveInt(req.params.paymentId);
    const revId = parsePositiveInt(req.params.revId);
    if (!invoiceId || !paymentId || !revId) {
      return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${paymentId} AND "invoiceId" = ${invoiceId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "PaymentReversal" WHERE "id" = ${revId} AND "paymentId" = ${paymentId} FOR UPDATE`;

      const rev = await tx.paymentReversal.findFirst({ where: { id: revId, paymentId } });
      if (!rev) throw new Error('NOT_FOUND: Không tìm thấy yêu cầu đảo giao dịch.');
      if (rev.status !== PaymentReversalStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Yêu cầu đảo giao dịch ở trạng thái [${rev.status}] không thể phê duyệt.`);
      }

      const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!invoice) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');

      const payment = await tx.payment.findFirst({
        where: { id: paymentId, invoiceId },
        include: {
          reversals: {
            where: {
              id: { not: revId },
              status: PaymentReversalStatus.POSTED,
            },
          },
        },
      });
      if (!payment) throw new Error('NOT_FOUND: Không tìm thấy giao dịch gốc.');

      await assertPeriodOpen(dateToPeriod(new Date()), tx);
      await assertMakerChecker({
        createdById: rev.createdById,
        approverUser: req.user!,
        amount: new Prisma.Decimal(rev.amount),
        thresholdKey: 'reversalBqtAbove',
        entityLabel: `đảo giao dịch #${rev.id}`,
        dbClient: tx,
      });

      const alreadyPosted = payment.reversals.reduce(
        (sum: Prisma.Decimal, r: any) => sum.plus(new Prisma.Decimal(r.amount)),
        new Prisma.Decimal('0.00')
      );
      const maxRefundable = new Prisma.Decimal(payment.amount).minus(alreadyPosted);
      if (new Prisma.Decimal(rev.amount).gt(maxRefundable)) {
        throw new Error(
          `CONFLICT: Số tiền đảo (${new Prisma.Decimal(rev.amount).toFixed(2)}) vượt quá số dư chưa đảo (${maxRefundable.toFixed(2)}).`
        );
      }

      const now = new Date();
      const updatedRev = await tx.paymentReversal.update({
        where: { id: revId },
        data: {
          status: PaymentReversalStatus.POSTED,
          approvedById: req.user!.id,
          approvedAt: now,
          postedAt: now,
        },
      });

      const nextPaidAmount = await computeNetPaidAmountTx(invoiceId, tx);
      const nextStatus = deriveInvoicePaymentStatus(nextPaidAmount, new Prisma.Decimal(invoice.totalAmount));

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          paidAmount: nextPaidAmount,
          status: nextStatus,
        },
        include: { room: true, payments: { include: { reversals: true }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }] } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PAYMENT_REVERSAL_POSTED',
          entityType: 'PaymentReversal',
          entityId: revId,
          severity: AuditSeverity.CRITICAL,
          beforeData: { paidAmount: String(invoice.paidAmount), status: invoice.status },
          afterData: {
            paidAmount: String(updatedInvoice.paidAmount),
            status: updatedInvoice.status,
            reversedAmount: new Prisma.Decimal(rev.amount).toFixed(2),
            paymentId,
          },
          reason: rev.reason,
        },
        tx
      );

      return { reversal: updatedRev, invoice: updatedInvoice };
    });

    return res.status(200).json({
      success: true,
      data: result,
      message: 'Đã phê duyệt đảo giao dịch và cập nhật lại số tiền thực thu của hóa đơn.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('MAKER_CHECKER_VIOLATION:') || error.message?.startsWith('THRESHOLD_APPROVAL_REQUIRED:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:') || error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[PaymentReversal - APPROVE]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi duyệt đảo giao dịch.' });
  }
}

export async function rejectPaymentReversalHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    const paymentId = parsePositiveInt(req.params.paymentId);
    const revId = parsePositiveInt(req.params.revId);
    if (!invoiceId || !paymentId || !revId) {
      return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do từ chối bắt buộc tối thiểu 5 ký tự.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "PaymentReversal" WHERE "id" = ${revId} AND "paymentId" = ${paymentId} FOR UPDATE`;
      const rev = await tx.paymentReversal.findFirst({ where: { id: revId, paymentId, payment: { invoiceId } } });
      if (!rev) throw new Error('NOT_FOUND: Không tìm thấy yêu cầu đảo giao dịch.');
      if (rev.status !== PaymentReversalStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Yêu cầu đảo giao dịch ở trạng thái [${rev.status}] không thể từ chối.`);
      }
      await assertMakerChecker({
        createdById: rev.createdById,
        approverUser: req.user!,
        entityLabel: `đảo giao dịch #${rev.id}`,
        dbClient: tx,
      });

      const next = await tx.paymentReversal.update({
        where: { id: revId },
        data: {
          status: PaymentReversalStatus.REJECTED,
          approvedById: req.user!.id,
          approvedAt: new Date(),
          rejectionReason: reason.slice(0, 500),
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'PAYMENT_REVERSAL_REJECTED',
          entityType: 'PaymentReversal',
          entityId: revId,
          severity: AuditSeverity.WARNING,
          afterData: { invoiceId, paymentId, status: next.status },
          reason,
        },
        tx
      );

      return next;
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: 'Đã từ chối yêu cầu đảo giao dịch.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('MAKER_CHECKER_VIOLATION:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[PaymentReversal - REJECT]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối đảo giao dịch.' });
  }
}
