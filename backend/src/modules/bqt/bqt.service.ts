// =========================================================================
// DỊCH VỤ GIÁM SÁT BAN QUẢN TRỊ (BQT OVERSIGHT) (PROMPT 9/10)
//   - Tổng hợp 5 panel: Tài chính, Vận hành, An ninh, Tài sản/Kho, Kiểm toán
//   - Ẩn tuyệt đối PII, mật khẩu, IP, userAgent, token và minh chứng nhạy cảm
//   - Hàng đợi phê duyệt khoản chi vượt ngưỡng (dùng chung expense-approval.service.ts)
// =========================================================================

import { AuditSeverity, ExpenseVoucherStatus, Prisma } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { getOrCreateBuildingConfig } from '../settings/settings.service';
import { getFinancialReport } from '../reports/reports.financial.service';
import {
  getAssetsReport,
  getInventoryReport,
  getOperationsReport,
  getSecurityReport,
} from '../reports/reports.operations.service';
import { validateReportFilters } from '../reports/reports.validator';
import { resolveServerExpenseBqtThreshold } from '../finance/expense-approval.service';

export function sanitizeAuditEntryForBqt(row: any) {
  return {
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId ?? null,
    severity: row.severity,
    actorRole: row.actorRole ?? null,
    actorDepartment: row.actorDepartment ?? null,
    actorName: row.actorUser?.fullName ?? null,
    reason: typeof row.reason === 'string' ? row.reason.slice(0, 200) : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    // TUYỆT ĐỐI không trả ipAddress, userAgent, requestId nhạy cảm, hay beforeData/afterData thô cho BQT mặc định
  };
}

export async function getBqtOversightDashboard(
  query: Record<string, any>,
  user: Express.Request['user'],
  prisma: any = defaultPrisma
) {
  const filters = validateReportFilters(query).data;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    cfg,
    financial,
    operations,
    assets,
    inventory,
    security,
    pendingBqtCount,
    auditTotal30d,
    auditCritical30d,
    auditFinanceApprovals30d,
    auditPermChanges30d,
    recentAudit,
  ] = await Promise.all([
    getOrCreateBuildingConfig(prisma).catch(() => ({ approvalThresholds: null, timezone: 'Asia/Ho_Chi_Minh' })),
    getFinancialReport(filters, prisma),
    getOperationsReport(filters, prisma),
    getAssetsReport({ ...filters, page: 1, limit: 5 }, prisma),
    getInventoryReport({ ...filters, page: 1, limit: 5 }, prisma),
    getSecurityReport({ ...filters, page: 1, limit: 5 }, user, prisma),
    prisma.expenseVoucher.count({ where: { status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL } }),
    prisma.auditLog.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    prisma.auditLog.count({ where: { createdAt: { gte: thirtyDaysAgo }, severity: AuditSeverity.CRITICAL } }),
    prisma.auditLog.count({
      where: {
        createdAt: { gte: thirtyDaysAgo },
        action: { in: ['EXPENSE_VOUCHER_APPROVED', 'EXPENSE_VOUCHER_REJECTED', 'BUDGET_APPROVED', 'INVOICE_APPROVED', 'PAYMENT_REVERSAL_APPROVED', 'INVOICE_ADJUSTMENT_APPROVED'] },
      },
    }),
    prisma.auditLog.count({
      where: {
        createdAt: { gte: thirtyDaysAgo },
        action: { contains: 'PERMISSION' },
      },
    }),
    prisma.auditLog.findMany({
      take: 8,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        severity: true,
        actorRole: true,
        actorDepartment: true,
        reason: true,
        createdAt: true,
        actorUser: { select: { fullName: true } },
      },
    }),
  ]);

  return {
    snapshotAt: new Date().toISOString(),
    timezone: (cfg as any)?.timezone || 'Asia/Ho_Chi_Minh',
    approvalThresholds: (cfg as any)?.approvalThresholds ?? null,
    financial: {
      summary: financial.summary,
      budgetVsActualCount: financial.budgetVsActual.length,
      overBudgetCount: financial.budgetVsActual.filter((b: any) => b.isOverBudget).length,
      pendingBqtExpenseCount: pendingBqtCount,
      monthlySeries: financial.monthlySeries.slice(-6),
    },
    operations: {
      tickets: operations.tickets,
      workOrders: operations.workOrders,
      preventiveMaintenance: operations.preventiveMaintenance,
      checklists: operations.checklists,
      shifts: operations.shifts,
    },
    security: {
      summary: security.summary,
      securityLogsBySeverity: security.securityLogsBySeverity,
      visitorsByStatus: security.visitorsByStatus,
    },
    assets: {
      summary: assets.summary,
      expiringContracts: assets.expiringContracts.slice(0, 5),
      inventorySummary: inventory.summary,
    },
    audit: {
      windowDays: 30,
      totalCount: auditTotal30d,
      criticalCount: auditCritical30d,
      financialApprovalsCount: auditFinanceApprovals30d,
      permissionChangesCount: auditPermChanges30d,
      recent: (recentAudit || []).map(sanitizeAuditEntryForBqt),
    },
  };
}

