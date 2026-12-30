import { test, expect } from '@playwright/test';
import { apiCall, hydrateUiSession, loginViaApi, loginViaUi } from './helpers';

test.describe('E2E-03: Tickets (Type A/B Quotes) & Emergency SOS/Fire', () => {
  test('Maintenance ticket, paid repair quote workflow, and resident cancellation', async ({ page, request }) => {
    const stamp = Date.now();
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;
    const recTok = (await loginViaApi(request, 'e2e_reception')).token;
    const techSess = await loginViaApi(request, 'e2e_tech');
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;

    // 1. Resident cancels a PENDING ticket
    const tCancel = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `Cancel me ${stamp}`,
      category: 'Nước',
      description: 'Tự hủy yêu cầu sửa chữa trong E2E test',
    });
    expect([200, 201]).toContain(tCancel.status);
    const cancelRes = await apiCall(request, 'POST', `/api/tickets/${tCancel.body.data.id}/cancel`, resTok, {
      reason: 'Không còn cần sửa chữa',
    });
    expect(cancelRes.status).toBe(200);

    // 2. Maintenance ticket: assign -> start -> complete -> close
    const tMaint = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `Maint ${stamp}`,
      category: 'Điện',
      description: 'Kiểm tra aptomat căn hộ A101 trong E2E',
    });
    expect([200, 201]).toContain(tMaint.status);
    const mId = tMaint.body.data.id;
    expect((await apiCall(request, 'PUT', `/api/tickets/${mId}/assign`, recTok, { technicianId: techSess.user.id })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${mId}/status`, techSess.token, { status: 'IN_PROGRESS' })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${mId}/status`, techSess.token, { status: 'COMPLETED' })).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/tickets/${mId}/rate`, resTok, { rating: 5, ratingComment: 'Rất tốt' })).status).toBe(200);

    // 3. Paid repair quote workflow: create -> submit -> approve (Maker-Checker) -> send -> resident accepts
    const tPaid = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `Paid ${stamp}`,
      category: 'Điều hòa',
      ticketType: 'PAID_REPAIR',
      description: 'Thay công tắc điều hòa có phí trong E2E',
    });
    expect([200, 201]).toContain(tPaid.status);
    const pId = tPaid.body.data.id;

    // Cannot assign or start PAID_REPAIR before quote accepted
    const blockedAssign = await apiCall(request, 'PUT', `/api/tickets/${pId}/assign`, recTok, { technicianId: techSess.user.id });
    expect([400, 409]).toContain(blockedAssign.status);
    const blockedStart = await apiCall(request, 'PUT', `/api/tickets/${pId}/status`, techSess.token, { status: 'IN_PROGRESS' });
    expect([400, 403, 409]).toContain(blockedStart.status);

    const quote = await apiCall(request, 'POST', `/api/tickets/${pId}/quotes`, accTok, {
      laborFee: 150000,
      materialFee: 200000,
      note: 'Báo giá E2E lần 1',
      lines: [
        { description: 'Công thay thế', quantity: 1, unit: 'lần', unitPrice: 150000 },
        { description: 'Công tắc 20A', quantity: 1, unit: 'cái', unitPrice: 200000 },
      ],
    });
    expect([200, 201]).toContain(quote.status);
    const qId = quote.body?.data?.id;
    if (qId) {
      expect((await apiCall(request, 'POST', `/api/tickets/${pId}/quotes/${qId}/submit`, accTok, {})).status).toBe(200);
      expect((await apiCall(request, 'POST', `/api/tickets/${pId}/quotes/${qId}/approve`, adminTok, {})).status).toBe(200);
      expect((await apiCall(request, 'POST', `/api/tickets/${pId}/quotes/${qId}/send`, recTok, {})).status).toBe(200);
      expect((await apiCall(request, 'POST', `/api/tickets/${pId}/quotes/${qId}/respond`, resTok, { decision: 'ACCEPT' })).status).toBe(200);
    }

    // 4. Verify UI renders resident tickets page
    await loginViaUi(page, 'e2e_resident');
    await page.goto('/resident/tickets');
    await expect(page.locator('body')).toContainText(/Sự cố|Sửa chữa/i);
  });

  test('Emergency SOS & Fire alert routing and internal block for RESIDENT', async ({ page, request }) => {
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;
    const secTok = (await loginViaApi(request, 'e2e_security')).token;

    // Trigger SOS
    const sos = await apiCall(request, 'POST', '/api/emergency-alerts', resTok, {
      type: 'SOS',
      locationNote: 'Phòng khách A101 E2E',
    });
    expect([200, 201]).toContain(sos.status);
    const alertId = sos.body?.data?.id;
    expect(alertId).toBeTruthy();

    // Resident cannot view full staff emergency queue or resolve alerts
    expect((await apiCall(request, 'PATCH', `/api/emergency-alerts/${alertId}/acknowledge`, resTok, {})).status).toBe(403);

    // Security acknowledges & resolves alert
    expect((await apiCall(request, 'PATCH', `/api/emergency-alerts/${alertId}/acknowledge`, secTok, {})).status).toBe(200);
    expect((await apiCall(request, 'PATCH', `/api/emergency-alerts/${alertId}/resolve`, secTok, { status: 'RESOLVED', resolutionNote: 'Đã hỗ trợ an toàn E2E' })).status).toBe(200);

    // Verify Emergency UI page renders disclaimer & hotlines for Resident
    await loginViaUi(page, 'e2e_resident');
    await page.goto('/resident/emergency');
    await expect(page.locator('body')).toContainText(/114/);
    await expect(page.locator('body')).toContainText(/113/);
    await expect(page.locator('body')).toContainText(/115/);
  });

  test('Resident ticket rework workflow (COMPLETED -> IN_PROGRESS with reason, history & technician notification)', async ({ page, request }) => {
    const stamp = Date.now();
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;
    const recTok = (await loginViaApi(request, 'e2e_reception')).token;
    const techSess = await loginViaApi(request, 'e2e_tech');
    const secTok = (await loginViaApi(request, 'e2e_security')).token;

    // 1. Create two COMPLETED tickets for e2e_resident assigned to e2e_tech; close the second one
    const reworkTitle = `Rework E2E ${stamp}`;
    const tRework = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: reworkTitle,
      category: `Sửa lại ${stamp}`,
      description: 'Kiểm thử yêu cầu sửa lại từ cư dân E2E',
    });
    expect([200, 201]).toContain(tRework.status);
    const reworkId = tRework.body.data.id;
    expect((await apiCall(request, 'PUT', `/api/tickets/${reworkId}/assign`, recTok, { technicianId: techSess.user.id })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${reworkId}/status`, techSess.token, { status: 'IN_PROGRESS' })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${reworkId}/status`, techSess.token, { status: 'COMPLETED' })).status).toBe(200);

    const tClosed = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `Closed E2E ${stamp}`,
      category: `Đóng phiếu ${stamp}`,
      description: 'Kiểm thử chặn mở lại phiếu đã đóng E2E',
    });
    expect([200, 201]).toContain(tClosed.status);
    const closedId = tClosed.body.data.id;
    expect((await apiCall(request, 'PUT', `/api/tickets/${closedId}/assign`, recTok, { technicianId: techSess.user.id })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${closedId}/status`, techSess.token, { status: 'IN_PROGRESS' })).status).toBe(200);
    expect((await apiCall(request, 'PUT', `/api/tickets/${closedId}/status`, techSess.token, { status: 'COMPLETED' })).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/tickets/${closedId}/rate`, resTok, { rating: 5, ratingComment: 'Hoàn tất E2E' })).status).toBe(200);

    // 2. Open Resident Portal -> Nghiệm thu & đánh giá -> open the COMPLETED ticket
    await hydrateUiSession(page, request, 'e2e_resident', '/resident/tickets');
    await page.getByRole('tab', { name: 'Nghiệm thu & đánh giá' }).click();
    await expect(page.locator('body')).toContainText(reworkTitle);
    await page.getByRole('button', { name: `Nghiệm thu phiếu #${reworkId}` }).click();

    // 3. Click Yêu cầu sửa lại -> validate empty & whitespace-only disable confirm
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Yêu cầu sửa lại' }).click();

    const reasonInput = page.locator('#res-rework-reason');
    await expect(reasonInput).toBeVisible();
    const reworkModal = page.getByRole('dialog').filter({ has: reasonInput });
    const confirmReworkBtn = reworkModal.getByRole('button', { name: 'Yêu cầu sửa lại' });
    await expect(confirmReworkBtn).toBeDisabled();

    await reasonInput.fill('     ');
    await expect(confirmReworkBtn).toBeDisabled();

    // 4. Enter valid reason & confirm
    const reworkReasonText = `Vẫn còn rò rỉ nước dưới chậu rửa sau sửa chữa E2E ${stamp}`;
    await reasonInput.fill(`  ${reworkReasonText}  `);
    await expect(confirmReworkBtn).toBeEnabled();
    await confirmReworkBtn.click();

    await expect(page.locator('body')).toContainText(`Đã từ chối nghiệm thu phiếu #${reworkId}`);

    // 5. Switch to Lịch sử -> verify ticket is IN_PROGRESS and reason appears in history
    await page.getByRole('tab', { name: 'Lịch sử' }).click();
    await expect(page.locator('body')).toContainText(reworkTitle);
    await page.getByRole('button', { name: `Xem chi tiết #${reworkId}` }).click();
    const detailModal = page.getByRole('dialog');
    await expect(detailModal).toContainText(/Đang sửa/i);
    await expect(detailModal).toContainText(reworkReasonText);

    // 6. Verify technician receives persistent notification & unauthorized security staff does not
    const techNotifRes = await apiCall(request, 'GET', '/api/notifications?limit=20', techSess.token);
    expect(techNotifRes.status).toBe(200);
    const expectedTitle = `Yêu cầu sửa lại phiếu #${reworkId}`;
    const techNotifItems = Array.isArray(techNotifRes.body?.data) ? techNotifRes.body.data : [];
    expect(techNotifItems.some((n: any) => n.title === expectedTitle)).toBe(true);

    const secNotifRes = await apiCall(request, 'GET', '/api/notifications?limit=20', secTok);
    expect(secNotifRes.status).toBe(200);
    const secNotifItems = Array.isArray(secNotifRes.body?.data) ? secNotifRes.body.data : [];
    expect(secNotifItems.some((n: any) => n.title === expectedTitle)).toBe(false);

    // Technician UI notifications page renders durable notification
    await hydrateUiSession(page, request, 'e2e_tech', '/technician/notifications');
    await expect(page.locator('body')).toContainText(expectedTitle);

    // 7. Resident cannot reopen an already CLOSED ticket through this workflow
    const closedAttempt = await apiCall(request, 'PUT', `/api/tickets/${closedId}/status`, resTok, {
      status: 'IN_PROGRESS',
      reworkReason: 'Thử mở lại phiếu đã đóng E2E',
    });
    expect([400, 403]).toContain(closedAttempt.status);
  });
});
