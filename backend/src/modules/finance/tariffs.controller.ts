// =========================================================================
// PHÂN HỆ BIỂU PHÍ TÒA NHÀ (FEE TARIFFS)
// Mounted at: /api/finance/tariffs
// Lifecycle: DRAFT -> PENDING_APPROVAL -> ACTIVE -> INACTIVE
// Maker-Checker bắt buộc khi phê duyệt; chặn chồng chéo hiệu lực cùng (category, rateBasis).
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  AuditSeverity,
  FeeRateBasis,
  FeeTariffStatus,
  InvoiceLineCategory,
  Prisma,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { assertMakerChecker, MAX_DECIMAL_12_2, parseStrictDecimal } from './finance.policy';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

const VALID_CATEGORIES = new Set<string>(Object.values(InvoiceLineCategory));
const VALID_RATE_BASES = new Set<string>(Object.values(FeeRateBasis));
const VALID_STATUSES = new Set<string>(Object.values(FeeTariffStatus));

function parseDateSafe(raw: unknown): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function rangesOverlap(
  aStart: Date,
  aEnd: Date | null,
  bStart: Date,
  bEnd: Date | null
): boolean {
  const aEndMs = aEnd ? aEnd.getTime() : Number.POSITIVE_INFINITY;
  const bEndMs = bEnd ? bEnd.getTime() : Number.POSITIVE_INFINITY;
  return aStart.getTime() <= bEndMs && bStart.getTime() <= aEndMs;
}

// GET /api/finance/tariffs
router.get('/', requirePermissions('tariffs.view'), async (req: Request, res: Response) => {
  try {
    const where: Prisma.FeeTariffWhereInput = {};
    if (typeof req.query.category === 'string' && VALID_CATEGORIES.has(req.query.category)) {
      where.category = req.query.category as InvoiceLineCategory;
    }
    if (typeof req.query.rateBasis === 'string' && VALID_RATE_BASES.has(req.query.rateBasis)) {
      where.rateBasis = req.query.rateBasis as FeeRateBasis;
    }
    if (typeof req.query.status === 'string' && VALID_STATUSES.has(req.query.status)) {
      where.status = req.query.status as FeeTariffStatus;
    }
    if (req.query.isActive === 'true') where.isActive = true;
    if (req.query.isActive === 'false') where.isActive = false;

    const tariffs = await prisma.feeTariff.findMany({
      where,
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        approvedBy: { select: { id: true, fullName: true, username: true } },
      },
      orderBy: [{ category: 'asc' }, { effectiveFrom: 'desc' }, { id: 'desc' }],
    });

    return res.json({ success: true, data: tariffs, message: 'Lấy danh sách biểu phí thành công.' });
  } catch (err: any) {
    console.error('[List FeeTariffs Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải biểu phí.' });
  }
});

// POST /api/finance/tariffs
router.post('/', requirePermissions('tariffs.create'), async (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const unit = typeof req.body?.unit === 'string' ? req.body.unit.trim() : '';
    const rateBasis = typeof req.body?.rateBasis === 'string' ? req.body.rateBasis.trim() : '';
    const unitPrice = parseStrictDecimal(req.body?.unitPrice, 2);
    const effectiveFrom = parseDateSafe(req.body?.effectiveFrom);
    const effectiveTo = req.body?.effectiveTo ? parseDateSafe(req.body.effectiveTo) : null;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;

    if (name.length < 2 || name.length > 150) {
      return res.status(400).json({ success: false, data: null, message: 'Tên biểu phí phải từ 2 đến 150 ký tự.' });
    }
    if (!VALID_CATEGORIES.has(category)) {
      return res.status(400).json({ success: false, data: null, message: 'Hạng mục biểu phí (category) không hợp lệ.' });
    }
    if (!VALID_RATE_BASES.has(rateBasis)) {
      return res.status(400).json({ success: false, data: null, message: 'Cơ sở tính phí (rateBasis) không hợp lệ.' });
    }
    if (!unit || unit.length > 40) {
      return res.status(400).json({ success: false, data: null, message: 'Đơn vị tính phải từ 1 đến 40 ký tự.' });
    }
    if (!unitPrice || unitPrice.lt(0) || unitPrice.gt(MAX_DECIMAL_12_2)) {
      return res.status(400).json({ success: false, data: null, message: 'Đơn giá biểu phí phải là số >= 0 hợp lệ.' });
    }
    if (!effectiveFrom) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày bắt đầu hiệu lực (effectiveFrom) không hợp lệ.' });
    }
    if (req.body?.effectiveTo && !effectiveTo) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày kết thúc hiệu lực (effectiveTo) không hợp lệ.' });
    }
    if (effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày kết thúc hiệu lực phải >= ngày bắt đầu.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      const tariff = await tx.feeTariff.create({
        data: {
          name,
          category: category as InvoiceLineCategory,
          unit,
          rateBasis: rateBasis as FeeRateBasis,
          unitPrice,
          effectiveFrom,
          effectiveTo,
          status: FeeTariffStatus.DRAFT,
          isActive: false,
          note,
          createdById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'FEE_TARIFF_CREATED',
          entityType: 'FeeTariff',
          entityId: tariff.id,
          severity: AuditSeverity.INFO,
          afterData: {
            id: tariff.id,
            name: tariff.name,
            category: tariff.category,
            rateBasis: tariff.rateBasis,
            unitPrice: tariff.unitPrice.toFixed(2),
            status: tariff.status,
          },
        },
        tx
      );
      return tariff;
    });

    return res.status(201).json({ success: true, data: created, message: 'Đã tạo bản nháp biểu phí thành công.' });
  } catch (err: any) {
    console.error('[Create FeeTariff Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo biểu phí.' });
  }
});

