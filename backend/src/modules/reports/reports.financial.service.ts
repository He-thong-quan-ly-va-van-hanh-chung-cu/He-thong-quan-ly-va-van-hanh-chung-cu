// =========================================================================
// DỊCH VỤ BÁO CÁO TÀI CHÍNH & TUỔI NỢ (PROMPT 9/10)
//   - Aggregation trực tiếp trên PostgreSQL + Prisma.Decimal chính xác
//   - Loại bỏ tuyệt đối DRAFT / PENDING_APPROVAL / VOIDED khỏi doanh thu & công nợ đã phát hành
//   - Trừ PaymentReversal (status=POSTED) khỏi dòng tiền thực thu (không cộng Payment đã đảo)
//   - Debt aging tuân thủ chính xác historical cutoffDate
// =========================================================================

import {
  BudgetStatus,
  ExpenseVoucherStatus,
  InvoiceWorkflowStatus,
  PaymentReversalStatus,
  Prisma,
} from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { getOrCreateBuildingConfig } from '../settings/settings.service';
import { hasRequestPermission } from '../../common/middleware/auth';
import {
  ParsedReportFilters,
  periodBoundsUtc,
  resolveReportDateBoundsForTimezone,
  serializeAppliedFilters,
} from './reports.validator';
import {
  dateToPeriod,
  DEFAULT_BUILDING_TIMEZONE,
  isValidIanaTimezone,
} from '../finance/finance.policy';
import {
  canonicalCategorySql,
  getApprovedMonthlyPeriodsMapTx,
  normalizeBudgetCategory,
} from '../finance/budget-scope.util';
import { withReportSnapshotTx, WithReportSnapshotOptions } from './reports.snapshot.util';

const ZERO = new Prisma.Decimal('0.00');
const DAY_MS = 24 * 60 * 60 * 1000;

function toDec(val: Prisma.Decimal.Value | null | undefined): Prisma.Decimal {
  if (val === null || val === undefined) return ZERO;
  return new Prisma.Decimal(val);
}

function fmt(val: Prisma.Decimal): string {
  return val.toFixed(2);
}

export function resolveInvoiceDueDate(invoice: { dueDate: Date | null; month: string }): Date {
  if (invoice.dueDate) return new Date(invoice.dueDate);
  const { end } = periodBoundsUtc(invoice.month);
  return end;
}

export function computeDebtAgingBucket(
  dueDate: Date,
  cutoffDate: Date
): 'notDue' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90' {
  const dueStart = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
  const cutStart = Date.UTC(cutoffDate.getUTCFullYear(), cutoffDate.getUTCMonth(), cutoffDate.getUTCDate());
  const overdueDays = Math.floor((cutStart - dueStart) / DAY_MS);
  if (overdueDays <= 0) return 'notDue';
  if (overdueDays <= 30) return 'd1_30';
  if (overdueDays <= 60) return 'd31_60';
  if (overdueDays <= 90) return 'd61_90';
  return 'over90';
}

function buildPeriodConstraint(
  filters: ParsedReportFilters,
  timezone: string = DEFAULT_BUILDING_TIMEZONE,
  effectiveFrom: Date | null = filters.from,
  effectiveTo: Date | null = filters.to
): Prisma.StringFilter | string | undefined {
  if (filters.period) return filters.period;
  if (filters.month) return filters.month;
  if (effectiveFrom && effectiveTo) {
    const startP = dateToPeriod(effectiveFrom, timezone);
    const endP = dateToPeriod(effectiveTo, timezone);
    return { gte: startP, lte: endP };
  }
  if (filters.year !== null) {
    return { startsWith: `${filters.year}-` };
  }
  return undefined;
}

export function computeCollectionRatePercent(netCollected: Prisma.Decimal, totalReceivable: Prisma.Decimal): string {
  if (totalReceivable.lte(0)) return '0.00';
  const clamped = netCollected.lt(0) ? ZERO : netCollected;
  return clamped.mul(100).div(totalReceivable).toFixed(2);
}

/**
 * Báo cáo tài chính tổng hợp: Accrual (hóa đơn ISSUED) & Cash (Payment - POSTED PaymentReversal)
 * Toàn bộ truy vấn chạy trên cùng một PostgreSQL REPEATABLE READ snapshot transaction.
 */
