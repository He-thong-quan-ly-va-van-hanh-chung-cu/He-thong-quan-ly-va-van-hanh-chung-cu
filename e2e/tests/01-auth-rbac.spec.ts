import { test, expect } from '@playwright/test';
import { apiCall, API_URL, loginViaApi, loginViaUi, requireE2ePassword } from './helpers';

test.describe('E2E-01: Authentication, Session Lifecycle & RBAC', () => {
  test('All actor logins via UI succeed and route to expected workspaces', async ({ browser }) => {
    const actors = [
      { user: 'e2e_admin', pathRe: /\/dashboard/ },
      { user: 'e2e_reception', pathRe: /\/dashboard/ },
      { user: 'e2e_tech', pathRe: /\/technician\/tasks|\/dashboard/ },
      { user: 'e2e_security', pathRe: /\/emergency/ },
      { user: 'e2e_accounting', pathRe: /\/billing|\/dashboard/ },
      { user: 'e2e_operations', pathRe: /\/dashboard/ },
      { user: 'e2e_admin2', pathRe: /\/dashboard/ },
      { user: 'e2e_resident', pathRe: /\/resident\// },
    ];
    for (const a of actors) {
      const ctx = await browser.newContext();
      try {
        const p = await ctx.newPage();
        await loginViaUi(p, a.user);
        await expect(p).toHaveURL(a.pathRe);
      } finally {
        await ctx.close();
      }
    }
  });

  test('Invalid, inactive, unapproved, missing-sid & revoked sessions are rejected', async ({ page, request }) => {
    const pw = requireE2ePassword();
    // Invalid credentials via UI
    await page.goto('/login');
    await page.locator('#login-username').fill('e2e_admin');
    await page.locator('#login-password').fill('WrongPassword!999');
    await page.locator('button[type="submit"]').click();
    await expect(page.getByRole('alert')).toBeVisible();

    // Inactive, unapproved & decommissioned legacy BQT via API
    const rInactive = await apiCall(request, 'POST', '/api/auth/login', undefined, { username: 'e2e_inactive', password: pw });
    expect([401, 403]).toContain(rInactive.status);
    const rUnapproved = await apiCall(request, 'POST', '/api/auth/login', undefined, { username: 'e2e_unapproved', password: pw });
    expect(rUnapproved.status).toBe(403);
    const rBqtLegacy = await apiCall(request, 'POST', '/api/auth/login', undefined, { username: 'e2e_bqt_legacy', password: pw });
    expect(rBqtLegacy.status).toBe(403);
    expect(rBqtLegacy.body?.code).toBe('ROLE_DECOMMISSIONED');

    // Malformed / missing token
    const rNoTok = await apiCall(request, 'GET', '/api/auth/me');
    expect(rNoTok.status).toBe(401);

    // Logout revokes session immediately
    const { token } = await loginViaApi(request, 'e2e_resident', pw, { fresh: true });
    expect((await apiCall(request, 'GET', '/api/auth/me', token)).status).toBe(200);
    expect((await apiCall(request, 'POST', '/api/auth/logout', token)).status).toBe(200);
    expect((await apiCall(request, 'GET', '/api/auth/me', token)).status).toBe(401);
  });

  test('Unauthorized routes, department isolation & live permission revoke while session active', async ({ page, request }) => {
    // Resident blocked from staff UI routes & API
    await loginViaUi(page, 'e2e_resident');
    await page.goto('/admin/staff');
    await expect(page.locator('body')).toContainText(/Từ chối truy cập|Không có quyền|403/i);
    await expect(page.getByText('Quản lý nhân sự', { exact: false })).toHaveCount(0);

    const resTok = (await loginViaApi(request, 'e2e_resident')).token;
    expect((await apiCall(request, 'GET', '/api/admin/users', resTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', '/api/reports/financial', resTok)).status).toBe(403);

    // Department isolation: SECURITY blocked from financial reports; ACCOUNTING blocked from security reports
    const secTok = (await loginViaApi(request, 'e2e_security')).token;
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;
    expect((await apiCall(request, 'GET', '/api/reports/financial', secTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', '/api/reports/security', accTok)).status).toBe(403);

    // Live permission revoke while session stays active
    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const opsSession = await loginViaApi(request, 'e2e_operations');
    expect((await apiCall(request, 'GET', '/api/reports/operations', opsSession.token)).status).toBe(200);

    const cat = await apiCall(request, 'GET', '/api/admin/rbac/catalog', adminTok);
    const opsViewPerm = (cat.body?.data?.permissions || cat.body?.data || []).find((p: any) => p.key === 'reports.operations.view');
    if (opsViewPerm) {
      const ov = await apiCall(request, 'POST', `/api/admin/rbac/users/${opsSession.user.id}/overrides`, adminTok, {
        permissionKey: opsViewPerm.key,
        effect: 'REVOKE',
        reason: 'E2E live permission revoke test',
      });
      expect([200, 201]).toContain(ov.status);
      try {
        expect((await apiCall(request, 'GET', '/api/reports/operations', opsSession.token)).status).toBe(403);
      } finally {
        const ovId = ov.body?.data?.override?.id ?? ov.body?.data?.id;
        if (ovId) {
          await apiCall(request, 'DELETE', `/api/admin/rbac/users/${opsSession.user.id}/overrides/${ovId}`, adminTok);
        }
      }
      expect((await apiCall(request, 'GET', '/api/reports/operations', opsSession.token)).status).toBe(200);
    }

    // Creating BQT user blocked (400) & /api/bqt/* tombstoned (410)
    const createBqt = await apiCall(request, 'POST', '/api/admin/users', adminTok, {
      username: `e2e_new_bqt_${Date.now()}`,
      password: 'Password123!',
      fullName: 'Disallowed BQT',
      role: 'BQT',
    });
    expect(createBqt.status).toBe(400);
    const bqtGone = await apiCall(request, 'GET', '/api/bqt/dashboard', adminTok);
    expect(bqtGone.status).toBe(410);
    expect(bqtGone.body?.code).toBe('BQT_DECOMMISSIONED');

    // Production bundle must NOT expose DEMO button
    await page.goto('/login');
    await expect(page.getByTestId('demo-mode-button')).toHaveCount(0);
    expect(API_URL).toBeTruthy();
  });
});
