// =========================================================================
// TIỆN ÍCH THUẦN CHO PHÂN HỆ QUẢN LÝ TRI THỨC AI (KM-ADMIN-01)
// Dùng chung cho UI Quản lý tri thức AI & unit tests (web/test/knowledge-base-admin.test.js)
// =========================================================================

import { hasPermission } from './auth/rbac.ts';
import type { StoredUser } from './auth/types.ts';

export const AI_INDEXING_HONEST_STATUS = 'Chưa lập chỉ mục (RAG Wave 2 mặc định TẮT hoặc tài liệu chưa đủ điều kiện)';

export const KM_INDEXING_META: Record<
  string,
  { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'danger' }
> = {
  NOT_INDEXED: { label: 'Chưa lập chỉ mục', variant: 'neutral' },
  PENDING: { label: 'Đang chờ', variant: 'info' },
  PROCESSING: { label: 'Đang xử lý', variant: 'info' },
  INDEXED: { label: 'Đã lập chỉ mục', variant: 'success' },
  PARTIAL: { label: 'Một phần (FTS)', variant: 'warning' },
  FAILED: { label: 'Lỗi lập chỉ mục', variant: 'danger' },
  NOT_IMPLEMENTED: { label: 'Chưa kích hoạt', variant: 'warning' },
};

export const KM_MAX_TITLE_LENGTH = 200;
export const KM_MAX_DESCRIPTION_LENGTH = 1000;
export const KM_MAX_CONTENT_LENGTH = 100000;
export const KM_MAX_PROVENANCE_LENGTH = 200;
export const KM_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const KM_MAX_PDF_PAGES = 100;
export const KM_MIN_REASON_LENGTH = 5;
export const KM_MAX_REASON_LENGTH = 500;
export const KM_MIN_TRANSCRIPTION_LENGTH = 10;
export const KM_DOC_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{2,63}$/;

export const KM_TEXT_IMPORT_EXTENSIONS = ['md', 'txt'] as const;
export const KM_ATTACHMENT_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'] as const;
export const KM_UNSUPPORTED_OFFICE_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'rtf', 'zip', 'exe'] as const;

export const KM_CATEGORY_LABELS: Record<string, string> = {
  REGULATIONS: 'Nội quy chung cư',
  UTILITY_GUIDE: 'Hướng dẫn tiện ích',
  VEHICLE_PROCESS: 'Quy trình gửi xe',
  MOVE_IN_OUT: 'Chuyển đến/đi',
  FIRE_SAFETY: 'Phòng cháy chữa cháy',
  RESIDENT_INFO: 'Thông tin cư dân',
  INTERNAL_SOP: 'Quy trình nội bộ (STAFF_ONLY)',
  OTHER: 'Khác',
};

export const KM_DEPARTMENT_LABELS: Record<string, string> = {
  RECEPTION: 'Lễ tân & CSKH',
  TECHNICAL: 'Kỹ thuật',
  SECURITY: 'An ninh',
  ACCOUNTING: 'Kế toán',
  OPERATIONS: 'Vận hành',
  OTHER: 'Khác',
  UNASSIGNED: 'Chưa phân phòng ban',
};

export const KM_STATUS_META: Record<
  string,
  { label: string; variant: 'warning' | 'info' | 'success' | 'danger' | 'neutral' }
> = {
  DRAFT: { label: 'Bản nháp', variant: 'neutral' },
  PENDING_REVIEW: { label: 'Chờ phê duyệt', variant: 'warning' },
  PUBLISHED: { label: 'Đã phát hành', variant: 'success' },
  REJECTED: { label: 'Từ chối', variant: 'danger' },
  WITHDRAWN: { label: 'Đã thu hồi', variant: 'danger' },
  ARCHIVED: { label: 'Đã lưu trữ', variant: 'neutral' },
};

export const KM_INGESTION_META: Record<
  string,
  { label: string; variant: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  NOT_PROCESSED: { label: 'Chưa trích xuất', variant: 'neutral' },
  EXTRACTED: { label: 'Đã trích xuất', variant: 'success' },
  NEEDS_MANUAL_REVIEW: { label: 'Cần rà soát thủ công', variant: 'warning' },
  FAILED: { label: 'Lỗi trích xuất', variant: 'danger' },
};

export type KmEffectiveState = 'NOT_PUBLISHED' | 'ACTIVE' | 'FUTURE' | 'EXPIRED';

export function getEffectiveStateMeta(
  doc: { status?: string; effectiveFrom?: string | null; effectiveTo?: string | null },
  now: Date = new Date()
): { state: KmEffectiveState; label: string; variant: 'success' | 'info' | 'danger' | 'neutral' } {
  if (doc.status !== 'PUBLISHED') {
    return { state: 'NOT_PUBLISHED', label: 'Chưa phát hành', variant: 'neutral' };
  }
  const nowMs = now.getTime();
  const fromMs = doc.effectiveFrom ? new Date(doc.effectiveFrom).getTime() : NaN;
  const toMs = doc.effectiveTo ? new Date(doc.effectiveTo).getTime() : NaN;
  if (!Number.isNaN(fromMs) && nowMs < fromMs) {
    return { state: 'FUTURE', label: 'Sắp có hiệu lực', variant: 'info' };
  }
  if (!Number.isNaN(toMs) && nowMs > toMs) {
    return { state: 'EXPIRED', label: 'Đã hết hiệu lực', variant: 'danger' };
  }
  return { state: 'ACTIVE', label: 'Đang hiệu lực', variant: 'success' };
}

