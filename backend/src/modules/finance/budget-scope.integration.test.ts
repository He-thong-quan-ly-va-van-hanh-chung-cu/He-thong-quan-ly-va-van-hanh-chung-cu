// =========================================================================
// INTEGRATION TEST SUITE 19/19: ONE-PASS FINAL HARDENING (ALL 9 FIX GROUPS)
// Runs against REAL PostgreSQL 16 (least-privilege test_app_user role).
//   1. Annual vs Monthly APPROVED override (DRAFT/PENDING/REJECTED do NOT override)
//      verified across expense approval, budget approval, and GET /finance/budgets
//   2. Maintenance Run ownership (no truthy bypass) + atomic POST /runs/:id/claim
//   3. WorkOrder state transition matrix + Run FAILED -> WorkOrder FAILED (never COMPLETED)
//      + retry FAILED -> ASSIGNED + concurrency/lock ordering
//   4. TECHNICAL-only active staff assignment & department consistency
//   5. Expense accounting period vs expenseDate (cross-period control + LOCKED bypass blocked)
//   6. Category normalization + unbudgeted expense policy & CRITICAL AuditLog
//   7. approvalThresholds safe partial merge + confirmDisableThresholds guard
//   8. Building timezone (Asia/Ho_Chi_Minh) period derivation in PostgreSQL
//   9. RBAC fail-closed verification
// =========================================================================

