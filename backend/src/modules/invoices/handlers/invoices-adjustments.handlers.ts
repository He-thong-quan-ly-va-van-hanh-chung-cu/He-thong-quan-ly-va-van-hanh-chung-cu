// =========================================================================
// HANDLERS PHIẾU ĐIỀU CHỈNH HÓA ĐƠN (InvoiceAdjustment — DEBIT / CREDIT)
// - Không sửa trực tiếp Invoice đã phát hành
// - Maker-Checker bắt buộc (createdById !== approvedById) + ngưỡng tài chính
// - Khi duyệt: tạo InvoiceLineItem(sourceType=ADJUSTMENT), cập nhật summary & status
// - Kiểm soát kỳ kế toán đang mở & không giảm tổng dưới paidAmount
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  InvoiceAdjustmentStatus,
  InvoiceAdjustmentType,
  InvoiceLineCategory,
  InvoiceLineSourceType,
  InvoiceWorkflowStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { parsePositiveInt } from '../../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import {
  assertMakerChecker,
  assertPeriodOpen,
  dateToPeriod,
  deriveInvoicePaymentStatus,
  parseStrictDecimal,
  roundVndHalfUp,
  summarizeInvoiceLineItems,
} from '../../finance/finance.policy';

export async function createInvoiceAdjustmentHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }

    const rawType = typeof req.body?.adjustmentType === 'string' ? req.body.adjustmentType.trim().toUpperCase() : '';
    if (rawType !== InvoiceAdjustmentType.DEBIT && rawType !== InvoiceAdjustmentType.CREDIT) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Loại điều chỉnh (adjustmentType) phải là DEBIT (tăng) hoặc CREDIT (giảm).',
      });
    }

    const rawAmount = parseStrictDecimal(req.body?.amount, 2);
    if (!rawAmount || rawAmount.lte(0)) {
      return res.status(400).json({ success: false, data: null, message: 'Số tiền điều chỉnh phải lớn hơn 0.' });
    }
    const amount = roundVndHalfUp(rawAmount);

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do điều chỉnh phải từ 5 đến 500 ký tự.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!invoice) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (invoice.workflowStatus !== InvoiceWorkflowStatus.ISSUED) {
        throw new Error(`CONFLICT: Chỉ có thể lập điều chỉnh cho hóa đơn đã phát hành (ISSUED). Hiện tại: ${invoice.workflowStatus}.`);
      }

      await assertPeriodOpen(dateToPeriod(new Date()), tx);

      if (rawType === InvoiceAdjustmentType.CREDIT) {
        const nextTotal = new Prisma.Decimal(invoice.totalAmount).minus(amount);
        if (nextTotal.lt(0)) {
          throw new Error('INVALID_AMOUNT: Số tiền điều chỉnh giảm vượt quá tổng giá trị hóa đơn.');
        }
        if (nextTotal.lt(new Prisma.Decimal(invoice.paidAmount))) {
          throw new Error(
            'INVALID_AMOUNT: Không thể giảm tổng hóa đơn thấp hơn số tiền đã thu (vui lòng xử lý hoàn/đảo giao dịch trước).'
          );
        }
      }

      const adj = await tx.invoiceAdjustment.create({
        data: {
          invoiceId,
          adjustmentType: rawType as InvoiceAdjustmentType,
          amount,
          reason,
          status: InvoiceAdjustmentStatus.PENDING_APPROVAL,
          createdById: req.user!.id,
        },
        include: {
          createdBy: { select: { id: true, fullName: true, role: true, department: true } },
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_ADJUSTMENT_CREATED',
          entityType: 'InvoiceAdjustment',
          entityId: adj.id,
          severity: AuditSeverity.WARNING,
          afterData: { invoiceId, adjustmentType: rawType, amount: amount.toFixed(2), reason },
          reason,
        },
        tx
      );

      return adj;
    });

    return res.status(201).json({
      success: true,
      data: created,
      message: 'Đã tạo đề xuất điều chỉnh hóa đơn, đang chờ người khác phê duyệt (Maker-Checker).',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:') || error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Adjustment - POST]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lập điều chỉnh hóa đơn.' });
  }
}

export async function approveInvoiceAdjustmentHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    const adjId = parsePositiveInt(req.params.adjId);
    if (!invoiceId || !adjId) {
      return res.status(400).json({ success: false, data: null, message: 'ID hóa đơn hoặc điều chỉnh không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "InvoiceAdjustment" WHERE "id" = ${adjId} AND "invoiceId" = ${invoiceId} FOR UPDATE`;

      const adj = await tx.invoiceAdjustment.findFirst({ where: { id: adjId, invoiceId } });
      if (!adj) throw new Error('NOT_FOUND: Không tìm thấy phiếu điều chỉnh thuộc hóa đơn này.');
      if (adj.status !== InvoiceAdjustmentStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Phiếu điều chỉnh ở trạng thái [${adj.status}] không thể phê duyệt.`);
      }

      const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!invoice) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (invoice.workflowStatus !== InvoiceWorkflowStatus.ISSUED) {
        throw new Error(`CONFLICT: Hóa đơn không ở trạng thái ISSUED (${invoice.workflowStatus}).`);
      }

      await assertPeriodOpen(dateToPeriod(new Date()), tx);
      await assertMakerChecker({
        createdById: adj.createdById,
        approverUser: req.user!,
        amount: new Prisma.Decimal(adj.amount),
        thresholdKey: 'adjustmentBqtAbove',
        entityLabel: `điều chỉnh hóa đơn #${adj.id}`,
        dbClient: tx,
      });

      const signedAmount =
        adj.adjustmentType === InvoiceAdjustmentType.CREDIT
          ? new Prisma.Decimal(adj.amount).negated()
          : new Prisma.Decimal(adj.amount);

      const currentTotal = new Prisma.Decimal(invoice.totalAmount);
      const currentPaid = new Prisma.Decimal(invoice.paidAmount);
      const projectedTotal = currentTotal.plus(signedAmount);

      if (projectedTotal.lt(0)) {
        throw new Error('INVALID_AMOUNT: Điều chỉnh giảm làm tổng hóa đơn bị âm.');
      }
      if (projectedTotal.lt(currentPaid)) {
        throw new Error(
          'INVALID_AMOUNT: Điều chỉnh giảm làm tổng hóa đơn thấp hơn số tiền đã thu. Vui lòng tạo đảo giao dịch thanh toán trước.'
        );
      }

      const now = new Date();
      const updatedAdj = await tx.invoiceAdjustment.update({
        where: { id: adjId },
        data: {
          status: InvoiceAdjustmentStatus.POSTED,
          approvedById: req.user!.id,
          approvedAt: now,
          postedAt: now,
        },
      });

      await tx.invoiceLineItem.create({
        data: {
          invoiceId,
          category: InvoiceLineCategory.ADJUSTMENT,
          description: `Điều chỉnh ${adj.adjustmentType === InvoiceAdjustmentType.CREDIT ? 'giảm' : 'tăng'} (#${adj.id}): ${adj.reason}`,
          quantity: new Prisma.Decimal('1.00'),
          unit: 'lần',
          unitPrice: signedAmount,
          lineTotal: signedAmount,
          sourceType: InvoiceLineSourceType.ADJUSTMENT,
          sourceAdjustmentId: adj.id,
        },
      });

      const allLines = await tx.invoiceLineItem.findMany({ where: { invoiceId } });
      const summary = summarizeInvoiceLineItems(allLines);
      const nextStatus = deriveInvoicePaymentStatus(currentPaid, summary.totalAmount);

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          managementFee: summary.managementFee,
          parkingFee: summary.parkingFee,
          waterFee: summary.waterFee,
          electricFee: summary.electricFee,
          repairFee: summary.repairFee,
          otherFee: summary.otherFee,
          adjustmentTotal: summary.adjustmentTotal,
          totalAmount: summary.totalAmount,
          status: nextStatus,
        },
        include: { lineItems: { orderBy: { id: 'asc' } }, room: true },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_ADJUSTMENT_POSTED',
          entityType: 'InvoiceAdjustment',
          entityId: adjId,
          severity: AuditSeverity.CRITICAL,
          beforeData: { invoiceTotal: currentTotal.toFixed(2), status: invoice.status },
          afterData: {
            invoiceTotal: updatedInvoice.totalAmount.toString(),
            adjustmentType: adj.adjustmentType,
            amount: new Prisma.Decimal(adj.amount).toFixed(2),
            status: updatedInvoice.status,
          },
          reason: adj.reason,
        },
        tx
      );

      return { adjustment: updatedAdj, invoice: updatedInvoice };
    });

    return res.status(200).json({
      success: true,
      data: result,
      message: 'Đã phê duyệt và hạch toán phiếu điều chỉnh vào hóa đơn.',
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
    if (error.message?.startsWith('INVALID_')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Adjustment - APPROVE]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi duyệt điều chỉnh hóa đơn.' });
  }
}

export async function rejectInvoiceAdjustmentHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    const adjId = parsePositiveInt(req.params.adjId);
    if (!invoiceId || !adjId) {
      return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do từ chối bắt buộc tối thiểu 5 ký tự.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "InvoiceAdjustment" WHERE "id" = ${adjId} AND "invoiceId" = ${invoiceId} FOR UPDATE`;
      const adj = await tx.invoiceAdjustment.findFirst({ where: { id: adjId, invoiceId } });
      if (!adj) throw new Error('NOT_FOUND: Không tìm thấy phiếu điều chỉnh.');
      if (adj.status !== InvoiceAdjustmentStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Phiếu điều chỉnh ở trạng thái [${adj.status}] không thể từ chối.`);
      }
      await assertMakerChecker({
        createdById: adj.createdById,
        approverUser: req.user!,
        entityLabel: `điều chỉnh hóa đơn #${adj.id}`,
        dbClient: tx,
      });

      const next = await tx.invoiceAdjustment.update({
        where: { id: adjId },
        data: {
          status: InvoiceAdjustmentStatus.REJECTED,
          approvedById: req.user!.id,
          approvedAt: new Date(),
          rejectionReason: reason.slice(0, 500),
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_ADJUSTMENT_REJECTED',
          entityType: 'InvoiceAdjustment',
          entityId: adjId,
          severity: AuditSeverity.WARNING,
          afterData: { invoiceId, status: next.status },
          reason,
        },
        tx
      );

      return next;
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: 'Đã từ chối phiếu điều chỉnh hóa đơn.',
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
    console.error('[Invoices Adjustment - REJECT]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối điều chỉnh hóa đơn.' });
  }
}
