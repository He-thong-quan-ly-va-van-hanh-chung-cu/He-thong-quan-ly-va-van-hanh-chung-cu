import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { apiCall, hydrateUiSession, loginViaApi } from './helpers';

function offsetPeriodUtc(monthDelta: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthDelta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function resolveWorkerDatabaseUrl(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL;
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.POSTGRES_APP_PASSWORD) {
    const port = process.env.POSTGRES_PORT || '5432';
    return `postgresql://test_app_user:${process.env.POSTGRES_APP_PASSWORD}@127.0.0.1:${port}/apartment_test?schema=public`;
  }
  throw new Error('E2E_DATABASE_URL or POSTGRES_APP_PASSWORD is required to run report-export-worker in E2E-08.');
}

function runExportWorker() {
  const backendDir = path.resolve(__dirname, '../../backend');
  const scriptPath = path.resolve(backendDir, 'dist/jobs/report-export-worker.job.js');
  const out = execFileSync(process.execPath, [scriptPath, '--max-batch', '20', '--timeout-ms', '30000'], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: resolveWorkerDatabaseUrl(),
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  return out;
}

test.describe('E2E-08: Phase 4 Real Business Workflows (Meters, InvoiceAdjustment, PaymentReversal & Export Jobs)', () => {
  test('Resident meters populated vs empty, cross-apartment isolation & period filter', async ({ page, request }) => {
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const techTok = (await loginViaApi(request, 'e2e_tech')).token;
    const res1Tok = (await loginViaApi(request, 'e2e_resident')).token;
    const res2Tok = (await loginViaApi(request, 'e2e_resident2')).token;

    const prevPeriod = offsetPeriodUtc(-1);
    const currPeriod = offsetPeriodUtc(0);

    // Lookup room IDs for E2E-A101 and E2E-A201
    const roomsRes = await apiCall(request, 'GET', '/api/rooms?limit=50', adminTok);
    expect(roomsRes.status).toBe(200);
    const rooms = roomsRes.body?.data || [];
    const roomA101 = rooms.find((r: any) => r.roomNumber === 'E2E-A101');
    const roomA201 = rooms.find((r: any) => r.roomNumber === 'E2E-A201');
    expect(roomA101).toBeTruthy();
    expect(roomA201).toBeTruthy();

    const ensureMeter = async (meterSerial: string, type: 'ELECTRIC' | 'WATER', roomId: number) => {
      const created = await apiCall(request, 'POST', '/api/meters', adminTok, {
        meterSerial,
        type,
        roomId,
        unit: type === 'ELECTRIC' ? 'kWh' : 'm3',
      });
      if (created.status === 201) return created.body.data.id as number;
      expect(created.status).toBe(409);
      const list = await apiCall(request, 'GET', `/api/meters?roomId=${roomId}`, adminTok);
      const found = (list.body?.data || []).find((m: any) => m.meterSerial === meterSerial);
      expect(found, `Expected meter ${meterSerial}`).toBeTruthy();
      return found.id as number;
    };

    const elcA101Id = await ensureMeter('E2E-ELC-A101', 'ELECTRIC', roomA101.id);
    const wtrA101Id = await ensureMeter('E2E-WTR-A101', 'WATER', roomA101.id);
    await ensureMeter('E2E-ELC-A201', 'ELECTRIC', roomA201.id);

    const ensureApprovedReading = async (meterId: number, period: string, initialReading: number, currentReading: number) => {
      const rec = await apiCall(request, 'POST', '/api/meters/readings', techTok, {
        meterId,
        period,
        initialReading,
        currentReading,
        note: `E2E reading ${period}`,
      });
      if (rec.status === 201) {
        const readingId = rec.body.data.id;
        // Maker-Checker: tech cannot self-approve
        expect((await apiCall(request, 'POST', `/api/meters/readings/${readingId}/approve`, techTok, {})).status).toBe(403);
        const app = await apiCall(request, 'POST', `/api/meters/readings/${readingId}/approve`, adminTok, {});
        expect(app.status).toBe(200);
        return;
      }
      expect(rec.status).toBe(409);
    };

    await ensureApprovedReading(elcA101Id, prevPeriod, 1000, 1180);
    await ensureApprovedReading(elcA101Id, currPeriod, 1180, 1395);
    await ensureApprovedReading(wtrA101Id, prevPeriod, 50, 62);
    await ensureApprovedReading(wtrA101Id, currPeriod, 62, 77);

    // Cross-apartment isolation via API
    const r1Meters = await apiCall(request, 'GET', '/api/meters', res1Tok);
    expect(r1Meters.status).toBe(200);
    const r1Serials = (r1Meters.body?.data || []).map((m: any) => m.meterSerial);
    expect(r1Serials).toContain('E2E-ELC-A101');
    expect(r1Serials).toContain('E2E-WTR-A101');
    expect(r1Serials).not.toContain('E2E-ELC-A201');

    const r1Readings = await apiCall(request, 'GET', '/api/meters/readings', res1Tok);
    expect(r1Readings.status).toBe(200);
    const r1ReadingSerials = (r1Readings.body?.data || []).map((r: any) => r.meter?.meterSerial);
    expect(r1ReadingSerials).not.toContain('E2E-ELC-A201');

    // UI: e2e_resident sees populated readings & period filter works
    await hydrateUiSession(page, request, 'e2e_resident', '/resident/meters');
    await expect(page.locator('body')).toContainText('E2E-ELC-A101');
    await expect(page.locator('body')).toContainText('E2E-WTR-A101');
    await expect(page.locator('body')).toContainText(prevPeriod);
    await expect(page.locator('body')).toContainText(currPeriod);

    await page.locator('#meter-period-input').fill(currPeriod);
    await page.getByRole('button', { name: 'Lọc', exact: true }).click();
    await expect(page.locator('body')).toContainText('Lịch sử ghi chỉ số (2)');
    await expect(page.locator('table')).toContainText(currPeriod);
    await expect(page.locator('table')).not.toContainText(prevPeriod);

    // UI: e2e_resident2 (room A201, meter exists with 0 readings) sees legitimate empty state
    const r2Meters = await apiCall(request, 'GET', '/api/meters', res2Tok);
    expect(r2Meters.status).toBe(200);
    expect((r2Meters.body?.data || []).map((m: any) => m.meterSerial)).toEqual(['E2E-ELC-A201']);

    await hydrateUiSession(page, request, 'e2e_resident2', '/resident/meters');
    await expect(page.locator('body')).toContainText('E2E-ELC-A201');
    await expect(page.locator('body')).toContainText('Chưa có lịch sử ghi chỉ số');
  });

  test('ADMIN InvoiceAdjustment (DEBIT/CREDIT) & PaymentReversal with Maker-Checker, RBAC & AuditLog', async ({ page, request }) => {
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;
    const admin2Tok = (await loginViaApi(request, 'e2e_admin2')).token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;

    // Create a unique billing period inside a realistic year for isolated invoice test if curr month already exists
    const roomsRes = await apiCall(request, 'GET', '/api/rooms?limit=50', adminTok);
    const roomA101 = (roomsRes.body?.data || []).find((r: any) => r.roomNumber === 'E2E-A101');
    expect(roomA101).toBeTruthy();

    let invoiceId: number | null = null;
    for (const delta of [0, -1, -2, -3]) {
      const targetMonth = offsetPeriodUtc(delta);
      const invRes = await apiCall(request, 'POST', '/api/invoices', accTok, {
        roomId: roomA101.id,
        month: targetMonth,
        managementFee: 2000000,
      });
      if (invRes.status === 201) {
        invoiceId = invRes.body.data.id;
        break;
      }
    }
    expect(invoiceId, 'Expected a freshly created invoice for E2E-A101').toBeTruthy();

    // Submit & ADMIN approve (2M <= invoiceBqtAbove 20M)
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/submit`, accTok, {})).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/approve`, adminTok, {})).status).toBe(200);

    // Create DEBIT (6M > adjustmentBqtAbove 5M) and CREDIT (500k) adjustments
    const debitRes = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/adjustments`, accTok, {
      adjustmentType: 'DEBIT',
      amount: 6000000,
      reason: 'E2E dieu chinh tang phu phi bao tri dac biet',
    });
    expect(debitRes.status).toBe(201);
    const debitId = debitRes.body.data.id;

    const creditRes = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/adjustments`, accTok, {
      adjustmentType: 'CREDIT',
      amount: 500000,
      reason: 'E2E dieu chinh giam ho tro cu dan',
    });
    expect(creditRes.status).toBe(201);
    const creditId = creditRes.body.data.id;

    // Maker-Checker & RBAC enforcement
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/adjustments/${debitId}/approve`, accTok, {})).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/adjustments/${debitId}/approve`, resTok, {})).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/bqt/approvals/expenses/1/approve`, admin2Tok, {})).status).toBe(410);

    // UI: Independent ADMIN approves DEBIT via ConfirmDialog & rejects CREDIT via ActionPromptModal on /finance
    await hydrateUiSession(page, request, 'e2e_admin2', '/finance');
    await page.getByRole('tab', { name: /Điều chỉnh hóa đơn/i }).click();
    await expect(page.locator('table')).toContainText('E2E dieu chinh tang phu phi bao tri dac biet');
    await expect(page.locator('table')).toContainText('E2E dieu chinh giam ho tro cu dan');

    const debitRow = page.locator('tr', { hasText: 'E2E dieu chinh tang phu phi bao tri dac biet' });
    await debitRow.getByRole('button', { name: 'Phê duyệt' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận phê duyệt' }).click();
    await expect(page.locator('body')).toContainText(`Đã phê duyệt điều chỉnh hóa đơn #${debitId}`);

    const creditRow = page.locator('tr', { hasText: 'E2E dieu chinh giam ho tro cu dan' });
    await creditRow.getByRole('button', { name: 'Từ chối' }).click();
    await page.getByRole('dialog').locator('textarea').fill('E2E tu choi vi thieu bien ban xac nhan');
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận từ chối' }).click();
    await expect(page.locator('body')).toContainText(`Đã từ chối điều chỉnh hóa đơn #${creditId}`);

    // Verify decision states & rejection reason persisted via API
    const adjListRes = await apiCall(request, 'GET', `/api/invoices/${invoiceId}`, admin2Tok);
    expect(adjListRes.status).toBe(200);
    const adjJson = JSON.stringify(adjListRes.body?.data?.adjustments || []);
    expect(adjJson).toContain('POSTED');
    expect(adjJson).toContain('REJECTED');
    expect(adjJson).toContain('E2E tu choi vi thieu bien ban xac nhan');

    // Verify PaymentReversal workflow on a partial payment (total is now 8,000,000 VND)
    const payRes = await apiCall(request, 'PUT', `/api/invoices/${invoiceId}/status`, accTok, {
      paidAmount: 2000000,
      paymentMethod: 'BANK_TRANSFER',
      transactionCode: `E2E-TX-${Date.now()}`,
      note: 'E2E partial payment for reversal test',
    });
    expect(payRes.status).toBe(200);
    const paymentId = payRes.body?.data?.payments?.[0]?.id;
    expect(paymentId).toBeTruthy();

    const rev1Res = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals`, accTok, {
      amount: 1000000,
      reason: 'E2E dao giao dich ghi nhan nham lan 1',
    });
    expect(rev1Res.status).toBe(201);
    const rev1Id = rev1Res.body.data.id;

    const rev2Res = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals`, accTok, {
      amount: 500000,
      reason: 'E2E dao giao dich se bi tu choi',
    });
    expect(rev2Res.status).toBe(201);
    const rev2Id = rev2Res.body.data.id;

    // Maker-Checker & RBAC for PaymentReversal
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals/${rev1Id}/approve`, accTok, {})).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals/${rev1Id}/approve`, resTok, {})).status).toBe(403);

    // Independent ADMIN approves rev1 and rejects rev2
    const rev1App = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals/${rev1Id}/approve`, admin2Tok, {});
    expect(rev1App.status).toBe(200);
    expect(Number(rev1App.body?.data?.invoice?.paidAmount)).toBe(1000000);
    expect(rev1App.body?.data?.invoice?.status).toBe('PARTIALLY_PAID');

    const rev2Rej = await apiCall(request, 'POST', `/api/invoices/${invoiceId}/payments/${paymentId}/reversals/${rev2Id}/reject`, admin2Tok, {
      reason: 'E2E giao dich goc hop le khong dao',
    });
    expect(rev2Rej.status).toBe(200);
    expect(rev2Rej.body?.data?.status).toBe('REJECTED');

    // AuditLog verification
    const auditPosted = await apiCall(request, 'GET', '/api/admin/audit-logs?action=PAYMENT_REVERSAL_POSTED', adminTok);
    expect(auditPosted.status).toBe(200);
    expect(JSON.stringify(auditPosted.body)).toContain('PAYMENT_REVERSAL_POSTED');

    const auditRejected = await apiCall(request, 'GET', '/api/admin/audit-logs?action=PAYMENT_REVERSAL_REJECTED', adminTok);
    expect(auditRejected.status).toBe(200);
    expect(JSON.stringify(auditRejected.body)).toContain('PAYMENT_REVERSAL_REJECTED');
  });

  test('Async ReportExportJob worker COMPLETED/FAILED states & cross-user download authorization', async ({ page, request }) => {
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const admin2Tok = (await loginViaApi(request, 'e2e_admin2')).token;
    const accSession = await loginViaApi(request, 'e2e_accounting');
    const accTok = accSession.token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;

    // 1. ADMIN2 creates async export job -> worker processes to COMPLETED
    const asyncJobRes = await apiCall(request, 'POST', '/api/reports/export', admin2Tok, {
      reportType: 'financial',
      format: 'xlsx',
      mode: 'async',
      filters: { period: offsetPeriodUtc(0) },
    });
    expect(asyncJobRes.status).toBe(202);
    const completedJobCode = asyncJobRes.body?.data?.jobCode;
    expect(completedJobCode).toBeTruthy();
    expect(asyncJobRes.body?.data?.status).toBe('PENDING');

    runExportWorker();

    const completedJobDetail = await apiCall(request, 'GET', `/api/reports/export/jobs/${completedJobCode}`, admin2Tok);
    expect(completedJobDetail.status).toBe(200);
    expect(completedJobDetail.body?.data?.status).toBe('COMPLETED');

    // Cross-user download authorization checks
    const adm2Dl = await request.get(`${process.env.E2E_API_URL || 'http://127.0.0.1:5055'}/api/reports/export/jobs/${completedJobCode}/download`, {
      headers: { Authorization: `Bearer ${admin2Tok}` },
    });
    expect(adm2Dl.status()).toBe(200);
    expect((await adm2Dl.body()).byteLength).toBeGreaterThan(0);

    expect((await apiCall(request, 'GET', `/api/reports/export/jobs/${completedJobCode}`, accTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', `/api/reports/export/jobs/${completedJobCode}/download`, accTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', `/api/reports/export/jobs/${completedJobCode}/download`, resTok)).status).toBe(403);

    // UI check for COMPLETED job
    await hydrateUiSession(page, request, 'e2e_admin2', '/reports');
    await expect(page.locator('body')).toContainText(completedJobCode);
    await expect(page.locator('tr', { hasText: completedJobCode })).toContainText(/Hoàn tất|Hoàn thành|COMPLETED/i);

    // 2. Genuine FAILED job: accounting creates async job, ADMIN temporarily revokes reports.financial.export
    const failJobRes = await apiCall(request, 'POST', '/api/reports/export', accTok, {
      reportType: 'financial',
      format: 'csv',
      mode: 'async',
      filters: { period: offsetPeriodUtc(0) },
    });
    expect(failJobRes.status).toBe(202);
    const failedJobCode = failJobRes.body?.data?.jobCode;
    expect(failedJobCode).toBeTruthy();

    const revokeOv = await apiCall(request, 'POST', `/api/admin/rbac/users/${accSession.user.id}/overrides`, adminTok, {
      permissionKey: 'reports.financial.export',
      effect: 'REVOKE',
      reason: 'E2E test export worker PERMISSION_REVOKED failure state',
    });
    expect([200, 201]).toContain(revokeOv.status);
    try {
      runExportWorker();
    } finally {
      const ovId = revokeOv.body?.data?.override?.id ?? revokeOv.body?.data?.id;
      if (ovId) {
        await apiCall(request, 'DELETE', `/api/admin/rbac/users/${accSession.user.id}/overrides/${ovId}`, adminTok);
      }
    }

    const failedJobDetail = await apiCall(request, 'GET', `/api/reports/export/jobs/${failedJobCode}`, accTok);
    expect(failedJobDetail.status).toBe(200);
    expect(failedJobDetail.body?.data?.status).toBe('FAILED');
    expect(failedJobDetail.body?.data?.errorMessage).toContain('PERMISSION_REVOKED');

    // Downloading a FAILED job returns 409 Conflict
    expect((await apiCall(request, 'GET', `/api/reports/export/jobs/${failedJobCode}/download`, accTok)).status).toBe(409);

    // UI check for FAILED job + sanitized error message
    await hydrateUiSession(page, request, 'e2e_accounting', '/reports');
    const failedRow = page.locator('tr', { hasText: failedJobCode });
    await expect(failedRow).toContainText(/Thất bại|FAILED/i);
    await expect(failedRow).toContainText('PERMISSION_REVOKED');
  });
});
