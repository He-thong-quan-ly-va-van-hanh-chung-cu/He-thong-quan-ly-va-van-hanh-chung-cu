// =========================================================================
// DỊCH VỤ PHÊ DUYỆT NGÂN SÁCH (COMMITTED EXPENSE CHECK + SHARED SCOPE LOCK)
// THỨ TỰ KHÓA TOÀN CỤC (GLOBAL LOCK ORDERING — CHỐNG DEADLOCK):
//   Level 1: AccountingPeriod advisory lock (namespace 20260402, nếu thao tác gắn kỳ cụ thể)
//   Level 2: BudgetScope advisory lock (namespace 20260401, fiscalYear + normalized category)
//   Level 3: Row locks (Budget FOR UPDATE; luồng này không khóa dòng ExpenseVoucher)
//
// Final Finance Consistency Fix:
//   - Tái sử dụng lockBudgetScopeTx() từ expense-approval.service.ts (namespace 20260401)
//   - Thứ tự khóa bắt buộc: initial read -> advisory lock (fiscalYear + category)
//     -> SELECT Budget FOR UPDATE -> re-read & verify scope -> aggregate ExpenseVoucher
//     -> check committedAmount vs approvedAmount -> update & AuditLog trong cùng transaction
//   - Không dùng số liệu committedAmount / overBudgetAmount từ client
// =========================================================================

import {
  AuditSeverity,
  BudgetStatus,
  ExpenseVoucherStatus,
  Prisma,
} from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { writeAuditLog } from '../audit/audit.service';
import { lockBudgetScopeTx } from './expense-approval.service';
import {
  getApprovedMonthlyPeriodsForAnnualScope,
  normalizeBudgetCategory,
  sumExpensesByCanonicalCategoryTx,
} from './budget-scope.util';
import {
  assertMakerChecker,
  MAX_DECIMAL_12_2,
  parseStrictDecimal,
  roundVndHalfUp,
} from './finance.policy';

export interface ApproveBudgetInput {
  id: number;
  user: NonNullable<Express.Request['user']>;
  approvedAmountRaw?: unknown;
  allowOverBudget?: boolean;
  overBudgetReason?: unknown;
  auditCtx: Record<string, any>;
  prisma?: any;
  /** Internal hook for deterministic concurrency tests (invoked while holding budget scope lock). */
  onBudgetScopeLocked?: (tx: any) => Promise<void>;
}