import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import express from 'express';
import {
  AssetCategory,
  AssetLocationType,
  AssetStatus,
  BudgetStatus,
  ExpenseVoucherStatus,
  MaintenanceFrequency,
  MaintenanceRunStatus,
  Prisma,
  PrismaClient,
  Role,
  StaffDepartment,
  WorkOrderStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { hashPassword } from '../../common/utils/security';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';
import { resolveEffectivePermissions } from '../rbac/rbac.service';
import { dateToPeriod } from './finance.policy';
import {
  CANONICAL_CASE_LOWER,
  CANONICAL_CASE_UPPER,
  canonicalCategorySql,
  normalizeBudgetCategory,
} from './budget-scope.util';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runOnePassHardeningIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🛡️  SUITE 19/19: ONE-PASS FINAL HARDENING (GROUPS 1–9)');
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

  const RUN = `oph_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdExpenseIds: number[] = [];
  const createdBudgetIds: number[] = [];
  const createdPeriods: string[] = [];
  const createdAssetIds: number[] = [];
  const createdPlanIds: number[] = [];
  const createdRunIds: number[] = [];
  const createdWoIds: number[] = [];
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
        },
      },
      create: {
        id: 1,
        buildingName: 'OPH Test Tower',
        timezone: 'Asia/Ho_Chi_Minh',
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
          invoiceBqtAbove: 500_000_000,
          adjustmentBqtAbove: 500_000_000,
          reversalBqtAbove: 500_000_000,
        },
      },
    });

    const pwHash = await hashPassword('OphTestPass!123');
    const mkUser = async (suffix: string, role: Role, department?: StaffDepartment, isActive = true) => {
      const u = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`,
          password: pwHash,
          fullName: `OPH ${suffix}`,
          role,
          department: role === Role.STAFF ? department : null,
          isActive,
          isApproved: true,
        },
      });
      tracker.trackUser(u.id);
      return u;
    };

    const admin = await mkUser('adm', Role.ADMIN);
    const adminNoFin = await mkUser('adm_nf', Role.ADMIN);
    const bqt1 = await mkUser('adm1', Role.ADMIN);
    const bqt2 = await mkUser('adm2', Role.ADMIN);
    const finApprovePerm = await prisma.permission.findUnique({ where: { key: 'finance.approve' } });
    if (finApprovePerm) {
      await prisma.userPermissionOverride.create({
        data: {
          userId: adminNoFin.id,
          permissionId: finApprovePerm.id,
          effect: 'REVOKE',
          reason: 'G6/R1 test missing finance.approve',
          grantedById: admin.id,
        },
      });
    }
    const acct = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const ops = await mkUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const tech1 = await mkUser('tech1', Role.STAFF, StaffDepartment.TECHNICAL);
    const tech2 = await mkUser('tech2', Role.STAFF, StaffDepartment.TECHNICAL);
    const techInactive = await mkUser('tech_off', Role.STAFF, StaffDepartment.TECHNICAL, false);
    const rec = await mkUser('rec', Role.STAFF, StaffDepartment.RECEPTION);
    const sec = await mkUser('sec', Role.STAFF, StaffDepartment.SECURITY);

    const secret = getJwtSecret();
    const adminTok = await createTestSessionToken(prisma, admin, secret);
    const adminNoFinTok = await createTestSessionToken(prisma, adminNoFin, secret);
    const bqt1Tok = await createTestSessionToken(prisma, bqt1, secret);
    const bqt2Tok = await createTestSessionToken(prisma, bqt2, secret);
    const acctTok = await createTestSessionToken(prisma, acct, secret);
    const opsTok = await createTestSessionToken(prisma, ops, secret);
    const tech1Tok = await createTestSessionToken(prisma, tech1, secret);
    const tech2Tok = await createTestSessionToken(prisma, tech2, secret);

    const mkBudget = async (opts: { fiscalYear: number; period: string; category: string; amount: string; status: BudgetStatus }) => {
      const row = await prisma.budget.create({
        data: {
          fiscalYear: opts.fiscalYear,
          period: opts.period,
          category: opts.category,
          allocatedAmount: new Prisma.Decimal(opts.amount),
          approvedAmount: opts.status === BudgetStatus.APPROVED ? new Prisma.Decimal(opts.amount) : new Prisma.Decimal('0.00'),
          status: opts.status,
          createdById: acct.id,
          ...(opts.status === BudgetStatus.APPROVED ? { approvedById: bqt1.id, approvedAt: new Date() } : {}),
        },
      });
      createdBudgetIds.push(row.id);
      return row;
    };

    const mkExpense = async (opts: { suffix: string; period: string; category: string; amount: string; status: ExpenseVoucherStatus }) => {
      const row = await prisma.expenseVoucher.create({
        data: {
          voucherNumber: `PC-${RUN}-${opts.suffix}`.slice(0, 40),
          expenseDate: new Date(`${opts.period}-10T05:00:00.000Z`),
          period: opts.period,
          category: opts.category,
          description: `OPH voucher ${opts.suffix}`,
          amount: new Prisma.Decimal(opts.amount),
          status: opts.status,
          createdById: acct.id,
        },
      });
      createdExpenseIds.push(row.id);
      return row;
    };

    // ------------------------------------------------------------------
    // GROUP 1: ANNUAL vs MONTHLY APPROVED OVERRIDE CONSISTENCY
    // ------------------------------------------------------------------
    const g1Cat = `OPH_G1_${RUN}`.toUpperCase();
    // April: APPROVED monthly 90M + committed 80M (excluded from ANNUAL!)
    await mkBudget({ fiscalYear: 2032, period: '2032-04', category: g1Cat, amount: '90000000.00', status: BudgetStatus.APPROVED });
    await mkExpense({ suffix: 'G1M4', period: '2032-04', category: g1Cat, amount: '80000000.00', status: ExpenseVoucherStatus.PAID });
    // June: APPROVED monthly 50M + committed 40M (multiple APPROVED months excluded!)
    await mkBudget({ fiscalYear: 2032, period: '2032-06', category: g1Cat, amount: '50000000.00', status: BudgetStatus.APPROVED });
    await mkExpense({ suffix: 'G1M6', period: '2032-06', category: g1Cat, amount: '40000000.00', status: ExpenseVoucherStatus.APPROVED });
    // May: NO monthly budget, committed 30M (counted in ANNUAL!)
    await mkExpense({ suffix: 'G1M5', period: '2032-05', category: g1Cat, amount: '30000000.00', status: ExpenseVoucherStatus.APPROVED });
    // July/Aug/Sep: DRAFT/PENDING/REJECTED monthly budgets must NOT exclude expenses from ANNUAL!
    await mkBudget({ fiscalYear: 2032, period: '2032-07', category: g1Cat, amount: '100000000.00', status: BudgetStatus.DRAFT });
    await mkExpense({ suffix: 'G1M7', period: '2032-07', category: g1Cat, amount: '20000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkBudget({ fiscalYear: 2032, period: '2032-08', category: g1Cat, amount: '100000000.00', status: BudgetStatus.PENDING_APPROVAL });
    await mkExpense({ suffix: 'G1M8', period: '2032-08', category: g1Cat, amount: '10000000.00', status: ExpenseVoucherStatus.APPROVED });
    await mkBudget({ fiscalYear: 2032, period: '2032-09', category: g1Cat, amount: '100000000.00', status: BudgetStatus.REJECTED });
    await mkExpense({ suffix: 'G1M9', period: '2032-09', category: g1Cat, amount: '10000000.00', status: ExpenseVoucherStatus.APPROVED });
    // Annual budget 100M (PENDING_APPROVAL) -> total ANNUAL committed = 30+20+10+10 = 70M (excludes Apr 80M & Jun 40M!)
    const g1Ann = await mkBudget({ fiscalYear: 2032, period: 'ANNUAL', category: g1Cat, amount: '100000000.00', status: BudgetStatus.PENDING_APPROVAL });

    const g1ListBefore = await callApi('GET', '/finance/budgets?fiscalYear=2032', bqt1Tok);
    const g1AnnView = (g1ListBefore.body?.data || []).find((b: any) => b.id === g1Ann.id);
    assert(
      g1AnnView &&
        g1AnnView.committedAmount === '70000000.00' &&
        g1AnnView.actualAmount === '0.00' &&
        g1AnnView.remainingAmount === '30000000.00' &&
        g1AnnView.utilizationPercent === 70,
      'G1-1: GET /finance/budgets ANNUAL excludes ONLY APPROVED monthly (Apr & Jun) and counts May+Jul(DRAFT)+Aug(PENDING)+Sep(REJECTED)=70M',
      `view=${JSON.stringify({ c: g1AnnView?.committedAmount, a: g1AnnView?.actualAmount, r: g1AnnView?.remainingAmount, u: g1AnnView?.utilizationPercent })}`
    );

    const g1AnnApprove = await callApi('POST', `/finance/budgets/${g1Ann.id}/approve`, bqt1Tok, {});
    assert(g1AnnApprove.status === 200, 'G1-2: ANNUAL budget 100M approves cleanly (70M <= 100M after excluding Apr 80M & Jun 40M)', `got ${g1AnnApprove.status}`);

    // Expense 25M in Oct (no monthly) -> 70+25=95M <= 100M -> 200; Expense 10M in Nov -> 95+10=105M > 100M -> 409
    const g1ExpOk = await mkExpense({ suffix: 'G1M10', period: '2032-10', category: g1Cat, amount: '25000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const g1ExpBlk = await mkExpense({ suffix: 'G1M11', period: '2032-11', category: g1Cat, amount: '10000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const g1OkRes = await callApi('POST', `/finance/expenses/${g1ExpOk.id}/approve`, bqt2Tok, { allowOverBudget: false });
    const g1BlkRes = await callApi('POST', `/finance/expenses/${g1ExpBlk.id}/approve`, bqt2Tok, { allowOverBudget: false });
    // Expense 5M in Apr (monthly 90M, committed 80M -> 85M <= 90M) -> 200 (uses monthly limit, NOT annual!)
    const g1ExpApr = await mkExpense({ suffix: 'G1M4B', period: '2032-04', category: g1Cat, amount: '5000000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const g1AprRes = await callApi('POST', `/finance/expenses/${g1ExpApr.id}/approve`, bqt2Tok, { allowOverBudget: false });
    assert(
      g1OkRes.status === 200 && g1BlkRes.status === 409 && g1AprRes.status === 200,
      'G1-3: Expense approval respects ANNUAL exclusion (Oct 25M=200, Nov 10M=409) and monthly keeps own limit (Apr 5M=200)',
      `ok=${g1OkRes.status} blk=${g1BlkRes.status} apr=${g1AprRes.status}`
    );

    // ------------------------------------------------------------------
    // GROUPS 2, 3, 4: MAINTENANCE OWNERSHIP, FAILED WORKORDER, TECHNICAL-ONLY
    // ------------------------------------------------------------------
    const asset = await prisma.asset.create({
      data: {
        assetCode: `AST-${RUN.slice(-8)}`,
        name: `Pump ${RUN}`,
        category: AssetCategory.PLUMBING,
        locationType: AssetLocationType.COMMON_AREA,
        locationDescription: 'Basement B1',
        status: AssetStatus.IN_SERVICE,
        createdById: ops.id,
      },
    });
    createdAssetIds.push(asset.id);

    // Group 4: Non-TECHNICAL & inactive staff rejected on PM Plan create
    const badPlanRec = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id, name: 'Bad rec plan', frequency: MaintenanceFrequency.MONTHLY, startDate: '2026-12-01T02:00:00.000Z', assignedUserId: rec.id,
    });
    const badPlanSec = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id, name: 'Bad sec plan', frequency: MaintenanceFrequency.MONTHLY, startDate: '2026-12-01T02:00:00.000Z', assignedUserId: sec.id,
    });
    const badPlanOps = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id, name: 'Bad ops plan', frequency: MaintenanceFrequency.MONTHLY, startDate: '2026-12-01T02:00:00.000Z', assignedUserId: ops.id,
    });
    const badPlanOff = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id, name: 'Bad inactive plan', frequency: MaintenanceFrequency.MONTHLY, startDate: '2026-12-01T02:00:00.000Z', assignedUserId: techInactive.id,
    });
    const badPlanDept = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id, name: 'Bad dept mismatch', frequency: MaintenanceFrequency.MONTHLY, startDate: '2026-12-01T02:00:00.000Z', assignedUserId: tech1.id, assignedDepartment: StaffDepartment.OPERATIONS,
    });
    assert(
      [badPlanRec.status, badPlanSec.status, badPlanOps.status, badPlanOff.status, badPlanDept.status].every((s) => s === 400),
      'G4-1: PM Plan rejects RECEPTION/SECURITY/OPERATIONS, inactive TECHNICAL, and mismatched assignedDepartment (400)',
      `statuses=${JSON.stringify([badPlanRec.status, badPlanSec.status, badPlanOps.status, badPlanOff.status, badPlanDept.status])}`
    );

    // Create valid UNASSIGNED plan -> generate Run + WorkOrder
    const planRes = await callApi('POST', '/maintenance/plans', opsTok, {
      assetId: asset.id,
      name: `OPH Pump PM ${RUN}`,
      frequency: MaintenanceFrequency.MONTHLY,
      startDate: '2026-12-01T02:00:00.000Z',
      nextRunAt: '2026-12-01T02:00:00.000Z',
    });
    const planId = planRes.body?.data?.id;
    if (planId) createdPlanIds.push(planId);

    await callApi('POST', '/maintenance/runs/generate', opsTok, { planId, asOf: '2026-12-02T02:00:00.000Z' });
    const runRow = await prisma.preventiveMaintenanceRun.findFirst({ where: { planId } });
    if (runRow) {
      createdRunIds.push(runRow.id);
      if (runRow.workOrderId) createdWoIds.push(runRow.workOrderId);
    }

    // Group 2: TECHNICAL CANNOT mutate unassigned Run
    const unassPut = await callApi('PUT', `/maintenance/runs/${runRow.id}`, tech1Tok, { notes: 'Unassigned edit' });
    const unassStart = await callApi('POST', `/maintenance/runs/${runRow.id}/start`, tech1Tok, {});
    const unassFail = await callApi('POST', `/maintenance/runs/${runRow.id}/fail`, tech1Tok, { result: 'Trying to fail unassigned' });
    assert(
      unassPut.status === 403 && unassStart.status === 403 && unassFail.status === 403,
      'G2-1: TECHNICAL blocked (403) from PUT/start/fail on UNASSIGNED MaintenanceRun',
      `put=${unassPut.status} start=${unassStart.status} fail=${unassFail.status}`
    );

    // Group 2: Concurrent atomic claim -> exactly one wins (200), other gets 409
    const [c1, c2] = await Promise.all([
      callApi('POST', `/maintenance/runs/${runRow.id}/claim`, tech1Tok, {}),
      callApi('POST', `/maintenance/runs/${runRow.id}/claim`, tech2Tok, {}),
    ]);
    const cStatuses = [c1.status, c2.status].sort((a, b) => a - b);
    const claimedRun = await prisma.preventiveMaintenanceRun.findUnique({ where: { id: runRow.id } });
    const ownerTok = claimedRun.assignedUserId === tech1.id ? tech1Tok : tech2Tok;
    const otherTok = claimedRun.assignedUserId === tech1.id ? tech2Tok : tech1Tok;
    const otherTechId = claimedRun.assignedUserId === tech1.id ? tech2.id : tech1.id;
    assert(
      cStatuses[0] === 200 && cStatuses[1] === 409 && claimedRun.assignedUserId !== null,
      'G2-2: Concurrent POST /runs/:id/claim is atomic (1x 200, 1x 409)',
      `statuses=${JSON.stringify(cStatuses)}`
    );

    // Other tech blocked (403); owner succeeds on start
    const otherStart = await callApi('POST', `/maintenance/runs/${runRow.id}/start`, otherTok, {});
    const ownerStart = await callApi('POST', `/maintenance/runs/${runRow.id}/start`, ownerTok, {});
    assert(
      otherStart.status === 403 && ownerStart.status === 200,
      'G2-3: Non-owner TECHNICAL blocked (403), assigned TECHNICAL starts Run (200)',
      `other=${otherStart.status} owner=${ownerStart.status}`
    );

    // Group 3: Rollback from IN_PROGRESS -> OPEN/ASSIGNED forbidden (409)
    const rbOpen = await callApi('PUT', `/maintenance/work-orders/${runRow.workOrderId}/status`, opsTok, { status: WorkOrderStatus.OPEN });
    const rbAssigned = await callApi('PUT', `/maintenance/work-orders/${runRow.workOrderId}/status`, opsTok, { status: WorkOrderStatus.ASSIGNED });
    assert(
      rbOpen.status === 409 && rbAssigned.status === 409,
      'G3-1: WorkOrder rollback IN_PROGRESS -> OPEN/ASSIGNED blocked (409)',
      `open=${rbOpen.status} assigned=${rbAssigned.status}`
    );

    // Group 3: Run fail requires reason (400), marks BOTH Run=FAILED and WorkOrder=FAILED (NEVER COMPLETED!)
    const failNoReason = await callApi('POST', `/maintenance/runs/${runRow.id}/fail`, ownerTok, {});
    const failOk = await callApi('POST', `/maintenance/runs/${runRow.id}/fail`, ownerTok, { result: 'Motor bearing seized' });
    const failedRunDb = await prisma.preventiveMaintenanceRun.findUnique({ where: { id: runRow.id } });
    const failedWoDb = await prisma.workOrder.findUnique({ where: { id: runRow.workOrderId } });
    const retireFailed = await callApi('POST', `/assets/${asset.id}/retire`, opsTok, { reason: 'Try retire failed WO' });
    assert(
      failNoReason.status === 400 &&
        failOk.status === 200 &&
        failedRunDb?.status === MaintenanceRunStatus.FAILED &&
        failedWoDb?.status === WorkOrderStatus.FAILED &&
        failedWoDb?.completedAt === null &&
        failedWoDb?.completionNotes === 'Motor bearing seized' &&
        retireFailed.status === 409,
      'G3-2: Run FAIL requires reason, sets Run=FAILED & WorkOrder=FAILED (never COMPLETED), preserves reason & blocks Asset retire (409)',
      `noReason=${failNoReason.status} fail=${failOk.status} run=${failedRunDb?.status} wo=${failedWoDb?.status} retire=${retireFailed.status}`
    );

    // Direct FAILED -> COMPLETED blocked; retry via reassign FAILED -> ASSIGNED & Run -> PENDING -> start -> complete!
    const directComplete = await callApi('PUT', `/maintenance/work-orders/${runRow.workOrderId}/status`, opsTok, { status: WorkOrderStatus.COMPLETED });
    const assignBad = await callApi('POST', `/maintenance/work-orders/${runRow.workOrderId}/assign`, opsTok, { technicianId: rec.id });
    const retryAssign = await callApi('POST', `/maintenance/work-orders/${runRow.workOrderId}/assign`, opsTok, { technicianId: otherTechId });
    const retriedWo = await prisma.workOrder.findUnique({ where: { id: runRow.workOrderId } });
    const retriedRun = await prisma.preventiveMaintenanceRun.findUnique({ where: { id: runRow.id } });
    const adminNotes = await callApi('PUT', `/maintenance/runs/${runRow.id}`, adminTok, { notes: 'Admin assign override note' });
    assert(
      directComplete.status === 409 &&
        assignBad.status === 400 &&
        retryAssign.status === 200 &&
        retriedWo?.status === WorkOrderStatus.ASSIGNED &&
        retriedRun?.status === MaintenanceRunStatus.PENDING &&
        adminNotes.status === 200,
      'G3-3/G4-2: FAILED cannot jump to COMPLETED, rejects non-TECHNICAL assign (400), retries cleanly (WO=ASSIGNED, Run=PENDING), ADMIN with maintenance.assign succeeds',
      `direct=${directComplete.status} bad=${assignBad.status} retry=${retryAssign.status} wo=${retriedWo?.status} run=${retriedRun?.status} adm=${adminNotes.status}`
    );

    // Concurrent Run start vs WorkOrder IN_PROGRESS status update -> zero deadlock & fully synchronized!
    const [concWoStart, concRunStart] = await Promise.all([
      callApi('PUT', `/maintenance/work-orders/${runRow.workOrderId}/status`, otherTok, { status: WorkOrderStatus.IN_PROGRESS }),
      callApi('POST', `/maintenance/runs/${runRow.id}/start`, opsTok, {}),
    ]);
    const concStatuses = [concWoStart.status, concRunStart.status].sort((a, b) => a - b);
    const concWoDb = await prisma.workOrder.findUnique({ where: { id: runRow.workOrderId } });
    const concRunDb = await prisma.preventiveMaintenanceRun.findUnique({ where: { id: runRow.id } });
    assert(
      concStatuses[0] === 200 &&
        concStatuses[1] === 409 &&
        concWoDb?.status === WorkOrderStatus.IN_PROGRESS &&
        concRunDb?.status === MaintenanceRunStatus.IN_PROGRESS,
      'G3-4: Concurrent WorkOrder IN_PROGRESS vs Run start completes deadlock-free (1x 200, 1x 409) with synced IN_PROGRESS state',
      `statuses=${JSON.stringify(concStatuses)} wo=${concWoDb?.status} run=${concRunDb?.status}`
    );

    // ------------------------------------------------------------------
    // GROUP 5 & GROUP 8: EXPENSE PERIOD CONTROL & ASIA/HO_CHI_MINH TIMEZONE
    // ------------------------------------------------------------------
    // 2026-04-30T17:30:00.000Z = 2026-05-01 00:30 ICT -> period 2026-05
    const tzRes1 = await callApi('POST', '/finance/expenses', acctTok, {
      expenseDate: '2026-04-30T17:30:00.000Z',
      category: '  utilities  ',
      description: 'ICT 00:30 boundary test',
      amount: 100000,
    });
    if (tzRes1.body?.data?.id) createdExpenseIds.push(tzRes1.body.data.id);
    // 2026-04-30T23:59:00.000Z = 2026-05-01 06:59 ICT -> period 2026-05
    const tzRes2 = await callApi('POST', '/finance/expenses', acctTok, {
      expenseDate: '2026-04-30T23:59:00.000Z',
      category: 'Utilities',
      description: 'ICT 06:59 boundary test',
      amount: 100000,
    });
    if (tzRes2.body?.data?.id) createdExpenseIds.push(tzRes2.body.data.id);
    assert(
      tzRes1.status === 201 && tzRes1.body?.data?.period === '2026-05' && tzRes1.body?.data?.category === 'UTILITIES' &&
        tzRes2.status === 201 && tzRes2.body?.data?.period === '2026-05' && tzRes2.body?.data?.category === 'UTILITIES',
      'G8/G6-1: Expense at 00:30 & 06:59 ICT May 1 derives period 2026-05 and normalizes category to UTILITIES',
      `r1=${tzRes1.status}/${tzRes1.body?.data?.period}/${tzRes1.body?.data?.category}`
    );

    // Lock period 2033-01 -> cannot bypass by posting expenseDate in 2033-01 to OPEN period 2033-02!
    createdPeriods.push('2033-01');
    await prisma.accountingPeriod.upsert({
      where: { period: '2033-01' },
      update: { status: 'LOCKED' },
      create: { period: '2033-01', status: 'LOCKED', lockedById: acct.id, lockedAt: new Date() },
    });

    // Grant expenses.create temporarily to bqt1 BEFORE lockedBypass so authz passes and DB period lock returns 409
    const expCreatePerm = await prisma.permission.findUnique({ where: { key: 'expenses.create' } });
    if (expCreatePerm) {
      await prisma.userPermissionOverride.create({
        data: { userId: bqt1.id, permissionId: expCreatePerm.id, effect: 'GRANT', reason: 'OPH G5 test', grantedById: admin.id },
      });
    }

    const lockedBypass = await callApi('POST', '/finance/expenses', bqt1Tok, {
      expenseDate: '2033-01-15T05:00:00.000Z',
      period: '2033-02',
      category: 'MAINTENANCE',
      description: 'Try bypass locked period',
      amount: 100000,
      allowCrossPeriodPosting: true,
      crossPeriodReason: 'Attempting bypass locked period',
    });
    const crossNoFlag = await callApi('POST', '/finance/expenses', acctTok, {
      expenseDate: '2033-02-15T05:00:00.000Z',
      period: '2033-03',
      category: 'MAINTENANCE',
      description: 'Cross period no flag',
      amount: 100000,
    });
    const crossNoPerm = await callApi('POST', '/finance/expenses', acctTok, {
      expenseDate: '2033-02-15T05:00:00.000Z',
      period: '2033-03',
      category: 'MAINTENANCE',
      description: 'Cross period no perm',
      amount: 100000,
      allowCrossPeriodPosting: true,
      crossPeriodReason: 'Valid reason without perm',
    });
    assert(
      lockedBypass.status === 409 &&
        crossNoFlag.status === 400 &&
        crossNoPerm.status === 403,
      'G5-1: Expense cross-period blocks LOCKED expenseDate (409), missing flag (400), and missing elevated permission (403)',
      `locked=${lockedBypass.status} noFlag=${crossNoFlag.status} noPerm=${crossNoPerm.status}`
    );

    const crossAuthOk = await callApi('POST', '/finance/expenses', bqt1Tok, {
      expenseDate: '2033-02-15T05:00:00.000Z',
      period: '2033-03',
      category: 'MAINTENANCE',
      description: 'Authorized cross period voucher',
      amount: 100000,
      allowCrossPeriodPosting: true,
      crossPeriodReason: 'Hoa don NCC ve muon ky sau',
    });
    if (crossAuthOk.body?.data?.id) createdExpenseIds.push(crossAuthOk.body.data.id);
    const crossAuthLog = crossAuthOk.body?.data?.id
      ? await prisma.auditLog.findFirst({ where: { entityType: 'ExpenseVoucher', entityId: String(crossAuthOk.body.data.id), action: 'EXPENSE_VOUCHER_CREATED' } })
      : null;
    const crossAfter = (crossAuthLog?.afterData || {}) as Record<string, any>;
    assert(
      crossAuthOk.status === 201 &&
        crossAfter.crossPeriodPosting === true &&
        crossAfter.derivedExpensePeriod === '2033-02' &&
        crossAfter.accountingPeriod === '2033-03' &&
        crossAuthLog?.reason === 'Hoa don NCC ve muon ky sau',
      'G5-2: Authorized cross-period posting succeeds (201) with AuditLog recording expenseDate, derivedExpensePeriod, accountingPeriod & reason',
      `status=${crossAuthOk.status} after=${JSON.stringify(crossAfter)}`
    );

    // ------------------------------------------------------------------
    // GROUP 7 & GROUP 6: PARTIAL approvalThresholds MERGE & UNBUDGETED POLICY
    // ------------------------------------------------------------------
    const badNullCfg = await callApi('PUT', '/settings/building', adminTok, { approvalThresholds: null });
    const badEmptyCfg = await callApi('PUT', '/settings/building', adminTok, { approvalThresholds: {} });
    const partialCfg = await callApi('PUT', '/settings/building', adminTok, {
      approvalThresholds: {
        expenseAdminMax: 7777777,
        allowUnbudgetedExpenses: false,
      },
    });
    const mergedAfter = partialCfg.body?.data?.approvalThresholds || {};
    assert(
      badNullCfg.status === 400 &&
        badEmptyCfg.status === 400 &&
        partialCfg.status === 200 &&
        mergedAfter.expenseAdminMax === 7777777 &&
        mergedAfter.requireBqtAbove === 500_000_000 &&
        mergedAfter.invoiceBqtAbove === 500_000_000 &&
        mergedAfter.adjustmentBqtAbove === 500_000_000 &&
        mergedAfter.reversalBqtAbove === 500_000_000 &&
        mergedAfter.allowUnbudgetedExpenses === false,
      'G7-1: PUT /settings/building rejects null/{} and merges partial approvalThresholds without wiping other keys',
      `null=${badNullCfg.status} empty=${badEmptyCfg.status} merged=${JSON.stringify(mergedAfter)}`
    );

    const disableNoConfirm = await callApi('PUT', '/settings/building', adminTok, {
      approvalThresholds: { reversalBqtAbove: null },
    });
    const disableWithConfirm = await callApi('PUT', '/settings/building', adminTok, {
      approvalThresholds: { reversalBqtAbove: null },
      confirmDisableThresholds: true,
    });
    const afterDisable = disableWithConfirm.body?.data?.approvalThresholds || {};
    assert(
      disableNoConfirm.status === 400 &&
        disableWithConfirm.status === 200 &&
        afterDisable.reversalBqtAbove === undefined &&
        afterDisable.expenseAdminMax === 7777777 &&
        afterDisable.invoiceBqtAbove === 500_000_000,
      'G7-2: Clearing a single approvalThresholds key requires confirmDisableThresholds=true and leaves other keys intact',
      `noConfirm=${disableNoConfirm.status} ok=${disableWithConfirm.status} after=${JSON.stringify(afterDisable)}`
    );

    // Group 6: Unbudgeted expense policy (default fail-closed, opt-in override, exempt category, and /api/bqt tombstone 410)
    // First confirm explicit allowUnbudgetedExpenses=false blocks even WITH allowUnbudgeted=true & budgets.approve
    const unbudExp = await mkExpense({ suffix: 'G6UB', period: '2033-04', category: `NO_BUD_${RUN}`, amount: '500000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const ubBlkFalse = await callApi('POST', `/finance/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Should stay blocked when false',
    });
    const ubBqtTombstone = await callApi('POST', `/bqt/approvals/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'BQT endpoint is tombstoned',
    });
    assert(
      ubBlkFalse.status === 409 && ubBqtTombstone.status === 410,
      'G6-2A: allowUnbudgetedExpenses=false blocks Finance approve (409) and /bqt endpoint returns 410 Gone',
      `fin=${ubBlkFalse.status} bqt=${ubBqtTombstone.status}`
    );

    // Clear allowUnbudgetedExpenses via direct DB so default (missing key) is tested fail-closed
    await prisma.buildingConfig.update({
      where: { id: 1 },
      data: {
        approvalThresholds: {
          expenseAdminMax: 7777777,
          requireBqtAbove: 500_000_000,
          invoiceBqtAbove: 500_000_000,
          adjustmentBqtAbove: 500_000_000,
          reversalBqtAbove: 500_000_000,
        },
      },
    });
    const ubDefaultFin = await callApi('POST', `/finance/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      allowUnbudgeted: true,
      unbudgetedReason: 'Must fail closed when unset',
    });
    assert(
      ubDefaultFin.status === 409,
      'G6-2B: Default missing allowUnbudgetedExpenses fails closed (409) on Finance approve',
      `fin=${ubDefaultFin.status}`
    );

    // Enable opt-in allowUnbudgetedExpenses=true (and confirm requireApprovedBudgetCategories overrides it)
    const reqCat = `REQ_BUD_${RUN}`.toUpperCase();
    const exemptCat = `EXEMPT_BUD_${RUN}`.toUpperCase();
    await callApi('PUT', '/settings/building', adminTok, {
      approvalThresholds: {
        allowUnbudgetedExpenses: true,
        requireApprovedBudgetCategories: [reqCat],
        unbudgetedAllowedCategories: [exemptCat],
      },
    });

    const reqBudExp = await mkExpense({ suffix: 'G6RQ', period: '2033-04', category: reqCat, amount: '300000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const reqBudRes = await callApi('POST', `/finance/expenses/${reqBudExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Must stay blocked by requireApprovedBudgetCategories',
    });

    const ubOnlyOverBudget = await callApi('POST', `/finance/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowOverBudget: true,
      overBudgetReason: 'Over budget flag must not bypass unbudgeted',
    });
    const ubNoReason = await callApi('POST', `/finance/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'ok',
    });
    const ubOk = await callApi('POST', `/finance/expenses/${unbudExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Chi khan cap chua kip lap ngan sach',
    });
    const ubLog = await prisma.auditLog.findFirst({
      where: { entityType: 'ExpenseVoucher', entityId: String(unbudExp.id), action: 'EXPENSE_VOUCHER_APPROVED' },
      orderBy: { id: 'desc' },
    });
    const ubLogAfter = (ubLog?.afterData || {}) as Record<string, any>;
    assert(
      reqBudRes.status === 409 &&
        ubOnlyOverBudget.status === 409 &&
        ubNoReason.status === 400 &&
        ubOk.status === 200 &&
        ubLog?.severity === 'CRITICAL' &&
        ubLogAfter.budgetState === 'NO_APPROVED_BUDGET' &&
        ubLogAfter.unbudgetedReason === 'Chi khan cap chua kip lap ngan sach',
      'G6-2C: Opt-in unbudgeted blocks required-category (409), blocks allowOverBudget bypass (409), requires reason (400), logs CRITICAL NO_APPROVED_BUDGET AuditLog (200)',
      `req=${reqBudRes.status} ob=${ubOnlyOverBudget.status} noR=${ubNoReason.status} ok=${ubOk.status} sev=${ubLog?.severity} state=${ubLogAfter.budgetState}`
    );

    // Also verify opt-in override enforces budgets.approve => 403 on PENDING_ADMIN_APPROVAL
    const bqtNoBudPerm = await prisma.permission.findUnique({ where: { key: 'budgets.approve' } });
    let tempRevokeId: number | null = null;
    if (bqtNoBudPerm) {
      const ov = await prisma.userPermissionOverride.create({
        data: { userId: bqt2.id, permissionId: bqtNoBudPerm.id, effect: 'REVOKE', reason: 'G6 ADMIN no budgets.approve test', grantedById: admin.id },
      });
      tempRevokeId = ov.id;
    }
    const ubBqtExp = await mkExpense({ suffix: 'G6BQ', period: '2033-04', category: `NO_BUD_BQT_${RUN}`, amount: '500000.00', status: ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL });
    const ubBqtNoPerm = await callApi('POST', `/finance/expenses/${ubBqtExp.id}/approve`, bqt2Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Missing budgets.approve must 403',
    });
    const ubBqtOk = await callApi('POST', `/finance/expenses/${ubBqtExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'ADMIN opt-in unbudgeted override valid',
    });
    if (tempRevokeId) await prisma.userPermissionOverride.delete({ where: { id: tempRevokeId } }).catch(() => {});

    const exemptExp = await mkExpense({ suffix: 'G6EX', period: '2033-04', category: exemptCat, amount: '200000.00', status: ExpenseVoucherStatus.PENDING_APPROVAL });
    const exemptOk = await callApi('POST', `/finance/expenses/${exemptExp.id}/approve`, bqt1Tok, {});
    const exemptLog = await prisma.auditLog.findFirst({
      where: { entityType: 'ExpenseVoucher', entityId: String(exemptExp.id), action: 'EXPENSE_VOUCHER_APPROVED' },
      orderBy: { id: 'desc' },
    });
    const exemptAfter = (exemptLog?.afterData || {}) as Record<string, any>;
    assert(
      ubBqtNoPerm.status === 403 &&
        ubBqtOk.status === 200 &&
        exemptOk.status === 200 &&
        exemptAfter.budgetState === 'EXEMPT_BY_POLICY',
      'G6-2D: Finance approve enforces budgets.approve (403 -> 200) and unbudgetedAllowedCategories approves cleanly with EXEMPT_BY_POLICY audit',
      `adm403=${ubBqtNoPerm.status} adm200=${ubBqtOk.status} exempt=${exemptOk.status} state=${exemptAfter.budgetState}`
    );

    // ------------------------------------------------------------------
    // RESIDUAL AUDIT: THRESHOLD=0, AMERICA/LOS_ANGELES TZ, LEGACY CATEGORIES & CONFLICT CHECK
    // ------------------------------------------------------------------
    const zeroThreshReject = await callApi('PUT', '/settings/building', adminTok, {
      approvalThresholds: { expenseAdminMax: 0 },
    });
    // Simulate legacy DB threshold=0 directly
    await prisma.buildingConfig.update({
      where: { id: 1 },
      data: {
        approvalThresholds: {
          expenseAdminMax: 0,
          requireBqtAbove: 500_000_000,
          allowUnbudgetedExpenses: true,
        },
      },
    });
    const lzExp = await mkExpense({ suffix: 'LZ0', period: '2033-04', category: exemptCat, amount: '1000.00', status: ExpenseVoucherStatus.DRAFT });
    const lzSub = await callApi('POST', `/finance/expenses/${lzExp.id}/submit`, acctTok, {});
    const lzAdminBlk = await callApi('POST', `/finance/expenses/${lzExp.id}/approve`, adminNoFinTok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Caller lacks finance.approve on legacy 0',
    });
    const lzBqtOk = await callApi('POST', `/finance/expenses/${lzExp.id}/approve`, bqt1Tok, {
      allowUnbudgeted: true,
      unbudgetedReason: 'Independent ADMIN approves legacy 0 expense cleanly',
    });
    assert(
      zeroThreshReject.status === 400 &&
        lzSub.status === 200 &&
        lzSub.body?.data?.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL &&
        lzAdminBlk.status === 403 &&
        lzBqtOk.status === 200,
      'R1-1: Threshold=0 rejected on PUT (400); legacy DB 0 enforces PENDING_ADMIN_APPROVAL & finance.approve on BOTH submit & approve',
      `put0=${zeroThreshReject.status} sub=${lzSub.status}/${lzSub.body?.data?.status} noFin=${lzAdminBlk.status} adm=${lzBqtOk.status}`
    );

    // Restore high threshold & test America/Los_Angeles defaultDateForPeriod on real PG
    await prisma.buildingConfig.update({
      where: { id: 1 },
      data: {
        timezone: 'America/Los_Angeles',
        approvalThresholds: {
          expenseAdminMax: 500_000_000,
          requireBqtAbove: 500_000_000,
          allowUnbudgetedExpenses: true,
        },
      },
    });
    const laExp = await callApi('POST', '/finance/expenses', acctTok, {
      period: '2026-01',
      category: `LA_TZ_${RUN}`,
      description: 'Los Angeles defaultDateForPeriod test',
      amount: 100000,
    });
    if (laExp.body?.data?.id) createdExpenseIds.push(laExp.body.data.id);
    const laIso = laExp.body?.data?.expenseDate ? new Date(laExp.body.data.expenseDate).toISOString() : '';
    assert(
      laExp.status === 201 &&
        laIso === '2026-01-01T20:00:00.000Z' &&
        dateToPeriod(new Date(laIso), 'America/Los_Angeles') === '2026-01',
      'R3-1: POST /finance/expenses under America/Los_Angeles sets 2026-01-01T20:00:00.000Z (12:00 PST, period=2026-01)',
      `status=${laExp.status} iso=${laIso}`
    );
    await prisma.buildingConfig.update({ where: { id: 1 }, data: { timezone: 'Asia/Ho_Chi_Minh' } });

    // Legacy un-normalized category rows (multiple internal spaces + mixed case)
    const legacyTag = RUN.slice(-6).toUpperCase();
    const legacyBud = await prisma.budget.create({
      data: {
        fiscalYear: 2034,
        period: '2034-05',
        category: `  legacy   ${legacyTag.toLowerCase()}  `,
        allocatedAmount: new Prisma.Decimal('10000000.00'),
        approvedAmount: new Prisma.Decimal('10000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: acct.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(legacyBud.id);
    const legacyExpPaid = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-LGP`.slice(0, 40),
        expenseDate: new Date('2034-05-10T05:00:00.000Z'),
        period: '2034-05',
        category: `Legacy   ${legacyTag}`,
        description: 'Legacy un-normalized paid expense',
        amount: new Prisma.Decimal('7000000.00'),
        status: ExpenseVoucherStatus.PAID,
        createdById: acct.id,
      },
    });
    createdExpenseIds.push(legacyExpPaid.id);
    const legacyExpOver = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-LGO`.slice(0, 40),
        expenseDate: new Date('2034-05-11T05:00:00.000Z'),
        period: '2034-05',
        category: `LEGACY ${legacyTag}`,
        description: 'Canonical expense pushing over legacy budget',
        amount: new Prisma.Decimal('5000000.00'),
        status: ExpenseVoucherStatus.PENDING_APPROVAL,
        createdById: acct.id,
      },
    });
    createdExpenseIds.push(legacyExpOver.id);

    const legacyDupRes = await callApi('POST', '/finance/budgets', acctTok, {
      fiscalYear: 2034,
      period: '2034-05',
      category: `LEGACY ${legacyTag}`,
      allocatedAmount: 5000000,
    });
    const legacyBudList = await callApi('GET', '/finance/budgets?fiscalYear=2034', bqt1Tok);
    const legacyBudView = (legacyBudList.body?.data || []).find((b: any) => b.id === legacyBud.id);
    const legacyAppBlocked = await callApi('POST', `/finance/expenses/${legacyExpOver.id}/approve`, bqt1Tok, { allowOverBudget: false });
    const legacyReport = await callApi('GET', '/reports/financial?period=2034-05', bqt1Tok);
    const legacyRepBud = (legacyReport.body?.data?.budgetVsActual || []).find((b: any) => b.budgetId === legacyBud.id);
    assert(
      legacyDupRes.status === 409 &&
        legacyBudView?.committedAmount === '7000000.00' &&
        legacyBudView?.actualAmount === '7000000.00' &&
        legacyAppBlocked.status === 409 &&
        legacyRepBud?.committedExpense === '7000000.00' &&
        legacyRepBud?.normalizedCategory === `LEGACY ${legacyTag}`,
      'R4-1: Legacy multi-space/mixed-case rows match canonically across duplicate check (409), GET budgets, expense approval (409), and financial report',
      `dup=${legacyDupRes.status} budC=${legacyBudView?.committedAmount} app=${legacyAppBlocked.status} repC=${legacyRepBud?.committedExpense} repCat=${legacyRepBud?.normalizedCategory}`
    );

    // R4-2: Execute the EXACT migration.sql file against a brand-new disposable PostgreSQL 16 database
    const adminDbUrlRaw = process.env.MIGRATION_TEST_ADMIN_DATABASE_URL || '';
    if (!adminDbUrlRaw) {
      const msg = 'R4-2: MIGRATION_TEST_ADMIN_DATABASE_URL is required to execute real migration.sql on a disposable PG16 database';
      if (process.env.CI === 'true') {
        assert(false, msg);
      } else {
        console.warn(`  ⚠️ [SKIP-LOCAL] ${msg}`);
      }
    } else {
      const adminUrl = new URL(adminDbUrlRaw);
      const dispDbName = `apartment_mig_test_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const basePsqlEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PGPASSWORD: decodeURIComponent(adminUrl.password || ''),
        PGCLIENTENCODING: 'UTF8',
      };
      const psqlBaseArgs = (dbName: string) => [
        '-v', 'ON_ERROR_STOP=1',
        '-h', adminUrl.hostname,
        '-p', adminUrl.port || '5432',
        '-U', decodeURIComponent(adminUrl.username),
        '-d', dbName,
      ];
      const migrationsRoot = path.resolve(__dirname, '../../database/migrations');
      const targetMigDir = '20261231100000_normalize_finance_categories';
      const targetMigFile = path.join(migrationsRoot, targetMigDir, 'migration.sql');
      const predecessorDirs = fs
        .readdirSync(migrationsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name !== targetMigDir && d.name < targetMigDir)
        .map((d) => d.name)
        .sort();

      const dispUrl = new URL(adminDbUrlRaw);
      dispUrl.pathname = `/${dispDbName}`;
      let migClient: PrismaClient | null = null;
      try {
        execFileSync(
          'psql',
          [...psqlBaseArgs(adminUrl.pathname.replace(/^\//, '') || 'postgres'), '-c', `CREATE DATABASE "${dispDbName}" ENCODING 'UTF8';`],
          { env: basePsqlEnv, stdio: 'pipe' }
        );
        for (const dir of predecessorDirs) {
          const sqlFile = path.join(migrationsRoot, dir, 'migration.sql');
          if (fs.existsSync(sqlFile)) {
            execFileSync('psql', [...psqlBaseArgs(dispDbName), '-f', sqlFile], { env: basePsqlEnv, stdio: 'pipe' });
          }
        }

        migClient = new PrismaClient({ datasources: { db: { url: dispUrl.toString() } } });
        const migUser = await migClient.user.create({
          data: {
            username: `mig_maker_${RUN}`,
            password: pwHash,
            fullName: 'Migration Test Maker',
            role: Role.STAFF,
            department: StaffDepartment.ACCOUNTING,
            isActive: true,
            isApproved: true,
          },
        });

        const conflictPairs: Array<[string, string, string]> = [
          ['2035-01', '\tUTILITIES', 'UTILITIES'],
          ['2035-02', 'UTILITIES\n', '  UTILITIES  '],
          ['2035-03', 'Facility   Maintenance', 'FACILITY MAINTENANCE'],
          ['2035-04', '\r\n\t bảo   trì \t\n', 'BẢO TRÌ'],
          ['2035-05', 'ba\u0309o tri\u0300', 'BẢO TRÌ'],
          ['2035-06', '\u00A0BETA\u00A0', 'beta'],
          ['2035-07', 'GAMMA   ONE', 'gamma\tone'],
          ['2035-08', 'DELTA\nTWO', 'delta two'],
          ['2035-09', '  ZETA  ', '\t\nZETA\r\n'],
          ['2035-10', 'ETA   CAT', 'ETA CAT'],
          ['2035-11', 'THETA\tCAT', 'theta cat'],
          ['2035-12', 'IOTA\nCAT', 'iota   cat'],
        ];
        const budMigSelect = {
          id: true,
          fiscalYear: true,
          period: true,
          category: true,
          allocatedAmount: true,
          approvedAmount: true,
          status: true,
          createdById: true,
        } as const;
        const partnerIds: number[] = [];
        const keepRows: Array<{ id: number; rawCat: string; expected: string; allocated: string; approved: string; status: BudgetStatus }> = [];
        for (const [period, catA, catB] of conflictPairs) {
          const rowA = await migClient.budget.create({
            data: {
              fiscalYear: 2035,
              period,
              category: catA,
              allocatedAmount: new Prisma.Decimal('1000000.00'),
              approvedAmount: new Prisma.Decimal('0.00'),
              status: BudgetStatus.DRAFT,
              createdById: migUser.id,
            },
            select: budMigSelect,
          });
          const rowB = await migClient.budget.create({
            data: {
              fiscalYear: 2035,
              period,
              category: catB,
              allocatedAmount: new Prisma.Decimal('2000000.00'),
              approvedAmount: new Prisma.Decimal('0.00'),
              status: BudgetStatus.DRAFT,
              createdById: migUser.id,
            },
            select: budMigSelect,
          });
          keepRows.push({
            id: rowA.id,
            rawCat: catA,
            expected: normalizeBudgetCategory(catA),
            allocated: rowA.allocatedAmount.toFixed(2),
            approved: rowA.approvedAmount.toFixed(2),
            status: rowA.status,
          });
          partnerIds.push(rowB.id);
        }
        const expMigSelect = {
          id: true,
          voucherNumber: true,
          expenseDate: true,
          period: true,
          category: true,
          description: true,
          amount: true,
          status: true,
          createdById: true,
        } as const;
        const migExp1 = await migClient.expenseVoucher.create({
          data: {
            voucherNumber: `MIG-EXP-1`,
            expenseDate: new Date('2035-04-10T05:00:00.000Z'),
            period: '2035-04',
            category: '\tđiện   nước\n',
            description: 'Legacy Vietnamese whitespace voucher',
            amount: new Prisma.Decimal('123456.00'),
            status: ExpenseVoucherStatus.PAID,
            createdById: migUser.id,
          },
          select: expMigSelect,
        });
        const migExp2 = await migClient.expenseVoucher.create({
          data: {
            voucherNumber: `MIG-EXP-2`,
            expenseDate: new Date('2035-05-10T05:00:00.000Z'),
            period: '2035-05',
            category: '\u00A0ba\u0309o   tri\u0300\u00A0',
            description: 'Legacy NFD NBSP voucher',
            amount: new Prisma.Decimal('654321.00'),
            status: ExpenseVoucherStatus.APPROVED,
            createdById: migUser.id,
          },
          select: expMigSelect,
        });

        const budBefore = await migClient.budget.findMany({ orderBy: { id: 'asc' }, select: budMigSelect });
        const expBefore = await migClient.expenseVoucher.findMany({ orderBy: { id: 'asc' }, select: expMigSelect });

        // NEGATIVE CASE: execute the EXACT migration.sql file with 12 conflicting Budget scopes
        let migErrOut = '';
        let migFailed = false;
        try {
          execFileSync('psql', [...psqlBaseArgs(dispDbName), '-f', targetMigFile], {
            env: basePsqlEnv,
            stdio: 'pipe',
          });
        } catch (err: any) {
          migFailed = true;
          migErrOut = `${err?.stderr?.toString('utf8') || ''}\n${err?.stdout?.toString('utf8') || ''}`;
        }
        const sampleBracket = migErrOut.match(/\[(.*?)\]/s)?.[1] || '';
        const sampleEntries = sampleBracket ? sampleBracket.split('), (').length : 0;
        const budAfterFail = await migClient.budget.findMany({ orderBy: { id: 'asc' }, select: budMigSelect });
        const expAfterFail = await migClient.expenseVoucher.findMany({ orderBy: { id: 'asc' }, select: expMigSelect });
        const noMutationOnFail =
          JSON.stringify(budBefore) === JSON.stringify(budAfterFail) &&
          JSON.stringify(expBefore) === JSON.stringify(expAfterFail);

        assert(
          migFailed &&
            migErrOut.includes('FINANCE_CATEGORY_NORMALIZATION_CONFLICT') &&
            migErrOut.includes('Detected 12 duplicate Budget scope(s) after canonical normalization (showing first 10)') &&
            sampleEntries === 10 &&
            noMutationOnFail,
          'R4-2A: REAL migration.sql aborts with exact count=12, 10 samples, and ZERO row updates/deletes/merges on disposable PG16 DB',
          `failed=${migFailed} samples=${sampleEntries} unchanged=${noMutationOnFail} err=${migErrOut.slice(0, 260)}`
        );

        // POSITIVE CASE: remove only duplicate partners and execute the EXACT migration.sql file again
        await migClient.budget.deleteMany({ where: { id: { in: partnerIds } } });
        execFileSync('psql', [...psqlBaseArgs(dispDbName), '-f', targetMigFile], {
          env: basePsqlEnv,
          stdio: 'pipe',
        });

        const budAfterOk = await migClient.budget.findMany({ orderBy: { id: 'asc' }, select: budMigSelect });
        const expAfterOk = await migClient.expenseVoucher.findMany({ orderBy: { id: 'asc' }, select: expMigSelect });
        const budAllOk =
          budAfterOk.length === keepRows.length &&
          keepRows.every((orig) => {
            const cur = budAfterOk.find((b) => b.id === orig.id);
            return (
              cur &&
              cur.category === orig.expected &&
              cur.allocatedAmount.toFixed(2) === orig.allocated &&
              cur.approvedAmount.toFixed(2) === orig.approved &&
              cur.status === orig.status
            );
          });
        const exp1Cur = expAfterOk.find((e) => e.id === migExp1.id);
        const exp2Cur = expAfterOk.find((e) => e.id === migExp2.id);
        const expAllOk =
          expAfterOk.length === 2 &&
          exp1Cur?.category === 'ĐIỆN NƯỚC' &&
          exp1Cur?.amount.toFixed(2) === '123456.00' &&
          exp1Cur?.status === ExpenseVoucherStatus.PAID &&
          exp1Cur?.description === 'Legacy Vietnamese whitespace voucher' &&
          exp2Cur?.category === 'BẢO TRÌ' &&
          exp2Cur?.amount.toFixed(2) === '654321.00' &&
          exp2Cur?.status === ExpenseVoucherStatus.APPROVED &&
          exp2Cur?.description === 'Legacy NFD NBSP voucher';
        const canonKeys = new Set(budAfterOk.map((b) => `${b.fiscalYear}|${b.period}|${b.category}`));
        assert(
          budAllOk && expAllOk && canonKeys.size === budAfterOk.length,
          'R4-2B: REAL migration.sql succeeds on conflict-free disposable PG16 DB, canonicalizes Budget & ExpenseVoucher (incl. Vietnamese NFC/NFD & NBSP), preserves all amounts/statuses/descriptions, and leaves 0 duplicates',
          `budAllOk=${budAllOk} expAllOk=${expAllOk} unique=${canonKeys.size}/${budAfterOk.length}`
        );
      } finally {
        if (migClient) await migClient.$disconnect().catch(() => {});
        try {
          execFileSync(
            'psql',
            [...psqlBaseArgs(adminUrl.pathname.replace(/^\//, '') || 'postgres'), '-c', `DROP DATABASE IF EXISTS "${dispDbName}" WITH (FORCE);`],
            { env: basePsqlEnv, stdio: 'pipe' }
          );
        } catch {
          // ignore cleanup failure if DB was never created
        }
      }
    }

    // R4-3: Full SQL <-> TypeScript determinism (all 25 whitespace codepoints, Unicode specials, default / C / POSIX collations)
    const all25Ws = [
      '\u0009', '\u000A', '\u000B', '\u000C', '\u000D', '\u0020',
      '\u00A0', '\u1680',
      '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005',
      '\u2006', '\u2007', '\u2008', '\u2009', '\u200A',
      '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF',
    ];
    const eqInputs = [
      ...all25Ws.map((ws) => `${ws}Utilities${ws}Fee${ws}`),
      '\tUTILITIES',
      'UTILITIES\n',
      '  UTILITIES  ',
      '\r\n\t UTILITIES \u00A0\n',
      'Facility   Maintenance',
      'Facility\t\n\u00A0Maintenance',
      'FACILITY MAINTENANCE',
      'i',
      'ı',
      'İ',
      'đ',
      'Đ',
      'bảo trì điện nước',
      'ba\u0309o tri\u0300',
      'ß',
    ];
    let eqMismatch = '';
    for (const raw of eqInputs) {
      const expected = normalizeBudgetCategory(raw);
      const rows: any[] = await prisma.$queryRaw(Prisma.sql`
        SELECT
          ${canonicalCategorySql(Prisma.sql`${raw}::text`)} AS runtime_val,
          translate(btrim(regexp_replace(normalize(${raw}::text, NFC), E'[\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'), ' '), ${CANONICAL_CASE_LOWER}, ${CANONICAL_CASE_UPPER}) AS mig_default,
          translate(btrim(regexp_replace(normalize(${raw}::text COLLATE "C", NFC), E'[\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'), ' '), ${CANONICAL_CASE_LOWER}, ${CANONICAL_CASE_UPPER}) AS mig_c,
          translate(btrim(regexp_replace(normalize(${raw}::text COLLATE "POSIX", NFC), E'[\\u0009-\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'), ' '), ${CANONICAL_CASE_LOWER}, ${CANONICAL_CASE_UPPER}) AS mig_posix
      `);
      const r = rows[0] || {};
      if (r.runtime_val !== expected || r.mig_default !== expected || r.mig_c !== expected || r.mig_posix !== expected) {
        eqMismatch = `input=${JSON.stringify(raw)} expected=${JSON.stringify(expected)} runtime=${JSON.stringify(r.runtime_val)} def=${JSON.stringify(r.mig_default)} C=${JSON.stringify(r.mig_c)} POSIX=${JSON.stringify(r.mig_posix)}`;
        break;
      }
    }
    const badBudBeta = await callApi('POST', '/finance/budgets', acctTok, { fiscalYear: 2036, period: '2036-01', category: 'straße', allocatedAmount: 1000000 });
    const badExpDotless = await callApi('POST', '/finance/expenses', acctTok, { period: '2036-01', category: 'ısı', description: 'Reject dotless i', amount: 100000 });
    const badExpDotted = await callApi('POST', '/finance/expenses', acctTok, { period: '2036-01', category: 'İstanbul', description: 'Reject dotted I', amount: 100000 });
    const okBudVi = await callApi('POST', '/finance/budgets', acctTok, { fiscalYear: 2036, period: '2036-01', category: '  bảo   trì điện nước  ', allocatedAmount: 5000000 });
    if (okBudVi.body?.data?.id) createdBudgetIds.push(okBudVi.body.data.id);
    assert(
      !eqMismatch &&
        badBudBeta.status === 400 &&
        badExpDotless.status === 400 &&
        badExpDotted.status === 400 &&
        okBudVi.status === 201 &&
        okBudVi.body?.data?.category === 'BẢO TRÌ ĐIỆN NƯỚC',
      'R4-3: All 25 whitespace codepoints + i/ı/İ/đ/Đ/Vietnamese/ß match identically across TS, runtime SQL, and migration SQL under default/C/POSIX collations; API rejects ß/ı/İ (400) and accepts Vietnamese NFC',
      `eqMismatch=${eqMismatch} s=[${badBudBeta.status},${badExpDotless.status},${badExpDotted.status},${okBudVi.status}] vi=${okBudVi.body?.data?.category}`
    );

    // R4-4: Financial Reports canonical category filtering & aggregation across mixed case/whitespace
    const repPeriod = '2034-08';
    const repTag = RUN.slice(-6).toUpperCase();
    const repBudMaint = await prisma.budget.create({
      data: {
        fiscalYear: 2034,
        period: repPeriod,
        category: '\tMaintenance\n',
        allocatedAmount: new Prisma.Decimal('4000000.00'),
        approvedAmount: new Prisma.Decimal('4000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: acct.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    const repBudFac = await prisma.budget.create({
      data: {
        fiscalYear: 2034,
        period: repPeriod,
        category: '  Facility   Maintenance  ',
        allocatedAmount: new Prisma.Decimal('9000000.00'),
        approvedAmount: new Prisma.Decimal('9000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: acct.id,
        approvedById: bqt1.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(repBudMaint.id, repBudFac.id);

    const repExpMaint1 = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${repTag}-RM1`,
        expenseDate: new Date('2034-08-05T05:00:00.000Z'),
        period: repPeriod,
        category: 'maintenance',
        description: 'Legacy lowercase paid maintenance',
        amount: new Prisma.Decimal('1500000.00'),
        status: ExpenseVoucherStatus.PAID,
        createdById: acct.id,
      },
    });
    const repExpMaint2 = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${repTag}-RM2`,
        expenseDate: new Date('2034-08-06T05:00:00.000Z'),
        period: repPeriod,
        category: '\tMAINTENANCE\n',
        description: 'Legacy tab/newline approved maintenance',
        amount: new Prisma.Decimal('500000.00'),
        status: ExpenseVoucherStatus.APPROVED,
        createdById: acct.id,
      },
    });
    const repExpFac1 = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${repTag}-RF1`,
        expenseDate: new Date('2034-08-07T05:00:00.000Z'),
        period: repPeriod,
        category: 'Facility   Maintenance',
        description: 'Legacy multi-space paid facility maintenance',
        amount: new Prisma.Decimal('3200000.00'),
        status: ExpenseVoucherStatus.PAID,
        createdById: acct.id,
      },
    });
    createdExpenseIds.push(repExpMaint1.id, repExpMaint2.id, repExpFac1.id);

    const maintQueryForms = ['maintenance', 'MAINTENANCE', ' Maintenance ', '\tMaintenance\n'];
    const maintRepResponses = await Promise.all(
      maintQueryForms.map((qCat) =>
        callApi('GET', `/reports/financial?period=${repPeriod}&category=${encodeURIComponent(qCat)}`, bqt1Tok)
      )
    );
    const facQueryForms = ['Facility   Maintenance', 'FACILITY MAINTENANCE'];
    const facRepResponses = await Promise.all(
      facQueryForms.map((qCat) =>
        callApi('GET', `/reports/financial?period=${repPeriod}&category=${encodeURIComponent(qCat)}`, bqt1Tok)
      )
    );
    const maintOk = maintRepResponses.every((r) => {
      const bva = (r.body?.data?.budgetVsActual || []).find((x: any) => x.budgetId === repBudMaint.id);
      const hasFac = (r.body?.data?.budgetVsActual || []).some((x: any) => x.budgetId === repBudFac.id);
      return (
        r.status === 200 &&
        r.body?.data?.appliedFilters?.category === 'MAINTENANCE' &&
        r.body?.data?.summary?.paidExpenseTotal === '1500000.00' &&
        r.body?.data?.summary?.committedExpenseTotal === '2000000.00' &&
        bva?.committedExpense === '2000000.00' &&
        bva?.paidExpense === '1500000.00' &&
        !hasFac
      );
    });
    const facOk = facRepResponses.every((r) => {
      const bva = (r.body?.data?.budgetVsActual || []).find((x: any) => x.budgetId === repBudFac.id);
      const hasMaint = (r.body?.data?.budgetVsActual || []).some((x: any) => x.budgetId === repBudMaint.id);
      return (
        r.status === 200 &&
        r.body?.data?.appliedFilters?.category === 'FACILITY MAINTENANCE' &&
        r.body?.data?.summary?.paidExpenseTotal === '3200000.00' &&
        r.body?.data?.summary?.committedExpenseTotal === '3200000.00' &&
        bva?.committedExpense === '3200000.00' &&
        bva?.paidExpense === '3200000.00' &&
        !hasMaint
      );
    });
    assert(
      maintOk && facOk,
      'R4-4: GET /reports/financial filters & aggregates ExpenseVoucher + Budget identically across maintenance/MAINTENANCE/ Maintenance /Facility   Maintenance/FACILITY MAINTENANCE without cross-leakage',
      `maintOk=${maintOk} facOk=${facOk} m0=${JSON.stringify(maintRepResponses[0]?.body?.data?.summary)} f0=${JSON.stringify(facRepResponses[0]?.body?.data?.summary)}`
    );

    // Case-insensitive duplicate budget blocked (409)
    const dupB1 = await callApi('POST', '/finance/budgets', acctTok, {
      fiscalYear: 2033, period: '2033-05', category: `  MixCase_${RUN}  `, allocatedAmount: 10000000,
    });
    if (dupB1.body?.data?.id) createdBudgetIds.push(dupB1.body.data.id);
    const dupB2 = await callApi('POST', '/finance/budgets', acctTok, {
      fiscalYear: 2033, period: '2033-05', category: `mixcase_${RUN}`, allocatedAmount: 10000000,
    });
    assert(dupB1.status === 201 && dupB2.status === 409, 'G6-3: Budget duplicate check is case-insensitive & whitespace-normalized', `b1=${dupB1.status} b2=${dupB2.status}`);

    // Group 9: RBAC fail-closed on empty RolePermission query against real Prisma-like adapter
    const fcRes = await resolveEffectivePermissions(admin.id, Role.ADMIN, null, {
      rolePermission: { findMany: async () => [] },
      userPermissionOverride: { findMany: async () => [] },
    });
    assert(fcRes.effectivePermissions.length === 0, 'G9-1: resolveEffectivePermissions fails closed ([]) when RolePermission returns empty array');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    if (createdRunIds.length > 0) await prisma.preventiveMaintenanceRun.deleteMany({ where: { id: { in: createdRunIds } } }).catch(() => {});
    if (createdWoIds.length > 0) await prisma.workOrder.deleteMany({ where: { id: { in: createdWoIds } } }).catch(() => {});
    if (createdPlanIds.length > 0) await prisma.preventiveMaintenancePlan.deleteMany({ where: { id: { in: createdPlanIds } } }).catch(() => {});
    if (createdAssetIds.length > 0) await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } }).catch(() => {});
    if (createdExpenseIds.length > 0) await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } }).catch(() => {});
    if (createdBudgetIds.length > 0) await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } }).catch(() => {});
    await prisma.budget.deleteMany({ where: { fiscalYear: 2035 } }).catch(() => {});
    if (createdPeriods.length > 0) await prisma.accountingPeriod.deleteMany({ where: { period: { in: createdPeriods } } }).catch(() => {});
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

  console.log(`\n🏁 SUITE 19/19 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