export async function getFinancialReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const cfg = await getOrCreateBuildingConfig(tx).catch(() => ({ timezone: DEFAULT_BUILDING_TIMEZONE }));
  const rawTimezone = (cfg as any)?.timezone;
  const timezone = isValidIanaTimezone(rawTimezone) ? rawTimezone.trim() : DEFAULT_BUILDING_TIMEZONE;

  const { from: effectiveFrom, to: effectiveTo } = resolveReportDateBoundsForTimezone(filters, timezone);
  const periodFilter = buildPeriodConstraint(filters, timezone, effectiveFrom, effectiveTo);
  const dateFilter: Prisma.DateTimeFilter | undefined =
    effectiveFrom || effectiveTo
      ? {
          ...(effectiveFrom ? { gte: effectiveFrom } : {}),
          ...(effectiveTo ? { lte: effectiveTo } : {}),
        }
      : undefined;

  const issuedInvoiceWhere: Prisma.InvoiceWhereInput = {
    workflowStatus: InvoiceWorkflowStatus.ISSUED,
    ...(periodFilter ? { month: periodFilter } : {}),
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
  };

  const excludedInvoiceWhere: Prisma.InvoiceWhereInput = {
    workflowStatus: { in: [InvoiceWorkflowStatus.DRAFT, InvoiceWorkflowStatus.PENDING_APPROVAL, InvoiceWorkflowStatus.VOIDED] },
    ...(periodFilter ? { month: periodFilter } : {}),
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
  };

  const paymentWhere: Prisma.PaymentWhereInput = {
    invoice: {
      workflowStatus: InvoiceWorkflowStatus.ISSUED,
      ...(filters.roomId ? { roomId: filters.roomId } : {}),
    },
    ...(dateFilter ? { paidAt: dateFilter } : {}),
  };

  const postedReversalWhere: Prisma.PaymentReversalWhereInput = {
    status: PaymentReversalStatus.POSTED,
    payment: {
      invoice: {
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        ...(filters.roomId ? { roomId: filters.roomId } : {}),
      },
    },
    ...(dateFilter ? { postedAt: dateFilter } : {}),
  };

  const canonicalCategory = filters.category
    ? normalizeBudgetCategory(filters.category) || null
    : null;
  const hasRawSql = typeof tx.$queryRaw === 'function';

  let expenseCategoryFilter: string | Prisma.StringFilter | undefined = canonicalCategory ?? undefined;
  let budgetCategoryFilter: string | Prisma.StringFilter | undefined = canonicalCategory ?? undefined;
  if (canonicalCategory && hasRawSql) {
    const [rawExpCats, rawBudCats] = await Promise.all([
      tx.$queryRaw(Prisma.sql`
        SELECT DISTINCT "category"
        FROM "ExpenseVoucher"
        WHERE ${canonicalCategorySql()} = ${canonicalCategory}
      `),
      tx.$queryRaw(Prisma.sql`
        SELECT DISTINCT "category"
        FROM "Budget"
        WHERE ${canonicalCategorySql()} = ${canonicalCategory}
      `),
    ]);
    if (Array.isArray(rawExpCats) && rawExpCats.every((r: any) => typeof r?.category === 'string')) {
      const vals = rawExpCats.map((r: any) => r.category as string);
      expenseCategoryFilter = vals.length > 0 ? { in: vals } : canonicalCategory;
    }
    if (Array.isArray(rawBudCats) && rawBudCats.every((r: any) => typeof r?.category === 'string')) {
      const vals = rawBudCats.map((r: any) => r.category as string);
      budgetCategoryFilter = vals.length > 0 ? { in: vals } : canonicalCategory;
    }
  }

  const expenseWhere: Prisma.ExpenseVoucherWhereInput = {
    ...(periodFilter ? { period: periodFilter } : {}),
    ...(expenseCategoryFilter !== undefined ? { category: expenseCategoryFilter } : {}),
    ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
  };

  const effectiveBudgetYear =
    filters.year !== null
      ? filters.year
      : typeof periodFilter === 'string' && /^\d{4}-\d{2}$/.test(periodFilter)
        ? Number(periodFilter.slice(0, 4))
        : null;

  const budgetWhere: Prisma.BudgetWhereInput = {
    status: BudgetStatus.APPROVED,
    ...(effectiveBudgetYear !== null ? { fiscalYear: effectiveBudgetYear } : {}),
    ...(periodFilter && typeof periodFilter === 'string' ? { period: { in: [periodFilter, 'ANNUAL'] } } : {}),
    ...(budgetCategoryFilter !== undefined ? { category: budgetCategoryFilter } : {}),
  };

  const monthlyPaymentConds: Prisma.Sql[] = [Prisma.sql`i."workflowStatus" = 'ISSUED'`];
  if (filters.roomId) monthlyPaymentConds.push(Prisma.sql`i."roomId" = ${filters.roomId}`);
  if (effectiveFrom) monthlyPaymentConds.push(Prisma.sql`p."paidAt" >= ${effectiveFrom}`);
  if (effectiveTo) monthlyPaymentConds.push(Prisma.sql`p."paidAt" <= ${effectiveTo}`);

  const monthlyRevConds: Prisma.Sql[] = [
    Prisma.sql`pr."status" = 'POSTED'`,
    Prisma.sql`pr."postedAt" IS NOT NULL`,
    Prisma.sql`i."workflowStatus" = 'ISSUED'`,
  ];
  if (filters.roomId) monthlyRevConds.push(Prisma.sql`i."roomId" = ${filters.roomId}`);
  if (effectiveFrom) monthlyRevConds.push(Prisma.sql`pr."postedAt" >= ${effectiveFrom}`);
  if (effectiveTo) monthlyRevConds.push(Prisma.sql`pr."postedAt" <= ${effectiveTo}`);

  const budgetExpenseConds: Prisma.Sql[] = [
    Prisma.sql`"status"::text IN ('APPROVED', 'PAID')`,
  ];
  if (typeof periodFilter === 'string') {
    budgetExpenseConds.push(Prisma.sql`"period" = ${periodFilter}`);
  } else if (periodFilter && typeof periodFilter === 'object') {
    if (periodFilter.gte) budgetExpenseConds.push(Prisma.sql`"period" >= ${periodFilter.gte}`);
    if (periodFilter.lte) budgetExpenseConds.push(Prisma.sql`"period" <= ${periodFilter.lte}`);
    if (periodFilter.startsWith) {
      budgetExpenseConds.push(Prisma.sql`"period" LIKE ${`${periodFilter.startsWith}%`}`);
    }
  }
  if (canonicalCategory) {
    budgetExpenseConds.push(Prisma.sql`${canonicalCategorySql()} = ${canonicalCategory}`);
  }
  if (filters.vendorId) {
    budgetExpenseConds.push(Prisma.sql`"vendorId" = ${filters.vendorId}`);
  }

  // NOTE: Sequential inside a single PostgreSQL interactive transaction is required
  // because pg/Prisma runs one query at a time per transaction connection anyway,
  // and ensures deterministic error handling without aborting sibling queries prematurely.
  const invoiceAgg = await tx.invoice.aggregate({
    where: issuedInvoiceWhere,
    _count: { id: true },
    _sum: {
      managementFee: true,
      parkingFee: true,
      waterFee: true,
      electricFee: true,
      repairFee: true,
      otherFee: true,
      adjustmentTotal: true,
      totalAmount: true,
      paidAmount: true,
    },
  });
  const excludedByWorkflow = await tx.invoice.groupBy({
    by: ['workflowStatus'],
    where: excludedInvoiceWhere,
    _count: { id: true },
    _sum: { totalAmount: true },
  });
  const lineItemsByCat = await tx.invoiceLineItem.groupBy({
    by: ['category'],
    where: { invoice: issuedInvoiceWhere },
    _count: { id: true },
    _sum: { lineTotal: true },
  });
  const paymentAgg = await tx.payment.aggregate({
    where: paymentWhere,
    _count: { id: true },
    _sum: { amount: true },
  });
  const paymentByMethod = await tx.payment.groupBy({
    by: ['paymentMethod'],
    where: paymentWhere,
    _count: { id: true },
    _sum: { amount: true },
  });
  const postedRevAgg = await tx.paymentReversal.aggregate({
    where: postedReversalWhere,
    _count: { id: true },
    _sum: { amount: true },
  });
  const reversalsByStatus = await tx.paymentReversal.groupBy({
    by: ['status'],
    where: {
      ...(dateFilter ? { createdAt: dateFilter } : {}),
      ...(filters.roomId ? { payment: { invoice: { roomId: filters.roomId } } } : {}),
    },
    _count: { id: true },
    _sum: { amount: true },
  });
  const expenseByStatus = await tx.expenseVoucher.groupBy({
    by: ['status'],
    where: expenseWhere,
    _count: { id: true },
    _sum: { amount: true },
  });
  const expenseByCategory = await tx.expenseVoucher.groupBy({
    by: ['category', 'status'],
    where: {
      ...expenseWhere,
      status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
    },
    _count: { id: true },
    _sum: { amount: true },
  });
  const expenseByCategoryPeriodStatus = hasRawSql
    ? await tx.$queryRaw(Prisma.sql`
        SELECT
          ${canonicalCategorySql()} AS "canonicalCategory",
          "period",
          "status"::text AS "status",
          COALESCE(SUM("amount"), 0)::numeric(18,2)::text AS "total"
        FROM "ExpenseVoucher"
        WHERE ${Prisma.join(budgetExpenseConds, ' AND ')}
        GROUP BY 1, 2, 3
      `)
    : await tx.expenseVoucher.groupBy({
        by: ['category', 'period', 'status'],
        where: {
          ...expenseWhere,
          status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
        },
        _sum: { amount: true },
      });
  const budgets = await tx.budget.findMany({
    where: budgetWhere,
    select: {
      id: true,
      fiscalYear: true,
      period: true,
      category: true,
      allocatedAmount: true,
      approvedAmount: true,
    },
    orderBy: [{ fiscalYear: 'desc' }, { period: 'asc' }, { category: 'asc' }],
  });
  const annualFiscalYears = (budgets || [])
    .filter((b: any) => b.period === 'ANNUAL')
    .map((b: any) => Number(b.fiscalYear));
  const approvedMonthlyPeriodsMap = await getApprovedMonthlyPeriodsMapTx(tx, annualFiscalYears);
  const monthlyInvoices = await tx.invoice.groupBy({
    by: ['month'],
    where: issuedInvoiceWhere,
    _sum: { totalAmount: true, paidAmount: true },
    _count: { id: true },
  });
  const monthlyExpenses = await tx.expenseVoucher.groupBy({
    by: ['period', 'status'],
    where: {
      ...expenseWhere,
      status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
    },
    _sum: { amount: true },
  });
  // Payment.paidAt & PaymentReversal.postedAt are PostgreSQL `timestamp without time zone`
  // storing UTC wall timestamps written by Prisma. Convert UTC -> BuildingConfig.timezone safely via bound param.
  const monthlyPayments = hasRawSql
    ? await tx.$queryRaw(Prisma.sql`
        SELECT to_char((p."paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM') AS "month",
               COALESCE(SUM(p."amount"), 0)::numeric(18,2)::text AS "total"
        FROM "Payment" p
        INNER JOIN "Invoice" i ON i."id" = p."invoiceId"
        WHERE ${Prisma.join(monthlyPaymentConds, ' AND ')}
        GROUP BY 1
        ORDER BY 1 ASC
      `)
    : await tx.payment.findMany({
        where: paymentWhere,
        select: { paidAt: true, amount: true },
      });
  const monthlyReversals = hasRawSql
    ? await tx.$queryRaw(Prisma.sql`
        SELECT to_char((pr."postedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone}, 'YYYY-MM') AS "month",
               COALESCE(SUM(pr."amount"), 0)::numeric(18,2)::text AS "total"
        FROM "PaymentReversal" pr
        INNER JOIN "Payment" p ON p."id" = pr."paymentId"
        INNER JOIN "Invoice" i ON i."id" = p."invoiceId"
        WHERE ${Prisma.join(monthlyRevConds, ' AND ')}
        GROUP BY 1
        ORDER BY 1 ASC
      `)
    : await tx.paymentReversal.findMany({
        where: postedReversalWhere,
        select: { postedAt: true, amount: true },
      });

  const totalReceivable = toDec(invoiceAgg?._sum?.totalAmount);
  const accrualPaidAmount = toDec(invoiceAgg?._sum?.paidAmount);
  const outstandingDebt = totalReceivable.minus(accrualPaidAmount).lt(0)
    ? ZERO
    : totalReceivable.minus(accrualPaidAmount);

  const grossPayments = toDec(paymentAgg?._sum?.amount);
  const postedReversalsTotal = toDec(postedRevAgg?._sum?.amount);
  const netCashCollected = grossPayments.minus(postedReversalsTotal);

  let paidExpenseTotal = ZERO;
  let committedExpenseTotal = ZERO;
  let pendingAdminExpenseCount = 0;
  let pendingExpenseCount = 0;
  for (const row of expenseByStatus || []) {
    const amt = toDec(row._sum?.amount);
    if (row.status === ExpenseVoucherStatus.PAID) {
      paidExpenseTotal = paidExpenseTotal.plus(amt);
      committedExpenseTotal = committedExpenseTotal.plus(amt);
    } else if (row.status === ExpenseVoucherStatus.APPROVED) {
      committedExpenseTotal = committedExpenseTotal.plus(amt);
    } else if (
      row.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL ||
      row.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL
    ) {
      pendingAdminExpenseCount += row._count?.id || 0;
      pendingExpenseCount += row._count?.id || 0;
    } else if (row.status === ExpenseVoucherStatus.PENDING_APPROVAL) {
      pendingExpenseCount += row._count?.id || 0;
    }
  }

  // Doanh thu theo loại phí: ưu tiên InvoiceLineItem (nguồn có thẩm quyền, không tính trùng);
  // bổ sung phần legacy nếu hóa đơn ISSUED không có line items.
  const lineRevenueMap = new Map<string, Prisma.Decimal>();
  let lineItemsSum = ZERO;
  for (const row of lineItemsByCat || []) {
    const amt = toDec(row._sum?.lineTotal);
    lineRevenueMap.set(row.category, (lineRevenueMap.get(row.category) || ZERO).plus(amt));
    lineItemsSum = lineItemsSum.plus(amt);
  }
  const useSummaryFallback = lineItemsSum.eq(0) && totalReceivable.gt(0);
  const revenueByFeeType = {
    managementFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.managementFee) : (lineRevenueMap.get('MANAGEMENT') || ZERO)),
    parkingFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.parkingFee) : (lineRevenueMap.get('PARKING') || ZERO)),
    waterFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.waterFee) : (lineRevenueMap.get('WATER') || ZERO)),
    electricFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.electricFee) : (lineRevenueMap.get('ELECTRIC') || ZERO)),
    repairFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.repairFee) : (lineRevenueMap.get('REPAIR') || ZERO)),
    otherFee: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.otherFee) : (lineRevenueMap.get('OTHER') || ZERO)),
    adjustmentTotal: fmt(useSummaryFallback ? toDec(invoiceAgg?._sum?.adjustmentTotal) : (lineRevenueMap.get('ADJUSTMENT') || ZERO)),
    source: useSummaryFallback ? 'INVOICE_SUMMARY_FALLBACK' : 'INVOICE_LINE_ITEMS',
  };

  // Expense by category & Budget vs Actual (canonical category matching for legacy rows)
  const expCatMap = new Map<string, { approved: Prisma.Decimal; paid: Prisma.Decimal; count: number }>();
  for (const row of expenseByCategory || []) {
    const canonCat = normalizeBudgetCategory(row.category);
    const entry = expCatMap.get(canonCat) || { approved: ZERO, paid: ZERO, count: 0 };
    const amt = toDec(row._sum?.amount);
    if (row.status === ExpenseVoucherStatus.PAID) entry.paid = entry.paid.plus(amt);
    else entry.approved = entry.approved.plus(amt);
    entry.count += row._count?.id || 0;
    expCatMap.set(canonCat, entry);
  }
  const expenseCategories = Array.from(expCatMap.entries()).map(([category, v]) => ({
    category,
    approvedAmount: fmt(v.approved),
    paidAmount: fmt(v.paid),
    committedAmount: fmt(v.approved.plus(v.paid)),
    voucherCount: v.count,
  }));

  // Scoped expense aggregation for Budget vs Actual (NO double-counting between ANNUAL & MONTHLY).
  // Normalized rows: { canonCat, period, status, amount (Prisma.Decimal) }
  const scopedExpenseRows: Array<{
    canonCat: string;
    period: string | null;
    status: string;
    amount: Prisma.Decimal;
  }> = [];
  for (const row of expenseByCategoryPeriodStatus || []) {
    const canonCat =
      typeof row?.canonicalCategory === 'string'
        ? normalizeBudgetCategory(row.canonicalCategory)
        : normalizeBudgetCategory(row?.category);
    const periodVal =
      typeof row?.period === 'string'
        ? row.period
        : typeof periodFilter === 'string'
          ? periodFilter
          : null;
    const statusVal = String(row?.status || '');
    const amt =
      row?.total !== undefined ? toDec(row.total) : toDec(row?._sum?.amount);
    scopedExpenseRows.push({
      canonCat,
      period: periodVal,
      status: statusVal,
      amount: amt,
    });
  }

  // Group scopedExpenseRows by canonCat once (O(budgets + rows), zero N+1)
  const scopedByCat = new Map<string, Array<{ period: string | null; status: string; amount: Prisma.Decimal }>>();
  for (const r of scopedExpenseRows) {
    let arr = scopedByCat.get(r.canonCat);
    if (!arr) {
      arr = [];
      scopedByCat.set(r.canonCat, arr);
    }
    arr.push(r);
  }

  const budgetVsActual = (budgets || []).map((b: any) => {
    const canonCat = normalizeBudgetCategory(b.category);
    const yearPrefix = `${b.fiscalYear}-`;
    const candidates = scopedByCat.get(canonCat) || [];

    let approvedSum = ZERO;
    let paidSum = ZERO;

    if (b.period === 'ANNUAL') {
      const excludedPeriods = new Set(
        approvedMonthlyPeriodsMap.get(`${b.fiscalYear}:${canonCat}`) || []
      );
      for (const r of candidates) {
        if (r.period !== null) {
          if (!r.period.startsWith(yearPrefix)) continue;
          if (excludedPeriods.has(r.period)) continue;
        }
        if (r.status === ExpenseVoucherStatus.PAID) paidSum = paidSum.plus(r.amount);
        else if (r.status === ExpenseVoucherStatus.APPROVED) approvedSum = approvedSum.plus(r.amount);
      }
    } else {
      for (const r of candidates) {
        if (r.period === null || r.period !== b.period) continue;
        if (!r.period.startsWith(yearPrefix)) continue;
        if (r.status === ExpenseVoucherStatus.PAID) paidSum = paidSum.plus(r.amount);
        else if (r.status === ExpenseVoucherStatus.APPROVED) approvedSum = approvedSum.plus(r.amount);
      }
    }

    const committed = approvedSum.plus(paidSum);
    const approvedBudget = toDec(b.approvedAmount);
    const remaining = approvedBudget.minus(committed);
    const utilizationPercent = approvedBudget.gt(0)
      ? committed.mul(100).div(approvedBudget).toFixed(2)
      : '0.00';
    return {
      budgetId: b.id,
      fiscalYear: b.fiscalYear,
      period: b.period,
      category: b.category,
      normalizedCategory: canonCat,
      allocatedAmount: fmt(toDec(b.allocatedAmount)),
      approvedBudget: fmt(approvedBudget),
      committedExpense: fmt(committed),
      paidExpense: fmt(paidSum),
      remainingBudget: fmt(remaining),
      utilizationPercent,
      isOverBudget: committed.gt(approvedBudget),
    };
  });

  // Monthly / Quarterly / Yearly aggregation
  const monthBuckets = new Map<string, { receivable: Prisma.Decimal; paidCash: Prisma.Decimal; reversedCash: Prisma.Decimal; paidExpense: Prisma.Decimal; committedExpense: Prisma.Decimal; invoiceCount: number }>();
  const ensureMonth = (m: string) => {
    let e = monthBuckets.get(m);
    if (!e) {
      e = { receivable: ZERO, paidCash: ZERO, reversedCash: ZERO, paidExpense: ZERO, committedExpense: ZERO, invoiceCount: 0 };
      monthBuckets.set(m, e);
    }
    return e;
  };
  for (const row of monthlyInvoices || []) {
    if (!row.month) continue;
    const e = ensureMonth(row.month);
    e.receivable = e.receivable.plus(toDec(row._sum?.totalAmount));
    e.invoiceCount += row._count?.id || 0;
  }
  for (const row of monthlyExpenses || []) {
    if (!row.period) continue;
    const e = ensureMonth(row.period);
    const amt = toDec(row._sum?.amount);
    e.committedExpense = e.committedExpense.plus(amt);
    if (row.status === ExpenseVoucherStatus.PAID) e.paidExpense = e.paidExpense.plus(amt);
  }
  for (const p of monthlyPayments || []) {
    if (p && typeof p.month === 'string') {
      ensureMonth(p.month).paidCash = ensureMonth(p.month).paidCash.plus(toDec(p.total));
      continue;
    }
    const m = dateToPeriod(new Date(p.paidAt), timezone);
    ensureMonth(m).paidCash = ensureMonth(m).paidCash.plus(toDec(p.amount));
  }
  for (const r of monthlyReversals || []) {
    if (r && typeof r.month === 'string') {
      ensureMonth(r.month).reversedCash = ensureMonth(r.month).reversedCash.plus(toDec(r.total));
      continue;
    }
    if (!r.postedAt) continue;
    const m = dateToPeriod(new Date(r.postedAt), timezone);
    ensureMonth(m).reversedCash = ensureMonth(m).reversedCash.plus(toDec(r.amount));
  }

  const monthlySeries = Array.from(monthBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => {
      const netCollected = v.paidCash.minus(v.reversedCash);
      return {
        month,
        invoiceCount: v.invoiceCount,
        totalReceivable: fmt(v.receivable),
        grossCashCollected: fmt(v.paidCash),
        postedReversals: fmt(v.reversedCash),
        netCashCollected: fmt(netCollected),
        paidExpense: fmt(v.paidExpense),
        committedExpense: fmt(v.committedExpense),
        netCashflow: fmt(netCollected.minus(v.paidExpense)),
      };
    });

  // Quarterly rollup from monthlySeries
  const quarterMap = new Map<string, { receivable: Prisma.Decimal; netCash: Prisma.Decimal; paidExpense: Prisma.Decimal }>();
  for (const m of monthlySeries) {
    const [yr, mm] = m.month.split('-');
    const q = `${yr}-Q${Math.ceil(Number(mm) / 3)}`;
    const e = quarterMap.get(q) || { receivable: ZERO, netCash: ZERO, paidExpense: ZERO };
    e.receivable = e.receivable.plus(toDec(m.totalReceivable));
    e.netCash = e.netCash.plus(toDec(m.netCashCollected));
    e.paidExpense = e.paidExpense.plus(toDec(m.paidExpense));
    quarterMap.set(q, e);
  }
  const quarterlySeries = Array.from(quarterMap.entries()).map(([quarter, v]) => ({
    quarter,
    totalReceivable: fmt(v.receivable),
    netCashCollected: fmt(v.netCash),
    paidExpense: fmt(v.paidExpense),
    netCashflow: fmt(v.netCash.minus(v.paidExpense)),
  }));

  const excludedInvoices: Record<string, { count: number; totalAmount: string }> = {};
  for (const row of excludedByWorkflow || []) {
    excludedInvoices[row.workflowStatus] = {
      count: row._count?.id || 0,
      totalAmount: fmt(toDec(row._sum?.totalAmount)),
    };
  }

  return {
    reportType: 'financial',
    basis: filters.basis,
    snapshotAt: snapshotAt.toISOString(),
    timezone,
    appliedFilters: serializeAppliedFilters({ ...filters, category: canonicalCategory }),
    definitions: {
      accrualBasis: 'Chỉ cộng hóa đơn có workflowStatus=ISSUED; loại bỏ DRAFT, PENDING_APPROVAL và VOIDED.',
      cashBasis: 'Dòng tiền thực thu = SUM(Payment.amount) - SUM(PaymentReversal.amount WHERE status=POSTED).',
      collectionRate: 'netCashCollected / totalReceivable * 100 (bằng 0.00% khi không có phải thu).',
      revenueSource: 'Ưu tiên InvoiceLineItem thuộc hóa đơn ISSUED để tránh tính trùng.',
    },
    summary: {
      issuedInvoiceCount: invoiceAgg?._count?.id || 0,
      totalReceivable: fmt(totalReceivable),
      accrualPaidAmount: fmt(accrualPaidAmount),
      outstandingDebt: fmt(outstandingDebt),
      grossCashCollected: fmt(grossPayments),
      postedReversalsTotal: fmt(postedReversalsTotal),
      netCashCollected: fmt(netCashCollected),
      collectionRatePercent: computeCollectionRatePercent(netCashCollected, totalReceivable),
      paidExpenseTotal: fmt(paidExpenseTotal),
      committedExpenseTotal: fmt(committedExpenseTotal),
      netCashflow: fmt(netCashCollected.minus(paidExpenseTotal)),
      pendingExpenseCount,
      pendingAdminExpenseCount,
      pendingBqtExpenseCount: 0,
    },
    excludedInvoices,
    revenueByFeeType,
    paymentReconciliation: (paymentByMethod || []).map((p: any) => ({
      paymentMethod: p.paymentMethod,
      count: p._count?.id || 0,
      amount: fmt(toDec(p._sum?.amount)),
    })),
    paymentReversalSummary: (reversalsByStatus || []).map((r: any) => ({
      status: r.status,
      count: r._count?.id || 0,
      amount: fmt(toDec(r._sum?.amount)),
    })),
    expenseByCategory: expenseCategories,
    budgetVsActual,
    monthlySeries,
    quarterlySeries,
  };
  }, snapshotOptions);
}

