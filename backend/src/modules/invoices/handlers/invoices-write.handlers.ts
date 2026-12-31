import { Request, Response } from 'express';
import {
  AuditSeverity,
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { hasRequestPermission } from '../../../common/middleware/auth';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import {
  executeWithIdempotency,
  extractIdempotencyKeyHeader,
  IdempotencyValidationError,
} from '../../../common/utils/idempotency';
import { parsePositiveInt } from '../../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { emitActivityEvent } from '../../notifications/notifications.socket';
import { getOrCreateBuildingConfig } from '../../settings/settings.service';
import {
  assertMakerChecker,
  assertPeriodOpen,
  dateToPeriod,
  deriveInvoicePaymentStatus,
} from '../../finance/finance.policy';
import {
  parseInvoiceLineItemsOrFees,
  validateCreateInvoiceInput,
  validatePaymentUpdateInput,
} from '../invoices.validator';

export async function createInvoiceHandler(req: Request, res: Response) {
  try {
    if (!hasRequestPermission(req.user, 'invoices.create')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền lập hóa đơn (cần quyền invoices.create).',
      });
    }

    const validation = validateCreateInvoiceInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const {
      roomId,
      normalizedMonth,
      billingCycleKey,
      managementFee,
      parkingFee,
      waterFee,
      electricFee,
      repairFee,
      otherFee,
      totalAmount,
      lines,
      dueDate,
    } = validation.parsed;

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(normalizedMonth, tx);

      const room = await tx.room.findUnique({ where: { id: roomId } });
      if (!room) {
        throw new Error(`NOT_FOUND: Không tìm thấy căn hộ với mã ID: ${roomId}.`);
      }
      if (room.isArchived) {
        throw new Error(`ROOM_ARCHIVED: Căn hộ ${room.roomNumber} đã được lưu trữ, không thể lập hóa đơn tháng mới.`);
      }

      const existing = await tx.invoice.findUnique({ where: { billingCycleKey } });
      if (existing) {
        throw new Error(
          `DUPLICATE_CYCLE: Căn hộ ${room.roomNumber} đã được lập hóa đơn tháng ${normalizedMonth} rồi! Vui lòng không tạo trùng lặp (cơ chế chống trùng lặp).`
        );
      }

      const newInvoice = await tx.invoice.create({
        data: {
          roomId,
          month: normalizedMonth,
          invoiceKind: InvoiceKind.MONTHLY,
          workflowStatus: InvoiceWorkflowStatus.DRAFT,
          billingCycleKey,
          sourceQuoteId: null,
          managementFee,
          parkingFee,
          waterFee,
          electricFee,
          repairFee,
          otherFee,
          adjustmentTotal: new Prisma.Decimal('0.00'),
          totalAmount,
          paidAmount: new Prisma.Decimal('0.00'),
          dueDate,
          status: InvoiceStatus.UNPAID,
          createdById: req.user!.id,
          lineItems: {
            create: lines.map((l) => ({
              category: l.category,
              description: l.description,
              quantity: l.quantity,
              unit: l.unit,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
              sourceType: l.sourceType,
              sourceTariffId: l.sourceTariffId ?? null,
            })),
          },
        },
        include: { room: true, lineItems: { orderBy: { id: 'asc' } } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_CREATE',
          entityType: 'Invoice',
          entityId: newInvoice.id,
          severity: AuditSeverity.INFO,
          afterData: {
            roomId: newInvoice.roomId,
            month: newInvoice.month,
            invoiceKind: newInvoice.invoiceKind,
            workflowStatus: newInvoice.workflowStatus,
            managementFee: String(newInvoice.managementFee),
            parkingFee: String(newInvoice.parkingFee),
            waterFee: String(newInvoice.waterFee),
            electricFee: String(newInvoice.electricFee),
            repairFee: String(newInvoice.repairFee),
            otherFee: String(newInvoice.otherFee),
            totalAmount: String(newInvoice.totalAmount),
            lineCount: newInvoice.lineItems.length,
          },
        },
        tx
      );

      return newInvoice;
    });

    return res.status(201).json({
      success: true,
      data: created,
      message: `Lập bản nháp hóa đơn tháng ${normalizedMonth} cho phòng ${created.room.roomNumber} thành công. Vui lòng trình duyệt để phát hành.`,
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('DUPLICATE_CYCLE:') || error.message?.startsWith('PERIOD_LOCKED:') || error.message?.startsWith('ROOM_ARCHIVED:') || error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: error?.code === 'P2002'
          ? 'Đã tồn tại hóa đơn định kỳ cho phòng trong tháng này (cơ chế chống trùng lặp).'
          : error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    console.error('[Invoices Controller Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lập hóa đơn.' });
  }
}

