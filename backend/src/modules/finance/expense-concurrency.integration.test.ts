// =========================================================================
// INTEGRATION TEST SUITE 18/18: EXPENSE CONCURRENCY, BUDGET OVERRIDE RBAC
// & ATOMIC PAY / VOID / APPROVE TRANSITIONS (FINAL LOGIC HARDENING)
// Runs against REAL PostgreSQL 16 (least-privilege test_app_user role).
// =========================================================================

import http from 'http';
import express from 'express';
import {
  BudgetStatus,
  ExpenseVoucherStatus,
  Prisma,
  Role,
  StaffDepartment,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { hashPassword } from '../../common/utils/security';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runExpenseConcurrencyIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('⚡ SUITE 18/18: EXPENSE CONCURRENCY & BUDGET OVERRIDE RBAC');
  console.log('======================================================\n');

  resetAllRateLimiters();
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

  const app = express();
  app.use(express.json());
  app.use('/api', rootRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  const callApi = async (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    token: string,
    body?: any
  ): Promise<{ status: number; body: any }> => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed };
  };

  const RUN = `ec_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdExpenseIds: number[] = [];
  const createdBudgetIds: number[] = [];
  let origConfig: any = null;

  try {
    origConfig = await prisma.buildingConfig.findUnique({ where: { id: 1 } });
    // Ensure high threshold so vouchers route to PENDING_APPROVAL and test budget lock directly
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: {
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
          invoiceBqtAbove: 500_000_000,
          adjustmentBqtAbove: 500_000_000,
          reversalBqtAbove: 500_000_000,
        },
      },
      create: {
        id: 1,
        buildingName: 'Test Tower',
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
        },
      },
    });

    const pwHash = await hashPassword('HardeningTest!123');
    const maker = await prisma.user.create({
      data: {
        username: `${RUN}_maker`,
        password: pwHash,
        fullName: 'EC Maker',
        role: Role.STAFF,
        department: StaffDepartment.ACCOUNTING,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(maker.id);

    const adminNoBudget = await prisma.user.create({
      data: {
        username: `${RUN}_adm_nobg`,
        password: pwHash,
        fullName: 'EC Approver No Budget Override',
        role: Role.ADMIN,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(adminNoBudget.id);
    // Explicitly REVOKE budgets.approve for this approver
    const budgetsApprovePerm = await prisma.permission.findUnique({ where: { key: 'budgets.approve' } });
    if (budgetsApprovePerm) {
      await prisma.userPermissionOverride.create({
        data: {
          userId: adminNoBudget.id,
          permissionId: budgetsApprovePerm.id,
          effect: 'REVOKE',
          reason: 'Suite 18 test user without budgets.approve',
          grantedById: maker.id,
        },
      });
    }

    const bqt1 = await prisma.user.create({
      data: {
        username: `${RUN}_adm1`,
        password: pwHash,
        fullName: 'EC ADMIN 1',
        role: Role.ADMIN,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(bqt1.id);

    const bqt2 = await prisma.user.create({
      data: {
        username: `${RUN}_adm2`,
        password: pwHash,
        fullName: 'EC ADMIN 2',
        role: Role.ADMIN,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(bqt2.id);

    const secret = getJwtSecret();
    const makerTok = await createTestSessionToken(prisma, maker, secret);
    const noBgTok = await createTestSessionToken(prisma, adminNoBudget, secret);
    const bqt1Tok = await createTestSessionToken(prisma, bqt1, secret);
    const bqt2Tok = await createTestSessionToken(prisma, bqt2, secret);

    const mkVoucher = async (opts: {
      suffix: string;
      period: string;
      category: string;
      amount: string;
      status: ExpenseVoucherStatus;
      createdById?: number;
    }) => {
      const row = await prisma.expenseVoucher.create({
        data: {
          voucherNumber: `PC-${RUN}-${opts.suffix}`.slice(0, 40),
          expenseDate: new Date(`${opts.period}-10T00:00:00.000Z`),
          period: opts.period,
          category: opts.category,
          description: `Suite 18 test voucher ${opts.suffix}`,
          amount: new Prisma.Decimal(opts.amount),
          status: opts.status,
          createdById: opts.createdById ?? maker.id,
        },
      });
      createdExpenseIds.push(row.id);
      return row;
    };

    // ------------------------------------------------------------------
    // 1. MONTHLY BUDGET CONCURRENCY: 100M budget, 70M used, two 20M pending
    // ------------------------------------------------------------------
    const mCat = `CAT_M_${RUN}`;
    const mBudget = await prisma.budget.create({
      data: {
        fiscalYear: 2029,
        period: '2029-05',
        category: mCat,
        allocatedAmount: new Prisma.Decimal('100000000.00'),
        approvedAmount: new Prisma.Decimal('100000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: maker.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(mBudget.id);

    await mkVoucher({ suffix: 'M70', period: '2029-05', category: mCat, amount: '70000000.00', status: ExpenseVoucherStatus.APPROVED });
    const mv1 = await mkVoucher({ suffix: 'M20A', period: '2029-05', category: mCat, amount: '20000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const mv2 = await mkVoucher({ suffix: 'M20B', period: '2029-05', category: mCat, amount: '20000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });

    const [mr1, mr2] = await Promise.all([
      callApi('POST', `/finance/expenses/${mv1.id}/approve`, bqt1Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/expenses/${mv2.id}/approve`, bqt2Tok, { allowOverBudget: false }),
    ]);
    const mStatuses = [mr1.status, mr2.status].sort((a, b) => a - b);
    const mAgg = await prisma.expenseVoucher.aggregate({
      where: { category: mCat, period: '2029-05', status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
      _sum: { amount: true },
    });
    assert(
      mStatuses[0] === 200 && mStatuses[1] === 409 && new Prisma.Decimal(mAgg._sum.amount || 0).equals(new Prisma.Decimal('90000000.00')),
      'Monthly budget concurrency: 100M/70M used + two concurrent 20M -> exactly 1 APPROVED (total 90M), 1 BUDGET_EXCEEDED (409)',
      `statuses=${JSON.stringify(mStatuses)} total=${mAgg._sum.amount}`
    );

    // ------------------------------------------------------------------
    // 2. ANNUAL BUDGET CONCURRENCY ACROSS TWO DIFFERENT MONTHS (2029-03 & 2029-04)
    // ------------------------------------------------------------------
    const aCat = `CAT_A_${RUN}`;
    const aBudget = await prisma.budget.create({
      data: {
        fiscalYear: 2029,
        period: 'ANNUAL',
        category: aCat,
        allocatedAmount: new Prisma.Decimal('100000000.00'),
        approvedAmount: new Prisma.Decimal('100000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: maker.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(aBudget.id);

    await mkVoucher({ suffix: 'A70', period: '2029-01', category: aCat, amount: '70000000.00', status: ExpenseVoucherStatus.APPROVED });
    const av1 = await mkVoucher({ suffix: 'A20M3', period: '2029-03', category: aCat, amount: '20000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const av2 = await mkVoucher({ suffix: 'A20M4', period: '2029-04', category: aCat, amount: '20000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });

    const [ar1, ar2] = await Promise.all([
      callApi('POST', `/finance/expenses/${av1.id}/approve`, bqt1Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/expenses/${av2.id}/approve`, bqt2Tok, { allowOverBudget: false }),
    ]);
    const aStatuses = [ar1.status, ar2.status].sort((a, b) => a - b);
    const aAgg = await prisma.expenseVoucher.aggregate({
      where: { category: aCat, period: { startsWith: '2029-' }, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
      _sum: { amount: true },
    });
    assert(
      aStatuses[0] === 200 && aStatuses[1] === 409 && new Prisma.Decimal(aAgg._sum.amount || 0).equals(new Prisma.Decimal('90000000.00')),
      'Annual budget concurrency across different months (03 & 04): exact shared advisory lock -> 1 APPROVED (90M), 1 BUDGET_EXCEEDED (409)',
      `statuses=${JSON.stringify(aStatuses)} total=${aAgg._sum.amount}`
    );

    // ------------------------------------------------------------------
    // 3. MONTHLY BUDGET OVERRIDES ANNUAL BUDGET (Monthly 10M vs Annual 100M)
    // ------------------------------------------------------------------
    const ovCat = `CAT_OV_${RUN}`;
    const ovAnnual = await prisma.budget.create({
      data: {
        fiscalYear: 2029,
        period: 'ANNUAL',
        category: ovCat,
        allocatedAmount: new Prisma.Decimal('100000000.00'),
        approvedAmount: new Prisma.Decimal('100000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: maker.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    const ovMonthly = await prisma.budget.create({
      data: {
        fiscalYear: 2029,
        period: '2029-06',
        category: ovCat,
        allocatedAmount: new Prisma.Decimal('10000000.00'),
        approvedAmount: new Prisma.Decimal('10000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: maker.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(ovAnnual.id, ovMonthly.id);

    const ovV = await mkVoucher({ suffix: 'OV15', period: '2029-06', category: ovCat, amount: '15000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const ovDenyNoFlag = await callApi('POST', `/finance/expenses/${ovV.id}/approve`, bqt1Tok, { allowOverBudget: false });
    assert(ovDenyNoFlag.status === 409, 'Monthly budget (10M) overrides Annual budget (100M) and blocks 15M voucher (409)');

    // ------------------------------------------------------------------
    // 4. OVER-BUDGET OVERRIDE RBAC + REASON + AUDIT LOG
    // ------------------------------------------------------------------
    const ovNoPerm = await callApi('POST', `/finance/expenses/${ovV.id}/approve`, noBgTok, {
      allowOverBudget: true,
      overBudgetReason: 'Valid reason without permission',
    });
    assert(ovNoPerm.status === 403, 'Approver WITHOUT budgets.approve receives 403 on allowOverBudget=true over-budget voucher', `got ${ovNoPerm.status}`);

    const ovShortReason = await callApi('POST', `/finance/expenses/${ovV.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: 'ok',
    });
    assert(ovShortReason.status === 400, 'Approver WITH budgets.approve receives 400 if overBudgetReason < 5 chars', `got ${ovShortReason.status}`);

    const ovOk = await callApi('POST', `/finance/expenses/${ovV.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: 'Sua chua may bom tang ham khan cap',
      budgetLimit: 99999999999, // ignored by server
    });
    assert(ovOk.status === 200, 'Approver WITH budgets.approve and valid reason overrides over-budget (200)', `got ${ovOk.status}`);

    // Within-budget voucher with allowOverBudget=true succeeds WITHOUT budgets.approve
    const wbV = await mkVoucher({ suffix: 'WB5', period: '2029-07', category: ovCat, amount: '5000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const wbRes = await callApi('POST', `/finance/expenses/${wbV.id}/approve`, noBgTok, { allowOverBudget: true });
    assert(wbRes.status === 200, 'Within-budget voucher approves even WITHOUT budgets.approve when allowOverBudget=true', `got ${wbRes.status}`);

    // Maker self-approve blocked (403)
    const selfV = await mkVoucher({ suffix: 'SELF', period: '2029-07', category: ovCat, amount: '1000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL, createdById: bqt1.id });
    const selfRes = await callApi('POST', `/finance/expenses/${selfV.id}/approve`, bqt1Tok, {});
    assert(selfRes.status === 403, 'Maker cannot self-approve own expense voucher (403)', `got ${selfRes.status}`);

    // ------------------------------------------------------------------
    // 5. ATOMIC PAY / VOID / APPROVE CONCURRENCY
    // ------------------------------------------------------------------
    const payV = await mkVoucher({ suffix: 'PAY2', period: '2029-08', category: `CAT_PV_${RUN}`, amount: '3000000.00', status: ExpenseVoucherStatus.APPROVED });
    const [p1, p2] = await Promise.all([
      callApi('POST', `/finance/expenses/${payV.id}/pay`, makerTok, { referenceNumber: 'REF-RACE-1' }),
      callApi('POST', `/finance/expenses/${payV.id}/pay`, makerTok, { referenceNumber: 'REF-RACE-2' }),
    ]);
    const pStatuses = [p1.status, p2.status].sort((a, b) => a - b);
    const payAfter = await prisma.expenseVoucher.findUnique({ where: { id: payV.id } });
    assert(
      pStatuses[0] === 200 && pStatuses[1] === 409 && payAfter.status === ExpenseVoucherStatus.PAID && payAfter.paidById === maker.id && Boolean(payAfter.paidAt) && /^REF-RACE-[12]$/.test(String(payAfter.referenceNumber)),
      'Concurrent double POST /pay: exactly 1 succeeds (200), 1 gets 409, PAID fields exact',
      `statuses=${JSON.stringify(pStatuses)} ref=${payAfter?.referenceNumber}`
    );

    // Retry pay & void on PAID voucher MUST return 409
    const retryPay = await callApi('POST', `/finance/expenses/${payV.id}/pay`, makerTok, { referenceNumber: 'REF-RETRY' });
    const voidPaid = await callApi('POST', `/finance/expenses/${payV.id}/void`, bqt1Tok, { reason: 'Cannot void paid' });
    assert(retryPay.status === 409 && voidPaid.status === 409, 'PAID voucher rejects retry PAY (409) and VOID (409)');

    // Concurrent PAY vs VOID on APPROVED voucher -> exactly one wins
    const pvV = await mkVoucher({ suffix: 'PV', period: '2029-08', category: `CAT_PV_${RUN}`, amount: '2000000.00', status: ExpenseVoucherStatus.APPROVED });
    const [pvPay, pvVoid] = await Promise.all([
      callApi('POST', `/finance/expenses/${pvV.id}/pay`, makerTok, { referenceNumber: 'REF-PV' }),
      callApi('POST', `/finance/expenses/${pvV.id}/void`, bqt1Tok, { reason: 'Huy song song voi thanh toan' }),
    ]);
    const pvStatuses = [pvPay.status, pvVoid.status].sort((a, b) => a - b);
    const pvAfter = await prisma.expenseVoucher.findUnique({ where: { id: pvV.id } });
    assert(
      pvStatuses[0] === 200 && pvStatuses[1] === 409 && (pvAfter.status === ExpenseVoucherStatus.PAID || pvAfter.status === ExpenseVoucherStatus.VOIDED),
      'Concurrent PAY vs VOID on APPROVED: exactly 1 commits cleanly, other returns 409',
      `statuses=${JSON.stringify(pvStatuses)} final=${pvAfter?.status}`
    );

    // Concurrent APPROVE vs VOID on PENDING_APPROVAL -> strictly serialized (no lost update):
    // Order 1 (VOID first): PENDING_APPROVAL -> VOIDED (200), APPROVE gets 409, approvedById stays null
    // Order 2 (APPROVE first): PENDING_APPROVAL -> APPROVED (200), VOID legitimately voids APPROVED -> VOIDED (200), approvedById === bqt1.id
    const pvBudget = await prisma.budget.create({
      data: {
        fiscalYear: 2029,
        period: '2029-08',
        category: `CAT_PV_${RUN}`,
        allocatedAmount: new Prisma.Decimal('50000000.00'),
        approvedAmount: new Prisma.Decimal('50000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: maker.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(pvBudget.id);

    const avRace = await mkVoucher({ suffix: 'AVR', period: '2029-08', category: `CAT_PV_${RUN}`, amount: '2000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const [avApp, avVoid] = await Promise.all([
      callApi('POST', `/finance/expenses/${avRace.id}/approve`, bqt1Tok, {}),
      callApi('POST', `/finance/expenses/${avRace.id}/void`, bqt2Tok, { reason: 'Huy song song voi phe duyet' }),
    ]);
    const avAfter = await prisma.expenseVoucher.findUnique({ where: { id: avRace.id } });
    const validVoidFirst =
      avVoid.status === 200 && avApp.status === 409 && avAfter?.status === ExpenseVoucherStatus.VOIDED && avAfter?.approvedById === null;
    const validApproveThenVoid =
      avApp.status === 200 && avVoid.status === 200 && avAfter?.status === ExpenseVoucherStatus.VOIDED && avAfter?.approvedById === bqt1.id;
    assert(
      validVoidFirst || validApproveThenVoid,
      'Concurrent APPROVE vs VOID on PENDING_APPROVAL: serialized cleanly without lost update',
      `approve=${avApp.status} void=${avVoid.status} final=${avAfter?.status} approvedById=${avAfter?.approvedById}`
    );

    // Verify VOID -> PAY blocked (409)
    const voidedV = await mkVoucher({ suffix: 'VD', period: '2029-08', category: `CAT_PV_${RUN}`, amount: '1000000.00', status: ExpenseVoucherStatus.VOIDED });
    const payVoided = await callApi('POST', `/finance/expenses/${voidedV.id}/pay`, makerTok, { referenceNumber: 'REF-BAD' });
    assert(payVoided.status === 409, 'VOIDED voucher rejects PAY (409)');

    // ------------------------------------------------------------------
    // 6. BUDGET APPROVAL CONSISTENCY, OVERRIDE RBAC, AUDIT & CONCURRENCY
    // ------------------------------------------------------------------
    const mkBudget = async (opts: {
      fiscalYear: number;
      period: string;
      category: string;
      allocatedAmount: string;
      status?: BudgetStatus;
      approvedAmount?: string;
    }) => {
      const status = opts.status ?? BudgetStatus.PENDING_APPROVAL;
      const row = await prisma.budget.create({
        data: {
          fiscalYear: opts.fiscalYear,
          period: opts.period,
          category: opts.category,
          allocatedAmount: new Prisma.Decimal(opts.allocatedAmount),
          approvedAmount: new Prisma.Decimal(
            opts.approvedAmount ?? (status === BudgetStatus.APPROVED ? opts.allocatedAmount : '0.00')
          ),
          status,
          createdById: maker.id,
          ...(status === BudgetStatus.APPROVED ? { approvedById: bqt1.id, approvedAt: new Date() } : {}),
        },
      });
      createdBudgetIds.push(row.id);
      return row;
    };

    // 6.1 Budget 100M, committed 70M (APPROVED 40M + PAID 30M) -> 200 APPROVED
    const bCat1 = `CAT_BA_OK_${RUN}`;
    await mkVoucher({ suffix: 'BA1A', period: '2029-09', category: bCat1, amount: '40000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkVoucher({ suffix: 'BA1P', period: '2029-09', category: bCat1, amount: '30000000.00', status: ExpenseVoucherStatus.PAID });
    const b1 = await mkBudget({ fiscalYear: 2029, period: '2029-09', category: bCat1, allocatedAmount: '100000000.00' });
    const b1Res = await callApi('POST', `/finance/budgets/${b1.id}/approve`, bqt1Tok, {});
    const b1Db = await prisma.budget.findUnique({ where: { id: b1.id } });
    assert(
      b1Res.status === 200 && b1Db?.status === BudgetStatus.APPROVED,
      'Budget approve (100M, committed 70M): succeeds with HTTP 200 and DB APPROVED',
      `status=${b1Res.status} db=${b1Db?.status}`
    );

    // 6.2 Budget 100M, committed 120M (APPROVED 70M + PAID 50M), no override (with spoofed client values) -> 409
    const bCat2 = `CAT_BA_EX_${RUN}`;
    await mkVoucher({ suffix: 'BA2A', period: '2029-09', category: bCat2, amount: '70000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkVoucher({ suffix: 'BA2P', period: '2029-09', category: bCat2, amount: '50000000.00', status: ExpenseVoucherStatus.PAID });
    const b2 = await mkBudget({ fiscalYear: 2029, period: '2029-09', category: bCat2, allocatedAmount: '100000000.00' });
    const b2Res = await callApi('POST', `/finance/budgets/${b2.id}/approve`, bqt1Tok, {
      committedAmount: 0,
      overBudgetAmount: 0,
    });
    const b2Db = await prisma.budget.findUnique({ where: { id: b2.id } });
    assert(
      b2Res.status === 409 && b2Db?.status === BudgetStatus.PENDING_APPROVAL,
      'Budget approve (100M, committed 120M, no override): HTTP 409, ignores client spoofed totals, stays PENDING_APPROVAL',
      `status=${b2Res.status} db=${b2Db?.status}`
    );

    // 6.3 Over-budget without budgets.approve -> 403
    const b3Res = await callApi('POST', `/finance/budgets/${b2.id}/approve`, noBgTok, {
      allowOverBudget: true,
      overBudgetReason: 'Valid reason without permission',
    });
    const b3Db = await prisma.budget.findUnique({ where: { id: b2.id } });
    assert(
      b3Res.status === 403 && b3Db?.status === BudgetStatus.PENDING_APPROVAL,
      'Budget approve over-budget without budgets.approve: HTTP 403 and stays PENDING_APPROVAL',
      `status=${b3Res.status} db=${b3Db?.status}`
    );

    // 6.4 Over-budget with budgets.approve but missing/short reason -> 400
    const b4Empty = await callApi('POST', `/finance/budgets/${b2.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: '   ',
    });
    const b4Short = await callApi('POST', `/finance/budgets/${b2.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: '1234',
    });
    const b4Db = await prisma.budget.findUnique({ where: { id: b2.id } });
    assert(
      b4Empty.status === 400 && b4Short.status === 400 && b4Db?.status === BudgetStatus.PENDING_APPROVAL,
      'Budget approve over-budget with missing/short reason: HTTP 400 and stays PENDING_APPROVAL',
      `empty=${b4Empty.status} short=${b4Short.status} db=${b4Db?.status}`
    );

    // 6.5 Over-budget with budgets.approve + valid reason + spoofed client values -> 200 + complete CRITICAL AuditLog
    const b5Reason = 'Dieu chinh ngan sach do su co may bom khan cap';
    const b5Res = await callApi('POST', `/finance/budgets/${b2.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: b5Reason,
      committedAmount: 1,
      overBudgetAmount: 0,
    });
    const b5Db = await prisma.budget.findUnique({ where: { id: b2.id } });
    const b5Log = await prisma.auditLog.findFirst({
      where: { entityType: 'Budget', entityId: String(b2.id), action: 'BUDGET_APPROVED' },
      orderBy: { id: 'desc' },
    });
    const b5After = (b5Log?.afterData || {}) as Record<string, any>;
    assert(
      b5Res.status === 200 &&
        b5Db?.status === BudgetStatus.APPROVED &&
        b5Log?.severity === 'CRITICAL' &&
        b5Log?.reason === b5Reason &&
        b5After.budgetId === b2.id &&
        b5After.fiscalYear === 2029 &&
        b5After.period === '2029-09' &&
        b5After.category === bCat2 &&
        b5After.approvedAmount === '100000000.00' &&
        b5After.committedAmount === '120000000.00' &&
        b5After.overBudgetAmount === '20000000.00' &&
        b5After.overBudgetOverride === true &&
        b5After.overBudgetApprovedById === bqt1.id &&
        b5After.overBudgetReason === b5Reason,
      'Budget approve over-budget override: HTTP 200 + CRITICAL AuditLog with exact server Decimal totals',
      `status=${b5Res.status} sev=${b5Log?.severity} after=${JSON.stringify(b5After)}`
    );

    // 6.6 Monthly budget isolation (2029-09 only, ignores 90M in 2029-10)
    const bCat6 = `CAT_BA_MON_${RUN}`;
    await mkVoucher({ suffix: 'BA6A', period: '2029-09', category: bCat6, amount: '50000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkVoucher({ suffix: 'BA6B', period: '2029-10', category: bCat6, amount: '90000000.00', status: ExpenseVoucherStatus.PAID });
    const b6 = await mkBudget({ fiscalYear: 2029, period: '2029-09', category: bCat6, allocatedAmount: '100000000.00' });
    const b6Res = await callApi('POST', `/finance/budgets/${b6.id}/approve`, bqt1Tok, {});
    assert(b6Res.status === 200, 'Monthly budget counts only matching YYYY-MM (ignores other months)', `got ${b6Res.status}`);

    // 6.7 Annual budget sums all months of fiscalYear and excludes next year
    const bCat7 = `CAT_BA_ANN_${RUN}`;
    await mkVoucher({ suffix: 'BA7A', period: '2030-01', category: bCat7, amount: '60000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkVoucher({ suffix: 'BA7B', period: '2030-02', category: bCat7, amount: '60000000.00', status: ExpenseVoucherStatus.PAID });
    await mkVoucher({ suffix: 'BA7N', period: '2031-01', category: bCat7, amount: '80000000.00', status: ExpenseVoucherStatus.PAID });
    const b7 = await mkBudget({ fiscalYear: 2030, period: 'ANNUAL', category: bCat7, allocatedAmount: '100000000.00' });
    const b7Blocked = await callApi('POST', `/finance/budgets/${b7.id}/approve`, bqt1Tok, {});
    const b7Ok = await callApi('POST', `/finance/budgets/${b7.id}/approve`, bqt1Tok, { approvedAmount: '130000000.00' });
    assert(
      b7Blocked.status === 409 && b7Ok.status === 200,
      'Annual budget sums all months of fiscalYear (120M > 100M -> 409) and excludes next year (120M <= 130M -> 200)',
      `blocked=${b7Blocked.status} ok=${b7Ok.status}`
    );

    // 6.8 Non-committed statuses excluded (DRAFT, PENDING_APPROVAL, PENDING_BQT_APPROVAL, REJECTED, VOIDED)
    const bCat8 = `CAT_BA_EXST_${RUN}`;
    await mkVoucher({ suffix: 'BA8OK', period: '2030-03', category: bCat8, amount: '50000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkVoucher({ suffix: 'BA8DR', period: '2030-03', category: bCat8, amount: '40000000.00', status: ExpenseVoucherStatus.DRAFT });
    await mkVoucher({ suffix: 'BA8PA', period: '2030-03', category: bCat8, amount: '40000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    await mkVoucher({ suffix: 'BA8PB', period: '2030-03', category: bCat8, amount: '40000000.00', status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL });
    await mkVoucher({ suffix: 'BA8RJ', period: '2030-03', category: bCat8, amount: '40000000.00', status: ExpenseVoucherStatus.REJECTED });
    await mkVoucher({ suffix: 'BA8VD', period: '2030-03', category: bCat8, amount: '40000000.00', status: ExpenseVoucherStatus.VOIDED });
    const b8 = await mkBudget({ fiscalYear: 2030, period: '2030-03', category: bCat8, allocatedAmount: '100000000.00' });
    const b8Res = await callApi('POST', `/finance/budgets/${b8.id}/approve`, bqt1Tok, {});
    assert(b8Res.status === 200, 'Budget approve excludes DRAFT/PENDING_APPROVAL/PENDING_BQT_APPROVAL/REJECTED/VOIDED vouchers', `got ${b8Res.status}`);

    // 6.9 Monthly budget checked independently & keeps priority over Annual budget
    const bCat9 = `CAT_BA_PRI_${RUN}`;
    await mkBudget({ fiscalYear: 2030, period: 'ANNUAL', category: bCat9, allocatedAmount: '100000000.00', status: BudgetStatus.APPROVED });
    await mkVoucher({ suffix: 'BA9M5', period: '2030-05', category: bCat9, amount: '20000000.00', status: ExpenseVoucherStatus.APPROVED });
    const b9M5 = await mkBudget({ fiscalYear: 2030, period: '2030-05', category: bCat9, allocatedAmount: '10000000.00' });
    const b9M6 = await mkBudget({ fiscalYear: 2030, period: '2030-06', category: bCat9, allocatedAmount: '10000000.00' });
    const b9M5Res = await callApi('POST', `/finance/budgets/${b9M5.id}/approve`, bqt1Tok, {});
    const b9M6Res = await callApi('POST', `/finance/budgets/${b9M6.id}/approve`, bqt1Tok, {});
    const v9Exp = await mkVoucher({ suffix: 'BA9E6', period: '2030-06', category: bCat9, amount: '15000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const v9ExpRes = await callApi('POST', `/finance/expenses/${v9Exp.id}/approve`, bqt2Tok, { allowOverBudget: false });
    assert(
      b9M5Res.status === 409 && b9M6Res.status === 200 && v9ExpRes.status === 409,
      'Monthly budgets checked independently of Annual (2030-05 -> 409, 2030-06 -> 200) and keep priority over Annual (15M -> 409)',
      `m5=${b9M5Res.status} m6=${b9M6Res.status} exp=${v9ExpRes.status}`
    );

    // 6.10 Concurrent Budget Approve (100M, no override) vs Expense Approve (120M, no override) across 3 scopes
    let raceOk = true;
    const raceDetails: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const rCat = `CAT_BA_RACE_${i}_${RUN}`;
      const rBudget = await mkBudget({ fiscalYear: 2030, period: '2030-07', category: rCat, allocatedAmount: '100000000.00' });
      const rExp = await mkVoucher({ suffix: `BAR${i}`, period: '2030-07', category: rCat, amount: '120000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
      const [rb, re] = await Promise.all([
        callApi('POST', `/finance/budgets/${rBudget.id}/approve`, bqt1Tok, { allowOverBudget: false }),
        callApi('POST', `/finance/expenses/${rExp.id}/approve`, bqt2Tok, { allowOverBudget: false }),
      ]);
      const rBudgetDb = await prisma.budget.findUnique({ where: { id: rBudget.id } });
      const rExpDb = await prisma.expenseVoucher.findUnique({ where: { id: rExp.id } });
      const rSumAgg = await prisma.expenseVoucher.aggregate({
        where: { category: rCat, period: '2030-07', status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
        _sum: { amount: true },
      });
      const rSum = new Prisma.Decimal(rSumAgg._sum.amount || 0);
      const validBFirst =
        rb.status === 200 && re.status === 409 && rBudgetDb?.status === BudgetStatus.APPROVED && rExpDb?.status === ExpenseVoucherStatus.PENDING_APPROVAL && rSum.equals(new Prisma.Decimal('0'));
      const validEFirst =
        re.status === 200 && rb.status === 409 && rBudgetDb?.status === BudgetStatus.PENDING_APPROVAL && rExpDb?.status === ExpenseVoucherStatus.APPROVED && rSum.equals(new Prisma.Decimal('120000000'));
      if (!validBFirst && !validEFirst) {
        raceOk = false;
        raceDetails.push(`run${i}: rb=${rb.status} re=${re.status} b=${rBudgetDb?.status} e=${rExpDb?.status} sum=${rSum.toFixed(0)}`);
      }
    }
    assert(
      raceOk,
      'Concurrent Budget Approve (100M) vs Expense Approve (120M) across 3 scopes: strictly serialized (never APPROVED budget with over-limit expense)',
      raceDetails.join('; ')
    );

    // 6.11 Multi-transaction deadlock stress test on shared (fiscalYear, category) + neighbor months
    const sCat = `CAT_BA_DL_${RUN}`;
    const sBudMon = await mkBudget({ fiscalYear: 2030, period: '2030-04', category: sCat, allocatedAmount: '100000000.00' });
    const sBudAnn = await mkBudget({ fiscalYear: 2030, period: 'ANNUAL', category: sCat, allocatedAmount: '100000000.00' });
    const sExp3 = await mkVoucher({ suffix: 'DL3', period: '2030-03', category: sCat, amount: '60000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const sExp4 = await mkVoucher({ suffix: 'DL4', period: '2030-04', category: sCat, amount: '60000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const sExp5 = await mkVoucher({ suffix: 'DL5', period: '2030-05', category: sCat, amount: '60000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });

    const stressResults = await Promise.all([
      callApi('POST', `/finance/budgets/${sBudMon.id}/approve`, bqt1Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/budgets/${sBudAnn.id}/approve`, bqt2Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/expenses/${sExp3.id}/approve`, bqt1Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/expenses/${sExp4.id}/approve`, bqt2Tok, { allowOverBudget: false }),
      callApi('POST', `/finance/expenses/${sExp5.id}/approve`, bqt1Tok, { allowOverBudget: false }),
      callApi('GET', `/finance/budgets?fiscalYear=2030`, bqt2Tok),
    ]);
    const has500 = stressResults.some((r) => r.status >= 500);
    const sBudMonDb = await prisma.budget.findUnique({ where: { id: sBudMon.id } });
    const sBudAnnDb = await prisma.budget.findUnique({ where: { id: sBudAnn.id } });
    let stressInvariantOk = !has500;
    if (sBudMonDb?.status === BudgetStatus.APPROVED) {
      const mSum = await prisma.expenseVoucher.aggregate({
        where: { category: sCat, period: '2030-04', status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } },
        _sum: { amount: true },
      });
      if (new Prisma.Decimal(mSum._sum.amount || 0).gt(new Prisma.Decimal(sBudMonDb.approvedAmount))) {
        stressInvariantOk = false;
      }
    }
    if (sBudAnnDb?.status === BudgetStatus.APPROVED) {
      // Under the existing monthly-overrides-annual priority rule:
      // - If 2030-04 has its own APPROVED monthly budget, 2030-04 is governed by sBudMon while 2030-03 & 2030-05 are governed by ANNUAL (so sExp3 + sExp5 <= 100M).
      // - If 2030-04 does NOT have an APPROVED monthly budget, all 2030-* months are governed by ANNUAL (so total 2030-* <= 100M).
      const annualGovernedWhere =
        sBudMonDb?.status === BudgetStatus.APPROVED
          ? { category: sCat, period: { in: ['2030-03', '2030-05'] }, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } }
          : { category: sCat, period: { startsWith: '2030-' }, status: { in: [ExpenseVoucherStatus.APPROVED, ExpenseVoucherStatus.PAID] } };
      const aSum = await prisma.expenseVoucher.aggregate({
        where: annualGovernedWhere,
        _sum: { amount: true },
      });
      if (new Prisma.Decimal(aSum._sum.amount || 0).gt(new Prisma.Decimal(sBudAnnDb.approvedAmount))) {
        stressInvariantOk = false;
      }
    }
    assert(
      stressInvariantOk,
      'Deadlock stress test (6 concurrent ops on shared fiscalYear+category): zero 500/deadlock and every APPROVED budget satisfies its governed-scope limit',
      `statuses=${JSON.stringify(stressResults.map((r) => r.status))} mon=${sBudMonDb?.status} ann=${sBudAnnDb?.status}`
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    if (createdExpenseIds.length > 0) {
      await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } }).catch(() => {});
    }
    if (createdBudgetIds.length > 0) {
      await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } }).catch(() => {});
    }
    if (origConfig) {
      await prisma.buildingConfig
        .update({
          where: { id: 1 },
          data: { approvalThresholds: origConfig.approvalThresholds },
        })
        .catch(() => {});
    }
  }

  console.log(`\n🏁 SUITE 18/18 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
