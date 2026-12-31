// =========================================================================
// INTEGRATION TEST SUITE 20/20: MAINTENANCE BATCH 1
// FINANCIAL CONCURRENCY & REPORT CONSISTENCY HARDENING (POSTGRESQL 16)
//   - P1-01: AccountingPeriod advisory lock concurrency (Cases A, B, C, D)
//   - P1-02: Approved Expense void budget scope lock (both orders + approveBudget)
//   - P1-03: Budget vs Actual scope isolation (all 9 acceptance cases)
//   - P1-04: REPEATABLE READ report & CSV/XLSX export snapshot consistency
// Uses real 2-connection PostgreSQL 16 synchronization barriers + pg_locks
// waiter verification (NOT setTimeout-only fake race simulation).
// =========================================================================

import zlib from 'zlib';
import {
  AccountingPeriodStatus,
  BudgetStatus,
  ExpenseVoucherStatus,
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  PaymentMethod,
  Prisma,
  ReportExportJobStatus,
  Role,
  StaffDepartment,
} from '@prisma/client';
import { hashPassword } from '../../common/utils/security';
import { ResourceTracker } from '../../test/integration-setup';
import {
  ACCOUNTING_PERIOD_LOCK_NAMESPACE,
  assertPeriodOpen,
} from './finance.policy';
import {
  closeAccountingPeriod,
  lockAccountingPeriod,
  reopenAccountingPeriod,
} from './periods.controller';
import {
  approveExpenseVoucher,
  BUDGET_SCOPE_LOCK_NAMESPACE,
  voidExpenseVoucher,
} from './expense-approval.service';
import { approveBudget } from './budget-approval.service';
import { getFinancialReport } from '../reports/reports.financial.service';
import { generateExportFile } from '../reports/reports.export.service';
import { processNextReportExportJob } from '../reports/reports.export.worker';
import { extractZipEntries } from '../reports/export-xlsx';
import { validateReportFilters } from '../reports/reports.validator';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (val: T | PromiseLike<T>) => void;
  reject: (err?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (val: T | PromiseLike<T>) => void;
  let reject!: (err?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Deterministically waits until PostgreSQL reports a blocked transaction waiter
 * (`pg_locks.granted = false`) on the exact advisory lock `(namespace, hashtext(key))`.
 */
async function waitForAdvisoryLockWaiter(
  prisma: any,
  namespace: number,
  key: string,
  timeoutMs = 5000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<Array<{ waiting: number }>>`
      SELECT COUNT(*)::int AS waiting
      FROM pg_locks
      WHERE locktype = 'advisory'
        AND granted = false
        AND classid = (${namespace}::int)::oid
        AND objid = (hashtext(${key}))::oid
    `;
    if (Number(rows?.[0]?.waiting ?? 0) > 0) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  return false;
}

export async function runBatch1FinancialHardeningIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n================================================================');
  console.log('🛡️  SUITE 20/20: MAINTENANCE BATCH 1 — CONCURRENCY & SNAPSHOT');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  const assert = (cond: boolean, label: string, detail?: string) => {
    if (cond) {
      console.log(`  ✅ [PASS] ${label}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
      failed++;
    }
  };

  const RUN = `b1_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdPeriods: string[] = [];
  const createdExpenseIds: number[] = [];
  const createdBudgetIds: number[] = [];
  const createdJobIds: number[] = [];
  const createdOverrideUserIds: number[] = [];
  let origConfig: any = null;

  try {
    origConfig = await prisma.buildingConfig.findUnique({ where: { id: 1 } });
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: {
        timezone: 'Asia/Ho_Chi_Minh',
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
          invoiceBqtAbove: 500_000_000,
          adjustmentBqtAbove: 500_000_000,
          reversalBqtAbove: 500_000_000,
          allowUnbudgetedExpenses: false,
        },
      },
      create: {
        id: 1,
        timezone: 'Asia/Ho_Chi_Minh',
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
          invoiceBqtAbove: 500_000_000,
          adjustmentBqtAbove: 500_000_000,
          reversalBqtAbove: 500_000_000,
          allowUnbudgetedExpenses: false,
        },
      },
    });

    const pwHash = await hashPassword('Batch1Test!123');
    const mkUser = async (suffix: string, role: Role, department: StaffDepartment | null = null) => {
      const u = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`,
          password: pwHash,
          fullName: `Batch1 ${suffix}`,
          email: `${RUN}_${suffix}@test.local`,
          role,
          department,
          isActive: true,
          isApproved: true,
        },
      });
      tracker.trackUser(u.id);
      return u;
    };

    const makerDb = await mkUser('maker', Role.STAFF, StaffDepartment.ACCOUNTING);
    const bqt1Db = await mkUser('adm1', Role.ADMIN, null);
    const bqt2Db = await mkUser('adm2', Role.ADMIN, null);
    const adminDb = await mkUser('admin', Role.ADMIN, null);
    const revokedDb = await mkUser('revoked', Role.ADMIN, null);

    const bqt1 = {
      id: bqt1Db.id,
      role: Role.ADMIN,
      department: null,
      username: bqt1Db.username,
      fullName: bqt1Db.fullName,
      permissions: [
        'expenses.approve',
        'expenses.create',
        'budgets.approve',
        'finance.approve',
        'accounting_periods.manage',
        'accounting_periods.reopen',
        'reports.financial.view',
        'reports.financial.export',
      ],
    } as NonNullable<Express.Request['user']>;

    const bqt2 = {
      ...bqt1,
      id: bqt2Db.id,
      username: bqt2Db.username,
      fullName: bqt2Db.fullName,
    } as NonNullable<Express.Request['user']>;

    const adminUser = {
      id: adminDb.id,
      role: Role.ADMIN,
      department: null,
      username: adminDb.username,
      fullName: adminDb.fullName,
      permissions: [
        'expenses.approve',
        'budgets.approve',
        'finance.approve',
        'accounting_periods.manage',
        'accounting_periods.reopen',
        'reports.financial.view',
        'reports.financial.export',
      ],
    } as NonNullable<Express.Request['user']>;

    const auditCtx = (user: any, tag: string) => ({
      actorUserId: user.id,
      actorRole: user.role,
      requestId: `${RUN}_${tag}`,
      userAgent: 'batch1-integration-test/1.0',
    });

    let voucherSeq = 0;
    const mkVoucher = async (opts: {
      period: string;
      category: string;
      amount: string;
      status: ExpenseVoucherStatus;
      expenseDate?: Date;
      createdById?: number;
      approvedById?: number | null;
      paidById?: number | null;
      paidAt?: Date | null;
    }) => {
      voucherSeq += 1;
      const v = await prisma.expenseVoucher.create({
        data: {
          voucherNumber: `PC-${RUN}-${voucherSeq}`,
          expenseDate: opts.expenseDate ?? new Date(`${opts.period}-10T05:00:00.000Z`),
          period: opts.period,
          category: opts.category,
          description: `Batch1 voucher ${voucherSeq}`,
          amount: new Prisma.Decimal(opts.amount),
          paymentMethod: PaymentMethod.BANK_TRANSFER,
          status: opts.status,
          createdById: opts.createdById ?? makerDb.id,
          approvedById: opts.approvedById ?? (opts.status === ExpenseVoucherStatus.APPROVED || opts.status === ExpenseVoucherStatus.PAID ? bqt1.id : null),
          approvedAt: opts.status === ExpenseVoucherStatus.APPROVED || opts.status === ExpenseVoucherStatus.PAID ? new Date() : null,
          paidById: opts.paidById ?? (opts.status === ExpenseVoucherStatus.PAID ? adminDb.id : null),
          paidAt: opts.paidAt ?? (opts.status === ExpenseVoucherStatus.PAID ? new Date() : null),
        },
      });
      createdExpenseIds.push(v.id);
      return v;
    };

    const mkBudget = async (opts: {
      fiscalYear: number;
      period: string;
      category: string;
      amount: string;
      status: BudgetStatus;
      createdById?: number;
    }) => {
      const b = await prisma.budget.create({
        data: {
          fiscalYear: opts.fiscalYear,
          period: opts.period,
          category: opts.category,
          allocatedAmount: new Prisma.Decimal(opts.amount),
          approvedAmount: opts.status === BudgetStatus.APPROVED ? new Prisma.Decimal(opts.amount) : new Prisma.Decimal('0.00'),
          status: opts.status,
          createdById: opts.createdById ?? makerDb.id,
          approvedById: opts.status === BudgetStatus.APPROVED ? bqt1.id : null,
          approvedAt: opts.status === BudgetStatus.APPROVED ? new Date() : null,
        },
      });
      createdBudgetIds.push(b.id);
      return b;
    };

    const room = await prisma.room.create({
      data: {
        roomNumber: `B1-${RUN.slice(-6)}`,
        floor: 9,
        area: 72.5,
      },
    });
    tracker.trackRoom(room.id);

    // =========================================================================
    // P1-01: ACCOUNTING PERIOD CONCURRENCY HARDENING
    // =========================================================================
    console.log('--- P1-01: AccountingPeriod advisory lock concurrency ---');

    // Guard check: root PrismaClient rejected when passed to assertPeriodOpen without allowReadOnlyOutsideTx
    let rootRejected = false;
    try {
      await assertPeriodOpen('2091-01', prisma);
    } catch (err: any) {
      rootRejected = String(err?.message || '').startsWith('PERIOD_LOCK_REQUIRED:');
    }
    assert(rootRejected, 'P1-01: assertPeriodOpen rejects root PrismaClient outside transaction');

    // Case A: Write acquires period lock first (NO AccountingPeriod row yet!), CLOSE arrives second
    {
      const periodA = '2091-01';
      createdPeriods.push(periodA);
      const tx1HoldingLock = createDeferred<void>();
      const releaseTx1 = createDeferred<void>();
      let closeFinishedBeforeTx1Release = false;

      const writePromise = prisma.$transaction(async (tx: any) => {
        await assertPeriodOpen(periodA, tx);
        tx1HoldingLock.resolve();
        await releaseTx1.promise;
        const v = await tx.expenseVoucher.create({
          data: {
            voucherNumber: `PC-${RUN}-P101A-1`,
            expenseDate: new Date(`${periodA}-10T05:00:00.000Z`),
            period: periodA,
            category: `B1_P101_${RUN}`,
            description: 'Case A write before CLOSE',
            amount: new Prisma.Decimal('100000.00'),
            paymentMethod: PaymentMethod.BANK_TRANSFER,
            status: ExpenseVoucherStatus.DRAFT,
            createdById: makerDb.id,
          },
        });
        createdExpenseIds.push(v.id);
        return v;
      });

      await tx1HoldingLock.promise;
      const closePromise = closeAccountingPeriod({
        period: periodA,
        user: bqt1,
        reason: 'Case A close after write',
        auditCtx: auditCtx(bqt1, 'p101a_close'),
        prismaClient: prisma,
      }).then((res: any) => {
        if (!closeFinishedBeforeTx1Release) closeFinishedBeforeTx1Release = false;
        return res;
      });

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, ACCOUNTING_PERIOD_LOCK_NAMESPACE, periodA);
      assert(sawWaiter, 'P1-01 Case A: CLOSE genuinely blocked on pg_advisory_xact_lock (even with missing AccountingPeriod row)');

      releaseTx1.resolve();
      const [writeRes, closeRes] = await Promise.all([writePromise, closePromise]);

      let postCloseRejected = false;
      try {
        await prisma.$transaction(async (tx: any) => {
          await assertPeriodOpen(periodA, tx);
        });
      } catch (err: any) {
        postCloseRejected = String(err?.message || '').startsWith('PERIOD_LOCKED:');
      }

      assert(
        Boolean(writeRes?.id) &&
          closeRes?.status === AccountingPeriodStatus.CLOSED &&
          postCloseRejected,
        'P1-01 Case A: Write commits first, CLOSE finishes after, subsequent write rejected with PERIOD_LOCKED'
      );
    }

    // Case B: CLOSE acquires period lock first, Write arrives second and must be rejected
    {
      const periodB = '2091-02';
      createdPeriods.push(periodB);
      const closeHoldingLock = createDeferred<void>();
      const releaseClose = createDeferred<void>();

      const closePromise = closeAccountingPeriod({
        period: periodB,
        user: bqt1,
        reason: 'Case B close first',
        auditCtx: auditCtx(bqt1, 'p101b_close'),
        prismaClient: prisma,
        onLockAcquired: async () => {
          closeHoldingLock.resolve();
          await releaseClose.promise;
        },
      });

      await closeHoldingLock.promise;
      const writePromise = prisma.$transaction(async (tx: any) => {
        await assertPeriodOpen(periodB, tx);
        const v = await tx.expenseVoucher.create({
          data: {
            voucherNumber: `PC-${RUN}-P101B-1`,
            expenseDate: new Date(`${periodB}-10T05:00:00.000Z`),
            period: periodB,
            category: `B1_P101_${RUN}`,
            description: 'Case B write must fail',
            amount: new Prisma.Decimal('100000.00'),
            paymentMethod: PaymentMethod.BANK_TRANSFER,
            status: ExpenseVoucherStatus.DRAFT,
            createdById: makerDb.id,
          },
        });
        createdExpenseIds.push(v.id);
        return v;
      });

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, ACCOUNTING_PERIOD_LOCK_NAMESPACE, periodB);
      assert(sawWaiter, 'P1-01 Case B: Write genuinely blocked behind CLOSE advisory lock');

      releaseClose.resolve();
      await closePromise;

      let writeRejected = false;
      try {
        await writePromise;
      } catch (err: any) {
        writeRejected = String(err?.message || '').startsWith('PERIOD_LOCKED:');
      }
      const leakedCount = await prisma.expenseVoucher.count({
        where: { voucherNumber: `PC-${RUN}-P101B-1` },
      });

      assert(
        writeRejected && leakedCount === 0,
        'P1-01 Case B: Write re-reads CLOSED after CLOSE commits and is rejected with zero leaked voucher'
      );
    }

    // Case C: LOCK vs CLOSE concurrently (both orders)
    {
      const periodC1 = '2091-03';
      createdPeriods.push(periodC1);
      const closeHold = createDeferred<void>();
      const releaseClose = createDeferred<void>();

      const pClose = closeAccountingPeriod({
        period: periodC1,
        user: bqt1,
        reason: 'Case C1 close wins',
        auditCtx: auditCtx(bqt1, 'p101c1_close'),
        prismaClient: prisma,
        onLockAcquired: async () => {
          closeHold.resolve();
          await releaseClose.promise;
        },
      });
      await closeHold.promise;

      const pLock = lockAccountingPeriod({
        period: periodC1,
        user: bqt2,
        reason: 'Case C1 lock after close',
        auditCtx: auditCtx(bqt2, 'p101c1_lock'),
        prismaClient: prisma,
      });

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, ACCOUNTING_PERIOD_LOCK_NAMESPACE, periodC1);
      releaseClose.resolve();
      await pClose;

      let lockRejected = false;
      try {
        await pLock;
      } catch (err: any) {
        lockRejected = String(err?.message || '').startsWith('INVALID_STATE:');
      }
      const rowC1 = await prisma.accountingPeriod.findUnique({ where: { period: periodC1 } });
      assert(
        sawWaiter && lockRejected && rowC1?.status === AccountingPeriodStatus.CLOSED,
        'P1-01 Case C1: CLOSE before LOCK keeps CLOSED and rejects LOCK with INVALID_STATE'
      );

      const periodC2 = '2091-04';
      createdPeriods.push(periodC2);
      const lockHold = createDeferred<void>();
      const releaseLock = createDeferred<void>();

      const pLock2 = lockAccountingPeriod({
        period: periodC2,
        user: bqt1,
        reason: 'Case C2 lock first',
        auditCtx: auditCtx(bqt1, 'p101c2_lock'),
        prismaClient: prisma,
        onLockAcquired: async () => {
          lockHold.resolve();
          await releaseLock.promise;
        },
      });
      await lockHold.promise;

      const pClose2 = closeAccountingPeriod({
        period: periodC2,
        user: bqt2,
        reason: 'Case C2 close second',
        auditCtx: auditCtx(bqt2, 'p101c2_close'),
        prismaClient: prisma,
      });
      const sawWaiter2 = await waitForAdvisoryLockWaiter(prisma, ACCOUNTING_PERIOD_LOCK_NAMESPACE, periodC2);
      releaseLock.resolve();
      await Promise.all([pLock2, pClose2]);
      const rowC2 = await prisma.accountingPeriod.findUnique({ where: { period: periodC2 } });
      assert(
        sawWaiter2 && rowC2?.status === AccountingPeriodStatus.CLOSED,
        'P1-01 Case C2: LOCK before CLOSE transitions cleanly OPEN -> LOCKED -> CLOSED'
      );
    }

    // Case D: REOPEN concurrently with financial Write
    {
      const periodD = '2091-05';
      createdPeriods.push(periodD);
      await closeAccountingPeriod({
        period: periodD,
        user: bqt1,
        reason: 'Initial close for Case D',
        auditCtx: auditCtx(bqt1, 'p101d_init_close'),
        prismaClient: prisma,
      });

      const reopenHold = createDeferred<void>();
      const releaseReopen = createDeferred<void>();

      const pReopen = reopenAccountingPeriod({
        period: periodD,
        user: bqt2,
        reason: 'Reopen for Case D verification',
        auditCtx: auditCtx(bqt2, 'p101d_reopen'),
        prismaClient: prisma,
        onLockAcquired: async () => {
          reopenHold.resolve();
          await releaseReopen.promise;
        },
      });
      await reopenHold.promise;

      const pWrite = prisma.$transaction(async (tx: any) => {
        await assertPeriodOpen(periodD, tx);
        const v = await tx.expenseVoucher.create({
          data: {
            voucherNumber: `PC-${RUN}-P101D-1`,
            expenseDate: new Date(`${periodD}-10T05:00:00.000Z`),
            period: periodD,
            category: `B1_P101_${RUN}`,
            description: 'Case D write after reopen',
            amount: new Prisma.Decimal('100000.00'),
            paymentMethod: PaymentMethod.BANK_TRANSFER,
            status: ExpenseVoucherStatus.DRAFT,
            createdById: makerDb.id,
          },
        });
        createdExpenseIds.push(v.id);
        return v;
      });

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, ACCOUNTING_PERIOD_LOCK_NAMESPACE, periodD);
      releaseReopen.resolve();
      const [reopenRow, writeRow] = await Promise.all([pReopen, pWrite]);
      assert(
        sawWaiter &&
          reopenRow.status === AccountingPeriodStatus.OPEN &&
          Boolean(writeRow?.id),
        'P1-01 Case D: Write waits for REOPEN advisory lock, sees OPEN, and succeeds'
      );
    }

    // =========================================================================
    // P1-02: APPROVED EXPENSE VOID BUDGET SCOPE LOCK (BOTH ORDERS + APPROVE BUDGET)
    // =========================================================================
    console.log('\n--- P1-02: Approved Expense Void Budget Scope Lock ---');

    // Order 1: void(E1=8M APPROVED) acquires lock first -> approve(E2=5M PENDING) waits & succeeds (final=5M)
    {
      const cat1 = `B1_P102_O1_${RUN}`.toUpperCase();
      const scopeKey1 = `2091:${cat1.toLowerCase()}`;
      await mkBudget({ fiscalYear: 2091, period: 'ANNUAL', category: cat1, amount: '10000000.00', status: BudgetStatus.APPROVED });
      const e1 = await mkVoucher({ period: '2091-06', category: cat1, amount: '8000000.00', status: ExpenseVoucherStatus.APPROVED });
      const e2 = await mkVoucher({ period: '2091-07', category: cat1, amount: '5000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });

      const voidHold = createDeferred<void>();
      const releaseVoid = createDeferred<void>();

      const pVoid = voidExpenseVoucher(
        e1.id,
        bqt1,
        'Order 1 void approved voucher',
        auditCtx(bqt1, 'p102_o1_void'),
        prisma,
        {
          onBudgetScopeLocked: async () => {
            voidHold.resolve();
            await releaseVoid.promise;
          },
        }
      );
      await voidHold.promise;

      const pApprove = approveExpenseVoucher(
        e2.id,
        bqt2,
        false,
        auditCtx(bqt2, 'p102_o1_approve'),
        prisma
      );

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, BUDGET_SCOPE_LOCK_NAMESPACE, scopeKey1);
      releaseVoid.resolve();
      const [voidRes, appRes] = await Promise.all([pVoid, pApprove]);

      const committed = await prisma.expenseVoucher.aggregate({
        where: { category: cat1, period: { startsWith: '2091-' }, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
        _sum: { amount: true },
      });
      const audits = await prisma.auditLog.findMany({
        where: { entityType: 'ExpenseVoucher', entityId: { in: [String(e1.id), String(e2.id)] } },
        select: { action: true, entityId: true },
      });
      assert(
        sawWaiter &&
          voidRes.status === ExpenseVoucherStatus.VOIDED &&
          appRes.status === ExpenseVoucherStatus.APPROVED &&
          new Prisma.Decimal(committed._sum.amount || 0).eq(new Prisma.Decimal('5000000.00')) &&
          audits.some((a: any) => a.entityId === String(e1.id) && a.action === 'EXPENSE_VOUCHER_VOIDED') &&
          audits.some((a: any) => a.entityId === String(e2.id) && a.action === 'EXPENSE_VOUCHER_APPROVED'),
        'P1-02 Order 1: void(E1) blocks approve(E2) on budget scope lock; E2 approves cleanly, committed=5M, AuditLog exact'
      );
    }

    // Order 2 (Reverse): approve(E2=5M PENDING) acquires lock first (8M+5M=13M>10M) -> rejected; void(E1) finishes -> committed=0
    {
      const cat2 = `B1_P102_O2_${RUN}`.toUpperCase();
      const scopeKey2 = `2091:${cat2.toLowerCase()}`;
      await mkBudget({ fiscalYear: 2091, period: 'ANNUAL', category: cat2, amount: '10000000.00', status: BudgetStatus.APPROVED });
      const e1 = await mkVoucher({ period: '2091-06', category: cat2, amount: '8000000.00', status: ExpenseVoucherStatus.APPROVED });
      const e2 = await mkVoucher({ period: '2091-07', category: cat2, amount: '5000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });

      const approveHold = createDeferred<void>();
      const releaseApprove = createDeferred<void>();

      const pApprove = approveExpenseVoucher(
        e2.id,
        bqt2,
        false,
        auditCtx(bqt2, 'p102_o2_approve'),
        prisma,
        null,
        false,
        null,
        {
          onBudgetScopeLocked: async () => {
            approveHold.resolve();
            await releaseApprove.promise;
          },
        }
      );
      await approveHold.promise;

      const pVoid = voidExpenseVoucher(
        e1.id,
        bqt1,
        'Order 2 void waits for approve',
        auditCtx(bqt1, 'p102_o2_void'),
        prisma
      );

      const sawWaiter = await waitForAdvisoryLockWaiter(prisma, BUDGET_SCOPE_LOCK_NAMESPACE, scopeKey2);
      releaseApprove.resolve();

      let approveRejected = false;
      try {
        await pApprove;
      } catch (err: any) {
        approveRejected = String(err?.message || '').startsWith('BUDGET_EXCEEDED:');
      }
      const voidRes = await pVoid;

      const committed = await prisma.expenseVoucher.aggregate({
        where: { category: cat2, period: { startsWith: '2091-' }, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
        _sum: { amount: true },
      });
      const audits = await prisma.auditLog.findMany({
        where: { entityType: 'ExpenseVoucher', entityId: { in: [String(e1.id), String(e2.id)] } },
        select: { action: true, entityId: true },
      });
      assert(
        sawWaiter &&
          approveRejected &&
          voidRes.status === ExpenseVoucherStatus.VOIDED &&
          new Prisma.Decimal(committed._sum.amount || 0).eq(new Prisma.Decimal('0.00')) &&
          audits.some((a: any) => a.entityId === String(e1.id) && a.action === 'EXPENSE_VOUCHER_VOIDED') &&
          !audits.some((a: any) => a.entityId === String(e2.id) && a.action === 'EXPENSE_VOUCHER_APPROVED'),
        'P1-02 Order 2: approve(E2) first rejects BUDGET_EXCEEDED (no overspend), void(E1) commits after, AuditLog exact'
      );
    }

    // Order 3: approveBudget vs voidExpenseVoucher (both orders)
    {
      const cat3a = `B1_P102_BA_${RUN}`.toUpperCase();
      const scopeKey3a = `2091:${cat3a.toLowerCase()}`;
      const budA = await mkBudget({ fiscalYear: 2091, period: 'ANNUAL', category: cat3a, amount: '5000000.00', status: BudgetStatus.PENDING_APPROVAL });
      const eA = await mkVoucher({ period: '2091-08', category: cat3a, amount: '8000000.00', status: ExpenseVoucherStatus.APPROVED });

      const voidHold = createDeferred<void>();
      const releaseVoid = createDeferred<void>();
      const pVoid = voidExpenseVoucher(eA.id, bqt1, 'Void before budget approval', auditCtx(bqt1, 'p102_ba_void'), prisma, {
        onBudgetScopeLocked: async () => {
          voidHold.resolve();
          await releaseVoid.promise;
        },
      });
      await voidHold.promise;

      const pBud = approveBudget({
        id: budA.id,
        user: bqt2,
        allowOverBudget: false,
        auditCtx: auditCtx(bqt2, 'p102_ba_bud'),
        prisma,
      });
      const sawWaiterA = await waitForAdvisoryLockWaiter(prisma, BUDGET_SCOPE_LOCK_NAMESPACE, scopeKey3a);
      releaseVoid.resolve();
      const [, budARes] = await Promise.all([pVoid, pBud]);
      assert(
        sawWaiterA && budARes.status === BudgetStatus.APPROVED,
        'P1-02 Order 3A: void(8M) before approveBudget(5M) allows approval cleanly via shared scope lock'
      );

      const cat3b = `B1_P102_BB_${RUN}`.toUpperCase();
      const scopeKey3b = `2091:${cat3b.toLowerCase()}`;
      const budB = await mkBudget({ fiscalYear: 2091, period: 'ANNUAL', category: cat3b, amount: '5000000.00', status: BudgetStatus.PENDING_APPROVAL });
      const eB = await mkVoucher({ period: '2091-08', category: cat3b, amount: '8000000.00', status: ExpenseVoucherStatus.APPROVED });

      const budHold = createDeferred<void>();
      const releaseBud = createDeferred<void>();
      const pBudB = approveBudget({
        id: budB.id,
        user: bqt2,
        allowOverBudget: false,
        auditCtx: auditCtx(bqt2, 'p102_bb_bud'),
        prisma,
        onBudgetScopeLocked: async () => {
          budHold.resolve();
          await releaseBud.promise;
        },
      });
      await budHold.promise;

      const pVoidB = voidExpenseVoucher(eB.id, bqt1, 'Void waits behind budget approval', auditCtx(bqt1, 'p102_bb_void'), prisma);
      const sawWaiterB = await waitForAdvisoryLockWaiter(prisma, BUDGET_SCOPE_LOCK_NAMESPACE, scopeKey3b);
      releaseBud.resolve();

      let budBRejected = false;
      try {
        await pBudB;
      } catch (err: any) {
        budBRejected = String(err?.message || '').startsWith('BUDGET_EXCEEDED:');
      }
      const voidBRes = await pVoidB;
      assert(
        sawWaiterB && budBRejected && voidBRes.status === ExpenseVoucherStatus.VOIDED,
        'P1-02 Order 3B: approveBudget(5M) before void(8M) rejects BUDGET_EXCEEDED; void commits after'
      );
    }

    // =========================================================================
    // P1-03: BUDGET VS ACTUAL SCOPE (ALL 9 ACCEPTANCE CASES)
    // =========================================================================
    console.log('\n--- P1-03: Budget vs Actual Scope (9 Acceptance Cases) ---');

    // Case 1 (Mandatory example): Annual 2092 100M + Monthly 2092-12 10M APPROVED; expenses 80M (2092-03) + 5M (2092-12)
    // => Annual committed = 80M, Monthly committed = 5M (NOT 85M for both!)
    {
      const cat = `B1_MAINT_${RUN}`.toUpperCase();
      await mkBudget({ fiscalYear: 2092, period: 'ANNUAL', category: cat, amount: '100000000.00', status: BudgetStatus.APPROVED });
      await mkBudget({ fiscalYear: 2092, period: '2092-12', category: cat, amount: '10000000.00', status: BudgetStatus.APPROVED });
      await mkVoucher({ period: '2092-03', category: cat, amount: '80000000.00', status: ExpenseVoucherStatus.APPROVED });
      await mkVoucher({ period: '2092-12', category: cat, amount: '5000000.00', status: ExpenseVoucherStatus.PAID });
      // Case 7: Out-of-fiscalYear expense must NOT enter 2092 budgets
      await mkVoucher({ period: '2093-01', category: cat, amount: '9000000.00', status: ExpenseVoucherStatus.PAID });

      const rep = await getFinancialReport(validateReportFilters({ year: '2092', category: cat }, undefined, { reportType: 'financial' }).data, prisma);
      const ann = rep.budgetVsActual.find((b: any) => b.period === 'ANNUAL');
      const dec = rep.budgetVsActual.find((b: any) => b.period === '2092-12');
      assert(
        ann?.committedExpense === '80000000.00' &&
          ann?.paidExpense === '0.00' &&
          dec?.committedExpense === '5000000.00' &&
          dec?.paidExpense === '5000000.00',
        'P1-03 Case 1 & 7: Mandatory 100M/10M example -> Annual=80M (paid=0), Monthly 2092-12=5M (paid=5M), 2093-01 excluded',
        `ann=${JSON.stringify(ann)} dec=${JSON.stringify(dec)}`
      );

      // Case 8: Date filter limits report slice cleanly
      const repFiltered = await getFinancialReport(
        validateReportFilters({ from: '2092-01-01', to: '2092-06-30', year: '2092', category: cat }, undefined, { reportType: 'financial' }).data,
        prisma
      );
      const annF = repFiltered.budgetVsActual.find((b: any) => b.period === 'ANNUAL');
      const decF = repFiltered.budgetVsActual.find((b: any) => b.period === '2092-12');
      assert(
        annF?.committedExpense === '80000000.00' && decF?.committedExpense === '0.00',
        'P1-03 Case 8: Report from/to filter (2092-01..2092-06) keeps Annual=80M and Monthly 2092-12=0.00'
      );
    }

    // Case 2 & 3: Monthly DRAFT & REJECTED do NOT override Annual
    {
      const cat = `B1_NONOVR_${RUN}`.toUpperCase();
      await mkBudget({ fiscalYear: 2092, period: 'ANNUAL', category: cat, amount: '100000000.00', status: BudgetStatus.APPROVED });
      await mkBudget({ fiscalYear: 2092, period: '2092-11', category: cat, amount: '10000000.00', status: BudgetStatus.DRAFT });
      await mkBudget({ fiscalYear: 2092, period: '2092-12', category: cat, amount: '10000000.00', status: BudgetStatus.REJECTED });
      await mkVoucher({ period: '2092-03', category: cat, amount: '40000000.00', status: ExpenseVoucherStatus.APPROVED });
      await mkVoucher({ period: '2092-11', category: cat, amount: '5000000.00', status: ExpenseVoucherStatus.PAID });
      await mkVoucher({ period: '2092-12', category: cat, amount: '7000000.00', status: ExpenseVoucherStatus.APPROVED });

      const rep = await getFinancialReport(validateReportFilters({ year: '2092', category: cat }, undefined, { reportType: 'financial' }).data, prisma);
      const ann = rep.budgetVsActual.find((b: any) => b.period === 'ANNUAL');
      assert(
        rep.budgetVsActual.length === 1 &&
          ann?.committedExpense === '52000000.00' &&
          ann?.paidExpense === '5000000.00',
        'P1-03 Cases 2 & 3: DRAFT and REJECTED monthly budgets never override Annual (40M+5M+7M=52M, paid=5M)',
        JSON.stringify(ann)
      );
    }

    // Case 4, 5, 6, 9: Multiple APPROVED months + legacy case/whitespace + APPROVED+PAID + fractional Decimal
    {
      const canon = `B1_LEG_${RUN}`.toUpperCase();
      await mkBudget({ fiscalYear: 2092, period: 'ANNUAL', category: canon, amount: '500000.00', status: BudgetStatus.APPROVED });
      await mkBudget({ fiscalYear: 2092, period: '2092-05', category: `  ${canon.toLowerCase()}  `, amount: '200000.00', status: BudgetStatus.APPROVED });
      await mkBudget({ fiscalYear: 2092, period: '2092-06', category: canon, amount: '200000.00', status: BudgetStatus.APPROVED });

      await mkVoucher({ period: '2092-02', category: `  ${canon.toLowerCase()} `, amount: '123456.78', status: ExpenseVoucherStatus.APPROVED });
      await mkVoucher({ period: '2092-02', category: canon, amount: '0.22', status: ExpenseVoucherStatus.PAID });
      await mkVoucher({ period: '2092-05', category: canon, amount: '10000.10', status: ExpenseVoucherStatus.PAID });
      await mkVoucher({ period: '2092-05', category: `  ${canon.toLowerCase()}`, amount: '20000.20', status: ExpenseVoucherStatus.APPROVED });
      await mkVoucher({ period: '2092-06', category: canon, amount: '33333.33', status: ExpenseVoucherStatus.PAID });

      const rep = await getFinancialReport(validateReportFilters({ year: '2092', category: canon }, undefined, { reportType: 'financial' }).data, prisma);
      const ann = rep.budgetVsActual.find((b: any) => b.period === 'ANNUAL');
      const m05 = rep.budgetVsActual.find((b: any) => b.period === '2092-05');
      const m06 = rep.budgetVsActual.find((b: any) => b.period === '2092-06');

      assert(
        ann?.committedExpense === '123457.00' &&
          ann?.paidExpense === '0.22' &&
          m05?.committedExpense === '30000.30' &&
          m05?.paidExpense === '10000.10' &&
          m06?.committedExpense === '33333.33' &&
          m06?.paidExpense === '33333.33',
        'P1-03 Cases 4, 5, 6 & 9: Multi-month override, legacy case/whitespace, APPROVED+PAID separation, exact Decimal math',
        JSON.stringify({ ann, m05, m06 })
      );
    }

    // =========================================================================
    // P1-04: REPEATABLE READ REPORT & EXPORT SNAPSHOT CONSISTENCY
    // =========================================================================
    console.log('\n--- P1-04: REPEATABLE READ Report & Export Snapshot Consistency ---');

    const invPeriod = '2093-05';
    const inv = await prisma.invoice.create({
      data: {
        roomId: room.id,
        month: invPeriod,
        invoiceKind: InvoiceKind.MONTHLY,
        billingCycleKey: `${room.id}_${invPeriod}`,
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        managementFee: new Prisma.Decimal('1000000.00'),
        parkingFee: new Prisma.Decimal('0.00'),
        waterFee: new Prisma.Decimal('0.00'),
        electricFee: new Prisma.Decimal('0.00'),
        repairFee: new Prisma.Decimal('0.00'),
        otherFee: new Prisma.Decimal('0.00'),
        adjustmentTotal: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('1000000.00'),
        paidAmount: new Prisma.Decimal('0.00'),
        dueDate: new Date(`${invPeriod}-25T16:59:59.000Z`),
        issuedAt: new Date(`${invPeriod}-01T00:00:00.000Z`),
        status: InvoiceStatus.UNPAID,
        createdById: makerDb.id,
        approvedById: bqt1.id,
        approvedAt: new Date(`${invPeriod}-01T00:00:00.000Z`),
      },
    });
    tracker.trackInvoice(inv.id);

    // 1. Concurrent payment committed mid-report MUST NOT be seen by active REPEATABLE READ snapshot
    {
      const snapEstablished = createDeferred<void>();
      const releaseReport = createDeferred<void>();

      const finFilters = validateReportFilters({ period: invPeriod, roomId: String(room.id) }, undefined, { reportType: 'financial' }).data;
      const reportPromise = getFinancialReport(finFilters, prisma, {
        onSnapshotEstablished: async () => {
          snapEstablished.resolve();
          await releaseReport.promise;
        },
      });

      await snapEstablished.promise;

      // Commit a payment on a separate connection AFTER report MVCC snapshot is frozen
      const pay1 = await prisma.payment.create({
        data: {
          invoiceId: inv.id,
          amount: new Prisma.Decimal('400000.00'),
          paymentMethod: PaymentMethod.VIETQR,
          transactionCode: `TX-${RUN}-SNAP1`,
          recordedById: adminDb.id,
          paidAt: new Date(`${invPeriod}-12T08:00:00.000Z`),
        },
      });
      tracker.trackPayment(pay1.id);
      await prisma.invoice.update({
        where: { id: inv.id },
        data: { paidAmount: new Prisma.Decimal('400000.00'), status: InvoiceStatus.PARTIALLY_PAID },
      });

      releaseReport.resolve();
      const midReadReport = await reportPromise;
      const postCommitReport = await getFinancialReport(finFilters, prisma);

      assert(
        midReadReport.summary.grossCashCollected === '0.00' &&
          midReadReport.summary.accrualPaidAmount === '0.00' &&
          postCommitReport.summary.grossCashCollected === '400000.00' &&
          postCommitReport.summary.accrualPaidAmount === '400000.00',
        'P1-04.1/2: REPEATABLE READ report sees 100% consistent pre-payment snapshot mid-read; next snapshot sees 400k'
      );
    }

    // 2. Async CSV & XLSX exports: request time (T0) < payment (T1) < worker capture time (T2)
    for (const fmt of ['csv', 'xlsx'] as const) {
      const finFilters = validateReportFilters({ period: invPeriod, roomId: String(room.id) }, undefined, { reportType: 'financial' }).data;
      const enqueueOut = await generateExportFile({
        reportType: 'financial',
        format: fmt,
        filters: finFilters,
        user: bqt1,
        auditCtx: auditCtx(bqt1, `p104_async_${fmt}`),
        prismaClient: prisma,
        mode: 'async',
      });
      const jobId = (enqueueOut as any).job.id;
      const jobCode = (enqueueOut as any).job.jobCode;
      createdJobIds.push(jobId);

      // Backdate job request & initial placeholder snapshotAt to T0 = 10 minutes ago
      const t0 = new Date(Date.now() - 10 * 60 * 1000);
      await prisma.reportExportJob.update({
        where: { id: jobId },
        data: { createdAt: t0, snapshotAt: t0 },
      });

      assert(
        (enqueueOut as any).job.snapshotAt === null,
        `P1-04 (${fmt.toUpperCase()}): Enqueued async job exposes snapshotAt=null before completion`
      );

      const workerRes = await processNextReportExportJob({ prismaClient: prisma, workerId: `worker-${RUN}-${fmt}` });
      const completedJob = await prisma.reportExportJob.findUnique({ where: { id: jobId } });
      const rawBuf = zlib.gunzipSync(Buffer.from(completedJob.payloadBytes));

      let metaSnapshotAt = '';
      let containsPayment400k = false;
      if (fmt === 'csv') {
        const csvText = rawBuf.toString('utf8');
        const match = csvText.match(/# snapshot_at:\s*([^\r\n"]+)/);
        metaSnapshotAt = match ? match[1].trim() : '';
        containsPayment400k = csvText.includes('400000.00');
      } else {
        const entries = extractZipEntries(rawBuf);
        const sheet2 = entries['xl/worksheets/sheet2.xml'] || '';
        const sheet1 = entries['xl/worksheets/sheet1.xml'] || '';
        const match = sheet2.match(/<t xml:space="preserve">snapshotAt<\/t><\/is><\/c><c r="B\d+" t="inlineStr"><is><t xml:space="preserve">([^<]+)<\/t>/);
        metaSnapshotAt = match ? match[1].trim() : '';
        containsPayment400k = sheet1.includes('400000.00');
      }

      assert(
        workerRes.finalStatus === ReportExportJobStatus.COMPLETED &&
          completedJob.createdAt.getTime() === t0.getTime() &&
          completedJob.snapshotAt.getTime() > t0.getTime() &&
          metaSnapshotAt === completedJob.snapshotAt.toISOString() &&
          containsPayment400k,
        `P1-04 Async ${fmt.toUpperCase()}: file metadata snapshotAt matches ReportExportJob.snapshotAt (> T0) & preserves createdAt=T0`,
        `jobCode=${jobCode} meta=${metaSnapshotAt} db=${completedJob.snapshotAt.toISOString()} t0=${t0.toISOString()}`
      );
    }

    // 3. Sync export (CSV & XLSX) returns snapshotAt matching embedded metadata
    for (const fmt of ['csv', 'xlsx'] as const) {
      const finFilters = validateReportFilters({ period: invPeriod, roomId: String(room.id) }, undefined, { reportType: 'financial' }).data;
      const syncOut = await generateExportFile({
        reportType: 'financial',
        format: fmt,
        filters: finFilters,
        user: bqt1,
        auditCtx: auditCtx(bqt1, `p104_sync_${fmt}`),
        prismaClient: prisma,
        mode: 'sync',
      });
      let metaSnapshotAt = '';
      if (!syncOut.isAsyncJob) {
        if (fmt === 'csv') {
          const csvText = syncOut.buffer.toString('utf8');
          const match = csvText.match(/# snapshot_at:\s*([^\r\n"]+)/);
          metaSnapshotAt = match ? match[1].trim() : '';
        } else {
          const entries = extractZipEntries(syncOut.buffer);
          const sheet2 = entries['xl/worksheets/sheet2.xml'] || '';
          const match = sheet2.match(/<t xml:space="preserve">snapshotAt<\/t><\/is><\/c><c r="B\d+" t="inlineStr"><is><t xml:space="preserve">([^<]+)<\/t>/);
          metaSnapshotAt = match ? match[1].trim() : '';
        }
      }
      assert(
        !syncOut.isAsyncJob && metaSnapshotAt === syncOut.snapshotAt,
        `P1-04 Sync ${fmt.toUpperCase()}: snapshotAt matches embedded file metadata`
      );
    }

    // 4. Permission revoked before worker runs -> job FAILED with zero payload
    {
      const finFilters = validateReportFilters({ period: invPeriod, roomId: String(room.id) }, undefined, { reportType: 'financial' }).data;
      const revokedUser = {
        id: revokedDb.id,
        role: Role.ADMIN,
        department: null,
        username: revokedDb.username,
        fullName: revokedDb.fullName,
        permissions: ['reports.financial.view', 'reports.financial.export'],
      } as NonNullable<Express.Request['user']>;

      const out = await generateExportFile({
        reportType: 'financial',
        format: 'csv',
        filters: finFilters,
        user: revokedUser,
        auditCtx: auditCtx(revokedUser, 'p104_revoked'),
        prismaClient: prisma,
        mode: 'async',
      });
      const rJobId = (out as any).job.id;
      createdJobIds.push(rJobId);
      // Ensure this job is oldest eligible pending job even if other fixtures exist in DB
      await prisma.reportExportJob.update({
        where: { id: rJobId },
        data: { createdAt: new Date(Date.now() - 15 * 60 * 1000) },
      });

      // Revoke permission / deactivate user BEFORE worker runs
      await prisma.user.update({ where: { id: revokedDb.id }, data: { isActive: false } });
      createdOverrideUserIds.push(revokedDb.id);

      const workerRes = await processNextReportExportJob({ prismaClient: prisma, workerId: `worker-${RUN}-revoked` });
      const rJobDb = await prisma.reportExportJob.findUnique({ where: { id: rJobId } });

      assert(
        workerRes.finalStatus === ReportExportJobStatus.FAILED &&
          rJobDb.status === ReportExportJobStatus.FAILED &&
          rJobDb.payloadBytes === null &&
          String(rJobDb.errorMessage || '').includes('PERMISSION_'),
        'P1-04.6: Worker rejects export job when requester permission/account is revoked before execution'
      );
    }
  } finally {
    if (createdJobIds.length > 0) {
      await prisma.reportExportJob.deleteMany({ where: { id: { in: createdJobIds } } }).catch(() => {});
    }
    if (createdExpenseIds.length > 0) {
      await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } }).catch(() => {});
    }
    if (createdBudgetIds.length > 0) {
      await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } }).catch(() => {});
    }
    if (createdPeriods.length > 0) {
      await prisma.accountingPeriod.deleteMany({ where: { period: { in: createdPeriods } } }).catch(() => {});
    }
    if (origConfig) {
      await prisma.buildingConfig
        .update({
          where: { id: 1 },
          data: {
            timezone: origConfig.timezone,
            approvalThresholds: origConfig.approvalThresholds,
          },
        })
        .catch(() => {});
    }
  }

  console.log(`\n🏁 SUITE 20/20 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
