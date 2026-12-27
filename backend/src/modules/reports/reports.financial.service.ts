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
import { ParsedReportFilters, periodBoundsUtc, serializeAppliedFilters } from './reports.validator';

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

function buildPeriodConstraint(filters: ParsedReportFilters): Prisma.StringFilter | string | undefined {
  if (filters.period) return filters.period;
  if (filters.month) return filters.month;
  if (filters.from && filters.to) {
    const startP = `${filters.from.getUTCFullYear()}-${String(filters.from.getUTCMonth() + 1).padStart(2, '0')}`;
    const endP = `${filters.to.getUTCFullYear()}-${String(filters.to.getUTCMonth() + 1).padStart(2, '0')}`;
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
 */
export async function getFinancialReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma
) {
  const snapshotAt = new Date();
  const cfg = await getOrCreateBuildingConfig(prisma).catch(() => ({ timezone: 'Asia/Ho_Chi_Minh' }));
  const timezone = (cfg as any)?.timezone || 'Asia/Ho_Chi_Minh';

  const periodFilter = buildPeriodConstraint(filters);
  const dateFilter: Prisma.DateTimeFilter | undefined =
    filters.from || filters.to
      ? {
          ...(filters.from ? { gte: filters.from } : {}),
          ...(filters.to ? { lte: filters.to } : {}),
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

  const expenseWhere: Prisma.ExpenseVoucherWhereInput = {
    ...(periodFilter ? { period: periodFilter } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
  };

  const budgetWhere: Prisma.BudgetWhereInput = {
    status: BudgetStatus.APPROVED,
    ...(filters.year !== null ? { fiscalYear: filters.year } : {}),
    ...(periodFilter && typeof periodFilter === 'string' ? { period: { in: [periodFilter, 'ANNUAL'] } } : {}),
    ...(filters.category ? { category: filters.category } : {}),
  };

  const [
    invoiceAgg,
    excludedByWorkflow,
    lineItemsByCat,
    paymentAgg,
    paymentByMethod,
    postedRevAgg,
    reversalsByStatus,
    expenseByStatus,
    expenseByCategory,
    budgets,
    monthlyInvoices,
    monthlyExpenses,
    monthlyPayments,
    monthlyReversals,
  ] = await Promise.all([
    prisma.invoice.aggregate({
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
    }),
    prisma.invoice.groupBy({
      by: ['workflowStatus'],
      where: excludedInvoiceWhere,
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
    prisma.invoiceLineItem.groupBy({
      by: ['category'],
      where: { invoice: issuedInvoiceWhere },
      _count: { id: true },
      _sum: { lineTotal: true },
    }),
    prisma.payment.aggregate({
      where: paymentWhere,
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.payment.groupBy({
      by: ['paymentMethod'],
      where: paymentWhere,
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.paymentReversal.aggregate({
      where: postedReversalWhere,
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.paymentReversal.groupBy({
      by: ['status'],
      where: {
        ...(dateFilter ? { createdAt: dateFilter } : {}),
        ...(filters.roomId ? { payment: { invoice: { roomId: filters.roomId } } } : {}),
      },
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.expenseVoucher.groupBy({
      by: ['status'],
      where: expenseWhere,
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.expenseVoucher.groupBy({
      by: ['category', 'status'],
      where: {
        ...expenseWhere,
        status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
      },
      _count: { id: true },
      _sum: { amount: true },
    }),
    prisma.budget.findMany({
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
    }),
    prisma.invoice.groupBy({
      by: ['month'],
      where: issuedInvoiceWhere,
      _sum: { totalAmount: true, paidAmount: true },
      _count: { id: true },
    }),
    prisma.expenseVoucher.groupBy({
      by: ['period', 'status'],
      where: {
        ...expenseWhere,
        status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] },
      },
      _sum: { amount: true },
    }),
    prisma.payment.findMany({
      where: paymentWhere,
      select: { paidAt: true, amount: true },
    }),
    prisma.paymentReversal.findMany({
      where: postedReversalWhere,
      select: { postedAt: true, amount: true },
    }),
  ]);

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
  let pendingBqtExpenseCount = 0;
  let pendingExpenseCount = 0;
  for (const row of expenseByStatus || []) {
    const amt = toDec(row._sum?.amount);
    if (row.status === ExpenseVoucherStatus.PAID) {
      paidExpenseTotal = paidExpenseTotal.plus(amt);
      committedExpenseTotal = committedExpenseTotal.plus(amt);
    } else if (row.status === ExpenseVoucherStatus.APPROVED) {
      committedExpenseTotal = committedExpenseTotal.plus(amt);
    } else if (row.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL) {
      pendingBqtExpenseCount += row._count?.id || 0;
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

  // Expense by category & Budget vs Actual
  const expCatMap = new Map<string, { approved: Prisma.Decimal; paid: Prisma.Decimal; count: number }>();
  for (const row of expenseByCategory || []) {
    const entry = expCatMap.get(row.category) || { approved: ZERO, paid: ZERO, count: 0 };
    const amt = toDec(row._sum?.amount);
    if (row.status === ExpenseVoucherStatus.PAID) entry.paid = entry.paid.plus(amt);
    else entry.approved = entry.approved.plus(amt);
    entry.count += row._count?.id || 0;
    expCatMap.set(row.category, entry);
  }
  const expenseCategories = Array.from(expCatMap.entries()).map(([category, v]) => ({
    category,
    approvedAmount: fmt(v.approved),
    paidAmount: fmt(v.paid),
    committedAmount: fmt(v.approved.plus(v.paid)),
    voucherCount: v.count,
  }));

  const budgetVsActual = (budgets || []).map((b: any) => {
    const match = expCatMap.get(b.category) || { approved: ZERO, paid: ZERO, count: 0 };
    const committed = match.approved.plus(match.paid);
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
      allocatedAmount: fmt(toDec(b.allocatedAmount)),
      approvedBudget: fmt(approvedBudget),
      committedExpense: fmt(committed),
      paidExpense: fmt(match.paid),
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
    const d = new Date(p.paidAt);
    const m = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    ensureMonth(m).paidCash = ensureMonth(m).paidCash.plus(toDec(p.amount));
  }
  for (const r of monthlyReversals || []) {
    if (!r.postedAt) continue;
    const d = new Date(r.postedAt);
    const m = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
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
    appliedFilters: serializeAppliedFilters(filters),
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
      pendingBqtExpenseCount,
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
}

/**
 * Báo cáo tuổi nợ lịch sử tại cutoffDate (KHÔNG dùng ngày hiện tại thay thế cutoffDate).
 */
export async function getDebtAgingReport(
  filters: ParsedReportFilters,
  user: Express.Request['user'],
  prisma: any = defaultPrisma
) {
  const snapshotAt = new Date();
  const cutoffDate = filters.cutoffDate;
  const canViewContact = Boolean(user && hasRequestPermission(user, 'residents.view_contact'));
  const cfg = await getOrCreateBuildingConfig(prisma).catch(() => ({ timezone: 'Asia/Ho_Chi_Minh' }));
  const timezone = (cfg as any)?.timezone || 'Asia/Ho_Chi_Minh';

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

  const invoices = await prisma.invoice.findMany({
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
}