export async function updateDraftInvoiceHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }

    const lineResult = parseInvoiceLineItemsOrFees(req.body);
    if (!lineResult.isValid || !lineResult.lines || !lineResult.summary) {
      return res.status(400).json({ success: false, data: null, message: lineResult.errors.join('; ') });
    }

    let dueDate: Date | undefined | null = undefined;
    if (req.body?.dueDate !== undefined) {
      if (req.body.dueDate === null || req.body.dueDate === '') {
        dueDate = null;
      } else {
        const d = new Date(req.body.dueDate);
        if (Number.isNaN(d.getTime())) {
          return res.status(400).json({ success: false, data: null, message: 'Hạn nộp tiền không hợp lệ.' });
        }
        dueDate = d;
      }
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { month: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      await assertPeriodOpen(initial.month, tx);
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      const existing = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (existing.month !== initial.month) {
        throw new Error('CONFLICT: Kỳ hóa đơn vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.workflowStatus !== InvoiceWorkflowStatus.DRAFT) {
        throw new Error(
          `CONFLICT: Chỉ có thể sửa hóa đơn ở trạng thái DRAFT (hiện tại: ${existing.workflowStatus}). Hóa đơn đã phát hành phải dùng InvoiceAdjustment.`
        );
      }

      await tx.invoiceLineItem.deleteMany({ where: { invoiceId } });
      const next = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          managementFee: lineResult.summary!.managementFee,
          parkingFee: lineResult.summary!.parkingFee,
          waterFee: lineResult.summary!.waterFee,
          electricFee: lineResult.summary!.electricFee,
          repairFee: lineResult.summary!.repairFee,
          otherFee: lineResult.summary!.otherFee,
          totalAmount: lineResult.summary!.totalAmount,
          ...(dueDate !== undefined ? { dueDate } : {}),
          lineItems: {
            create: lineResult.lines!.map((l) => ({
              category: l.category,
              description: l.description,
              quantity: l.quantity,
              unit: l.unit,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
              sourceType: l.sourceType,
            })),
          },
        },
        include: { room: true, lineItems: { orderBy: { id: 'asc' } } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_DRAFT_UPDATED',
          entityType: 'Invoice',
          entityId: invoiceId,
          severity: AuditSeverity.INFO,
          beforeData: { totalAmount: String(existing.totalAmount) },
          afterData: { totalAmount: String(next.totalAmount), lineCount: next.lineItems.length },
        },
        tx
      );

      return next;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật bản nháp hóa đơn thành công.' });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:') || error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Controller Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật bản nháp hóa đơn.' });
  }
}

export async function submitInvoiceForApprovalHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { month: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      await assertPeriodOpen(initial.month, tx);
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      const existing = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (existing.month !== initial.month) {
        throw new Error('CONFLICT: Kỳ hóa đơn vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.workflowStatus !== InvoiceWorkflowStatus.DRAFT) {
        throw new Error(`CONFLICT: Chỉ hóa đơn DRAFT mới có thể trình duyệt (hiện tại: ${existing.workflowStatus}).`);
      }

      const next = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          workflowStatus: InvoiceWorkflowStatus.PENDING_APPROVAL,
          submittedById: req.user!.id,
          submittedAt: new Date(),
        },
        include: { room: true, lineItems: { orderBy: { id: 'asc' } } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_SUBMITTED',
          entityType: 'Invoice',
          entityId: invoiceId,
          severity: AuditSeverity.INFO,
          beforeData: { workflowStatus: existing.workflowStatus },
          afterData: { workflowStatus: next.workflowStatus, submittedById: next.submittedById },
        },
        tx
      );

      return next;
    });

    return res.status(200).json({
      success: true,
      data: updated,
      message: 'Đã trình duyệt hóa đơn. Vui lòng chờ người kiểm tra phê duyệt (Maker-Checker).',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:') || error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Controller Error - POST /:id/submit]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt hóa đơn.' });
  }
}

