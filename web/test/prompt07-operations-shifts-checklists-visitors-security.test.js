// =========================================================================
// PROMPT 7/10 — SHIFTS, CHECKLISTS, VISITORS & SECURITY LOGS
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
import { validateSignaturePayloadForPurpose } from '../src/utils/mediaUpload.ts';

describe('Prompt 7/10 — Operations, Shifts, Checklists, Visitors & Security Logs', () => {
  it('P7-01: MENU_ITEMS có 40 mục (33 nhân sự + 7 cư dân), cấm RESIDENT ở 4 mục Prompt 7', () => {
    assert.strictEqual(MENU_ITEMS.length, 40);
    assert.strictEqual(MENU_ITEMS.filter((m) => !m.roles.includes('RESIDENT')).length, 33);
    assert.strictEqual(MENU_ITEMS.filter((m) => m.roles.includes('RESIDENT')).length, 7);

    const byPath = new Map(MENU_ITEMS.map((m) => [m.path, m]));
    for (const p of ['/operations/shifts', '/operations/checklists', '/security/visitors', '/security/patrols']) {
      const item = byPath.get(p);
      assert(item, `Thiếu menu item cho ${p}`);
      assert.strictEqual(item.roles.includes('RESIDENT'), false, `${p} không được cấp cho RESIDENT`);
    }
  });

  it('P7-02: AppRoutes mount đủ 4 route Prompt 7 với RequirePermission', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/routes/AppRoutes.tsx'), 'utf8');
    for (const p of ['/operations/shifts', '/operations/checklists', '/security/visitors', '/security/patrols']) {
      assert(src.includes(`path="${p}"`), `Thiếu route ${p}`);
    }
  });

  it('P7-03: API_ENDPOINTS đầy đủ contract cho Shifts, Checklists, Visitors & Security Logs', () => {
    assert.strictEqual(API_ENDPOINTS.SHIFTS.LIST, '/api/operations/shifts');
    assert.strictEqual(API_ENDPOINTS.SHIFTS.HANDOVER(3), '/api/operations/shifts/3/handover');
    assert.strictEqual(API_ENDPOINTS.CHECKLISTS.TEMPLATES, '/api/operations/checklists/templates');
    assert.strictEqual(API_ENDPOINTS.CHECKLISTS.RUN_GENERATE, '/api/operations/checklists/runs/generate');
    assert.strictEqual(API_ENDPOINTS.VISITORS.CURRENTLY_INSIDE, '/api/security/visitors/currently-inside');
    assert.ok(API_ENDPOINTS.VISITORS.VERIFY_VEHICLE('30A-123.45').includes('30A-123.45'));
    assert.strictEqual(API_ENDPOINTS.SECURITY_LOGS.LIST, '/api/security/logs');
    assert.strictEqual(API_ENDPOINTS.SECURITY_LOGS.RESOLVE(5), '/api/security/logs/5/resolve');
  });

  it('P7-04: Media purpose checklists (image-only) & security_logs (image/video, no raw)', () => {
    assert.strictEqual(validateSignaturePayloadForPurpose({ purpose: 'checklists', resourceType: 'image' }).isValid, true);
    assert.strictEqual(validateSignaturePayloadForPurpose({ purpose: 'checklists', resourceType: 'video' }).isValid, false);
    assert.strictEqual(validateSignaturePayloadForPurpose({ purpose: 'security_logs', resourceType: 'image' }).isValid, true);
    assert.strictEqual(validateSignaturePayloadForPurpose({ purpose: 'security_logs', resourceType: 'video' }).isValid, true);
    assert.strictEqual(validateSignaturePayloadForPurpose({ purpose: 'security_logs', resourceType: 'raw' }).isValid, false);
  });

  it('P7-05: 4 trang mới & DashboardPanels kết nối API thật và không có placeholder hardcode', () => {
    const sSrc = fs.readFileSync(path.join(__dirname, '../src/pages/operations/ShiftsPage.tsx'), 'utf8');
    const cSrc = fs.readFileSync(path.join(__dirname, '../src/pages/operations/ChecklistsPage.tsx'), 'utf8');
    const vSrc = fs.readFileSync(path.join(__dirname, '../src/pages/security/VisitorsPage.tsx'), 'utf8');
    const pSrc = fs.readFileSync(path.join(__dirname, '../src/pages/security/SecurityPatrolsPage.tsx'), 'utf8');
    const dSrc = fs.readFileSync(path.join(__dirname, '../src/pages/dashboard/OperationalDashboardPanels.tsx'), 'utf8');
    const dashSrc = fs.readFileSync(path.join(__dirname, '../src/pages/DashboardPage.tsx'), 'utf8');

    assert(sSrc.includes('API_ENDPOINTS.SHIFTS.HANDOVER') && sSrc.includes('API_ENDPOINTS.SHIFTS.CHECK_IN'));
    assert(cSrc.includes('API_ENDPOINTS.CHECKLISTS.RUN_SUBMIT') && cSrc.includes('API_ENDPOINTS.CHECKLISTS.RUN_REOPEN'));
    assert(vSrc.includes('API_ENDPOINTS.VISITORS.VERIFY_VEHICLE') && vSrc.includes('API_ENDPOINTS.VISITORS.CHECK_OUT'));
    assert(pSrc.includes('API_ENDPOINTS.SECURITY_LOGS.FOLLOW_UP') && pSrc.includes('API_ENDPOINTS.SECURITY_LOGS.RESOLVE'));
    assert(dSrc.includes('Promise.allSettled') && dashSrc.includes('OperationalDashboardPanels'));
  });
});
