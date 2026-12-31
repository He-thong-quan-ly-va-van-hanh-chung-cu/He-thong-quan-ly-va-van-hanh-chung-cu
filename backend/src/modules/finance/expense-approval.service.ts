// =========================================================================
// DỊCH VỤ PHÊ DUYỆT PHIẾU CHI DÙNG CHUNG (MAKER-CHECKER + ADMIN THRESHOLD)
// THỨ TỰ KHÓA TOÀN CỤC (GLOBAL LOCK ORDERING — CHỐNG DEADLOCK):
//   Level 1: AccountingPeriod advisory lock (namespace 20260402, sorted asc)
//   Level 2: BudgetScope advisory lock (namespace 20260401, fiscalYear + normalized category)
//   Level 3: Row locks (Budget FOR UPDATE / ExpenseVoucher FOR UPDATE)
//
//   - Nguồn xử lý duy nhất cho /api/finance/expenses/:id/* (ACTOR-3ACTOR-01)
//   - Sau khi lấy đủ khóa, bắt buộc đọc lại bản ghi và xác minh scope không đổi
//   - Ngưỡng lấy hoàn toàn từ BuildingConfig.approvalThresholds phía server (bỏ qua input client)
//   - Phát thông báo realtime tới ROLE:ADMIN sau khi commit
// =========================================================================

import {
  AuditSeverity,
  BudgetStatus,
  ExpenseVoucherStatus,
  NotificationPriority,
  NotificationTargetScope,
  Prisma,
  Role,
} from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { writeAuditLog } from '../audit/audit.service';
import { getOrCreateBuildingConfig } from '../settings/settings.service';
import { NotificationService } from '../notifications/notifications.service';
import { assertMakerChecker, assertPeriodOpen, resolveApprovalThreshold } from './finance.policy';
import {
  evaluateUnbudgetedExpensePolicy,
  findBudgetByCanonicalScopeTx,
  getApprovedMonthlyPeriodsForAnnualScope,
  normalizeBudgetCategory,
  sumExpensesByCanonicalCategoryTx,
} from './budget-scope.util';

export async function resolveServerExpenseApprovalThreshold(tx: any): Promise<Prisma.Decimal | null> {
  const cfg = await getOrCreateBuildingConfig(tx);
  const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
  return resolveApprovalThreshold(thresholds, 'expenseAdminMax');
}

export const resolveServerExpenseBqtThreshold = resolveServerExpenseApprovalThreshold;

export async function lockExpenseRow(tx: any, id: number): Promise<void> {
  if (typeof tx.$queryRaw === 'function') {
    await tx.$queryRaw`SELECT id FROM "ExpenseVoucher" WHERE id = ${id} FOR UPDATE`;
  }
}

export const BUDGET_SCOPE_LOCK_NAMESPACE = 20260401;

// Deterministic advisory transaction lock keyed by (fiscalYear, category).
// Using namespace 20260401 avoids colliding with AccountingPeriod (20260402) or Ticket/Invoice advisory locks.
// Ensures concurrent approvals/voids under the same ANNUAL budget across different months
// AND monthly budgets in the same category/year serialize cleanly without deadlock.
export async function lockBudgetScopeTx(tx: any, fiscalYear: number, category: string): Promise<void> {
  if (typeof tx?.$transaction === 'function') {
    throw new Error(
      `BUDGET_LOCK_REQUIRED: Phải khóa phạm vi ngân sách ${fiscalYear}:${normalizeBudgetCategory(category)} bên trong PostgreSQL transaction.`
    );
  }
  if (typeof tx.$queryRaw === 'function') {
    const scopeKey = `${fiscalYear}:${normalizeBudgetCategory(category).toLowerCase()}`;
    await tx.$queryRaw<Array<{ locked: number }>>`
      SELECT 1 AS locked
      FROM (
        SELECT pg_advisory_xact_lock(${BUDGET_SCOPE_LOCK_NAMESPACE}::int, hashtext(${scopeKey}))
      ) AS advisory_lock
    `;
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `BUDGET_LOCK_REQUIRED: Không thể thiết lập transaction lock cho phạm vi ngân sách ${fiscalYear}:${normalizeBudgetCategory(category)} trong môi trường production.`
    );
  }
}

