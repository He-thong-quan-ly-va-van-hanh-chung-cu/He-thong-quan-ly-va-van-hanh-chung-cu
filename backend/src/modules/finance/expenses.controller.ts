// =========================================================================
// PHÂN HỆ PHIẾU CHI NỘI BỘ (EXPENSE VOUCHERS)
// Mounted at: /api/finance/expenses
// Lifecycle: DRAFT -> PENDING_APPROVAL -> APPROVED -> PAID (hoặc REJECTED / VOIDED)
// Maker-Checker + kiểm tra ngưỡng BuildingConfig.approvalThresholds + kiểm tra ngân sách APPROVED.
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  AuditSeverity,
  ContractStatus,
  ExpenseVoucherStatus,
  PaymentMethod,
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
import {
  assertPeriodsOpen,
  dateToPeriod,
  defaultDateForPeriod,
  isValidPeriod,
  MAX_DECIMAL_12_2,
  parseStrictDecimal,
  resolveBuildingTimezone,
  roundVndHalfUp,
} from './finance.policy';
import { normalizeBudgetCategory, validateFinanceCategory } from './budget-scope.util';
import {
  approveExpenseVoucher,
  lockExpenseRow,
  payExpenseVoucher,
  rejectExpenseVoucher,
  submitExpenseVoucher,
  voidExpenseVoucher,
} from './expense-approval.service';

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
    let categoryFilter: string | null = null;
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      categoryFilter = normalizeBudgetCategory(req.query.category);
    }
    if (req.query.vendorId) {
      const vid = parsePositiveInt(req.query.vendorId);
      if (vid) where.vendorId = vid;
    }
    if (req.query.contractId) {
      const cid = parsePositiveInt(req.query.contractId);
      if (cid) where.contractId = cid;
    }

    const rawVouchers = await prisma.expenseVoucher.findMany({
      where,
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        submittedBy: { select: { id: true, fullName: true, username: true } },
        approvedBy: { select: { id: true, fullName: true, username: true } },
        paidBy: { select: { id: true, fullName: true, username: true } },
        vendor: { select: { id: true, vendorCode: true, legalName: true, status: true } },
        contract: { select: { id: true, contractNumber: true, name: true, status: true, endDate: true } },
      },
      orderBy: [{ expenseDate: 'desc' }, { id: 'desc' }],
    });
    const vouchers = categoryFilter
      ? rawVouchers.filter((v) => normalizeBudgetCategory(v.category) === categoryFilter)
      : rawVouchers;

    return res.json({ success: true, data: vouchers, message: 'Lấy danh sách phiếu chi thành công.' });
  } catch (err: any) {
    console.error('[List Expenses Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải phiếu chi.' });
  }
});