export async function approveInvoiceHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { month: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      await assertPeriodOpen(initial.month, tx);
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      const existing = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (existing.month !== initial.month) {
        throw new Error('CONFLICT: Kỳ hóa đơn vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.workflowStatus !== InvoiceWorkflowStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Chỉ hóa đơn PENDING_APPROVAL mới có thể phê duyệt phát hành (hiện tại: ${existing.workflowStatus}).`);
      }
      await assertMakerChecker({
        createdById: existing.createdById,
        submittedById: existing.submittedById ?? null,
        approverUser: req.user!,
        amount: new Prisma.Decimal(existing.totalAmount),
        thresholdKey: 'invoiceBqtAbove',
        entityLabel: `hóa đơn #${existing.id}`,
        dbClient: tx,
      });

      const now = new Date();
      const next = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          workflowStatus: InvoiceWorkflowStatus.ISSUED,
          approvedById: req.user!.id,
          approvedAt: now,
          issuedAt: now,
        },
        include: { room: true, lineItems: { orderBy: { id: 'asc' } } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_ISSUED',
          entityType: 'Invoice',
          entityId: invoiceId,
          severity: AuditSeverity.WARNING,
          beforeData: { workflowStatus: existing.workflowStatus },
          afterData: {
            workflowStatus: next.workflowStatus,
            approvedById: req.user!.id,
            totalAmount: String(next.totalAmount),
          },
        },
        tx
      );

      return next;
    });

    try {
      emitActivityEvent(
        { roomId: updated.roomId },
        {
          id: `invoice-${updated.id}-issued`,
          type: 'INVOICE_CREATED',
          title:
            updated.invoiceKind === InvoiceKind.REPAIR
              ? `Hóa đơn sửa chữa mới #${updated.id}`
              : `Hóa đơn mới tháng ${updated.month}`,
          description: `Phòng ${updated.room.roomNumber} · Tổng tiền: ${Number(updated.totalAmount).toLocaleString('vi-VN')} ₫`,
          createdAt: new Date().toISOString(),
          actorUserId: req.user?.id ?? null,
          targetPathByRole: { RESIDENT: '/resident/invoices' },
        }
      );
    } catch {
      // Non-blocking
    }

    return res.status(200).json({
      success: true,
      data: updated,
      message: 'Đã phê duyệt và phát hành hóa đơn thành công.',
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
    console.error('[Invoices Controller Error - POST /:id/approve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt hóa đơn.' });
  }
}

export async function voidInvoiceHandler(req: Request, res: Response) {
  try {
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn không hợp lệ.' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do hủy hóa đơn (VOID) bắt buộc từ 5 đến 500 ký tự.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.invoice.findUnique({ where: { id: invoiceId }, select: { month: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      await assertPeriodOpen(initial.month, tx);
      await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
      const existing = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy hóa đơn.');
      if (existing.month !== initial.month) {
        throw new Error('CONFLICT: Kỳ hóa đơn vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.workflowStatus === InvoiceWorkflowStatus.VOIDED) {
        throw new Error('CONFLICT: Hóa đơn đã ở trạng thái VOIDED.');
      }
      if (new Prisma.Decimal(existing.paidAmount).gt(0)) {
        throw new Error('CONFLICT: Không thể hủy (VOID) hóa đơn đã có tiền thực thu. Vui lòng đảo giao dịch thanh toán trước.');
      }

      const next = await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          workflowStatus: InvoiceWorkflowStatus.VOIDED,
          voidedById: req.user!.id,
          voidedAt: new Date(),
          voidReason: reason,
        },
        include: { room: true },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'INVOICE_VOIDED',
          entityType: 'Invoice',
          entityId: invoiceId,
          severity: AuditSeverity.CRITICAL,
          beforeData: { workflowStatus: existing.workflowStatus, totalAmount: String(existing.totalAmount) },
          afterData: { workflowStatus: InvoiceWorkflowStatus.VOIDED, voidReason: reason },
          reason,
        },
        tx
      );

      return next;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Đã hủy (VOID) hóa đơn và lưu vết Audit Log.' });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:') || error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Controller Error - POST /:id/void]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi hủy hóa đơn.' });
  }
}

