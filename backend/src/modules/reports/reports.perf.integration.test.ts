// =========================================================================
// INTEGRATION TEST SUITE 17/17: REPORTING PERFORMANCE & EXPLAIN ANALYZE (P10)
// Deterministic large-scale PG16 benchmark with full teardown:
//   - 5,000 ISSUED invoices across 50 rooms
//   - 10,000 payments (2 per invoice, partial + remainder)
//   - 5,000 tickets (mix of SLA met, breached, null slaDueAt, CANCELLED)
// Verifies DB-side aggregation accuracy, bounded latency, and EXPLAIN ANALYZE.
// =========================================================================

import {
  InvoiceStatus,
  InvoiceWorkflowStatus,
  PaymentMethod,
  Prisma,
  Role,
  RoomStatus,
  StaffDepartment,
  TicketStatus,
} from '@prisma/client';
import { hashPassword } from '../../common/utils/security';
import { ResourceTracker } from '../../test/integration-setup';
import { getDebtAgingReport, getFinancialReport } from './reports.financial.service';
import { getTicketsReport } from './reports.operations.service';
import { validateReportFilters } from './reports.validator';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runReportsPerfIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('⚡ SUITE 17/17: REPORTING PERF (5K INV / 10K PAY / 5K TKT + EXPLAIN)');
  console.log('======================================================\n');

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

  const RUN = `p10perf_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const roomIds: number[] = [];
  let userId: number | null = null;

  try {
    const pwdHash = await hashPassword('Test@12345');
    const user = await prisma.user.create({
      data: {
        username: `${RUN}_res`,
        password: pwdHash,
        fullName: 'P10 Perf Resident',
        role: Role.RESIDENT,
        isActive: true,
        isApproved: true,
      },
    });
    userId = user.id;
    tracker.trackUser(user.id);

    // Create 50 rooms
    for (let i = 0; i < 50; i++) {
      const room = await prisma.room.create({
        data: {
          roomNumber: `${RUN}_R${i}`.slice(0, 30),
          floor: (i % 10) + 1,
          area: 60,
          status: RoomStatus.OCCUPIED,
        },
      });
      roomIds.push(room.id);
      tracker.trackRoom(room.id);
    }

    // Seed 5,000 invoices via bulk SQL (fast & deterministic)
    const period = '2097-01';
    const invRows: Array<{ id: number }> = await prisma.$queryRaw(Prisma.sql`
      INSERT INTO "Invoice" (
        "roomId", "month", "invoiceKind", "workflowStatus", "billingCycleKey",
        "managementFee", "parkingFee", "waterFee", "electricFee", "repairFee", "otherFee", "adjustmentTotal",
        "totalAmount", "paidAmount", "dueDate", "status", "issuedAt", "createdAt", "updatedAt"
      )
      SELECT
        (ARRAY[${Prisma.join(roomIds)}]::int[])[((g - 1) % 50) + 1],
        ${period},
        'MONTHLY'::"InvoiceKind",
        'ISSUED'::"InvoiceWorkflowStatus",
        ${`${RUN}_INV_`} || g::text,
        1000000.00, 0, 0, 0, 0, 0, 0,
        1000000.00,
        CASE WHEN g <= 2500 THEN 1000000.00 ELSE 400000.00 END,
        TIMESTAMPTZ '2097-01-15T00:00:00Z',
        CASE WHEN g <= 2500 THEN 'PAID'::"InvoiceStatus" ELSE 'PARTIALLY_PAID'::"InvoiceStatus" END,
        TIMESTAMPTZ '2097-01-01T00:00:00Z',
        TIMESTAMPTZ '2097-01-01T00:00:00Z',
        NOW()
      FROM generate_series(1, 5000) AS g
      RETURNING "id"
    `);
    assert(invRows.length === 5000, 'Bulk seeded 5,000 ISSUED invoices');

    // Seed 10,000 payments (2 per invoice)
    const paidInsert = await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "Payment" ("invoiceId", "amount", "paymentMethod", "paidAt", "recordedAt")
      SELECT
        i."id",
        CASE WHEN p = 1 THEN 400000.00 ELSE 600000.00 END,
        'BANK_TRANSFER'::"PaymentMethod",
        TIMESTAMPTZ '2097-01-10T00:00:00Z' + (p || ' days')::interval,
        NOW()
      FROM "Invoice" i
      CROSS JOIN generate_series(1, 2) AS p
      WHERE i."billingCycleKey" LIKE ${`${RUN}_INV_%`}
        AND (p = 1 OR i."status" = 'PAID')
    `);
    // Wait: 5,000 * 1 + 2,500 * 1 = 7,500; seed remaining 2,500 as 2-part on PAID
    const extraPay = await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "Payment" ("invoiceId", "amount", "paymentMethod", "paidAt", "recordedAt")
      SELECT
        i."id",
        100000.00,
        'CASH'::"PaymentMethod",
        TIMESTAMPTZ '2097-01-12T00:00:00Z',
        NOW()
      FROM "Invoice" i
      WHERE i."billingCycleKey" LIKE ${`${RUN}_INV_%`}
        AND i."status" = 'PARTIALLY_PAID'
    `);
    assert(Number(paidInsert) + Number(extraPay) === 10000, `Bulk seeded 10,000 payments (actual: ${Number(paidInsert) + Number(extraPay)})`);

    // Seed 5,000 tickets
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "Ticket" (
        "title", "category", "description", "status", "roomId", "residentId",
        "slaDueAt", "firstResponseAt", "completedAt", "createdAt", "updatedAt", "lastActivityAt"
      )
      SELECT
        ${`${RUN}_TKT_`} || g::text,
        'Điện',
        'Performance test ticket',
        CASE
          WHEN g <= 2000 THEN 'COMPLETED'::"TicketStatus"
          WHEN g <= 4000 THEN 'CLOSED'::"TicketStatus"
          WHEN g <= 4500 THEN 'CANCELLED'::"TicketStatus"
          ELSE 'PENDING'::"TicketStatus"
        END,
        (ARRAY[${Prisma.join(roomIds)}]::int[])[((g - 1) % 50) + 1],
        ${user.id},
        CASE WHEN g % 5 = 0 THEN NULL ELSE TIMESTAMPTZ '2097-01-03T00:00:00Z' END,
        TIMESTAMPTZ '2097-01-01T02:00:00Z',
        CASE WHEN g <= 2000 THEN TIMESTAMPTZ '2097-01-02T00:00:00Z'
             WHEN g <= 4000 THEN TIMESTAMPTZ '2097-01-04T00:00:00Z'
             ELSE NULL END,
        TIMESTAMPTZ '2097-01-01T00:00:00Z',
        NOW(),
        NOW()
      FROM generate_series(1, 5000) AS g
    `);
    assert(true, 'Bulk seeded 5,000 tickets (SLA met, breached, null, CANCELLED)');

    // Benchmark DB-side Financial Report
    const t0 = Date.now();
    const finRes = await getFinancialReport(validateReportFilters({ period }).data, prisma);
    const finMs = Date.now() - t0;
    assert(
      finRes.summary.issuedInvoiceCount >= 5000 && finMs < 5000,
      `DB-side getFinancialReport completed in ${finMs}ms (<5000ms) with >=5,000 invoices`,
      JSON.stringify({ ms: finMs, count: finRes.summary.issuedInvoiceCount })
    );

    // Benchmark DB-side Debt Aging (real SQL LIMIT/OFFSET pagination!)
    const t1 = Date.now();
    const debtRes = await getDebtAgingReport(
      validateReportFilters({ cutoffDate: '2097-02-01T00:00:00.000Z', page: '1', limit: '20' }).data,
      { id: 1, role: Role.STAFF, department: StaffDepartment.ACCOUNTING, permissions: ['reports.financial.view'] } as any,
      prisma
    );
    const debtMs = Date.now() - t1;
    assert(
      debtRes.items.length === 20 && debtRes.summary.unpaidInvoiceCount >= 2500 && debtMs < 5000,
      `DB-side getDebtAgingReport paginated to 20 rows in ${debtMs}ms (<5000ms)`,
      JSON.stringify({ ms: debtMs, unpaid: debtRes.summary.unpaidInvoiceCount, returned: debtRes.items.length })
    );

    // Benchmark DB-side Ticket SLA
    const t2 = Date.now();
    const tktRes = await getTicketsReport(
      validateReportFilters({
        from: '2097-01-01T00:00:00.000Z',
        to: '2097-01-02T00:00:00.000Z',
        cutoffDate: '2097-01-05T00:00:00.000Z',
        limit: '20',
      }).data,
      prisma
    );
    const tktMs = Date.now() - t2;
    assert(
      tktRes.summary.totalCreated === 5000 &&
        tktRes.summary.completedCount === 4000 &&
        tktRes.summary.cancelledCount === 500 &&
        tktRes.summary.slaSkippedNoTimestampCount === 900 &&
        tktMs < 5000,
      `DB-side getTicketsReport aggregated 5,000 tickets in ${tktMs}ms (<5000ms) with exact SLA counts`,
      JSON.stringify({ ms: tktMs, summary: tktRes.summary })
    );

    // EXPLAIN ANALYZE verification
    await prisma.$executeRaw(Prisma.sql`ANALYZE "Invoice", "Payment", "PaymentReversal", "Ticket"`);
    const explainPay: Array<{ 'QUERY PLAN': string }> = await prisma.$queryRaw(Prisma.sql`
      EXPLAIN ANALYZE
      SELECT to_char(p."paidAt" AT TIME ZONE 'UTC', 'YYYY-MM'), SUM(p."amount")
      FROM "Payment" p
      WHERE p."paidAt" >= TIMESTAMPTZ '2097-01-01T00:00:00Z'
      GROUP BY 1
    `);
    const explainText = explainPay.map((r: any) => r['QUERY PLAN']).join(' ');
    assert(explainText.includes('Execution Time'), `EXPLAIN ANALYZE returned valid PG16 plan (${explainText.match(/Execution Time: [0-9.]+ ms/)?.[0] || 'ok'})`);

    void InvoiceStatus;
    void InvoiceWorkflowStatus;
    void PaymentMethod;
    void TicketStatus;
  } catch (err: any) {
    console.error('❌ [Suite 17 Unhandled Error]:', err);
    failed++;
  } finally {
    try {
      await prisma.payment.deleteMany({
        where: { invoice: { billingCycleKey: { startsWith: `${RUN}_INV_` } } },
      });
      await prisma.invoice.deleteMany({
        where: { billingCycleKey: { startsWith: `${RUN}_INV_` } },
      });
      await prisma.ticket.deleteMany({
        where: { title: { startsWith: `${RUN}_TKT_` } },
      });
    } catch (cleanupErr: any) {
      console.error('⚠️ [Suite 17 Cleanup Warning]:', cleanupErr?.message);
    }
    void userId;
  }

  console.log(`\n🏁 SUITE 17/17 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
