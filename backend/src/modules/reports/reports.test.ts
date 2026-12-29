// =========================================================================
// UNIT TESTS: REPORTING CENTER (FINANCIAL, DEBT AGING, SLA, VALIDATION & RBAC)
// =========================================================================

import express from 'express';
import { Prisma, Role, StaffDepartment, TicketStatus } from '@prisma/client';
import rootRouter from '../../app.module';
import prisma from '../../database/prisma';
import { installUnitTestRbacStubs, signMockSessionJwt } from '../../test/mock-rbac';
installUnitTestRbacStubs(prisma);
import { getJwtSecret } from '../../common/middleware/auth';
import { resolveReportDateBoundsForTimezone, validateReportFilters } from './reports.validator';
import { dateBoundsInTimezone, periodBoundsInTimezone } from '../finance/finance.policy';
import {
  computeCollectionRatePercent,
  computeDebtAgingBucket,
  getDebtAgingReport,
  getFinancialReport,
} from './reports.financial.service';
import { getInventoryReport, getTicketsReport } from './reports.operations.service';

const app = express();
app.use(express.json());
app.use('/api', rootRouter);

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function invoke(method: string, url: string, user?: any): Promise<{ statusCode: number; body: any }> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    if (user) {
      headers.authorization = `Bearer ${signMockSessionJwt(user, getJwtSecret(), { expiresIn: '1h' })}`;
    }
    const req: any = {
      method,
      url,
      originalUrl: url,
      headers,
      body: {},
      query: {},
      params: {},
      get: (k: string) => headers[k.toLowerCase()],
      header: (k: string) => headers[k.toLowerCase()],
      socket: { remoteAddress: '127.0.0.1' },
    };
    let statusCode = 200;
    const res: any = {
      statusCode: 200,
      status(c: number) { statusCode = c; this.statusCode = c; return this; },
      json(b: any) { resolve({ statusCode, body: b }); return this; },
      setHeader() { return this; },
      end(b?: any) { resolve({ statusCode, body: b }); return this; },
    };
    (app as any).handle(req, res);
  });
}

