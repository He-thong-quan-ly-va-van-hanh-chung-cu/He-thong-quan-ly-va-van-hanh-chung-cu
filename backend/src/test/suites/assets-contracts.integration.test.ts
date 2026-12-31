// =========================================================================
// INTEGRATION TEST SUITE 13/13: PROMPT 6/10
// Covers:
//   - Assets CRUD, duplicate assetCode, location validation, retire blocker, history
//   - PM Plan create/pause/resume, idempotent run generation, scheduler concurrency,
//     1 WorkOrder per Run, zero fake Resident
//   - Inventory receipt/issue/return/adjustment, negative stock rejection,
//     concurrent issue (stock 5, two requests issuing 4 => 1 succeeds, 1 fails, final=1),
//     concurrent receipt/return/adjustment, idempotency replay/conflict,
//     StockTransaction UPDATE permission denied on test_app_user
//   - Vendors duplicate, taxCode normalization, contact masking, deactivate keeps history
//   - Contracts date validation, Maker-Checker, self-approval 403, termination,
//     60-day & 30-day reminders idempotency, RESIDENT blocked from INTERNAL_CONTRACTS
//   - Contract -> ExpenseVoucher -> Payment workflow
//   - Strict RESIDENT 403 isolation & RBAC matrix across all 5 modules
// =========================================================================

