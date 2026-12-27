// =========================================================================
// PHÂN HỆ NGÂN SÁCH TÒA NHÀ (BUDGETS)
// Mounted at: /api/finance/budgets
// Lifecycle: DRAFT -> PENDING_APPROVAL -> APPROVED | REJECTED
// Trả kèm số liệu thực tế: committed (APPROVED+PAID), actual (PAID), remaining, utilizationPercent.
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  AuditSeverity,
  BudgetStatus,
  ExpenseVoucherStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import {
  assertMakerChecker,
  isValidPeriod,
  MAX_DECIMAL_12_2,
  parseStrictDecimal,
  roundVndHalfUp,
} from './finance.policy';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

const VALID_STATUSES = new Set<string>(Object.values(BudgetStatus));

// GET /api/finance/budgets
router.get('/', requirePermissions('budgets.view'), async (req: Request, res: Response) => {
  try {
    const where: Prisma.BudgetWhereInput = {};
    if (req.query.fiscalYear) {
      const fy = parsePositiveInt(req.query.fiscalYear);
      if (fy) where.fiscalYear = fy;
    }
    if (typeof req.query.period === 'string' && (req.query.period === 'ANNUAL' || isValidPeriod(req.query.period))) {
      where.period = req.query.period.trim();
    }
    if (typeof req.query.status === 'string' && VALID_STATUSES.has(req.query.status)) {
      where.status = req.query.status as BudgetStatus;
    }

    const budgets = await prisma.budget.findMany({
      where,
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        approvedBy: { select: { id: true, fullName: true, username: true } },
      },
      orderBy: [{ fiscalYear: 'desc' }, { period: 'desc' }, { category: 'asc' }],
    });

    const enriched = await Promise.all(
      budgets.map(async (b) => {
        const periodFilter: Prisma.StringFilter | string =
          b.period === 'ANNUAL' ? { startsWith: `${b.fiscalYear}-` } : b.period;

        const [committedAgg, paidAgg] = await Promise.all([
          prisma.expenseVoucher.aggregate({
            where: {
              category: b.category,
              period: periodFilter,
              status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
            },
            _sum: { amount: true },
          }),
          prisma.expenseVoucher.aggregate({
            where: {
              category: b.category,
              period: periodFilter,
              status: ExpenseVoucherStatus.PAID,
            },
            _sum: { amount: true },
          }),
        ]);

        const baseAmount =
          b.status === BudgetStatus.APPROVED
            ? new Prisma.Decimal(b.approvedAmount)
            : new Prisma.Decimal(b.allocatedAmount);
        const committed = new Prisma.Decimal(committedAgg._sum.amount || 0);
        const actual = new Prisma.Decimal(paidAgg._sum.amount || 0);
        const remaining = baseAmount.minus(committed).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const utilizationPercent = baseAmount.gt(0)
          ? Number(committed.dividedBy(baseAmount).times(100).toDecimalPlaces(2))
          : 0;

        return {
          ...b,
          committedAmount: committed.toFixed(2),
          actualAmount: actual.toFixed(2),
          remainingAmount: remaining.toFixed(2),
          utilizationPercent,
        };
      })
    );

    return res.json({ success: true, data: enriched, message: 'Lấy danh sách ngân sách thành công.' });
  } catch (err: any) {
    console.error('[List Budgets Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải ngân sách.' });
  }
});