// PUT /api/finance/tariffs/:id (chỉ DRAFT)
router.put('/:id', requirePermissions('tariffs.update'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, data: null, message: 'Mã biểu phí không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.feeTariff.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy biểu phí.');
      if (existing.status !== FeeTariffStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ được chỉnh sửa biểu phí ở trạng thái DRAFT (Hiện tại: ${existing.status}).`);
      }

      const data: Prisma.FeeTariffUpdateInput = {};
      if (req.body?.name !== undefined) {
        const name = String(req.body.name).trim();
        if (name.length < 2 || name.length > 150) throw new Error('BAD_INPUT: Tên biểu phí phải từ 2 đến 150 ký tự.');
        data.name = name;
      }
      if (req.body?.unit !== undefined) {
        const unit = String(req.body.unit).trim();
        if (!unit || unit.length > 40) throw new Error('BAD_INPUT: Đơn vị tính không hợp lệ.');
        data.unit = unit;
      }
      if (req.body?.unitPrice !== undefined) {
        const unitPrice = parseStrictDecimal(req.body.unitPrice, 2);
        if (!unitPrice || unitPrice.lt(0) || unitPrice.gt(MAX_DECIMAL_12_2)) {
          throw new Error('BAD_INPUT: Đơn giá phải >= 0.');
        }
        data.unitPrice = unitPrice;
      }
      const nextFrom = req.body?.effectiveFrom !== undefined ? parseDateSafe(req.body.effectiveFrom) : existing.effectiveFrom;
      if (!nextFrom) throw new Error('BAD_INPUT: Ngày bắt đầu hiệu lực không hợp lệ.');
      const nextTo = req.body?.effectiveTo === null || req.body?.effectiveTo === ''
        ? null
        : req.body?.effectiveTo !== undefined
        ? parseDateSafe(req.body.effectiveTo)
        : existing.effectiveTo;
      if (req.body?.effectiveTo && !nextTo) throw new Error('BAD_INPUT: Ngày kết thúc hiệu lực không hợp lệ.');
      if (nextTo && nextTo.getTime() < nextFrom.getTime()) {
        throw new Error('BAD_INPUT: Ngày kết thúc hiệu lực phải >= ngày bắt đầu.');
      }
      data.effectiveFrom = nextFrom;
      data.effectiveTo = nextTo;
      if (req.body?.note !== undefined) {
        data.note = req.body.note ? String(req.body.note).trim().slice(0, 500) : null;
      }

      const row = await tx.feeTariff.update({ where: { id }, data });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'FEE_TARIFF_UPDATED',
          entityType: 'FeeTariff',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { name: existing.name, unitPrice: existing.unitPrice.toFixed(2) },
          afterData: { name: row.name, unitPrice: row.unitPrice.toFixed(2) },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Cập nhật biểu phí nháp thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Update FeeTariff Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật biểu phí.' });
  }
});

// POST /api/finance/tariffs/:id/submit
router.post('/:id/submit', async (req: Request, res: Response) => {
  try {
    if (!hasRequestPermission(req.user, 'tariffs.create') && !hasRequestPermission(req.user, 'tariffs.update')) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền trình duyệt biểu phí.' });
    }
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã biểu phí không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "FeeTariff" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.feeTariff.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy biểu phí.');
      if (existing.status !== FeeTariffStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ biểu phí DRAFT mới được trình duyệt (Hiện tại: ${existing.status}).`);
      }
      const row = await tx.feeTariff.update({
        where: { id },
        data: {
          status: FeeTariffStatus.PENDING_APPROVAL,
          submittedById: req.user!.id,
          submittedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'FEE_TARIFF_SUBMITTED',
          entityType: 'FeeTariff',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: row.status, submittedById: row.submittedById },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã trình duyệt biểu phí thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Submit FeeTariff Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt biểu phí.' });
  }
});

