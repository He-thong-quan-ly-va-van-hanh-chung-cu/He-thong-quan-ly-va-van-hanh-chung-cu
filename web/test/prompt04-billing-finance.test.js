// =========================================================================
// PROMPT 4/10 — BILLING CORE, FINANCE, UTILITY METERS & DYNAMIC VIETQR TESTS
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

describe('Prompt 4/10 — Billing Core, Finance & Dynamic VietQR', () => {
  it('P4-01: ResidentInvoicesPage removes hardcoded QR image/bank/account name and uses dynamic qrData', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/pages/resident-portal/ResidentInvoicesPage.tsx'), 'utf8');
    assert.strictEqual(src.includes('/vietqr-bql.png'), false, 'Must not hardcode /vietqr-bql.png');
    assert.strictEqual(src.includes('DAO TRUNG HIEU'), false, 'Must not hardcode account name');
    assert.strictEqual(src.includes('>Vietcombank<'), false, 'Must not hardcode bank name');
    assert(src.includes('isSafeHttpsQrUrl'), 'Must validate dynamic QR URL');
    assert(src.includes('qrData.bankId'), 'Must render dynamic bankId');
    assert(src.includes('qrData.accountNo'), 'Must render dynamic accountNo');
    assert(src.includes('qrData.accountName'), 'Must render dynamic accountName');
    assert(src.includes('electricFee'), 'Must display electricFee separately');
    assert(src.includes('repairFee'), 'Must display repairFee separately');
    assert(src.includes('otherFee'), 'Must display otherFee separately');
  });

  it('P4-02: Billing UI separates electricFee vs otherFee and wires workflow/batch/adjustments/reversals', () => {
    const createSrc = fs.readFileSync(path.join(__dirname, '../src/pages/billing/CreateInvoiceModal.tsx'), 'utf8');
    const tableSrc = fs.readFileSync(path.join(__dirname, '../src/pages/billing/BillingInvoiceTable.tsx'), 'utf8');
    const managerSrc = fs.readFileSync(path.join(__dirname, '../src/pages/BillingManagerPage.tsx'), 'utf8');
    assert(createSrc.includes('formData.electricFee'), 'CreateInvoiceModal must bind electricFee');
    assert(createSrc.includes('formData.otherFee'), 'CreateInvoiceModal must bind otherFee');
    assert(tableSrc.includes('inv.electricFee'), 'BillingInvoiceTable must show electricFee');
    assert(tableSrc.includes('workflowStatus'), 'BillingInvoiceTable must show workflowStatus');
    assert(managerSrc.includes('BATCH_PREVIEW'), 'BillingManagerPage must wire batch preview');
    assert(managerSrc.includes('BATCH_EXECUTE'), 'BillingManagerPage must wire batch execute');
    assert(managerSrc.includes('ADJUSTMENTS'), 'BillingManagerPage must wire adjustments');
    assert(managerSrc.includes('PAYMENT_REVERSALS'), 'BillingManagerPage must wire payment reversals');
  });

  it('P4-03: API_ENDPOINTS exposes INVOICES, FINANCE and METERS endpoints', () => {
    assert.strictEqual(API_ENDPOINTS.INVOICES.BATCH_PREVIEW, '/api/invoices/batch-monthly/preview');
    assert.strictEqual(API_ENDPOINTS.INVOICES.BATCH_EXECUTE, '/api/invoices/batch-monthly/execute');
    assert.strictEqual(API_ENDPOINTS.FINANCE.SUMMARY, '/api/finance/summary');
    assert.strictEqual(API_ENDPOINTS.FINANCE.DEBT, '/api/finance/debt');
    assert.strictEqual(API_ENDPOINTS.FINANCE.TARIFFS, '/api/finance/tariffs');
    assert.strictEqual(API_ENDPOINTS.FINANCE.EXPENSES, '/api/finance/expenses');
    assert.strictEqual(API_ENDPOINTS.FINANCE.BUDGETS, '/api/finance/budgets');
    assert.strictEqual(API_ENDPOINTS.FINANCE.PERIODS, '/api/finance/periods');
    assert.strictEqual(API_ENDPOINTS.METERS.LIST, '/api/meters');
    assert.strictEqual(API_ENDPOINTS.METERS.READINGS, '/api/meters/readings');
  });

  it('P4-04: MENU_ITEMS and AppRoutes expose all 7 finance/meters routes with permission guards', () => {
    const routesSrc = fs.readFileSync(path.join(__dirname, '../src/routes/AppRoutes.tsx'), 'utf8');
    const paths = [
      '/finance',
      '/finance/tariffs',
      '/finance/debt',
      '/finance/expenses',
      '/finance/budgets',
      '/finance/periods',
      '/meters',
    ];
    for (const p of paths) {
      const item = MENU_ITEMS.find((m) => m.path === p);
      assert(item && Array.isArray(item.requiredAnyPermissions) && item.requiredAnyPermissions.length > 0, `Menu ${p} must be permission-guarded`);
      assert(routesSrc.includes(`path="${p}"`), `AppRoutes must mount ${p}`);
    }
    assert(routesSrc.includes('path="/finance/invoices"'), 'AppRoutes must mount /finance/invoices');
  });
});