async function notifySafe(params: Parameters<typeof NotificationService.createNotification>[0], prisma: any) {
  try {
    await NotificationService.createNotification(params, prisma);
  } catch {
    // Post-commit notification must never revert committed financial decision
  }
}

export async function submitExpenseVoucher(
  id: number,
  user: NonNullable<Express.Request['user']>,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma
) {
  const outcome = await prisma.$transaction(async (tx: any) => {
    const initial = await tx.expenseVoucher.findUnique({
      where: { id },
      select: { id: true, period: true },
    });
    if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    // Level 1 -> Level 3
    await assertPeriodOpen(initial.period, tx);
    await lockExpenseRow(tx, id);

    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    if (existing.period !== initial.period) {
      throw new Error('SCOPE_CHANGED: Kỳ kế toán phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.');
    }
    if (existing.status !== ExpenseVoucherStatus.DRAFT) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi DRAFT mới được trình duyệt (Hiện tại: ${existing.status}).`);
    }

    const serverThreshold = await resolveServerExpenseApprovalThreshold(tx);
    const amountDec = new Prisma.Decimal(existing.amount);
    const requiresAdminApproval = serverThreshold !== null && amountDec.gt(serverThreshold);
    const nextStatus = requiresAdminApproval
      ? ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL
      : ExpenseVoucherStatus.PENDING_APPROVAL;

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: {
        status: nextStatus,
        submittedById: user.id,
        submittedAt: new Date(),
      },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'EXPENSE_VOUCHER_SUBMITTED',
        entityType: 'ExpenseVoucher',
        entityId: id,
        severity: requiresAdminApproval ? AuditSeverity.WARNING : AuditSeverity.INFO,
        beforeData: { status: existing.status },
        afterData: {
          status: row.status,
          requiresAdminApproval,
          submittedById: user.id,
          amount: amountDec.toFixed(2),
          serverThreshold: serverThreshold ? serverThreshold.toFixed(2) : null,
        },
      },
      tx
    );

    return { row, requiresAdminApproval, serverThreshold };
  });

  if (outcome.requiresAdminApproval) {
    await notifySafe(
      {
        title: `Phiếu chi vượt ngưỡng chờ ADMIN duyệt (${outcome.row.voucherNumber})`,
        content: `Phiếu chi ${outcome.row.voucherNumber} trị giá ${new Prisma.Decimal(outcome.row.amount).toFixed(0)} VND vượt ngưỡng phê duyệt (${outcome.serverThreshold?.toFixed(0)} VND) cần Quản trị viên (ADMIN) độc lập xem xét.`,
        targetScope: NotificationTargetScope.ROLE,
        targetRole: Role.ADMIN,
        priority: NotificationPriority.HIGH,
        entityType: 'ExpenseVoucher',
        entityId: String(outcome.row.id),
        targetPath: '/finance/expenses',
        authorId: user.id,
      },
      prisma
    );
  }

  return outcome;
}

export async function approveExpenseVoucher(
  id: number,
  user: NonNullable<Express.Request['user']>,
  allowOverBudget: boolean,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma,
  overBudgetReason: string | null = null,
  allowUnbudgeted: boolean = false,
  unbudgetedReason: string | null = null,
  hooks?: { onBudgetScopeLocked?: (tx: any) => Promise<void> }
) {
  const updated = await prisma.$transaction(async (tx: any) => {
    // Đọc metadata ban đầu để xác định đúng thứ tự khóa toàn cục:
    // Level 1 (AccountingPeriod) -> Level 2 (BudgetScope) -> Level 3 (ExpenseVoucher / Budget row locks)
    const initial = await tx.expenseVoucher.findUnique({
      where: { id },
      select: { id: true, period: true, category: true, status: true },
    });
    if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    const initialFiscalYear = Number(initial.period.slice(0, 4));
    const initialNormalizedCategory = normalizeBudgetCategory(initial.category);

    // Level 1: AccountingPeriod advisory lock
    await assertPeriodOpen(initial.period, tx);
    // Level 2: BudgetScope advisory lock (fiscalYear + normalized category)
    await lockBudgetScopeTx(tx, initialFiscalYear, initialNormalizedCategory);
    if (hooks?.onBudgetScopeLocked) {
      await hooks.onBudgetScopeLocked(tx);
    }
    // Level 3: ExpenseVoucher row lock
    await lockExpenseRow(tx, id);

    // Bắt buộc đọc lại đầy đủ phiếu chi sau khi giữ đủ khóa và xác minh scope không bị đổi đồng thời
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    const fiscalYear = Number(existing.period.slice(0, 4));
    const normalizedCategory = normalizeBudgetCategory(existing.category);
    if (existing.period !== initial.period || normalizedCategory !== initialNormalizedCategory) {
      throw new Error(
        'SCOPE_CHANGED: Thông tin kỳ hoặc danh mục phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.'
      );
    }

    if (
      existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_BQT_APPROVAL
    ) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi đang chờ duyệt mới được phê duyệt (Hiện tại: ${existing.status}).`);
    }

    if (
      (existing.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL ||
        existing.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL) &&
      !hasRequestPermission(user, 'finance.approve')
    ) {
      throw new Error(
        `THRESHOLD_APPROVAL_REQUIRED: Phiếu chi ${existing.voucherNumber} vượt ngưỡng đang chờ ADMIN độc lập phê duyệt. Bắt buộc người có quyền [finance.approve].`
      );
    }

    await assertMakerChecker({
      createdById: existing.createdById,
      submittedById: existing.submittedById ?? null,
      approverUser: user,
      amount: new Prisma.Decimal(existing.amount),
      thresholdKey: 'expenseAdminMax',
      entityLabel: `phiếu chi ${existing.voucherNumber}`,
      dbClient: tx,
    });

    // Monthly budget APPROVED ưu tiên; nếu không có mới dùng ANNUAL budget APPROVED (canonical matching)
    const budget =
      (await findBudgetByCanonicalScopeTx(tx, {
        fiscalYear,
        period: existing.period,
        category: normalizedCategory,
        status: BudgetStatus.APPROVED,
      })) ||
      (await findBudgetByCanonicalScopeTx(tx, {
        fiscalYear,
        period: 'ANNUAL',
        category: normalizedCategory,
        status: BudgetStatus.APPROVED,
      }));

    if (budget && typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ${budget.id} FOR UPDATE`;
    }

    let budgetWarning: string | null = null;
    let overBudgetAudit: Record<string, unknown> | null = null;
    let unbudgetedAudit: Record<string, unknown> | null = null;
    let budgetStateAudit: Record<string, unknown> = {};
    if (budget) {
      let excludedMonthlyPeriods: string[] = [];
      if (budget.period === 'ANNUAL') {
        excludedMonthlyPeriods = await getApprovedMonthlyPeriodsForAnnualScope(
          tx,
          fiscalYear,
          normalizedCategory
        );
      }

      const used = await sumExpensesByCanonicalCategoryTx(tx, {
        category: normalizedCategory,
        statuses: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID],
        excludeExpenseId: id,
        ...(budget.period === 'ANNUAL'
          ? { fiscalYear, excludedMonthlyPeriods }
          : { period: existing.period }),
      });
      const projected = used.plus(new Prisma.Decimal(existing.amount));
      const limit = new Prisma.Decimal(budget.approvedAmount);
      if (projected.gt(limit)) {
        budgetWarning = `Vượt ngân sách hạng mục [${normalizedCategory}] kỳ ${budget.period}: dự chi ${projected.toFixed(0)} / hạn mức ${limit.toFixed(0)} VND.`;
        if (!allowOverBudget) {
          throw new Error(`BUDGET_EXCEEDED: ${budgetWarning}`);
        }
        // Authorization bắt buộc: KHÔNG tin allowOverBudget=true từ client nếu thiếu quyền budgets.approve
        if (!hasRequestPermission(user, 'budgets.approve')) {
          throw new Error(
            'BUDGET_OVERRIDE_FORBIDDEN: Bạn không có quyền phê duyệt vượt ngân sách (yêu cầu quyền budgets.approve).'
          );
        }
        const cleanOverBudgetReason = String(overBudgetReason || '').trim();
        if (cleanOverBudgetReason.length < 5 || cleanOverBudgetReason.length > 500) {
          throw new Error(
            'BAD_INPUT: Phê duyệt vượt ngân sách bắt buộc nhập lý do giải trình (5 đến 500 ký tự).'
          );
        }
        overBudgetAudit = {
          budgetMatched: true,
          budgetState: 'OVER_BUDGET',
          overBudgetOverride: true,
          overBudgetApprovedById: user.id,
          overBudgetReason: cleanOverBudgetReason,
          budgetId: budget.id,
          budgetPeriod: budget.period,
          budgetCategory: budget.category,
          normalizedCategory,
          budgetLimit: limit.toFixed(2),
          budgetUsedBefore: used.toFixed(2),
          budgetProjectedAfter: projected.toFixed(2),
          ...(budget.period === 'ANNUAL' ? { excludedMonthlyPeriods } : {}),
        };
      } else {
        budgetStateAudit = {
          budgetMatched: true,
          budgetState: 'WITHIN_BUDGET',
          budgetId: budget.id,
          budgetPeriod: budget.period,
          budgetCategory: budget.category,
        };
      }
    } else {
      const cfg = await getOrCreateBuildingConfig(tx);
      const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
      const policy = evaluateUnbudgetedExpensePolicy(thresholds, normalizedCategory);
      const amountFixed = new Prisma.Decimal(existing.amount).toFixed(2);

      if (policy === 'BLOCKED_REQUIRED_CATEGORY' || policy === 'BLOCKED_BY_DEFAULT') {
        const detail =
          policy === 'BLOCKED_REQUIRED_CATEGORY'
            ? `Danh mục [${normalizedCategory}] bắt buộc phải có ngân sách APPROVED theo cấu hình requireApprovedBudgetCategories.`
            : `Chính sách mặc định của tòa nhà không cho phép duyệt chi phí chưa có ngân sách APPROVED cho danh mục [${normalizedCategory}] kỳ ${existing.period}. Cần lập/duyệt ngân sách hoặc bật opt-in allowUnbudgetedExpenses=true.`;
        throw new Error(`BUDGET_REQUIRED: ${detail}`);
      }

      if (policy === 'OPT_IN_OVERRIDE_REQUIRED') {
        // CRITICAL: allowOverBudget MUST NEVER bypass unbudgeted policy!
        if (!allowUnbudgeted) {
          throw new Error(
            `BUDGET_REQUIRED: Danh mục [${normalizedCategory}] kỳ ${existing.period} chưa có ngân sách APPROVED. Cần truyền allowUnbudgeted=true cùng quyền [budgets.approve] và unbudgetedReason (5–500 ký tự).`
          );
        }
        if (!hasRequestPermission(user, 'budgets.approve')) {
          throw new Error(
            'BUDGET_OVERRIDE_FORBIDDEN: Bạn không có quyền phê duyệt chi phí ngoài ngân sách (yêu cầu quyền budgets.approve).'
          );
        }
        const cleanReason = String(unbudgetedReason || '').trim();
        if (cleanReason.length < 5 || cleanReason.length > 500) {
          throw new Error(
            'BAD_INPUT: Phê duyệt chi phí chưa có ngân sách bắt buộc nhập lý do giải trình (5 đến 500 ký tự).'
          );
        }
        unbudgetedAudit = {
          budgetMatched: false,
          budgetState: 'NO_APPROVED_BUDGET',
          unbudgetedPolicy: policy,
          unbudgetedOverride: true,
          unbudgetedApprovedById: user.id,
          unbudgetedReason: cleanReason,
          category: existing.category,
          normalizedCategory,
          period: existing.period,
          amount: amountFixed,
        };
      } else {
        // policy === 'EXEMPT_BY_POLICY' (explicitly listed in unbudgetedAllowedCategories)
        unbudgetedAudit = {
          budgetMatched: false,
          budgetState: 'EXEMPT_BY_POLICY',
          unbudgetedPolicy: policy,
          unbudgetedExpense: true,
          category: existing.category,
          normalizedCategory,
          period: existing.period,
          amount: amountFixed,
        };
      }
    }

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: {
        status: ExpenseVoucherStatus.APPROVED,
        approvedById: user.id,
        approvedAt: new Date(),
      },
    });

    const isCritical = Boolean(overBudgetAudit || unbudgetedAudit?.unbudgetedOverride);
    await writeAuditLog(
      {
        ...auditCtx,
        action: 'EXPENSE_VOUCHER_APPROVED',
        entityType: 'ExpenseVoucher',
        entityId: id,
        severity: isCritical ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
        reason: overBudgetAudit
          ? String(overBudgetAudit.overBudgetReason)
          : unbudgetedAudit?.unbudgetedOverride
            ? String(unbudgetedAudit.unbudgetedReason)
            : null,
        beforeData: { status: existing.status },
        afterData: {
          status: row.status,
          amount: new Prisma.Decimal(row.amount).toFixed(2),
          approvedById: row.approvedById,
          normalizedCategory,
          ...budgetStateAudit,
          ...(overBudgetAudit ? overBudgetAudit : {}),
          ...(unbudgetedAudit ? unbudgetedAudit : {}),
        },
      },
      tx
    );

    return { row, createdById: existing.createdById };
  });

  if (updated.createdById && updated.createdById !== user.id) {
    await notifySafe(
      {
        title: `Phiếu chi đã được phê duyệt (${updated.row.voucherNumber})`,
        content: `Phiếu chi ${updated.row.voucherNumber} trị giá ${new Prisma.Decimal(updated.row.amount).toFixed(0)} VND đã được phê duyệt và sẵn sàng giải ngân.`,
        targetScope: NotificationTargetScope.USER,
        targetUserId: updated.createdById,
        priority: NotificationPriority.NORMAL,
        entityType: 'ExpenseVoucher',
        entityId: String(updated.row.id),
        targetPath: '/finance/expenses',
        authorId: user.id,
      },
      prisma
    );
  }

  return updated.row;
}

export async function rejectExpenseVoucher(
  id: number,
  user: NonNullable<Express.Request['user']>,
  rejectionReason: string,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma
) {
  const cleanReason = String(rejectionReason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('BAD_INPUT: Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).');
  }

  const updated = await prisma.$transaction(async (tx: any) => {
    const initial = await tx.expenseVoucher.findUnique({
      where: { id },
      select: { id: true, period: true },
    });
    if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    // Level 1 -> Level 3
    await assertPeriodOpen(initial.period, tx);
    await lockExpenseRow(tx, id);

    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    if (existing.period !== initial.period) {
      throw new Error('SCOPE_CHANGED: Kỳ kế toán phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.');
    }

    if (
      existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_BQT_APPROVAL
    ) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi đang chờ duyệt mới được từ chối (Hiện tại: ${existing.status}).`);
    }

    if (
      existing.createdById === user.id ||
      (existing.submittedById !== null && existing.submittedById !== undefined && existing.submittedById === user.id)
    ) {
      throw new Error('MAKER_CHECKER_VIOLATION: Người lập hoặc người trình duyệt phiếu chi không được tự từ chối thay người phê duyệt.');
    }

    if (
      (existing.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL ||
        existing.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL) &&
      !hasRequestPermission(user, 'finance.approve')
    ) {
      throw new Error(
        `THRESHOLD_APPROVAL_REQUIRED: Phiếu chi ${existing.voucherNumber} vượt ngưỡng cần ADMIN độc lập có quyền [finance.approve] xử lý từ chối.`
      );
    }

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: { status: ExpenseVoucherStatus.REJECTED, rejectionReason: cleanReason.slice(0, 500) },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'EXPENSE_VOUCHER_REJECTED',
        entityType: 'ExpenseVoucher',
        entityId: id,
        severity: AuditSeverity.WARNING,
        reason: cleanReason,
        beforeData: { status: existing.status },
        afterData: { status: row.status },
      },
      tx
    );

    return { row, createdById: existing.createdById };
  });

  if (updated.createdById && updated.createdById !== user.id) {
    await notifySafe(
      {
        title: `Phiếu chi bị từ chối (${updated.row.voucherNumber})`,
        content: `Phiếu chi ${updated.row.voucherNumber} đã bị từ chối. Lý do: ${cleanReason.slice(0, 300)}`,
        targetScope: NotificationTargetScope.USER,
        targetUserId: updated.createdById,
        priority: NotificationPriority.HIGH,
        entityType: 'ExpenseVoucher',
        entityId: String(updated.row.id),
        targetPath: '/finance/expenses',
        authorId: user.id,
      },
      prisma
    );
  }

  return updated.row;
}

