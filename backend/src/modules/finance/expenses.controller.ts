// =========================================================================
// PHÂN HỆ PHIẾU CHI NỘI BỘ (EXPENSE VOUCHERS)
// Mounted at: /api/finance/expenses
// Lifecycle: DRAFT -> PENDING_APPROVAL -> APPROVED -> PAID (hoặc REJECTED / VOIDED)
// Maker-Checker + kiểm tra ngưỡng BuildingConfig.approvalThresholds + kiểm tra ngân sách APPROVED.
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  AuditSeverity,
  BudgetStatus,
  ContractStatus,
  ExpenseVoucherStatus,
  PaymentMethod,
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
  assertPeriodOpen,
  dateToPeriod,
  isValidPeriod,
  MAX_DECIMAL_12_2,
  parseStrictDecimal,
  roundVndHalfUp,
} from './finance.policy';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

const VALID_STATUSES = new Set<string>(Object.values(ExpenseVoucherStatus));
const VALID_METHODS = new Set<string>(Object.values(PaymentMethod));

function generateVoucherNumber(period: string): string {
  const compact = period.replace('-', '');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `PC-${compact}-${rand}`;
}

// GET /api/finance/expenses
router.get('/', requirePermissions('expenses.view'), async (req: Request, res: Response) => {
  try {
    const where: Prisma.ExpenseVoucherWhereInput = {};
    if (typeof req.query.period === 'string' && isValidPeriod(req.query.period)) {
      where.period = req.query.period.trim();
    }
    if (typeof req.query.status === 'string' && VALID_STATUSES.has(req.query.status)) {
      where.status = req.query.status as ExpenseVoucherStatus;
    }
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      where.category = req.query.category.trim();
    }
    if (req.query.vendorId) {
      const vid = parsePositiveInt(req.query.vendorId);
      if (vid) where.vendorId = vid;
    }
    if (req.query.contractId) {
      const cid = parsePositiveInt(req.query.contractId);
      if (cid) where.contractId = cid;
    }

    const vouchers = await prisma.expenseVoucher.findMany({
      where,
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        approvedBy: { select: { id: true, fullName: true, username: true } },
        paidBy: { select: { id: true, fullName: true, username: true } },
        vendor: { select: { id: true, vendorCode: true, legalName: true, status: true } },
        contract: { select: { id: true, contractNumber: true, name: true, status: true, endDate: true } },
      },
      orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
    });

    return res.json({ success: true, data: vouchers, message: 'Lấy danh sách phiếu chi thành công.' });
  } catch (err: any) {
    console.error('[List Expenses Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải phiếu chi.' });
  }
});

