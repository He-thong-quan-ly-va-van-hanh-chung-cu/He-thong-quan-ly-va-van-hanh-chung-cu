// =========================================================================
// VALIDATOR TÀI LIỆU TÒA NHÀ (BUILDING DOCUMENTS) — Prompt 5/10 & RAG Wave 1/4
//   - Loại bỏ silent truncation (.slice): trả HTTP 400 tường minh
//   - Chuẩn hóa UTF-8 NFC & LF line endings; tính SHA-256
//   - Ép cứng INTERNAL_SOP => STAFF_ONLY
//   - Kiểm tra metadata & provenance bắt buộc trước khi publish
// =========================================================================

import crypto from 'crypto';
import {
  DocumentCategory,
  DocumentIngestionStatus,
  DocumentStatus,
  DocumentVisibility,
  StaffDepartment,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_DOC_CATEGORIES = Object.values(DocumentCategory);
export const VALID_DOC_VISIBILITIES = Object.values(DocumentVisibility);
export const VALID_DOC_STATUSES = Object.values(DocumentStatus);
export const VALID_STAFF_DEPARTMENTS = Object.values(StaffDepartment);
export const VALID_INGESTION_STATUSES = Object.values(DocumentIngestionStatus);

export const MAX_DOCUMENT_TITLE_LENGTH = 200;
export const MAX_DOCUMENT_DESCRIPTION_LENGTH = 1_000;
export const MAX_DOCUMENT_CONTENT_LENGTH = 100_000;
export const MIN_REVIEW_REASON_LENGTH = 5;
export const MAX_REVIEW_REASON_LENGTH = 500;
export const MIN_TRANSCRIPTION_LENGTH = 10;
export const MAX_PROVENANCE_LENGTH = 200;
export const DOCUMENT_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{2,63}$/;
export const PLACEHOLDER_MARKER_REGEX = /\[PLACEHOLDER\b[^\]]*\]/i;
const BASE64_DATA_URI_REGEX = /data:(?:image|video|application)\/[a-zA-Z0-9.+-]+;base64,|;base64,/i;

export function normalizeDocumentText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .normalize('NFC')
    .trim();
}

export function computeContentSha256(text: string | null | undefined): string | null {
  if (!text) return null;
  const normalized = normalizeDocumentText(text);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function normalizeOptionalMetadataText(
  raw: unknown,
  fieldLabel: string,
  errors: string[],
  maxLen: number = MAX_PROVENANCE_LENGTH
): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    errors.push(`${fieldLabel} phải là chuỗi văn bản.`);
    return null;
  }
  const normalized = normalizeDocumentText(raw);
  if (!normalized) return null;
  if (normalized.length < 2 || normalized.length > maxLen) {
    errors.push(`${fieldLabel} phải từ 2 đến ${maxLen} ký tự.`);
    return null;
  }
  return normalized;
}

function normalizeOptionalDocumentCode(raw: unknown, errors: string[]): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') {
    errors.push('Mã tài liệu (documentCode) phải là chuỗi văn bản.');
    return null;
  }
  const code = raw.trim().toUpperCase();
  if (!code) return null;
  if (!DOCUMENT_CODE_REGEX.test(code)) {
    errors.push(
      'Mã tài liệu (documentCode) phải dài 3–64 ký tự, bắt đầu bằng chữ/số và chỉ gồm A-Z, 0-9, dấu chấm, gạch ngang hoặc gạch dưới.'
    );
    return null;
  }
  return code;
}

function parseOptionalDate(raw: unknown, fieldName: string, errors: string[]): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(raw as any);
  if (Number.isNaN(d.getTime())) {
    errors.push(`${fieldName} không đúng định dạng ngày ISO.`);
    return null;
  }
  return d;
}

