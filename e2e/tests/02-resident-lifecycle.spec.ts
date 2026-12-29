import { test, expect } from '@playwright/test';
import { apiCall, loginViaApi, loginViaUi, requireE2ePassword } from './helpers';

test.describe('E2E-02: Resident Lifecycle (Register -> Approve -> Room -> Household -> Vehicle -> Ticket -> Doc -> Move-out)', () => {
  test('Full resident lifecycle and room occupancy sync', async ({ page, request }) => {
    const stamp = Date.now();
    const username = `e2e_lc_${stamp}`;
    const roomNumber = `E2E-LC-${String(stamp).slice(-5)}`;
    const pw = requireE2ePassword();

    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const recTok = (await loginViaApi(request, 'e2e_reception')).token;

    // 1. Create fresh vacant room via API (RECEPTION)
    const roomRes = await apiCall(request, 'POST', '/api/rooms', recTok, {
      roomNumber,
      floor: 3,
      area: 70,
      type: 'TWO_BEDROOM',
      status: 'VACANT',
    });
    expect([200, 201]).toContain(roomRes.status);
    const roomId = roomRes.body.data.id;

    // 2. Resident self-registers via API (mirrors UI register form)
    const regRes = await apiCall(request, 'POST', '/api/auth/register', undefined, {
      username,
      fullName: 'E2E Lifecycle Resident',
      password: pw,
      confirmPassword: pw,
      email: `${username}@example.invalid`,
    });
    expect([200, 201]).toContain(regRes.status);
    const residentId = regRes.body?.data?.id;
    expect(residentId).toBeTruthy();

    // Unapproved resident cannot login
    expect((await apiCall(request, 'POST', '/api/auth/login', undefined, { username, password: pw })).status).toBe(403);

    // 3. Reception assigns room first, then approves resident
    const assignRes = await apiCall(request, 'PUT', `/api/apartments/residents/${residentId}/room`, recTok, { roomId });
    expect([200, 201]).toContain(assignRes.status);
    const appRes = await apiCall(request, 'PUT', `/api/apartments/residents/${residentId}/approve`, recTok, {});
    expect([200, 201]).toContain(appRes.status);

    // Room status syncs to OCCUPIED
    const roomAfter = await apiCall(request, 'GET', `/api/rooms/${roomId}`, recTok);
    expect(roomAfter.body?.data?.status).toBe('OCCUPIED');

    // 4. Resident logs in via UI and sees resident portal
    await loginViaUi(page, username, pw);
    await expect(page).toHaveURL(/\/resident\//);
    const resTok = (await loginViaApi(request, username, pw)).token;

    // 5. Add household member & approve
    const hh = await apiCall(request, 'POST', '/api/households', resTok, {
      fullName: 'E2E Family Member',
      relationship: 'SPOUSE',
      memberType: 'PERMANENT',
    });
    expect([200, 201]).toContain(hh.status);
    const hhId = hh.body?.data?.id;
    if (hhId) {
      const hhApp = await apiCall(request, 'POST', `/api/households/${hhId}/approve`, recTok, {});
      expect([200, 201]).toContain(hhApp.status);
    }

    // 6. Register & approve vehicle
    const plate = `30E-${String(stamp).slice(-5)}`;
    const veh = await apiCall(request, 'POST', '/api/vehicles', resTok, {
      vehicleType: 'MOTORBIKE',
      licensePlate: plate,
      brand: 'Honda',
    });
    expect([200, 201]).toContain(veh.status);
    const vehId = veh.body?.data?.id;
    if (vehId) {
      expect((await apiCall(request, 'POST', `/api/vehicles/${vehId}/approve`, recTok, {})).status).toBe(200);
    }

    // 7. Resident creates ticket & views public documents page
    const tkt = await apiCall(request, 'POST', '/api/tickets', resTok, {
      title: `E2E ticket ${stamp}`,
      category: 'Điện',
      description: 'Đèn hành lang căn hộ không sáng trong kiểm thử E2E',
    });
    expect([200, 201]).toContain(tkt.status);

    const docsRes = await apiCall(request, 'GET', '/api/documents', resTok);
    expect(docsRes.status).toBe(200);
    const docsList = Array.isArray(docsRes.body?.data?.items)
      ? docsRes.body.data.items
      : Array.isArray(docsRes.body?.data)
        ? docsRes.body.data
        : [];
    const e2eRuleDoc = docsList.find((d: any) => d?.title === 'Noi quy toa nha E2E');
    expect(e2eRuleDoc).toBeTruthy();
    expect(e2eRuleDoc.category).toBe('REGULATIONS');
    expect(e2eRuleDoc.visibility).toBe('RESIDENTS');
    expect(e2eRuleDoc.status).toBe('PUBLISHED');

    await page.goto('/resident/documents');
    await expect(page.locator('body')).toContainText(/Noi quy toa nha E2E|Nội quy|Tài liệu/i);

    await page.goto('/resident/apartment');
    await expect(page.locator('body')).toContainText(roomNumber);

    // 8. Deactivate resident -> room stays OCCUPIED while approved household member remains
    const deact = await apiCall(request, 'PATCH', `/api/admin/users/${residentId}/status`, adminTok, { isActive: false });
    expect(deact.status).toBe(200);
    if (hhId) {
      const roomWhileHh = await apiCall(request, 'GET', `/api/rooms/${roomId}`, recTok);
      expect(roomWhileHh.body?.data?.status).toBe('OCCUPIED');
      // Moving out household member syncs room back to VACANT
      const moveOut = await apiCall(request, 'POST', `/api/households/${hhId}/move-out`, recTok, { reason: 'E2E move out' });
      expect(moveOut.status).toBe(200);
    }
    const roomFinal = await apiCall(request, 'GET', `/api/rooms/${roomId}`, recTok);
    expect(roomFinal.body?.data?.status).toBe('VACANT');
  });
});