// POST /api/finance/expenses
router.post('/', requirePermissions('expenses.create'), async (req: Request, res: Response) => {
  try {
    const expenseDate = req.body?.expenseDate ? new Date(req.body.expenseDate) : new Date();
    if (Number.isNaN(expenseDate.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày chi (expenseDate) không hợp lệ.' });
    }
    const period = typeof req.body?.period === 'string' && req.body.period.trim()
      ? req.body.period.trim()
      : dateToPeriod(expenseDate);
    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Kỳ kế toán phải theo định dạng YYYY-MM.' });
    }
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const payeeName = typeof req.body?.payeeName === 'string' ? req.body.payeeName.trim().slice(0, 150) : null;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawAmount = parseStrictDecimal(req.body?.amount, 2);
    const paymentMethod = typeof req.body?.paymentMethod === 'string' && VALID_METHODS.has(req.body.paymentMethod)
      ? (req.body.paymentMethod as PaymentMethod)
      : PaymentMethod.BANK_TRANSFER;
    const referenceNumber = typeof req.body?.referenceNumber === 'string' ? req.body.referenceNumber.trim().slice(0, 100) : null;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;
    const allowPostExpiryExpense = req.body?.allowPostExpiryExpense === true;
    const vendorIdInput = req.body?.vendorId ? parsePositiveInt(req.body.vendorId) : null;
    if (req.body?.vendorId && !vendorIdInput) {
      return res.status(400).json({ success: false, data: null, message: 'Mã nhà cung cấp (vendorId) không hợp lệ.' });
    }
    const contractIdInput = req.body?.contractId ? parsePositiveInt(req.body.contractId) : null;
    if (req.body?.contractId && !contractIdInput) {
      return res.status(400).json({ success: false, data: null, message: 'Mã hợp đồng (contractId) không hợp lệ.' });
    }
    const requestedVoucherNumber =
      typeof req.body?.voucherNumber === 'string' && req.body.voucherNumber.trim()
        ? req.body.voucherNumber.trim().slice(0, 40)
        : null;

    if (!category || category.length > 80) {
      return res.status(400).json({ success: false, data: null, message: 'Danh mục chi (category) phải từ 1 đến 80 ký tự.' });
    }
    if (description.length < 3 || description.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Nội dung chi (description) phải từ 3 đến 500 ký tự.' });
    }
    if (!rawAmount || rawAmount.lte(0) || rawAmount.gt(MAX_DECIMAL_12_2)) {
      return res.status(400).json({ success: false, data: null, message: 'Số tiền chi phải > 0 và hợp lệ.' });
    }
    const amount = roundVndHalfUp(rawAmount);

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(period, tx);
      const voucherNumber = requestedVoucherNumber || generateVoucherNumber(period);
      const dup = await tx.expenseVoucher.findUnique({ where: { voucherNumber }, select: { id: true } });
      if (dup) throw new Error(`DUPLICATE: Số phiếu chi ${voucherNumber} đã tồn tại.`);

      let resolvedVendorId: number | null = vendorIdInput;
      let resolvedContractId: number | null = null;
      let resolvedPayeeName: string | null = payeeName;

      if (contractIdInput) {
        const contract = await tx.contract.findUnique({
          where: { id: contractIdInput },
          include: { vendor: { select: { id: true, legalName: true } } },
        });
        if (!contract) throw new Error('NOT_FOUND: Không tìm thấy hợp đồng liên kết.');
        if (contract.status === ContractStatus.DRAFT || contract.status === ContractStatus.PENDING_APPROVAL) {
          throw new Error('INVALID_CONTRACT: Không thể gắn phiếu chi vào hợp đồng chưa được phê duyệt.');
        }
        if (
          (contract.status === ContractStatus.EXPIRED || contract.status === ContractStatus.TERMINATED || expenseDate > contract.endDate) &&
          !(allowPostExpiryExpense && note && note.length >= 3)
        ) {
          throw new Error('CONTRACT_EXPIRED: Hợp đồng đã hết hạn/chấm dứt hoặc ngày chi vượt thời hạn hợp đồng. Cần bật allowPostExpiryExpense và ghi rõ note giải trình.');
        }
        if (vendorIdInput && vendorIdInput !== contract.vendorId) {
          throw new Error('VENDOR_MISMATCH: Nhà cung cấp không khớp với nhà cung cấp trên hợp đồng.');
        }
        resolvedContractId = contract.id;
        resolvedVendorId = contract.vendorId;
        if (!resolvedPayeeName) resolvedPayeeName = contract.vendor.legalName;
      } else if (vendorIdInput) {
        const vendor = await tx.vendor.findUnique({ where: { id: vendorIdInput }, select: { id: true, legalName: true } });
        if (!vendor) throw new Error('NOT_FOUND: Không tìm thấy nhà cung cấp.');
        resolvedVendorId = vendor.id;
        if (!resolvedPayeeName) resolvedPayeeName = vendor.legalName;
      }

      const voucher = await tx.expenseVoucher.create({
        data: {
          voucherNumber,
          expenseDate,
          period,
          category,
          payeeName: resolvedPayeeName,
          vendorId: resolvedVendorId,
          contractId: resolvedContractId,
          description,
          amount,
          paymentMethod,
          referenceNumber,
          note,
          status: ExpenseVoucherStatus.DRAFT,
          createdById: req.user!.id,
        },
        include: {
          vendor: { select: { id: true, vendorCode: true, legalName: true } },
          contract: { select: { id: true, contractNumber: true, name: true, status: true } },
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_CREATED',
          entityType: 'ExpenseVoucher',
          entityId: voucher.id,
          severity: AuditSeverity.INFO,
          afterData: {
            id: voucher.id,
            voucherNumber,
            period,
            category,
            amount: amount.toFixed(2),
            status: voucher.status,
            vendorId: resolvedVendorId,
            contractId: resolvedContractId,
          },
        },
        tx
      );
      return voucher;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo bản nháp phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('VENDOR_MISMATCH:')) return res.status(400).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    if (msg.startsWith('DUPLICATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('INVALID_CONTRACT:') || msg.startsWith('CONTRACT_EXPIRED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Create Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo phiếu chi.' });
  }
});

// PUT /api/finance/expenses/:id (chỉ DRAFT)
router.put('/:id', requirePermissions('expenses.create'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status !== ExpenseVoucherStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ được sửa phiếu chi ở trạng thái DRAFT (Hiện tại: ${existing.status}).`);
      }

      const data: Prisma.ExpenseVoucherUpdateInput = {};
      if (req.body?.category !== undefined) {
        const cat = String(req.body.category).trim();
        if (!cat || cat.length > 80) throw new Error('BAD_INPUT: Danh mục chi không hợp lệ.');
        data.category = cat;
      }
      if (req.body?.payeeName !== undefined) {
        data.payeeName = req.body.payeeName ? String(req.body.payeeName).trim().slice(0, 150) : null;
      }
      if (req.body?.description !== undefined) {
        const desc = String(req.body.description).trim();
        if (desc.length < 3 || desc.length > 500) throw new Error('BAD_INPUT: Nội dung chi không hợp lệ.');
        data.description = desc;
      }
      if (req.body?.amount !== undefined) {
        const rawAmount = parseStrictDecimal(req.body.amount, 2);
        if (!rawAmount || rawAmount.lte(0) || rawAmount.gt(MAX_DECIMAL_12_2)) {
          throw new Error('BAD_INPUT: Số tiền chi phải > 0.');
        }
        data.amount = roundVndHalfUp(rawAmount);
      }
      if (req.body?.paymentMethod !== undefined && VALID_METHODS.has(req.body.paymentMethod)) {
        data.paymentMethod = req.body.paymentMethod as PaymentMethod;
      }
      if (req.body?.note !== undefined) {
        data.note = req.body.note ? String(req.body.note).trim().slice(0, 500) : null;
      }

      const row = await tx.expenseVoucher.update({ where: { id }, data });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_UPDATED',
          entityType: 'ExpenseVoucher',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { amount: existing.amount.toFixed(2), category: existing.category },
          afterData: { amount: row.amount.toFixed(2), category: row.category },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Cập nhật phiếu chi nháp thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Update Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật phiếu chi.' });
  }
});

// POST /api/finance/expenses/:id/submit
router.post('/:id/submit', requirePermissions('expenses.create'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status !== ExpenseVoucherStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ phiếu chi DRAFT mới được trình duyệt (Hiện tại: ${existing.status}).`);
      }

      const row = await tx.expenseVoucher.update({
        where: { id },
        data: { status: ExpenseVoucherStatus.PENDING_APPROVAL },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_SUBMITTED',
          entityType: 'ExpenseVoucher',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: row.status },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã trình duyệt phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Submit Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt phiếu chi.' });
  }
});