export function validateCreateDocumentInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const title = typeof body.title === 'string' ? normalizeDocumentText(body.title) : '';
  if (title.length < 2 || title.length > MAX_DOCUMENT_TITLE_LENGTH) {
    errors.push(`Tiêu đề tài liệu (title) phải từ 2 đến ${MAX_DOCUMENT_TITLE_LENGTH} ký tự.`);
  }

  const catStr = body.category ? String(body.category).trim().toUpperCase() : DocumentCategory.OTHER;
  if (!VALID_DOC_CATEGORIES.includes(catStr as DocumentCategory)) {
    errors.push(`Danh mục không hợp lệ. Chấp nhận: ${VALID_DOC_CATEGORIES.join(', ')}.`);
  }

  const hasExplicitVisibility =
    body.visibility !== undefined && body.visibility !== null && String(body.visibility).trim() !== '';
  const defaultVisibility =
    catStr === DocumentCategory.INTERNAL_SOP
      ? DocumentVisibility.STAFF_ONLY
      : DocumentVisibility.RESIDENTS;
  const visStr = hasExplicitVisibility
    ? String(body.visibility).trim().toUpperCase()
    : defaultVisibility;
  if (!VALID_DOC_VISIBILITIES.includes(visStr as DocumentVisibility)) {
    errors.push(`Phạm vi hiển thị (visibility) không hợp lệ. Chấp nhận: ${VALID_DOC_VISIBILITIES.join(', ')}.`);
  }

  if (catStr === DocumentCategory.INTERNAL_SOP && visStr !== DocumentVisibility.STAFF_ONLY) {
    errors.push('Tài liệu danh mục INTERNAL_SOP bắt buộc có phạm vi hiển thị STAFF_ONLY.');
  }

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null && body.description !== '') {
    if (typeof body.description !== 'string') {
      errors.push('Mô tả ngắn (description) phải là chuỗi văn bản.');
    } else {
      const normalized = normalizeDocumentText(body.description);
      if (normalized.length > MAX_DOCUMENT_DESCRIPTION_LENGTH) {
        errors.push(`Mô tả ngắn (description) không được vượt quá ${MAX_DOCUMENT_DESCRIPTION_LENGTH} ký tự.`);
      } else {
        description = normalized || null;
      }
    }
  }

  let content: string | null = null;
  if (body.content !== undefined && body.content !== null && body.content !== '') {
    if (typeof body.content !== 'string') {
      errors.push('Nội dung tài liệu (content) phải là chuỗi văn bản.');
    } else {
      const normalized = normalizeDocumentText(body.content);
      if (normalized.length > MAX_DOCUMENT_CONTENT_LENGTH) {
        errors.push(`Nội dung tài liệu (content) không được vượt quá ${MAX_DOCUMENT_CONTENT_LENGTH} ký tự.`);
      } else {
        content = normalized || null;
      }
    }
  }

  const documentCode = normalizeOptionalDocumentCode(body.documentCode, errors);
  const sourceAuthority = normalizeOptionalMetadataText(
    body.sourceAuthority,
    'Cơ quan/bộ phận ban hành (sourceAuthority)',
    errors
  );
  const sourceReference = normalizeOptionalMetadataText(
    body.sourceReference,
    'Mã số/nguồn tham chiếu (sourceReference)',
    errors
  );
  const lastReviewedAt = parseOptionalDate(body.lastReviewedAt, 'lastReviewedAt', errors);

  let ownerDepartment: StaffDepartment | null = null;
  if (body.ownerDepartment !== undefined && body.ownerDepartment !== null && body.ownerDepartment !== '') {
    const depStr = String(body.ownerDepartment).trim().toUpperCase();
    if (!VALID_STAFF_DEPARTMENTS.includes(depStr as StaffDepartment)) {
      errors.push(`Phòng ban phụ trách (ownerDepartment) không hợp lệ. Chấp nhận: ${VALID_STAFF_DEPARTMENTS.join(', ')}.`);
    } else {
      ownerDepartment = depStr as StaffDepartment;
    }
  }

  let mediaAssetId: number | null = null;
  if (body.mediaAssetId !== undefined && body.mediaAssetId !== null && body.mediaAssetId !== '') {
    const mid = parsePositiveInt(body.mediaAssetId);
    if (!mid) errors.push('Mã tệp đính kèm (mediaAssetId) phải là số nguyên dương.');
    else mediaAssetId = mid;
  }

  let previousVersionId: number | null = null;
  if (body.previousVersionId !== undefined && body.previousVersionId !== null && body.previousVersionId !== '') {
    const pid = parsePositiveInt(body.previousVersionId);
    if (!pid) errors.push('Mã phiên bản trước (previousVersionId) không hợp lệ.');
    else previousVersionId = pid;
  }

  const effectiveFrom = parseOptionalDate(body.effectiveFrom, 'effectiveFrom', errors);
  const effectiveTo = parseOptionalDate(body.effectiveTo, 'effectiveTo', errors);

  if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
    errors.push('Ngày hết hiệu lực (effectiveTo) phải lớn hơn hoặc bằng ngày bắt đầu (effectiveFrom).');
  }

  if (!content && !mediaAssetId) {
    errors.push('Tài liệu cần có ít nhất nội dung văn bản (content) hoặc tệp đính kèm (mediaAssetId).');
  }

  if (errors.length > 0) return { isValid: false, errors };

  return {
    isValid: true,
    errors: [],
    parsed: {
      title,
      documentCode,
      category: catStr as DocumentCategory,
      visibility: visStr as DocumentVisibility,
      description,
      content,
      contentSha256: computeContentSha256(content),
      sourceAuthority,
      sourceReference,
      ownerDepartment,
      lastReviewedAt,
      mediaAssetId,
      previousVersionId,
      effectiveFrom,
      effectiveTo,
    },
  };
}

