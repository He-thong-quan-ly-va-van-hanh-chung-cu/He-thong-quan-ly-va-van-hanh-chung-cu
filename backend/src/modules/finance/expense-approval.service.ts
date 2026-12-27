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
import { assertMakerChecker, assertPeriodOpen } from './finance.policy';

export async function resolveServerExpenseBqtThreshold(tx: any): Promise<Prisma.Decimal | null> {
  const cfg = await getOrCreateBuildingConfig(tx);
  const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
  const raw = thresholds.expenseAdminMax ?? thresholds.requireBqtAbove;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return new Prisma.Decimal(num);
}

async function lockExpenseRow(tx: any, id: number): Promise<void> {
  if (typeof tx.$queryRaw === 'function') {
    await tx.$queryRaw`SELECT id FROM "ExpenseVoucher" WHERE id = ${id} FOR UPDATE`;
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
    const requiresBqtApproval = Boolean(serverThreshold && amountDec.gt(serverThreshold));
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
  prisma: any = defaultPrisma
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
        approvedById: user.id,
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
        afterData: {
          status: row.status,
          amount: new Prisma.Decimal(row.amount).toFixed(2),
          approvedById: row.approvedById,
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
