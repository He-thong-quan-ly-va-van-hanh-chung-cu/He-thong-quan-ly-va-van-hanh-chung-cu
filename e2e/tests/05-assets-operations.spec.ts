import { test, expect } from '@playwright/test';
import { apiCall, loginViaApi, loginViaUi } from './helpers';

test.describe('E2E-05: Assets, Inventory Concurrency, Vendors, Shifts, Checklists, Visitors & SecurityLog', () => {
  test('Inventory atomic decrement prevents negative stock and SecurityLog stays append-only', async ({ page, request }) => {
    const stamp = Date.now();
    const opsTok = (await loginViaApi(request, 'e2e_operations')).token;
    const secTok = (await loginViaApi(request, 'e2e_security')).token;
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;

    // 1. Create inventory item + receipt 10 + concurrent issue 7 & 7 -> only ONE succeeds (no negative stock!)
    const inv = await apiCall(request, 'POST', '/api/inventory/items', opsTok, {
      sku: `E2E-SKU-${String(stamp).slice(-6)}`,
      name: 'Cầu chì E2E',
      category: 'ELECTRICAL',
      unit: 'pcs',
      minimumStock: 2,
    });
    expect([200, 201]).toContain(inv.status);
    const itemId = inv.body.data.id;

    expect((await apiCall(request, 'POST', '/api/inventory/transactions/receipt', opsTok, {
      inventoryItemId: itemId,
      quantity: 10,
      reason: 'Nhập kho E2E',
    })).status).toBe(201);

    const [iss1, iss2] = await Promise.all([
      apiCall(request, 'POST', '/api/inventory/transactions/issue', opsTok, { inventoryItemId: itemId, quantity: 7, reason: 'Xuất đồng thời 1' }),
      apiCall(request, 'POST', '/api/inventory/transactions/issue', opsTok, { inventoryItemId: itemId, quantity: 7, reason: 'Xuất đồng thời 2' }),
    ]);
    const issueStatuses = [iss1.status, iss2.status].sort();
    expect(issueStatuses[0]).toBe(201);
    expect([400, 409]).toContain(issueStatuses[1]);

    // 2. SecurityLog creation + RBAC isolation + no delete endpoint
    const logRes = await apiCall(request, 'POST', '/api/security/logs', secTok, {
      eventType: 'PATROL_CHECKPOINT',
      severity: 'INFO',
      location: 'Sảnh A - E2E',
      description: 'Tuần tra bình thường E2E',
    });
    expect([200, 201]).toContain(logRes.status);
    expect((await apiCall(request, 'GET', '/api/security/logs', accTok)).status).toBe(403);
    const delRes = await apiCall(request, 'DELETE', `/api/security/logs/${logRes.body.data.id}`, secTok);
    expect([403, 404, 405]).toContain(delRes.status);

    // 3. Operations UI pages load cleanly
    await loginViaUi(page, 'e2e_operations');
    await page.goto('/assets');
    await expect(page.locator('body')).toContainText(/Tài sản|Thiết bị/i);
    await page.goto('/operations/shifts');
    await expect(page.locator('body')).toContainText(/Ca trực|Lịch trực/i);
  });
});