export function validateUpdateDocumentInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const parsed: any = {};
  if (body.title !== undefined) {
    const t = typeof body.title === 'string' ? normalizeDocumentText(body.title) : '';
    if (t.length < 2 || t.length > MAX_DOCUMENT_TITLE_LENGTH) {
      errors.push(`Tiêu đề tài liệu phải từ 2 đến ${MAX_DOCUMENT_TITLE_LENGTH} ký tự.`);
    } else parsed.title = t;
  }
  if (body.category !== undefined) {
    const c = String(body.category).trim().toUpperCase();
    if (!VALID_DOC_CATEGORIES.includes(c as DocumentCategory)) errors.push('Danh mục không hợp lệ.');
    else parsed.category = c as DocumentCategory;
  }
  if (body.visibility !== undefined) {
    const v = String(body.visibility).trim().toUpperCase();
    if (!VALID_DOC_VISIBILITIES.includes(v as DocumentVisibility)) errors.push('Phạm vi hiển thị không hợp lệ.');
    else parsed.visibility = v as DocumentVisibility;
  }
  if (
    parsed.category === DocumentCategory.INTERNAL_SOP &&
    parsed.visibility !== undefined &&
    parsed.visibility !== DocumentVisibility.STAFF_ONLY
  ) {
    errors.push('Tài liệu danh mục INTERNAL_SOP bắt buộc có phạm vi hiển thị STAFF_ONLY.');
  }
  if (Object.prototype.hasOwnProperty.call(body, 'documentCode')) {
    parsed.documentCode = normalizeOptionalDocumentCode(body.documentCode, errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'sourceAuthority')) {
    parsed.sourceAuthority = normalizeOptionalMetadataText(
      body.sourceAuthority,
      'Cơ quan/bộ phận ban hành (sourceAuthority)',
      errors
    );
  }
  if (Object.prototype.hasOwnProperty.call(body, 'sourceReference')) {
    parsed.sourceReference = normalizeOptionalMetadataText(
      body.sourceReference,
      'Mã số/nguồn tham chiếu (sourceReference)',
      errors
    );
  }
  if (Object.prototype.hasOwnProperty.call(body, 'lastReviewedAt')) {
    parsed.lastReviewedAt = parseOptionalDate(body.lastReviewedAt, 'lastReviewedAt', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'ownerDepartment')) {
    if (body.ownerDepartment === null || body.ownerDepartment === '') {
      parsed.ownerDepartment = null;
    } else {
      const depStr = String(body.ownerDepartment).trim().toUpperCase();
      if (!VALID_STAFF_DEPARTMENTS.includes(depStr as StaffDepartment)) {
        errors.push(`Phòng ban phụ trách (ownerDepartment) không hợp lệ. Chấp nhận: ${VALID_STAFF_DEPARTMENTS.join(', ')}.`);
      } else {
        parsed.ownerDepartment = depStr as StaffDepartment;
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    if (body.description === null || body.description === '') {
      parsed.description = null;
    } else if (typeof body.description !== 'string') {
      errors.push('Mô tả ngắn (description) phải là chuỗi văn bản.');
    } else {
      const normalized = normalizeDocumentText(body.description);
      if (normalized.length > MAX_DOCUMENT_DESCRIPTION_LENGTH) {
        errors.push(`Mô tả ngắn (description) không được vượt quá ${MAX_DOCUMENT_DESCRIPTION_LENGTH} ký tự.`);
      } else {
        parsed.description = normalized || null;
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'content')) {
    if (body.content === null || body.content === '') {
      parsed.content = null;
      parsed.contentSha256 = null;
    } else if (typeof body.content !== 'string') {
      errors.push('Nội dung tài liệu (content) phải là chuỗi văn bản.');
    } else {
      const normalized = normalizeDocumentText(body.content);
      if (normalized.length > MAX_DOCUMENT_CONTENT_LENGTH) {
        errors.push(`Nội dung tài liệu (content) không được vượt quá ${MAX_DOCUMENT_CONTENT_LENGTH} ký tự.`);
      } else {
        parsed.content = normalized || null;
        parsed.contentSha256 = computeContentSha256(normalized);
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'mediaAssetId')) {
    if (body.mediaAssetId === null || body.mediaAssetId === '') parsed.mediaAssetId = null;
    else {
      const mid = parsePositiveInt(body.mediaAssetId);
      if (!mid) errors.push('mediaAssetId không hợp lệ.');
      else parsed.mediaAssetId = mid;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'effectiveFrom')) {
    parsed.effectiveFrom = parseOptionalDate(body.effectiveFrom, 'effectiveFrom', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'effectiveTo')) {
    parsed.effectiveTo = parseOptionalDate(body.effectiveTo, 'effectiveTo', errors);
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }

  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}

export function validateReviewDecisionReason(
  raw: unknown,
  fieldLabel = 'Lý do'
): { isValid: boolean; sanitized?: string; error?: string } {
  if (typeof raw !== 'string') {
    return {
      isValid: false,
      error: `Vui lòng nhập ${fieldLabel.toLowerCase()} (tối thiểu ${MIN_REVIEW_REASON_LENGTH} ký tự).`,
    };
  }
  const trimmed = normalizeDocumentText(raw);
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(trimmed)) {
    return { isValid: false, error: `${fieldLabel} chứa ký tự điều khiển không hợp lệ.` };
  }
  if (trimmed.length < MIN_REVIEW_REASON_LENGTH) {
    return {
      isValid: false,
      error: `${fieldLabel} phải có ít nhất ${MIN_REVIEW_REASON_LENGTH} ký tự.`,
    };
  }
  if (trimmed.length > MAX_REVIEW_REASON_LENGTH) {
    return {
      isValid: false,
      error: `${fieldLabel} không được vượt quá ${MAX_REVIEW_REASON_LENGTH} ký tự.`,
    };
  }
  if (BASE64_DATA_URI_REGEX.test(trimmed)) {
    return { isValid: false, error: `${fieldLabel} không được chứa dữ liệu Base64.` };
  }
  return { isValid: true, sanitized: trimmed };
}

export function validateManualTranscriptionInput(
  raw: unknown
): { isValid: boolean; sanitized?: string; error?: string } {
  if (typeof raw !== 'string') {
    return { isValid: false, error: 'Bản chép tay (manualTranscriptionText) phải là chuỗi văn bản.' };
  }
  const normalized = normalizeDocumentText(raw);
  if (normalized.length < MIN_TRANSCRIPTION_LENGTH) {
    return {
      isValid: false,
      error: `Bản chép tay phải có ít nhất ${MIN_TRANSCRIPTION_LENGTH} ký tự.`,
    };
  }
  if (normalized.length > MAX_DOCUMENT_CONTENT_LENGTH) {
    return {
      isValid: false,
      error: `Bản chép tay không được vượt quá ${MAX_DOCUMENT_CONTENT_LENGTH} ký tự.`,
    };
  }
  if (BASE64_DATA_URI_REGEX.test(normalized)) {
    return { isValid: false, error: 'Bản chép tay không được chứa dữ liệu Base64.' };
  }
  return { isValid: true, sanitized: normalized };
}

export function isImageMediaAttachment(
  mediaAsset?: { resourceType?: string | null; format?: string | null } | null
): boolean {
  if (!mediaAsset) return false;
  if (String(mediaAsset.resourceType || '').toLowerCase() === 'image') return true;
  const fmt = String(mediaAsset.format || '').toLowerCase();
  return ['jpg', 'jpeg', 'png', 'webp'].includes(fmt);
}

/**
 * Kiểm tra điều kiện gửi duyệt / phê duyệt / phát hành (KM-ADMIN-02A).
 * Quy tắc nguồn văn bản chuẩn (canonical source-text readiness):
 *   - Có tệp đính kèm ảnh: bắt buộc bản chép tay hợp lệ (không có OCR tự động).
 *   - Có tệp đính kèm PDF/khác:
 *       + NOT_PROCESSED -> CHẶN (phải chạy trích xuất xem trước).
 *       + FAILED -> CHẶN.
 *       + NEEDS_MANUAL_REVIEW -> bắt buộc bản chép tay hợp lệ (content tự do không thay thế PDF scan).
 *       + EXTRACTED -> phải có extractedText không rỗng (hoặc bản chép tay hợp lệ).
 *   - Không có tệp đính kèm (.md/.txt): không được FAILED, nếu NEEDS_MANUAL_REVIEW cần bản chép tay,
 *     và phải có nội dung văn bản chuẩn không rỗng.
 */
export function validateDocumentForPublish(doc: {
  title?: string | null;
  documentCode?: string | null;
  category?: DocumentCategory | string | null;
  visibility?: DocumentVisibility | string | null;
  description?: string | null;
  content?: string | null;
  extractedText?: string | null;
  manualTranscriptionText?: string | null;
  mediaAssetId?: number | null;
  mediaAsset?: { resourceType?: string | null; format?: string | null } | null;
  sourceAuthority?: string | null;
  sourceReference?: string | null;
  effectiveFrom?: Date | string | null;
  effectiveTo?: Date | string | null;
  ingestionStatus?: DocumentIngestionStatus | string | null;
}): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  const title = typeof doc.title === 'string' ? normalizeDocumentText(doc.title) : '';
  if (title.length < 2 || title.length > MAX_DOCUMENT_TITLE_LENGTH) {
    errors.push(`Tiêu đề tài liệu phải từ 2 đến ${MAX_DOCUMENT_TITLE_LENGTH} ký tự.`);
  }

  if (doc.category === DocumentCategory.INTERNAL_SOP && doc.visibility !== DocumentVisibility.STAFF_ONLY) {
    errors.push('Tài liệu danh mục INTERNAL_SOP bắt buộc có phạm vi hiển thị STAFF_ONLY.');
  }

  const code = typeof doc.documentCode === 'string' ? doc.documentCode.trim().toUpperCase() : '';
  if (!code || !DOCUMENT_CODE_REGEX.test(code)) {
    errors.push('Bắt buộc có mã tài liệu (documentCode) hợp lệ trước khi phát hành.');
  }

  const authority = typeof doc.sourceAuthority === 'string' ? normalizeDocumentText(doc.sourceAuthority) : '';
  if (authority.length < 2 || authority.length > MAX_PROVENANCE_LENGTH) {
    errors.push('Bắt buộc có cơ quan/bộ phận ban hành (sourceAuthority) hợp lệ trước khi phát hành.');
  }

  const reference = typeof doc.sourceReference === 'string' ? normalizeDocumentText(doc.sourceReference) : '';
  if (reference.length < 2 || reference.length > MAX_PROVENANCE_LENGTH) {
    errors.push('Bắt buộc có mã số/nguồn tham chiếu (sourceReference) hợp lệ trước khi phát hành.');
  }

  const textFieldsToScan: Array<[string, string | null | undefined]> = [
    ['title', doc.title],
    ['description', doc.description],
    ['content', doc.content],
    ['extractedText', doc.extractedText],
    ['manualTranscriptionText', doc.manualTranscriptionText],
    ['sourceAuthority', doc.sourceAuthority],
    ['sourceReference', doc.sourceReference],
  ];
  for (const [name, value] of textFieldsToScan) {
    if (typeof value === 'string' && PLACEHOLDER_MARKER_REGEX.test(value)) {
      errors.push(`Trường ${name} còn chứa dấu hiệu bản nháp [PLACEHOLDER]; không thể phát hành.`);
    }
  }

  if (doc.effectiveFrom && doc.effectiveTo) {
    const fromMs = new Date(doc.effectiveFrom).getTime();
    const toMs = new Date(doc.effectiveTo).getTime();
    if (!Number.isNaN(fromMs) && !Number.isNaN(toMs) && toMs < fromMs) {
      errors.push('effectiveTo phải lớn hơn hoặc bằng effectiveFrom.');
    }
  }

  const normalizedContent = typeof doc.content === 'string' ? normalizeDocumentText(doc.content) : '';
  const normalizedTranscription =
    typeof doc.manualTranscriptionText === 'string'
      ? normalizeDocumentText(doc.manualTranscriptionText)
      : '';
  const normalizedExtracted =
    typeof doc.extractedText === 'string' ? normalizeDocumentText(doc.extractedText) : '';

  const hasContent = normalizedContent.length > 0;
  const hasValidTranscription = normalizedTranscription.length >= MIN_TRANSCRIPTION_LENGTH;
  const hasExtractedText = normalizedExtracted.length > 0;
  const status = doc.ingestionStatus ?? DocumentIngestionStatus.NOT_PROCESSED;

  if (doc.mediaAssetId) {
    if (isImageMediaAttachment(doc.mediaAsset)) {
      if (!hasValidTranscription) {
        errors.push(
          'Tài liệu hình ảnh không hỗ trợ OCR tự động; bắt buộc bổ sung bản chép tay hợp lệ (tối thiểu 10 ký tự) trước khi gửi duyệt hoặc phát hành.'
        );
      }
    } else if (status === DocumentIngestionStatus.NOT_PROCESSED) {
      errors.push(
        'Tệp đính kèm đang ở trạng thái NOT_PROCESSED; bắt buộc chạy trích xuất xem trước trước khi gửi duyệt hoặc phát hành.'
      );
    } else if (status === DocumentIngestionStatus.FAILED) {
      errors.push(
        'Trích xuất tệp đính kèm thất bại (FAILED); vui lòng kiểm tra lại tệp gốc hoặc tải tệp PDF hợp lệ.'
      );
    } else if (status === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW) {
      if (!hasValidTranscription) {
        errors.push(
          'Tệp đính kèm đang ở trạng thái NEEDS_MANUAL_REVIEW; bắt buộc bổ sung bản chép tay hợp lệ (tối thiểu 10 ký tự) trước khi gửi duyệt hoặc phát hành.'
        );
      }
    } else if (status === DocumentIngestionStatus.EXTRACTED) {
      if (!hasExtractedText && !hasValidTranscription) {
        errors.push(
          'Tài liệu đã trích xuất nhưng thiếu văn bản nguồn chuẩn (extractedText hoặc bản chép tay hợp lệ).'
        );
      }
    }
  } else {
    if (status === DocumentIngestionStatus.FAILED) {
      errors.push('Trạng thái trích xuất đang là FAILED; không thể gửi duyệt hoặc phát hành.');
    } else if (status === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW && !hasValidTranscription) {
      errors.push(
        'Tài liệu đang ở trạng thái NEEDS_MANUAL_REVIEW; bắt buộc bổ sung bản chép tay hợp lệ (tối thiểu 10 ký tự).'
      );
    }
    if (!hasContent && !hasExtractedText && !hasValidTranscription) {
      errors.push('Tài liệu văn bản phải có nội dung nguồn không rỗng trước khi gửi duyệt hoặc phát hành.');
    }
  }

  return { isValid: errors.length === 0, errors };
}
