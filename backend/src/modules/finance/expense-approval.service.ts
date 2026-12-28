// =========================================================================
// DỊCH VỤ PHÊ DUYỆT PHIẾU CHI DÙNG CHUNG (MAKER-CHECKER + BQT THRESHOLD)
// Prompt 9/10:
//   - Nguồn xử lý duy nhất cho cả /api/finance/expenses/:id/* và /api/bqt/approvals/expenses/:id/*
//   - Khóa dòng SELECT ... FOR UPDATE trong transaction (chống double-approve concurrency)
//   - Ngưỡng lấy hoàn toàn từ BuildingConfig.approvalThresholds phía server (bỏ qua input client)
//   - Phát thông báo realtime đúng audience sau khi commit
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

export async function resolveServerExpenseBqtThreshold(tx: any): Promise<Prisma.Decimal | null> {
  const cfg = await getOrCreateBuildingConfig(tx);
  const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
  return resolveApprovalThreshold(thresholds, 'expenseAdminMax');
}

export async function lockExpenseRow(tx: any, id: number): Promise<void> {
  if (typeof tx.$queryRaw === 'function') {
    await tx.$queryRaw`SELECT id FROM "ExpenseVoucher" WHERE id = ${id} FOR UPDATE`;
  }
}

// Deterministic advisory transaction lock keyed by (fiscalYear, category).
// Using namespace 20260401 avoids colliding with Ticket/Invoice advisory locks.
// Ensures concurrent approvals under the same ANNUAL budget across different months
// AND monthly budgets in the same category/year serialize cleanly without deadlock.
export async function lockBudgetScopeTx(tx: any, fiscalYear: number, category: string): Promise<void> {
  if (typeof tx.$queryRaw === 'function') {
    const scopeKey = `${fiscalYear}:${normalizeBudgetCategory(category).toLowerCase()}`;
    await tx.$queryRaw<Array<{ locked: number }>>`
      SELECT 1 AS locked
      FROM (
        SELECT pg_advisory_xact_lock(20260401, hashtext(${scopeKey}))
      ) AS advisory_lock
    `;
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
    await lockExpenseRow(tx, id);
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    await assertPeriodOpen(existing.period, tx);
    if (existing.status !== ExpenseVoucherStatus.DRAFT) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi DRAFT mới được trình duyệt (Hiện tại: ${existing.status}).`);
    }

    const serverThreshold = await resolveServerExpenseBqtThreshold(tx);
    const amountDec = new Prisma.Decimal(existing.amount);
    const requiresBqtApproval = serverThreshold !== null && amountDec.gt(serverThreshold);
    const nextStatus = requiresBqtApproval
      ? ExpenseVoucherStatus.PENDING_BQT_APPROVAL
      : ExpenseVoucherStatus.PENDING_APPROVAL;

    const row = await tx.expenseVoucher.update({
      where: { id },
      data: { status: nextStatus },
    });

    await writeAuditLog(
      {
        ...auditCtx,
        action: 'EXPENSE_VOUCHER_SUBMITTED',
        entityType: 'ExpenseVoucher',
        entityId: id,
        severity: requiresBqtApproval ? AuditSeverity.WARNING : AuditSeverity.INFO,
        beforeData: { status: existing.status },
        afterData: {
          status: row.status,
          requiresBqtApproval,
          amount: amountDec.toFixed(2),
          serverThreshold: serverThreshold ? serverThreshold.toFixed(2) : null,
        },
      },
      tx
    );

    return { row, requiresBqtApproval, serverThreshold };
  });

  if (outcome.requiresBqtApproval) {
    await notifySafe(
      {
        title: `Phiếu chi vượt ngưỡng chờ BQT duyệt (${outcome.row.voucherNumber})`,
        content: `Phiếu chi ${outcome.row.voucherNumber} trị giá ${new Prisma.Decimal(outcome.row.amount).toFixed(0)} VND vượt ngưỡng phê duyệt (${outcome.serverThreshold?.toFixed(0)} VND) cần Ban Quản Trị xem xét.`,
        targetScope: NotificationTargetScope.ROLE,
        targetRole: Role.BQT,
        priority: NotificationPriority.HIGH,
        entityType: 'ExpenseVoucher',
        entityId: String(outcome.row.id),
        targetPath: '/bqt',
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
  unbudgetedReason: string | null = null
) {
  const updated = await prisma.$transaction(async (tx: any) => {
    await lockExpenseRow(tx, id);
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    await assertPeriodOpen(existing.period, tx);

    if (
      existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_BQT_APPROVAL
    ) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi đang chờ duyệt mới được phê duyệt (Hiện tại: ${existing.status}).`);
    }

    if (
      existing.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL &&
      !hasRequestPermission(user, 'finance.approve')
    ) {
      throw new Error(
        `THRESHOLD_APPROVAL_REQUIRED: Phiếu chi ${existing.voucherNumber} đang chờ BQT phê duyệt vượt ngưỡng. Bắt buộc người có quyền [finance.approve].`
      );
    }

    await assertMakerChecker({
      createdById: existing.createdById,
      approverUser: user,
      amount: new Prisma.Decimal(existing.amount),
      thresholdKey: 'expenseAdminMax',
      entityLabel: `phiếu chi ${existing.voucherNumber}`,
      dbClient: tx,
    });

    // Khóa phạm vi ngân sách (fiscalYear + normalized category) TRƯỚC khi đọc budget và aggregate số liệu
    const fiscalYear = Number(existing.period.slice(0, 4));
    const normalizedCategory = normalizeBudgetCategory(existing.category);
    await lockBudgetScopeTx(tx, fiscalYear, normalizedCategory);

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
    await lockExpenseRow(tx, id);
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    await assertPeriodOpen(existing.period, tx);

    if (
      existing.status !== ExpenseVoucherStatus.PENDING_APPROVAL &&
      existing.status !== ExpenseVoucherStatus.PENDING_BQT_APPROVAL
    ) {
      throw new Error(`INVALID_STATE: Chỉ phiếu chi đang chờ duyệt mới được từ chối (Hiện tại: ${existing.status}).`);
    }

    if (existing.createdById === user.id) {
      throw new Error('MAKER_CHECKER_VIOLATION: Người lập phiếu chi không được tự từ chối thay người phê duyệt.');
    }

    if (
      existing.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL &&
      !hasRequestPermission(user, 'finance.approve')
    ) {
      throw new Error(
        `THRESHOLD_APPROVAL_REQUIRED: Phiếu chi ${existing.voucherNumber} cần người có quyền [finance.approve] xử lý từ chối.`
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
    await lockExpenseRow(tx, id);
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    await assertPeriodOpen(existing.period, tx);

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
  _user: NonNullable<Express.Request['user']>,
  reason: string,
  auditCtx: Record<string, any>,
  prisma: any = defaultPrisma
) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 3 || cleanReason.length > 500) {
    throw new Error('BAD_INPUT: Vui lòng nhập lý do hủy phiếu chi (3 đến 500 ký tự).');
  }

  return prisma.$transaction(async (tx: any) => {
    await lockExpenseRow(tx, id);
    const existing = await tx.expenseVoucher.findUnique({ where: { id } });
    if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu chi.');
    await assertPeriodOpen(existing.period, tx);

    if (!VOIDABLE_EXPENSE_STATUSES.has(existing.status)) {
      throw new Error(`INVALID_STATE: Không thể hủy phiếu chi ở trạng thái ${existing.status}.`);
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
        afterData: { status: row.status },
      },
      tx
    );

    return row;
  });
}