export async function updateInvoicePaymentHandler(req: Request, res: Response) {
  try {
    if (!hasRequestPermission(req.user, 'invoices.reconcile')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền ghi nhận thanh toán/đối soát (cần quyền invoices.reconcile).',
      });
    }

    const idempotencyKey = extractIdempotencyKeyHeader(req.headers['idempotency-key']);
    const invoiceId = parsePositiveInt(req.params.id);
    if (!invoiceId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hóa đơn (id) không hợp lệ.' });
    }

    const validation = validatePaymentUpdateInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({ success: false, data: null, message: validation.errors.join('; ') });
    }

    const { status, paymentMethod, paidAmount, transactionCode, note } = validation.parsed;
    const actingUserId = req.user!.id;

    const idempotentOutcome = await executeWithIdempotency({
      userId: actingUserId,
      endpoint: `PUT /api/invoices/${invoiceId}/status`,
      idempotencyKey,
      requestPayload: {
        invoiceId,
        status: status ?? null,
        paymentMethod,
        paidAmount: paidAmount ? paidAmount.toString() : null,
        transactionCode,
        note,
      },
      runInTransaction: async (tx) => {
        const currentPeriod = dateToPeriod(new Date());
        try {
          await assertPeriodOpen(currentPeriod, tx);
          await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${invoiceId} FOR UPDATE`;
        } catch (lockError: any) {
          const lockMsg = String(lockError?.message || lockError);
          if (
            lockMsg.startsWith('PERIOD_LOCKED:') ||
            lockMsg.startsWith('INVALID_PERIOD:') ||
            lockMsg.startsWith('PERIOD_LOCK_REQUIRED:')
          ) {
            throw lockError;
          }
          console.error('[Invoices Controller - Concurrency Lock Error]:', sanitizeForLog(lockMsg));
          throw new Error('LOCK_FAILED: Không thể thiết lập khóa an toàn cho hóa đơn. Vui lòng thử lại.');
        }

        const invoice = await tx.invoice.findUnique({
          where: { id: invoiceId },
          include: { room: true },
        });

        if (!invoice) {
          return {
            statusCode: 404,
            persistIdempotency: false,
            body: { success: false, data: null, message: 'Không tìm thấy hóa đơn cần cập nhật thanh toán.' },
          };
        }

        if (invoice.workflowStatus !== InvoiceWorkflowStatus.ISSUED) {
          throw new Error(
            `INVOICE_NOT_ISSUED: Chỉ hóa đơn đã phát hành (ISSUED) mới được phép ghi nhận thanh toán (hiện tại: ${invoice.workflowStatus}).`
          );
        }

        const cfg = await getOrCreateBuildingConfig(tx);
        const allowPartialPayment = Boolean(cfg?.allowPartialPayment);

        const totalAmount = new Prisma.Decimal(invoice.totalAmount);
        const currentPaid = new Prisma.Decimal(invoice.paidAmount || 0);
        const remainingAmount = Prisma.Decimal.max(new Prisma.Decimal(0), totalAmount.minus(currentPaid));

        if (status === InvoiceStatus.PARTIALLY_PAID && !allowPartialPayment) {
          throw new Error('PARTIAL_PAYMENT_NOT_ALLOWED: Không hỗ trợ thanh toán một phần theo cấu hình hiện tại. Vui lòng thanh toán đủ toàn bộ trong 1 lần.');
        }
        if (status === InvoiceStatus.UNPAID && currentPaid.greaterThan(0)) {
          throw new Error('INVALID_TRANSITION: Không thể chuyển trạng thái về UNPAID khi hóa đơn đã có khoản thanh toán được ghi nhận.');
        }

        if (transactionCode) {
          const duplicateTx = await tx.payment.findFirst({
            where: { transactionCode },
            select: { id: true, invoiceId: true },
          });
          if (duplicateTx) {
            throw new Error(
              duplicateTx.invoiceId === invoiceId
                ? `DUPLICATE_TRANSACTION_CODE: Mã giao dịch [${transactionCode}] đã được ghi nhận cho hóa đơn này.`
                : `DUPLICATE_TRANSACTION_CODE: Mã giao dịch [${transactionCode}] đã được sử dụng cho một hóa đơn khác.`
            );
          }
        }

        if (remainingAmount.isZero() && paidAmount && !paidAmount.isZero()) {
          throw new Error('ALREADY_PAID: Hóa đơn này đã được thanh toán đầy đủ 100%. Không thể nộp thêm tiền.');
        }

        if (paidAmount && paidAmount.greaterThan(remainingAmount)) {
          throw new Error(
            `OVERPAYMENT: Số tiền thanh toán (${paidAmount.toString()} VND) vượt quá số tiền còn lại cần nộp (${remainingAmount.toString()} VND).`
          );
        }

        let effectivePaidAmount = paidAmount;
        if (!effectivePaidAmount && status === InvoiceStatus.PAID && remainingAmount.greaterThan(0)) {
          effectivePaidAmount = remainingAmount;
        }

        if (effectivePaidAmount && !allowPartialPayment && effectivePaidAmount.lessThan(remainingAmount)) {
          throw new Error(
            `PARTIAL_PAYMENT_NOT_ALLOWED: Không hỗ trợ thanh toán một phần. Vui lòng thanh toán đủ toàn bộ số tiền còn lại (${remainingAmount.toString()} VND) trong 1 lần.`
          );
        }

        const paymentIncrement =
          effectivePaidAmount && !effectivePaidAmount.isZero()
            ? effectivePaidAmount
            : new Prisma.Decimal(0);
        const newPaidAmount = currentPaid.plus(paymentIncrement);
        const calculatedStatus = deriveInvoicePaymentStatus(newPaidAmount, totalAmount);

        if (status && status !== calculatedStatus) {
          throw new Error(
            `STATUS_MISMATCH: Trạng thái yêu cầu (${status}) không khớp với tổng tiền đã thanh toán (${newPaidAmount.toString()} / ${totalAmount.toString()} VND; trạng thái hợp lệ là ${calculatedStatus}).`
          );
        }

        if (paymentIncrement.isZero()) {
          // No-op: không ghi Payment, không spam PAYMENT_RECORDED
          return {
            statusCode: 200,
            body: {
              success: true,
              data: { ...invoice, payments: [] },
              message: 'Không có khoản thanh toán mới nào được ghi nhận.',
              _isNoOp: true,
            } as any,
          };
        }

        await tx.payment.create({
          data: {
            invoiceId,
            amount: paymentIncrement,
            paymentMethod,
            transactionCode,
            note,
            recordedById: actingUserId,
            recordedAt: new Date(),
            idempotencyKey: idempotencyKey || null,
          },
        });

        const updatedInvoice = await tx.invoice.update({
          where: { id: invoiceId },
          data: {
            status: calculatedStatus,
            paidAmount: newPaidAmount,
          },
          include: {
            room: true,
            payments: { orderBy: [{ paidAt: 'desc' }, { id: 'desc' }] },
          },
        });

        await writeAuditLog(
          {
            ...buildAuditContextFromRequest(req),
            action: 'INVOICE_PAYMENT_RECORD',
            entityType: 'Invoice',
            entityId: invoiceId,
            severity: AuditSeverity.WARNING,
            beforeData: { status: invoice.status, paidAmount: String(invoice.paidAmount) },
            afterData: {
              status: updatedInvoice.status,
              paidAmount: String(updatedInvoice.paidAmount),
              paymentIncrement: String(paymentIncrement),
              paymentMethod,
              transactionCode: transactionCode || null,
              allowPartialPayment,
            },
          },
          tx
        );

        return {
          statusCode: 200,
          body: {
            success: true,
            data: updatedInvoice,
            message: 'Cập nhật trạng thái thanh toán và ghi nhận giao dịch thành công.',
          },
        };
      },
    });

    const isNoOp = Boolean((idempotentOutcome.body as any)?._isNoOp);
    const responseBody =
      idempotentOutcome.body && typeof idempotentOutcome.body === 'object'
        ? { ...(idempotentOutcome.body as Record<string, unknown>) }
        : idempotentOutcome.body;
    if (responseBody && typeof responseBody === 'object' && '_isNoOp' in responseBody) {
      delete (responseBody as any)._isNoOp;
    }

    if (idempotentOutcome.replayed) {
      res.setHeader?.('Idempotency-Replayed', 'true');
    } else if (idempotentOutcome.retryAfterSeconds) {
      res.setHeader?.('Retry-After', String(idempotentOutcome.retryAfterSeconds));
    }

    if (!idempotentOutcome.replayed && !isNoOp && idempotentOutcome.statusCode === 200) {
      try {
        const inv = (responseBody as any)?.data;
        if (inv?.id && inv?.roomId) {
          const roomLabel = inv.room?.roomNumber ? `Phòng ${inv.room.roomNumber}` : 'Căn hộ';
          const latestPayment = Array.isArray(inv.payments) ? inv.payments[0] : null;
          const statusLabel =
            inv.status === InvoiceStatus.PAID
              ? 'Đã hoàn thành thanh toán'
              : inv.status === InvoiceStatus.PARTIALLY_PAID
              ? 'Thanh toán một phần'
              : 'Chưa thanh toán';
          emitActivityEvent(
            { roomId: inv.roomId, staffAll: true },
            {
              id: latestPayment?.id ? `payment-${latestPayment.id}` : `payment-inv-${inv.id}-${Date.now()}`,
              type: 'PAYMENT_RECORDED',
              title: `Ghi nhận thanh toán ${roomLabel} kỳ ${inv.month}`,
              description: latestPayment?.amount
                ? `Số tiền: ${Number(latestPayment.amount).toLocaleString('vi-VN')} ₫`
                : `Trạng thái: ${statusLabel}`,
              createdAt: latestPayment?.paidAt ? new Date(latestPayment.paidAt).toISOString() : new Date().toISOString(),
              actorUserId: actingUserId,
              targetPathByRole: { ADMIN: '/dashboard', STAFF: '/billing', RESIDENT: '/resident/invoices' },
            }
          );
        }
      } catch {
        // Non-blocking
      }
    }

    return res.status(idempotentOutcome.statusCode).json(responseBody);
  } catch (error: any) {
    if (error instanceof IdempotencyValidationError) {
      return res.status(error.statusCode).json({ success: false, data: null, message: error.message });
    }
    if (error?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Mã giao dịch (transactionCode) đã tồn tại trên hệ thống.' });
    }
    if (
      error.message?.startsWith('DUPLICATE_TRANSACTION_CODE:') ||
      error.message?.startsWith('INVOICE_NOT_ISSUED:') ||
      error.message?.startsWith('PERIOD_LOCKED:') ||
      error.message?.startsWith('LOCK_FAILED:')
    ) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (
      error.message?.startsWith('PARTIAL_PAYMENT_NOT_ALLOWED:') ||
      error.message?.startsWith('INVALID_TRANSITION:') ||
      error.message?.startsWith('ALREADY_PAID:') ||
      error.message?.startsWith('OVERPAYMENT:') ||
      error.message?.startsWith('STATUS_MISMATCH:')
    ) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Invoices Controller Error - PUT /:id/status]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật thanh toán.' });
  }
}