export interface KmFileCheckResult {
  isValid: boolean;
  kind?: 'text_import' | 'attachment';
  extension?: string;
  error?: string;
}

export function validateKnowledgeUploadFile(
  file: { name: string; size: number; type?: string } | null | undefined
): KmFileCheckResult {
  if (!file || typeof file.name !== 'string' || !file.name.trim()) {
    return { isValid: false, error: 'Vui lòng chọn tệp hợp lệ từ thiết bị.' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { isValid: false, error: 'Tệp được chọn bị rỗng (0 byte).' };
  }
  const parts = file.name.trim().split('.');
  const ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
  if (!ext) {
    return {
      isValid: false,
      error: 'Không xác định được phần mở rộng tệp. Chỉ chấp nhận .md, .txt, .pdf, .jpg, .jpeg, .png, .webp.',
    };
  }
  if ((KM_UNSUPPORTED_OFFICE_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      isValid: false,
      error: `Định dạng .${ext.toUpperCase()} chưa được backend hỗ trợ trích xuất trong Wave 1. Vui lòng chuyển sang PDF (≤ 10 MB, ≤ 100 trang) hoặc Markdown/TXT (≤ 100.000 ký tự).`,
    };
  }
  if ((KM_TEXT_IMPORT_EXTENSIONS as readonly string[]).includes(ext)) {
    if (file.size > 1024 * 1024) {
      return { isValid: false, error: 'Tệp văn bản .md/.txt vượt quá 1 MB.' };
    }
    return { isValid: true, kind: 'text_import', extension: ext };
  }
  if ((KM_ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext)) {
    if (file.size > KM_MAX_ATTACHMENT_BYTES) {
      return {
        isValid: false,
        error: `Tệp đính kèm vượt quá giới hạn tối đa 10 MB (${(file.size / (1024 * 1024)).toFixed(2)} MB).`,
      };
    }
    return { isValid: true, kind: 'attachment', extension: ext };
  }
  return {
    isValid: false,
    error: `Phần mở rộng .${ext} không được hỗ trợ. Chỉ chấp nhận .md, .txt, .pdf, .jpg, .jpeg, .png, .webp.`,
  };
}

export function validateKnowledgeFormInput(
  form: {
    title: string;
    documentCode?: string;
    category: string;
    visibility: string;
    description?: string;
    content?: string;
    effectiveFrom?: string;
    effectiveTo?: string;
    sourceAuthority?: string;
    sourceReference?: string;
  },
  hasAttachment: boolean
): string {
  const title = String(form.title || '').trim();
  if (title.length < 2 || title.length > KM_MAX_TITLE_LENGTH) {
    return `Tiêu đề phải từ 2 đến ${KM_MAX_TITLE_LENGTH} ký tự.`;
  }
  const code = String(form.documentCode || '').trim().toUpperCase();
  if (code && !KM_DOC_CODE_REGEX.test(code)) {
    return 'Mã tài liệu phải dài 3–64 ký tự, bắt đầu bằng chữ/số và chỉ gồm A-Z, 0-9, ., -, _.';
  }
  if (form.category === 'INTERNAL_SOP' && form.visibility !== 'STAFF_ONLY') {
    return 'Danh mục INTERNAL_SOP bắt buộc có phạm vi hiển thị STAFF_ONLY.';
  }
  if (form.sourceAuthority && form.sourceAuthority.trim().length > KM_MAX_PROVENANCE_LENGTH) {
    return `Cơ quan ban hành tối đa ${KM_MAX_PROVENANCE_LENGTH} ký tự.`;
  }
  if (form.sourceReference && form.sourceReference.trim().length > KM_MAX_PROVENANCE_LENGTH) {
    return `Nguồn tham chiếu tối đa ${KM_MAX_PROVENANCE_LENGTH} ký tự.`;
  }
  if (form.description && form.description.length > KM_MAX_DESCRIPTION_LENGTH) {
    return `Mô tả ngắn tối đa ${KM_MAX_DESCRIPTION_LENGTH} ký tự.`;
  }
  if (form.content && form.content.length > KM_MAX_CONTENT_LENGTH) {
    return `Nội dung văn bản tối đa ${KM_MAX_CONTENT_LENGTH.toLocaleString('vi-VN')} ký tự.`;
  }
  if (form.effectiveFrom && form.effectiveTo && form.effectiveTo < form.effectiveFrom) {
    return 'Ngày kết thúc hiệu lực phải lớn hơn hoặc bằng ngày bắt đầu.';
  }
  const hasContent = Boolean(String(form.content || '').trim());
  if (!hasContent && !hasAttachment) {
    return 'Cần cung cấp nội dung văn bản (Markdown/TXT) hoặc tệp đính kèm (PDF/ảnh).';
  }
  return '';
}

export function validateReviewReason(reason: string, label = 'Lý do'): string {
  const trimmed = String(reason || '').trim();
  if (trimmed.length < KM_MIN_REASON_LENGTH) {
    return `${label} phải có ít nhất ${KM_MIN_REASON_LENGTH} ký tự.`;
  }
  if (trimmed.length > KM_MAX_REASON_LENGTH) {
    return `${label} không được vượt quá ${KM_MAX_REASON_LENGTH} ký tự.`;
  }
  if (/data:(?:image|video|application)\/[a-zA-Z0-9.+-]+;base64,|;base64,/i.test(trimmed)) {
    return `${label} không được chứa dữ liệu Base64.`;
  }
  return '';
}

export const KM_MAKER_STAFF_DEPARTMENTS = [
  'RECEPTION',
  'TECHNICAL',
  'SECURITY',
  'ACCOUNTING',
  'OPERATIONS',
] as const;

export function isDocumentInUserDepartmentScope(
  doc: { ownerDepartment?: string | null } | null | undefined,
  user: StoredUser | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'STAFF') {
    if (
      !user.department ||
      !(KM_MAKER_STAFF_DEPARTMENTS as readonly string[]).includes(user.department)
    ) {
      return false;
    }
    return Boolean(doc?.ownerDepartment && doc.ownerDepartment === user.department);
  }
  return false;
}

