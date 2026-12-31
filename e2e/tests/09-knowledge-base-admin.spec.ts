import { test, expect } from '@playwright/test';
import { apiCall, hydrateUiSession, loginViaApi } from './helpers';

test.describe('E2E-09: KM-ADMIN-02A Security Hardening & Department-Scoped Document Governance', () => {
  test('All 12 mandatory RBAC, Maker-Checker, scope, audit, extraction & lifecycle scenarios', async ({ browser, request }) => {
    const tag = `${Date.now()}`;
    const shortTag = tag.slice(-6);
    const recepCode = `E2E-REC-${shortTag}`;
    const techCode = `E2E-TEC-${shortTag}`;
    const secSopCode = `E2E-SEC-${shortTag}`;
    const accCode = `E2E-ACC-${shortTag}`;
    const opsCode = `E2E-OPS-${shortTag}`;
    const opsTitle = `Hướng dẫn E2E vận hành ${tag}`;
    const expCode = `E2E-EXP-${shortTag}`;

    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const recepTok = (await loginViaApi(request, 'e2e_reception')).token;
    const techTok = (await loginViaApi(request, 'e2e_tech')).token;
    const secTok = (await loginViaApi(request, 'e2e_security')).token;
    const accTok = (await loginViaApi(request, 'e2e_accounting')).token;
    const opsTok = (await loginViaApi(request, 'e2e_operations')).token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;

    // 1. RECEPTION creates a resident-facing draft; direct self-publication is rejected
    const recepDraft = await apiCall(request, 'POST', '/api/documents', recepTok, {
      title: `Thông báo lễ tân E2E ${tag}`,
      documentCode: recepCode,
      category: 'RESIDENT_INFO',
      visibility: 'RESIDENTS',
      sourceAuthority: 'Lễ tân tòa nhà',
      sourceReference: `LT-${shortTag}`,
      content: 'Nội dung thông báo cư dân từ bộ phận Lễ tân.',
    });
    expect(recepDraft.status).toBe(201);
    expect(recepDraft.body?.data?.ownerDepartment).toBe('RECEPTION');
    const recepDocId = recepDraft.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${recepDocId}/publish`, recepTok)).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/documents/${recepDocId}/approve`, recepTok)).status).toBe(403);
    const adminDirectDraftPub = await apiCall(request, 'POST', `/api/documents/${recepDocId}/publish`, adminTok);
    expect(adminDirectDraftPub.status).toBe(409);
    expect(adminDirectDraftPub.body?.code).toBe('REVIEW_REQUIRED');

    // 3. TECHNICAL creates a maintenance document within TECHNICAL ownership scope
    const techDraft = await apiCall(request, 'POST', '/api/documents', techTok, {
      title: `Quy trình bảo trì E2E ${tag}`,
      documentCode: techCode,
      category: 'INTERNAL_SOP',
      sourceAuthority: 'Phòng Kỹ thuật',
      sourceReference: `KT-${shortTag}`,
      content: 'Quy trình bảo trì thang máy nội bộ của kỹ thuật.',
    });
    expect(techDraft.status).toBe(201);
    expect(techDraft.body?.data?.ownerDepartment).toBe('TECHNICAL');
    expect(techDraft.body?.data?.visibility).toBe('STAFF_ONLY');
    const techDocId = techDraft.body.data.id;

    // 4. SECURITY creates an INTERNAL_SOP within SECURITY ownership scope
    const secDraft = await apiCall(request, 'POST', '/api/documents', secTok, {
      title: `Quy trình an ninh E2E ${tag}`,
      documentCode: secSopCode,
      category: 'INTERNAL_SOP',
      sourceAuthority: 'Bộ phận An ninh',
      sourceReference: `AN-${shortTag}`,
      content: 'Quy trình kiểm soát ra vào nội bộ của An ninh.',
    });
    expect(secDraft.status).toBe(201);
    expect(secDraft.body?.data?.ownerDepartment).toBe('SECURITY');
    expect(secDraft.body?.data?.visibility).toBe('STAFF_ONLY');
    const secDocId = secDraft.body.data.id;

    // 5. ACCOUNTING creates a financial-policy document within ACCOUNTING scope
    const accDraft = await apiCall(request, 'POST', '/api/documents', accTok, {
      title: `Chính sách biểu phí E2E ${tag}`,
      documentCode: accCode,
      category: 'REGULATIONS',
      visibility: 'STAFF_ONLY',
      sourceAuthority: 'Phòng Kế toán',
      sourceReference: `TC-${shortTag}`,
      content: 'Chính sách hạch toán nội bộ phòng Kế toán.',
    });
    expect(accDraft.status).toBe(201);
    expect(accDraft.body?.data?.ownerDepartment).toBe('ACCOUNTING');
    const accDocId = accDraft.body.data.id;

    // 6. TECHNICAL cannot read or download SECURITY INTERNAL_SOP
    expect((await apiCall(request, 'GET', `/api/documents/${secDocId}`, techTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', `/api/documents/${secDocId}/download`, techTok)).status).toBe(403);
    const techSearchSec = await apiCall(request, 'GET', `/api/documents?search=${secSopCode}`, techTok);
    expect((techSearchSec.body?.data || []).some((d: any) => d.id === secDocId)).toBe(false);

    // 7. SECURITY cannot edit ACCOUNTING documents
    expect((await apiCall(request, 'PUT', `/api/documents/${accDocId}`, secTok, { description: 'Sửa trái phép' })).status).toBe(403);
    expect((await apiCall(request, 'POST', `/api/documents/${accDocId}/submit-review`, secTok)).status).toBe(403);

    // 8. STAFF without audit_logs.view cannot access raw audit history
    const techOwnDetail = await apiCall(request, 'GET', `/api/documents/${techDocId}`, techTok);
    expect(techOwnDetail.status).toBe(200);
    expect(techOwnDetail.body?.data?.auditHistory).toBeUndefined();
    const adminCheckAudit = await apiCall(request, 'GET', `/api/documents/${techDocId}`, adminTok);
    expect(adminCheckAudit.status).toBe(200);
    expect(Array.isArray(adminCheckAudit.body?.data?.auditHistory)).toBe(true);

    // 9. ADMIN independently reviews and publishes a valid submitted document via UI
    const opsDraft = await apiCall(request, 'POST', '/api/documents', opsTok, {
      title: opsTitle,
      documentCode: opsCode,
      category: 'UTILITY_GUIDE',
      visibility: 'RESIDENTS',
      sourceAuthority: 'Phòng Vận hành',
      sourceReference: `VH-${shortTag}`,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      content: '# Hướng dẫn vận hành\nNội dung chính thức dành cho cư dân.',
    });
    expect(opsDraft.status).toBe(201);
    const opsDocId = opsDraft.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${opsDocId}/extract-preview`, opsTok)).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/documents/${opsDocId}/submit-review`, opsTok)).status).toBe(200);

    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    try {
      await hydrateUiSession(adminPage, request, 'e2e_admin', '/admin/knowledge-base');
      await expect(adminPage.locator('body')).toContainText('Chưa lập chỉ mục (RAG Wave 2 mặc định TẮT hoặc tài liệu chưa đủ điều kiện)');
      await adminPage.getByRole('button', { name: /Hàng đợi phê duyệt/ }).click();
      const row = adminPage.locator('tr', { hasText: opsCode });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'Xem & Xử lý' }).click();
      await expect(adminPage.getByRole('dialog')).toContainText(opsTitle);
      await adminPage.getByRole('button', { name: 'Phê duyệt & Phát hành' }).click();
      await expect(adminPage.locator('body')).toContainText('Đã phê duyệt và phát hành tài liệu');
    } finally {
      await adminCtx.close();
    }

    // 2. OPERATIONS cannot archive an active published document (409 USE_WITHDRAW_FOR_PUBLISHED)
    const opsArchivePub = await apiCall(request, 'POST', `/api/documents/${opsDocId}/archive`, opsTok, {
      reason: 'Cố gắng gỡ tài liệu đang phát hành bằng archive',
    });
    expect(opsArchivePub.status).toBe(409);
    expect(opsArchivePub.body?.code).toBe('USE_WITHDRAW_FOR_PUBLISHED');

    // 12. Published documents cannot be modified by extract-preview (409)
    const reExtractPub = await apiCall(request, 'POST', `/api/documents/${opsDocId}/extract-preview`, opsTok);
    expect(reExtractPub.status).toBe(409);

    // 10. RESIDENT only sees eligible published resident documents
    const expDraft = await apiCall(request, 'POST', '/api/documents', opsTok, {
      title: `Hết hạn E2E ${tag}`,
      documentCode: expCode,
      category: 'REGULATIONS',
      visibility: 'RESIDENTS',
      sourceAuthority: 'Phòng Vận hành',
      sourceReference: `EXP-${shortTag}`,
      effectiveFrom: '2025-01-01T00:00:00.000Z',
      effectiveTo: '2025-12-31T23:59:59.000Z',
      content: 'Tài liệu đã hết hạn.',
    });
    expect(expDraft.status).toBe(201);
    const expDocId = expDraft.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${expDocId}/extract-preview`, opsTok)).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/documents/${expDocId}/submit-review`, opsTok)).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/documents/${expDocId}/approve`, adminTok)).status).toBe(200);

    const resCtx = await browser.newContext();
    const resPage = await resCtx.newPage();
    try {
      await hydrateUiSession(resPage, request, 'e2e_resident', '/resident/documents');
      await expect(resPage.locator('body')).toContainText(opsTitle);
      await expect(resPage.locator('body')).not.toContainText(`Hết hạn E2E ${tag}`);
    } finally {
      await resCtx.close();
    }
    expect((await apiCall(request, 'GET', `/api/documents/${secDocId}`, resTok)).status).toBe(403);
    expect((await apiCall(request, 'GET', `/api/documents/${expDocId}`, resTok)).status).toBe(403);

    // 11. File-only NOT_PROCESSED PDF cannot be submitted/approved/published
    const unprocList = await apiCall(request, 'GET', '/api/documents?search=E2E-UNPROC-PDF', opsTok);
    const unprocDoc = (unprocList.body?.data || []).find((d: any) => d.documentCode === 'E2E-UNPROC-PDF');
    expect(unprocDoc).toBeTruthy();
    expect(unprocDoc.ingestionStatus).toBe('NOT_PROCESSED');
    expect((await apiCall(request, 'POST', `/api/documents/${unprocDoc.id}/submit-review`, opsTok)).status).toBe(400);
    expect((await apiCall(request, 'POST', `/api/documents/${unprocDoc.id}/publish`, adminTok)).status).toBe(409);

    // Clean up test publication via authorized withdraw
    const withdrawRes = await apiCall(request, 'POST', `/api/documents/${opsDocId}/withdraw`, adminTok, {
      reason: 'Thu hồi sau khi hoàn tất kiểm thử E2E KM-ADMIN-02A.',
    });
    expect(withdrawRes.status).toBe(200);
    expect((await apiCall(request, 'GET', `/api/documents/${opsDocId}`, resTok)).status).toBe(403);
  });
});
