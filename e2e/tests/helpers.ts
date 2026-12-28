import { APIRequestContext, expect, Page } from '@playwright/test';

export const API_URL = process.env.E2E_API_URL || 'http://127.0.0.1:5055';
export const WEB_URL = process.env.E2E_WEB_URL || 'http://127.0.0.1:4173';
export const E2E_PASS = process.env.E2E_TEST_PASSWORD || '';

export function requireE2ePassword(): string {
  if (!E2E_PASS) {
    throw new Error('E2E_TEST_PASSWORD environment variable must be set.');
  }
  return E2E_PASS;
}

const apiSessionCache = new Map<string, { token: string; user: any }>();

export async function loginViaUi(page: Page, username: string, password = requireE2ePassword()) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login$/);
}

/**
 * Reuse cached real JWT session (from loginViaApi) in a browser page without hitting
 * loginIpRateLimiter again. Full UI login form coverage lives in 01-auth-rbac.spec.ts.
 */
export async function hydrateUiSession(
  page: Page,
  request: APIRequestContext,
  username: string,
  targetPath: string,
  password = requireE2ePassword()
) {
  const { token, user } = await loginViaApi(request, username, password);
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ tok, usr }) => {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem('token', tok);
      localStorage.setItem('user', JSON.stringify(usr));
    },
    { tok: token, usr: user }
  );
  await page.goto(targetPath, { waitUntil: 'domcontentloaded' });
}

export async function loginViaApi(
  request: APIRequestContext,
  username: string,
  password = requireE2ePassword(),
  opts: { fresh?: boolean } = {}
): Promise<{ token: string; user: any }> {
  const cacheKey = `${username}`;
  if (!opts.fresh && apiSessionCache.has(cacheKey)) {
    return apiSessionCache.get(cacheKey)!;
  }
  const res = await request.post(`${API_URL}/api/auth/login`, {
    data: { username, password },
  });
  expect(res.status(), `API login failed for ${username}`).toBe(200);
  const body = await res.json();
  expect(body?.data?.token).toBeTruthy();
  const session = { token: body.data.token, user: body.data.user };
  if (!opts.fresh) {
    apiSessionCache.set(cacheKey, session);
  }
  return session;
}

export async function logoutViaApi(request: APIRequestContext, token: string) {
  await request.post(`${API_URL}/api/auth/logout`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth,
    `Horizontal overflow detected on ${label}: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
  ).toBeLessThanOrEqual(overflow.clientWidth + 2);
}

export async function apiCall(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  token?: string,
  data?: unknown
) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await request.fetch(`${API_URL}${path}`, {
    method,
    headers,
    data,
  });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status(), headers: res.headers(), body };
}
