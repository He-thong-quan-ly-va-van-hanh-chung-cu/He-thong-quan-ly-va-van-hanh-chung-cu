// =========================================================================
// PERSISTED POSTGRESQL INVARIANT CHECKS (P2-03)
// Runs aggregate SQL & bounded sampling (LIMIT 10) inside the caller's
// REPEATABLE READ + SET TRANSACTION READ ONLY transaction.
// ZERO full-table scans into JS RAM, ZERO mutations, ZERO raw PII in errors.
// =========================================================================

import { Prisma } from '@prisma/client';
import { canonicalCategorySql } from '../../../../src/modules/finance/budget-scope.util';
import { CheckResult, PersistedModelCounts } from './types';

export const PERSISTED_DB_CHECK_NAMES = [
  'Persisted Finance Invariants Check',
  'Persisted Vendor & Contract Integrity Check',
  'Persisted Operations & Orphan FK Check',
  'Persisted Financial AuditLog Coverage Check',
] as const;

export function emptyPersistedModelCounts(): PersistedModelCounts {
  return {
    invoiceLineItems: 0,
    budgets: 0,
    expenseVouchers: 0,
    invoiceAdjustments: 0,
    paymentReversals: 0,
    accountingPeriods: 0,
    reportExportJobs: 0,
    vendors: 0,
    contracts: 0,
    assets: 0,
    maintenancePlans: 0,
    maintenanceRuns: 0,
    workOrders: 0,
    inventoryItems: 0,
    stockTransactions: 0,
    auditLogs: 0,
  };
}