export async function getBqtExpenseApprovalQueue(
  query: Record<string, any>,
  prisma: any = defaultPrisma
) {
  const mode = String(query?.status || 'PENDING_BQT_APPROVAL').trim().toUpperCase();
  const page = Math.max(1, Number(query?.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(query?.limit) || 20));
  const skip = (page - 1) * limit;

  let statusFilter: Prisma.ExpenseVoucherWhereInput;
  if (mode === 'ALL_PENDING') {
    statusFilter = {
      status: { in: [ExpenseVoucherStatus.PENDING_APPROVAL, ExpenseVoucherStatus.PENDING_BQT_APPROVAL] },
    };
  } else if (mode === 'HISTORY') {
    statusFilter = {
      status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID, ExpenseVoucherStatus.REJECTED] },
    };
  } else {
    statusFilter = { status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL };
  }

  const [threshold, total, rows] = await Promise.all([
    resolveServerExpenseBqtThreshold(prisma),
    prisma.expenseVoucher.count({ where: statusFilter }),
    prisma.expenseVoucher.findMany({
      where: statusFilter,
      skip,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        createdBy: { select: { id: true, fullName: true, role: true, department: true } },
        approvedBy: { select: { id: true, fullName: true, role: true } },
        vendor: { select: { id: true, vendorCode: true, legalName: true } },
        contract: { select: { id: true, contractNumber: true, name: true } },
      },
    }),
  ]);

  return {
    serverThresholdAmount: threshold ? threshold.toFixed(2) : null,
    items: (rows || []).map((v: any) => ({
      ...v,
      amount: new Prisma.Decimal(v.amount).toFixed(2),
      exceedsThreshold: Boolean(threshold && new Prisma.Decimal(v.amount).gt(threshold)),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

export async function getBqtAuditSummary(
  query: Record<string, any>,
  prisma: any = defaultPrisma
) {
  const page = Math.max(1, Number(query?.page) || 1);
  const limit = Math.max(1, Math.min(50, Number(query?.limit) || 20));
  const skip = (page - 1) * limit;

  const where: Prisma.AuditLogWhereInput = {};
  if (typeof query?.severity === 'string' && Object.values(AuditSeverity).includes(query.severity as AuditSeverity)) {
    where.severity = query.severity as AuditSeverity;
  }
  if (typeof query?.entityType === 'string' && query.entityType.trim()) {
    where.entityType = query.entityType.trim().slice(0, 60);
  }
  if (typeof query?.search === 'string' && query.search.trim()) {
    const s = query.search.trim().slice(0, 80);
    where.OR = [
      { action: { contains: s, mode: 'insensitive' } },
      { entityType: { contains: s, mode: 'insensitive' } },
    ];
  }

  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        severity: true,
        actorRole: true,
        actorDepartment: true,
        reason: true,
        createdAt: true,
        actorUser: { select: { fullName: true } },
      },
    }),
  ]);

  return {
    piiMasked: true,
    items: (rows || []).map(sanitizeAuditEntryForBqt),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}
