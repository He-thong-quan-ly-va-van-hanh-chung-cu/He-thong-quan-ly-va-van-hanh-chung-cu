// =========================================================================
// UNIT TESTS: BQT OVERSIGHT, SERVER THRESHOLD, MAKER-CHECKER & PII MASKING
// =========================================================================

import { ExpenseVoucherStatus, Prisma, Role } from '@prisma/client';
import {
  approveExpenseVoucher,
  rejectExpenseVoucher,
  submitExpenseVoucher,
} from '../finance/expense-approval.service';
import { sanitizeAuditEntryForBqt } from './bqt.service';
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
    expect(bqtPerms.has('finance.approve') && bqtPerms.has('expenses.approve'), 'BQT must have finance.approve + expenses.approve');
    expect(bqtPerms.has('reports.financial.view') && bqtPerms.has('reports.financial.export'), 'BQT must have financial report perms');
    expect(!bqtPerms.has('invoices.create') && !bqtPerms.has('invoices.update') && !bqtPerms.has('invoices.reconcile'), 'BQT cannot edit invoices/payments');
    expect(!bqtPerms.has('users.create') && !bqtPerms.has('users.manage_permissions'), 'BQT cannot manage staff/RBAC');
    expect(!bqtPerms.has('settings.manage_settings') && !bqtPerms.has('audit_logs.export'), 'BQT cannot change settings or export raw audit logs');
  });

  await test('sanitizeAuditEntryForBqt strips ipAddress, userAgent, beforeData & afterData', () => {
    const safe = sanitizeAuditEntryForBqt({
      id: 1,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: '5',
      severity: 'INFO',
      actorRole: 'STAFF',
      actorDepartment: 'ACCOUNTING',
      actorUser: { fullName: 'KT A' },
      ipAddress: '10.0.0.1',
      userAgent: 'SecretBrowser/1.0',
      beforeData: { token: 'SECRET' },
      afterData: { phone: '0901234567' },
      createdAt: new Date('2026-12-27T00:00:00Z'),
    });
    expect((safe as any).ipAddress === undefined && (safe as any).userAgent === undefined, 'must strip IP/UA');
    expect((safe as any).beforeData === undefined && (safe as any).afterData === undefined, 'must strip raw before/after');
    expect(safe.actorName === 'KT A', 'preserves safe actorName');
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
      $transaction: async (cb: any) => cb(db),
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

  await test('Above-threshold submit transitions to PENDING_BQT_APPROVAL using server threshold', async () => {
    const { db, row } = makeMockDb('6000000.00', ExpenseVoucherStatus.DRAFT, 10);
    const out = await submitExpenseVoucher(50, { id: 10, role: Role.STAFF, permissions: ['expenses.create'] } as any, { actorUserId: 10 }, db);
    expect(out.requiresBqtApproval && row.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL, 'must become PENDING_BQT_APPROVAL');
  });

  await test('Below-threshold submit stays PENDING_APPROVAL', async () => {
    const { db, row } = makeMockDb('4000000.00', ExpenseVoucherStatus.DRAFT, 10);
    const out = await submitExpenseVoucher(50, { id: 10, role: Role.STAFF, permissions: ['expenses.create'] } as any, { actorUserId: 10 }, db);
    expect(!out.requiresBqtApproval && row.status === ExpenseVoucherStatus.PENDING_APPROVAL, 'must stay PENDING_APPROVAL');
  });

  await test('Maker cannot self-approve PENDING_BQT_APPROVAL (throws MAKER_CHECKER_VIOLATION)', async () => {
    const { db } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_BQT_APPROVAL, 20);
    let caught = '';
    try {
      await approveExpenseVoucher(50, { id: 20, role: Role.BQT, permissions: ['expenses.approve', 'finance.approve'] } as any, false, {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('MAKER_CHECKER_VIOLATION:'), `expected MAKER_CHECKER_VIOLATION, got ${caught}`);
  });

  await test('ADMIN without finance.approve blocked from approving PENDING_BQT_APPROVAL', async () => {
    const { db } = makeMockDb('6000000.00', ExpenseVoucherStatus.PENDING_BQT_APPROVAL, 10);
    let caught = '';
    try {
      await approveExpenseVoucher(50, { id: 99, role: Role.ADMIN, permissions: ['expenses.approve'] } as any, false, {}, db);
    } catch (e: any) {
      caught = String(e?.message || '');
    }
    expect(caught.startsWith('THRESHOLD_APPROVAL_REQUIRED:'), `expected THRESHOLD_APPROVAL_REQUIRED, got ${caught}`);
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
      $transaction: async (cb: any) => cb(db),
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

  console.log(`\n📊 BQT UNIT TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
