import { test, expect } from '@playwright/test';
import { apiCall, hydrateUiSession, loginViaApi } from './helpers';

test.describe('E2E-09: AI Knowledge Management Admin Console (KM-ADMIN-01)', () => {
  test('Full governance lifecycle: create, preview, submit-review, Maker-Checker, approve, resident view, INTERNAL_SOP block, withdraw & expired exclusion', async ({ browser, request }) => {
    const tag = `${Date.now()}`;
    const docCode = `E2E-KM-${tag.slice(-6)}`;
    const docTitle = `Hướng dẫn E2E tri thức ${tag}`;
    const sopCode = `E2E-SOP-${tag.slice(-6)}`;
    const expCode = `E2E-EXP-${tag.slice(-6)}`;

    const adminTok = (await loginViaApi(request, 'e2e_admin')).token;
    const recepTok = (await loginViaApi(request, 'e2e_reception')).token;
    const opsTok = (await loginViaApi(request, 'e2e_operations')).token;
    const techTok = (await loginViaApi(request, 'e2e_tech')).token;
    const resTok = (await loginViaApi(request, 'e2e_resident')).token;

    // 1. e2e_admin visits /admin/knowledge-base and verifies honest AI indexing banner
    const adminCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    try {
      await hydrateUiSession(adminPage, request, 'e2e_admin', '/admin/knowledge-base');
      await expect(adminPage.locator('body')).toContainText('Quản lý tri thức AI');
      await expect(adminPage.locator('body')).toContainText('AI indexing: Not implemented yet (RAG Wave 2 pending)');
    } finally {
      await adminCtx.close();
    }

    // 2. e2e_operations creates draft, runs extract-preview, submits for review
    const createRes = await apiCall(request, 'POST', '/api/documents', opsTok, {
      title: docTitle,
      documentCode: docCode,
      category: 'UTILITY_GUIDE',
      visibility: 'RESIDENTS',
      ownerDepartment: 'OPERATIONS',
      sourceAuthority: 'Ban Quản Lý Tòa Nhà',
      sourceReference: `E2E-REF-${tag.slice(-6)}`,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      content: '# Hướng dẫn E2E\nNội dung kiểm thử đầy đủ quy trình Quản lý tri thức AI.',
    });
    expect(createRes.status).toBe(201);
    const docId = createRes.body.data.id;

    const previewRes = await apiCall(request, 'POST', `/api/documents/${docId}/extract-preview`, opsTok);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body?.data?.ingestionStatus).toBe('EXTRACTED');

    const submitRes = await apiCall(request, 'POST', `/api/documents/${docId}/submit-review`, opsTok);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body?.data?.status).toBe('PENDING_REVIEW');

    // 3. e2e_tech blocked from /admin/knowledge-base UI and approve API
    const techCtx = await browser.newContext();
    const techPage = await techCtx.newPage();
    try {
      await hydrateUiSession(techPage, request, 'e2e_tech', '/admin/knowledge-base');
      await expect(techPage.locator('body')).toContainText(/Từ chối truy cập|Không có quyền|403/i);
    } finally {
      await techCtx.close();
    }
    expect((await apiCall(request, 'POST', `/api/documents/${docId}/approve`, techTok)).status).toBe(403);

    // Maker-Checker: RECEPTION (holds manage + review + publish) self-approve blocked (403 MAKER_CHECKER_VIOLATION)
    const ownCode = `E2E-MC-${tag.slice(-6)}`;
    const ownDraft = await apiCall(request, 'POST', '/api/documents', recepTok, {
      title: `Tài liệu tự duyệt ${tag}`,
      documentCode: ownCode,
      category: 'REGULATIONS',
      visibility: 'RESIDENTS',
      sourceAuthority: 'Ban Quản Lý Tòa Nhà',
      sourceReference: `MC-${tag.slice(-6)}`,
      content: 'Kiểm thử Maker-Checker không cho tự phê duyệt.',
    });
    expect(ownDraft.status).toBe(201);
    const ownId = ownDraft.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${ownId}/submit-review`, recepTok)).status).toBe(200);
    const selfApprove = await apiCall(request, 'POST', `/api/documents/${ownId}/approve`, recepTok);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body?.code).toBe('MAKER_CHECKER_VIOLATION');

    // 4. e2e_admin reviews and approves e2e_operations doc via UI
    const reviewerCtx = await browser.newContext();
    const reviewerPage = await reviewerCtx.newPage();
    try {
      await hydrateUiSession(reviewerPage, request, 'e2e_admin', '/admin/knowledge-base');
      await reviewerPage.getByRole('button', { name: /Hàng đợi phê duyệt/ }).click();
      const row = reviewerPage.locator('tr', { hasText: docCode });
      await expect(row).toBeVisible();
      await row.getByRole('button', { name: 'Xem & Xử lý' }).click();
      await expect(reviewerPage.getByRole('dialog')).toContainText(docTitle);
      await reviewerPage.getByRole('button', { name: 'Phê duyệt & Phát hành' }).click();
      await expect(reviewerPage.locator('body')).toContainText('Đã phê duyệt và phát hành tài liệu');
    } finally {
      await reviewerCtx.close();
    }

    // 5. e2e_resident sees published doc on /resident/documents
    const resCtx = await browser.newContext();
    const resPage = await resCtx.newPage();
    try {
      await hydrateUiSession(resPage, request, 'e2e_resident', '/resident/documents');
      await expect(resPage.locator('body')).toContainText(docTitle);
    } finally {
      await resCtx.close();
    }

    // 6. INTERNAL_SOP / STAFF_ONLY blocked for resident (403)
    const sopCreate = await apiCall(request, 'POST', '/api/documents', opsTok, {
      title: `SOP nội bộ E2E ${tag}`,
      documentCode: sopCode,
      category: 'INTERNAL_SOP',
      visibility: 'STAFF_ONLY',
      sourceAuthority: 'Ban Quản Lý Tòa Nhà',
      sourceReference: `SOP-${tag.slice(-6)}`,
      content: 'Quy trình nội bộ không dành cho cư dân.',
    });
    expect(sopCreate.status).toBe(201);
    const sopId = sopCreate.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${sopId}/submit-review`, opsTok)).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/documents/${sopId}/approve`, adminTok)).status).toBe(200);
    expect((await apiCall(request, 'GET', `/api/documents/${sopId}`, resTok)).status).toBe(403);

    // 7. Expired doc excluded from resident list and detail (403)
    const expCreate = await apiCall(request, 'POST', '/api/documents', opsTok, {
      title: `Tài liệu hết hạn E2E ${tag}`,
      documentCode: expCode,
      category: 'REGULATIONS',
      visibility: 'RESIDENTS',
      sourceAuthority: 'Ban Quản Lý Tòa Nhà',
      sourceReference: `EXP-${tag.slice(-6)}`,
      effectiveFrom: '2025-01-01T00:00:00.000Z',
      effectiveTo: '2025-12-31T23:59:59.000Z',
      content: 'Tài liệu đã hết hiệu lực.',
    });
    expect(expCreate.status).toBe(201);
    const expId = expCreate.body.data.id;
    expect((await apiCall(request, 'POST', `/api/documents/${expId}/submit-review`, opsTok)).status).toBe(200);
    expect((await apiCall(request, 'POST', `/api/documents/${expId}/approve`, adminTok)).status).toBe(200);
    expect((await apiCall(request, 'GET', `/api/documents/${expId}`, resTok)).status).toBe(403);
    const resListExp = await apiCall(request, 'GET', `/api/documents?search=${expCode}`, resTok);
    expect((resListExp.body?.data || []).some((d: any) => d.id === expId)).toBe(false);

    // 8. e2e_admin withdraws published doc -> e2e_resident immediately blocked (403)
    const withdrawRes = await apiCall(request, 'POST', `/api/documents/${docId}/withdraw`, adminTok, {
      reason: 'Thu hồi tài liệu kiểm thử E2E sau khi xác minh.',
    });
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body?.data?.status).toBe('WITHDRAWN');
    expect((await apiCall(request, 'GET', `/api/documents/${docId}`, resTok)).status).toBe(403);
    const resListAfter = await apiCall(request, 'GET', `/api/documents?search=${docCode}`, resTok);
    expect((resListAfter.body?.data || []).some((d: any) => d.id === docId)).toBe(false);
  });
});
