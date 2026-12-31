// =========================================================================
// INTEGRATION TEST SUITE 11/11: PROMPT 4
// - Phase 0 regressions: quotes.estimate scope, PAID_REPAIR -> BUILDING_MAINTENANCE lock,
//   revisionReason on superseding SENT quote
// - InvoiceLineItem authoritative summary, electricFee vs otherFee isolation
// - Invoice workflow DRAFT -> PENDING_APPROVAL -> ISSUED -> VOIDED, Maker-Checker & thresholds
// - Quote-to-Invoice automation (PAID_REPAIR ACCEPTED quote -> COMPLETED -> CLOSED) + idempotency
// - FeeTariff lifecycle & overlap check
// - UtilityMeter & UtilityReading (server-derived previousReading, media check, reject/resubmit, resident isolation)
// - Batch monthly billing preview + execute
// - Dynamic allowPartialPayment, InvoiceAdjustment, PaymentReversal (never deletes Payment)
// - Budget utilization, ExpenseVoucher budget & threshold enforcement, AccountingPeriod lock & reopen
// - Dynamic VietQR (BuildingConfig + fractional VND 409) & Debt Aging PII gating
// =========================================================================

import http from 'http';
import express from 'express';
import {
  InvoiceKind,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  PaymentMethod,
  Prisma,
  Role,
  RoomStatus,
  StaffDepartment,
  TicketQuoteStatus,
  TicketStatus,
  TicketType,
  UtilityMeterType,
  UtilityReadingStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';
import { createRepairInvoiceFromAcceptedQuoteTx } from '../invoices/invoices.repair.service';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runFinanceIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 11/11: BILLING CORE, FINANCE, METERS & PHASE 0');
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
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  const callApi = async (options: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    body?: any;
    headers?: Record<string, string>;
  }): Promise<{ statusCode: number; body: any }> => {
    const res = await fetch(`${baseUrl}${options.path}`, {
      method: options.method,
      headers: {
        'content-type': 'application/json',
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.headers || {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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

  const RUN = `p4_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdIds = {
    rooms: [] as number[],
    users: [] as number[],
    tickets: [] as number[],
    invoices: [] as number[],
    meters: [] as number[],
    tariffs: [] as number[],
    expenses: [] as number[],
    budgets: [] as number[],
    periods: [] as string[],
    mediaAssets: [] as number[],
  };

  let origConfig: any = null;

  try {
    origConfig = await prisma.buildingConfig.findUnique({ where: { id: 1 } });

    const pwdHash = await hashPassword('Test@12345');

    // Create rooms (1 OCCUPIED, 1 VACANT)
    const roomOcc = await prisma.room.create({
      data: { roomNumber: `P4-O-${RUN.slice(-5)}`, floor: 4, area: 80, status: RoomStatus.OCCUPIED },
    });
    const roomVac = await prisma.room.create({
      data: { roomNumber: `P4-V-${RUN.slice(-5)}`, floor: 4, area: 60, status: RoomStatus.VACANT },
    });
    createdIds.rooms.push(roomOcc.id, roomVac.id);
    tracker.trackRoom(roomOcc.id);
    tracker.trackRoom(roomVac.id);

    const mkUser = async (
      tag: string,
      role: Role,
      department: StaffDepartment | null,
      roomId: number | null,
      phone?: string
    ) => {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${RUN}`,
          password: pwdHash,
          fullName: `P4 ${tag.toUpperCase()}`,
          email: `${tag}_${RUN}@example.invalid`,
          phone: phone ?? null,
          role,
          department,
          roomId,
          isApproved: true,
          isActive: true,
        },
      });
      createdIds.users.push(u.id);
      tracker.trackUser(u.id);
      const token = await createTestSessionToken(prisma, u, getJwtSecret());
      return { user: u, token };
    };

    const admin = await mkUser('adm', Role.ADMIN, null, null);
    const admin2 = await mkUser('adm2', Role.ADMIN, null, null);
    const adminNoFinApprove = await mkUser('adm_nofin', Role.ADMIN, null, null);
    const finApprovePerm = await prisma.permission.findUnique({ where: { key: 'finance.approve' } });
    if (finApprovePerm) {
      await prisma.userPermissionOverride.create({
        data: {
          userId: adminNoFinApprove.user.id,
          permissionId: finApprovePerm.id,
          effect: 'REVOKE',
          reason: 'Test threshold check without finance.approve',
          grantedById: admin.user.id,
        },
      });
    }
    const acct = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING, null);
    const acct2 = await mkUser('acc2', Role.STAFF, StaffDepartment.ACCOUNTING, null);
    const recep = await mkUser('rec', Role.STAFF, StaffDepartment.RECEPTION, null);
    const tech1 = await mkUser('th1', Role.STAFF, StaffDepartment.TECHNICAL, null);
    const tech2 = await mkUser('th2', Role.STAFF, StaffDepartment.TECHNICAL, null);
    const res1 = await mkUser('res1', Role.RESIDENT, null, roomOcc.id, '0901112233');

    // Reset BuildingConfig for deterministic tests
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: {
        allowPartialPayment: false,
        allowBillingNonOccupiedRooms: false,
        bankId: 'VCB',
        bankAccountNo: '0011009988776',
        bankAccountName: 'BQL TEST P4',
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 20000000,
          invoiceBqtAbove: 10000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
        },
      },
      create: {
        id: 1,
        buildingName: 'Test Building P4',
        allowPartialPayment: false,
        allowBillingNonOccupiedRooms: false,
        bankId: 'VCB',
        bankAccountNo: '0011009988776',
        bankAccountName: 'BQL TEST P4',
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 20000000,
          invoiceBqtAbove: 10000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
        },
      },
    });

    // ---------------------------------------------------------------------
    // 1. PHASE 0 REGRESSIONS
    // ---------------------------------------------------------------------
    console.log('1. Phase 0 — Ticket Quote Scope, Classification Lock & Revision Reason:');
    const p0Ticket = await prisma.ticket.create({
      data: {
        title: `P4 Paid Repair ${RUN}`,
        category: 'Hệ thống điện',
        description: 'Thay aptomat căn hộ có phí sửa chữa',
        status: TicketStatus.PENDING,
        ticketType: TicketType.PAID_REPAIR,
        residentId: res1.user.id,
        roomId: roomOcc.id,
      },
    });
    createdIds.tickets.push(p0Ticket.id);
    tracker.trackTicket(p0Ticket.id);

    // tech1 estimates initial quote on unassigned PENDING PAID_REPAIR
    const q1Res = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/quotes`,
      token: tech1.token,
      body: {
        note: 'Báo giá thay aptomat lần 1',
        lines: [{ description: 'Aptomat 40A', quantity: 1, unit: 'cái', unitPrice: 350000 }],
      },
    });
    assert(q1Res.statusCode === 201 && q1Res.body?.data?.id, 'P0-1: tech1 creates initial quote on PENDING unassigned PAID_REPAIR');
    const q1Id = q1Res.body?.data?.id;

    // Assign ticket to tech1 while keeping status PENDING to test foreign-technician 403 guard
    await prisma.ticket.update({
      where: { id: p0Ticket.id },
      data: { technicianId: tech1.user.id, status: TicketStatus.PENDING },
    });

    // tech2 (unassigned) cannot create quote on ticket assigned to tech1
    const foreignQuoteRes = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/quotes`,
      token: tech2.token,
      body: {
        note: 'Xâm nhập báo giá',
        lines: [{ description: 'Fake', quantity: 1, unit: 'cái', unitPrice: 100000 }],
      },
    });
    assert(
      foreignQuoteRes.statusCode === 403,
      'P0-2: Unassigned tech2 blocked from quoting ticket assigned to tech1 (403)',
      `status=${foreignQuoteRes.statusCode} msg=${foreignQuoteRes.body?.message}`
    );

    // Return ticket to PENDING (still assigned to tech1) so acct can submit->approve->send
    await prisma.ticket.update({ where: { id: p0Ticket.id }, data: { status: TicketStatus.PENDING } });
    await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q1Id}/submit`, token: tech1.token });
    await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q1Id}/approve`, token: admin.token });
    const sendQ1Res = await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q1Id}/send`, token: recep.token });
    assert(sendQ1Res.statusCode === 200 && sendQ1Res.body?.data?.status === 'SENT', 'P0-3: Quote v1 transitioned to SENT');

    // Downgrade PAID_REPAIR -> BUILDING_MAINTENANCE blocked when SENT quote exists
    const downgradeRes = await callApi({
      method: 'PATCH',
      path: `/tickets/${p0Ticket.id}/classification`,
      token: recep.token,
      body: { ticketType: 'BUILDING_MAINTENANCE', reason: 'Cố chuyển sang miễn phí để né phí' },
    });
    assert(
      downgradeRes.statusCode === 409,
      'P0-4: PAID_REPAIR -> BUILDING_MAINTENANCE blocked with SENT quote (409)',
      `status=${downgradeRes.statusCode} msg=${downgradeRes.body?.message}`
    );

    // Superseding SENT quote without revisionReason rejected
    const reviseNoReason = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/quotes`,
      token: acct.token,
      body: {
        note: 'Bản sửa không có lý do',
        lines: [{ description: 'Aptomat 40A', quantity: 1, unit: 'cái', unitPrice: 400000 }],
      },
    });
    assert(
      reviseNoReason.statusCode === 400,
      'P0-5: Superseding SENT quote without revisionReason rejected (400)',
      `status=${reviseNoReason.statusCode}`
    );

    // Superseding SENT quote WITH revisionReason succeeds and writes QUOTE_REVISED
    const reviseOk = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/quotes`,
      token: acct.token,
      body: {
        note: 'Bản sửa v2 có lý do',
        revisionReason: 'Điều chỉnh đơn giá vật tư chính hãng',
        lines: [{ description: 'Aptomat 40A Schneider', quantity: 1, unit: 'cái', unitPrice: 450000 }],
      },
    });
    assert(reviseOk.statusCode === 201 && reviseOk.body?.data?.version === 2, 'P0-6: Superseding SENT quote with revisionReason creates v2');
    const q2Id = reviseOk.body?.data?.id;
    const histRevised = await prisma.ticketHistory.findFirst({
      where: { ticketId: p0Ticket.id, eventType: 'QUOTE_REVISED' },
    });
    assert(Boolean(histRevised), 'P0-7: QUOTE_REVISED recorded in TicketHistory');

    // Submit -> Approve -> Send -> Resident ACCEPTS v2
    await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q2Id}/submit`, token: acct.token });
    await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q2Id}/approve`, token: admin.token });
    await callApi({ method: 'POST', path: `/tickets/${p0Ticket.id}/quotes/${q2Id}/send`, token: recep.token });
    const acceptRes = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/quotes/${q2Id}/respond`,
      token: res1.token,
      body: { decision: 'ACCEPT', responseNote: 'Đồng ý báo giá v2' },
    });
    assert(
      acceptRes.statusCode === 200 && acceptRes.body?.data?.quote?.status === TicketQuoteStatus.ACCEPTED,
      'P0-8: Resident ACCEPTED quote v2'
    );

    // ---------------------------------------------------------------------
    // 2. QUOTE-TO-INVOICE AUTOMATION & IDEMPOTENCY
    // ---------------------------------------------------------------------
    console.log('\n2. Quote-to-Invoice Automation & Idempotency:');
    await prisma.ticket.update({ where: { id: p0Ticket.id }, data: { status: TicketStatus.COMPLETED } });
    const rateRes = await callApi({
      method: 'POST',
      path: `/tickets/${p0Ticket.id}/rate`,
      token: res1.token,
      body: { rating: 5, ratingComment: 'Sửa nhanh và sạch' },
    });
    assert(rateRes.statusCode === 200, 'Q2I-1: Resident COMPLETED -> CLOSED ticket succeeded');

    const repairInv = await prisma.invoice.findUnique({
      where: { sourceQuoteId: q2Id },
      include: { lineItems: true },
    });
    if (repairInv) {
      createdIds.invoices.push(repairInv.id);
      tracker.trackInvoice(repairInv.id);
    }
    assert(
      Boolean(repairInv) &&
        repairInv.invoiceKind === InvoiceKind.REPAIR &&
        repairInv.workflowStatus === InvoiceWorkflowStatus.PENDING_APPROVAL &&
        new Prisma.Decimal(repairInv.repairFee).equals(new Prisma.Decimal('450000.00')) &&
        new Prisma.Decimal(repairInv.otherFee).isZero() &&
        repairInv.lineItems.length === 1 &&
        repairInv.lineItems[0].sourceType === 'REPAIR_QUOTE',
      'Q2I-2: Auto-created REPAIR Invoice (PENDING_APPROVAL) with REPAIR_QUOTE line item',
      repairInv ? `kind=${repairInv.invoiceKind} wf=${repairInv.workflowStatus}` : 'missing'
    );

    // Idempotency retry
    const retryInv = await prisma.$transaction((tx: any) =>
      createRepairInvoiceFromAcceptedQuoteTx(tx, {
        ticketId: p0Ticket.id,
        actorUserId: res1.user.id,
        auditCtx: { actorUserId: res1.user.id, actorRole: Role.RESIDENT },
      })
    );
    assert(
      Boolean(retryInv) && retryInv.invoice?.id === repairInv?.id && retryInv.created === false,
      'Q2I-3: Calling createRepairInvoiceFromAcceptedQuoteTx again is idempotent'
    );

    // ---------------------------------------------------------------------
    // 3. INVOICE WORKFLOW, MAKER-CHECKER, THRESHOLDS & electricFee ISOLATION
    // ---------------------------------------------------------------------
    console.log('\n3. Invoice Line Items, electricFee Isolation, Maker-Checker & Void:');
    const invCreateRes = await callApi({
      method: 'POST',
      path: '/invoices',
      token: acct.token,
      body: {
        roomId: roomOcc.id,
        month: '2029-01',
        managementFee: 500000,
        parkingFee: 100000,
        waterFee: 80000,
        electricFee: 320000,
        otherFee: 25000,
      },
    });
    assert(
      invCreateRes.statusCode === 201 &&
        invCreateRes.body?.data?.workflowStatus === 'DRAFT' &&
        new Prisma.Decimal(invCreateRes.body?.data?.electricFee).equals(new Prisma.Decimal('320000')) &&
        new Prisma.Decimal(invCreateRes.body?.data?.otherFee).equals(new Prisma.Decimal('25000')),
      'INV-W1: POST /invoices creates DRAFT separating electricFee (320k) vs otherFee (25k)'
    );
    const invId = invCreateRes.body?.data?.id;
    createdIds.invoices.push(invId);
    tracker.trackInvoice(invId);

    // Submit -> Approve (admin OK because <= 10M threshold)
    const subRes = await callApi({ method: 'POST', path: `/invoices/${invId}/submit`, token: acct.token });
    assert(subRes.statusCode === 200 && subRes.body?.data?.workflowStatus === 'PENDING_APPROVAL', 'INV-W2: DRAFT -> PENDING_APPROVAL');

    // Grant invoices.approve? Test self-approve via acct creating high invoice above threshold
    const bigInvRes = await callApi({
      method: 'POST',
      path: '/invoices',
      token: acct.token,
      body: {
        roomId: roomOcc.id,
        month: '2029-02',
        managementFee: 12000000,
      },
    });
    const bigInvId = bigInvRes.body?.data?.id;
    createdIds.invoices.push(bigInvId);
    tracker.trackInvoice(bigInvId);
    await callApi({ method: 'POST', path: `/invoices/${bigInvId}/submit`, token: acct.token });

    const adminBigApprove = await callApi({ method: 'POST', path: `/invoices/${bigInvId}/approve`, token: adminNoFinApprove.token });
    assert(
      adminBigApprove.statusCode === 403,
      'INV-W3: Caller without finance.approve blocked from approving invoice > invoiceBqtAbove (12M > 10M)',
      `status=${adminBigApprove.statusCode} msg=${adminBigApprove.body?.message}`
    );

    const appOk = await callApi({ method: 'POST', path: `/invoices/${invId}/approve`, token: admin.token });
    assert(appOk.statusCode === 200 && appOk.body?.data?.workflowStatus === 'ISSUED', 'INV-W4: ADMIN issues invoice within threshold');

    // Void unpaid invoice
    const voidRes = await callApi({
      method: 'POST',
      path: `/invoices/${bigInvId}/void`,
      token: admin.token,
      body: { reason: 'Lập nhầm giá trị cao cần hủy' },
    });
    assert(voidRes.statusCode === 200 && voidRes.body?.data?.workflowStatus === 'VOIDED', 'INV-W5: Void unpaid invoice succeeds');

    // ---------------------------------------------------------------------
    // 4. ALLOW PARTIAL PAYMENT, ADJUSTMENTS & PAYMENT REVERSALS
    // ---------------------------------------------------------------------
    console.log('\n4. Dynamic allowPartialPayment, InvoiceAdjustment & PaymentReversal:');
    const partDenied = await callApi({
      method: 'PUT',
      path: `/invoices/${invId}/status`,
      token: acct.token,
      body: { paidAmount: '200000', paymentMethod: PaymentMethod.CASH },
    });
    assert(partDenied.statusCode === 400, 'PAY-1: Partial payment denied when allowPartialPayment=false');

    await prisma.buildingConfig.update({ where: { id: 1 }, data: { allowPartialPayment: true } });
    const partOk = await callApi({
      method: 'PUT',
      path: `/invoices/${invId}/status`,
      token: acct.token,
      body: { paidAmount: '200000', paymentMethod: PaymentMethod.CASH, transactionCode: `P4_PAY1_${RUN}` },
    });
    assert(
      partOk.statusCode === 200 && partOk.body?.data?.status === InvoiceStatus.PARTIALLY_PAID,
      'PAY-2: Partial payment succeeds when allowPartialPayment=true'
    );
    const payment1Id = partOk.body?.data?.payments?.[0]?.id;

    // Cannot void invoice with payment
    const voidPaidErr = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/void`,
      token: admin.token,
      body: { reason: 'Thử hủy hóa đơn đã thu tiền' },
    });
    assert(voidPaidErr.statusCode === 409, 'PAY-3: Cannot void invoice with recorded payment (409)');

    // Adjustment DEBIT
    const adjCreate = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/adjustments`,
      token: acct.token,
      body: { adjustmentType: 'DEBIT', amount: 100000, reason: 'Phụ thu sử dụng ngoài giờ' },
    });
    assert(adjCreate.statusCode === 201, 'ADJ-1: InvoiceAdjustment DEBIT created');
    const adjId = adjCreate.body?.data?.id;

    const adjSelf = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/adjustments/${adjId}/approve`,
      token: acct.token,
    });
    assert(adjSelf.statusCode === 403, 'ADJ-2: Self-approval blocked (403)');

    const adjApp = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/adjustments/${adjId}/approve`,
      token: admin.token,
    });
    assert(
      adjApp.statusCode === 200 && adjApp.body?.data?.adjustment?.status === 'POSTED',
      'ADJ-3: Maker-Checker approves DEBIT adjustment -> POSTED',
      `status=${adjApp.statusCode} msg=${adjApp.body?.message}`
    );

    // Payment Reversal (never deletes Payment)
    const revCreate = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/payments/${payment1Id}/reversals`,
      token: acct.token,
      body: { amount: 200000, reason: 'Hạch toán nhầm căn hộ' },
    });
    assert(revCreate.statusCode === 201, 'REV-1: PaymentReversal created');
    const revId = revCreate.body?.data?.id;

    const revApp = await callApi({
      method: 'POST',
      path: `/invoices/${invId}/payments/${payment1Id}/reversals/${revId}/approve`,
      token: admin.token,
    });
    assert(revApp.statusCode === 200 && revApp.body?.data?.reversal?.status === 'POSTED', 'REV-2: Maker-Checker approves PaymentReversal -> POSTED');

    const origPaymentStillExists = await prisma.payment.findUnique({ where: { id: payment1Id } });
    const invAfterRev = await prisma.invoice.findUnique({ where: { id: invId } });
    assert(
      Boolean(origPaymentStillExists) &&
        new Prisma.Decimal(invAfterRev.paidAmount).isZero() &&
        invAfterRev.status === InvoiceStatus.UNPAID,
      'REV-3: Original Payment retained & Invoice recalculated to UNPAID (paidAmount=0)'
    );

    // ---------------------------------------------------------------------
    // 5. FEE TARIFFS, UTILITY METERS/READINGS & BATCH MONTHLY BILLING
    // ---------------------------------------------------------------------
    console.log('\n5. FeeTariffs, UtilityMeters/Readings & Batch Monthly Billing:');
    const t1 = await callApi({
      method: 'POST',
      path: '/finance/tariffs',
      token: acct.token,
      body: {
        name: `Phí QL P4 ${RUN}`,
        category: 'MANAGEMENT',
        rateBasis: 'PER_SQM',
        unit: 'm2',
        unitPrice: 15000,
        effectiveFrom: '2029-03-01T00:00:00.000Z',
        effectiveTo: '2029-03-31T23:59:59.000Z',
      },
    });
    const t1Id = t1.body?.data?.id;
    createdIds.tariffs.push(t1Id);
    await callApi({ method: 'POST', path: `/finance/tariffs/${t1Id}/submit`, token: acct.token });
    const t1App = await callApi({ method: 'POST', path: `/finance/tariffs/${t1Id}/approve`, token: admin.token });
    assert(t1App.statusCode === 200 && t1App.body?.data?.status === 'ACTIVE', 'TAR-1: Tariff approved -> ACTIVE');

    const t2 = await callApi({
      method: 'POST',
      path: '/finance/tariffs',
      token: acct.token,
      body: {
        name: `Phí QL Overlap ${RUN}`,
        category: 'MANAGEMENT',
        rateBasis: 'PER_SQM',
        unit: 'm2',
        unitPrice: 16000,
        effectiveFrom: '2029-03-10T00:00:00.000Z',
        effectiveTo: '2029-03-20T23:59:59.000Z',
      },
    });
    const t2Id = t2.body?.data?.id;
    createdIds.tariffs.push(t2Id);
    await callApi({ method: 'POST', path: `/finance/tariffs/${t2Id}/submit`, token: acct.token });
    const t2Overlap = await callApi({ method: 'POST', path: `/finance/tariffs/${t2Id}/approve`, token: admin.token });
    assert(t2Overlap.statusCode === 409, 'TAR-2: Overlapping active tariff rejected (409)');

    // Electric tariff for batch
    const tElec = await callApi({
      method: 'POST',
      path: '/finance/tariffs',
      token: acct.token,
      body: {
        name: `Điện P4 ${RUN}`,
        category: 'ELECTRIC',
        rateBasis: 'PER_KWH',
        unit: 'kWh',
        unitPrice: 3000,
        effectiveFrom: '2029-03-01T00:00:00.000Z',
        effectiveTo: '2029-03-31T23:59:59.000Z',
      },
    });
    const tElecId = tElec.body?.data?.id;
    createdIds.tariffs.push(tElecId);
    await callApi({ method: 'POST', path: `/finance/tariffs/${tElecId}/submit`, token: acct.token });
    await callApi({ method: 'POST', path: `/finance/tariffs/${tElecId}/approve`, token: admin.token });

    // Meter + Readings + confirmed MediaAsset
    const meterRes = await callApi({
      method: 'POST',
      path: '/meters',
      token: acct.token,
      body: { meterSerial: `EL-${RUN}`, type: UtilityMeterType.ELECTRIC, roomId: roomOcc.id },
    });
    assert(meterRes.statusCode === 201, 'MTR-1: Electric meter created');
    const meterId = meterRes.body?.data?.id;
    createdIds.meters.push(meterId);

    const mediaOk = await prisma.mediaAsset.create({
      data: {
        publicId: `p4_meter_${RUN}`,
        url: `https://res.cloudinary.com/demo/image/authenticated/p4_meter_${RUN}.jpg`,
        resourceType: 'image',
        deliveryType: 'authenticated',
        purpose: 'utility_readings',
        bytes: 12345,
        format: 'jpg',
        uploaderId: tech1.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    createdIds.mediaAssets.push(mediaOk.id);

    const rBadDec = await callApi({
      method: 'POST',
      path: '/meters/readings',
      token: tech1.token,
      body: { meterId, period: '2029-03', initialReading: 200, currentReading: 150 },
    });
    assert(rBadDec.statusCode === 400, 'MTR-2: Decreasing reading rejected (400)');

    const r1 = await callApi({
      method: 'POST',
      path: '/meters/readings',
      token: tech1.token,
      body: { meterId, period: '2029-03', initialReading: 100, currentReading: 180, photoMediaAssetId: mediaOk.id },
    });
    assert(r1.statusCode === 201 && new Prisma.Decimal(r1.body?.data?.consumption).equals(new Prisma.Decimal('80')), 'MTR-3: Reading created with consumption=80 & verified photo');
    const readingId = r1.body?.data?.id;

    // Reject -> Resubmit -> Approve
    const rRej = await callApi({
      method: 'POST',
      path: `/meters/readings/${readingId}/reject`,
      token: acct.token,
      body: { rejectionReason: 'Ảnh mờ cần đọc lại' },
    });
    assert(rRej.statusCode === 200 && rRej.body?.data?.status === UtilityReadingStatus.REJECTED, 'MTR-4: Reading rejected');

    const rResub = await callApi({
      method: 'POST',
      path: '/meters/readings',
      token: tech1.token,
      body: { meterId, period: '2029-03', initialReading: 100, currentReading: 200, photoMediaAssetId: mediaOk.id },
    });
    assert(
      rResub.statusCode === 200 &&
        rResub.body?.data?.status === UtilityReadingStatus.PENDING_APPROVAL &&
        new Prisma.Decimal(rResub.body?.data?.consumption).equals(new Prisma.Decimal('100')),
      'MTR-5: Rejected reading resubmitted cleanly (consumption=100)'
    );

    const rApp = await callApi({
      method: 'POST',
      path: `/meters/readings/${readingId}/approve`,
      token: acct.token,
    });
    assert(rApp.statusCode === 200 && rApp.body?.data?.status === UtilityReadingStatus.APPROVED, 'MTR-6: Reading approved');

    // Resident isolation on /api/meters
    const resMeters = await callApi({ method: 'GET', path: '/meters', token: res1.token });
    assert(
      resMeters.statusCode === 200 && resMeters.body?.data?.every((m: any) => m.roomId === roomOcc.id),
      'MTR-7: Resident only sees meters for own room'
    );

    // Batch monthly billing preview + execute
    const batchPrev = await callApi({
      method: 'POST',
      path: '/invoices/batch-monthly/preview',
      token: acct.token,
      body: { month: '2029-03' },
    });
    assert(batchPrev.statusCode === 200 && batchPrev.body?.data?.eligibleCount >= 1, 'BAT-1: Batch preview identifies OCCUPIED room');

    const batchExec = await callApi({
      method: 'POST',
      path: '/invoices/batch-monthly/execute',
      token: acct.token,
      body: { month: '2029-03' },
    });
    assert(batchExec.statusCode === 200 && batchExec.body?.data?.createdCount >= 1, 'BAT-2: Batch execute creates DRAFT invoices');

    const batchInv = await prisma.invoice.findUnique({ where: { billingCycleKey: `room_${roomOcc.id}_2029-03` } });
    if (batchInv) {
      createdIds.invoices.push(batchInv.id);
      tracker.trackInvoice(batchInv.id);
    }
    const vacInv = await prisma.invoice.findUnique({ where: { billingCycleKey: `room_${roomVac.id}_2029-03` } });
    assert(
      Boolean(batchInv) &&
        batchInv.workflowStatus === InvoiceWorkflowStatus.DRAFT &&
        new Prisma.Decimal(batchInv.managementFee).equals(new Prisma.Decimal('1200000')) &&
        new Prisma.Decimal(batchInv.electricFee).equals(new Prisma.Decimal('300000')) &&
        !vacInv,
      'BAT-3: Batch uses active tariffs (80*15k=1.2M) + APPROVED reading (100*3k=300k) & skips VACANT room'
    );

    // ---------------------------------------------------------------------
    // 6. BUDGETS, EXPENSES, ACCOUNTING PERIODS, VIETQR & DEBT AGING PII
    // ---------------------------------------------------------------------
    console.log('\n6. Budgets, Expenses, Accounting Periods, VietQR & Debt Aging:');
    const budRes = await callApi({
      method: 'POST',
      path: '/finance/budgets',
      token: acct.token,
      body: { fiscalYear: 2029, period: '2029-04', category: `BAO_TRI_${RUN}`, allocatedAmount: 10000000 },
    });
    const budId = budRes.body?.data?.id;
    createdIds.budgets.push(budId);
    await callApi({ method: 'POST', path: `/finance/budgets/${budId}/submit`, token: acct.token });
    const budApp = await callApi({ method: 'POST', path: `/finance/budgets/${budId}/approve`, token: admin2.token });
    assert(budApp.statusCode === 200 && budApp.body?.data?.status === 'APPROVED', 'BUD-1: Budget approved by independent ADMIN');

    const expRes = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: acct.token,
      body: { period: '2029-04', category: `BAO_TRI_${RUN}`, description: 'Bảo trì máy bơm tháng 4', amount: 6000000 },
    });
    const expId = expRes.body?.data?.id;
    createdIds.expenses.push(expId);
    await callApi({ method: 'POST', path: `/finance/expenses/${expId}/submit`, token: acct.token });

    const expNoFinBlocked = await callApi({ method: 'POST', path: `/finance/expenses/${expId}/approve`, token: adminNoFinApprove.token });
    assert(expNoFinBlocked.statusCode === 403, 'EXP-1: Expense > expenseAdminMax blocked for caller without finance.approve (403)');

    const expAdminOk = await callApi({ method: 'POST', path: `/finance/expenses/${expId}/approve`, token: admin2.token });
    assert(expAdminOk.statusCode === 200 && expAdminOk.body?.data?.status === 'APPROVED', 'EXP-2: Expense approved by independent ADMIN with finance.approve');

    const expPay = await callApi({
      method: 'POST',
      path: `/finance/expenses/${expId}/pay`,
      token: acct2.token,
      body: { referenceNumber: `UNC-${RUN}` },
    });
    assert(expPay.statusCode === 200 && expPay.body?.data?.status === 'PAID', 'EXP-3: Expense paid via expenses.pay');

    // Accounting period lock & reopen
    createdIds.periods.push('2029-04');
    const lockRes = await callApi({
      method: 'POST',
      path: '/finance/periods/2029-04/lock',
      token: acct.token,
      body: { reason: 'Chốt sổ cuối tháng' },
    });
    assert(lockRes.statusCode === 200 && lockRes.body?.data?.status === 'LOCKED', 'PER-1: Period 2029-04 locked');

    const writeLocked = await callApi({
      method: 'POST',
      path: '/finance/expenses',
      token: acct.token,
      body: { period: '2029-04', category: 'OTHER', description: 'Ghi vào kỳ đã khóa', amount: 100000 },
    });
    assert(writeLocked.statusCode === 409, 'PER-2: Writing expense in LOCKED period blocked (409)');

    const reopenOk = await callApi({
      method: 'POST',
      path: '/finance/periods/2029-04/reopen',
      token: admin.token,
      body: { reason: 'Bổ sung chứng từ điều chỉnh hợp lệ' },
    });
    assert(reopenOk.statusCode === 200 && reopenOk.body?.data?.status === 'OPEN', 'PER-3: Period reopened by different user with accounting_periods.reopen');

    // VietQR dynamic + fractional VND check
    const qrRes = await callApi({ method: 'GET', path: `/invoices/${invId}/vietqr`, token: res1.token });
    assert(
      qrRes.statusCode === 200 &&
        qrRes.body?.data?.bankId === 'VCB' &&
        qrRes.body?.data?.accountNo === '0011009988776' &&
        qrRes.body?.data?.accountName === 'BQL TEST P4',
      'QR-1: VietQR reads dynamic BuildingConfig bank details'
    );

    const fracInv = await prisma.invoice.create({
      data: {
        roomId: roomOcc.id,
        month: '2029-05',
        invoiceKind: InvoiceKind.MONTHLY,
        workflowStatus: InvoiceWorkflowStatus.ISSUED,
        billingCycleKey: `room_${roomOcc.id}_2029-05`,
        managementFee: new Prisma.Decimal('100000.50'),
        totalAmount: new Prisma.Decimal('100000.50'),
        paidAmount: new Prisma.Decimal('0.00'),
        status: InvoiceStatus.UNPAID,
      },
    });
    createdIds.invoices.push(fracInv.id);
    tracker.trackInvoice(fracInv.id);
    const fracQr = await callApi({ method: 'GET', path: `/invoices/${fracInv.id}/vietqr`, token: res1.token });
    assert(fracQr.statusCode === 409, 'QR-2: VietQR rejects fractional VND (409)');

    // Debt aging PII gating
    const debtAcct = await callApi({ method: 'GET', path: '/finance/debt', token: acct.token });
    const debtAdmin = await callApi({ method: 'GET', path: '/finance/debt', token: admin.token });
    const itemAcct = debtAcct.body?.data?.items?.find((i: any) => i.invoiceId === invId);
    const itemAdmin = debtAdmin.body?.data?.items?.find((i: any) => i.invoiceId === invId);
    assert(
      debtAcct.statusCode === 200 && itemAcct?.resident && itemAcct.resident.phone === undefined,
      'DEBT-1: Accounting without residents.view_contact does NOT receive resident phone'
    );
    assert(
      debtAdmin.statusCode === 200 && itemAdmin?.resident?.phone === '0901112233',
      'DEBT-2: Admin with residents.view_contact receives resident phone'
    );

    const sumRes = await callApi({ method: 'GET', path: '/finance/summary?period=2029-01', token: admin2.token });
    assert(sumRes.statusCode === 200 && Number(sumRes.body?.data?.totalReceivable) > 0, 'SUM-1: GET /finance/summary returns KPIs');
  } finally {
    server.close();
    // Explicit strict FK-order cleanup for new Prompt 4 tables
    try {
      const batchInvoices = await prisma.invoice.findMany({
        where: { month: '2029-03' },
        select: { id: true },
      });
      const allInvIds = Array.from(new Set([...createdIds.invoices, ...batchInvoices.map((i: any) => i.id)]));
      if (allInvIds.length > 0) {
        await prisma.paymentReversal.deleteMany({
          where: { payment: { invoiceId: { in: allInvIds } } },
        });
        await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: { in: allInvIds } } });
        await prisma.invoiceAdjustment.deleteMany({ where: { invoiceId: { in: allInvIds } } });
        await prisma.payment.deleteMany({ where: { invoiceId: { in: allInvIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: allInvIds } } });
      }
      if (createdIds.meters.length > 0) {
        await prisma.utilityReading.deleteMany({ where: { meterId: { in: createdIds.meters } } });
        await prisma.utilityMeter.deleteMany({ where: { id: { in: createdIds.meters } } });
      }
      if (createdIds.mediaAssets.length > 0) {
        await prisma.mediaAsset.deleteMany({ where: { id: { in: createdIds.mediaAssets } } });
      }
      if (createdIds.expenses.length > 0) {
        await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdIds.expenses } } });
      }
      if (createdIds.budgets.length > 0) {
        await prisma.budget.deleteMany({ where: { id: { in: createdIds.budgets } } });
      }
      if (createdIds.tariffs.length > 0) {
        await prisma.feeTariff.deleteMany({ where: { id: { in: createdIds.tariffs } } });
      }
      if (createdIds.periods.length > 0) {
        await prisma.accountingPeriod.deleteMany({ where: { period: { in: createdIds.periods } } });
      }
      if (createdIds.tickets.length > 0) {
        await prisma.ticketQuoteLine.deleteMany({
          where: { quote: { ticketId: { in: createdIds.tickets } } },
        });
        await prisma.ticketQuote.deleteMany({ where: { ticketId: { in: createdIds.tickets } } });
        await prisma.ticketHistory.deleteMany({ where: { ticketId: { in: createdIds.tickets } } });
        await prisma.ticket.deleteMany({ where: { id: { in: createdIds.tickets } } });
      }
      if (origConfig) {
        await prisma.buildingConfig.update({
          where: { id: 1 },
          data: {
            allowPartialPayment: origConfig.allowPartialPayment,
            allowBillingNonOccupiedRooms: origConfig.allowBillingNonOccupiedRooms,
            bankId: origConfig.bankId,
            bankAccountNo: origConfig.bankAccountNo,
            bankAccountName: origConfig.bankAccountName,
            approvalThresholds: origConfig.approvalThresholds ?? undefined,
          },
        });
      }
    } catch (cleanErr: any) {
      console.error('[Finance Integration Cleanup Warning]:', cleanErr?.message || cleanErr);
    }
  }

  console.log(`\n📊 TỔNG KẾT SUITE 11/11 (FINANCE): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