// POST /api/finance/budgets
router.post('/', requirePermissions('budgets.manage'), async (req: Request, res: Response) => {
  try {
    const fiscalYear = parsePositiveInt(req.body?.fiscalYear);
    const period = typeof req.body?.period === 'string' ? req.body.period.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const rawAllocated = parseStrictDecimal(req.body?.allocatedAmount, 2);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;

    if (!fiscalYear || fiscalYear < 2000 || fiscalYear > 2100) {
      return res.status(400).json({ success: false, data: null, message: 'Năm tài chính (fiscalYear) không hợp lệ.' });
    }
    if (period !== 'ANNUAL' && !isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Kỳ ngân sách phải là ANNUAL hoặc YYYY-MM.' });
    }
    if (period !== 'ANNUAL' && Number(period.slice(0, 4)) !== fiscalYear) {
      return res.status(400).json({ success: false, data: null, message: 'Năm của kỳ ngân sách phải khớp fiscalYear.' });
    }
    if (!category || category.length > 80) {
      return res.status(400).json({ success: false, data: null, message: 'Danh mục ngân sách không hợp lệ.' });
    }
    if (!rawAllocated || rawAllocated.lte(0) || rawAllocated.gt(MAX_DECIMAL_12_2)) {
      return res.status(400).json({ success: false, data: null, message: 'Hạn mức ngân sách phải > 0.' });
    }
    const allocatedAmount = roundVndHalfUp(rawAllocated);

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      const dup = await tx.budget.findUnique({
        where: { fiscalYear_period_category: { fiscalYear, period, category } },
        select: { id: true },
      });
      if (dup) throw new Error('DUPLICATE: Ngân sách cho năm, kỳ và danh mục này đã tồn tại.');

      const budget = await tx.budget.create({
        data: {
          fiscalYear,
          period,
          category,
          allocatedAmount,
          approvedAmount: new Prisma.Decimal('0.00'),
          note,
          status: BudgetStatus.DRAFT,
          createdById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'BUDGET_CREATED',
          entityType: 'Budget',
          entityId: budget.id,
          severity: AuditSeverity.INFO,
          afterData: { id: budget.id, fiscalYear, period, category, allocatedAmount: allocatedAmount.toFixed(2) },
        },
        tx
      );
      return budget;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo bản nháp ngân sách thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('DUPLICATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(10).trim() });
    console.error('[Create Budget Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo ngân sách.' });
  }
});

// PUT /api/finance/budgets/:id (chỉ DRAFT)
router.put('/:id', requirePermissions('budgets.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ngân sách không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.budget.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
      if (existing.status !== BudgetStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ sửa được ngân sách ở trạng thái DRAFT (Hiện tại: ${existing.status}).`);
      }

      const data: Prisma.BudgetUpdateInput = {};
      if (req.body?.allocatedAmount !== undefined) {
        const raw = parseStrictDecimal(req.body.allocatedAmount, 2);
        if (!raw || raw.lte(0) || raw.gt(MAX_DECIMAL_12_2)) throw new Error('BAD_INPUT: Hạn mức phải > 0.');
        data.allocatedAmount = roundVndHalfUp(raw);
      }
      if (req.body?.note !== undefined) {
        data.note = req.body.note ? String(req.body.note).trim().slice(0, 500) : null;
      }

      const row = await tx.budget.update({ where: { id }, data });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'BUDGET_UPDATED',
          entityType: 'Budget',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { allocatedAmount: existing.allocatedAmount.toFixed(2) },
          afterData: { allocatedAmount: row.allocatedAmount.toFixed(2) },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Cập nhật ngân sách nháp thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Update Budget Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật ngân sách.' });
  }
});

// POST /api/finance/budgets/:id/submit
router.post('/:id/submit', requirePermissions('budgets.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ngân sách không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.budget.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
      if (existing.status !== BudgetStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ ngân sách DRAFT mới được trình duyệt (Hiện tại: ${existing.status}).`);
      }

      const row = await tx.budget.update({
        where: { id },
        data: { status: BudgetStatus.PENDING_APPROVAL },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'BUDGET_SUBMITTED',
          entityType: 'Budget',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: row.status },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã trình duyệt ngân sách thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Submit Budget Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt ngân sách.' });
  }
});

// POST /api/finance/budgets/:id/approve (Maker-Checker)
router.post('/:id/approve', requirePermissions('budgets.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ngân sách không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.budget.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
      if (existing.status !== BudgetStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ ngân sách PENDING_APPROVAL mới được duyệt (Hiện tại: ${existing.status}).`);
      }

      await assertMakerChecker({
        createdById: existing.createdById,
        approverUser: req.user!,
        entityLabel: `ngân sách #${id}`,
        dbClient: tx,
      });

      const approvedAmount = req.body?.approvedAmount !== undefined && req.body?.approvedAmount !== null && req.body?.approvedAmount !== ''
        ? (() => {
            const parsed = parseStrictDecimal(req.body.approvedAmount, 2);
            if (!parsed || parsed.lte(0) || parsed.gt(MAX_DECIMAL_12_2)) {
              throw new Error('BAD_INPUT: Số tiền phê duyệt ngân sách phải > 0.');
            }
            return roundVndHalfUp(parsed);
          })()
        : existing.allocatedAmount;

      const row = await tx.budget.update({
        where: { id },
        data: {
          status: BudgetStatus.APPROVED,
          approvedAmount,
          approvedById: req.user!.id,
          approvedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'BUDGET_APPROVED',
          entityType: 'Budget',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status, approvedAmount: existing.approvedAmount.toFixed(2) },
          afterData: { status: row.status, approvedAmount: row.approvedAmount.toFixed(2), approvedById: row.approvedById },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Phê duyệt ngân sách thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:')) return res.status(403).json({ success: false, data: null, message: msg.slice(24).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Approve Budget Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt ngân sách.' });
  }
});

// POST /api/finance/budgets/:id/reject
router.post('/:id/reject', requirePermissions('budgets.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã ngân sách không hợp lệ.' });
    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (rejectionReason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Vui lòng nhập lý do từ chối.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${id} FOR UPDATE`;
      }
      const existing = await tx.budget.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
      if (existing.status !== BudgetStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ ngân sách PENDING_APPROVAL mới được từ chối (Hiện tại: ${existing.status}).`);
      }

      const row = await tx.budget.update({
        where: { id },
        data: { status: BudgetStatus.REJECTED, rejectionReason: rejectionReason.slice(0, 500) },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'BUDGET_REJECTED',
          entityType: 'Budget',
          entityId: id,
          severity: AuditSeverity.WARNING,
          reason: rejectionReason,
          beforeData: { status: existing.status },
          afterData: { status: row.status },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã từ chối ngân sách.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    console.error('[Reject Budget Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối ngân sách.' });
  }
});

export default router;
