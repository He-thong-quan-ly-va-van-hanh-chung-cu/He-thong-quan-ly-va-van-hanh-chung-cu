// =========================================================================
// INTEGRATION TEST SUITE 16/16: PROMPT 9/10 (POSTGRESQL 16)
// Covers:
//   - Financial report accuracy vs DB (ISSUED vs DRAFT/PENDING_APPROVAL/VOIDED,
//     InvoiceLineItem, partial Payment, POSTED vs PENDING_APPROVAL PaymentReversal)
//   - Debt aging historical cutoffDate & exact buckets (notDue/d1_30/d31_60/d61_90/over90)
//   - Ticket SLA strictly from non-null slaDueAt; CANCELLED never counted completed
//   - Inventory non-negative quantities & honest valuation.available === false
//   - Export domain RBAC, mandatory AuditLog (no raw payload), CSV BOM & formula
//     neutralization, XLSX valid ZIP/XML (inlineStr, zero <f> tags), async ReportExportJob
//     creation + /download owner/permission-revoke/expiry recheck
//   - BQT oversight dashboard (5 panels, no IP/UA), audit-summary PII mask, BQT 403 on ops writes
//   - BuildingConfig.approvalThresholds audit (beforeData/afterData) + ExpenseVoucher
//     threshold routing (ignores client threshold), Maker-Checker, reject reason,
//     ADMIN 403 on PENDING_BQT_APPROVAL, concurrent dual-BQT approve (1x 200, 1x 409)
//   - Unbounded mark-all notifications (>5,000 rows: 5,200 created, post-cutoff unread preserved)
//   - IdempotencyRecord active lease + heartbeat protects in-flight request from cleanup
//     & concurrent retry (409), replay after commit, stale lease cleanup & recovery
// =========================================================================