// POST /api/finance/expenses
router.post('/', requirePermissions('expenses.create'), async (req: Request, res: Response) => {
  try {
    const buildingTz = await resolveBuildingTimezone(prisma);
    const hasExpenseDateInput = req.body?.expenseDate !== undefined && req.body?.expenseDate !== null && req.body?.expenseDate !== '';
    const hasPeriodInput = typeof req.body?.period === 'string' && req.body.period.trim() !== '';

    let expenseDate: Date;
    let period: string;
    if (hasExpenseDateInput) {
      expenseDate = new Date(req.body.expenseDate);
      if (Number.isNaN(expenseDate.getTime())) {
        return res.status(400).json({ success: false, data: null, message: 'Ngày chi (expenseDate) không hợp lệ.' });
      }
      const derivedYear = Number(dateToPeriod(expenseDate, buildingTz).slice(0, 4));
      if (derivedYear < 2000 || derivedYear > 2100) {
        return res.status(400).json({ success: false, data: null, message: 'Năm phát sinh chi phí phải nằm trong khoảng 2000–2100.' });
      }
      period = hasPeriodInput ? req.body.period.trim() : dateToPeriod(expenseDate, buildingTz);
    } else if (hasPeriodInput) {
      period = req.body.period.trim();
      if (!isValidPeriod(period)) {
        return res.status(400).json({ success: false, data: null, message: 'Kỳ kế toán phải theo định dạng YYYY-MM.' });
      }
      const pYear = Number(period.slice(0, 4));
      if (pYear < 2000 || pYear > 2100) {
        return res.status(400).json({ success: false, data: null, message: 'Năm của kỳ kế toán phải nằm trong khoảng 2000–2100.' });
      }
      expenseDate = defaultDateForPeriod(period, buildingTz);
    } else {
      expenseDate = new Date();
      period = dateToPeriod(expenseDate, buildingTz);
    }

    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Kỳ kế toán phải theo định dạng YYYY-MM.' });
    }
    const targetPeriodYear = Number(period.slice(0, 4));
    if (targetPeriodYear < 2000 || targetPeriodYear > 2100) {
      return res.status(400).json({ success: false, data: null, message: 'Năm của kỳ kế toán phải nằm trong khoảng 2000–2100.' });
    }

    const derivedExpensePeriod = dateToPeriod(expenseDate, buildingTz);
    const isCrossPeriod = period !== derivedExpensePeriod;
    const allowCrossPeriodPosting = req.body?.allowCrossPeriodPosting === true;
    const crossPeriodReason = typeof req.body?.crossPeriodReason === 'string' ? req.body.crossPeriodReason.trim() : '';

    if (isCrossPeriod) {
      if (!allowCrossPeriodPosting) {
        return res.status(400).json({
          success: false,
          data: null,
          message: `Kỳ hạch toán (${period}) không khớp kỳ phát sinh theo ngày chi (${derivedExpensePeriod}, múi giờ ${buildingTz}). Cần bật allowCrossPeriodPosting=true kèm quyền và lý do giải trình.`,
        });
      }
      if (
        !hasRequestPermission(req.user, 'finance.approve') &&
        !hasRequestPermission(req.user, 'accounting_periods.reopen')
      ) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền hạch toán phiếu chi khác kỳ phát sinh (yêu cầu quyền finance.approve hoặc accounting_periods.reopen).',
        });
      }
      if (crossPeriodReason.length < 5 || crossPeriodReason.length > 500) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Hạch toán phiếu chi khác kỳ phát sinh bắt buộc nhập lý do giải trình (crossPeriodReason từ 5 đến 500 ký tự).',
        });
      }
    }

    const catCheck = validateFinanceCategory(req.body?.category);
    const category = catCheck.normalized;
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

    if (!catCheck.isValid) {
      return res.status(400).json({ success: false, data: null, message: catCheck.error || 'Danh mục chi (category) phải từ 1 đến 80 ký tự.' });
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
      // Luôn khóa và kiểm tra cả kỳ phát sinh (expenseDate) lẫn kỳ hạch toán (period) theo thứ tự tăng dần để chống deadlock
      await assertPeriodsOpen([derivedExpensePeriod, period], tx);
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
          severity: isCrossPeriod ? AuditSeverity.WARNING : AuditSeverity.INFO,
          reason: isCrossPeriod ? crossPeriodReason : null,
          afterData: {
            id: voucher.id,
            voucherNumber,
            expenseDate: expenseDate.toISOString(),
            derivedExpensePeriod,
            period,
            buildingTimezone: buildingTz,
            category,
            amount: amount.toFixed(2),
            status: voucher.status,
            vendorId: resolvedVendorId,
            contractId: resolvedContractId,
            ...(isCrossPeriod
              ? {
                  crossPeriodPosting: true,
                  crossPeriodReason,
                  accountingPeriod: period,
                }
              : {}),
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
      const initial = await tx.expenseVoucher.findUnique({
        where: { id },
        select: { id: true, period: true, expenseDate: true, status: true },
      });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

      const buildingTz = await resolveBuildingTimezone(tx);
      const data: Prisma.ExpenseVoucherUpdateInput = {};
      let nextExpenseDate = initial.expenseDate;
      let nextPeriod = initial.period;
      let isCrossPeriodUpdate = false;
      let crossPeriodReason = '';
      let derivedNextPeriod = dateToPeriod(initial.expenseDate, buildingTz);
      const hasDateOrPeriodChange = req.body?.expenseDate !== undefined || req.body?.period !== undefined;
      const periodsToLock: string[] = [initial.period];

      if (hasDateOrPeriodChange) {
        const hasNewDate = req.body?.expenseDate !== undefined && req.body?.expenseDate !== null && req.body?.expenseDate !== '';
        const hasNewPeriod = typeof req.body?.period === 'string' && req.body.period.trim() !== '';

        if (hasNewDate) {
          const d = new Date(req.body.expenseDate);
          if (Number.isNaN(d.getTime())) throw new Error('BAD_INPUT: Ngày chi (expenseDate) không hợp lệ.');
          nextExpenseDate = d;
        }
        derivedNextPeriod = dateToPeriod(nextExpenseDate, buildingTz);
        const derivedYear = Number(derivedNextPeriod.slice(0, 4));
        if (derivedYear < 2000 || derivedYear > 2100) {
          throw new Error('BAD_INPUT: Năm phát sinh chi phí phải nằm trong khoảng 2000–2100.');
        }

        if (hasNewPeriod) {
          nextPeriod = req.body.period.trim();
        } else if (hasNewDate) {
          nextPeriod = derivedNextPeriod;
        }
        if (!isValidPeriod(nextPeriod)) throw new Error('BAD_INPUT: Kỳ kế toán phải theo định dạng YYYY-MM.');
        const pYear = Number(nextPeriod.slice(0, 4));
        if (pYear < 2000 || pYear > 2100) {
          throw new Error('BAD_INPUT: Năm của kỳ kế toán phải nằm trong khoảng 2000–2100.');
        }

        periodsToLock.push(derivedNextPeriod, nextPeriod);
      }

      // Level 1: AccountingPeriod advisory lock(s) sorted ascending
      await assertPeriodsOpen(periodsToLock, tx);
      // Level 3: ExpenseVoucher row lock
      await lockExpenseRow(tx, id);

      const existing = await tx.expenseVoucher.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
      if (
        existing.period !== initial.period ||
        existing.expenseDate.getTime() !== initial.expenseDate.getTime()
      ) {
        throw new Error('SCOPE_CHANGED: Thông tin kỳ hoặc ngày chi của phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.');
      }
      if (existing.status !== ExpenseVoucherStatus.DRAFT) {
        throw new Error(`INVALID_STATE: Chỉ được sửa phiếu chi ở trạng thái DRAFT (Hiện tại: ${existing.status}).`);
      }

      if (hasDateOrPeriodChange) {
        const hasNewDate = req.body?.expenseDate !== undefined && req.body?.expenseDate !== null && req.body?.expenseDate !== '';
        if (nextPeriod !== derivedNextPeriod) {
          if (req.body?.allowCrossPeriodPosting !== true) {
            throw new Error(
              `BAD_INPUT: Kỳ hạch toán (${nextPeriod}) không khớp kỳ phát sinh theo ngày chi (${derivedNextPeriod}, múi giờ ${buildingTz}). Cần bật allowCrossPeriodPosting=true kèm quyền và lý do.`
            );
          }
          if (
            !hasRequestPermission(req.user, 'finance.approve') &&
            !hasRequestPermission(req.user, 'accounting_periods.reopen')
          ) {
            throw new Error(
              'CROSS_PERIOD_FORBIDDEN: Bạn không có quyền hạch toán phiếu chi khác kỳ phát sinh (yêu cầu quyền finance.approve hoặc accounting_periods.reopen).'
            );
          }
          crossPeriodReason = typeof req.body?.crossPeriodReason === 'string' ? req.body.crossPeriodReason.trim() : '';
          if (crossPeriodReason.length < 5 || crossPeriodReason.length > 500) {
            throw new Error('BAD_INPUT: Hạch toán khác kỳ phát sinh bắt buộc nhập crossPeriodReason (5 đến 500 ký tự).');
          }
          isCrossPeriodUpdate = true;
        }

        if (hasNewDate) data.expenseDate = nextExpenseDate;
        data.period = nextPeriod;
      }

      if (req.body?.category !== undefined) {
        const catCheck = validateFinanceCategory(req.body.category);
        if (!catCheck.isValid) throw new Error(`BAD_INPUT: ${catCheck.error || 'Danh mục chi không hợp lệ.'}`);
        data.category = catCheck.normalized;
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
          severity: isCrossPeriodUpdate ? AuditSeverity.WARNING : AuditSeverity.INFO,
          reason: isCrossPeriodUpdate ? crossPeriodReason : null,
          beforeData: { amount: existing.amount.toFixed(2), category: existing.category, period: existing.period, expenseDate: existing.expenseDate.toISOString() },
          afterData: {
            amount: row.amount.toFixed(2),
            category: row.category,
            period: row.period,
            expenseDate: row.expenseDate.toISOString(),
            ...(isCrossPeriodUpdate
              ? {
                  crossPeriodPosting: true,
                  derivedExpensePeriod: derivedNextPeriod,
                  accountingPeriod: nextPeriod,
                  crossPeriodReason,
                }
              : {}),
          },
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
    if (msg.startsWith('CROSS_PERIOD_FORBIDDEN:')) return res.status(403).json({ success: false, data: null, message: msg.slice(23).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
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
    const { row, requiresAdminApproval } = await submitExpenseVoucher(id, req.user!, auditCtx, prisma);

    return res.json({
      success: true,
      data: row,
      message: requiresAdminApproval
        ? 'Phiếu chi vượt ngưỡng, đã chuyển sang trạng thái chờ ADMIN độc lập phê duyệt.'
        : 'Đã trình duyệt phiếu chi thành công.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Submit Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt phiếu chi.' });
  }
});

// POST /api/finance/expenses/:id/approve (Maker-Checker + threshold + budget remaining check + row lock)
router.post('/:id/approve', requirePermissions('expenses.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
    const allowOverBudget = req.body?.allowOverBudget === true;
    const allowUnbudgeted = req.body?.allowUnbudgeted === true;
    const overBudgetReason =
      typeof req.body?.overBudgetReason === 'string'
        ? req.body.overBudgetReason
        : typeof req.body?.reason === 'string'
          ? req.body.reason
          : null;
    const unbudgetedReason =
      typeof req.body?.unbudgetedReason === 'string'
        ? req.body.unbudgetedReason
        : typeof req.body?.reason === 'string'
          ? req.body.reason
          : null;

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await approveExpenseVoucher(
      id,
      req.user!,
      allowOverBudget,
      auditCtx,
      prisma,
      overBudgetReason,
      allowUnbudgeted,
      unbudgetedReason
    );

    return res.json({ success: true, data: updated, message: 'Phê duyệt phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (
      msg.startsWith('MAKER_CHECKER_VIOLATION:') ||
      msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:') ||
      msg.startsWith('BUDGET_OVERRIDE_FORBIDDEN:')
    ) {
      return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    if (
      msg.startsWith('INVALID_STATE:') ||
      msg.startsWith('PERIOD_LOCKED:') ||
      msg.startsWith('SCOPE_CHANGED:') ||
      msg.startsWith('BUDGET_EXCEEDED:') ||
      msg.startsWith('BUDGET_REQUIRED:')
    ) {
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

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await rejectExpenseVoucher(id, req.user!, rejectionReason, auditCtx, prisma);

    return res.json({ success: true, data: updated, message: 'Đã từ chối phiếu chi.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:') || msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:')) {
      return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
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
    const updated = await payExpenseVoucher(id, req.user!, referenceNumber, auditCtx, prisma);

    return res.json({ success: true, data: updated, message: 'Đã ghi nhận chi tiền thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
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
    const updated = await voidExpenseVoucher(id, req.user!, reason, auditCtx, prisma);

    return res.json({ success: true, data: updated, message: 'Đã hủy (VOID) phiếu chi thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:') || msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:')) {
      return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Void Expense Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi hủy phiếu chi.' });
  }
});

export default router;