// POST /api/finance/expenses/:id/approve (Maker-Checker + threshold + budget remaining check)
router.post('/:id/approve', requirePermissions('expenses.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
    const allowOverBudget = req.body?.allowOverBudget === true;

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ phiếu chi PENDING_APPROVAL mới được duyệt (Hiện tại: ${existing.status}).`);
      }

      await assertMakerChecker({
        createdById: existing.createdById,
        approverUser: req.user!,
        amount: new Prisma.Decimal(existing.amount),
        thresholdKey: 'expenseAdminMax',
        entityLabel: `phiếu chi ${existing.voucherNumber}`,
        dbClient: tx,
      });

      // Kiểm tra ngân sách đã duyệt nếu có cấu hình cho period + category (hoặc ANNUAL)
      const fiscalYear = Number(existing.period.slice(0, 4));
      const budget =
        (await tx.budget.findFirst({
          where: {
            fiscalYear,
            period: existing.period,
            category: existing.category,
            status: BudgetStatus.APPROVED,
          },
        })) ||
        (await tx.budget.findFirst({
          where: {
            fiscalYear,
            period: 'ANNUAL',
            category: existing.category,
            status: BudgetStatus.APPROVED,
          },
        }));

      let budgetWarning: string | null = null;
      if (budget) {
        const committedAgg = await tx.expenseVoucher.aggregate({
          where: {
            id: { not: id },
            category: existing.category,
            status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
            period: budget.period === 'ANNUAL' ? { startsWith: `${fiscalYear}-` } : existing.period,
          },
          _sum: { amount: true },
        });
        const used = new Prisma.Decimal(committedAgg._sum.amount || 0);
        const projected = used.plus(new Prisma.Decimal(existing.amount));
        const limit = new Prisma.Decimal(budget.approvedAmount);
        if (projected.gt(limit)) {
          budgetWarning = `Vượt ngân sách hạng mục [${existing.category}] kỳ ${budget.period}: dự chi ${projected.toFixed(0)} / hạn mức ${limit.toFixed(0)} VND.`;
          if (!allowOverBudget) {
            throw new Error(`BUDGET_EXCEEDED: ${budgetWarning}`);
          }
        }
      }

      const row = await tx.expenseVoucher.update({
        where: { id },
        data: {
          status: ExpenseVoucherStatus.APPROVED,
          approvedById: req.user!.id,
          approvedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_APPROVED',
          entityType: 'ExpenseVoucher',
          entityId: id,
          severity: budgetWarning ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
          reason: budgetWarning || null,
          beforeData: { status: existing.status },
          afterData: { status: row.status, amount: row.amount.toFixed(2), approvedById: row.approvedById },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Phê duyệt phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:') || msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:')) {
      return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('BUDGET_EXCEEDED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Approve Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt phiếu chi.' });
  }
});

// POST /api/finance/expenses/:id/reject
router.post('/:id/reject', requirePermissions('expenses.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (rejectionReason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Vui lòng nhập lý do từ chối.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ phiếu chi PENDING_APPROVAL mới được từ chối (Hiện tại: ${existing.status}).`);
      }

      const row = await tx.expenseVoucher.update({
        where: { id },
        data: { status: ExpenseVoucherStatus.REJECTED, rejectionReason: rejectionReason.slice(0, 500) },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_REJECTED',
          entityType: 'ExpenseVoucher',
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

    return res.json({ success: true, data: updated, message: 'Đã từ chối phiếu chi.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Reject Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối phiếu chi.' });
  }
});