export interface KnowledgeDocumentUiActions {
  inScope: boolean;
  canManageInScope: boolean;
  canReviewInScope: boolean;
  canWithdrawInScope: boolean;
  canExtractPreview: boolean;
  canEditDraft: boolean;
  canEditTranscription: boolean;
  canSubmitReview: boolean;
  canReviewActions: boolean;
  canCreateNewVersion: boolean;
  canWithdraw: boolean;
  canArchive: boolean;
  canOpenReviewConsole: boolean;
}

export function getKnowledgeDocumentUiActions(
  doc: { status?: string; ownerDepartment?: string | null } | null | undefined,
  user: StoredUser | null | undefined
): KnowledgeDocumentUiActions {
  const inScope = Boolean(doc) && isDocumentInUserDepartmentScope(doc, user);
  const status = doc?.status || '';
  const isMutable = status === 'DRAFT' || status === 'REJECTED';

  const canManageInScope = inScope && hasPermission(user, 'documents.manage');
  const canReviewInScope = inScope && hasPermission(user, 'documents.review');
  const canWithdrawInScope = inScope && hasPermission(user, 'documents.withdraw');

  return {
    inScope,
    canManageInScope,
    canReviewInScope,
    canWithdrawInScope,
    canExtractPreview: (canManageInScope || canReviewInScope) && isMutable,
    canEditDraft: canManageInScope && isMutable,
    canEditTranscription: canManageInScope && isMutable,
    canSubmitReview: canManageInScope && isMutable,
    canReviewActions: canReviewInScope && status === 'PENDING_REVIEW',
    canCreateNewVersion: canManageInScope && status === 'PUBLISHED',
    canWithdraw: canWithdrawInScope && status === 'PUBLISHED',
    canArchive:
      canManageInScope &&
      (status === 'DRAFT' || status === 'REJECTED' || status === 'WITHDRAWN'),
    canOpenReviewConsole:
      (canManageInScope && status === 'DRAFT') ||
      (canReviewInScope && status === 'PENDING_REVIEW') ||
      (canWithdrawInScope && status === 'PUBLISHED'),
  };
}

export function canUserApproveDocument(
  doc: {
    status?: string;
    ownerDepartment?: string | null;
    createdById?: number | null;
    submittedById?: number | null;
  },
  user: StoredUser | null | undefined
): { allowed: boolean; reason?: string } {
  if (!user) return { allowed: false, reason: 'Chưa đăng nhập.' };
  if (doc.status !== 'PENDING_REVIEW') {
    return { allowed: false, reason: 'Chỉ duyệt được tài liệu ở trạng thái Chờ phê duyệt.' };
  }
  if (!isDocumentInUserDepartmentScope(doc, user)) {
    return { allowed: false, reason: 'Bạn không có quyền phê duyệt tài liệu thuộc phòng ban khác.' };
  }
  if (!hasPermission(user, 'documents.review') || !hasPermission(user, 'documents.publish')) {
    return { allowed: false, reason: 'Cần cả quyền documents.review và documents.publish.' };
  }
  if (doc.createdById === user.id || (doc.submittedById && doc.submittedById === user.id)) {
    return {
      allowed: false,
      reason: 'Maker-Checker: Người tạo hoặc người gửi duyệt không được tự phê duyệt tài liệu (kể cả ADMIN).',
    };
  }
  return { allowed: true };
}
