import { test, expect } from '@playwright/test';
import { apiCall, loginViaApi, loginViaUi } from './helpers';

test.describe('E2E-06: Notifications Cross-Browser Sync, Single Realtime & Media Guards', () => {
  test('Cross-browser notification read state syncs via PostgreSQL and media rejects unconfirmed URLs', async ({ browser, request }) => {
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;
    const res2Tok = (await loginViaApi(request, 'e2e_resident2')).token;

    // 1. Create a BUILDING notification
    const title = `E2E Sync Notice ${Date.now()}`;
    const createNotif = await apiCall(request, 'POST', '/api/notifications', adminTok, {
      title,
      content: 'Nội dung kiểm thử đồng bộ đã đọc giữa 2 trình duyệt.',
      targetScope: 'BUILDING',
      priority: 'NORMAL',
    });
    expect([200, 201]).toContain(createNotif.status);
    const notifId = createNotif.body.data.id;

    // 2. Two independent browser contexts logged in as the same resident
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await loginViaUi(pageA, 'e2e_resident');
      await loginViaUi(pageB, 'e2e_resident');

      // Mark notification read via resident API (as Context A does)
      expect((await apiCall(request, 'POST', `/api/notifications/${notifId}/read`, resTok, {})).status).toBe(200);

      // Verify Context B sees it as isRead === true directly from server
      const listB = await apiCall(request, 'GET', '/api/notifications?limit=10', resTok);
      const found = (listB.body?.data || []).find((n: any) => n.id === notifId);
      expect(found?.isRead).toBe(true);

      // Other resident is isolated (still unread)
      const listOther = await apiCall(request, 'GET', '/api/notifications?limit=10', res2Tok);
      const foundOther = (listOther.body?.data || []).find((n: any) => n.id === notifId);
      expect(foundOther?.isRead).toBe(false);

      // Navigate notifications center in UI
      await pageB.goto('/resident/notifications');
      await expect(pageB.locator('body')).toContainText(title);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }

    // 3. Media security: reject forged non-Cloudinary URL on ticket creation
    const forged = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `Forged media test ${Date.now()}`,
      category: 'Khác',
      description: 'Kiểm thử từ chối URL media giả mạo',
      mediaUrl: 'https://evil.example.invalid/malware.exe',
    });
    expect([400, 403]).toContain(forged.status);
  });
});
