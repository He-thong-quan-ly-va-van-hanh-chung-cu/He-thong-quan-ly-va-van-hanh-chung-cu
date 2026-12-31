// =========================================================================
// PROMPT 9/10 WEB TESTS: REPORTS, EXPORT, BQT OVERSIGHT, DESIGN SYSTEM & PWA
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, '..');

describe('Prompt 9/10 — Reports Center, BQT Oversight, Unified Design System & Safe PWA', () => {
  it('P9-WEB-01: ReportsCenterPage supports 5 domain tabs, filters, pagination, charts & CSV/XLSX export', () => {
    const src = fs.readFileSync(path.join(webRoot, 'src/pages/ReportsCenterPage.tsx'), 'utf8');
    const expSrc = fs.readFileSync(path.join(webRoot, 'src/pages/reports/ExportActionBar.tsx'), 'utf8');
    assert.ok(src.includes('reports.financial.view') && src.includes('reports.operations.view') && src.includes('reports.security.view'));
    assert.ok(src.includes('DateRangePicker') && src.includes('HorizontalBarChart') && src.includes('Pagination'));
    assert.ok(expSrc.includes('API_ENDPOINTS.REPORTS.EXPORT') && expSrc.includes("responseType: 'blob'"));
    assert.ok(expSrc.includes('csv') && expSrc.includes('xlsx'));
  });

  it('P9-WEB-02: BQT UI decommissioned; FinanceOverviewPage enforces independent ADMIN Maker-Checker UI', () => {
    assert.strictEqual(fs.existsSync(path.join(webRoot, 'src/pages/BqtOversightPage.tsx')), false, 'BqtOversightPage.tsx must be removed');
    const routesSrc = fs.readFileSync(path.join(webRoot, 'src/routes/AppRoutes.tsx'), 'utf8');
    assert.strictEqual(routesSrc.includes('path="/bqt"'), false, '/bqt route must be removed');
    const menuSrc = fs.readFileSync(path.join(webRoot, 'src/constants/menu.ts'), 'utf8');
    assert.strictEqual(menuSrc.includes('Giám sát BQT'), false, 'Giám sát BQT menu item must be removed');
    const staffSrc = fs.readFileSync(path.join(webRoot, 'src/pages/admin/AdminStaffPage.tsx'), 'utf8');
    assert.strictEqual(staffSrc.includes('<option value="BQT">'), false, 'AdminStaffPage must not allow creating BQT users');
    const headerSrc = fs.readFileSync(path.join(webRoot, 'src/components/Layout/Header.tsx'), 'utf8');
    assert.strictEqual(/DEMO_SWITCHER_ORDER[^;]*'BQT'/.test(headerSrc), false, 'DEMO_SWITCHER_ORDER must exclude BQT');
    const badgeSrc = fs.readFileSync(path.join(webRoot, 'src/components/common/StatusBadge.tsx'), 'utf8');
    assert.ok(badgeSrc.includes('PENDING_ADMIN_APPROVAL'), 'StatusBadge must map PENDING_ADMIN_APPROVAL');
    const settingsSrc = fs.readFileSync(path.join(webRoot, 'src/pages/admin/AdminSettingsPage.tsx'), 'utf8');
    assert.ok(settingsSrc.includes('requireBqtAbove') && settingsSrc.includes('ADMIN'), 'AdminSettingsPage preserves JSON keys and updates labels to ADMIN');
    const finSrc = fs.readFileSync(path.join(webRoot, 'src/pages/finance/FinanceOverviewPage.tsx'), 'utf8');
    const expPageSrc = fs.readFileSync(path.join(webRoot, 'src/pages/finance/ExpensesPage.tsx'), 'utf8');
    assert.ok(finSrc.includes('EXPENSE_APPROVE') && finSrc.includes('EXPENSE_REJECT'));
    assert.ok(finSrc.includes('ADJUSTMENT_APPROVE') && finSrc.includes('PAYMENT_REVERSAL_APPROVE'));
    assert.strictEqual(finSrc.includes('window.prompt'), false, 'FinanceOverviewPage must not use window.prompt');
    assert.ok(expPageSrc.includes('PENDING_ADMIN_APPROVAL'));
  });

  it('P9-WEB-08: AdminSettingsPage threshold labels match runtime precedence (expenseAdminMax primary, requireBqtAbove fallback)', () => {
    const settingsSrc = fs.readFileSync(path.join(webRoot, 'src/pages/admin/AdminSettingsPage.tsx'), 'utf8');
    // All 5 backward-compatible JSON keys preserved for load & save
    for (const key of ['expenseAdminMax', 'requireBqtAbove', 'invoiceBqtAbove', 'adjustmentBqtAbove', 'reversalBqtAbove']) {
      assert.ok(settingsSrc.includes(`cfg.approvalThresholds?.${key}`), `Missing load for ${key}`);
      assert.ok(settingsSrc.includes(`${key}: Number(${key})`), `Missing save for ${key}`);
    }
    // Primary vs fallback wording
    assert.ok(settingsSrc.includes('Ngưỡng phiếu chi chính cần ADMIN độc lập duyệt (VNĐ)'), 'expenseAdminMax must be labeled as primary expense threshold');
    assert.ok(settingsSrc.includes('Ngưỡng chính cho phiếu chi (ExpenseVoucher)'), 'expenseAdminMax must have accurate helper text');
    assert.ok(settingsSrc.includes('Ngưỡng dự phòng toàn cục (Fallback khi thiếu ngưỡng riêng, VNĐ)'), 'requireBqtAbove must be labeled as global fallback');
    assert.ok(settingsSrc.includes('không ghi đè ngưỡng phiếu chi chính'), 'requireBqtAbove helper must clarify it does not override expenseAdminMax');
    assert.ok(settingsSrc.includes('finance.approve'), 'Domain threshold helpers must reference finance.approve');
  });

  it('P9-WEB-03: Unified Design System exports all Prompt 9 components & removes dead code', () => {
    const barrel = fs.readFileSync(path.join(webRoot, 'src/components/common/index.ts'), 'utf8');
    for (const mod of [
      'Breadcrumbs',
      'PageToolbar',
      'PageHeader',
      'SearchInput',
      'StatusBadge',
      'PriorityBadge',
      'ErrorState',
      'FormField',
      'DateRangePicker',
      'MetricCard',
      'ChartContainer',
      'ResponsiveDrawer',
    ]) {
      assert.ok(barrel.includes(`./${mod}`), `Missing export for ${mod}`);
    }
    assert.strictEqual(fs.existsSync(path.join(webRoot, 'src/pages/ticket-dispatch/TicketDispatchOverviewStats.tsx')), false);
    assert.strictEqual(fs.existsSync(path.join(webRoot, 'public/vietqr-bql.png')), false);
    const billingSrc = fs.readFileSync(path.join(webRoot, 'src/pages/BillingManagerPage.tsx'), 'utf8');
    assert.strictEqual(billingSrc.includes('window.prompt'), false, 'BillingManagerPage must use Modal instead of window.prompt');
    const filterSrc = fs.readFileSync(path.join(webRoot, 'src/pages/billing/BillingFilterBar.tsx'), 'utf8');
    assert.ok(filterSrc.includes('PARTIALLY_PAID'), 'BillingFilterBar must include PARTIALLY_PAID');
  });

  it('P9-WEB-04: Mobile Resident Portal has bottom navigation & offline banner in AppLayout', () => {
    const layoutSrc = fs.readFileSync(path.join(webRoot, 'src/components/Layout/AppLayout.tsx'), 'utf8');
    assert.ok(layoutSrc.includes('OfflineBanner'));
    assert.ok(layoutSrc.includes('lg:hidden fixed bottom-0') && layoutSrc.includes('/resident/emergency'));
    assert.ok(layoutSrc.includes('/resident/tickets') && layoutSrc.includes('/resident/invoices') && layoutSrc.includes('/resident/apartment'));
  });

  it('P9-WEB-05: PWA manifest is valid JSON with REAL PNG icons on disk', () => {
    const manifestPath = path.join(webRoot, 'public/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.strictEqual(manifest.display, 'standalone');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
    for (const icon of manifest.icons) {
      const iconPath = path.join(webRoot, 'public', icon.src.replace(/^\//, ''));
      assert.ok(fs.existsSync(iconPath), `Missing icon ${iconPath}`);
      const buf = fs.readFileSync(iconPath);
      // Verify real PNG magic signature (89 50 4E 47)
      assert.strictEqual(buf[0], 0x89);
      assert.strictEqual(buf[1], 0x50);
      assert.strictEqual(buf[2], 0x4e);
      assert.strictEqual(buf[3], 0x47);
    }
    const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    assert.ok(html.includes('rel="manifest" href="/manifest.json"'));
  });

  it('P9-WEB-06: Service Worker strictly caches static shell ONLY and denies /api, auth, cross-origin, PDFs', () => {
    const sw = fs.readFileSync(path.join(webRoot, 'public/sw.js'), 'utf8');
    assert.ok(sw.includes("url.pathname.startsWith('/api/')"));
    assert.ok(sw.includes("url.pathname.startsWith('/socket.io')"));
    assert.ok(sw.includes('url.origin !== self.location.origin'));
    assert.ok(sw.includes("request.headers.has('authorization')"));
    assert.ok(sw.includes("url.searchParams.has('token')") && sw.includes("url.searchParams.has('signature')"));
    assert.ok(sw.includes("no-store") && sw.includes("private"));
    assert.ok(sw.includes('/offline.html'));
    assert.ok(fs.existsSync(path.join(webRoot, 'public/offline.html')));
  });

  it('P9-WEB-07: axiosClient blocks offline non-GET mutations & registers safe SW', () => {
    const axiosSrc = fs.readFileSync(path.join(webRoot, 'src/api/axiosClient.ts'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(webRoot, 'src/main.tsx'), 'utf8');
    assert.ok(axiosSrc.includes('navigator.onLine === false') && axiosSrc.includes('ERR_OFFLINE'));
    assert.ok(mainSrc.includes('registerSafeServiceWorker()'));
  });
});