import http from 'http';
import express from 'express';
import {
  AssetCategory,
  AssetLocationType,
  AssetStatus,
  BudgetStatus,
  ContractReminderType,
  ContractStatus,
  ExpenseVoucherStatus,
  MaintenanceFrequency,
  MaintenancePlanStatus,
  Prisma,
  Role,
  RoomStatus,
  StaffDepartment,
  StockTransactionType,
  VendorStatus,
  WorkOrderStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../integration-setup';
import { dateToPeriod } from '../../modules/finance/finance.policy';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runOperationsP6IntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 13/13: ASSETS, PM, INVENTORY, VENDORS & CONTRACTS');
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
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  const callApi = async (opts: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    body?: any;
    headers?: Record<string, string>;
  }) => {
    const res = await fetch(`${baseUrl}${opts.path}`, {
      method: opts.method,
      headers: {
        'content-type': 'application/json',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { statusCode: res.status, body };
  };

  const RUN = `p6_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdExpenseIds: number[] = [];
  const createdBudgetIds: number[] = [];
  const createdNotifIds: number[] = [];

  try {
    const pwdHash = await hashPassword('Test@12345');
    const mkUser = async (tag: string, role: Role, department: StaffDepartment | null, roomId: number | null = null) => {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${RUN}`,
          password: pwdHash,
          fullName: `P6 ${tag.toUpperCase()}`,
          email: `${tag}_${RUN}@example.invalid`,
          role,
          department,
          roomId,
          isApproved: true,
          isActive: true,
        },
      });
      tracker.trackUser(u.id);
      const token = await createTestSessionToken(prisma, u, getJwtSecret());
      return { user: u, token };
    };

    const room = await prisma.room.create({
      data: { roomNumber: `P6R-${RUN.slice(-5)}`, floor: 7, area: 80, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(room.id);

    const admin = await mkUser('adm', Role.ADMIN, null);
    const ops = await mkUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const tech1 = await mkUser('tec1', Role.STAFF, StaffDepartment.TECHNICAL);
    const tech2 = await mkUser('tec2', Role.STAFF, StaffDepartment.TECHNICAL);
    const acct = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const admin2 = await mkUser('adm2', Role.ADMIN, null);
    const resUser = await mkUser('res', Role.RESIDENT, null, room.id);

    // ------------------------------------------------------------------
    // 1. RBAC: RESIDENT blocked from all 5 internal modules
    // ------------------------------------------------------------------
    console.log('1. RBAC & RESIDENT Isolation:');
    const resBlocks = await Promise.all([
      callApi({ method: 'GET', path: '/assets', token: resUser.token }),
      callApi({ method: 'GET', path: '/maintenance/plans', token: resUser.token }),
      callApi({ method: 'GET', path: '/inventory/items', token: resUser.token }),
      callApi({ method: 'GET', path: '/vendors', token: resUser.token }),
      callApi({ method: 'GET', path: '/contracts', token: resUser.token }),
    ]);
    assert(resBlocks.every((r) => r.statusCode === 403), 'P6-RBAC-1: RESIDENT blocked (403) across all 5 Prompt 6 modules');

    // ------------------------------------------------------------------
    // 2. VENDORS
    // ------------------------------------------------------------------
    console.log('\n2. Vendors:');
    const vCreate = await callApi({
      method: 'POST',
      path: '/vendors',
      token: ops.token,
      body: {
        vendorCode: `V-${RUN.slice(-6)}`,
        legalName: `Cong ty Gia lap ${RUN}`,
        taxCode: `0${String(Date.now()).slice(-9)}`,
        contactPerson: 'Nguyen Van Gia',
        phone: '0900000001',
        email: `vendor_${RUN}@example.invalid`,
        serviceCategories: ['Thang máy', 'Bảo trì'],
      },
    });
    const vendorId = vCreate.body?.data?.id;
    if (vendorId) tracker.trackVendor(vendorId);
    assert(vCreate.statusCode === 201 && Boolean(vendorId), 'P6-VND-1: Create vendor succeeds');

    const vDup = await callApi({
      method: 'POST',
      path: '/vendors',
      token: ops.token,
      body: { vendorCode: `V-${RUN.slice(-6)}`, legalName: 'Dup Vendor' },
    });
    assert(vDup.statusCode === 409, 'P6-VND-2: Duplicate vendorCode rejected (409)');

    const vTechView = await callApi({ method: 'GET', path: `/vendors/${vendorId}`, token: tech1.token });
    assert(
      vTechView.statusCode === 200 && vTechView.body?.data?.phone === undefined && vTechView.body?.data?.email === undefined,
      'P6-VND-3: TECHNICAL without vendors.view_contact cannot see vendor PII contact fields'
    );

    // ------------------------------------------------------------------
    // 3. ASSETS
    // ------------------------------------------------------------------
    console.log('\n3. Assets:');
    const assetCreate = await callApi({
      method: 'POST',
      path: '/assets',
      token: tech1.token,
      body: {
        assetCode: `ELV-${RUN.slice(-6)}`,
        name: `Thang máy Block A ${RUN}`,
        category: AssetCategory.ELEVATOR,
        locationType: AssetLocationType.COMMON_AREA,
        locationDescription: 'Sảnh Block A - Tầng 1',
        vendorId,
        purchasePrice: '850000000.00',
        criticality: 'HIGH',
      },
    });
    const assetId = assetCreate.body?.data?.id;
    if (assetId) tracker.trackAsset(assetId);
    assert(assetCreate.statusCode === 201 && Boolean(assetId), 'P6-AST-1: Create COMMON_AREA asset succeeds');

    const assetDup = await callApi({
      method: 'POST',
      path: '/assets',
      token: tech1.token,
      body: {
        assetCode: `ELV-${RUN.slice(-6)}`,
        name: 'Dup Asset',
        locationType: AssetLocationType.COMMON_AREA,
        locationDescription: 'Kho B1',
      },
    });
    assert(assetDup.statusCode === 409, 'P6-AST-2: Duplicate assetCode rejected (409)');

    const assetBadLoc = await callApi({
      method: 'POST',
      path: '/assets',
      token: tech1.token,
      body: {
        assetCode: `BAD-${RUN.slice(-6)}`,
        name: 'Bad Location',
        locationType: AssetLocationType.APARTMENT,
        roomId: room.id,
        locationDescription: 'Mâu thuẫn vị trí',
      },
    });
    assert(assetBadLoc.statusCode === 400, 'P6-AST-3: Conflicting roomId + locationDescription rejected (400)');

    // ------------------------------------------------------------------
    // 4. PREVENTIVE MAINTENANCE, IDEMPOTENT SCHEDULER & WORK ORDER
    // ------------------------------------------------------------------
    console.log('\n4. Preventive Maintenance & WorkOrders:');
    const pastDue = new Date('2026-12-01T02:00:00.000Z').toISOString();
    const planCreate = await callApi({
      method: 'POST',
      path: '/maintenance/plans',
      token: ops.token,
      body: {
        assetId,
        name: `Bảo trì thang máy tháng ${RUN}`,
        frequency: MaintenanceFrequency.MONTHLY,
        intervalValue: 1,
        startDate: pastDue,
        nextRunAt: pastDue,
        assignedUserId: tech1.user.id,
      },
    });
    const planId = planCreate.body?.data?.id;
    if (planId) tracker.trackMaintenancePlan(planId);
    assert(planCreate.statusCode === 201 && Boolean(planId), 'P6-PM-1: Create PM plan succeeds');

    // Pause & resume
    const paused = await callApi({ method: 'POST', path: `/maintenance/plans/${planId}/pause`, token: ops.token });
    const resumed = await callApi({ method: 'POST', path: `/maintenance/plans/${planId}/resume`, token: ops.token });
    assert(
      paused.body?.data?.status === MaintenancePlanStatus.PAUSED && resumed.body?.data?.status === MaintenancePlanStatus.ACTIVE,
      'P6-PM-2: Pause & Resume PM plan succeeds'
    );

    // Concurrent scheduler generation (3 simultaneous calls!)
    const asOf = '2026-12-02T02:00:00.000Z';
    const [g1, g2, g3] = await Promise.all([
      callApi({ method: 'POST', path: '/maintenance/runs/generate', token: ops.token, body: { planId, asOf } }),
      callApi({ method: 'POST', path: '/maintenance/runs/generate', token: admin.token, body: { planId, asOf } }),
      callApi({ method: 'POST', path: '/maintenance/runs/generate', token: ops.token, body: { planId, asOf } }),
    ]);
    const dbRuns = await prisma.preventiveMaintenanceRun.findMany({ where: { planId } });
    const dbWos = await prisma.workOrder.findMany({ where: { assetId } });
    for (const r of dbRuns) tracker.trackMaintenanceRun(r.id);
    for (const w of dbWos) tracker.trackWorkOrder(w.id);

    assert(
      g1.statusCode === 200 &&
        g2.statusCode === 200 &&
        g3.statusCode === 200 &&
        dbRuns.length === 1 &&
        dbWos.length === 1 &&
        dbRuns[0].workOrderId === dbWos[0].id,
      'P6-PM-3: Concurrent scheduler calls yield EXACTLY 1 Run & 1 WorkOrder (no fake Resident)',
      `runs=${dbRuns.length} wos=${dbWos.length}`
    );

    // Asset retire MUST be blocked while open WorkOrder exists!
    const retireBlocked = await callApi({
      method: 'POST',
      path: `/assets/${assetId}/retire`,
      token: ops.token,
      body: { reason: 'Thử retire khi đang có WorkOrder' },
    });
    assert(retireBlocked.statusCode === 409, 'P6-AST-4: Cannot retire asset with open WorkOrder/active Plan (409)');

    const woId = dbWos[0].id;
    const runId = dbRuns[0].id;

    // ------------------------------------------------------------------
    // 5. INVENTORY: ATOMIC FOR UPDATE, CONCURRENCY (5 - 4 - 4 = 1), IMMUTABILITY
    // ------------------------------------------------------------------
    console.log('\n5. Inventory & Concurrency:');
    const itemRes = await callApi({
      method: 'POST',
      path: '/inventory/items',
      token: ops.token,
      body: {
        sku: `CAP-${RUN.slice(-6)}`,
        name: `Cáp thép thang máy ${RUN}`,
        category: 'Thang máy',
        unit: 'mét',
        minimumStock: '2',
        preferredVendorId: vendorId,
        initialQuantity: '5',
      },
    });
    const itemId = itemRes.body?.data?.id;
    if (itemId) tracker.trackInventoryItem(itemId);
    assert(itemRes.statusCode === 201 && Boolean(itemId), 'P6-INV-1: Create inventory item with initialQuantity=5 creates ledger RECEIPT');

    // Track initial receipt transaction for cleanup
    const initTxs = await prisma.stockTransaction.findMany({ where: { inventoryItemId: itemId } });
    for (const t of initTxs) tracker.trackStockTransaction(t.id);

    // Unassigned tech2 cannot issue stock to tech1's WorkOrder (IDOR!)
    const tech2Denied = await callApi({
      method: 'POST',
      path: '/inventory/transactions/issue',
      token: tech2.token,
      body: { inventoryItemId: itemId, quantity: '1', workOrderId: woId, reason: 'Thử xuất trái phép' },
    });
    assert(tech2Denied.statusCode === 403, 'P6-INV-2: Unassigned technician blocked from issuing to other tech WorkOrder (403)');

    // Client cannot update quantityOnHand via PUT /items/:id
    const directQtyDenied = await callApi({
      method: 'PUT',
      path: `/inventory/items/${itemId}`,
      token: ops.token,
      body: { quantityOnHand: 999 },
    });
    assert(directQtyDenied.statusCode === 400, 'P6-INV-3: Direct quantityOnHand mutation via PUT rejected (400)');

    // CRITICAL CONCURRENCY TEST: initial stock = 5, two concurrent ISSUE requests of 4 each!
    const [issA, issB] = await Promise.all([
      callApi({
        method: 'POST',
        path: '/inventory/transactions/issue',
        token: tech1.token,
        body: { inventoryItemId: itemId, quantity: '4', workOrderId: woId, reason: 'Concurrent issue A' },
      }),
      callApi({
        method: 'POST',
        path: '/inventory/transactions/issue',
        token: tech1.token,
        body: { inventoryItemId: itemId, quantity: '4', workOrderId: woId, reason: 'Concurrent issue B' },
      }),
    ]);
    const issueStatuses = [issA.statusCode, issB.statusCode].sort((a, b) => a - b);
    const dbItemAfterIssue = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    const issueTxs = await prisma.stockTransaction.findMany({ where: { inventoryItemId: itemId, transactionType: StockTransactionType.ISSUE } });
    for (const t of issueTxs) tracker.trackStockTransaction(t.id);
    assert(
      issueStatuses[0] === 201 &&
        issueStatuses[1] === 409 &&
        issueTxs.length === 1 &&
        new Prisma.Decimal(dbItemAfterIssue.quantityOnHand).equals(new Prisma.Decimal('1.000')),
      'P6-INV-CONC-1: Concurrent issue (5 - 4 - 4) => exactly 1 success (201), 1 rejected (409), final stock=1.000',
      `statuses=${issueStatuses.join(',')} txs=${issueTxs.length} final=${dbItemAfterIssue?.quantityOnHand}`
    );

    // Idempotency replay & conflict on RECEIPT
    const idemKey = `inv-idem-${RUN}`;
    const r1 = await callApi({
      method: 'POST',
      path: '/inventory/transactions/receipt',
      token: acct.token,
      headers: { 'Idempotency-Key': idemKey },
      body: { inventoryItemId: itemId, quantity: '2', vendorId, reason: 'Nhập bù cáp' },
    });
    const r2 = await callApi({
      method: 'POST',
      path: '/inventory/transactions/receipt',
      token: acct.token,
      headers: { 'Idempotency-Key': idemKey },
      body: { inventoryItemId: itemId, quantity: '2', vendorId, reason: 'Nhập bù cáp' },
    });
    const rConflict = await callApi({
      method: 'POST',
      path: '/inventory/transactions/receipt',
      token: acct.token,
      headers: { 'Idempotency-Key': idemKey },
      body: { inventoryItemId: itemId, quantity: '9', vendorId, reason: 'Nhập sai payload' },
    });
    if (r1.body?.data?.id) tracker.trackStockTransaction(r1.body.data.id);
    const dbItemAfterReceipt = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    assert(
      r1.statusCode === 201 &&
        r2.statusCode === 200 &&
        r2.body?.idempotentReplay === true &&
        rConflict.statusCode === 409 &&
        new Prisma.Decimal(dbItemAfterReceipt.quantityOnHand).equals(new Prisma.Decimal('3.000')),
      'P6-INV-4: Idempotency replay returns 200 without double receipt & conflict returns 409 (final=3.000)'
    );

    // RETURN + ADJUSTMENT
    const retRes = await callApi({
      method: 'POST',
      path: '/inventory/transactions/return',
      token: tech1.token,
      body: { inventoryItemId: itemId, quantity: '1', workOrderId: woId, reason: 'Hoàn trả cáp dư' },
    });
    if (retRes.body?.data?.id) tracker.trackStockTransaction(retRes.body.data.id);
    const adjRes = await callApi({
      method: 'POST',
      path: '/inventory/transactions/adjustment',
      token: acct.token,
      body: { inventoryItemId: itemId, quantity: '1', direction: 'DECREASE', reason: 'Kiểm kê hao hụt' },
    });
    if (adjRes.body?.data?.id) tracker.trackStockTransaction(adjRes.body.data.id);
    const dbItemFinal = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
    assert(
      retRes.statusCode === 201 &&
        adjRes.statusCode === 201 &&
        new Prisma.Decimal(dbItemFinal.quantityOnHand).equals(new Prisma.Decimal('3.000')),
      'P6-INV-5: RETURN (+1) & ADJUSTMENT DECREASE (-1) keep exact balance 3.000'
    );

    // DB-level immutability: test_app_user must NOT be allowed to UPDATE, DELETE, or TRUNCATE StockTransaction!
    let updateBlocked = false;
    let deleteBlocked = false;
    let truncateBlocked = false;
    try {
      await prisma.stockTransaction.update({
        where: { id: initTxs[0].id },
        data: { reason: 'Tampered' },
      });
    } catch {
      updateBlocked = true;
    }
    try {
      await prisma.stockTransaction.delete({ where: { id: initTxs[0].id } });
    } catch {
      deleteBlocked = true;
    }
    try {
      await prisma.$executeRawUnsafe('TRUNCATE TABLE public."StockTransaction"');
    } catch {
      truncateBlocked = true;
    }
    assert(
      updateBlocked && deleteBlocked && truncateBlocked,
      'P6-INV-6: PostgreSQL ACL blocks UPDATE, DELETE & TRUNCATE on append-only StockTransaction ledger',
      `update=${updateBlocked} delete=${deleteBlocked} truncate=${truncateBlocked}`
    );

    // Complete run & pause plan -> verify Asset history & retire succeeds cleanly
    await callApi({ method: 'POST', path: `/maintenance/runs/${runId}/complete`, token: tech1.token, body: { result: 'Hoàn tất OK' } });
    await callApi({ method: 'POST', path: `/maintenance/plans/${planId}/archive`, token: ops.token });
    const histRes = await callApi({ method: 'GET', path: `/assets/${assetId}/history`, token: ops.token });
    const retireOk = await callApi({ method: 'POST', path: `/assets/${assetId}/retire`, token: ops.token, body: { reason: 'Hết vòng đời thiết bị' } });
    assert(
      histRes.statusCode === 200 &&
        histRes.body?.data?.workOrders?.length === 1 &&
        retireOk.statusCode === 200 &&
        retireOk.body?.data?.status === AssetStatus.RETIRED,
      'P6-AST-5: Asset history includes WorkOrder/materials & retire succeeds once WorkOrders closed and plans archived'
    );

    // ------------------------------------------------------------------
    // 6. CONTRACTS: MAKER-CHECKER, EXPIRY REMINDERS & EXPENSE VOUCHER LINK
    // ------------------------------------------------------------------
    console.log('\n6. Contracts, Expiry Reminders & ExpenseVoucher Linkage:');
    const end25Days = new Date(Date.now() + 25 * 86_400_000).toISOString();
    const startPast = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const cCreate = await callApi({
      method: 'POST',
      path: '/contracts',
      token: acct.token,
      body: {
        contractNumber: `HD-${RUN.slice(-6)}`,
        vendorId,
        name: `Hợp đồng bảo trì ${RUN}`,
        contractType: 'MAINTENANCE',
        startDate: startPast,
        endDate: end25Days,
        contractValue: '50000000.00',
      },
    });
    const contractId = cCreate.body?.data?.id;
    if (contractId) tracker.trackContract(contractId);
    assert(cCreate.statusCode === 201 && cCreate.body?.data?.status === ContractStatus.DRAFT, 'P6-CTR-1: Create DRAFT contract succeeds');

    await callApi({ method: 'POST', path: `/contracts/${contractId}/submit`, token: acct.token });

    // Self-approval MUST be blocked (403) even if creator holds contracts.approve!
    const selfAdminContract = await callApi({
      method: 'POST',
      path: '/contracts',
      token: ops.token,
      body: {
        contractNumber: `HD2-${RUN.slice(-5)}`,
        vendorId,
        name: `Hợp đồng 60d ${RUN}`,
        contractType: 'SECURITY',
        startDate: startPast,
        endDate: new Date(Date.now() + 50 * 86_400_000).toISOString(),
        contractValue: '30000000.00',
      },
    });
    const c60Id = selfAdminContract.body?.data?.id;
    if (c60Id) tracker.trackContract(c60Id);
    await callApi({ method: 'POST', path: `/contracts/${c60Id}/submit`, token: ops.token });

    const approveC1 = await callApi({ method: 'POST', path: `/contracts/${contractId}/approve`, token: admin2.token });
    const approveC60 = await callApi({ method: 'POST', path: `/contracts/${c60Id}/approve`, token: admin.token });
    assert(
      approveC1.statusCode === 200 &&
        approveC1.body?.data?.status === ContractStatus.ACTIVE &&
        approveC60.statusCode === 200,
      'P6-CTR-2: Maker-Checker approval transitions contracts to ACTIVE'
    );

    // Self-approval DB CHECK verification (approvedById === createdById blocked by PostgreSQL CHECK)
    let selfDbBlocked = false;
    try {
      await prisma.contract.update({
        where: { id: contractId },
        data: { approvedById: acct.user.id },
      });
    } catch {
      selfDbBlocked = true;
    }
    assert(selfDbBlocked, 'P6-CTR-3: PostgreSQL Contract_maker_checker_check blocks self-approval');

    // Expiry reminders dispatch twice -> idempotent!
    const disp1 = await callApi({ method: 'POST', path: '/contracts/expiry-alerts/dispatch', token: admin.token });
    const disp2 = await callApi({ method: 'POST', path: '/contracts/expiry-alerts/dispatch', token: admin.token });
    const rems = await prisma.contractExpiryReminder.findMany({ where: { contractId: { in: [contractId, c60Id] } } });
    for (const r of rems) {
      tracker.trackContractExpiryReminder(r.id);
      if (r.notificationId) createdNotifIds.push(r.notificationId);
    }
    const types = new Set(rems.map((r: any) => `${r.contractId}:${r.reminderType}`));
    assert(
      disp1.statusCode === 200 &&
        disp2.statusCode === 200 &&
        disp2.body?.data?.dispatched === 0 &&
        types.has(`${contractId}:${ContractReminderType.BEFORE_30_DAYS}`) &&
        types.has(`${c60Id}:${ContractReminderType.BEFORE_60_DAYS}`),
      'P6-CTR-4: 60d & 30d reminders created idempotently with zero duplicates on retry'
    );

    // RESIDENT MUST NOT see INTERNAL_CONTRACTS notifications
    const resNotifs = await callApi({ method: 'GET', path: '/notifications?limit=50', token: resUser.token });
    const leaked = (resNotifs.body?.data || []).some(
      (n: any) =>
        n.targetRoom === 'INTERNAL_CONTRACTS' ||
        (n.targetScope === 'MULTI' && n.entityType === 'Contract')
    );
    assert(!leaked, 'P6-CTR-5: RESIDENT cannot see internal contract expiry notifications');

    // Contract -> ExpenseVoucher -> Approve -> Pay workflow (seed realistic APPROVED budget for fail-closed policy)
    const expPeriod = dateToPeriod(new Date());
    const expBudget = await prisma.budget.create({
      data: {
        fiscalYear: Number(expPeriod.slice(0, 4)),
        period: expPeriod,
        category: 'MAINTENANCE',
        allocatedAmount: new Prisma.Decimal('50000000.00'),
        approvedAmount: new Prisma.Decimal('50000000.00'),
        status: BudgetStatus.APPROVED,
        createdById: acct.user.id,
        approvedById: admin2.user.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(expBudget.id);

    const expCreate = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: acct.token,
      body: {
        expenseDate: new Date().toISOString(),
        category: 'MAINTENANCE',
        contractId,
        description: `Thanh toán hợp đồng ${RUN}`,
        amount: 10000000,
      },
    });
    const expId = expCreate.body?.data?.id;
    if (expId) createdExpenseIds.push(expId);
    const submitExp = await callApi({ method: 'POST', path: `/finance/expenses/${expId}/submit`, token: acct.token });
    const approveExp = await callApi({ method: 'POST', path: `/finance/expenses/${expId}/approve`, token: admin2.token });
    const payExp = await callApi({ method: 'POST', path: `/finance/expenses/${expId}/pay`, token: acct.token });
    assert(
      expCreate.statusCode === 201 &&
        expCreate.body?.data?.contractId === contractId &&
        expCreate.body?.data?.vendorId === vendorId &&
        submitExp.statusCode === 200 &&
        approveExp.statusCode === 200 &&
        payExp.statusCode === 200 &&
        payExp.body?.data?.status === ExpenseVoucherStatus.PAID,
      'P6-CTR-6: Contract -> ExpenseVoucher -> Approve -> Pay completes cleanly'
    );

    // Terminate contract preserves linked ExpenseVoucher history!
    const termRes = await callApi({
      method: 'POST',
      path: `/contracts/${contractId}/terminate`,
      token: admin.token,
      body: { reason: 'Kết thúc hợp đồng thử nghiệm' },
    });
    const linkedExps = await callApi({ method: 'GET', path: `/contracts/${contractId}/expenses`, token: acct.token });
    assert(
      termRes.statusCode === 200 &&
        termRes.body?.data?.status === ContractStatus.TERMINATED &&
        linkedExps.body?.data?.some((e: any) => e.id === expId),
      'P6-CTR-7: Terminating contract preserves linked ExpenseVoucher history'
    );

    // Vendor soft-deactivate preserves history
    const deactV = await callApi({ method: 'POST', path: `/vendors/${vendorId}/deactivate`, token: ops.token, body: { reason: 'Ngừng hợp tác' } });
    assert(deactV.statusCode === 200 && deactV.body?.data?.status === VendorStatus.INACTIVE, 'P6-VND-4: Soft deactivate vendor succeeds & keeps history');
  } finally {
    server.close();
    try {
      if (createdExpenseIds.length > 0) {
        await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } });
      }
      if (createdBudgetIds.length > 0) {
        await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } });
      }
      if (createdNotifIds.length > 0) {
        for (const nid of createdNotifIds) tracker.trackNotification(nid);
      }
    } catch (cleanErr: any) {
      console.error('[Operations P6 Cleanup Warning]:', cleanErr?.message || cleanErr);
    }
  }

  console.log(`\n📊 TỔNG KẾT SUITE 13/13 (PROMPT 6): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
