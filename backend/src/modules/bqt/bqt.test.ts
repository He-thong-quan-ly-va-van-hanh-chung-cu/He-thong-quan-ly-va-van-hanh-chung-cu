// =========================================================================
// UNIT TESTS: BQT OVERSIGHT, SERVER THRESHOLD, MAKER-CHECKER & PII MASKING
// =========================================================================

import { ExpenseVoucherStatus, Prisma, Role } from '@prisma/client';
import {
  approveExpenseVoucher,
  rejectExpenseVoucher,
  resolveServerExpenseBqtThreshold,
  submitExpenseVoucher,
  voidExpenseVoucher,
} from '../finance/expense-approval.service';
import { DEFAULT_ROLE_PERMISSIONS } from '../rbac/rbac.catalog';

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

async function run() {
  console.log('\n🧪 BQT OVERSIGHT & EXPENSE THRESHOLD UNIT TESTS:');

  await test('BQT permissions exclude operational mutations & audit_logs.export', () => {
    const bqtPerms = new Set(DEFAULT_ROLE_PERMISSIONS[Role.BQT]);
    const adminPerms = new Set(DEFAULT_ROLE_PERMISSIONS[Role.ADMIN]);
    expect(bqtPerms.size === 0, 'BQT must have zero active default permissions');
    expect(adminPerms.has('finance.approve') && adminPerms.has('expenses.approve'), 'ADMIN must have finance.approve + expenses.approve');
    expect(adminPerms.has('reports.financial.view') && adminPerms.has('reports.financial.export'), 'ADMIN must have financial report perms');
    expect(!adminPerms.has('invoices.create') && !adminPerms.has('invoices.update') && !adminPerms.has('invoices.reconcile'), 'ADMIN cannot create/edit invoices');
    expect(!adminPerms.has('expenses.create'), 'ADMIN cannot create expenses directly');
  });

  const makeMockDb = (amountStr: string, status: ExpenseVoucherStatus, createdById = 10) => {
    const row: any = {
      id: 50,
      voucherNumber: 'PC-202612-T01',
      period: '2026-12',
      category: 'MAINTENANCE',
      amount: new Prisma.Decimal(amountStr),
      status,
      createdById,
    };
    const db: any = {
      $queryRaw: async () => [{ id: 50 }],
      $transaction: async (cb: any) => {
        const txClient: any = { ...db };
        delete txClient.$transaction;
        return cb(txClient);
      },
      buildingConfig: {
        findUnique: async () => ({ approvalThresholds: { expenseAdminMax: 5000000, requireBqtAbove: 20000000 } }),
      },
      accountingPeriod: { findUnique: async () => null },
      budget: { findFirst: async () => null },
      expenseVoucher: {
        findUnique: async () => ({ ...row }),
        update: async ({ data }: any) => {
          Object.assign(row, data);
          return { ...row };
        },
        aggregate: async () => ({ _sum: { amount: 0 } }),
      },
      auditLog: { create: async ({ data }: any) => ({ id: 1, ...data }) },
      notification: { create: async () => ({ id: 1 }) },
    };
    return { db, row };
  };

  await test('AUD-F06: voidExpenseVoucher enforces finance.approve & Maker-Checker on PENDING_ADMIN_APPROVAL and legacy PENDING_BQT_APPROVAL', async () => {
    const auditCtx = { actorUserId: 2, actorRole: Role.ADMIN, requestId: 'req-void-test' };
    const noFinUser = { id: 2, role: Role.ADMIN, permissions: ['expenses.approve'] } as any;
    const makerUser = { id: 10, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any;
    const okAdmin = { id: 2, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any;

    for (const status of [ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, ExpenseVoucherStatus.PENDING_BQT_APPROVAL]) {
      const m1 = makeMockDb('12000000.00', status, 10);
      let errNoFin = '';
      try {
        await voidExpenseVoucher(50, noFinUser, 'Hủy phiếu chi vượt ngưỡng', auditCtx, m1.db);
      } catch (e: any) {
        errNoFin = String(e?.message || '');
      }
      expect(errNoFin.startsWith('THRESHOLD_APPROVAL_REQUIRED:'), `${status}: missing finance.approve must throw THRESHOLD_APPROVAL_REQUIRED`);

      const m2 = makeMockDb('12000000.00', status, 10);
      let errMaker = '';
      try {
        await voidExpenseVoucher(50, makerUser, 'Maker tự hủy phiếu vượt ngưỡng', auditCtx, m2.db);
      } catch (e: any) {
        errMaker = String(e?.message || '');
      }
      expect(errMaker.startsWith('MAKER_CHECKER_VIOLATION:'), `${status}: maker void must throw MAKER_CHECKER_VIOLATION`);

      const m3 = makeMockDb('12000000.00', status, 10);
      const voided = await voidExpenseVoucher(50, okAdmin, 'Hủy hợp lệ bởi ADMIN độc lập', auditCtx, m3.db);
      expect(voided.status === ExpenseVoucherStatus.VOIDED, `${status}: independent ADMIN with finance.approve voids successfully`);
    }

    // Below-threshold PENDING_APPROVAL retains existing void behavior
    const mLow = makeMockDb('2000000.00', ExpenseVoucherStatus.PENDING_APPROVAL, 10);
    const lowVoided = await voidExpenseVoucher(50, noFinUser, 'Hủy phiếu dưới ngưỡng bình thường', auditCtx, mLow.db);
    expect(lowVoided.status === ExpenseVoucherStatus.VOIDED, 'Below-threshold PENDING_APPROVAL void still works with expenses.approve');
  });

  await test('Above-threshold submit transitions to PENDING_ADMIN_APPROVAL using server threshold', async () => {
    const { db, row } = makeMockDb('6000000.00', ExpenseVoucherStatus.DRAFT, 10);
    const out = await submitExpenseVoucher(50, { id: 10, role: Role.STAFF, permissions: ['expenses.create'] } as any, { actorUserId: 10 }, db);
    expect(out.requiresAdminApproval && row.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, 'must become PENDING_ADMIN_APPROVAL');
    expect(row.submittedById === 10, 'must record submittedById');
  });

  await test('Below-threshold submit stays PENDING_APPROVAL', async () => {
    const { db, row } = makeMockDb('4000000.00', ExpenseVoucherStatus.DRAFT, 10);
    const out = await submitExpenseVoucher(50, { id: 10, role: Role.STAFF, permissions: ['expenses.create'] } as any, { actorUserId: 10 }, db);
    expect(!out.requiresAdminApproval && row.status === ExpenseVoucherStatus.PENDING_APPROVAL, 'must stay PENDING_APPROVAL');
  });

  await test('Maker cannot self-approve PENDING_ADMIN_APPROVAL (throws MAKER_CHECKER_VIOLATION)', async () => {
    const { db } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, 20);
    let caught = '';
    try {
      await approveExpenseVoucher(50, { id: 20, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any, false, {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('MAKER_CHECKER_VIOLATION:'), `expected MAKER_CHECKER_VIOLATION, got ${caught}`);
  });

  await test('Submitter cannot self-approve PENDING_ADMIN_APPROVAL even when different from creator', async () => {
    const { db, row } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, 10);
    row.submittedById = 25;
    let caught = '';
    try {
      await approveExpenseVoucher(50, { id: 25, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any, false, {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('MAKER_CHECKER_VIOLATION:'), `expected MAKER_CHECKER_VIOLATION, got ${caught}`);
  });

  await test('User without finance.approve blocked from approving PENDING_ADMIN_APPROVAL and legacy PENDING_BQT_APPROVAL', async () => {
    const { db } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, 10);
    let caught = '';
    try {
      await approveExpenseVoucher(50, { id: 99, role: Role.STAFF, permissions: ['expenses.approve'] } as any, false, {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('THRESHOLD_APPROVAL_REQUIRED:'), `expected THRESHOLD_APPROVAL_REQUIRED, got ${caught}`);

    const legacy = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_BQT_APPROVAL, 10);
    let legacyCaught = '';
    try {
      await approveExpenseVoucher(50, { id: 99, role: Role.STAFF, permissions: ['expenses.approve'] } as any, false, {}, legacy.db);
    } catch (e: any) {
      legacyCaught = String(e?.message || '');
    }
    expect(legacyCaught.startsWith('THRESHOLD_APPROVAL_REQUIRED:'), `expected legacy THRESHOLD_APPROVAL_REQUIRED, got ${legacyCaught}`);
  });

  await test('Reject requires reason >= 3 chars', async () => {
    const { db } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_BQT_APPROVAL, 10);
    let caught = '';
    try {
      await rejectExpenseVoucher(50, { id: 20, role: Role.BQT, permissions: ['expenses.approve', 'finance.approve'] } as any, 'no', {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('BAD_INPUT:'), `expected BAD_INPUT, got ${caught}`);
  });

  const makeBudgetMockDb = (amountStr: string, usedStr: string, limitStr: string) => {
    const row: any = {
      id: 60,
      voucherNumber: 'PC-202612-BG1',
      period: '2026-12',
      category: 'MAINTENANCE',
      amount: new Prisma.Decimal(amountStr),
      status: ExpenseVoucherStatus.PENDING_APPROVAL,
      createdById: 10,
    };
    const audits: any[] = [];
    const db: any = {
      $queryRaw: async () => [{ id: 1 }],
      $transaction: async (cb: any) => {
        const txClient: any = { ...db };
        delete txClient.$transaction;
        return cb(txClient);
      },
      buildingConfig: {
        findUnique: async () => ({ approvalThresholds: { expenseAdminMax: 50000000, requireBqtAbove: 50000000 } }),
      },
      accountingPeriod: { findUnique: async () => null },
      budget: {
        findFirst: async () => ({
          id: 9,
          fiscalYear: 2026,
          period: '2026-12',
          category: 'MAINTENANCE',
          status: 'APPROVED',
          approvedAmount: new Prisma.Decimal(limitStr),
        }),
      },
      expenseVoucher: {
        findUnique: async () => ({ ...row }),
        aggregate: async () => ({ _sum: { amount: new Prisma.Decimal(usedStr) } }),
        update: async ({ data }: any) => {
          Object.assign(row, data);
          return { ...row };
        },
      },
      auditLog: {
        create: async ({ data }: any) => {
          audits.push(data);
          return { id: audits.length, ...data };
        },
      },
      notification: { create: async () => ({ id: 1 }) },
    };
    return { db, row, audits };
  };

  await test('Over-budget override BLOCKED (403) without budgets.approve even when allowOverBudget=true', async () => {
    const { db, row } = makeBudgetMockDb('20000000.00', '90000000.00', '100000000.00');
    let caught = '';
    try {
      await approveExpenseVoucher(
        60,
        { id: 25, role: Role.STAFF, permissions: ['expenses.approve'] } as any,
        true,
        { actorUserId: 25 },
        db,
        'Ly do hop le vuot ngan sach'
      );
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('BUDGET_OVERRIDE_FORBIDDEN:'), `expected BUDGET_OVERRIDE_FORBIDDEN, got ${caught}`);
    expect(row.status === ExpenseVoucherStatus.PENDING_APPROVAL, 'voucher must stay PENDING_APPROVAL');
  });

  await test('Over-budget override requires reason >= 5 chars even WITH budgets.approve', async () => {
    const { db } = makeBudgetMockDb('20000000.00', '90000000.00', '100000000.00');
    let caught = '';
    try {
      await approveExpenseVoucher(
        60,
        { id: 25, role: Role.BQT, permissions: ['expenses.approve', 'budgets.approve'] } as any,
        true,
        { actorUserId: 25 },
        db,
        'ok'
      );
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('BAD_INPUT:'), `expected BAD_INPUT, got ${caught}`);
  });

  await test('Over-budget override WITH budgets.approve and valid reason logs full audit details', async () => {
    const { db, row, audits } = makeBudgetMockDb('20000000.00', '90000000.00', '100000000.00');
    await approveExpenseVoucher(
      60,
      { id: 25, role: Role.BQT, permissions: ['expenses.approve', 'budgets.approve'] } as any,
      true,
      { actorUserId: 25 },
      db,
      'Sua chua khan cap bom nuoc toa nha'
    );
    expect(row.status === ExpenseVoucherStatus.APPROVED, 'voucher must be APPROVED');
    expect(audits[0]?.afterData?.overBudgetOverride === true, 'audit must flag overBudgetOverride');
    expect(audits[0]?.afterData?.overBudgetApprovedById === 25, 'audit must record approver id');
    expect(audits[0]?.afterData?.budgetUsedBefore === '90000000.00', 'audit must record used before');
    expect(audits[0]?.afterData?.budgetProjectedAfter === '110000000.00', 'audit must record projected after');
    expect(audits[0]?.afterData?.budgetLimit === '100000000.00', 'audit must record limit');
  });

  await test('Within-budget voucher approves WITHOUT budgets.approve even if allowOverBudget=true', async () => {
    const { db, row, audits } = makeBudgetMockDb('10000000.00', '70000000.00', '100000000.00');
    await approveExpenseVoucher(
      60,
      { id: 25, role: Role.STAFF, permissions: ['expenses.approve'] } as any,
      true,
      { actorUserId: 25 },
      db,
      null
    );
    expect(row.status === ExpenseVoucherStatus.APPROVED, 'voucher must be APPROVED');
    expect(audits[0]?.afterData?.overBudgetOverride === undefined, 'must NOT mark override when within budget');
  });

  await test('Legacy DB threshold 0 stays active in BOTH submit routing and Maker-Checker approve', async () => {
    const row: any = {
      id: 70,
      voucherNumber: 'PC-202612-LZ0',
      period: '2026-12',
      category: 'MAINTENANCE',
      amount: new Prisma.Decimal('1.00'),
      status: ExpenseVoucherStatus.DRAFT,
      createdById: 10,
    };
    const db: any = {
      $queryRaw: async () => [{ id: 70 }],
      $transaction: async (cb: any) => {
        const txClient: any = { ...db };
        delete txClient.$transaction;
        return cb(txClient);
      },
      buildingConfig: {
        findUnique: async () => ({ approvalThresholds: { expenseAdminMax: 0, requireBqtAbove: 20000000 } }),
      },
      accountingPeriod: { findUnique: async () => null },
      budget: {
        findMany: async () => [
          { id: 7, fiscalYear: 2026, period: '2026-12', category: 'MAINTENANCE', status: 'APPROVED', approvedAmount: new Prisma.Decimal('1000000.00') },
        ],
      },
      expenseVoucher: {
        findUnique: async () => ({ ...row }),
        aggregate: async () => ({ _sum: { amount: 0 } }),
        update: async ({ data }: any) => {
          Object.assign(row, data);
          return { ...row };
        },
      },
      auditLog: { create: async ({ data }: any) => ({ id: 1, ...data }) },
      notification: { create: async () => ({ id: 1 }) },
    };

    const resolved = await resolveServerExpenseBqtThreshold(db);
    expect(resolved !== null && resolved.eq(0), 'resolveServerExpenseBqtThreshold returns Decimal(0)');
    const sub = await submitExpenseVoucher(70, { id: 10, role: Role.STAFF, permissions: ['expenses.create'] } as any, { actorUserId: 10 }, db);
    expect(sub.requiresAdminApproval && row.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL, '1 VND routes to PENDING_ADMIN_APPROVAL when threshold is 0');
    let blocked = '';
    try {
      await approveExpenseVoucher(70, { id: 99, role: Role.ADMIN, permissions: ['expenses.approve'] } as any, false, {}, db);
    } catch (e: any) {
      blocked = String(e?.message || '');
    }
    expect(blocked.startsWith('THRESHOLD_APPROVAL_REQUIRED:'), `expected THRESHOLD_APPROVAL_REQUIRED, got ${blocked}`);
  });

  await test('Unbudgeted policy: default fails closed; opt-in requires allowUnbudgeted (NOT allowOverBudget) + budgets.approve + reason + CRITICAL audit', async () => {
    const mkUnbudDb = (approvalThresholds: Record<string, unknown>) => {
      const row: any = {
        id: 80,
        voucherNumber: 'PC-202612-UB1',
        period: '2026-12',
        category: 'PETTY_TEST',
        amount: new Prisma.Decimal('500000.00'),
        status: ExpenseVoucherStatus.PENDING_APPROVAL,
        createdById: 10,
      };
      const audits: any[] = [];
      const db: any = {
        $queryRaw: async () => [{ id: 80 }],
        $transaction: async (cb: any) => {
        const txClient: any = { ...db };
        delete txClient.$transaction;
        return cb(txClient);
      },
        buildingConfig: { findUnique: async () => ({ approvalThresholds }) },
        accountingPeriod: { findUnique: async () => null },
        budget: { findMany: async () => [] },
        expenseVoucher: {
          findUnique: async () => ({ ...row }),
          update: async ({ data }: any) => {
            Object.assign(row, data);
            return { ...row };
          },
        },
        auditLog: { create: async ({ data }: any) => { audits.push(data); return { id: audits.length, ...data }; } },
        notification: { create: async () => ({ id: 1 }) },
      };
      return { db, row, audits };
    };

    // Default (no allowUnbudgetedExpenses) blocks even if allowUnbudgeted=true and allowOverBudget=true
    const d1 = mkUnbudDb({ expenseAdminMax: 5000000 });
    let err1 = '';
    try {
      await approveExpenseVoucher(80, { id: 20, role: Role.BQT, permissions: ['expenses.approve', 'budgets.approve'] } as any, true, {}, d1.db, 'valid reason', true, 'valid reason');
    } catch (e: any) { err1 = String(e?.message || ''); }
    expect(err1.startsWith('BUDGET_REQUIRED:'), `default must fail closed, got ${err1}`);

    // Opt-in allowUnbudgetedExpenses=true still rejects allowOverBudget=true alone
    const d2 = mkUnbudDb({ expenseAdminMax: 5000000, allowUnbudgetedExpenses: true });
    let err2 = '';
    try {
      await approveExpenseVoucher(80, { id: 20, role: Role.BQT, permissions: ['expenses.approve', 'budgets.approve'] } as any, true, {}, d2.db, 'over budget reason only', false, null);
    } catch (e: any) { err2 = String(e?.message || ''); }
    expect(err2.startsWith('BUDGET_REQUIRED:'), `allowOverBudget must NOT bypass unbudgeted policy, got ${err2}`);

    // Opt-in requires budgets.approve
    let err3 = '';
    try {
      await approveExpenseVoucher(80, { id: 20, role: Role.STAFF, permissions: ['expenses.approve'] } as any, false, {}, d2.db, null, true, 'valid reason here');
    } catch (e: any) { err3 = String(e?.message || ''); }
    expect(err3.startsWith('BUDGET_OVERRIDE_FORBIDDEN:'), `expected BUDGET_OVERRIDE_FORBIDDEN, got ${err3}`);

    // Opt-in succeeds with allowUnbudgeted=true + budgets.approve + unbudgetedReason -> CRITICAL audit
    await approveExpenseVoucher(80, { id: 20, role: Role.BQT, permissions: ['expenses.approve', 'budgets.approve'] } as any, false, {}, d2.db, null, true, 'Chi phi khan cap duyet ngoai');
    expect(d2.row.status === ExpenseVoucherStatus.APPROVED, 'opt-in override must approve');
    expect(d2.audits[0]?.severity === 'CRITICAL' && d2.audits[0]?.afterData?.budgetState === 'NO_APPROVED_BUDGET', 'must log CRITICAL NO_APPROVED_BUDGET audit');

    // Explicit unbudgetedAllowedCategories succeeds cleanly with EXEMPT_BY_POLICY
    const d3 = mkUnbudDb({ expenseAdminMax: 5000000, unbudgetedAllowedCategories: ['petty_test'] });
    await approveExpenseVoucher(80, { id: 20, role: Role.STAFF, permissions: ['expenses.approve'] } as any, false, {}, d3.db, null, false, null);
    expect(d3.row.status === ExpenseVoucherStatus.APPROVED && d3.audits[0]?.afterData?.budgetState === 'EXEMPT_BY_POLICY', 'exempt category approves cleanly');
  });

  console.log(`\n📊 BQT UNIT TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