function toCount(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function sampleIds(rows: unknown): string {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const ids = rows
    .slice(0, 10)
    .map((r: any) => String(r?.id ?? r?.period ?? '').trim())
    .filter(Boolean);
  return ids.length > 0 ? ` [sample IDs: ${ids.join(', ')}]` : '';
}

export async function runPersistedDatabaseChecksTx(tx: any): Promise<{
  persistedModelCounts: PersistedModelCounts;
  results: CheckResult[];
}> {
  const countsRows = await tx.$queryRaw(Prisma.sql`
    SELECT
      (SELECT COUNT(*)::int FROM "InvoiceLineItem") AS "invoiceLineItems",
      (SELECT COUNT(*)::int FROM "Budget") AS "budgets",
      (SELECT COUNT(*)::int FROM "ExpenseVoucher") AS "expenseVouchers",
      (SELECT COUNT(*)::int FROM "InvoiceAdjustment") AS "invoiceAdjustments",
      (SELECT COUNT(*)::int FROM "PaymentReversal") AS "paymentReversals",
      (SELECT COUNT(*)::int FROM "AccountingPeriod") AS "accountingPeriods",
      (SELECT COUNT(*)::int FROM "ReportExportJob") AS "reportExportJobs",
      (SELECT COUNT(*)::int FROM "Vendor") AS "vendors",
      (SELECT COUNT(*)::int FROM "Contract") AS "contracts",
      (SELECT COUNT(*)::int FROM "Asset") AS "assets",
      (SELECT COUNT(*)::int FROM "PreventiveMaintenancePlan") AS "maintenancePlans",
      (SELECT COUNT(*)::int FROM "PreventiveMaintenanceRun") AS "maintenanceRuns",
      (SELECT COUNT(*)::int FROM "WorkOrder") AS "workOrders",
      (SELECT COUNT(*)::int FROM "InventoryItem") AS "inventoryItems",
      (SELECT COUNT(*)::int FROM "StockTransaction") AS "stockTransactions",
      (SELECT COUNT(*)::int FROM "AuditLog") AS "auditLogs"
  `);

  const c = (Array.isArray(countsRows) ? countsRows[0] : null) || {};
  const persistedModelCounts: PersistedModelCounts = {
    invoiceLineItems: toCount(c.invoiceLineItems),
    budgets: toCount(c.budgets),
    expenseVouchers: toCount(c.expenseVouchers),
    invoiceAdjustments: toCount(c.invoiceAdjustments),
    paymentReversals: toCount(c.paymentReversals),
    accountingPeriods: toCount(c.accountingPeriods),
    reportExportJobs: toCount(c.reportExportJobs),
    vendors: toCount(c.vendors),
    contracts: toCount(c.contracts),
    assets: toCount(c.assets),
    maintenancePlans: toCount(c.maintenancePlans),
    maintenanceRuns: toCount(c.maintenanceRuns),
    workOrders: toCount(c.workOrders),
    inventoryItems: toCount(c.inventoryItems),
    stockTransactions: toCount(c.stockTransactions),
    auditLogs: toCount(c.auditLogs),
  };

  // -----------------------------------------------------------------------
  // CHECK 9: Persisted Finance Invariants
  // -----------------------------------------------------------------------
  const finErrors: string[] = [];
  const finDetails: Record<string, number> = {};

  const invTotalMismatch = await tx.$queryRaw(Prisma.sql`
    SELECT i."id"
    FROM "Invoice" i
    INNER JOIN (
      SELECT "invoiceId", SUM("lineTotal")::numeric(18,2) AS "lineSum"
      FROM "InvoiceLineItem"
      GROUP BY "invoiceId"
    ) li ON li."invoiceId" = i."id"
    WHERE i."totalAmount"::numeric(18,2) <> li."lineSum"
    LIMIT 10
  `);
  finDetails.invoiceLineItemTotalMismatches = Array.isArray(invTotalMismatch) ? invTotalMismatch.length : 0;
  if (finDetails.invoiceLineItemTotalMismatches > 0) {
    finErrors.push(
      `Invoice.totalAmount lệch tổng InvoiceLineItem (${finDetails.invoiceLineItemTotalMismatches}+ hóa đơn)${sampleIds(invTotalMismatch)}`
    );
  }

  const invPaidMismatch = await tx.$queryRaw(Prisma.sql`
    SELECT i."id"
    FROM "Invoice" i
    LEFT JOIN (
      SELECT
        p."invoiceId",
        (COALESCE(SUM(p."amount"), 0) - COALESCE(SUM(COALESCE(rv."revSum", 0)), 0))::numeric(18,2) AS "netPaid"
      FROM "Payment" p
      LEFT JOIN (
        SELECT "paymentId", SUM("amount")::numeric(18,2) AS "revSum"
        FROM "PaymentReversal"
        WHERE "status" = 'POSTED'
        GROUP BY "paymentId"
      ) rv ON rv."paymentId" = p."id"
      GROUP BY p."invoiceId"
    ) net ON net."invoiceId" = i."id"
    WHERE i."paidAmount"::numeric(18,2) <> COALESCE(net."netPaid", 0)::numeric(18,2)
    LIMIT 10
  `);
  finDetails.invoicePaidAmountMismatches = Array.isArray(invPaidMismatch) ? invPaidMismatch.length : 0;
  if (finDetails.invoicePaidAmountMismatches > 0) {
    finErrors.push(
      `Invoice.paidAmount lệch SUM(Payment) - SUM(PaymentReversal POSTED) (${finDetails.invoicePaidAmountMismatches}+ hóa đơn)${sampleIds(invPaidMismatch)}`
    );
  }

  const overReversedPayments = await tx.$queryRaw(Prisma.sql`
    SELECT p."id"
    FROM "Payment" p
    INNER JOIN (
      SELECT "paymentId", SUM("amount")::numeric(18,2) AS "revSum"
      FROM "PaymentReversal"
      WHERE "status" = 'POSTED'
      GROUP BY "paymentId"
    ) rv ON rv."paymentId" = p."id"
    WHERE rv."revSum" > p."amount"::numeric(18,2)
    LIMIT 10
  `);
  finDetails.overReversedPayments = Array.isArray(overReversedPayments) ? overReversedPayments.length : 0;
  if (finDetails.overReversedPayments > 0) {
    finErrors.push(
      `Payment có tổng PaymentReversal POSTED vượt số tiền gốc (${finDetails.overReversedPayments}+ giao dịch)${sampleIds(overReversedPayments)}`
    );
  }

  const dupBudgets = await tx.$queryRaw(Prisma.sql`
    SELECT MIN("id") AS "id"
    FROM "Budget"
    GROUP BY "fiscalYear", "period", ${canonicalCategorySql()}
    HAVING COUNT(*) > 1
    LIMIT 10
  `);
  finDetails.duplicateCanonicalBudgets = Array.isArray(dupBudgets) ? dupBudgets.length : 0;
  if (finDetails.duplicateCanonicalBudgets > 0) {
    finErrors.push(
      `Budget trùng phạm vi (fiscalYear, period, canonicalCategory) (${finDetails.duplicateCanonicalBudgets}+ nhóm)${sampleIds(dupBudgets)}`
    );
  }

  const badExpenses = await tx.$queryRaw(Prisma.sql`
    SELECT "id"
    FROM "ExpenseVoucher"
    WHERE "period" !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
       OR "amount" <= 0
       OR ("status" IN ('APPROVED', 'PAID') AND "approvedById" IS NULL)
       OR ("status" = 'PAID' AND ("paidById" IS NULL OR "paidAt" IS NULL))
    LIMIT 10
  `);
  finDetails.invalidExpenseVouchers = Array.isArray(badExpenses) ? badExpenses.length : 0;
  if (finDetails.invalidExpenseVouchers > 0) {
    finErrors.push(
      `ExpenseVoucher vi phạm kỳ/số tiền/trạng thái phê duyệt (${finDetails.invalidExpenseVouchers}+ phiếu)${sampleIds(badExpenses)}`
    );
  }

  const badPeriods = await tx.$queryRaw(Prisma.sql`
    SELECT "period" AS "id"
    FROM "AccountingPeriod"
    WHERE "period" !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
       OR ("status" IN ('LOCKED', 'CLOSED') AND "lockedAt" IS NULL)
       OR ("status" = 'OPEN' AND "unlockedAt" IS NULL AND "lockedAt" IS NOT NULL)
    LIMIT 10
  `);
  finDetails.invalidAccountingPeriods = Array.isArray(badPeriods) ? badPeriods.length : 0;
  if (finDetails.invalidAccountingPeriods > 0) {
    finErrors.push(
      `AccountingPeriod có trạng thái/dấu thời gian mâu thuẫn (${finDetails.invalidAccountingPeriods}+ kỳ)${sampleIds(badPeriods)}`
    );
  }

  const badExportJobs = await tx.$queryRaw(Prisma.sql`
    SELECT "id"
    FROM "ReportExportJob"
    WHERE "attemptCount" < 0
       OR "attemptCount" > "maxAttempts"
       OR ("status" = 'COMPLETED' AND ("completedAt" IS NULL OR "leaseOwnerId" IS NOT NULL OR "leaseExpiresAt" IS NOT NULL))
       OR ("status" IN ('PENDING', 'FAILED', 'EXPIRED') AND ("leaseOwnerId" IS NOT NULL OR "leaseExpiresAt" IS NOT NULL))
       OR ("status" = 'RUNNING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= NOW())
    LIMIT 10
  `);
  finDetails.invalidReportExportJobs = Array.isArray(badExportJobs) ? badExportJobs.length : 0;
  if (finDetails.invalidReportExportJobs > 0) {
    finErrors.push(
      `ReportExportJob có trạng thái hoặc lease bất hợp lệ (${finDetails.invalidReportExportJobs}+ job)${sampleIds(badExportJobs)}`
    );
  }

  const financeCheck: CheckResult = {
    name: PERSISTED_DB_CHECK_NAMES[0],
    passed: finErrors.length === 0,
    message:
      finErrors.length === 0
        ? 'Toàn bộ bất biến tài chính PostgreSQL (InvoiceLineItem, PaymentReversal, Budget, ExpenseVoucher, AccountingPeriod, ReportExportJob) hợp lệ.'
        : `Phát hiện ${finErrors.length} nhóm vi phạm bất biến tài chính trên database.`,
    violationsCount: finErrors.length,
    errors: finErrors,
    details: finDetails,
  };

  // -----------------------------------------------------------------------
  // CHECK 10: Vendor & Contract Integrity
  // -----------------------------------------------------------------------
  const vcErrors: string[] = [];
  const vcDetails: Record<string, number> = {};

  const badContracts = await tx.$queryRaw(Prisma.sql`
    SELECT "id"
    FROM "Contract"
    WHERE "startDate" > "endDate" OR "contractValue" < 0
    LIMIT 10
  `);
  vcDetails.invalidContracts = Array.isArray(badContracts) ? badContracts.length : 0;
  if (vcDetails.invalidContracts > 0) {
    vcErrors.push(
      `Contract có startDate > endDate hoặc contractValue < 0 (${vcDetails.invalidContracts}+ hợp đồng)${sampleIds(badContracts)}`
    );
  }

  const vendorMismatches = await tx.$queryRaw(Prisma.sql`
    SELECT e."id"
    FROM "ExpenseVoucher" e
    INNER JOIN "Contract" c ON c."id" = e."contractId"
    WHERE e."vendorId" IS NOT NULL AND e."vendorId" <> c."vendorId"
    LIMIT 10
  `);
  vcDetails.expenseVendorContractMismatches = Array.isArray(vendorMismatches) ? vendorMismatches.length : 0;
  if (vcDetails.expenseVendorContractMismatches > 0) {
    vcErrors.push(
      `ExpenseVoucher.vendorId không khớp Contract.vendorId (${vcDetails.expenseVendorContractMismatches}+ phiếu)${sampleIds(vendorMismatches)}`
    );
  }

  const orphanContractVendor = await tx.$queryRaw(Prisma.sql`
    SELECT c."id"
    FROM "Contract" c
    LEFT JOIN "Vendor" v ON v."id" = c."vendorId"
    WHERE v."id" IS NULL
    LIMIT 10
  `);
  const orphanAssetVendor = await tx.$queryRaw(Prisma.sql`
    SELECT a."id"
    FROM "Asset" a
    LEFT JOIN "Vendor" v ON v."id" = a."vendorId"
    WHERE a."vendorId" IS NOT NULL AND v."id" IS NULL
    LIMIT 10
  `);
  const orphanExpenseVendor = await tx.$queryRaw(Prisma.sql`
    SELECT e."id"
    FROM "ExpenseVoucher" e
    LEFT JOIN "Vendor" v ON v."id" = e."vendorId"
    WHERE e."vendorId" IS NOT NULL AND v."id" IS NULL
    LIMIT 10
  `);
  const orphanExpenseContract = await tx.$queryRaw(Prisma.sql`
    SELECT e."id"
    FROM "ExpenseVoucher" e
    LEFT JOIN "Contract" c ON c."id" = e."contractId"
    WHERE e."contractId" IS NOT NULL AND c."id" IS NULL
    LIMIT 10
  `);
  vcDetails.orphanVendorContractRefs =
    (Array.isArray(orphanContractVendor) ? orphanContractVendor.length : 0) +
    (Array.isArray(orphanAssetVendor) ? orphanAssetVendor.length : 0) +
    (Array.isArray(orphanExpenseVendor) ? orphanExpenseVendor.length : 0) +
    (Array.isArray(orphanExpenseContract) ? orphanExpenseContract.length : 0);
  if (vcDetails.orphanVendorContractRefs > 0) {
    vcErrors.push(
      `Phát hiện tham chiếu khóa ngoại Vendor/Contract mồ côi (${vcDetails.orphanVendorContractRefs}+ bản ghi).`
    );
  }

  const vendorContractCheck: CheckResult = {
    name: PERSISTED_DB_CHECK_NAMES[1],
    passed: vcErrors.length === 0,
    message:
      vcErrors.length === 0
        ? 'Liên kết Vendor, Contract, Asset và ExpenseVoucher hợp lệ.'
        : `Phát hiện ${vcErrors.length} nhóm vi phạm toàn vẹn Vendor/Contract.`,
    violationsCount: vcErrors.length,
    errors: vcErrors,
    details: vcDetails,
  };

  // -----------------------------------------------------------------------
  // CHECK 11: Operations & Orphan Foreign Keys
  // -----------------------------------------------------------------------
  const opsErrors: string[] = [];
  const opsDetails: Record<string, number> = {};

  const badInventory = await tx.$queryRaw(Prisma.sql`
    SELECT "id"
    FROM "InventoryItem"
    WHERE "quantityOnHand" < 0 OR "minimumStock" < 0
    LIMIT 10
  `);
  opsDetails.negativeInventoryItems = Array.isArray(badInventory) ? badInventory.length : 0;
  if (opsDetails.negativeInventoryItems > 0) {
    opsErrors.push(
      `InventoryItem có tồn kho hoặc tồn tối thiểu âm (${opsDetails.negativeInventoryItems}+ vật tư)${sampleIds(badInventory)}`
    );
  }

  const badStockTx = await tx.$queryRaw(Prisma.sql`
    SELECT st."id"
    FROM "StockTransaction" st
    LEFT JOIN "InventoryItem" ii ON ii."id" = st."inventoryItemId"
    LEFT JOIN "WorkOrder" wo ON wo."id" = st."workOrderId"
    LEFT JOIN "Vendor" v ON v."id" = st."vendorId"
    WHERE st."quantity" <= 0
       OR st."quantityAfter" < 0
       OR ii."id" IS NULL
       OR (st."workOrderId" IS NOT NULL AND wo."id" IS NULL)
       OR (st."vendorId" IS NOT NULL AND v."id" IS NULL)
    LIMIT 10
  `);
  opsDetails.invalidStockTransactions = Array.isArray(badStockTx) ? badStockTx.length : 0;
  if (opsDetails.invalidStockTransactions > 0) {
    opsErrors.push(
      `StockTransaction vi phạm số lượng hoặc khóa ngoại mồ côi (${opsDetails.invalidStockTransactions}+ giao dịch)${sampleIds(badStockTx)}`
    );
  }

  const orphanOpsRefs = await tx.$queryRaw(Prisma.sql`
    SELECT COUNT(*)::int AS "cnt"
    FROM (
      SELECT wo."id" FROM "WorkOrder" wo LEFT JOIN "Asset" a ON a."id" = wo."assetId" WHERE a."id" IS NULL
      UNION ALL
      SELECT mr."id" FROM "PreventiveMaintenanceRun" mr LEFT JOIN "PreventiveMaintenancePlan" mp ON mp."id" = mr."planId" WHERE mp."id" IS NULL
      UNION ALL
      SELECT mr."id" FROM "PreventiveMaintenanceRun" mr LEFT JOIN "Asset" a ON a."id" = mr."assetId" WHERE a."id" IS NULL
      UNION ALL
      SELECT mr."id" FROM "PreventiveMaintenanceRun" mr LEFT JOIN "WorkOrder" wo ON wo."id" = mr."workOrderId" WHERE mr."workOrderId" IS NOT NULL AND wo."id" IS NULL
      UNION ALL
      SELECT ia."id" FROM "InvoiceAdjustment" ia LEFT JOIN "Invoice" i ON i."id" = ia."invoiceId" WHERE i."id" IS NULL
      UNION ALL
      SELECT pr."id" FROM "PaymentReversal" pr LEFT JOIN "Payment" p ON p."id" = pr."paymentId" WHERE p."id" IS NULL
    ) orphans
  `);
  opsDetails.orphanOperationalRefs = toCount(Array.isArray(orphanOpsRefs) ? orphanOpsRefs[0]?.cnt : 0);
  if (opsDetails.orphanOperationalRefs > 0) {
    opsErrors.push(
      `Phát hiện ${opsDetails.orphanOperationalRefs} tham chiếu mồ côi trên WorkOrder/Maintenance/Adjustment/Reversal.`
    );
  }

  const opsCheck: CheckResult = {
    name: PERSISTED_DB_CHECK_NAMES[2],
    passed: opsErrors.length === 0,
    message:
      opsErrors.length === 0
        ? 'Các bất biến vận hành (Asset, Maintenance, WorkOrder, Inventory, StockTransaction) và khóa ngoại hợp lệ.'
        : `Phát hiện ${opsErrors.length} nhóm vi phạm toàn vẹn dữ liệu vận hành.`,
    violationsCount: opsErrors.length,
    errors: opsErrors,
    details: opsDetails,
  };

  // -----------------------------------------------------------------------
  // CHECK 12: Financial AuditLog Coverage
  // -----------------------------------------------------------------------
  const auditErrors: string[] = [];
  const auditDetails: Record<string, number> = {};

  const missingBudAudits = await tx.$queryRaw(Prisma.sql`
    SELECT b."id"
    FROM "Budget" b
    WHERE b."status" = 'APPROVED'
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" al
        WHERE al."entityType" = 'Budget'
          AND al."entityId" = b."id"::text
          AND al."action" = 'BUDGET_APPROVED'
      )
    LIMIT 10
  `);
  auditDetails.missingBudgetApprovalAudits = Array.isArray(missingBudAudits) ? missingBudAudits.length : 0;
  if (auditDetails.missingBudgetApprovalAudits > 0) {
    auditErrors.push(
      `Budget APPROVED thiếu AuditLog BUDGET_APPROVED (${auditDetails.missingBudgetApprovalAudits}+ bản ghi)${sampleIds(missingBudAudits)}`
    );
  }

  const missingExpAudits = await tx.$queryRaw(Prisma.sql`
    SELECT e."id"
    FROM "ExpenseVoucher" e
    WHERE e."status" IN ('APPROVED', 'PAID', 'VOIDED')
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" al
        WHERE al."entityType" = 'ExpenseVoucher'
          AND al."entityId" = e."id"::text
          AND al."action" IN ('EXPENSE_VOUCHER_APPROVED', 'EXPENSE_VOUCHER_PAID', 'EXPENSE_VOUCHER_VOIDED')
      )
    LIMIT 10
  `);
  auditDetails.missingExpenseDecisionAudits = Array.isArray(missingExpAudits) ? missingExpAudits.length : 0;
  if (auditDetails.missingExpenseDecisionAudits > 0) {
    auditErrors.push(
      `ExpenseVoucher APPROVED/PAID/VOIDED thiếu AuditLog quyết định (${auditDetails.missingExpenseDecisionAudits}+ phiếu)${sampleIds(missingExpAudits)}`
    );
  }

  const missingAdjAudits = await tx.$queryRaw(Prisma.sql`
    SELECT ia."id"
    FROM "InvoiceAdjustment" ia
    WHERE ia."status" = 'POSTED'
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" al
        WHERE al."entityType" = 'InvoiceAdjustment'
          AND al."entityId" = ia."id"::text
          AND al."action" = 'INVOICE_ADJUSTMENT_POSTED'
      )
    LIMIT 10
  `);
  auditDetails.missingAdjustmentAudits = Array.isArray(missingAdjAudits) ? missingAdjAudits.length : 0;
  if (auditDetails.missingAdjustmentAudits > 0) {
    auditErrors.push(
      `InvoiceAdjustment POSTED thiếu AuditLog INVOICE_ADJUSTMENT_POSTED (${auditDetails.missingAdjustmentAudits}+ phiếu)${sampleIds(missingAdjAudits)}`
    );
  }

  const missingRevAudits = await tx.$queryRaw(Prisma.sql`
    SELECT pr."id"
    FROM "PaymentReversal" pr
    WHERE pr."status" = 'POSTED'
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" al
        WHERE al."entityType" = 'PaymentReversal'
          AND al."entityId" = pr."id"::text
          AND al."action" = 'PAYMENT_REVERSAL_POSTED'
      )
    LIMIT 10
  `);
  auditDetails.missingReversalAudits = Array.isArray(missingRevAudits) ? missingRevAudits.length : 0;
  if (auditDetails.missingReversalAudits > 0) {
    auditErrors.push(
      `PaymentReversal POSTED thiếu AuditLog PAYMENT_REVERSAL_POSTED (${auditDetails.missingReversalAudits}+ phiếu)${sampleIds(missingRevAudits)}`
    );
  }

  const missingPeriodAudits = await tx.$queryRaw(Prisma.sql`
    SELECT ap."period" AS "id"
    FROM "AccountingPeriod" ap
    WHERE ap."status" IN ('LOCKED', 'CLOSED')
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" al
        WHERE al."entityType" = 'AccountingPeriod'
          AND al."entityId" = ap."period"
          AND al."action" IN ('ACCOUNTING_PERIOD_LOCKED', 'ACCOUNTING_PERIOD_CLOSED')
      )
    LIMIT 10
  `);
  auditDetails.missingPeriodAudits = Array.isArray(missingPeriodAudits) ? missingPeriodAudits.length : 0;
  if (auditDetails.missingPeriodAudits > 0) {
    auditErrors.push(
      `AccountingPeriod LOCKED/CLOSED thiếu AuditLog (${auditDetails.missingPeriodAudits}+ kỳ)${sampleIds(missingPeriodAudits)}`
    );
  }

  const auditCoverageCheck: CheckResult = {
    name: PERSISTED_DB_CHECK_NAMES[3],
    passed: auditErrors.length === 0,
    message:
      auditErrors.length === 0
        ? 'Các quyết định tài chính đã commit đều có bản ghi AuditLog tương ứng.'
        : `Phát hiện ${auditErrors.length} nhóm quyết định tài chính thiếu AuditLog.`,
    violationsCount: auditErrors.length,
    errors: auditErrors,
    details: auditDetails,
  };

  return {
    persistedModelCounts,
    results: [financeCheck, vendorContractCheck, opsCheck, auditCoverageCheck],
  };
}
