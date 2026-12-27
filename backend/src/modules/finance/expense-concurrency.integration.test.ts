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
        username: `${RUN}_bqt1`,
        password: pwHash,
        fullName: 'EC BQT 1',
        role: Role.BQT,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(bqt1.id);

    const bqt2 = await prisma.user.create({
      data: {
        username: `${RUN}_bqt2`,
        password: pwHash,
        fullName: 'EC BQT 2',
        role: Role.BQT,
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