// POST /api/finance/tariffs/:id/approve (Maker-Checker + kiểm tra chồng chéo hiệu lực)
router.post('/:id/approve', requirePermissions('tariffs.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã biểu phí không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "FeeTariff" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.feeTariff.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy biểu phí.');
      if (existing.status !== FeeTariffStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ biểu phí PENDING_APPROVAL mới được phê duyệt (Hiện tại: ${existing.status}).`);
      }

      await assertMakerChecker({
        createdById: existing.createdById,
        submittedById: existing.submittedById ?? null,
        approverUser: req.user!,
        entityLabel: `biểu phí #${id}`,
        dbClient: tx,
      });

      const activeSameGroup = await tx.feeTariff.findMany({
        where: {
          id: { not: id },
          category: existing.category,
          rateBasis: existing.rateBasis,
          status: FeeTariffStatus.ACTIVE,
          isActive: true,
        },
        select: { id: true, name: true, effectiveFrom: true, effectiveTo: true },
      });

      for (const other of activeSameGroup) {
        if (rangesOverlap(existing.effectiveFrom, existing.effectiveTo, other.effectiveFrom, other.effectiveTo)) {
          throw new Error(
            `TARIFF_OVERLAP: Hiệu lực biểu phí bị chồng chéo với biểu phí đang hoạt động #${other.id} (${other.name}). Vui lòng ngừng hiệu lực biểu phí cũ trước.`
          );
        }
      }

      const row = await tx.feeTariff.update({
        where: { id },
        data: {
          status: FeeTariffStatus.ACTIVE,
          isActive: true,
          approvedById: req.user!.id,
          approvedAt: new Date(),
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'FEE_TARIFF_APPROVED',
          entityType: 'FeeTariff',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status, isActive: existing.isActive },
          afterData: { status: row.status, isActive: row.isActive, approvedById: row.approvedById },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Phê duyệt và kích hoạt biểu phí thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:')) {
      return res.status(403).json({
        success: false,
        code: 'MAKER_CHECKER_VIOLATION',
        data: null,
        message: msg.slice(24).trim(),
      });
    }
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    if (msg.startsWith('TARIFF_OVERLAP:')) return res.status(409).json({ success: false, data: null, message: msg.slice(15).trim() });
    console.error('[Approve FeeTariff Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt biểu phí.' });
  }
});

// POST /api/finance/tariffs/:id/deactivate
router.post('/:id/deactivate', requirePermissions('tariffs.update'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã biểu phí không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.feeTariff.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy biểu phí.');
      if (existing.status === FeeTariffStatus.INACTIVE) {
        return existing;
      }
      const row = await tx.feeTariff.update({
        where: { id },
        data: {
          status: FeeTariffStatus.INACTIVE,
          isActive: false,
          effectiveTo: existing.effectiveTo ?? new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'FEE_TARIFF_DEACTIVATED',
          entityType: 'FeeTariff',
          entityId: id,
          severity: AuditSeverity.WARNING,
          reason: reason || null,
          beforeData: { status: existing.status, isActive: existing.isActive },
          afterData: { status: row.status, isActive: row.isActive },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã ngừng hiệu lực biểu phí.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    console.error('[Deactivate FeeTariff Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi ngừng hiệu lực biểu phí.' });
  }
});

export default router;
