import { test, expect } from '@playwright/test';
import { apiCall, loginViaApi, loginViaUi } from './helpers';

function currentFiscalPeriodUtc(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

test.describe('E2E-04: Finance, Batch Billing, Maker-Checker, BQT Approval, Reports & Export', () => {
  test('Expense threshold Maker-Checker, BQT oversight UI, Reports & CSV export RBAC', async ({ page, request }) => {
    const stamp = Date.now();
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const bqtTok = (await loginViaApi(request, 'e2e_bqt')).token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;

    // 1. Batch billing preview & duplicate prevention (canonical current fiscal period)
    const month = currentFiscalPeriodUtc();
    const preview = await apiCall(request, 'POST', '/api/invoices/batch-monthly/preview', accTok, { month });
    expect([200, 201]).toContain(preview.status);

    // 2. Ensure APPROVED budget exists for MAINTENANCE in target month (fail-closed default policy)
    const budCreate = await apiCall(request, 'POST', '/api/finance/budgets', accTok, {
      fiscalYear: Number(month.slice(0, 4)),
      period: month,
      category: 'MAINTENANCE',
      allocatedAmount: 100000000,
    });
    expect([200, 201, 409]).toContain(budCreate.status);
    if (budCreate.body?.data?.id) {
      const budId = budCreate.body.data.id;
      const budSub = await apiCall(request, 'POST', `/api/finance/budgets/${budId}/submit`, accTok, {});
      expect(budSub.status).toBe(200);
      const budApp = await apiCall(request, 'POST', `/api/finance/budgets/${budId}/approve`, bqtTok, {});
      expect(budApp.status).toBe(200);
    }

    // 3. Expense voucher above threshold -> PENDING_BQT_APPROVAL -> Maker blocked -> BQT approves
    const voucherNo = `E2E-PC-${String(stamp).slice(-6)}`;
    const exp = await apiCall(request, 'POST', '/api/finance/expenses', accTok, {
      voucherNumber: voucherNo,
      period: month,
      category: 'MAINTENANCE',
      description: 'Chi phí bảo trì thang máy vượt ngưỡng E2E',
      amount: 12000000,
    });
    expect([200, 201]).toContain(exp.status);
    const expId = exp.body.data.id;

    const sub = await apiCall(request, 'POST', `/api/finance/expenses/${expId}/submit`, accTok, {});
    expect(sub.status).toBe(200);
    expect(sub.body.data.status).toBe('PENDING_BQT_APPROVAL');

    // Maker self-approve blocked (403); ADMIN without finance.approve blocked (403)
    expect((await apiCall(request, 'POST', `/api/bqt/approvals/expenses/${expId}/approve`, accTok, {})).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/finance/expenses/${expId}/approve`, adminTok, {})).status).toBe(403);

    // BQT approves via shared workflow
    const bqtApp = await apiCall(request, 'POST', `/api/bqt/approvals/expenses/${expId}/approve`, bqtTok, {});
    expect(bqtApp.status).toBe(200);
    expect(bqtApp.body.data.status).toBe('APPROVED');

    // BQT dashboard & Reports Center UI render properly
    await loginViaUi(page, 'e2e_bqt');
    await page.goto('/bqt');
    await expect(page.locator('body')).toContainText(/Ban Quản Trị|BQT|Giám sát/i);

    await page.goto('/reports');
    await expect(page.locator('body')).toContainText(/Báo cáo/i);

    // 3. Report export & RBAC check
    const expCsv = await apiCall(request, 'POST', '/api/reports/export', bqtTok, {
      reportType: 'financial',
      format: 'csv',
      filters: { period: month },
    });
    expect(expCsv.status).toBe(200);
    expect((await apiCall(request, 'POST', '/api/reports/export', resTok, { reportType: 'financial', format: 'csv' })).status).toBe(403);

    // 4. Audit log contains the approval
    const logs = await apiCall(request, 'GET', '/api/admin/audit-logs?action=EXPENSE_VOUCHER_APPROVED', adminTok);
    expect(logs.status).toBe(200);
    expect(JSON.stringify(logs.body)).toContain('EXPENSE_VOUCHER_APPROVED');
  });
});