// POST /api/finance/expenses/:id/pay
router.post('/:id/pay', requirePermissions('expenses.pay'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
    const referenceNumber = typeof req.body?.referenceNumber === 'string' ? req.body.referenceNumber.trim().slice(0, 100) : null;

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status !== ExpenseVoucherStatus.APPROVED) {
        throw new Error(`INVALID_STATE: Chỉ phiếu chi đã APPROVED mới được xác nhận chi tiền (Hiện tại: ${existing.status}).`);
      }

      const row = await tx.expenseVoucher.update({
        where: { id },
        data: {
          status: ExpenseVoucherStatus.PAID,
          paidById: req.user!.id,
          paidAt: new Date(),
          referenceNumber: referenceNumber ?? existing.referenceNumber,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_PAID',
          entityType: 'ExpenseVoucher',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: row.status, paidById: row.paidById, referenceNumber: row.referenceNumber },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã ghi nhận chi tiền thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Pay Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi ghi nhận chi tiền.' });
  }
});

// POST /api/finance/expenses/:id/void
router.post('/:id/void', requirePermissions('expenses.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Vui lòng nhập lý do hủy phiếu chi.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      await assertPeriodOpen(existing.period, tx);
      if (existing.status === ExpenseVoucherStatus.PAID || existing.status === ExpenseVoucherStatus.VOIDED) {
        throw new Error(`INVALID_STATE: Không thể hủy phiếu chi ở trạng thái ${existing.status}.`);
      }

      const row = await tx.expenseVoucher.update({
        where: { id },
        data: { status: ExpenseVoucherStatus.VOIDED, rejectionReason: reason.slice(0, 500) },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EXPENSE_VOUCHER_VOIDED',
          entityType: 'ExpenseVoucher',
          entityId: id,
          severity: AuditSeverity.CRITICAL,
          reason,
          beforeData: { status: existing.status },
          afterData: { status: row.status },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã hủy (VOID) phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Void Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi hủy phiếu chi.' });
  }
});

export default router;
