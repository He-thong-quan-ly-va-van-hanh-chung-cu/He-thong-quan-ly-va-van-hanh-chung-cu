// =========================================================================
// UNIT TESTS: BUDGET APPROVAL COMMITTED EXPENSE CHECK, OVERRIDE & LOCK ORDER
// Final Finance Consistency Fix
// =========================================================================

import {
  AuditSeverity,
  BudgetStatus,
  ExpenseVoucherStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { approveBudget } from './budget-approval.service';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ [FAIL] ${name}: ${err?.message || err}`);
    failed++;
  }
}

function expect(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

interface MockOpts {
  initial?: { fiscalYear: number; period: string; category: string };
  current?: {
    id?: number;
    fiscalYear: number;
    period: string;
    category: string;
    allocatedAmount: string;
    approvedAmount?: string;
    status?: BudgetStatus;
    createdById?: number;
  };
  committedSum: string;
}

function makeMockDb(opts: MockOpts) {
  const calls: string[] = [];
  const audits: any[] = [];
  let lastAggregateWhere: any = null;
  let updateCalled = false;

  const row: any = {
    id: opts.current?.id ?? 101,
    fiscalYear: opts.current?.fiscalYear ?? 2029,
    period: opts.current?.period ?? '2029-05',
    category: opts.current?.category ?? 'MAINTENANCE',
    allocatedAmount: new Prisma.Decimal(opts.current?.allocatedAmount ?? '100000000.00'),
    approvedAmount: new Prisma.Decimal(opts.current?.approvedAmount ?? '0.00'),
    status: opts.current?.status ?? BudgetStatus.PENDING_APPROVAL,
    createdById: opts.current?.createdById ?? 10,
  };

  const initialRow = {
    id: row.id,
    fiscalYear: opts.initial?.fiscalYear ?? row.fiscalYear,
    period: opts.initial?.period ?? row.period,
    category: opts.initial?.category ?? row.category,
  };

  let findCallCount = 0;

  const db: any = {
    $transaction: async (cb: any) => {
      const txClient: any = { ...db };
      delete txClient.$transaction;
      return cb(txClient);
    },
    $queryRaw: async (strings: TemplateStringsArray | Prisma.Sql) => {
      const sql = Array.isArray(strings)
        ? strings.join(' ')
        : String((strings as Prisma.Sql)?.sql ?? '');
      if (sql.includes('pg_advisory_xact_lock')) {
        calls.push('advisory_lock');
        return [{ locked: 1 }];
      }
      if (sql.includes('FOR UPDATE')) {
        calls.push('budget_for_update');
        return [{ id: row.id }];
      }
      if (sql.includes('FROM "ExpenseVoucher"')) {
        return [];
      }
      calls.push('query_raw_other');
      return [];
    },
    budget: {
      findUnique: async ({ select }: any) => {
        findCallCount++;
        if (findCallCount === 1 && select) {
          calls.push('initial_find');
          return { ...initialRow };
        }
        calls.push('locked_find');
        return { ...row };
      },
      update: async ({ data }: any) => {
        updateCalled = true;
        calls.push('budget_update');
        Object.assign(row, data);
        return { ...row };
      },
    },
    expenseVoucher: {
      aggregate: async ({ where }: any) => {
        calls.push('expense_aggregate');
        lastAggregateWhere = where;
        return { _sum: { amount: new Prisma.Decimal(opts.committedSum) } };
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        calls.push('audit_create');
        audits.push(data);
        return { id: audits.length, ...data };
      },
    },
  };

  return {
    db,
    row,
    calls,
    audits,
    getLastAggregateWhere: () => lastAggregateWhere,
    wasUpdated: () => updateCalled,
  };
}

async function run() {
  console.log('\n🧪 BUDGET APPROVAL CONSISTENCY UNIT TESTS:');

  await test('Budget 100M, committed 70M approves with exact lock order', async () => {
    const m = makeMockDb({
      current: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
      committedSum: '70000000.00',
    });
    const out = await approveBudget({
      id: 101,
      user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
      auditCtx: { actorUserId: 20 },
      prisma: m.db,
    });
    expect(out.status === BudgetStatus.APPROVED, 'status must be APPROVED');
    expect(new Prisma.Decimal(out.approvedAmount).toFixed(2) === '100000000.00', 'approvedAmount = 100M');
    expect(
      m.calls.join('->') ===
        'initial_find->advisory_lock->budget_for_update->locked_find->expense_aggregate->budget_update->audit_create',
      `unexpected lock order: ${m.calls.join('->')}`
    );
    expect(m.audits[0]?.severity === AuditSeverity.WARNING, 'normal approve severity WARNING');
    expect(m.audits[0]?.afterData?.committedAmount === '70000000.00', 'audit records committedAmount');
  });

  await test('Budget 100M, committed 120M without override throws BUDGET_EXCEEDED (409)', async () => {
    const m = makeMockDb({
      current: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
      committedSum: '120000000.00',
    });
    let msg = '';
    try {
      await approveBudget({
        id: 101,
        user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
        allowOverBudget: false,
        auditCtx: { actorUserId: 20 },
        prisma: m.db,
      });
    } catch (e: any) {
      msg = String(e?.message || '');
    }
    expect(msg.startsWith('BUDGET_EXCEEDED:'), `expected BUDGET_EXCEEDED, got ${msg}`);
    expect(!m.wasUpdated(), 'budget must not be updated');
  });

  await test('Missing budgets.approve throws BUDGET_OVERRIDE_FORBIDDEN even with allowOverBudget=true', async () => {
    const m = makeMockDb({
      current: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
      committedSum: '120000000.00',
    });
    let msg = '';
    try {
      await approveBudget({
        id: 101,
        user: { id: 20, role: Role.STAFF, permissions: ['budgets.manage'] } as any,
        allowOverBudget: true,
        overBudgetReason: 'Valid explanation reason',
        auditCtx: { actorUserId: 20 },
        prisma: m.db,
      });
    } catch (e: any) {
      msg = String(e?.message || '');
    }
    expect(msg.startsWith('BUDGET_OVERRIDE_FORBIDDEN:'), `expected BUDGET_OVERRIDE_FORBIDDEN, got ${msg}`);
    expect(!m.wasUpdated(), 'budget must not be updated');
  });

  await test('Over-budget override rejects missing, short (<5), or >500-char reason with BAD_INPUT (400)', async () => {
    for (const badReason of [null, '   ', 'abcd', 'x'.repeat(501)]) {
      const m = makeMockDb({
        current: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
        committedSum: '120000000.00',
      });
      let msg = '';
      try {
        await approveBudget({
          id: 101,
          user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
          allowOverBudget: true,
          overBudgetReason: badReason,
          auditCtx: { actorUserId: 20 },
          prisma: m.db,
        });
      } catch (e: any) {
        msg = String(e?.message || '');
      }
      expect(msg.startsWith('BAD_INPUT:'), `expected BAD_INPUT for reason length=${String(badReason || '').length}, got ${msg}`);
      expect(!m.wasUpdated(), 'budget must not be updated');
    }
  });

  await test('Over-budget override with valid reason approves and writes complete CRITICAL AuditLog', async () => {
    const m = makeMockDb({
      current: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
      committedSum: '120000000.00',
    });
    const out = await approveBudget({
      id: 101,
      user: { id: 25, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
      allowOverBudget: true,
      overBudgetReason: '  Dieu chinh ngan sach do sua chua thang may khan cap  ',
      auditCtx: { actorUserId: 25 },
      prisma: m.db,
    });
    expect(out.status === BudgetStatus.APPROVED, 'must approve');
    const log = m.audits[0];
    expect(log?.severity === AuditSeverity.CRITICAL, 'severity CRITICAL');
    expect(log?.reason === 'Dieu chinh ngan sach do sua chua thang may khan cap', 'trimmed reason recorded');
    expect(log?.afterData?.budgetId === 101, 'budgetId recorded');
    expect(log?.afterData?.fiscalYear === 2029 && log?.afterData?.period === '2029-05', 'period recorded');
    expect(log?.afterData?.category === 'MAINTENANCE', 'category recorded');
    expect(log?.afterData?.approvedAmount === '100000000.00', 'approvedAmount recorded');
    expect(log?.afterData?.committedAmount === '120000000.00', 'committedAmount server-computed');
    expect(log?.afterData?.overBudgetAmount === '20000000.00', 'overBudgetAmount exact Decimal');
    expect(log?.afterData?.overBudgetOverride === true && log?.afterData?.overBudgetApprovedById === 25, 'approver recorded');
  });

  await test('Monthly and ANNUAL aggregate filters strictly match scope and APPROVED/PAID statuses', async () => {
    const monthly = makeMockDb({
      current: { fiscalYear: 2029, period: '2029-05', category: 'CLEANING', allocatedAmount: '50000000.00' },
      committedSum: '10000000.00',
    });
    await approveBudget({
      id: 101,
      user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
      auditCtx: { actorUserId: 20 },
      prisma: monthly.db,
    });
    const mw = monthly.getLastAggregateWhere();
    expect(mw.category?.equals === 'CLEANING' && mw.category?.mode === 'insensitive' && mw.period === '2029-05', 'monthly scope filter exact');
    expect(
      Array.isArray(mw.status?.in) &&
        mw.status.in.length === 2 &&
        mw.status.in.includes(ExpenseVoucherStatus.APPROVED) &&
        mw.status.in.includes(ExpenseVoucherStatus.PAID),
      'only APPROVED and PAID counted for monthly'
    );

    const annual = makeMockDb({
      current: { fiscalYear: 2029, period: 'ANNUAL', category: 'CLEANING', allocatedAmount: '500000000.00' },
      committedSum: '100000000.00',
    });
    await approveBudget({
      id: 101,
      user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
      auditCtx: { actorUserId: 20 },
      prisma: annual.db,
    });
    const aw = annual.getLastAggregateWhere();
    expect(aw.category?.equals === 'CLEANING' && aw.category?.mode === 'insensitive' && aw.period?.startsWith === '2029-', 'annual scope filter uses fiscalYear prefix');
    expect(
      Array.isArray(aw.status?.in) &&
        aw.status.in.length === 2 &&
        aw.status.in.includes(ExpenseVoucherStatus.APPROVED) &&
        aw.status.in.includes(ExpenseVoucherStatus.PAID),
      'only APPROVED and PAID counted for annual'
    );
  });

  await test('Annual budget excludes ONLY APPROVED monthly budgets (ignores DRAFT/PENDING/REJECTED) & normalizes category', async () => {
    let lastWhere: any = null;
    const db: any = {
      $transaction: async (cb: any) => {
        const txClient: any = { ...db };
        delete txClient.$transaction;
        return cb(txClient);
      },
      $queryRaw: async () => [{ locked: 1 }],
      budget: {
        findUnique: async ({ select }: any) =>
          select
            ? { id: 202, fiscalYear: 2029, period: 'ANNUAL', category: '  Maintenance  ' }
            : {
                id: 202,
                fiscalYear: 2029,
                period: 'ANNUAL',
                category: '  Maintenance  ',
                allocatedAmount: new Prisma.Decimal('100000000.00'),
                approvedAmount: new Prisma.Decimal('0.00'),
                status: BudgetStatus.PENDING_APPROVAL,
                createdById: 10,
              },
        findMany: async ({ where }: any) => {
          expect(where.status === BudgetStatus.APPROVED, 'monthly override lookup must filter status=APPROVED only');
          expect(where.fiscalYear === 2029 && where.period?.not === 'ANNUAL', 'monthly override lookup filters fiscalYear and non-ANNUAL');
          return [
            { period: '2029-04', category: '  maintenance  ' },
            { period: '2029-07', category: 'MAINTENANCE' },
            { period: '2029-08', category: 'CLEANING' },
          ];
        },
        update: async ({ data }: any) => ({
          id: 202,
          fiscalYear: 2029,
          period: 'ANNUAL',
          category: '  Maintenance  ',
          ...data,
        }),
      },
      expenseVoucher: {
        aggregate: async ({ where }: any) => {
          lastWhere = where;
          return { _sum: { amount: new Prisma.Decimal('30000000.00') } };
        },
      },
      auditLog: { create: async ({ data }: any) => ({ id: 1, ...data }) },
    };

    const out = await approveBudget({
      id: 202,
      user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
      auditCtx: { actorUserId: 20 },
      prisma: db,
    });
    expect(out.status === BudgetStatus.APPROVED, 'annual budget approves cleanly');
    expect(lastWhere.category?.equals === 'MAINTENANCE' && lastWhere.category?.mode === 'insensitive', 'aggregate normalizes category');
    expect(
      lastWhere.period?.startsWith === '2029-' &&
        Array.isArray(lastWhere.period?.notIn) &&
        lastWhere.period.notIn.join(',') === '2029-04,2029-07',
      `expected notIn 2029-04,2029-07, got ${JSON.stringify(lastWhere.period)}`
    );
  });

  await test('Scope drift between initial read and post-lock re-read throws SCOPE_CHANGED (409)', async () => {
    const m = makeMockDb({
      initial: { fiscalYear: 2029, period: '2029-05', category: 'MAINTENANCE' },
      current: { fiscalYear: 2029, period: '2029-06', category: 'MAINTENANCE', allocatedAmount: '100000000.00' },
      committedSum: '0.00',
    });
    let msg = '';
    try {
      await approveBudget({
        id: 101,
        user: { id: 20, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
        auditCtx: { actorUserId: 20 },
        prisma: m.db,
      });
    } catch (e: any) {
      msg = String(e?.message || '');
    }
    expect(msg.startsWith('SCOPE_CHANGED:'), `expected SCOPE_CHANGED, got ${msg}`);
    expect(!m.wasUpdated(), 'budget must not be updated on stale scope');
  });

  await test('Maker-Checker blocks self-approval even with override and budgets.approve', async () => {
    const m = makeMockDb({
      current: {
        fiscalYear: 2029,
        period: '2029-05',
        category: 'MAINTENANCE',
        allocatedAmount: '100000000.00',
        createdById: 25,
      },
      committedSum: '120000000.00',
    });
    let msg = '';
    try {
      await approveBudget({
        id: 101,
        user: { id: 25, role: Role.ADMIN, permissions: ['budgets.approve'] } as any,
        allowOverBudget: true,
        overBudgetReason: 'Valid reason for override',
        auditCtx: { actorUserId: 25 },
        prisma: m.db,
      });
    } catch (e: any) {
      msg = String(e?.message || '');
    }
    expect(msg.startsWith('MAKER_CHECKER_VIOLATION:'), `expected MAKER_CHECKER_VIOLATION, got ${msg}`);
    expect(!m.wasUpdated(), 'budget must not be updated');
  });

  console.log(`\n📊 BUDGET APPROVAL UNIT TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