const VOIDABLE_EXPENSE_STATUSES = new Set<ExpenseVoucherStatus>([
  ExpenseVoucherStatus.DRAFT,
  ExpenseVoucherStatus.PENDING_APPROVAL,
  ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL,
  ExpenseVoucherStatus.PENDING_BQT_APPROVAL,
  ExpenseVoucherStatus.APPROVED,
  ExpenseVoucherStatus.REJECTED,
]);

export async function payExpenseVoucher(
  id: number,
  user: NonNullable<Express.Request['user']>,
  referenceNumber: string | null,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma
) {
  return prisma.$transaction(async (tx: any) => {
    const initial = await tx.expenseVoucher.findUnique({
      where: { id },
      select: { id: true, period: true },
    });
    if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    // Level 1 -> Level 3
    await assertPeriodOpen(initial.period, tx);
    await lockExpenseRow(tx, id);

    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    if (existing.period !== initial.period) {
      throw new Error('SCOPE_CHANGED: Kỳ kế toán phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.');
    }

    if (existing.status !== ExpenseVoucherStatus.APPROVED) {
      throw new Error(
        `INVALID_STATE: Chỉ phiếu chi đã APPROVED mới được xác nhận chi tiền (Hiện tại: ${existing.status}).`
      );
    }

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: {
        status: ExpenseVoucherStatus.PAID,
        paidById: user.id,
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
        afterData: {
          status: row.status,
          paidById: row.paidById,
          paidAt: row.paidAt instanceof Date ? row.paidAt.toISOString() : row.paidAt,
          referenceNumber: row.referenceNumber,
        },
      },
      tx
    );

    return row;
  });
}

