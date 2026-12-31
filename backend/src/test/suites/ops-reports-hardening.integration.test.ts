// =========================================================================
// INTEGRATION TEST SUITE 21/21: MAINTENANCE BATCH 2
// DATA INTEGRITY, TIMEZONE, EXPORT WORKER & OPERATIONAL REPORT SNAPSHOTS
// Runs against REAL PostgreSQL 16 (least-privilege test_app_user role).
//   - P2-01: Report timezone consistency (Asia/Ho_Chi_Minh + America/New_York DST)
//   - P2-03: Persisted DB validation (SET TRANSACTION READ ONLY + SQL invariants)
//   - P2-04: ReportExportJob worker lease recovery (CAS, reaper, maxAttempts, expiry)
//   - P2-05: Operational GET reports REPEATABLE READ snapshot consistency
// =========================================================================

import path from 'path';
import {
  AssetLocationType,
  BudgetStatus,
  ExpenseVoucherStatus,
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  PaymentMethod,
  PaymentReversalStatus,
  Prisma,
  ReportExportJobStatus,
  Role,
  StaffDepartment,
  StockTransactionType,
  TicketPriority,
  TicketStatus,
  WorkOrderStatus,
} from '@prisma/client';
import { hashPassword } from '../../common/utils/security';
import { ResourceTracker } from '../integration-setup';
import { dateToPeriod } from '../../modules/finance/finance.policy';
import { getFinancialReport } from '../../modules/reports/reports.financial.service';
import {
  getInventoryReport,
  getOperationsReport,
  getTicketsReport,
} from '../../modules/reports/reports.operations.service';
import { validateReportFilters } from '../../modules/reports/reports.validator';
import {
  claimNextExportJob,
  processNextReportExportJob,
  reapStaleAndExpiredExportJobs,
} from '../../modules/reports/reports.export.worker';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (val: T | PromiseLike<T>) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (val: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

export async function runBatch2HardeningIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n================================================================');
  console.log('🛡️  SUITE 21/21: MAINTENANCE BATCH 2 — TZ, VALIDATION & WORKER');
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

  const RUN = `b2_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdJobIds: number[] = [];
  const createdBudgetIds: number[] = [];
  const createdReversalIds: number[] = [];
  const createdExpenseIds: number[] = [];
  const createdWorkOrderIds: number[] = [];
  const createdAssetIds: number[] = [];
  let origConfig: any = null;

  try {
    origConfig = await prisma.buildingConfig.findUnique({ where: { id: 1 } });
    const pwHash = await hashPassword('Batch2Test!123');
    const mkUser = async (suffix: string, role: Role, department: StaffDepartment | null = null) => {
      const u = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`,
          password: pwHash,
          fullName: `Batch2 ${suffix}`,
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

    const adminDb = await mkUser('admin', Role.ADMIN);
    const admin2Db = await mkUser('admin2', Role.ADMIN);
    const resDb = await mkUser('res', Role.RESIDENT);
    const room = await prisma.room.create({
      data: { roomNumber: `B2-${RUN.slice(-6)}`, floor: 8, area: 65.0 },
    });
    tracker.trackRoom(room.id);

    // =========================================================================
    // P2-01: REPORT TIMEZONE CONSISTENCY (ASIA/HO_CHI_MINH & AMERICA/NEW_YORK)
    // =========================================================================
    console.log('--- P2-01: Report Timezone Consistency ---');

    // Verify PostgreSQL column types explicitly
    const colRows: any[] = await prisma.$queryRaw`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND ((table_name = 'Payment' AND column_name = 'paidAt')
          OR (table_name = 'PaymentReversal' AND column_name = 'postedAt'))
      ORDER BY table_name
    `;
    assert(
      colRows.length === 2 && colRows.every((r) => r.data_type === 'timestamp without time zone'),
      'P2-01: Payment.paidAt & PaymentReversal.postedAt confirmed timestamp without time zone'
    );

    const inv26 = await prisma.invoice.create({
      data: {
        roomId: room.id,
        month: '2026-12',
        invoiceKind: InvoiceKind.MONTHLY,
        billingCycleKey: `${room.id}_2026-12`,
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        managementFee: new Prisma.Decimal('1000000.00'),
        parkingFee: new Prisma.Decimal('0.00'),
        waterFee: new Prisma.Decimal('0.00'),
        electricFee: new Prisma.Decimal('0.00'),
        repairFee: new Prisma.Decimal('0.00'),
        otherFee: new Prisma.Decimal('0.00'),
        adjustmentTotal: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('1000000.00'),
        paidAmount: new Prisma.Decimal('200000.00'),
        dueDate: new Date('2026-12-25T16:59:59.000Z'),
        issuedAt: new Date('2026-12-01T00:00:00.000Z'),
        status: InvoiceStatus.PARTIALLY_PAID,
        createdById: adminDb.id,
        approvedById: admin2Db.id,
        approvedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    });
    tracker.trackInvoice(inv26.id);

    const tsDecEnd = new Date('2026-12-31T16:59:59.999Z'); // 23:59:59.999 ICT 31/12/2026 -> 2026-12
    const tsJanStart = new Date('2026-12-31T17:00:00.000Z'); // 00:00:00.000 ICT 01/01/2027 -> 2027-01

    const payDec = await prisma.payment.create({
      data: {
        invoiceId: inv26.id,
        amount: new Prisma.Decimal('111000.00'),
        paymentMethod: PaymentMethod.VIETQR,
        transactionCode: `TX-${RUN}-DEC`,
        recordedById: adminDb.id,
        paidAt: tsDecEnd,
      },
    });
    tracker.trackPayment(payDec.id);

    const payJan = await prisma.payment.create({
      data: {
        invoiceId: inv26.id,
        amount: new Prisma.Decimal('222000.00'),
        paymentMethod: PaymentMethod.VIETQR,
        transactionCode: `TX-${RUN}-JAN`,
        recordedById: adminDb.id,
        paidAt: tsJanStart,
      },
    });
    tracker.trackPayment(payJan.id);

    const revDec = await prisma.paymentReversal.create({
      data: {
        paymentId: payDec.id,
        amount: new Prisma.Decimal('11000.00'),
        reason: 'Dec boundary reversal test',
        status: PaymentReversalStatus.POSTED,
        createdById: adminDb.id,
        approvedById: admin2Db.id,
        approvedAt: tsDecEnd,
        postedAt: tsDecEnd,
      },
    });
    createdReversalIds.push(revDec.id);

    const revJan = await prisma.paymentReversal.create({
      data: {
        paymentId: payJan.id,
        amount: new Prisma.Decimal('22000.00'),
        reason: 'Jan boundary reversal test',
        status: PaymentReversalStatus.POSTED,
        createdById: adminDb.id,
        approvedById: admin2Db.id,
        approvedAt: tsJanStart,
        postedAt: tsJanStart,
      },
    });
    createdReversalIds.push(revJan.id);

    // Asia/Ho_Chi_Minh check
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: { timezone: 'Asia/Ho_Chi_Minh' },
      create: { id: 1, buildingName: 'Batch2 Test Building', timezone: 'Asia/Ho_Chi_Minh' },
    });
    const repIctAll = await getFinancialReport(
      validateReportFilters({ roomId: String(room.id) }, undefined, { reportType: 'financial' }).data,
      prisma
    );
    const ictDec = repIctAll.monthlySeries.find((m: any) => m.month === '2026-12');
    const ictJan = repIctAll.monthlySeries.find((m: any) => m.month === '2027-01');
    assert(
      dateToPeriod(tsDecEnd, 'Asia/Ho_Chi_Minh') === '2026-12' &&
        dateToPeriod(tsJanStart, 'Asia/Ho_Chi_Minh') === '2027-01' &&
        ictDec?.grossCashCollected === '111000.00' &&
        ictDec?.postedReversals === '11000.00' &&
        ictJan?.grossCashCollected === '222000.00' &&
        ictJan?.postedReversals === '22000.00',
      'P2-01 (Asia/Ho_Chi_Minh): SQL grouping matches dateToPeriod for Payment & PaymentReversal at 16:59:59.999Z / 17:00:00.000Z',
      JSON.stringify({ ictDec, ictJan })
    );

    const repIctDecFilter = await getFinancialReport(
      validateReportFilters({ from: '2026-12-01', to: '2026-12-31', roomId: String(room.id) }, undefined, { reportType: 'financial' }).data,
      prisma
    );
    assert(
      repIctDecFilter.summary.grossCashCollected === '111000.00' &&
        repIctDecFilter.summary.postedReversalsTotal === '11000.00',
      'P2-01 (Asia/Ho_Chi_Minh): Date-only filter 2026-12-01..2026-12-31 includes 16:59:59.999Z and excludes 17:00:00.000Z'
    );

    // DST Timezone check: America/New_York (EDT UTC-4 in Aug -> Sep boundary is 04:00Z; EST UTC-5 in Dec -> Jan boundary is 05:00Z)
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: { timezone: 'America/New_York' },
      create: { id: 1, buildingName: 'Batch2 Test Building', timezone: 'America/New_York' },
    });
    const payNyAug = await prisma.payment.create({
      data: {
        invoiceId: inv26.id,
        amount: new Prisma.Decimal('50000.00'),
        paymentMethod: PaymentMethod.CASH,
        transactionCode: `TX-${RUN}-NYAUG`,
        recordedById: adminDb.id,
        paidAt: new Date('2026-09-01T03:59:59.000Z'), // 2026-08-31 23:59:59 EDT
      },
    });
    tracker.trackPayment(payNyAug.id);
    const payNySep = await prisma.payment.create({
      data: {
        invoiceId: inv26.id,
        amount: new Prisma.Decimal('60000.00'),
        paymentMethod: PaymentMethod.CASH,
        transactionCode: `TX-${RUN}-NYSEP`,
        recordedById: adminDb.id,
        paidAt: new Date('2026-09-01T04:00:00.000Z'), // 2026-09-01 00:00:00 EDT
      },
    });
    tracker.trackPayment(payNySep.id);

    const repNy = await getFinancialReport(
      validateReportFilters({ roomId: String(room.id) }, undefined, { reportType: 'financial' }).data,
      prisma
    );
    const nyAug = repNy.monthlySeries.find((m: any) => m.month === '2026-08');
    const nySep = repNy.monthlySeries.find((m: any) => m.month === '2026-09');
    const nyDec = repNy.monthlySeries.find((m: any) => m.month === '2026-12');
    assert(
      nyAug?.grossCashCollected === '50000.00' &&
        nySep?.grossCashCollected === '60000.00' &&
        nyDec?.grossCashCollected === '333000.00',
      'P2-01 (America/New_York DST): EDT Aug/Sep boundary (03:59:59Z / 04:00:00Z) and EST Dec rollover grouped accurately',
      JSON.stringify({ nyAug, nySep, nyDec })
    );

    // Restore Asia/Ho_Chi_Minh for remaining checks
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: { timezone: 'Asia/Ho_Chi_Minh' },
      create: { id: 1, buildingName: 'Batch2 Test Building', timezone: 'Asia/Ho_Chi_Minh' },
    });

    // =========================================================================
    // P2-03: PERSISTED DATABASE VALIDATION (READ ONLY + INVARIANT DETECTION)
    // =========================================================================
    console.log('\n--- P2-03: Persisted Database Validation ---');

    // 1. Verify PostgreSQL truly enforces SET TRANSACTION READ ONLY inside RepeatableRead tx
    let readOnlyBlockedWrite = false;
    try {
      await prisma.$transaction(
        async (tx: any) => {
          await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
          await tx.$executeRawUnsafe(`DELETE FROM "AccountingPeriod" WHERE "period" = '1999-01'`);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
      );
    } catch (err: any) {
      readOnlyBlockedWrite = String(err?.message || '').toLowerCase().includes('read-only');
    }
    assert(readOnlyBlockedWrite, 'P2-03: PostgreSQL enforces SET TRANSACTION READ ONLY (rejects write in read-only tx)');

    // 2. Inject isolated bad invariants (bad Invoice.paidAmount & over-reversed Payment & stale RUNNING export job)
    const badInv = await prisma.invoice.create({
      data: {
        roomId: room.id,
        month: '2094-01',
        invoiceKind: InvoiceKind.MONTHLY,
        billingCycleKey: `${room.id}_2094-01`,
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        managementFee: new Prisma.Decimal('100000.00'),
        parkingFee: new Prisma.Decimal('0.00'),
        waterFee: new Prisma.Decimal('0.00'),
        electricFee: new Prisma.Decimal('0.00'),
        repairFee: new Prisma.Decimal('0.00'),
        otherFee: new Prisma.Decimal('0.00'),
        adjustmentTotal: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('100000.00'),
        paidAmount: new Prisma.Decimal('50000.00'), // intentionally mismatched (0 payments)
        dueDate: new Date('2094-01-25T16:59:59.000Z'),
        issuedAt: new Date('2094-01-01T00:00:00.000Z'),
        status: InvoiceStatus.PARTIALLY_PAID,
        createdById: adminDb.id,
      },
    });
    tracker.trackInvoice(badInv.id);

    const dupB1 = await prisma.budget.create({
      data: {
        fiscalYear: 2094,
        period: 'ANNUAL',
        category: `B2_DUP_${RUN}`,
        allocatedAmount: new Prisma.Decimal('1000.00'),
        approvedAmount: new Prisma.Decimal('0.00'),
        status: BudgetStatus.DRAFT,
        createdById: adminDb.id,
      },
    });
    const dupB2 = await prisma.budget.create({
      data: {
        fiscalYear: 2094,
        period: 'ANNUAL',
        category: `  b2_dup_${RUN.toLowerCase()}  `,
        allocatedAmount: new Prisma.Decimal('2000.00'),
        approvedAmount: new Prisma.Decimal('0.00'),
        status: BudgetStatus.DRAFT,
        createdById: adminDb.id,
      },
    });
    createdBudgetIds.push(dupB1.id, dupB2.id);

    const persistedCheckPath = path.resolve(__dirname, '../../../dataset/operational/validation/checks/persisted-db.check');
    // Dynamic require avoids pulling backend/dataset/* into tsconfig rootDir=src during `npm run build`
    const { runPersistedDatabaseChecksTx } = require(persistedCheckPath);
    const persistedOut = await prisma.$transaction(
      async (tx: any) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        return runPersistedDatabaseChecksTx(tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
    const finCheck = persistedOut.results.find((r: any) => r.name === 'Persisted Finance Invariants Check');
    assert(
      persistedOut.results.length === 4 &&
        finCheck?.passed === false &&
        Number(finCheck?.details?.invoicePaidAmountMismatches ?? 0) >= 1 &&
        Number(finCheck?.details?.duplicateCanonicalBudgets ?? 0) >= 1 &&
        persistedOut.persistedModelCounts.budgets >= 2 &&
        !JSON.stringify(persistedOut.results).includes('@test.local'),
      'P2-03: Persisted checks detect mismatched paidAmount & duplicate canonical Budget with zero PII',
      JSON.stringify(finCheck)
    );

    // Cleanup broken validation fixtures right away
    await prisma.budget.deleteMany({ where: { id: { in: [dupB1.id, dupB2.id] } } });
    createdBudgetIds.length = 0;
    await prisma.invoice.update({ where: { id: badInv.id }, data: { paidAmount: new Prisma.Decimal('0.00'), status: InvoiceStatus.UNPAID } });

    // =========================================================================
    // P2-04: REPORT EXPORT WORKER LEASE RECOVERY (CAS & REAPER ON PG16)
    // =========================================================================
    console.log('\n--- P2-04: Report Export Worker Lease Recovery ---');

    const futureExp = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pastTime = new Date(Date.now() - 5 * 60 * 1000);
    const mkJob = async (suffix: string, data: Record<string, any>) => {
      const j = await prisma.reportExportJob.create({
        data: {
          jobCode: `B2EXP-${RUN}-${suffix}`,
          reportType: 'financial',
          format: 'csv',
          filters: { roomId: room.id },
          status: ReportExportJobStatus.PENDING,
          rowCount: 0,
          fileName: `b2-${suffix}.csv`,
          contentType: 'text/csv; charset=utf-8',
          attemptCount: 0,
          maxAttempts: 2,
          requestedById: admin2Db.id,
          createdAt: new Date(Date.now() - 60 * 60 * 1000),
          expiresAt: futureExp,
          ...data,
        },
      });
      createdJobIds.push(j.id);
      tracker.trackReportExportJob(j.id);
      return j;
    };

    // 1. Worker A loses lease to Worker B BEFORE failJob -> CAS count=0, ZERO bogus AuditLog from Worker A
    {
      const jobLease = await mkJob('LEASE1', {
        reportType: 'invalid_type_to_force_fail',
        maxAttempts: 3,
      });
      const resA = await processNextReportExportJob({
        prismaClient: prisma,
        workerId: `workerA-${RUN}`,
        onBeforeFailJob: async () => {
          // Simulate lease takeover by Worker B right before Worker A calls failJob CAS
          await prisma.reportExportJob.update({
            where: { id: jobLease.id },
            data: {
              leaseOwnerId: `workerB-${RUN}`,
              leaseExpiresAt: new Date(Date.now() + 60_000),
            },
          });
        },
      });
      const dbJob = await prisma.reportExportJob.findUnique({ where: { id: jobLease.id } });
      const bogusAudits = await prisma.auditLog.count({
        where: {
          entityType: 'ReportExportJob',
          entityId: String(jobLease.id),
          action: { in: ['REPORT_EXPORT_JOB_FAILED', 'REPORT_EXPORT_JOB_RETRY_SCHEDULED'] },
        },
      });
      assert(
        resA.leaseLost === true &&
          resA.error === 'LEASE_LOST' &&
          dbJob.leaseOwnerId === `workerB-${RUN}` &&
          dbJob.status === ReportExportJobStatus.RUNNING &&
          bogusAudits === 0,
        'P2-04.1: Lost lease in failJob returns LEASE_LOST without overwriting Worker B or writing bogus AuditLog'
      );
      // Clean up this job out of claim queue
      await prisma.reportExportJob.update({
        where: { id: jobLease.id },
        data: { status: ReportExportJobStatus.FAILED, leaseOwnerId: null, leaseExpiresAt: null },
      });
    }

    // 2. Stale RUNNING job at final attempt + two concurrent reapers -> exactly 1 FAILED AuditLog
    {
      const jobStale = await mkJob('STALE_FINAL', {
        status: ReportExportJobStatus.RUNNING,
        attemptCount: 2,
        maxAttempts: 2,
        leaseOwnerId: `dead-worker-${RUN}`,
        leaseExpiresAt: pastTime,
      });
      const [reap1, reap2] = await Promise.all([
        reapStaleAndExpiredExportJobs({ prismaClient: prisma }),
        reapStaleAndExpiredExportJobs({ prismaClient: prisma }),
      ]);
      const dbStale = await prisma.reportExportJob.findUnique({ where: { id: jobStale.id } });
      const failAudits = await prisma.auditLog.count({
        where: {
          entityType: 'ReportExportJob',
          entityId: String(jobStale.id),
          action: 'REPORT_EXPORT_JOB_FAILED',
        },
      });
      assert(
        reap1.failedStaleRunningCount + reap2.failedStaleRunningCount === 1 &&
          dbStale.status === ReportExportJobStatus.FAILED &&
          dbStale.leaseOwnerId === null &&
          failAudits === 1,
        'P2-04.2: Two concurrent reapers transition stale final-attempt RUNNING job to FAILED exactly once'
      );
    }

    // 3. Exhausted PENDING job (attemptCount >= maxAttempts) -> FAILED (no infinite retry)
    {
      const jobExhausted = await mkJob('EXHAUSTED_PEND', {
        status: ReportExportJobStatus.PENDING,
        attemptCount: 2,
        maxAttempts: 2,
      });
      await claimNextExportJob({ prismaClient: prisma, workerId: `reap-check-${RUN}` });
      const dbEx = await prisma.reportExportJob.findUnique({ where: { id: jobExhausted.id } });
      assert(
        dbEx.status === ReportExportJobStatus.FAILED &&
          String(dbEx.errorMessage || '').includes('MAX_ATTEMPTS_EXCEEDED'),
        'P2-04.3: Exhausted PENDING job reaped to FAILED cleanly'
      );
    }

    // 4. Expired job (expiresAt <= now) -> EXPIRED with payloadBytes cleared
    {
      const jobExp = await mkJob('EXPIRED', {
        status: ReportExportJobStatus.COMPLETED,
        completedAt: pastTime,
        expiresAt: pastTime,
        payloadBytes: Buffer.from('test-payload'),
      });
      await reapStaleAndExpiredExportJobs({ prismaClient: prisma });
      const dbExp = await prisma.reportExportJob.findUnique({ where: { id: jobExp.id } });
      assert(
        dbExp.status === ReportExportJobStatus.EXPIRED && dbExp.payloadBytes === null,
        'P2-04.4: Expired job transitioned to EXPIRED with payloadBytes cleared'
      );
    }

    // =========================================================================
    // P2-05: OPERATIONAL GET REPORTS SNAPSHOT CONSISTENCY
    // =========================================================================
    console.log('\n--- P2-05: Operational GET Reports Snapshot Consistency ---');

    const opsFilters = validateReportFilters({ roomId: String(room.id) }).data;
    const t0 = await prisma.ticket.create({
      data: {
        title: `B2 Snap Ticket 0 ${RUN}`,
        category: 'Điện',
        description: 'Initial ticket for snapshot test',
        status: TicketStatus.PENDING,
        priority: TicketPriority.MEDIUM,
        roomId: room.id,
        residentId: resDb.id,
      },
    });
    tracker.trackTicket(t0.id);

    const invItem = await prisma.inventoryItem.create({
      data: {
        sku: `B2-SKU-${RUN}`,
        name: `Batch2 Item ${RUN}`,
        category: 'ELECTRICAL',
        unit: 'pcs',
        quantityOnHand: new Prisma.Decimal('10.000'),
        minimumStock: new Prisma.Decimal('2.000'),
        createdById: adminDb.id,
      },
    });
    tracker.trackInventoryItem(invItem.id);

    // Pause getTicketsReport inside REPEATABLE READ tx, insert new ticket on separate connection, verify snapshot isolation
    {
      const snapReady = createDeferred<void>();
      const release = createDeferred<void>();

      const repPromise = getTicketsReport(opsFilters, prisma, {
        onSnapshotEstablished: async () => {
          snapReady.resolve();
          await release.promise;
        },
      });
      await snapReady.promise;

      const t1 = await prisma.ticket.create({
        data: {
          title: `B2 Snap Ticket 1 ${RUN}`,
          category: 'Nước',
          description: 'Concurrent ticket after snapshot frozen',
          status: TicketStatus.PENDING,
          priority: TicketPriority.HIGH,
          roomId: room.id,
          residentId: resDb.id,
        },
      });
      tracker.trackTicket(t1.id);

      release.resolve();
      const midReport = await repPromise;
      const postReport = await getTicketsReport(opsFilters, prisma);

      assert(
        midReport.summary.totalCreated === 1 &&
          midReport.items.length === 1 &&
          postReport.summary.totalCreated === 2 &&
          postReport.items.length === 2,
        'P2-05 (Tickets): REPEATABLE READ snapshot isolates mid-read concurrent Ticket insert'
      );
    }

    // Pause getOperationsReport inside REPEATABLE READ tx, insert concurrent WorkOrder, verify consistency
    {
      const snapReady = createDeferred<void>();
      const release = createDeferred<void>();
      const beforeOps = await getOperationsReport(opsFilters, prisma);

      const repPromise = getOperationsReport(opsFilters, prisma, {
        onSnapshotEstablished: async () => {
          snapReady.resolve();
          await release.promise;
        },
      });
      await snapReady.promise;

      const asset = await prisma.asset.create({
        data: {
          assetCode: `B2-AST-${RUN}`,
          name: `Batch2 Test Asset ${RUN}`,
          locationType: AssetLocationType.COMMON_AREA,
          locationDescription: 'Lobby B2 Test',
          createdById: adminDb.id,
        },
      });
      createdAssetIds.push(asset.id);
      tracker.trackAsset(asset.id);

      const wo = await prisma.workOrder.create({
        data: {
          workOrderNumber: `WO-${RUN}-1`,
          assetId: asset.id,
          title: `B2 Concurrent WO ${RUN}`,
          description: 'Concurrent WorkOrder after snapshot',
          assignedDepartment: StaffDepartment.TECHNICAL,
          status: WorkOrderStatus.OPEN,
          createdById: adminDb.id,
        },
      });
      createdWorkOrderIds.push(wo.id);
      tracker.trackWorkOrder(wo.id);

      release.resolve();
      const midOps = await repPromise;
      const postOps = await getOperationsReport(opsFilters, prisma);

      assert(
        midOps.workOrders.total === beforeOps.workOrders.total &&
          postOps.workOrders.total === beforeOps.workOrders.total + 1,
        'P2-05 (Operations): REPEATABLE READ snapshot keeps WorkOrder + Ticket aggregates consistent'
      );
    }

    // Pause getInventoryReport inside REPEATABLE READ tx, commit StockTransaction, verify consistency
    {
      const snapReady = createDeferred<void>();
      const release = createDeferred<void>();
      const invFilters = validateReportFilters({ category: 'ELECTRICAL' }).data;
      const beforeInv = await getInventoryReport(invFilters, prisma);

      const repPromise = getInventoryReport(invFilters, prisma, {
        onSnapshotEstablished: async () => {
          snapReady.resolve();
          await release.promise;
        },
      });
      await snapReady.promise;

      const st = await prisma.stockTransaction.create({
        data: {
          inventoryItemId: invItem.id,
          transactionType: StockTransactionType.RECEIPT,
          quantity: new Prisma.Decimal('5.000'),
          quantityBefore: new Prisma.Decimal('10.000'),
          quantityAfter: new Prisma.Decimal('15.000'),
          performedById: adminDb.id,
          reason: 'Concurrent stock receipt test',
        },
      });
      tracker.trackStockTransaction(st.id);
      await prisma.inventoryItem.update({
        where: { id: invItem.id },
        data: { quantityOnHand: new Prisma.Decimal('15.000') },
      });

      release.resolve();
      const midInv = await repPromise;
      const postInv = await getInventoryReport(invFilters, prisma);
      const midItem = midInv.items.find((i: any) => i.id === invItem.id);
      const postItem = postInv.items.find((i: any) => i.id === invItem.id);

      assert(
        midItem?.quantityOnHand === '10.000' &&
          postItem?.quantityOnHand === '15.000' &&
          midInv.summary.totalItems === beforeInv.summary.totalItems,
        'P2-05 (Inventory): REPEATABLE READ snapshot isolates concurrent StockTransaction & quantity update'
      );
    }
  } finally {
    // StockTransaction (append-only, DELETE revoked from test_app_user) and InventoryItem
    // are tracked on ResourceTracker and cleaned up via isolated test_cleanup_user role.
    if (createdWorkOrderIds.length > 0) {
      await prisma.workOrder.deleteMany({ where: { id: { in: createdWorkOrderIds } } }).catch(() => {});
    }
    if (createdAssetIds.length > 0) {
      await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } }).catch(() => {});
    }
    if (createdJobIds.length > 0) {
      await prisma.reportExportJob.deleteMany({ where: { id: { in: createdJobIds } } }).catch(() => {});
    }
    if (createdReversalIds.length > 0) {
      await prisma.paymentReversal.deleteMany({ where: { id: { in: createdReversalIds } } }).catch(() => {});
    }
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
          data: {
            timezone: origConfig.timezone,
            approvalThresholds: origConfig.approvalThresholds,
          },
        })
        .catch(() => {});
    }
  }

  console.log(`\n🏁 SUITE 21/21 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
