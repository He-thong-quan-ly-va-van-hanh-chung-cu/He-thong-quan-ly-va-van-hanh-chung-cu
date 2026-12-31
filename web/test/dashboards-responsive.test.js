// =========================================================================
// PHASE 4 — COMPLETE ACTOR DASHBOARDS, BUSINESS INTERFACES & MOBILE WEB
// Kiểm tra hồi quy cấu trúc, phân quyền, API thật và responsive bottom nav.
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.join(__dirname, '../src');

function readSrc(rel) {
  return fs.readFileSync(path.join(SRC_ROOT, rel), 'utf8');
}

describe('Phase 4 — Actor Dashboards, Business Interfaces & Mobile Web', () => {
  it('P4-01: Resident có route /resident/dashboard và /resident/meters trong RequireRole([RESIDENT])', () => {
    const routes = readSrc('routes/AppRoutes.tsx');
    assert.ok(routes.includes('path="/resident/dashboard"'), 'Thiếu route /resident/dashboard');
    assert.ok(routes.includes('path="/resident/meters"'), 'Thiếu route /resident/meters');
    assert.ok(routes.includes('Navigate to="/resident/dashboard" replace'), '/resident/profile phải chuyển hướng về /resident/dashboard');

    const resDash = readSrc('pages/resident-portal/ResidentDashboardPage.tsx');
    assert.ok(resDash.includes('API_ENDPOINTS.INVOICES.MY_INVOICE'), 'Dashboard cư dân phải gọi MY_INVOICE');
    assert.ok(resDash.includes('API_ENDPOINTS.TICKETS.MY_TICKETS'), 'Dashboard cư dân phải gọi MY_TICKETS');
    assert.ok(resDash.includes('API_ENDPOINTS.METERS.LIST'), 'Dashboard cư dân phải gọi METERS.LIST');
    assert.ok(resDash.includes('API_ENDPOINTS.NOTIFICATIONS.LIST'), 'Dashboard cư dân phải gọi NOTIFICATIONS.LIST');
    assert.ok(resDash.includes('API_ENDPOINTS.DOCUMENTS.LIST'), 'Dashboard cư dân phải gọi DOCUMENTS.LIST');

    const resMeters = readSrc('pages/resident-portal/ResidentMetersPage.tsx');
    assert.ok(resMeters.includes('API_ENDPOINTS.METERS.READINGS'), 'ResidentMetersPage phải gọi METERS.READINGS');
    assert.ok(resMeters.includes('meters.view'), 'ResidentMetersPage phải kiểm tra quyền meters.view');
  });

  it('P4-02: EmergencyCenterPage khắc phục race double-fetch gây spinner kẹt vô hạn', () => {
    const src = readSrc('pages/EmergencyCenterPage.tsx');
    assert.ok(src.includes('prevLiveSignatureRef'), 'Phải có guard bỏ qua lần mount đầu cho realtime effect');
    assert.ok(src.includes('if (seq === seqRef.current && isMountedRef.current) {\n        setLoading(false);') || src.includes('if (seq === seqRef.current && isMountedRef.current) {\r\n        setLoading(false);'), 'finally phải luôn tắt loading bất kể silent');
    assert.ok(src.includes('/security/visitors'), 'Phải có lối tắt khách ra/vào cho An ninh');
    assert.ok(src.includes('/security/patrols'), 'Phải có lối tắt tuần tra cho An ninh');
  });

  it('P4-03: StatCard hỗ trợ title tooltip + wrap 2 dòng; BillingOverviewStats không bị cắt nhãn ở 1440px', () => {
    const statCard = readSrc('components/common/StatCard.tsx');
    assert.ok(statCard.includes('title={title}'), 'StatCard phải có tooltip title={title}');
    assert.ok(statCard.includes('line-clamp-2'), 'StatCard cho phép xuống 2 dòng thay vì cắt cứng truncate');

    const billingStats = readSrc('pages/billing/BillingOverviewStats.tsx');
    assert.ok(billingStats.includes('xl:grid-cols-5'), 'BillingOverviewStats phải dùng xl:grid-cols-5');
    assert.ok(!billingStats.includes('Tổng hóa đơn hệ thống'), 'Đã rút gọn nhãn dài tránh bị cắt');
    assert.ok(!billingStats.includes('Đã hoàn thành thanh toán'), 'Đã rút gọn nhãn dài tránh bị cắt');
  });

  it('P4-04: FinanceOverviewPage tích hợp Expense, InvoiceAdjustment & PaymentReversal với Maker-Checker ADMIN', () => {
    const fin = readSrc('pages/finance/FinanceOverviewPage.tsx');
    assert.ok(fin.includes('API_ENDPOINTS.FINANCE.EXPENSE_APPROVE'), 'Thiếu duyệt ExpenseVoucher');
    assert.ok(fin.includes('API_ENDPOINTS.FINANCE.EXPENSE_REJECT'), 'Thiếu từ chối ExpenseVoucher');
    assert.ok(fin.includes('API_ENDPOINTS.INVOICES.ADJUSTMENT_APPROVE'), 'Thiếu duyệt InvoiceAdjustment');
    assert.ok(fin.includes('API_ENDPOINTS.INVOICES.ADJUSTMENT_REJECT'), 'Thiếu từ chối InvoiceAdjustment');
    assert.ok(fin.includes('API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_APPROVE'), 'Thiếu duyệt PaymentReversal');
    assert.ok(fin.includes('API_ENDPOINTS.INVOICES.PAYMENT_REVERSAL_REJECT'), 'Thiếu từ chối PaymentReversal');
    assert.ok(fin.includes('/finance/budgets'), 'Thiếu lối tắt giám sát ngân sách');
    assert.ok(fin.includes('finance.approve'), 'Phải kiểm tra quyền finance.approve');
    assert.ok(fin.includes('invoices.adjust_approve'), 'Phải kiểm tra quyền invoices.adjust_approve');
    assert.ok(fin.includes('payment_reversals.approve'), 'Phải kiểm tra quyền payment_reversals.approve');
    assert.ok(fin.includes('ActionPromptModal'), 'Từ chối phải dùng ActionPromptModal (không dùng window.prompt)');
    assert.ok(fin.includes('ConfirmDialog'), 'Phê duyệt phải dùng ConfirmDialog xác nhận');
    assert.strictEqual(fin.includes('window.prompt'), false, 'Không được dùng window.prompt');
  });

  it('P4-05: ReportsCenterPage & ExportJobsPanel hỗ trợ xuất chạy nền (Async) và theo dõi ReportExportJob', () => {
    const bar = readSrc('pages/reports/ExportActionBar.tsx');
    assert.ok(bar.includes("mode: 'async'"), 'ExportActionBar phải hỗ trợ mode async');

    const panel = readSrc('pages/reports/ExportJobsPanel.tsx');
    assert.ok(panel.includes('API_ENDPOINTS.REPORTS.EXPORT_JOBS'), 'ExportJobsPanel phải tải danh sách job');
    assert.ok(panel.includes('API_ENDPOINTS.REPORTS.EXPORT_JOB_DOWNLOAD'), 'ExportJobsPanel phải tải tệp qua endpoint chuẩn');

    const center = readSrc('pages/ReportsCenterPage.tsx');
    assert.ok(center.includes('ExportJobsPanel'), 'ReportsCenterPage phải render ExportJobsPanel');
    assert.ok(panel.includes('errorMessage'), 'ExportJobsPanel phải hiển thị errorMessage khi job FAILED');

    const fin = readSrc('pages/finance/FinanceOverviewPage.tsx');
    assert.ok(fin.includes('approvalQueue') || fin.includes('Tabs'), 'FinanceOverviewPage gom 3 hàng đợi phê duyệt theo tab giảm mật độ dọc');
  });

  it('P4-06: AppLayout cung cấp mobile bottom nav lọc theo quyền cho 3 actor chính (ADMIN, STAFF, RESIDENT)', () => {
    const layout = readSrc('components/Layout/AppLayout.tsx');
    assert.ok(layout.includes("activeRole === 'RESIDENT'"), 'Có bottom nav RESIDENT');
    assert.ok(layout.includes("activeRole === 'ADMIN'"), 'Có bottom nav ADMIN');
    assert.ok(!layout.includes("activeRole === 'BQT'"), 'Không còn bottom nav BQT');
    assert.ok(layout.includes("activeRole === 'STAFF'"), 'Có bottom nav STAFF theo phòng ban');
    assert.ok(layout.includes('getMenuItemsForUser(activeUser)'), 'Bottom nav phải lọc theo quyền RBAC thực tế');
    assert.ok(layout.includes('safe-area-inset-bottom'), 'Hỗ trợ safe-area trên mobile browser');
    assert.ok(layout.includes('pb-24 lg:pb-8'), 'Đủ khoảng đệm dưới trên mobile tránh che nội dung');
  });

  it('P4-07: STAFF landing pages có KPI & lối tắt nghiệp vụ đúng quyền (TECHNICAL & ACCOUNTING)', () => {
    const tech = readSrc('pages/TechnicianTasksPage.tsx');
    assert.ok(tech.includes('API_ENDPOINTS.MAINTENANCE.WORK_ORDERS'), 'TechnicianTasksPage hiển thị số liệu Work Orders');
    assert.ok(tech.includes('API_ENDPOINTS.INVENTORY.ITEMS'), 'TechnicianTasksPage hiển thị cảnh báo vật tư sắp hết');

    const billing = readSrc('pages/BillingManagerPage.tsx');
    assert.ok(billing.includes('API_ENDPOINTS.FINANCE.EXPENSES'), 'BillingManagerPage hiển thị phiếu chi chờ duyệt');
    assert.ok(billing.includes('/finance/debt-aging'), 'BillingManagerPage có lối tắt tuổi nợ');
  });

  it('P4-08: Không còn window.prompt() trong toàn bộ web/src', () => {
    const walk = (dir) => {
      let out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out = out.concat(walk(full));
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(full);
      }
      return out;
    };
    const hits = walk(SRC_ROOT).filter((f) => /\bwindow\.prompt\s*\(/.test(fs.readFileSync(f, 'utf8')));
    assert.deepStrictEqual(hits, [], `Phát hiện window.prompt() còn sót: ${hits.join(', ')}`);
  });
});
