// =========================================================================
// PHÂN HỆ QUẢN LÝ HỢP ĐỒNG (CONTRACTS MODULE — /api/contracts)
// Prompt 6/10:
//   - Lifecycle: DRAFT -> PENDING_APPROVAL -> ACTIVE -> EXPIRED / TERMINATED
//   - Maker-Checker bắt buộc khi duyệt (người tạo KHÔNG được tự duyệt)
//   - Cảnh báo hết hạn 60/30 ngày idempotent (không gửi cho TERMINATED)
//   - Không hard-delete; hỗ trợ liên kết ExpenseVoucher & versioning (previousContractId)
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, ContractStatus, Role, VendorStatus } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { assertMakerChecker } from '../finance/finance.policy';
import { dispatchContractExpiryReminders, evaluateContractExpiry } from './contracts.reminders.service';
import {
  VALID_CONTRACT_STATUSES,
  validateCreateContractInput,
  validateUpdateContractInput,
} from './contracts.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không có quyền truy cập hệ thống quản lý hợp đồng nội bộ.',
    });
  }
  return next();
});

const CONTRACT_INCLUDE = {
  vendor: { select: { id: true, vendorCode: true, legalName: true, status: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  approvedBy: { select: { id: true, fullName: true, username: true } },
  terminatedBy: { select: { id: true, fullName: true, username: true } },
  _count: { select: { expenseVouchers: true, reminders: true } },
};

// GET /api/contracts/expiry-alerts
router.get('/expiry-alerts', requirePermissions('contracts.view'), async (req: Request, res: Response) => {
  try {
    const now = req.query.asOf ? new Date(String(req.query.asOf)) : new Date();
    if (Number.isNaN(now.getTime())) return res.status(400).json({ success: false, data: null, message: 'asOf không hợp lệ.' });
    const upper = new Date(now.getTime() + 61 * 86_400_000);

    const rows = await prisma.contract.findMany({
      where: {
        status: { in: [ContractStatus.ACTIVE, ContractStatus.EXPIRED] },
        endDate: { lte: upper },
      },
      include: {
        vendor: { select: { id: true, vendorCode: true, legalName: true } },
        reminders: { orderBy: { sentAt: 'desc' } },
      },
      orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
    });

    const alerts = rows
      .map((c) => {
        const d = evaluateContractExpiry(c, now);
        if (!d.reminderType) return null;
        return {
          contractId: c.id,
          contractNumber: c.contractNumber,
          name: c.name,
          vendor: c.vendor,
          status: c.status,
          endDate: c.endDate,
          daysRemaining: d.daysRemaining,
          reminderType: d.reminderType,
          alreadySent: c.reminders.some((r) => r.reminderType === d.reminderType),
        };
      })
      .filter(Boolean);

    return res.status(200).json({ success: true, data: alerts, message: 'Lấy danh sách cảnh báo hết hạn hợp đồng thành công.' });
  } catch (error: any) {
    console.error('[Contracts Error - GET /expiry-alerts]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts/expiry-alerts/dispatch (idempotent trigger)
router.post('/expiry-alerts/dispatch', requirePermissions('contracts.approve'), async (req: Request, res: Response) => {
  try {
    const now = req.body?.asOf ? new Date(String(req.body.asOf)) : new Date();
    if (Number.isNaN(now.getTime())) return res.status(400).json({ success: false, data: null, message: 'asOf không hợp lệ.' });
    const out = await dispatchContractExpiryReminders(prisma, {
      now,
      actorUserId: req.user!.id,
      auditCtx: buildAuditContextFromRequest(req),
    });
    return res.status(200).json({
      success: true,
      data: out,
      message: `Đã xử lý cảnh báo hợp đồng: gửi mới ${out.dispatched}, bỏ qua trùng ${out.skippedDuplicates}, hết hạn ${out.markedExpired}.`,
    });
  } catch (error: any) {
    console.error('[Contracts Error - POST /expiry-alerts/dispatch]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/contracts
router.get('/', requirePermissions('contracts.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    if (req.query.status) {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_CONTRACT_STATUSES.includes(s as ContractStatus)) return res.status(400).json({ success: false, data: null, message: 'status không hợp lệ.' });
      where.status = s;
    }
    if (req.query.vendorId) {
      const vid = parsePositiveInt(req.query.vendorId);
      if (!vid) return res.status(400).json({ success: false, data: null, message: 'vendorId không hợp lệ.' });
      where.vendorId = vid;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { contractNumber: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
        { vendor: { legalName: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.contract.count({ where }),
      prisma.contract.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ endDate: 'asc' }, { id: 'desc' }],
        include: CONTRACT_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: { page: pag.page, limit: pag.limit, total, totalPages: Math.ceil(total / pag.limit) || 1 },
      message: 'Lấy danh sách hợp đồng thành công.',
    });
  } catch (error: any) {
    console.error('[Contracts Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/contracts/:id
router.get('/:id', requirePermissions('contracts.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const contract = await prisma.contract.findUnique({
      where: { id },
      include: {
        ...CONTRACT_INCLUDE,
        expenseVouchers: { orderBy: { expenseDate: 'desc' }, take: 50 },
        reminders: { orderBy: { sentAt: 'desc' } },
      },
    });
    if (!contract) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    return res.status(200).json({ success: true, data: contract, message: 'Lấy chi tiết hợp đồng thành công.' });
  } catch (error: any) {
    console.error('[Contracts Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/contracts/:id/expenses
router.get('/:id/expenses', requirePermissions('contracts.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const exists = await prisma.contract.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });

    const vouchers = await prisma.expenseVoucher.findMany({
      where: { contractId: id },
      orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
      include: {
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
        paidBy: { select: { id: true, fullName: true } },
      },
    });
    return res.status(200).json({ success: true, data: vouchers, message: 'Lấy danh sách phiếu chi liên quan thành công.' });
  } catch (error: any) {
    console.error('[Contracts Error - GET /:id/expenses]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts (DRAFT)
router.post('/', requirePermissions('contracts.create'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateContractInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const input = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      const vendor = await tx.vendor.findUnique({ where: { id: input.vendorId }, select: { id: true, status: true } });
      if (!vendor) throw new Error('VENDOR_NOT_FOUND');
      if (vendor.status !== VendorStatus.ACTIVE) throw new Error('VENDOR_INACTIVE');

      let version = 1;
      if (input.previousContractId) {
        const prev = await tx.contract.findUnique({ where: { id: input.previousContractId }, select: { id: true, version: true } });
        if (!prev) throw new Error('PREV_NOT_FOUND');
        version = prev.version + 1;
      }

      const contract = await tx.contract.create({
        data: { ...input, version, status: ContractStatus.DRAFT, createdById: req.user!.id },
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'CONTRACT_CREATED',
          entityType: 'Contract',
          entityId: contract.id,
          severity: AuditSeverity.INFO,
          afterData: { contractNumber: contract.contractNumber, vendorId: contract.vendorId, contractValue: contract.contractValue.toFixed(2), status: contract.status },
        },
        tx
      );
      return contract;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo bản nháp hợp đồng thành công.' });
  } catch (error: any) {
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Số hợp đồng đã tồn tại.' });
    if (error?.message === 'VENDOR_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhà cung cấp.' });
    if (error?.message === 'VENDOR_INACTIVE') return res.status(409).json({ success: false, data: null, message: 'Nhà cung cấp đã ngừng hợp tác.' });
    if (error?.message === 'PREV_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng gốc (previousContractId).' });
    console.error('[Contracts Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// PUT /api/contracts/:id (CHỈ DRAFT)
router.put('/:id', requirePermissions('contracts.create'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const val = validateUpdateContractInput(req.body);
    if (!val.isValid || !val.parsed) return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.contract.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ContractStatus.DRAFT) throw new Error('INVALID_STATE');

      const mergedStart = val.parsed!.startDate ?? existing.startDate;
      const mergedEnd = val.parsed!.endDate ?? existing.endDate;
      if (mergedEnd < mergedStart) throw new Error('INVALID_DATES');

      const saved = await tx.contract.update({
        where: { id },
        data: val.parsed!,
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'CONTRACT_UPDATED',
          entityType: 'Contract',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { name: existing.name, contractValue: existing.contractValue.toFixed(2) },
          afterData: { name: saved.name, contractValue: saved.contractValue.toFixed(2) },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật bản nháp hợp đồng thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ được chỉnh sửa hợp đồng ở trạng thái DRAFT. Vui lòng tạo phiên bản mới nếu cần gia hạn/điều chỉnh.' });
    if (error?.message === 'INVALID_DATES') return res.status(400).json({ success: false, data: null, message: 'endDate phải >= startDate.' });
    console.error('[Contracts Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts/:id/submit (DRAFT -> PENDING_APPROVAL)
router.post('/:id/submit', requirePermissions('contracts.create'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.contract.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ContractStatus.DRAFT) throw new Error('INVALID_STATE');
      const saved = await tx.contract.update({
        where: { id },
        data: {
          status: ContractStatus.PENDING_APPROVAL,
          submittedById: req.user!.id,
          submittedAt: new Date(),
          rejectionReason: null,
        },
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        { ...auditCtx, action: 'CONTRACT_SUBMITTED', entityType: 'Contract', entityId: id, severity: AuditSeverity.INFO, beforeData: { status: existing.status }, afterData: { status: saved.status, submittedById: saved.submittedById } },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: updated, message: 'Đã trình duyệt hợp đồng.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ hợp đồng DRAFT mới được trình duyệt.' });
    console.error('[Contracts Error - POST /:id/submit]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts/:id/approve (Maker-Checker: approvedById !== createdById)
router.post('/:id/approve', requirePermissions('contracts.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.contract.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ContractStatus.PENDING_APPROVAL) throw new Error('INVALID_STATE');
      await assertMakerChecker({
        createdById: existing.createdById,
        submittedById: existing.submittedById ?? null,
        approverUser: req.user!,
        entityLabel: `hợp đồng #${id}`,
        dbClient: tx,
      });

      const saved = await tx.contract.update({
        where: { id },
        data: {
          status: ContractStatus.ACTIVE,
          approvedById: req.user!.id,
          approvedAt: new Date(),
          rejectionReason: null,
        },
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        { ...auditCtx, action: 'CONTRACT_APPROVED', entityType: 'Contract', entityId: id, severity: AuditSeverity.INFO, beforeData: { status: existing.status }, afterData: { status: saved.status, approvedById: req.user!.id } },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: updated, message: 'Phê duyệt hợp đồng thành công (chuyển sang ACTIVE).' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ hợp đồng PENDING_APPROVAL mới được duyệt.' });
    if (error?.message?.startsWith('MAKER_CHECKER_VIOLATION:')) {
      return res.status(403).json({ success: false, code: 'MAKER_CHECKER_VIOLATION', data: null, message: error.message.slice(24).trim() });
    }
    console.error('[Contracts Error - POST /:id/approve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts/:id/reject (bắt buộc reason; trả về DRAFT để sửa)
router.post('/:id/reject', requirePermissions('contracts.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do từ chối (reason) phải từ 3 đến 500 ký tự.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.contract.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ContractStatus.PENDING_APPROVAL) throw new Error('INVALID_STATE');
      await assertMakerChecker({
        createdById: existing.createdById,
        submittedById: existing.submittedById ?? null,
        approverUser: req.user!,
        entityLabel: `hợp đồng #${id}`,
        dbClient: tx,
      });

      const saved = await tx.contract.update({
        where: { id },
        data: {
          status: ContractStatus.DRAFT,
          submittedById: null,
          submittedAt: null,
          rejectionReason: reason,
        },
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        { ...auditCtx, action: 'CONTRACT_REJECTED', entityType: 'Contract', entityId: id, severity: AuditSeverity.WARNING, beforeData: { status: existing.status, submittedById: existing.submittedById ?? null }, afterData: { status: saved.status, submittedById: null }, reason },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: updated, message: 'Đã từ chối hợp đồng và trả về DRAFT.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ hợp đồng PENDING_APPROVAL mới được từ chối.' });
    if (error?.message?.startsWith('MAKER_CHECKER_VIOLATION:')) {
      return res.status(403).json({ success: false, code: 'MAKER_CHECKER_VIOLATION', data: null, message: error.message.slice(24).trim() });
    }
    console.error('[Contracts Error - POST /:id/reject]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/contracts/:id/terminate (lưu actor, thời gian, lý do)
router.post('/:id/terminate', requirePermissions('contracts.terminate'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do chấm dứt hợp đồng (reason) phải từ 3 đến 500 ký tự.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.contract.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== ContractStatus.ACTIVE && existing.status !== ContractStatus.EXPIRED) {
        throw new Error('INVALID_STATE');
      }

      const saved = await tx.contract.update({
        where: { id },
        data: {
          status: ContractStatus.TERMINATED,
          terminatedById: req.user!.id,
          terminatedAt: new Date(),
          terminationReason: reason,
        },
        include: CONTRACT_INCLUDE,
      });
      await writeAuditLog(
        { ...auditCtx, action: 'CONTRACT_TERMINATED', entityType: 'Contract', entityId: id, severity: AuditSeverity.WARNING, beforeData: { status: existing.status }, afterData: { status: saved.status }, reason },
        tx
      );
      return saved;
    });
    return res.status(200).json({ success: true, data: updated, message: 'Chấm dứt hợp đồng thành công (giữ nguyên toàn bộ phiếu chi lịch sử).' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hợp đồng.' });
    if (error?.message === 'INVALID_STATE') return res.status(409).json({ success: false, data: null, message: 'Chỉ hợp đồng ACTIVE hoặc EXPIRED mới được chấm dứt.' });
    console.error('[Contracts Error - POST /:id/terminate]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