export async function approveBudget(input: ApproveBudgetInput) {
  const {
    id,
    user,
    approvedAmountRaw,
    allowOverBudget = false,
    overBudgetReason = null,
    auditCtx,
    prisma = defaultPrisma,
    onBudgetScopeLocked,
  } = input;

  return prisma.$transaction(async (tx: any) => {
    if (!hasRequestPermission(user, 'budgets.approve')) {
      throw new Error(
        'BUDGET_OVERRIDE_FORBIDDEN: Bạn không có quyền phê duyệt ngân sách (yêu cầu quyền budgets.approve).'
      );
    }

    // 1. Đọc thông tin kỳ và danh mục ban đầu trước khi lấy khóa phạm vi
    const initial = await tx.budget.findUnique({
      where: { id },
      select: { id: true, fiscalYear: true, period: true, category: true },
    });
    if (!initial) {
      throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
    }

    // 2. Lấy advisory transaction lock dùng chung theo (fiscalYear + normalized category)
    const initialCategoryKey = normalizeBudgetCategory(initial.category);
    await lockBudgetScopeTx(tx, initial.fiscalYear, initialCategoryKey);
    if (onBudgetScopeLocked) {
      await onBudgetScopeLocked(tx);
    }

    // 3. Khóa dòng Budget bằng SELECT ... FOR UPDATE (sau advisory lock, đúng thứ tự với approveExpenseVoucher)
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${id} FOR UPDATE`;
    }

    // 4. Đọc lại đầy đủ Budget sau khi đã giữ khóa và kiểm tra chống lệch scope
    const existing = await tx.budget.findUnique({ where: { id } });
    if (!existing) {
      throw new Error('NOT_FOUND: Không tìm thấy ngân sách.');
    }

    const currentCategoryKey = normalizeBudgetCategory(existing.category);
    if (
      existing.fiscalYear !== initial.fiscalYear ||
      existing.period !== initial.period ||
      currentCategoryKey !== initialCategoryKey
    ) {
      throw new Error(
        'SCOPE_CHANGED: Thông tin kỳ hoặc danh mục ngân sách vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.'
      );
    }

    if (existing.status !== BudgetStatus.PENDING_APPROVAL) {
      throw new Error(
        `INVALID_STATE: Chỉ ngân sách PENDING_APPROVAL mới được duyệt (Hiện tại: ${existing.status}).`
      );
    }

    await assertMakerChecker({
      createdById: existing.createdById,
      submittedById: existing.submittedById ?? null,
      approverUser: user,
      entityLabel: `ngân sách #${id}`,
      dbClient: tx,
    });

    const approvedAmount =
      approvedAmountRaw !== undefined && approvedAmountRaw !== null && approvedAmountRaw !== ''
        ? (() => {
            const parsed = parseStrictDecimal(approvedAmountRaw, 2);
            if (!parsed || parsed.lte(0) || parsed.gt(MAX_DECIMAL_12_2)) {
              throw new Error('BAD_INPUT: Số tiền phê duyệt ngân sách phải > 0.');
            }
            return roundVndHalfUp(parsed);
          })()
        : new Prisma.Decimal(existing.allocatedAmount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    // 5. Tính tổng chi phí đã cam kết (APPROVED + PAID) bằng PostgreSQL Decimal aggregate sau khi giữ khóa
    // Nếu là ANNUAL, loại trừ các tháng đã có ngân sách tháng APPROVED (không loại DRAFT/PENDING/REJECTED).
    let excludedMonthlyPeriods: string[] = [];
    if (existing.period === 'ANNUAL') {
      excludedMonthlyPeriods = await getApprovedMonthlyPeriodsForAnnualScope(
        tx,
        existing.fiscalYear,
        currentCategoryKey
      );
    }

    const committedAmount = await sumExpensesByCanonicalCategoryTx(tx, {
      category: currentCategoryKey,
      statuses: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID],
      ...(existing.period === 'ANNUAL'
        ? { fiscalYear: existing.fiscalYear, excludedMonthlyPeriods }
        : { period: existing.period }),
    });

    // 6. Kiểm tra hạn mức & quyền override khi chi phí đã cam kết vượt hạn mức phê duyệt
    let overBudgetAudit: Record<string, unknown> | null = null;
    if (committedAmount.gt(approvedAmount)) {
      const overBudgetAmount = committedAmount
        .minus(approvedAmount)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      if (allowOverBudget !== true) {
        throw new Error(
          `BUDGET_EXCEEDED: Không thể phê duyệt ngân sách [${existing.category}] kỳ ${existing.period}: tổng chi phí đã cam kết (${committedAmount.toFixed(0)} VND) vượt hạn mức phê duyệt (${approvedAmount.toFixed(0)} VND) là ${overBudgetAmount.toFixed(0)} VND. Cần truyền allowOverBudget=true cùng lý do giải trình.`
        );
      }

      if (!hasRequestPermission(user, 'budgets.approve')) {
        throw new Error(
          'BUDGET_OVERRIDE_FORBIDDEN: Bạn không có quyền phê duyệt vượt ngân sách (yêu cầu quyền budgets.approve).'
        );
      }

      const cleanOverBudgetReason = typeof overBudgetReason === 'string' ? overBudgetReason.trim() : '';
      if (cleanOverBudgetReason.length < 5 || cleanOverBudgetReason.length > 500) {
        throw new Error(
          'BAD_INPUT: Phê duyệt ngân sách thấp hơn chi phí đã cam kết bắt buộc nhập lý do giải trình (5 đến 500 ký tự).'
        );
      }

      overBudgetAudit = {
        overBudgetOverride: true,
        overBudgetApprovedById: user.id,
        overBudgetReason: cleanOverBudgetReason,
        overBudgetAmount: overBudgetAmount.toFixed(2),
      };
    }

    // 7. Cập nhật trạng thái và ghi AuditLog trong cùng transaction
    const row = await tx.budget.update({
      where: { id },
      data: {
        status: BudgetStatus.APPROVED,
        approvedAmount,
        approvedById: user.id,
        approvedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'BUDGET_APPROVED',
        entityType: 'Budget',
        entityId: id,
        severity: overBudgetAudit ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
        reason: overBudgetAudit ? String(overBudgetAudit.overBudgetReason) : null,
        beforeData: {
          status: existing.status,
          approvedAmount: new Prisma.Decimal(existing.approvedAmount).toFixed(2),
        },
        afterData: {
          budgetId: row.id,
          fiscalYear: row.fiscalYear,
          period: row.period,
          category: row.category,
          normalizedCategory: currentCategoryKey,
          status: row.status,
          approvedAmount: new Prisma.Decimal(row.approvedAmount).toFixed(2),
          committedAmount: committedAmount.toFixed(2),
          approvedById: row.approvedById,
          ...(existing.period === 'ANNUAL' ? { excludedMonthlyPeriods } : {}),
          ...(overBudgetAudit ? overBudgetAudit : {}),
        },
      },
      tx
    );

    return row;
  });
}