async function run() {
  console.log('\n🧪 REPORTING CENTER UNIT TESTS:');

  // 1. Validator tests
  const vOk = validateReportFilters({ quarter: '2', year: '2026', basis: 'cash', limit: '500' });
  assert(vOk.isValid && vOk.data.limit === 100 && vOk.data.basis === 'cash', 'Filter clamps limit<=100 & derives Q2/2026');
  assert(!validateReportFilters({ from: '2026-12-31', to: '2026-01-01' }).isValid, 'Rejects from > to');
  assert(!validateReportFilters({ quarter: '1' }).isValid, 'Rejects quarter without year');
  assert(!validateReportFilters({ department: 'FAKE' }).isValid, 'Rejects unknown department');
  assert(!validateReportFilters({ month: '2026-13' }).isValid, 'Rejects invalid month 2026-13');

  // 2. Debt aging bucket boundaries
  const cut = new Date('2026-12-31T23:59:59Z');
  assert(computeDebtAgingBucket(new Date('2026-12-31T00:00:00Z'), cut) === 'notDue', '0 days overdue -> notDue');
  assert(computeDebtAgingBucket(new Date('2026-12-30T00:00:00Z'), cut) === 'd1_30', '1 day overdue -> d1_30');
  assert(computeDebtAgingBucket(new Date('2026-12-01T00:00:00Z'), cut) === 'd1_30', '30 days overdue -> d1_30');
  assert(computeDebtAgingBucket(new Date('2026-11-30T00:00:00Z'), cut) === 'd31_60', '31 days overdue -> d31_60');
  assert(computeDebtAgingBucket(new Date('2026-10-31T00:00:00Z'), cut) === 'd61_90', '61 days overdue -> d61_90');
  assert(computeDebtAgingBucket(new Date('2026-10-01T00:00:00Z'), cut) === 'over90', '91 days overdue -> over90');

  // 3. Collection rate math
  assert(computeCollectionRatePercent(new Prisma.Decimal('0'), new Prisma.Decimal('0')) === '0.00', 'Collection rate 0/0 -> 0.00');
  assert(computeCollectionRatePercent(new Prisma.Decimal('750000'), new Prisma.Decimal('1000000')) === '75.00', 'Collection rate 750k/1M -> 75.00');

  // 4. Financial report aggregation with PaymentReversal deduction & InvoiceLineItem source
  const mockFinPrisma = {
    buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
    invoice: {
      aggregate: async () => ({
        _count: { id: 2 },
        _sum: {
          managementFee: new Prisma.Decimal('500000'),
          parkingFee: new Prisma.Decimal('100000'),
          waterFee: new Prisma.Decimal('0'),
          electricFee: new Prisma.Decimal('0'),
          repairFee: new Prisma.Decimal('0'),
          otherFee: new Prisma.Decimal('0'),
          adjustmentTotal: new Prisma.Decimal('0'),
          totalAmount: new Prisma.Decimal('600000'),
          paidAmount: new Prisma.Decimal('400000'),
        },
      }),
      groupBy: async ({ by }: any) => {
        if (by[0] === 'workflowStatus') return [{ workflowStatus: 'VOIDED', _count: { id: 1 }, _sum: { totalAmount: new Prisma.Decimal('999000') } }];
        return [{ month: '2026-12', _count: { id: 2 }, _sum: { totalAmount: new Prisma.Decimal('600000'), paidAmount: new Prisma.Decimal('400000') } }];
      },
    },
    invoiceLineItem: {
      groupBy: async () => [
        { category: 'MANAGEMENT', _count: { id: 2 }, _sum: { lineTotal: new Prisma.Decimal('500000') } },
        { category: 'PARKING', _count: { id: 1 }, _sum: { lineTotal: new Prisma.Decimal('100000') } },
      ],
    },
    payment: {
      aggregate: async () => ({ _count: { id: 2 }, _sum: { amount: new Prisma.Decimal('500000') } }),
      groupBy: async () => [{ paymentMethod: 'VIETQR', _count: { id: 2 }, _sum: { amount: new Prisma.Decimal('500000') } }],
      findMany: async () => [{ paidAt: new Date('2026-12-10T00:00:00Z'), amount: new Prisma.Decimal('500000') }],
    },
    paymentReversal: {
      aggregate: async () => ({ _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('100000') } }),
      groupBy: async () => [{ status: 'POSTED', _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('100000') } }],
      findMany: async () => [{ postedAt: new Date('2026-12-12T00:00:00Z'), amount: new Prisma.Decimal('100000') }],
    },
    expenseVoucher: {
      groupBy: async ({ by }: any) => {
        if (by.includes('period')) {
          return [{ period: '2026-12', status: 'PAID', _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('150000') } }];
        }
        return [{ status: 'PAID', category: 'UTILITIES', _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('150000') } }];
      },
    },
    budget: { findMany: async () => [] },
  };
  const finFilters = validateReportFilters({ period: '2026-12' }).data;
  const finRes = await getFinancialReport(finFilters, mockFinPrisma);
  assert(
    finRes.summary.grossCashCollected === '500000.00' &&
      finRes.summary.postedReversalsTotal === '100000.00' &&
      finRes.summary.netCashCollected === '400000.00' &&
      finRes.summary.netCashflow === '250000.00' &&
      finRes.excludedInvoices.VOIDED.count === 1 &&
      finRes.revenueByFeeType.source === 'INVOICE_LINE_ITEMS',
    'Financial report deducts POSTED reversals, isolates VOIDED, uses InvoiceLineItem source'
  );

  // 5. Debt aging respects historical cutoff & PII masking
  const mockDebtPrisma = {
    buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
    invoice: {
      findMany: async () => [
        {
          id: 1,
          roomId: 10,
          month: '2026-11',
          invoiceKind: 'MONTHLY',
          totalAmount: new Prisma.Decimal('500000'),
          dueDate: new Date('2026-11-30T00:00:00Z'),
          issuedAt: new Date('2026-11-01T00:00:00Z'),
          createdAt: new Date('2026-11-01T00:00:00Z'),
          room: { id: 10, roomNumber: 'A101', users: [{ fullName: 'Resident A', phone: '0901234567', email: 'a@test.local' }] },
          payments: [{ id: 1, amount: new Prisma.Decimal('200000'), reversals: [{ amount: new Prisma.Decimal('50000') }] }],
        },
      ],
    },
  };
  const debtRes = await getDebtAgingReport(
    validateReportFilters({ cutoffDate: '2026-12-31' }).data,
    { id: 5, role: Role.STAFF, department: StaffDepartment.ACCOUNTING, permissions: ['reports.financial.view'] } as any,
    mockDebtPrisma
  );
  assert(
    debtRes.items[0].outstandingAtCutoff === '350000.00' &&
      debtRes.items[0].bucket === 'd31_60' &&
      debtRes.items[0].resident.phone === undefined,
    'Debt aging computes netPaid with reversal & hides resident phone without residents.view_contact'
  );

  // 6. Ticket SLA skips null timestamps & never counts CANCELLED as completed
  const mockTicketPrisma = {
    buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
    ticket: {
      count: async () => 3,
      groupBy: async ({ by }: any) => {
        if (by[0] === 'status') {
          return [
            { status: TicketStatus.CLOSED, _count: { id: 1 } },
            { status: TicketStatus.CANCELLED, _count: { id: 1 } },
            { status: TicketStatus.PENDING, _count: { id: 1 } },
          ];
        }
        return [];
      },
      findMany: async ({ take }: any) => {
        if (take) return [];
        return [
          {
            id: 1,
            status: TicketStatus.CLOSED,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            firstResponseAt: new Date('2026-12-01T01:00:00Z'),
            completedAt: new Date('2026-12-01T05:00:00Z'),
            slaDueAt: new Date('2026-12-01T08:00:00Z'),
          },
          {
            id: 2,
            status: TicketStatus.PENDING,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            firstResponseAt: null,
            completedAt: null,
            slaDueAt: null,
          },
        ];
      },
    },
    ticketHistory: { findMany: async () => [] },
  };
  const ticketRes = await getTicketsReport(validateReportFilters({}).data, mockTicketPrisma);
  assert(
    ticketRes.summary.completedCount === 1 &&
      ticketRes.summary.cancelledCount === 1 &&
      ticketRes.summary.slaEvaluatedCount === 1 &&
      ticketRes.summary.slaSkippedNoTimestampCount === 1 &&
      ticketRes.summary.slaCompliancePercent === '100.00' &&
      ticketRes.summary.avgResponseHours === 1,
    'Tickets report excludes CANCELLED from completed & tracks missing slaDueAt transparently'
  );

  // 7. Inventory report reports valuation unavailable honestly
  const invRes = await getInventoryReport(validateReportFilters({}).data, {
    inventoryItem: { findMany: async () => [] },
    stockTransaction: { groupBy: async () => [] },
  });
  assert(invRes.valuation.available === false, 'Inventory report honestly reports valuation.available=false');

  // 1b. Canonical category filtering for financial reports (tabs, newlines, multi-space, mixed case)
  const vCat1 = validateReportFilters({ category: '  Facility\t  Maintenance\n' }, undefined, { reportType: 'financial' });
  const vCatBlank = validateReportFilters({ category: ' \t\n ' }, undefined, { reportType: 'financial' });
  assert(
    vCat1.isValid && vCat1.data.category === 'FACILITY MAINTENANCE' && vCatBlank.isValid && vCatBlank.data.category === null,
    'Financial report filter collapses tabs/newlines/spaces, uppercases, and treats whitespace-only as null'
  );

  const capturedExpenseCats: any[] = [];
  const capturedBudgetCats: any[] = [];
  const catMockDb = {
    buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
    invoice: {
      aggregate: async () => ({ _count: { id: 0 }, _sum: {} }),
      groupBy: async () => [],
    },
    invoiceLineItem: { groupBy: async () => [] },
    payment: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
    paymentReversal: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
    expenseVoucher: {
      groupBy: async ({ where, by }: any) => {
        if (by.includes('category')) capturedExpenseCats.push(where.category);
        return where.category === 'MAINTENANCE'
          ? [{ status: 'PAID', category: 'MAINTENANCE', _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('200000') } }]
          : where.category === 'FACILITY MAINTENANCE'
            ? [{ status: 'PAID', category: 'FACILITY MAINTENANCE', _count: { id: 1 }, _sum: { amount: new Prisma.Decimal('350000') } }]
            : [];
      },
    },
    budget: {
      findMany: async ({ where }: any) => {
        capturedBudgetCats.push(where.category);
        return where.category === 'MAINTENANCE'
          ? [{ id: 1, fiscalYear: 2026, period: '2026-12', category: 'MAINTENANCE', allocatedAmount: new Prisma.Decimal('500000'), approvedAmount: new Prisma.Decimal('500000') }]
          : where.category === 'FACILITY MAINTENANCE'
            ? [{ id: 2, fiscalYear: 2026, period: '2026-12', category: 'FACILITY MAINTENANCE', allocatedAmount: new Prisma.Decimal('600000'), approvedAmount: new Prisma.Decimal('600000') }]
            : [];
      },
    },
  };
  const maintVariants = ['maintenance', 'MAINTENANCE', ' Maintenance '];
  const maintResults = await Promise.all(
    maintVariants.map((cat) =>
      getFinancialReport(validateReportFilters({ period: '2026-12', category: cat }).data, catMockDb)
    )
  );
  const maintExpenseCats = [...capturedExpenseCats];
  const maintBudgetCats = [...capturedBudgetCats];
  capturedExpenseCats.length = 0;
  capturedBudgetCats.length = 0;

  const facVariants = ['Facility   Maintenance', 'FACILITY MAINTENANCE'];
  const facResults = await Promise.all(
    facVariants.map((cat) =>
      getFinancialReport(validateReportFilters({ period: '2026-12', category: cat }).data, catMockDb)
    )
  );
  assert(
    maintExpenseCats.length > 0 &&
      maintExpenseCats.every((c) => c === 'MAINTENANCE') &&
      maintBudgetCats.length > 0 &&
      maintBudgetCats.every((c) => c === 'MAINTENANCE') &&
      maintResults.every((r) => r.appliedFilters.category === 'MAINTENANCE' && r.summary.paidExpenseTotal === '200000.00' && r.budgetVsActual[0]?.approvedBudget === '500000.00'),
    'Financial report canonicalizes maintenance/MAINTENANCE/ Maintenance  in both ExpenseVoucher & Budget queries'
  );
  assert(
    capturedExpenseCats.length > 0 &&
      capturedExpenseCats.every((c) => c === 'FACILITY MAINTENANCE') &&
      capturedBudgetCats.length > 0 &&
      capturedBudgetCats.every((c) => c === 'FACILITY MAINTENANCE') &&
      facResults.every((r) => r.appliedFilters.category === 'FACILITY MAINTENANCE' && r.summary.paidExpenseTotal === '350000.00' && r.budgetVsActual[0]?.approvedBudget === '600000.00'),
    'Financial report canonicalizes Facility   Maintenance and FACILITY MAINTENANCE identically'
  );

  // 7b. P1-03 Unit Test: Budget vs Actual scope (Annual vs Monthly override + DRAFT non-override + Decimal)
  const scopeMockDb = {
    buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
    invoice: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [] },
    invoiceLineItem: { groupBy: async () => [] },
    payment: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
    paymentReversal: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
    expenseVoucher: {
      groupBy: async ({ by }: any) => {
        if (by.includes('period') && by.includes('category')) {
          return [
            { category: 'MAINTENANCE', period: '2026-03', status: 'APPROVED', _sum: { amount: new Prisma.Decimal('80000000.00') } },
            { category: 'MAINTENANCE', period: '2026-12', status: 'PAID', _sum: { amount: new Prisma.Decimal('5000000.00') } },
            { category: 'MAINTENANCE', period: '2027-01', status: 'PAID', _sum: { amount: new Prisma.Decimal('9000000.00') } },
          ];
        }
        return [];
      },
    },
    budget: {
      findMany: async ({ where }: any) => {
        if (where?.period?.not === 'ANNUAL') {
          return [{ fiscalYear: 2026, period: '2026-12', category: 'MAINTENANCE' }];
        }
        return [
          { id: 10, fiscalYear: 2026, period: 'ANNUAL', category: 'MAINTENANCE', allocatedAmount: new Prisma.Decimal('100000000.00'), approvedAmount: new Prisma.Decimal('100000000.00') },
          { id: 11, fiscalYear: 2026, period: '2026-12', category: 'MAINTENANCE', allocatedAmount: new Prisma.Decimal('10000000.00'), approvedAmount: new Prisma.Decimal('10000000.00') },
        ];
      },
    },
  };
  const scopeRep = await getFinancialReport(validateReportFilters({ year: '2026' }).data, scopeMockDb);
  const annRow = scopeRep.budgetVsActual.find((b: any) => b.period === 'ANNUAL');
  const decRow = scopeRep.budgetVsActual.find((b: any) => b.period === '2026-12');
  assert(
    annRow?.committedExpense === '80000000.00' &&
      annRow?.paidExpense === '0.00' &&
      decRow?.committedExpense === '5000000.00' &&
      decRow?.paidExpense === '5000000.00',
    'Budget vs Actual isolates Annual (80M) from APPROVED Monthly 2026-12 (5M) and excludes 2027-01'
  );

  // 7c. P2-01 Unit Tests: Timezone-aligned period & date-only bounds (Asia/Ho_Chi_Minh & America/New_York DST)
  const decIct = periodBoundsInTimezone('2026-12', 'Asia/Ho_Chi_Minh');
  assert(
    decIct.start.toISOString() === '2026-11-30T17:00:00.000Z' &&
      decIct.end.toISOString() === '2026-12-31T16:59:59.999Z',
    'periodBoundsInTimezone(2026-12, Asia/Ho_Chi_Minh) aligns to [2026-11-30T17:00Z, 2026-12-31T16:59:59.999Z]'
  );
  const novNy = periodBoundsInTimezone('2026-11', 'America/New_York');
  assert(
    novNy.start.toISOString() === '2026-11-01T04:00:00.000Z' &&
      novNy.end.toISOString() === '2026-12-01T04:59:59.999Z',
    'periodBoundsInTimezone(2026-11, America/New_York) handles DST fall-back (EDT UTC-4 start -> EST UTC-5 end)'
  );
  const dateOnlyFilter = validateReportFilters({ from: '2026-12-01', to: '2026-12-31' }).data;
  const resolvedIct = resolveReportDateBoundsForTimezone(dateOnlyFilter, 'Asia/Ho_Chi_Minh');
  assert(
    resolvedIct.from?.toISOString() === '2026-11-30T17:00:00.000Z' &&
      resolvedIct.to?.toISOString() === '2026-12-31T16:59:59.999Z',
    'resolveReportDateBoundsForTimezone aligns date-only from/to to BuildingConfig.timezone'
  );
  const explicitIsoFilter = validateReportFilters({ from: '2026-12-01T08:00:00.000Z', to: '2026-12-31T12:00:00.000Z' }).data;
  const resolvedIso = resolveReportDateBoundsForTimezone(explicitIsoFilter, 'Asia/Ho_Chi_Minh');
  assert(
    resolvedIso.from?.toISOString() === '2026-12-01T08:00:00.000Z' &&
      resolvedIso.to?.toISOString() === '2026-12-31T12:00:00.000Z',
    'resolveReportDateBoundsForTimezone preserves explicit ISO-8601 timestamps verbatim'
  );
  assert(
    dateBoundsInTimezone('2026-12-31', true, 'Asia/Ho_Chi_Minh').toISOString() === '2026-12-31T16:59:59.999Z',
    'dateBoundsInTimezone(2026-12-31, endOfDay=true, Asia/Ho_Chi_Minh) equals 16:59:59.999Z'
  );

  // 8. RBAC endpoint isolation (mock DB principal sync for unit test)
  const origUserFindUnique = (prisma.user as any).findUnique;
  const mockUsers: Record<number, any> = {
    1: { id: 1, role: Role.RESIDENT, department: null, roomId: 10, isActive: true, isApproved: true, mustChangePassword: false, tokenVersion: 0, username: 'r1', fullName: 'R1' },
    2: { id: 2, role: Role.STAFF, department: StaffDepartment.SECURITY, roomId: null, isActive: true, isApproved: true, mustChangePassword: false, tokenVersion: 0, username: 's1', fullName: 'S1' },
    3: { id: 3, role: Role.STAFF, department: StaffDepartment.ACCOUNTING, roomId: null, isActive: true, isApproved: true, mustChangePassword: false, tokenVersion: 0, username: 'a1', fullName: 'A1' },
  };
  (prisma.user as any).findUnique = async ({ where }: any) => mockUsers[where?.id] ?? null;
  try {
    const resResident = await invoke('GET', '/api/reports/financial', { id: 1, role: Role.RESIDENT, username: 'r1', fullName: 'R1' });
    assert(resResident.statusCode === 403, 'RESIDENT blocked (403) from /api/reports/financial');

    const resSecFin = await invoke('GET', '/api/reports/financial', { id: 2, role: Role.STAFF, department: StaffDepartment.SECURITY, username: 's1', fullName: 'S1' });
    assert(resSecFin.statusCode === 403, 'SECURITY blocked (403) from /api/reports/financial');

    const resAcctSec = await invoke('GET', '/api/reports/security', { id: 3, role: Role.STAFF, department: StaffDepartment.ACCOUNTING, username: 'a1', fullName: 'A1' });
    assert(resAcctSec.statusCode === 403, 'ACCOUNTING blocked (403) from /api/reports/security');
  } finally {
    (prisma.user as any).findUnique = origUserFindUnique;
  }

  console.log(`\n📊 REPORTING CENTER TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
