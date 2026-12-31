// =========================================================================
// KM-ADMIN-01 — AI KNOWLEDGE MANAGEMENT ADMIN CONSOLE UNIT & CONTRACT TESTS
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
  AI_INDEXING_HONEST_STATUS,
  canUserApproveDocument,
  getEffectiveStateMeta,
  getKnowledgeDocumentUiActions,
  isDocumentInUserDepartmentScope,
  validateKnowledgeFormInput,
  validateKnowledgeUploadFile,
  validateReviewReason,
} from '../src/utils/knowledgeBase.ts';
import { validateMediaCandidateFile } from '../src/utils/mediaUpload.ts';

describe('KM-ADMIN-01 — AI Knowledge Management Admin Console', () => {
  it('KM-01: MENU_ITEMS & AppRoutes mount /admin/knowledge-base with exact RBAC permissions', () => {
    const item = MENU_ITEMS.find((m) => m.path === '/admin/knowledge-base');
    assert(item, 'Thiếu mục menu /admin/knowledge-base');
    assert.deepStrictEqual(item.roles, ['ADMIN', 'STAFF']);
    assert.deepStrictEqual(item.requiredAnyPermissions, [
      'documents.manage',
      'documents.review',
      'documents.publish',
      'documents.withdraw',
    ]);

    const routesSrc = fs.readFileSync(path.join(__dirname, '../src/routes/AppRoutes.tsx'), 'utf8');
    assert(routesSrc.includes('path="/admin/knowledge-base"'));
    assert(routesSrc.includes('KnowledgeBaseAdminPage'));
  });

  it('KM-02: API_ENDPOINTS exports full KM-ADMIN-01 governance endpoints', () => {
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.SUMMARY, '/api/documents/summary');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.EXTRACT_PREVIEW(7), '/api/documents/7/extract-preview');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.TRANSCRIPTION(7), '/api/documents/7/transcription');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.SUBMIT_REVIEW(7), '/api/documents/7/submit-review');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.APPROVE(7), '/api/documents/7/approve');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.REJECT(7), '/api/documents/7/reject');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.REQUEST_CHANGES(7), '/api/documents/7/request-changes');
    assert.strictEqual(API_ENDPOINTS.DOCUMENTS.WITHDRAW(7), '/api/documents/7/withdraw');
  });

  it('KM-03: validateKnowledgeUploadFile accepts .md/.txt/.pdf/images <= 10MB and rejects unsupported office/oversized/empty files', () => {
    assert.deepStrictEqual(validateKnowledgeUploadFile({ name: 'noi-quy.md', size: 2048 }), {
      isValid: true,
      kind: 'text_import',
      extension: 'md',
    });
    assert.deepStrictEqual(validateKnowledgeUploadFile({ name: 'huong-dan.txt', size: 1024 }), {
      isValid: true,
      kind: 'text_import',
      extension: 'txt',
    });
    assert.deepStrictEqual(validateKnowledgeUploadFile({ name: 'quy-che.pdf', size: 5 * 1024 * 1024 }), {
      isValid: true,
      kind: 'attachment',
      extension: 'pdf',
    });
    assert.deepStrictEqual(validateKnowledgeUploadFile({ name: 'scan.png', size: 500_000 }), {
      isValid: true,
      kind: 'attachment',
      extension: 'png',
    });

    for (const ext of ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'exe']) {
      const res = validateKnowledgeUploadFile({ name: `bad.${ext}`, size: 4096 });
      assert.strictEqual(res.isValid, false, `Phải từ chối .${ext}`);
    }
    assert.strictEqual(validateKnowledgeUploadFile({ name: 'empty.pdf', size: 0 }).isValid, false);
    assert.strictEqual(
      validateKnowledgeUploadFile({ name: 'huge.pdf', size: 10 * 1024 * 1024 + 1 }).isValid,
      false
    );
    assert.strictEqual(
      validateKnowledgeUploadFile({ name: 'big.md', size: 1024 * 1024 + 1 }).isValid,
      false
    );
  });

  it('KM-04: validateKnowledgeFormInput enforces INTERNAL_SOP=STAFF_ONLY, documentCode, dates and content/attachment', () => {
    assert.strictEqual(
      validateKnowledgeFormInput(
        {
          title: 'Nội quy chung cư',
          documentCode: 'KB-REG-001',
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          content: 'Nội dung hợp lệ.',
        },
        false
      ),
      ''
    );

    assert.notStrictEqual(
      validateKnowledgeFormInput(
        {
          title: 'SOP nội bộ',
          category: 'INTERNAL_SOP',
          visibility: 'RESIDENTS',
          content: 'Không được hiển thị cho cư dân.',
        },
        false
      ),
      ''
    );

    assert.notStrictEqual(
      validateKnowledgeFormInput(
        {
          title: 'Sai mã',
          documentCode: 'a!',
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          content: 'Nội dung',
        },
        false
      ),
      ''
    );

    assert.notStrictEqual(
      validateKnowledgeFormInput(
        {
          title: 'Thiếu nội dung và tệp',
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          content: '   ',
        },
        false
      ),
      ''
    );

    assert.notStrictEqual(
      validateKnowledgeFormInput(
        {
          title: 'Sai ngày',
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          effectiveFrom: '2027-02-01',
          effectiveTo: '2027-01-01',
          content: 'Nội dung',
        },
        false
      ),
      ''
    );
  });

  it('KM-05: validateReviewReason rejects short, oversized and Base64 strings', () => {
    assert.strictEqual(validateReviewReason('Cần bổ sung chữ ký số.'), '');
    assert.notStrictEqual(validateReviewReason('ngắn'), '');
    assert.notStrictEqual(validateReviewReason('x'.repeat(501)), '');
    assert.notStrictEqual(validateReviewReason('data:image/png;base64,iVBORw0KGgo='), '');
  });

  it('KM-06: getEffectiveStateMeta classifies ACTIVE, FUTURE, EXPIRED and NOT_PUBLISHED', () => {
    const now = new Date('2026-12-30T00:00:00Z');
    assert.strictEqual(getEffectiveStateMeta({ status: 'DRAFT' }, now).state, 'NOT_PUBLISHED');
    assert.strictEqual(getEffectiveStateMeta({ status: 'PENDING_REVIEW' }, now).state, 'NOT_PUBLISHED');
    assert.strictEqual(
      getEffectiveStateMeta({ status: 'PUBLISHED', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: '2027-01-01T00:00:00Z' }, now).state,
      'ACTIVE'
    );
    assert.strictEqual(
      getEffectiveStateMeta({ status: 'PUBLISHED', effectiveFrom: '2027-02-01T00:00:00Z' }, now).state,
      'FUTURE'
    );
    assert.strictEqual(
      getEffectiveStateMeta({ status: 'PUBLISHED', effectiveTo: '2026-11-01T00:00:00Z' }, now).state,
      'EXPIRED'
    );
  });

  it('KM-07: canUserApproveDocument enforces strict Maker-Checker even for ADMIN', () => {
    const admin = {
      id: 1,
      role: 'ADMIN',
      username: 'admin1',
      fullName: 'Admin',
      permissions: ['documents.view', 'documents.manage', 'documents.review', 'documents.publish'],
    };
    const tech = {
      id: 2,
      role: 'STAFF',
      department: 'TECHNICAL',
      username: 'tech1',
      fullName: 'Tech',
      permissions: ['documents.view'],
    };
    assert.strictEqual(
      canUserApproveDocument({ status: 'PENDING_REVIEW', createdById: 1, submittedById: 1 }, admin).allowed,
      false,
      'ADMIN không được tự phê duyệt tài liệu do mình tạo'
    );
    assert.strictEqual(
      canUserApproveDocument({ status: 'PENDING_REVIEW', createdById: 9, submittedById: 1 }, admin).allowed,
      false,
      'ADMIN không được tự phê duyệt tài liệu do mình gửi duyệt'
    );
    assert.strictEqual(
      canUserApproveDocument({ status: 'PENDING_REVIEW', createdById: 9, submittedById: 9 }, admin).allowed,
      true
    );
    assert.strictEqual(
      canUserApproveDocument({ status: 'PENDING_REVIEW', createdById: 9, submittedById: 9 }, tech).allowed,
      false
    );
  });

  it('KM-08: Console UI displays honest AI indexing banner and wires Maker-Checker + StatCard colorScheme', () => {
    assert.strictEqual(
      AI_INDEXING_HONEST_STATUS,
      'Chưa lập chỉ mục (RAG Wave 2 mặc định TẮT hoặc tài liệu chưa đủ điều kiện)'
    );
    const pageSrc = fs.readFileSync(
      path.join(__dirname, '../src/pages/knowledge-base/KnowledgeBaseAdminPage.tsx'),
      'utf8'
    );
    const detailSrc = fs.readFileSync(
      path.join(__dirname, '../src/pages/knowledge-base/KnowledgeDetailModal.tsx'),
      'utf8'
    );
    assert(pageSrc.includes('AI_INDEXING_HONEST_STATUS'));
    assert(pageSrc.includes('colorScheme='));
    assert(!pageSrc.includes('accent="indigo" />'));
    assert(detailSrc.includes('Phê duyệt & Phát hành'));
    assert(detailSrc.includes('Thu hồi tài liệu'));
    assert(detailSrc.includes('manualTranscriptionText'));
    assert(detailSrc.includes("(doc.status === 'DRAFT' || doc.status === 'REJECTED')"));
  });

  it('KM-09: Purpose-aware image upload limits allow 10MB for documents and retain 5MB for other purposes (P1-03)', () => {
    const img6Mb = { name: 'notice.png', type: 'image/png', size: 6 * 1024 * 1024 };
    const img10Mb = { name: 'notice.png', type: 'image/png', size: 10 * 1024 * 1024 };
    const imgOver10Mb = { name: 'notice.png', type: 'image/png', size: 10 * 1024 * 1024 + 1 };
    const img5Mb = { name: 'ticket.png', type: 'image/png', size: 5 * 1024 * 1024 };

    assert.strictEqual(validateMediaCandidateFile(img6Mb, { purpose: 'documents' }).isValid, true);
    assert.strictEqual(validateMediaCandidateFile(img10Mb, { purpose: 'documents' }).isValid, true);
    assert.strictEqual(validateMediaCandidateFile(imgOver10Mb, { purpose: 'documents' }).isValid, false);
    assert.strictEqual(validateMediaCandidateFile(img5Mb, { purpose: 'tickets' }).isValid, true);
    assert.strictEqual(validateMediaCandidateFile(img6Mb, { purpose: 'tickets' }).isValid, false);
    assert.strictEqual(validateMediaCandidateFile(img6Mb).isValid, false);
  });

  it('KM-10: Legacy DocumentsPage removes direct DRAFT publish and PUBLISHED archive bypasses (P0-01, P0-02)', () => {
    const legacySrc = fs.readFileSync(
      path.join(__dirname, '../src/pages/documents/DocumentsPage.tsx'),
      'utf8'
    );
    assert.strictEqual(legacySrc.includes('API_ENDPOINTS.DOCUMENTS.PUBLISH'), false);
    assert.strictEqual(legacySrc.includes("d.status !== 'ARCHIVED'"), false);
    assert(legacySrc.includes("d.status === 'DRAFT' || d.status === 'REJECTED' || d.status === 'WITHDRAWN'"));
    assert(legacySrc.includes('/admin/knowledge-base'));
  });

  it('KM-11: Same-department STAFF with documents.manage sees own-department lifecycle actions (AUD-C02)', () => {
    const opsStaff = {
      id: 21,
      role: 'STAFF',
      department: 'OPERATIONS',
      username: 'ops1',
      fullName: 'Ops Staff',
      permissions: ['documents.view', 'documents.manage'],
    };

    const draftActions = getKnowledgeDocumentUiActions({ status: 'DRAFT', ownerDepartment: 'OPERATIONS' }, opsStaff);
    assert.strictEqual(draftActions.inScope, true);
    assert.strictEqual(draftActions.canExtractPreview, true);
    assert.strictEqual(draftActions.canEditDraft, true);
    assert.strictEqual(draftActions.canEditTranscription, true);
    assert.strictEqual(draftActions.canSubmitReview, true);
    assert.strictEqual(draftActions.canArchive, true);
    assert.strictEqual(draftActions.canOpenReviewConsole, true);
    assert.strictEqual(draftActions.canReviewActions, false);
    assert.strictEqual(draftActions.canWithdraw, false);

    const pubActions = getKnowledgeDocumentUiActions({ status: 'PUBLISHED', ownerDepartment: 'OPERATIONS' }, opsStaff);
    assert.strictEqual(pubActions.canCreateNewVersion, true);
    assert.strictEqual(pubActions.canArchive, false);
    assert.strictEqual(pubActions.canWithdraw, false);
    assert.strictEqual(pubActions.canOpenReviewConsole, false);
  });

  it('KM-12: Cross-department STAFF does not see version or review actions on another department document (AUD-C02)', () => {
    const techStaff = {
      id: 22,
      role: 'STAFF',
      department: 'TECHNICAL',
      username: 'tech1',
      fullName: 'Tech Staff',
      permissions: ['documents.view', 'documents.manage', 'documents.review', 'documents.publish', 'documents.withdraw'],
    };
    const foreignPub = { status: 'PUBLISHED', ownerDepartment: 'OPERATIONS' };
    const foreignPending = { status: 'PENDING_REVIEW', ownerDepartment: 'SECURITY', createdById: 99, submittedById: 99 };

    const pubActions = getKnowledgeDocumentUiActions(foreignPub, techStaff);
    assert.strictEqual(pubActions.inScope, false);
    assert.strictEqual(pubActions.canCreateNewVersion, false);
    assert.strictEqual(pubActions.canOpenReviewConsole, false);
    assert.strictEqual(pubActions.canWithdraw, false);
    assert.strictEqual(pubActions.canArchive, false);

    const pendingActions = getKnowledgeDocumentUiActions(foreignPending, techStaff);
    assert.strictEqual(pendingActions.canReviewActions, false);
    assert.strictEqual(pendingActions.canEditDraft, false);
    assert.strictEqual(canUserApproveDocument(foreignPending, techStaff).allowed, false);
  });

  it('KM-13: STAFF with missing/non-maker department or document missing ownerDepartment fails closed (AUD-C02)', () => {
    const staffNoDept = {
      id: 23,
      role: 'STAFF',
      department: null,
      username: 'nodept',
      fullName: 'No Dept',
      permissions: ['documents.view', 'documents.manage', 'documents.review', 'documents.publish'],
    };
    const otherStaff = {
      id: 24,
      role: 'STAFF',
      department: 'OTHER',
      username: 'other1',
      fullName: 'Other Staff',
      permissions: ['documents.view', 'documents.manage'],
    };
    const opsStaff = {
      id: 25,
      role: 'STAFF',
      department: 'OPERATIONS',
      username: 'ops2',
      fullName: 'Ops Staff',
      permissions: ['documents.view', 'documents.manage'],
    };

    assert.strictEqual(isDocumentInUserDepartmentScope({ ownerDepartment: 'OPERATIONS' }, staffNoDept), false);
    assert.strictEqual(isDocumentInUserDepartmentScope({ ownerDepartment: 'OTHER' }, otherStaff), false);
    assert.strictEqual(isDocumentInUserDepartmentScope({ ownerDepartment: null }, opsStaff), false);
    assert.strictEqual(isDocumentInUserDepartmentScope({ ownerDepartment: undefined }, opsStaff), false);

    const failClosed = getKnowledgeDocumentUiActions({ status: 'PUBLISHED', ownerDepartment: null }, opsStaff);
    assert.strictEqual(failClosed.canCreateNewVersion, false);
    assert.strictEqual(failClosed.canOpenReviewConsole, false);
  });

  it('KM-14: ADMIN sees only actions permitted by actual permissions and keeps strict Maker-Checker (AUD-C02)', () => {
    const adminNoWithdraw = {
      id: 30,
      role: 'ADMIN',
      username: 'admin_partial',
      fullName: 'Admin Partial',
      permissions: ['documents.view', 'documents.manage', 'documents.review', 'documents.publish'],
    };
    const pubDoc = { status: 'PUBLISHED', ownerDepartment: 'SECURITY' };
    const pubActions = getKnowledgeDocumentUiActions(pubDoc, adminNoWithdraw);
    assert.strictEqual(pubActions.inScope, true);
    assert.strictEqual(pubActions.canCreateNewVersion, true);
    assert.strictEqual(pubActions.canWithdraw, false);
    assert.strictEqual(pubActions.canOpenReviewConsole, false);

    const adminFull = {
      id: 31,
      role: 'ADMIN',
      username: 'admin_full',
      fullName: 'Admin Full',
      permissions: ['documents.view', 'documents.manage', 'documents.review', 'documents.publish', 'documents.withdraw'],
    };
    const fullPubActions = getKnowledgeDocumentUiActions(pubDoc, adminFull);
    assert.strictEqual(fullPubActions.canWithdraw, true);
    assert.strictEqual(fullPubActions.canOpenReviewConsole, true);
    assert.strictEqual(
      canUserApproveDocument({ status: 'PENDING_REVIEW', ownerDepartment: 'SECURITY', createdById: 31 }, adminFull).allowed,
      false
    );
  });

  it('KM-15: RESIDENT receives zero management actions and UI components wire getKnowledgeDocumentUiActions (AUD-C02)', () => {
    const resident = {
      id: 40,
      role: 'RESIDENT',
      username: 'res1',
      fullName: 'Resident',
      permissions: ['documents.view'],
    };
    const actions = getKnowledgeDocumentUiActions({ status: 'PUBLISHED', ownerDepartment: 'OPERATIONS' }, resident);
    assert.strictEqual(actions.inScope, false);
    assert.strictEqual(actions.canManageInScope, false);
    assert.strictEqual(actions.canReviewInScope, false);
    assert.strictEqual(actions.canWithdrawInScope, false);
    assert.strictEqual(actions.canCreateNewVersion, false);
    assert.strictEqual(actions.canArchive, false);
    assert.strictEqual(actions.canOpenReviewConsole, false);

    const detailSrc = fs.readFileSync(
      path.join(__dirname, '../src/pages/knowledge-base/KnowledgeDetailModal.tsx'),
      'utf8'
    );
    const legacySrc = fs.readFileSync(
      path.join(__dirname, '../src/pages/documents/DocumentsPage.tsx'),
      'utf8'
    );
    assert(detailSrc.includes('getKnowledgeDocumentUiActions(doc, activeUser)'));
    assert(detailSrc.includes('uiActions.canCreateNewVersion'));
    assert(detailSrc.includes('uiActions.canReviewActions'));
    assert(detailSrc.includes('uiActions.canWithdraw'));
    assert(detailSrc.includes('uiActions.canEditDraft'));
    assert(legacySrc.includes('getKnowledgeDocumentUiActions(d, activeUser)'));
    assert(legacySrc.includes('actions.canOpenReviewConsole'));
    assert(legacySrc.includes('actions.canCreateNewVersion'));
    assert(legacySrc.includes('actions.canArchive'));
    assert(legacySrc.includes('d.hasAttachment'));
  });
});