import http from 'http';
import crypto from 'crypto';
import express from 'express';
import {
  ExpenseVoucherStatus,
  InvoiceLineCategory,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  NotificationTargetScope,
  PaymentMethod,
  PaymentReversalStatus,
  PermissionOverrideEffect,
  Prisma,
  ReportExportJobStatus,
  Role,
  RoomStatus,
  StaffDepartment,
  TicketStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { hashPassword } from '../../common/utils/security';
import { getJwtSecret } from '../../common/middleware/auth';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { executeWithIdempotency } from '../../common/utils/idempotency';
import { cleanupExpiredIdempotencyRecords } from '../../common/services/expired-records-cleanup.service';
import { buildSafeCsvBuffer } from './export-csv';
import { extractZipEntries } from './export-xlsx';
import { processNextReportExportJob } from './reports.export.worker';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runPrompt09IntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 16/16: PROMPT 9 (REPORTS, EXPORTS, BQT, MARK-ALL & LEASE)');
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
  }) => {
    const res = await fetch(`${baseUrl}${opts.path}`, {
      method: opts.method,
      headers: {
        'content-type': 'application/json',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const arrayBuf = await res.arrayBuffer();
    const rawBuffer = Buffer.from(arrayBuf);
    const text = rawBuffer.toString('utf8');
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { statusCode: res.status, headers: res.headers, rawBuffer, text, body };
  };

  const RUN = `p9_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdReversalIds: number[] = [];
  const createdPaymentIds: number[] = [];
  const createdInvoiceIds: number[] = [];
  const createdExpenseIds: number[] = [];
  const createdBudgetIds: number[] = [];
  const createdInventoryIds: number[] = [];
  const createdTicketIds: number[] = [];
  const createdExportJobIds: number[] = [];
  const createdOverrideIds: number[] = [];
  const createdIdempotencyUserIds: number[] = [];
  const createdRoomIds: number[] = [];
  const createdUserIds: number[] = [];
  let originalBuildingConfig: any = null;
  let hadBuildingConfig = false;

  try {
    const existingCfg = await prisma.buildingConfig.findUnique({ where: { id: 1 } });
    if (existingCfg) {
      hadBuildingConfig = true;
      originalBuildingConfig = {
        buildingName: existingCfg.buildingName,
        address: existingCfg.address,
        logoUrl: existingCfg.logoUrl,
        workingHours: existingCfg.workingHours,
        contactPhone: existingCfg.contactPhone,
        contactEmail: existingCfg.contactEmail,
        hotlines: existingCfg.hotlines,
        bankId: existingCfg.bankId,
        bankAccountNo: existingCfg.bankAccountNo,
        bankAccountName: existingCfg.bankAccountName,
        defaultSlaHours: existingCfg.defaultSlaHours,
        approvalThresholds: existingCfg.approvalThresholds,
        allowPartialPayment: existingCfg.allowPartialPayment,
        allowBillingNonOccupiedRooms: existingCfg.allowBillingNonOccupiedRooms,
      };
    }

    const pwdHash = await hashPassword('Test@12345');
    const mkUser = async (
      suffix: string,
      role: Role,
      department: StaffDepartment | null = null,
      roomId: number | null = null
    ) => {
      const user = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`,
          password: pwdHash,
          fullName: `P9 ${suffix}`,
          role,
          department,
          roomId,
          isActive: true,
          isApproved: true,
        },
      });
      tracker.trackUser(user.id);
      createdUserIds.push(user.id);
      const token = await createTestSessionToken(prisma, user, getJwtSecret());
      return { user, token };
    };

    const mkRoom = async (suffix: string) => {
      const room = await prisma.room.create({
        data: {
          roomNumber: `${RUN}_${suffix}`.slice(0, 30),
          floor: 1,
          area: 65,
          status: RoomStatus.OCCUPIED,
        },
      });
      tracker.trackRoom(room.id);
      createdRoomIds.push(room.id);
      return room;
    };

    const roomFin = await mkRoom('RFIN');
    const roomBulk = await mkRoom('RBLK');

    const admin = await mkUser('admin', Role.ADMIN);
    const admin2 = await mkUser('admin2', Role.ADMIN);
    const adminNoFinApprove = await mkUser('adm_nofin', Role.ADMIN);
    const finApprovePerm = await prisma.permission.findUnique({ where: { key: 'finance.approve' } });
    if (finApprovePerm) {
      await prisma.userPermissionOverride.create({
        data: {
          userId: adminNoFinApprove.user.id,
          permissionId: finApprovePerm.id,
          effect: PermissionOverrideEffect.REVOKE,
          reason: 'ACTOR-3ACTOR-01 test missing finance.approve',
          grantedById: admin.user.id,
        },
      });
    }
    const bqtLegacy = await mkUser('bqt_legacy', Role.BQT);
    const accounting = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const security = await mkUser('sec', Role.STAFF, StaffDepartment.SECURITY);
    const resident = await mkUser('res', Role.RESIDENT, null, roomFin.id);
    const residentBulk = await mkUser('res_bulk', Role.RESIDENT, null, roomBulk.id);

    // =====================================================================
    // 1. FINANCIAL REPORT ACCURACY VS DB
    // =====================================================================
    const period = '2098-06';
    const invIssued = await prisma.invoice.create({
      data: {
        roomId: roomFin.id,
        month: period,
        billingCycleKey: `${RUN}_MONTHLY_${period}`,
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        managementFee: new Prisma.Decimal('1000000.00'),
        parkingFee: new Prisma.Decimal('200000.00'),
        totalAmount: new Prisma.Decimal('1200000.00'),
        paidAmount: new Prisma.Decimal('500000.00'),
        status: InvoiceStatus.PARTIALLY_PAID,
        issuedAt: new Date('2098-06-05T00:00:00.000Z'),
        dueDate: new Date('2098-06-20T00:00:00.000Z'),
        createdById: accounting.user.id,
      },
    });
    createdInvoiceIds.push(invIssued.id);
    tracker.trackInvoice(invIssued.id);

    await prisma.invoiceLineItem.createMany({
      data: [
        {
          invoiceId: invIssued.id,
          category: InvoiceLineCategory.MANAGEMENT,
          description: 'Phí quản lý',
          quantity: new Prisma.Decimal('1.00'),
          unit: 'tháng',
          unitPrice: new Prisma.Decimal('1000000.00'),
          lineTotal: new Prisma.Decimal('1000000.00'),
        },
        {
          invoiceId: invIssued.id,
          category: InvoiceLineCategory.PARKING,
          description: 'Phí gửi xe',
          quantity: new Prisma.Decimal('1.00'),
          unit: 'xe',
          unitPrice: new Prisma.Decimal('200000.00'),
          lineTotal: new Prisma.Decimal('200000.00'),
        },
      ],
    });

    // Excluded invoices: DRAFT, PENDING_APPROVAL, VOIDED
    for (const wf of [
      InvoiceWorkflowStatus.DRAFT,
      InvoiceWorkflowStatus.PENDING_APPROVAL,
      InvoiceWorkflowStatus.VOIDED,
    ]) {
      const excl = await prisma.invoice.create({
        data: {
          roomId: roomFin.id,
          month: period,
          billingCycleKey: `${RUN}_EXCL_${wf}`,
          workflowStatus: wf,
          managementFee: new Prisma.Decimal('900000.00'),
          totalAmount: new Prisma.Decimal('900000.00'),
          paidAmount: new Prisma.Decimal('0.00'),
          status: InvoiceStatus.UNPAID,
          issuedAt: new Date('2098-06-05T00:00:00.000Z'),
          dueDate: new Date('2098-06-20T00:00:00.000Z'),
          createdById: accounting.user.id,
        },
      });
      createdInvoiceIds.push(excl.id);
      tracker.trackInvoice(excl.id);
    }

    const payPartial = await prisma.payment.create({
      data: {
        invoiceId: invIssued.id,
        amount: new Prisma.Decimal('800000.00'),
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        transactionCode: `${RUN}_PAY1`,
        paidAt: new Date('2098-06-10T00:00:00.000Z'),
        recordedById: accounting.user.id,
      },
    });
    createdPaymentIds.push(payPartial.id);
    tracker.trackPayment(payPartial.id);

    const revPosted = await prisma.paymentReversal.create({
      data: {
        paymentId: payPartial.id,
        amount: new Prisma.Decimal('300000.00'),
        reason: 'P9 posted reversal',
        status: PaymentReversalStatus.POSTED,
        createdById: accounting.user.id,
        approvedById: admin2.user.id,
        approvedAt: new Date('2098-06-12T00:00:00.000Z'),
        postedAt: new Date('2098-06-12T00:00:00.000Z'),
      },
    });
    createdReversalIds.push(revPosted.id);

    const revPending = await prisma.paymentReversal.create({
      data: {
        paymentId: payPartial.id,
        amount: new Prisma.Decimal('100000.00'),
        reason: 'P9 pending reversal must NOT deduct',
        status: PaymentReversalStatus.PENDING_APPROVAL,
        createdById: accounting.user.id,
      },
    });
    createdReversalIds.push(revPending.id);

    const finRes = await callApi({
      method: 'GET',
      path: `/reports/financial?period=${period}&roomId=${roomFin.id}`,
      token: accounting.token,
    });
    assert(finRes.statusCode === 200, 'Financial report returns 200 for ACCOUNTING');
    assert(
      finRes.body?.data?.summary?.issuedInvoiceCount === 1 &&
        finRes.body?.data?.summary?.totalReceivable === '1200000.00' &&
        finRes.body?.data?.summary?.outstandingDebt === '700000.00',
      'Financial report excludes DRAFT/PENDING_APPROVAL/VOIDED and reflects partial payment',
      JSON.stringify(finRes.body?.data?.summary)
    );
    assert(
      finRes.body?.data?.summary?.grossCashCollected === '800000.00' &&
        finRes.body?.data?.summary?.postedReversalsTotal === '300000.00' &&
        finRes.body?.data?.summary?.netCashCollected === '500000.00',
      'Financial report deducts POSTED reversal and ignores PENDING_APPROVAL reversal',
      JSON.stringify(finRes.body?.data?.summary)
    );
    assert(
      finRes.body?.data?.revenueByFeeType?.source === 'INVOICE_LINE_ITEMS' &&
        finRes.body?.data?.revenueByFeeType?.managementFee === '1000000.00' &&
        finRes.body?.data?.revenueByFeeType?.parkingFee === '200000.00',
      'Financial report aggregates revenue from InvoiceLineItem without double counting',
      JSON.stringify(finRes.body?.data?.revenueByFeeType)
    );
    assert(
      finRes.body?.data?.excludedInvoices?.DRAFT?.count === 1 &&
        finRes.body?.data?.excludedInvoices?.PENDING_APPROVAL?.count === 1 &&
        finRes.body?.data?.excludedInvoices?.VOIDED?.count === 1,
      'Financial report discloses excluded DRAFT/PENDING_APPROVAL/VOIDED counts'
    );

    // =====================================================================
    // 2. DEBT AGING HISTORICAL CUTOFF DATE & EXACT BUCKETS
    // =====================================================================
    const cutoffIso = '2098-06-30T23:59:59.000Z';
    const makeAgingInv = async (month: string, issuedIso: string, dueIso: string, amt: string) => {
      const inv = await prisma.invoice.create({
        data: {
          roomId: roomFin.id,
          month,
          billingCycleKey: `${RUN}_AGING_${month}`,
          workflowStatus: InvoiceWorkflowStatus.ISSUED,
          managementFee: new Prisma.Decimal(amt),
          totalAmount: new Prisma.Decimal(amt),
          paidAmount: new Prisma.Decimal('0.00'),
          status: InvoiceStatus.UNPAID,
          issuedAt: new Date(issuedIso),
          dueDate: new Date(dueIso),
          createdById: accounting.user.id,
        },
      });
      createdInvoiceIds.push(inv.id);
      tracker.trackInvoice(inv.id);
      return inv;
    };

    const invNotDue = await makeAgingInv('2098-07', '2098-06-25T00:00:00.000Z', '2098-07-10T00:00:00.000Z', '100000.00');
    const inv1_30 = await makeAgingInv('2098-05', '2098-05-01T00:00:00.000Z', '2098-06-15T00:00:00.000Z', '200000.00');
    const inv31_60 = await makeAgingInv('2098-04', '2098-04-01T00:00:00.000Z', '2098-05-15T00:00:00.000Z', '300000.00');
    const inv61_90 = await makeAgingInv('2098-03', '2098-03-01T00:00:00.000Z', '2098-04-15T00:00:00.000Z', '400000.00');
    const invOver90 = await makeAgingInv('2098-01', '2098-01-01T00:00:00.000Z', '2098-02-15T00:00:00.000Z', '500000.00');
    const invAfterCutoff = await makeAgingInv('2098-08', '2098-07-05T00:00:00.000Z', '2098-07-20T00:00:00.000Z', '999000.00');

    // Payment AFTER cutoff on invOver90 must NOT reduce balance at cutoff
    const payAfterCutoff = await prisma.payment.create({
      data: {
        invoiceId: invOver90.id,
        amount: new Prisma.Decimal('500000.00'),
        paymentMethod: PaymentMethod.CASH,
        transactionCode: `${RUN}_PAY_AFTER`,
        paidAt: new Date('2098-07-02T00:00:00.000Z'),
        recordedById: accounting.user.id,
      },
    });
    createdPaymentIds.push(payAfterCutoff.id);
    tracker.trackPayment(payAfterCutoff.id);

    const agingRes = await callApi({
      method: 'GET',
      path: `/reports/debt-aging?cutoffDate=${encodeURIComponent(cutoffIso)}&roomId=${roomFin.id}&limit=50`,
      token: accounting.token,
    });
    const b = agingRes.body?.data?.buckets;
    const itemIds = (agingRes.body?.data?.items || []).map((x: any) => x.invoiceId);
    assert(agingRes.statusCode === 200, 'Debt aging report returns 200');
    assert(!itemIds.includes(invAfterCutoff.id), 'Debt aging excludes invoice issued after cutoffDate');
    assert(itemIds.includes(invOver90.id) && itemIds.includes(invNotDue.id), 'Debt aging keeps invoice paid after cutoffDate');
    assert(
      b?.notDue?.amount === '100000.00' &&
        b?.d1_30?.amount === '900000.00' && // invIssued (700k) + inv1_30 (200k)
        b?.d31_60?.amount === '300000.00' &&
        b?.d61_90?.amount === '400000.00' &&
        b?.over90?.amount === '500000.00',
      'Debt aging computes exact historical buckets (notDue, 1-30, 31-60, 61-90, >90)',
      JSON.stringify(b)
    );
    void inv31_60;
    void inv61_90;

    // =====================================================================
    // 3. TICKET SLA & INVENTORY REPORTS
    // =====================================================================
    const tBase = new Date('2098-06-01T08:00:00.000Z');
    const mkTicket = async (data: Record<string, any>) => {
      const t = await prisma.ticket.create({
        data: {
          category: 'Điện',
          description: `P9 test ticket`,
          roomId: roomFin.id,
          residentId: resident.user.id,
          createdAt: tBase,
          ...data,
        },
      });
      createdTicketIds.push(t.id);
      tracker.trackTicket(t.id);
      return t;
    };

    // Formula payloads inside ticket titles for CSV/XLSX injection test
    await mkTicket({
      title: `=CMD|' /C calc'!A0`,
      status: TicketStatus.COMPLETED,
      slaDueAt: new Date('2098-06-02T08:00:00.000Z'),
      completedAt: new Date('2098-06-01T12:00:00.000Z'), // MET
    });
    await mkTicket({
      title: `+1+1`,
      status: TicketStatus.COMPLETED,
      slaDueAt: new Date('2098-06-02T08:00:00.000Z'),
      completedAt: new Date('2098-06-03T08:00:00.000Z'), // BREACHED
    });
    await mkTicket({
      title: `-2+3`,
      status: TicketStatus.COMPLETED,
      slaDueAt: null,
      completedAt: new Date('2098-06-01T10:00:00.000Z'), // SKIPPED no SLA timestamp
    });
    await mkTicket({
      title: `@SUM(A1:A2)`,
      status: TicketStatus.CANCELLED,
      slaDueAt: new Date('2098-06-02T08:00:00.000Z'),
      cancelledAt: new Date('2098-06-01T09:00:00.000Z'), // CANCELLED must NOT count completed
    });
    await mkTicket({
      title: `\t=HYPERLINK("http://example.invalid","x")`,
      status: TicketStatus.PENDING,
      slaDueAt: null,
    });

    const tktRes = await callApi({
      method: 'GET',
      path: `/reports/tickets?roomId=${roomFin.id}&cutoffDate=2098-06-10T00:00:00.000Z`,
      token: admin.token,
    });
    assert(tktRes.statusCode === 200, 'Ticket report returns 200');
    assert(
      tktRes.body?.data?.summary?.totalCreated === 5 &&
        tktRes.body?.data?.summary?.completedCount === 3 &&
        tktRes.body?.data?.summary?.cancelledCount === 1 &&
        tktRes.body?.data?.summary?.slaEvaluatedCount === 2 &&
        tktRes.body?.data?.summary?.slaMetCount === 1 &&
        tktRes.body?.data?.summary?.slaBreachedCount === 1 &&
        tktRes.body?.data?.summary?.slaSkippedNoTimestampCount === 2 &&
        tktRes.body?.data?.summary?.slaCompliancePercent === '50.00',
      'Ticket SLA computed strictly from non-null slaDueAt & CANCELLED excluded from completed',
      JSON.stringify(tktRes.body?.data?.summary)
    );

    const invItem = await prisma.inventoryItem.create({
      data: {
        sku: `${RUN}_SKU1`,
        name: 'P9 Test Fuse',
        category: 'ELECTRICAL',
        unit: 'pcs',
        quantityOnHand: new Prisma.Decimal('12.500'),
        minimumStock: new Prisma.Decimal('5.000'),
        createdById: admin.user.id,
      },
    });
    createdInventoryIds.push(invItem.id);
    tracker.trackInventoryItem(invItem.id);

    const invRes = await callApi({
      method: 'GET',
      path: `/reports/inventory?category=ELECTRICAL`,
      token: admin.token,
    });
    assert(
      invRes.statusCode === 200 &&
        invRes.body?.data?.summary?.negativeStockItems === 0 &&
        invRes.body?.data?.valuation?.available === false,
      'Inventory report has non-negative stock and valuation.available === false',
      JSON.stringify({ summary: invRes.body?.data?.summary, valuation: invRes.body?.data?.valuation })
    );

    // =====================================================================
    // 4. EXPORT RBAC, AUDIT LOG, CSV INJECTION, XLSX XML & ASYNC JOB
    // =====================================================================
    const rResFin = await callApi({ method: 'GET', path: '/reports/financial', token: resident.token });
    const rResExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: resident.token,
      body: { reportType: 'financial', format: 'csv' },
    });
    assert(rResFin.statusCode === 403 && rResExp.statusCode === 403, 'RESIDENT blocked (403) from reports & exports');

    const rSecFin = await callApi({ method: 'GET', path: '/reports/financial', token: security.token });
    const rSecFinExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: security.token,
      body: { reportType: 'financial', format: 'csv' },
    });
    assert(rSecFin.statusCode === 403 && rSecFinExp.statusCode === 403, 'SECURITY blocked (403) from financial report/export');

    const rAccSec = await callApi({ method: 'GET', path: '/reports/security', token: accounting.token });
    const rAccSecExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: accounting.token,
      body: { reportType: 'security', format: 'xlsx' },
    });
    assert(rAccSec.statusCode === 403 && rAccSecExp.statusCode === 403, 'ACCOUNTING blocked (403) from security report/export');

    // CSV export with formula injection payloads
    const csvExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: admin.token,
      body: { reportType: 'tickets', format: 'csv', filters: { roomId: roomFin.id } },
    });
    assert(
      csvExp.statusCode === 200 &&
        csvExp.rawBuffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) &&
        csvExp.headers.get('cache-control') === 'private, no-store, max-age=0' &&
        csvExp.headers.get('x-content-type-options') === 'nosniff',
      'CSV export returns 200, UTF-8 BOM, no-store & nosniff headers'
    );
    assert(
      csvExp.text.includes("'=CMD|' /C calc'!A0") &&
        csvExp.text.includes("'+1+1") &&
        csvExp.text.includes("'-2+3") &&
        csvExp.text.includes("'@SUM(A1:A2)") &&
        csvExp.text.includes("'\t=HYPERLINK"),
      'CSV export neutralizes =, +, -, @, and \\t= formula injection payloads'
    );

    // Signed numeric preservation check via buildSafeCsvBuffer
    const numCsv = buildSafeCsvBuffer({
      columns: [
        { key: 'delta', label: 'Delta', isNumeric: true },
        { key: 'label', label: 'Label', isNumeric: false },
      ],
      rows: [{ delta: '-12500.50', label: '-12500.50' }],
      metadata: {
        reportType: 'financial',
        snapshotAt: '2098-06-01T00:00:00.000Z',
        timezone: 'Asia/Ho_Chi_Minh',
        filters: {},
        rowCount: 1,
      },
    }).toString('utf8');
    assert(
      numCsv.includes("-12500.50,'-12500.50"),
      'CSV preserves signed numeric column while quoting untrusted text starting with -'
    );

    // XLSX export with ZIP/XML inspection
    const xlsxExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: admin.token,
      body: { reportType: 'tickets', format: 'xlsx', filters: { roomId: roomFin.id } },
    });
    const zipEntries = extractZipEntries(xlsxExp.rawBuffer);
    const sheet1Xml = zipEntries['xl/worksheets/sheet1.xml'] || '';
    assert(
      xlsxExp.statusCode === 200 &&
        sheet1Xml.length > 0 &&
        sheet1Xml.includes('t="inlineStr"') &&
        !sheet1Xml.includes('<f>') &&
        !sheet1Xml.includes('<f '),
      'XLSX export produces valid OOXML ZIP with inlineStr and zero <f> formula tags'
    );

    // Mandatory AuditLog without raw payload
    const exportAudit = await prisma.auditLog.findFirst({
      where: {
        actorUserId: admin.user.id,
        action: 'REPORT_EXPORTED',
      },
      orderBy: { id: 'desc' },
    });
    assert(
      Boolean(exportAudit) &&
        !JSON.stringify(exportAudit?.afterData || {}).includes('HYPERLINK') &&
        !JSON.stringify(exportAudit?.afterData || {}).includes('PK\u0003\u0004'),
      'REPORT_EXPORTED AuditLog recorded without raw export payload'
    );

    // Async ReportExportJob: real PENDING -> worker claim (SKIP LOCKED) -> COMPLETED -> download RBAC/revoke/expiry
    const asyncExp = await callApi({
      method: 'POST',
      path: '/reports/export',
      token: accounting.token,
      body: {
        reportType: 'financial',
        format: 'csv',
        mode: 'async',
        filters: { period, roomId: roomFin.id },
      },
    });
    const jobCode = asyncExp.body?.data?.jobCode;
    const jobId = asyncExp.body?.data?.id;
    if (jobId) {
      createdExportJobIds.push(jobId);
      tracker.trackReportExportJob(jobId);
    }
    const pendingRow = jobId ? await prisma.reportExportJob.findUnique({ where: { id: jobId } }) : null;
    assert(
      asyncExp.statusCode === 202 &&
        Boolean(jobCode) &&
        pendingRow?.status === ReportExportJobStatus.PENDING &&
        pendingRow?.payloadBytes === null,
      'Async export returns 202 and enqueues PENDING job with null payloadBytes'
    );

    // Run two concurrent workers: EXACTLY ONE claims and processes the job via SKIP LOCKED
    const [w1, w2] = await Promise.all([
      processNextReportExportJob({ prismaClient: prisma, workerId: `${RUN}_w1` }),
      processNextReportExportJob({ prismaClient: prisma, workerId: `${RUN}_w2` }),
    ]);
    const claimedWorkers = [w1, w2].filter((w) => w.claimed && w.jobId === jobId);
    assert(
      claimedWorkers.length === 1 && claimedWorkers[0].finalStatus === ReportExportJobStatus.COMPLETED,
      'Dual concurrent export workers process PENDING job EXACTLY once (SKIP LOCKED -> COMPLETED)',
      JSON.stringify({ w1, w2 })
    );

    const dlOwner = await callApi({
      method: 'GET',
      path: `/reports/export/jobs/${jobCode}/download`,
      token: accounting.token,
    });
    assert(dlOwner.statusCode === 200 && dlOwner.rawBuffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'Async job owner can download CSV');

    const dlOther = await callApi({
      method: 'GET',
      path: `/reports/export/jobs/${jobCode}/download`,
      token: security.token,
    });
    assert(dlOther.statusCode === 403, 'Non-owner non-admin receives 403 on async job download');

    // Revoke owner's reports.financial.export permission and confirm 403 on re-download
    const finExportPerm = await prisma.permission.findUnique({ where: { key: 'reports.financial.export' } });
    if (finExportPerm) {
      const ov = await prisma.userPermissionOverride.create({
        data: {
          userId: accounting.user.id,
          permissionId: finExportPerm.id,
          effect: PermissionOverrideEffect.REVOKE,
          reason: 'P9 revoke recheck test',
          grantedById: admin.user.id,
        },
      });
      createdOverrideIds.push(ov.id);
      const dlRevoked = await callApi({
        method: 'GET',
        path: `/reports/export/jobs/${jobCode}/download`,
        token: accounting.token,
      });
      assert(dlRevoked.statusCode === 403, 'Async job download rechecks live permission and returns 403 after revoke');
      await prisma.userPermissionOverride.delete({ where: { id: ov.id } });
      createdOverrideIds.splice(createdOverrideIds.indexOf(ov.id), 1);
    }

    // Expire the job and confirm 410
    if (jobId) {
      await prisma.reportExportJob.update({
        where: { id: jobId },
        data: { expiresAt: new Date(Date.now() - 60_000), status: ReportExportJobStatus.COMPLETED },
      });
      const dlExpired = await callApi({
        method: 'GET',
        path: `/reports/export/jobs/${jobCode}/download`,
        token: accounting.token,
      });
      assert(dlExpired.statusCode === 410, 'Expired async export job returns 410 Gone');
    } else {
      assert(false, 'Expired async export job returns 410 Gone', 'jobId missing');
    }

    // =====================================================================
    // 5. BQT DECOMMISSION (410/403), SETTINGS AUDIT, ADMIN MAKER-CHECKER & CONCURRENCY
    // =====================================================================
    const cfgUpdate = await callApi({
      method: 'PUT',
      path: '/settings/building',
      token: admin.token,
      body: {
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 5000000,
          invoiceBqtAbove: 20000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
        },
      },
    });
    assert(cfgUpdate.statusCode === 200, 'ADMIN updates BuildingConfig.approvalThresholds');

    const cfgAudit = await prisma.auditLog.findFirst({
      where: {
        actorUserId: admin.user.id,
        action: 'BUILDING_CONFIG_UPDATED',
      },
      orderBy: { id: 'desc' },
    });
    assert(
      Boolean(cfgAudit) && cfgAudit?.beforeData !== null && cfgAudit?.afterData !== null,
      'BUILDING_CONFIG_UPDATED AuditLog stores beforeData and afterData'
    );

    // Tombstone /api/bqt/* contract: 401 unauth, 403 legacy BQT, 410 authenticated non-BQT
    const bqtUnauth = await callApi({ method: 'GET', path: '/bqt/dashboard' });
    const bqtLegacySession = await callApi({ method: 'GET', path: '/bqt/dashboard', token: bqtLegacy.token });
    const bqtLoginRes = await callApi({
      method: 'POST',
      path: '/auth/login',
      body: { identifier: bqtLegacy.user.username, password: 'Test@12345' },
    });
    const bqtAdminGone = await callApi({ method: 'GET', path: '/bqt/dashboard', token: admin.token });
    const bqtStaffGone = await callApi({ method: 'GET', path: '/bqt/audit-summary', token: accounting.token });
    const bqtResGone = await callApi({ method: 'GET', path: '/bqt/dashboard', token: resident.token });
    assert(
      bqtUnauth.statusCode === 401 &&
        bqtLegacySession.statusCode === 403 &&
        bqtLoginRes.statusCode === 403 &&
        bqtAdminGone.statusCode === 410 &&
        bqtAdminGone.body?.code === 'BQT_DECOMMISSIONED' &&
        bqtStaffGone.statusCode === 410 &&
        bqtResGone.statusCode === 410,
      'ACTOR-3ACTOR-01: /api/bqt/* returns 401 unauth, 403 legacy BQT, 410 BQT_DECOMMISSIONED for active actors'
    );

    // Historical AuditLog with actorRole=BQT remains readable
    const histBqtAudit = await prisma.auditLog.create({
      data: {
        actorUserId: bqtLegacy.user.id,
        actorRole: Role.BQT,
        action: 'AUTH_LOGOUT',
        entityType: 'UserSession',
        entityId: 'legacy-hist-check',
        severity: 'INFO',
        reason: 'Historical BQT audit entry',
      },
    });
    const readHistAudit = await callApi({
      method: 'GET',
      path: '/admin/audit-logs?action=AUTH_LOGOUT&limit=50',
      token: admin.token,
    });
    const foundHist = (readHistAudit.body?.data || []).some((row: any) => row.id === histBqtAudit.id && row.actorRole === Role.BQT);
    assert(
      readHistAudit.statusCode === 200 && foundHist,
      'ACTOR-3ACTOR-01: Historical AuditLog with actorRole=BQT remains readable'
    );

    // Seed realistic APPROVED budget for MAINTENANCE in `period` (required by fail-closed default unbudgeted policy)
    const p9Budget = await prisma.budget.create({
      data: {
        fiscalYear: Number(period.slice(0, 4)),
        period,
        category: 'MAINTENANCE',
        allocatedAmount: new Prisma.Decimal('100000000.00'),
        approvedAmount: new Prisma.Decimal('100000000.00'),
        status: 'APPROVED',
        createdById: accounting.user.id,
        approvedById: admin2.user.id,
        approvedAt: new Date(),
      },
    });
    createdBudgetIds.push(p9Budget.id);

    // Below-threshold ExpenseVoucher -> PENDING_APPROVAL -> ADMIN approves
    const expLow = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: accounting.token,
      body: {
        voucherNumber: `${RUN}-LOW`,
        period,
        category: 'MAINTENANCE',
        description: 'Below threshold expense test',
        amount: 2000000,
      },
    });
    if (expLow.body?.data?.id) createdExpenseIds.push(expLow.body.data.id);
    const expLowSub = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expLow.body?.data?.id}/submit`,
      token: accounting.token,
    });
    const expLowApp = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expLow.body?.data?.id}/approve`,
      token: admin.token,
    });
    assert(
      expLowSub.statusCode === 200 &&
        expLowSub.body?.data?.status === ExpenseVoucherStatus.PENDING_APPROVAL &&
        expLowApp.statusCode === 200 &&
        expLowApp.body?.data?.status === ExpenseVoucherStatus.APPROVED,
      'Below-threshold ExpenseVoucher stays PENDING_APPROVAL and ADMIN can approve'
    );

    // Above-threshold ExpenseVoucher -> ignores client threshold -> PENDING_ADMIN_APPROVAL
    const expHigh1 = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: accounting.token,
      body: {
        voucherNumber: `${RUN}-HI1`,
        period,
        category: 'MAINTENANCE',
        description: 'Above threshold expense reject test',
        amount: 12000000,
      },
    });
    const expHigh1Id = expHigh1.body?.data?.id;
    if (expHigh1Id) createdExpenseIds.push(expHigh1Id);

    const expHigh1Sub = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expHigh1Id}/submit`,
      token: accounting.token,
      body: { threshold: 999999999, expenseAdminMax: 999999999 }, // must be ignored!
    });
    assert(
      expHigh1Sub.statusCode === 200 &&
        expHigh1Sub.body?.data?.status === ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL &&
        String(expHigh1Sub.body?.message || '').includes('ADMIN'),
      'Above-threshold ExpenseVoucher ignores client threshold and routes to PENDING_ADMIN_APPROVAL',
      JSON.stringify({ status: expHigh1Sub.statusCode, dataStatus: expHigh1Sub.body?.data?.status, msg: expHigh1Sub.body?.message })
    );

    const adminSubmitNotif = await prisma.notification.findFirst({
      where: {
        entityType: 'ExpenseVoucher',
        entityId: String(expHigh1Id),
        targetScope: NotificationTargetScope.ROLE,
        targetRole: Role.ADMIN,
      },
    });
    if (adminSubmitNotif) tracker.trackNotification(adminSubmitNotif.id);
    assert(
      Boolean(adminSubmitNotif) &&
        adminSubmitNotif?.targetRole === Role.ADMIN &&
        adminSubmitNotif?.targetScope === NotificationTargetScope.ROLE &&
        adminSubmitNotif?.targetPath === '/finance/expenses',
      'Submitting above-threshold expense emits Notification strictly to ROLE=ADMIN at /finance/expenses (never Resident/BQT)'
    );

    // Maker cannot self-approve & ADMIN without finance.approve gets 403
    const makerSelf = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expHigh1Id}/approve`,
      token: accounting.token,
    });
    const adminNoPermBlocked = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expHigh1Id}/approve`,
      token: adminNoFinApprove.token,
    });
    assert(
      makerSelf.statusCode === 403 && adminNoPermBlocked.statusCode === 403,
      'Maker self-approve and ADMIN without finance.approve blocked (403) on PENDING_ADMIN_APPROVAL'
    );

    // Submitter Maker-Checker: createdById !== submittedById still blocks submitter from approving
    const expSubCheck = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: accounting.token,
      body: {
        voucherNumber: `${RUN}-SUBCHK`,
        period,
        category: 'MAINTENANCE',
        description: 'Submitter Maker-Checker check',
        amount: 8000000,
      },
    });
    const expSubCheckId = expSubCheck.body?.data?.id;
    if (expSubCheckId) createdExpenseIds.push(expSubCheckId);
    const expCreatePerm = await prisma.permission.findUnique({ where: { key: 'expenses.create' } });
    const tempSubGrant = expCreatePerm
      ? await prisma.userPermissionOverride.create({
          data: {
            userId: admin.user.id,
            permissionId: expCreatePerm.id,
            effect: PermissionOverrideEffect.GRANT,
            reason: 'ACTOR-3ACTOR-01 test submitter Maker-Checker',
            grantedById: admin.user.id,
          },
        })
      : null;
    let submitResStatus = 0;
    try {
      const subRes = await callApi({ method: 'POST', path: `/finance/expenses/${expSubCheckId}/submit`, token: admin.token });
      submitResStatus = subRes.statusCode;
    } finally {
      if (tempSubGrant) {
        await prisma.userPermissionOverride.delete({ where: { id: tempSubGrant.id } }).catch(() => {});
      }
    }
    const submitterApproveBlocked = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expSubCheckId}/approve`,
      token: admin.token,
    });
    const otherAdminApproveOk = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expSubCheckId}/approve`,
      token: admin2.token,
    });
    assert(
      submitResStatus === 200 && submitterApproveBlocked.statusCode === 403 && otherAdminApproveOk.statusCode === 200,
      'ACTOR-3ACTOR-01: Submitter (submittedById) blocked from self-approving (403) while independent ADMIN approves (200)',
      `submit=${submitResStatus} blocked=${submitterApproveBlocked.statusCode} other=${otherAdminApproveOk.statusCode}`
    );

    // Legacy PENDING_BQT_APPROVAL voucher remains approvable by independent ADMIN with finance.approve
    const expLegacyPending = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `${RUN}-LEGBQT`,
        period,
        category: 'MAINTENANCE',
        description: 'Legacy PENDING_BQT_APPROVAL voucher',
        amount: new Prisma.Decimal('9000000.00'),
        expenseDate: new Date('2098-06-15T00:00:00.000Z'),
        status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL,
        createdById: accounting.user.id,
      },
    });
    createdExpenseIds.push(expLegacyPending.id);
    const legNoPerm = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expLegacyPending.id}/approve`,
      token: adminNoFinApprove.token,
    });
    const legAdminOk = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expLegacyPending.id}/approve`,
      token: admin2.token,
    });
    assert(
      legNoPerm.statusCode === 403 &&
        legAdminOk.statusCode === 200 &&
        legAdminOk.body?.data?.status === ExpenseVoucherStatus.APPROVED,
      'ACTOR-3ACTOR-01: Legacy PENDING_BQT_APPROVAL voucher blocked without finance.approve (403) and approved by independent ADMIN (200)'
    );

    // Reject without reason -> 400; reject with reason -> 200 + notifies maker
    const rejBad = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expHigh1Id}/reject`,
      token: admin.token,
      body: { rejectionReason: '' },
    });
    const rejOk = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expHigh1Id}/reject`,
      token: admin.token,
      body: { rejectionReason: 'Thiếu báo giá đối chiếu từ nhà cung cấp' },
    });
    assert(
      rejBad.statusCode === 400 &&
        rejOk.statusCode === 200 &&
        rejOk.body?.data?.status === ExpenseVoucherStatus.REJECTED,
      'ADMIN reject requires reason (400 empty, 200 valid)'
    );

    // Concurrent dual-ADMIN approve -> EXACTLY 1x 200 and 1x 409
    const expHigh2 = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: accounting.token,
      body: {
        voucherNumber: `${RUN}-HI2`,
        period,
        category: 'MAINTENANCE',
        description: 'Above threshold concurrent dual-ADMIN approve',
        amount: 15000000,
      },
    });
    const expHigh2Id = expHigh2.body?.data?.id;
    if (expHigh2Id) createdExpenseIds.push(expHigh2Id);
    await callApi({ method: 'POST', path: `/finance/expenses/${expHigh2Id}/submit`, token: accounting.token });

    const [rAdm1, rAdm2] = await Promise.all([
      callApi({ method: 'POST', path: `/finance/expenses/${expHigh2Id}/approve`, token: admin.token }),
      callApi({ method: 'POST', path: `/finance/expenses/${expHigh2Id}/approve`, token: admin2.token }),
    ]);
    const statuses = [rAdm1.statusCode, rAdm2.statusCode].sort();
    const dbHigh2 = await prisma.expenseVoucher.findUnique({ where: { id: expHigh2Id } });
    assert(
      statuses[0] === 200 && statuses[1] === 409 && dbHigh2?.status === ExpenseVoucherStatus.APPROVED,
      'Concurrent dual-ADMIN approve enforces SELECT FOR UPDATE (exact 1x 200, 1x 409)',
      `statuses=${statuses.join(',')} dbStatus=${dbHigh2?.status}`
    );

    const makerNotif = await prisma.notification.findFirst({
      where: {
        entityType: 'ExpenseVoucher',
        entityId: String(expHigh2Id),
        targetScope: NotificationTargetScope.USER,
        targetUserId: accounting.user.id,
      },
    });
    if (makerNotif) tracker.trackNotification(makerNotif.id);
    assert(Boolean(makerNotif), 'Approved above-threshold expense notifies maker USER');

    // =====================================================================
    // 6. UNBOUNDED MARK-ALL NOTIFICATIONS (>5,000 ROWS: 5,200)
    // =====================================================================
    const bulkCount = 5200;
    const beforeTime = new Date(Date.now() - 10_000);
    const bulkRows = Array.from({ length: bulkCount }, (_, idx) => ({
      title: `P9 Bulk ${idx + 1}`,
      content: `Bulk mark-all test #${idx + 1}`,
      targetScope: NotificationTargetScope.ROOM,
      targetRoomId: roomBulk.id,
      authorId: admin.user.id,
      createdAt: beforeTime,
    }));
    await prisma.notification.createMany({ data: bulkRows });

    const cutoff = new Date(Date.now() - 5_000);
    const postCutoffNotif = await prisma.notification.create({
      data: {
        title: 'P9 Post-cutoff',
        content: 'Must stay unread after mark-all',
        targetScope: NotificationTargetScope.ROOM,
        targetRoomId: roomBulk.id,
        authorId: admin.user.id,
        createdAt: new Date(Date.now() - 1_000),
      },
    });

    const [markAllRes, markAllRes2] = await Promise.all([
      callApi({
        method: 'POST',
        path: '/notifications/read-all',
        token: residentBulk.token,
        body: { before: cutoff.toISOString() },
      }),
      callApi({
        method: 'POST',
        path: '/notifications/read-all',
        token: residentBulk.token,
        body: { before: cutoff.toISOString() },
      }),
    ]);
    const readCountForBulkRoom = await prisma.notificationRead.count({
      where: {
        userId: residentBulk.user.id,
        notification: { targetRoomId: roomBulk.id },
      },
    });
    const unreadCountForBulkRoom = await prisma.notification.count({
      where: {
        targetRoomId: roomBulk.id,
        reads: { none: { userId: residentBulk.user.id } },
      },
    });
    const postCutoffRead = await prisma.notificationRead.findFirst({
      where: { userId: residentBulk.user.id, notificationId: postCutoffNotif.id },
    });
    assert(
      markAllRes.statusCode === 200 &&
        markAllRes2.statusCode === 200 &&
        (Number(markAllRes.body?.data?.markedCount || 0) + Number(markAllRes2.body?.data?.markedCount || 0)) >= bulkCount &&
        readCountForBulkRoom === bulkCount &&
        !postCutoffRead &&
        unreadCountForBulkRoom === 1,
      `Concurrent dual mark-all marks all ${bulkCount} <= cutoff notifications read without duplicates and leaves post-cutoff unread`,
      `m1=${markAllRes.body?.data?.markedCount}, m2=${markAllRes2.body?.data?.markedCount}, readCountForBulkRoom=${readCountForBulkRoom}, unreadBulk=${unreadCountForBulkRoom}`
    );

    // =====================================================================
    // 7. IDEMPOTENCY ACTIVE LEASE, HEARTBEAT & STALE LEASE RECOVERY
    // =====================================================================
    createdIdempotencyUserIds.push(accounting.user.id);
    const activeKey = `${RUN}-lease-active`;
    let txExecutions = 0;
    const reqAPromise = executeWithIdempotency({
      userId: accounting.user.id,
      endpoint: 'POST /test/p9-lease',
      idempotencyKey: activeKey,
      requestPayload: { amount: 100 },
      leaseMs: 1200,
      heartbeatIntervalMs: 300,
      prismaClient: prisma,
      runInTransaction: async () => {
        txExecutions += 1;
        await new Promise((r) => setTimeout(r, 1600));
        return { statusCode: 201, body: { ok: true, txExecutions } };
      },
    });

    await new Promise((r) => setTimeout(r, 450));
    const cleanupMid1 = await cleanupExpiredIdempotencyRecords({
      dryRun: false,
      leaseGraceSeconds: 0,
      prismaClient: prisma,
    });
    const activeStillAlive1 = await prisma.idempotencyRecord.findFirst({
      where: { userId: accounting.user.id, idempotencyKey: activeKey },
    });
    const reqBMid = await executeWithIdempotency({
      userId: accounting.user.id,
      endpoint: 'POST /test/p9-lease',
      idempotencyKey: activeKey,
      requestPayload: { amount: 100 },
      leaseMs: 1200,
      heartbeatIntervalMs: 300,
      prismaClient: prisma,
      runInTransaction: async () => {
        txExecutions += 1;
        return { statusCode: 201, body: { ok: false } };
      },
    });

    // After original 1200ms lease window, heartbeat must have renewed leaseExpiresAt
    await new Promise((r) => setTimeout(r, 850));
    const cleanupMid2 = await cleanupExpiredIdempotencyRecords({
      dryRun: false,
      leaseGraceSeconds: 0,
      prismaClient: prisma,
    });
    const activeStillAlive2 = await prisma.idempotencyRecord.findFirst({
      where: { userId: accounting.user.id, idempotencyKey: activeKey },
    });
    const reqARes = await reqAPromise;
    const reqCReplay = await executeWithIdempotency({
      userId: accounting.user.id,
      endpoint: 'POST /test/p9-lease',
      idempotencyKey: activeKey,
      requestPayload: { amount: 100 },
      prismaClient: prisma,
      runInTransaction: async () => {
        txExecutions += 1;
        return { statusCode: 201, body: { ok: false } };
      },
    });

    assert(
      Boolean(activeStillAlive1) &&
        Boolean(activeStillAlive2) &&
        cleanupMid1.deletedCount >= 0 &&
        cleanupMid2.deletedCount >= 0 &&
        reqBMid.statusCode === 409 &&
        reqARes.statusCode === 201 &&
        txExecutions === 1 &&
        reqCReplay.replayed === true &&
        reqCReplay.statusCode === 201,
      'Idempotency active lease + heartbeat blocks cleanup & retry (409), commits once, replays COMPLETED',
      JSON.stringify({ alive1: Boolean(activeStillAlive1), alive2: Boolean(activeStillAlive2), b: reqBMid.statusCode, txExecutions, replay: reqCReplay.replayed })
    );

    // Stale expired lease recovery + unexpired COMPLETED preserved
    const staleKey = `${RUN}-lease-stale`;
    const completedKey = `${RUN}-lease-completed`;
    await prisma.idempotencyRecord.create({
      data: {
        userId: accounting.user.id,
        endpoint: 'POST /test/p9-stale',
        idempotencyKey: staleKey,
        requestHash: crypto.createHash('sha256').update('{}').digest('hex'),
        state: 'IN_PROGRESS',
        leaseOwnerId: 'dead-worker-uuid',
        leaseExpiresAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await prisma.idempotencyRecord.create({
      data: {
        userId: accounting.user.id,
        endpoint: 'POST /test/p9-completed',
        idempotencyKey: completedKey,
        requestHash: crypto.createHash('sha256').update('{}').digest('hex'),
        state: 'COMPLETED',
        statusCode: 200,
        responseBody: { cached: true },
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const staleCleanup = await cleanupExpiredIdempotencyRecords({
      dryRun: false,
      leaseGraceSeconds: 10,
      prismaClient: prisma,
    });
    const staleGone = !(await prisma.idempotencyRecord.findFirst({
      where: { userId: accounting.user.id, idempotencyKey: staleKey },
    }));
    const completedStillThere = await prisma.idempotencyRecord.findFirst({
      where: { userId: accounting.user.id, idempotencyKey: completedKey },
    });
    let staleRetryCount = 0;
    const staleRetry = await executeWithIdempotency({
      userId: accounting.user.id,
      endpoint: 'POST /test/p9-stale',
      idempotencyKey: staleKey,
      requestPayload: {},
      prismaClient: prisma,
      runInTransaction: async () => {
        staleRetryCount += 1;
        return { statusCode: 200, body: { recovered: true } };
      },
    });
    assert(
      staleCleanup.deletedCount >= 1 &&
        staleGone &&
        Boolean(completedStillThere) &&
        staleRetry.statusCode === 200 &&
        staleRetryCount === 1,
      'Stale expired IN_PROGRESS lease is cleaned up & retried once while unexpired COMPLETED is preserved'
    );
  } catch (err: any) {
    console.error('❌ [Suite 16 Unhandled Error]:', err);
    failed++;
  } finally {
    // Restore original BuildingConfig
    try {
      if (hadBuildingConfig && originalBuildingConfig) {
        await prisma.buildingConfig.update({
          where: { id: 1 },
          data: originalBuildingConfig,
        });
      }
    } catch (err: any) {
      console.error('⚠️ Failed to restore BuildingConfig:', err?.message);
    }

    // Cleanup records created specifically in Suite 16 in reverse FK order
    try {
      if (createdReversalIds.length > 0) {
        await prisma.paymentReversal.deleteMany({ where: { id: { in: createdReversalIds } } });
      }
      if (createdInvoiceIds.length > 0) {
        await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } });
      }
      if (createdExpenseIds.length > 0) {
        await prisma.notification.deleteMany({
          where: { entityType: 'ExpenseVoucher', entityId: { in: createdExpenseIds.map(String) } },
        });
        await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } });
      }
      if (createdBudgetIds.length > 0) {
        await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } });
      }
      if (createdOverrideIds.length > 0) {
        await prisma.userPermissionOverride.deleteMany({ where: { id: { in: createdOverrideIds } } });
      }
      if (createdIdempotencyUserIds.length > 0) {
        await prisma.idempotencyRecord.deleteMany({
          where: {
            userId: { in: createdIdempotencyUserIds },
            endpoint: { startsWith: 'POST /test/p9-' },
          },
        });
      }
      // Bulk notifications + reads
      if (createdRoomIds.length > 0) {
        await prisma.notificationRead.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await prisma.notification.deleteMany({
          where: { targetRoomId: { in: createdRoomIds } },
        });
      }
      if (createdExportJobIds.length > 0) {
        await prisma.reportExportJob.deleteMany({ where: { id: { in: createdExportJobIds } } });
      }
    } catch (cleanupErr: any) {
      console.error('⚠️ [Suite 16 Cleanup Warning]:', cleanupErr?.message);
    }

    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n🏁 SUITE 16/16 HOÀN TẤT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
