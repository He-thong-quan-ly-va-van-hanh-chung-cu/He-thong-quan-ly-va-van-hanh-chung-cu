// =========================================================================
// PROMPT 6/10 — ASSETS, PREVENTIVE MAINTENANCE, INVENTORY, VENDORS & CONTRACTS
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { API_ENDPOINTS } from '../src/api/endpoints.ts';
import { MENU_ITEMS } from '../src/constants/menu.ts';
import {
  validateMediaCandidateFile,
  validateSignaturePayloadForPurpose,
} from '../src/utils/mediaUpload.ts';

describe('Prompt 6/10 — Assets, Preventive Maintenance, Inventory, Vendors & Contracts', () => {
  it('P6-01: MENU_ITEMS chứa đủ 5 mục Prompt 6 (36 tổng = 29 nhân sự + 7 cư dân), cấm RESIDENT', () => {
    assert.strictEqual(MENU_ITEMS.length, 36);
    const staffItems = MENU_ITEMS.filter((m) => !m.roles.includes('RESIDENT'));
    const residentItems = MENU_ITEMS.filter((m) => m.roles.includes('RESIDENT'));
    assert.strictEqual(staffItems.length, 29);
    assert.strictEqual(residentItems.length, 7);

    const byPath = new Map(MENU_ITEMS.map((m) => [m.path, m]));
    const expected = [
      ['/assets', ['assets.view', 'assets.create', 'assets.update']],
      ['/maintenance', ['maintenance.view', 'maintenance.manage', 'maintenance.execute']],
      ['/inventory', ['inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue']],
      ['/vendors', ['vendors.view', 'vendors.manage']],
      ['/contracts', ['contracts.view', 'contracts.create', 'contracts.approve']],
    ];
    for (const [p, perms] of expected) {
      const item = byPath.get(p);
      assert(item, `Thiếu menu item cho ${p}`);
      assert.strictEqual(item.roles.includes('RESIDENT'), false, `${p} không được cấp cho RESIDENT`);
      assert.deepStrictEqual(item.requiredAnyPermissions, perms, `Sai requiredAnyPermissions cho ${p}`);
    }
  });

  it('P6-02: AppRoutes mount đủ 5 route Prompt 6 với RequirePermission', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/routes/AppRoutes.tsx'), 'utf8');
    for (const route of ['/assets', '/maintenance', '/inventory', '/vendors', '/contracts']) {
      assert(src.includes(`path="${route}"`), `Thiếu route ${route} trong AppRoutes.tsx`);
    }
    assert(src.includes("requiredAnyPermissions={['assets.view', 'assets.create', 'assets.update']}"));
    assert(src.includes("requiredAnyPermissions={['maintenance.view', 'maintenance.manage', 'maintenance.execute']}"));
    assert(src.includes("requiredAnyPermissions={['inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue']}"));
    assert(src.includes("requiredAnyPermissions={['vendors.view', 'vendors.manage']}"));
    assert(src.includes("requiredAnyPermissions={['contracts.view', 'contracts.create', 'contracts.approve']}"));
  });

  it('P6-03: API_ENDPOINTS đầy đủ contract cho Assets, Maintenance, Inventory, Vendors, Contracts', () => {
    assert.strictEqual(API_ENDPOINTS.ASSETS.LIST, '/api/assets');
    assert.strictEqual(API_ENDPOINTS.ASSETS.HISTORY(7), '/api/assets/7/history');
    assert.strictEqual(API_ENDPOINTS.ASSETS.RETIRE(7), '/api/assets/7/retire');
    assert.strictEqual(API_ENDPOINTS.MAINTENANCE.PLANS, '/api/maintenance/plans');
    assert.strictEqual(API_ENDPOINTS.MAINTENANCE.RUN_GENERATE, '/api/maintenance/runs/generate');
    assert.strictEqual(API_ENDPOINTS.MAINTENANCE.WORK_ORDERS, '/api/maintenance/work-orders');
    assert.strictEqual(API_ENDPOINTS.INVENTORY.ITEMS, '/api/inventory/items');
    assert.strictEqual(API_ENDPOINTS.INVENTORY.RECEIPT, '/api/inventory/transactions/receipt');
    assert.strictEqual(API_ENDPOINTS.INVENTORY.ISSUE, '/api/inventory/transactions/issue');
    assert.strictEqual(API_ENDPOINTS.INVENTORY.RETURN, '/api/inventory/transactions/return');
    assert.strictEqual(API_ENDPOINTS.INVENTORY.ADJUSTMENT, '/api/inventory/transactions/adjustment');
    assert.strictEqual(API_ENDPOINTS.VENDORS.DEACTIVATE(3), '/api/vendors/3/deactivate');
    assert.strictEqual(API_ENDPOINTS.CONTRACTS.SUBMIT(9), '/api/contracts/9/submit');
    assert.strictEqual(API_ENDPOINTS.CONTRACTS.APPROVE(9), '/api/contracts/9/approve');
    assert.strictEqual(API_ENDPOINTS.CONTRACTS.TERMINATE(9), '/api/contracts/9/terminate');
    assert.strictEqual(API_ENDPOINTS.CONTRACTS.EXPIRY_ALERTS, '/api/contracts/expiry-alerts');
    assert.strictEqual(API_ENDPOINTS.CONTRACTS.DISPATCH_ALERTS, '/api/contracts/expiry-alerts/dispatch');
  });

  it('P6-04: Media purpose assets chỉ chấp nhận ảnh (<= 5MB), từ chối raw/PDF và video', () => {
    assert.strictEqual(
      validateSignaturePayloadForPurpose({ purpose: 'assets', resourceType: 'image' }).isValid,
      true
    );
    assert.strictEqual(
      validateSignaturePayloadForPurpose({ purpose: 'assets', resourceType: 'raw' }).isValid,
      false
    );
    assert.strictEqual(
      validateSignaturePayloadForPurpose({ purpose: 'assets', resourceType: 'video' }).isValid,
      false
    );
    const imgOk = validateMediaCandidateFile({ name: 'pump.webp', type: 'image/webp', size: 1024 * 1024 });
    assert.strictEqual(imgOk.isValid, true);
    assert.strictEqual(imgOk.resourceType, 'image');
    const imgTooBig = validateMediaCandidateFile({ name: 'pump.png', type: 'image/png', size: 6 * 1024 * 1024 });
    assert.strictEqual(imgTooBig.isValid, false);
    assert.strictEqual(imgTooBig.errorCode, 'FILE_TOO_LARGE');
  });

  it('P6-05: 5 trang mới & ExpensesPage kết nối API thật, RBAC, ledger, Maker-Checker và contractId', () => {
    const assetsSrc = fs.readFileSync(path.join(__dirname, '../src/pages/assets/AssetsPage.tsx'), 'utf8');
    const maintSrc = fs.readFileSync(path.join(__dirname, '../src/pages/maintenance/MaintenancePage.tsx'), 'utf8');
    const invSrc = fs.readFileSync(path.join(__dirname, '../src/pages/inventory/InventoryPage.tsx'), 'utf8');
    const vendorsSrc = fs.readFileSync(path.join(__dirname, '../src/pages/vendors/VendorsPage.tsx'), 'utf8');
    const contractsSrc = fs.readFileSync(path.join(__dirname, '../src/pages/contracts/ContractsPage.tsx'), 'utf8');
    const expensesSrc = fs.readFileSync(path.join(__dirname, '../src/pages/finance/ExpensesPage.tsx'), 'utf8');

    assert(assetsSrc.includes('API_ENDPOINTS.ASSETS.LIST'));
    assert(assetsSrc.includes('assets.create') && assetsSrc.includes('assets.retire'));

    assert(maintSrc.includes('API_ENDPOINTS.MAINTENANCE.PLANS'));
    assert(maintSrc.includes('API_ENDPOINTS.MAINTENANCE.RUNS'));
    assert(maintSrc.includes('API_ENDPOINTS.MAINTENANCE.WORK_ORDERS'));
    assert(maintSrc.includes('API_ENDPOINTS.MAINTENANCE.RUN_GENERATE'));
    assert(maintSrc.includes('Asia/Ho_Chi_Minh'));

    assert(invSrc.includes('API_ENDPOINTS.INVENTORY.RECEIPT'));
    assert(invSrc.includes('API_ENDPOINTS.INVENTORY.ISSUE'));
    assert(invSrc.includes('API_ENDPOINTS.INVENTORY.RETURN'));
    assert(invSrc.includes('API_ENDPOINTS.INVENTORY.ADJUSTMENT'));
    assert(invSrc.includes('isLowStock') && invSrc.includes('lowStockOnly'));

    assert(vendorsSrc.includes('API_ENDPOINTS.VENDORS.LIST'));
    assert(vendorsSrc.includes('API_ENDPOINTS.VENDORS.DEACTIVATE'));

    assert(contractsSrc.includes('API_ENDPOINTS.CONTRACTS.SUBMIT'));
    assert(contractsSrc.includes('API_ENDPOINTS.CONTRACTS.APPROVE'));
    assert(contractsSrc.includes('API_ENDPOINTS.CONTRACTS.TERMINATE'));
    assert(contractsSrc.includes('API_ENDPOINTS.CONTRACTS.EXPIRY_ALERTS'));
    assert(contractsSrc.includes('API_ENDPOINTS.CONTRACTS.DISPATCH_ALERTS'));
    assert(contractsSrc.includes('c.createdById === currentUserId'), 'Phải chặn tự duyệt ở UI (Maker-Checker)');

    assert(expensesSrc.includes('contractId'), 'ExpensesPage phải hỗ trợ liên kết contractId');
    assert(expensesSrc.includes('v.contract.contractNumber'), 'ExpensesPage phải hiển thị số hợp đồng liên kết');
  });
});