/**
 * Báo cáo tuổi nợ lịch sử tại cutoffDate (KHÔNG dùng ngày hiện tại thay thế cutoffDate).
 * Toàn bộ truy vấn chạy trên cùng một PostgreSQL REPEATABLE READ snapshot transaction.
 */
export async function getDebtAgingReport(
  filters: ParsedReportFilters,
  user: Express.Request['user'],
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const cutoffDate = filters.cutoffDate;
  const canViewContact = Boolean(user && hasRequestPermission(user, 'residents.view_contact'));
  const cfg = await getOrCreateBuildingConfig(tx).catch(() => ({ timezone: 'Asia/Ho_Chi_Minh' }));
  const timezone = (cfg as any)?.timezone || 'Asia/Ho_Chi_Minh';

  // PostgreSQL-side CTE aggregation & real LIMIT/OFFSET pagination (no full table scan into Node RAM)
  if (typeof tx.$queryRaw === 'function') {
    const roomFilterSql = filters.roomId ? Prisma.sql`AND i."roomId" = ${filters.roomId}` : Prisma.empty;
    const orderBySql =
      filters.sortBy === 'outstanding'
        ? filters.sortOrder === 'asc'
          ? Prisma.sql`ORDER BY c."outstanding" ASC, c."invoiceId" ASC`
          : Prisma.sql`ORDER BY c."outstanding" DESC, c."invoiceId" DESC`
        : filters.sortBy === 'overdueDays'
          ? filters.sortOrder === 'asc'
            ? Prisma.sql`ORDER BY c."overdueDays" ASC, c."invoiceId" ASC`
            : Prisma.sql`ORDER BY c."overdueDays" DESC, c."invoiceId" DESC`
          : Prisma.sql`ORDER BY c."overdueDays" DESC, c."invoiceId" DESC`;

    const skip = (filters.page - 1) * filters.limit;
    const cteBase = Prisma.sql`
      WITH calc AS (
        SELECT
          i."id" AS "invoiceId",
          i."roomId" AS "roomId",
          i."month" AS "month",
          i."invoiceKind"::text AS "invoiceKind",
          i."totalAmount"::numeric(18,2) AS "totalAmount",
          COALESCE(i."dueDate", (date_trunc('month', to_date(i."month" || '-01', 'YYYY-MM-DD')) + interval '1 month' - interval '1 second')) AS "dueDate",
          COALESCE(pay."gross_paid", 0)::numeric(18,2) AS "grossPaid",
          COALESCE(pay."reversed_paid", 0)::numeric(18,2) AS "reversedPaid",
          (COALESCE(pay."gross_paid", 0) - COALESCE(pay."reversed_paid", 0))::numeric(18,2) AS "netPaid",
          (i."totalAmount" - (COALESCE(pay."gross_paid", 0) - COALESCE(pay."reversed_paid", 0)))::numeric(18,2) AS "outstanding",
          GREATEST(0, ((${cutoffDate}::timestamp AT TIME ZONE 'UTC')::date - (COALESCE(i."dueDate", (date_trunc('month', to_date(i."month" || '-01', 'YYYY-MM-DD')) + interval '1 month' - interval '1 second')) AT TIME ZONE 'UTC')::date))::int AS "overdueDays"
        FROM "Invoice" i
        LEFT JOIN LATERAL (
          SELECT
            COALESCE(SUM(p."amount"), 0)::numeric(18,2) AS "gross_paid",
            COALESCE(SUM(COALESCE(rv."rev_sum", 0)), 0)::numeric(18,2) AS "reversed_paid"
          FROM "Payment" p
          LEFT JOIN LATERAL (
            SELECT COALESCE(SUM(pr."amount"), 0)::numeric(18,2) AS "rev_sum"
            FROM "PaymentReversal" pr
            WHERE pr."paymentId" = p."id"
              AND pr."status" = 'POSTED'
              AND (
                pr."postedAt" <= ${cutoffDate}
                OR (pr."postedAt" IS NULL AND pr."updatedAt" <= ${cutoffDate})
              )
          ) rv ON true
          WHERE p."invoiceId" = i."id"
            AND p."paidAt" <= ${cutoffDate}
        ) pay ON true
        WHERE i."workflowStatus" = 'ISSUED'
          AND (
            i."issuedAt" <= ${cutoffDate}
            OR (i."issuedAt" IS NULL AND i."createdAt" <= ${cutoffDate})
          )
          ${roomFilterSql}
      )
    `;

    const summaryRows = await tx.$queryRaw(Prisma.sql`
      ${cteBase}
      SELECT
        COUNT(*) FILTER (WHERE "outstanding" > 0)::int AS "unpaidCount",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0), 0)::numeric(18,2)::text AS "totalOutstanding",
        COALESCE(SUM(ABS("outstanding")) FILTER (WHERE "outstanding" < 0), 0)::numeric(18,2)::text AS "totalCredit",
        COUNT(*) FILTER (WHERE "outstanding" > 0 AND "overdueDays" <= 0)::int AS "notDueCount",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0 AND "overdueDays" <= 0), 0)::numeric(18,2)::text AS "notDueAmount",
        COUNT(*) FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 1 AND 30)::int AS "d1_30Count",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 1 AND 30), 0)::numeric(18,2)::text AS "d1_30Amount",
        COUNT(*) FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 31 AND 60)::int AS "d31_60Count",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 31 AND 60), 0)::numeric(18,2)::text AS "d31_60Amount",
        COUNT(*) FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 61 AND 90)::int AS "d61_90Count",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0 AND "overdueDays" BETWEEN 61 AND 90), 0)::numeric(18,2)::text AS "d61_90Amount",
        COUNT(*) FILTER (WHERE "outstanding" > 0 AND "overdueDays" > 90)::int AS "over90Count",
        COALESCE(SUM("outstanding") FILTER (WHERE "outstanding" > 0 AND "overdueDays" > 90), 0)::numeric(18,2)::text AS "over90Amount"
      FROM calc
    `);
    const pageRows = await tx.$queryRaw(Prisma.sql`
      ${cteBase}
      SELECT
        c."invoiceId",
        c."roomId",
        r."roomNumber",
        c."month",
        c."invoiceKind",
        c."dueDate",
        c."overdueDays",
        c."totalAmount"::text AS "totalAmount",
        c."grossPaid"::text AS "grossPaidAtCutoff",
        c."reversedPaid"::text AS "reversedAtCutoff",
        c."netPaid"::text AS "netPaidAtCutoff",
        c."outstanding"::text AS "outstandingAtCutoff",
        res."fullName" AS "residentFullName",
        res."phone" AS "residentPhone",
        res."email" AS "residentEmail"
      FROM calc c
      INNER JOIN "Room" r ON r."id" = c."roomId"
      LEFT JOIN LATERAL (
        SELECT u."fullName", u."phone", u."email"
        FROM "User" u
        WHERE u."roomId" = c."roomId"
          AND u."role" = 'RESIDENT'
          AND u."isActive" = true
          AND u."isApproved" = true
        ORDER BY u."id" ASC
        LIMIT 1
      ) res ON true
      WHERE c."outstanding" > 0
      ${orderBySql}
      LIMIT ${filters.limit} OFFSET ${skip}
    `);

    const s = (summaryRows as any[])[0] || {};
    const total = Number(s.unpaidCount || 0);
    const items = (pageRows as any[]).map((row) => {
      const days = Number(row.overdueDays || 0);
      const bucket =
        days <= 0 ? 'notDue' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'over90';
      return {
        invoiceId: Number(row.invoiceId),
        roomId: Number(row.roomId),
        roomNumber: row.roomNumber || `Room #${row.roomId}`,
        month: row.month,
        invoiceKind: row.invoiceKind,
        dueDate: new Date(row.dueDate).toISOString(),
        overdueDays: days,
        bucket,
        totalAmount: toDec(row.totalAmount).toFixed(2),
        grossPaidAtCutoff: toDec(row.grossPaidAtCutoff).toFixed(2),
        reversedAtCutoff: toDec(row.reversedAtCutoff).toFixed(2),
        netPaidAtCutoff: toDec(row.netPaidAtCutoff).toFixed(2),
        outstandingAtCutoff: toDec(row.outstandingAtCutoff).toFixed(2),
        resident: row.residentFullName
          ? {
              fullName: row.residentFullName,
              ...(canViewContact ? { phone: row.residentPhone, email: row.residentEmail } : {}),
            }
          : null,
      };
    });

    return {
      reportType: 'debt-aging',
      cutoffDate: cutoffDate.toISOString(),
      snapshotAt: snapshotAt.toISOString(),
      timezone,
      appliedFilters: serializeAppliedFilters(filters),
      definitions: {
        scope: 'Chỉ tính hóa đơn workflowStatus=ISSUED phát hành <= cutoffDate; loại bỏ DRAFT, PENDING_APPROVAL, VOIDED.',
        netPaidAtCutoff: 'SUM(Payment <= cutoffDate) - SUM(PaymentReversal POSTED <= cutoffDate).',
      },
      summary: {
        unpaidInvoiceCount: total,
        totalOutstanding: toDec(s.totalOutstanding).toFixed(2),
        totalCreditBalance: toDec(s.totalCredit).toFixed(2),
      },
      buckets: {
        notDue: { label: 'Chưa đến hạn', count: Number(s.notDueCount || 0), amount: toDec(s.notDueAmount).toFixed(2) },
        d1_30: { label: 'Quá hạn 1–30 ngày', count: Number(s.d1_30Count || 0), amount: toDec(s.d1_30Amount).toFixed(2) },
        d31_60: { label: 'Quá hạn 31–60 ngày', count: Number(s.d31_60Count || 0), amount: toDec(s.d31_60Amount).toFixed(2) },
        d61_90: { label: 'Quá hạn 61–90 ngày', count: Number(s.d61_90Count || 0), amount: toDec(s.d61_90Amount).toFixed(2) },
        over90: { label: 'Quá hạn trên 90 ngày', count: Number(s.over90Count || 0), amount: toDec(s.over90Amount).toFixed(2) },
      },
      items,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.ceil(total / filters.limit) || 1,
      },
    };
  }

  const issuedWhere: Prisma.InvoiceWhereInput = {
    workflowStatus: InvoiceWorkflowStatus.ISSUED,
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
    AND: [
      {
        OR: [
          { issuedAt: { lte: cutoffDate } },
          { AND: [{ issuedAt: null }, { createdAt: { lte: cutoffDate } }] },
        ],
      },
    ],
  };

  const invoices = await tx.invoice.findMany({
    where: issuedWhere,
    select: {
      id: true,
      roomId: true,
      month: true,
      invoiceKind: true,
      totalAmount: true,
      dueDate: true,
      issuedAt: true,
      createdAt: true,
      room: {
        select: {
          id: true,
          roomNumber: true,
          users: {
            where: { role: 'RESIDENT', isActive: true, isApproved: true },
            select: { fullName: true, phone: true, email: true },
            take: 1,
          },
        },
      },
      payments: {
        where: { paidAt: { lte: cutoffDate } },
        select: {
          id: true,
          amount: true,
          reversals: {
            where: {
              status: PaymentReversalStatus.POSTED,
              OR: [
                { postedAt: { lte: cutoffDate } },
                { AND: [{ postedAt: null }, { updatedAt: { lte: cutoffDate } }] },
              ],
            },
            select: { amount: true },
          },
        },
      },
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });

  const buckets = {
    notDue: { label: 'Chưa đến hạn', count: 0, amount: ZERO },
    d1_30: { label: 'Quá hạn 1–30 ngày', count: 0, amount: ZERO },
    d31_60: { label: 'Quá hạn 31–60 ngày', count: 0, amount: ZERO },
    d61_90: { label: 'Quá hạn 61–90 ngày', count: 0, amount: ZERO },
    over90: { label: 'Quá hạn trên 90 ngày', count: 0, amount: ZERO },
  };

  let totalOutstanding = ZERO;
  let totalCredit = ZERO;
  const allUnpaid: any[] = [];

  for (const inv of invoices || []) {
    const total = toDec(inv.totalAmount);
    let grossPaid = ZERO;
    let reversed = ZERO;
    for (const p of inv.payments || []) {
      grossPaid = grossPaid.plus(toDec(p.amount));
      for (const rev of p.reversals || []) {
        reversed = reversed.plus(toDec(rev.amount));
      }
    }
    const netPaid = grossPaid.minus(reversed);
    const outstanding = total.minus(netPaid);
    if (outstanding.lt(0)) {
      totalCredit = totalCredit.plus(outstanding.abs());
      continue;
    }
    if (outstanding.eq(0)) continue;

    const dueDate = resolveInvoiceDueDate(inv);
    const bucketKey = computeDebtAgingBucket(dueDate, cutoffDate);
    buckets[bucketKey].count += 1;
    buckets[bucketKey].amount = buckets[bucketKey].amount.plus(outstanding);
    totalOutstanding = totalOutstanding.plus(outstanding);

    const dueStart = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
    const cutStart = Date.UTC(cutoffDate.getUTCFullYear(), cutoffDate.getUTCMonth(), cutoffDate.getUTCDate());
    const overdueDays = Math.max(0, Math.floor((cutStart - dueStart) / DAY_MS));

    const resident = inv.room?.users?.[0] || null;
    allUnpaid.push({
      invoiceId: inv.id,
      roomId: inv.roomId,
      roomNumber: inv.room?.roomNumber || `Room #${inv.roomId}`,
      month: inv.month,
      invoiceKind: inv.invoiceKind,
      dueDate: dueDate.toISOString(),
      overdueDays,
      bucket: bucketKey,
      totalAmount: fmt(total),
      grossPaidAtCutoff: fmt(grossPaid),
      reversedAtCutoff: fmt(reversed),
      netPaidAtCutoff: fmt(netPaid),
      outstandingAtCutoff: fmt(outstanding),
      resident: resident
        ? {
            fullName: resident.fullName,
            ...(canViewContact ? { phone: resident.phone, email: resident.email } : {}),
          }
        : null,
    });
  }

  // Stable sorting
  const dir = filters.sortOrder === 'asc' ? 1 : -1;
  allUnpaid.sort((a, b) => {
    if (filters.sortBy === 'outstanding') {
      const cmp = new Prisma.Decimal(a.outstandingAtCutoff).cmp(new Prisma.Decimal(b.outstandingAtCutoff));
      return cmp !== 0 ? cmp * dir : a.invoiceId - b.invoiceId;
    }
    if (filters.sortBy === 'overdueDays') {
      return a.overdueDays !== b.overdueDays ? (a.overdueDays - b.overdueDays) * dir : a.invoiceId - b.invoiceId;
    }
    return a.overdueDays !== b.overdueDays ? b.overdueDays - a.overdueDays : a.invoiceId - b.invoiceId;
  });

  const total = allUnpaid.length;
  const skip = (filters.page - 1) * filters.limit;
  const items = allUnpaid.slice(skip, skip + filters.limit);

  return {
    reportType: 'debt-aging',
    cutoffDate: cutoffDate.toISOString(),
    snapshotAt: snapshotAt.toISOString(),
    timezone,
    appliedFilters: serializeAppliedFilters(filters),
    definitions: {
      scope: 'Chỉ tính hóa đơn workflowStatus=ISSUED phát hành <= cutoffDate; loại bỏ DRAFT, PENDING_APPROVAL, VOIDED.',
      netPaidAtCutoff: 'SUM(Payment <= cutoffDate) - SUM(PaymentReversal POSTED <= cutoffDate).',
    },
    summary: {
      unpaidInvoiceCount: total,
      totalOutstanding: fmt(totalOutstanding),
      totalCreditBalance: fmt(totalCredit),
    },
    buckets: {
      notDue: { label: buckets.notDue.label, count: buckets.notDue.count, amount: fmt(buckets.notDue.amount) },
      d1_30: { label: buckets.d1_30.label, count: buckets.d1_30.count, amount: fmt(buckets.d1_30.amount) },
      d31_60: { label: buckets.d31_60.label, count: buckets.d31_60.count, amount: fmt(buckets.d31_60.amount) },
      d61_90: { label: buckets.d61_90.label, count: buckets.d61_90.count, amount: fmt(buckets.d61_90.amount) },
      over90: { label: buckets.over90.label, count: buckets.over90.count, amount: fmt(buckets.over90.amount) },
    },
    items,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit) || 1,
    },
  };
  }, snapshotOptions);
}
