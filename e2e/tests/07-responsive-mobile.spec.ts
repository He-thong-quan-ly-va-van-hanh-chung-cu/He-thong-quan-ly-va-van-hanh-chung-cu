import { test, expect } from '@playwright/test';
import { assertNoHorizontalOverflow, loginViaUi } from './helpers';

const VIEWPORTS = [
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
];

test.describe('E2E-07: Responsive Layout & Zero Horizontal Overflow (6 Viewports)', () => {
  test('Resident portal & login render without horizontal overflow across all 6 viewports', async ({ page }) => {
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/login');
      await expect(page.locator('#login-username')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/login @ ${vp.name}`);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await loginViaUi(page, 'e2e_resident');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/resident/dashboard');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/resident/dashboard @ ${vp.name}`);

      await page.goto('/resident/meters');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/resident/meters @ ${vp.name}`);

      await page.goto('/resident/tickets');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/resident/tickets @ ${vp.name}`);

      await page.goto('/resident/emergency');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/resident/emergency @ ${vp.name}`);
    }
  });

  test('ADMIN Finance & Reports render cleanly on desktop and tablet', async ({ page }) => {
    await loginViaUi(page, 'e2e_admin');
    for (const vp of [
      { name: '768x1024', width: 768, height: 1024 },
      { name: '1366x768', width: 1366, height: 768 },
      { name: '1440x900', width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/finance');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/finance @ ${vp.name}`);

      await page.goto('/reports');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page, `/reports @ ${vp.name}`);
    }
  });
});