export async function voidExpenseVoucher(
  id: number,
  user: NonNullable<Express.Request['user']>,
  reason: string,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma,
  hooks?: { onBudgetScopeLocked?: (tx: any) => Promise<void> }
) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3 || cleanReason.length > 500) {
    throw new Error('BAD_INPUT: Vui lòng nhập lý do hủy phiếu chi (3 đến 500 ký tự).');
  }

  return prisma.$transaction(async (tx: any) => {
    // Đọc metadata ban đầu để xác định thứ tự khóa toàn cục:
    // Level 1 (AccountingPeriod) -> Level 2 (BudgetScope) -> Level 3 (ExpenseVoucher FOR UPDATE)
    const initial = await tx.expenseVoucher.findUnique({
      where: { id },
      select: { id: true, period: true, category: true, status: true },
    });
    if (!initial) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    const initialFiscalYear = Number(initial.period.slice(0, 4));
    const initialNormalizedCategory = normalizeBudgetCategory(initial.category);

    // Level 1: AccountingPeriod advisory lock
    await assertPeriodOpen(initial.period, tx);

    // Level 2: BudgetScope advisory lock khi phiếu chi đang APPROVED hoặc có thể đồng thời chuyển sang APPROVED
    const shouldLockBudgetScope =
      initial.status === ExpenseVoucherStatus.APPROVED ||
      initial.status === ExpenseVoucherStatus.PENDING_APPROVAL ||
      initial.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL ||
      initial.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL;
    if (shouldLockBudgetScope) {
      await lockBudgetScopeTx(tx, initialFiscalYear, initialNormalizedCategory);
      if (hooks?.onBudgetScopeLocked) {
        await hooks.onBudgetScopeLocked(tx);
      }
    }

    // Level 3: ExpenseVoucher row lock
    await lockExpenseRow(tx, id);

    // Đọc lại đầy đủ phiếu chi sau khi đã giữ toàn bộ khóa
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');

    const currentNormalizedCategory = normalizeBudgetCategory(existing.category);
    if (existing.period !== initial.period || currentNormalizedCategory !== initialNormalizedCategory) {
      throw new Error(
        'SCOPE_CHANGED: Thông tin kỳ hoặc danh mục phiếu chi vừa thay đổi đồng thời. Vui lòng tải lại và thử lại.'
      );
    }

    // Không bao giờ cho phép void phiếu chi APPROVED mà chưa giữ BudgetScope lock
    if (!shouldLockBudgetScope && existing.status === ExpenseVoucherStatus.APPROVED) {
      throw new Error(
        'SCOPE_CHANGED: Trạng thái phiếu chi vừa chuyển sang APPROVED đồng thời. Vui lòng tải lại và thử lại.'
      );
    }

    if (!VOIDABLE_EXPENSE_STATUSES.has(existing.status)) {
      throw new Error(`INVALID_STATE: Không thể hủy phiếu chi ở trạng thái ${existing.status}.`);
    }

    // AUD-F06: Voiding over-threshold pending vouchers requires independent `finance.approve` authority
    const serverThreshold = await resolveServerExpenseApprovalThreshold(tx);
    const isOverThresholdPending =
      existing.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL ||
      existing.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL ||
      (existing.status === ExpenseVoucherStatus.PENDING_APPROVAL &&
        serverThreshold !== null &&
        new Prisma.Decimal(existing.amount).gt(serverThreshold));
    if (isOverThresholdPending) {
      if (!hasRequestPermission(user, 'finance.approve')) {
        throw new Error(
          `THRESHOLD_APPROVAL_REQUIRED: Phiếu chi ${existing.voucherNumber} vượt ngưỡng đang chờ phê duyệt yêu cầu ADMIN độc lập có quyền [finance.approve] để hủy.`
        );
      }
      await assertMakerChecker({
        createdById: existing.createdById,
        submittedById: existing.submittedById ?? null,
        approverUser: user,
        amount: new Prisma.Decimal(existing.amount),
        thresholdKey: 'expenseAdminMax',
        entityLabel: `phiếu chi ${existing.voucherNumber}`,
        dbClient: tx,
      });
    }

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: { status: ExpenseVoucherStatus.VOIDED, rejectionReason: cleanReason },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'EXPENSE_VOUCHER_VOIDED',
        entityType: 'ExpenseVoucher',
        entityId: id,
        severity: AuditSeverity.CRITICAL,
        reason: cleanReason,
        beforeData: { status: existing.status },
        afterData: {
          status: row.status,
          normalizedCategory: currentNormalizedCategory,
          budgetScopeLocked: shouldLockBudgetScope,
        },
      },
      tx
    );

    return row;
  });
}
