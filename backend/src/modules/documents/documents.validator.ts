// =========================================================================
// VALIDATOR TÀI LIỆU TÒA NHÀ (BUILDING DOCUMENTS) — Prompt 5/10
// =========================================================================

import {
  DocumentCategory,
  DocumentStatus,
  DocumentVisibility,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_DOC_CATEGORIES = Object.values(DocumentCategory);
export const VALID_DOC_VISIBILITIES = Object.values(DocumentVisibility);
export const VALID_DOC_STATUSES = Object.values(DocumentStatus);

export function validateCreateDocumentInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 2 || title.length > 200) {
    errors.push('Tiêu đề tài liệu (title) phải từ 2 đến 200 ký tự.');
  }

  const catStr = body.category ? String(body.category).trim().toUpperCase() : DocumentCategory.OTHER;
  if (!VALID_DOC_CATEGORIES.includes(catStr as DocumentCategory)) {
    errors.push(`Danh mục không hợp lệ. Chấp nhận: ${VALID_DOC_CATEGORIES.join(', ')}.`);
  }

  const visStr = body.visibility ? String(body.visibility).trim().toUpperCase() : DocumentVisibility.RESIDENTS;
  if (!VALID_DOC_VISIBILITIES.includes(visStr as DocumentVisibility)) {
    errors.push(`Phạm vi hiển thị (visibility) không hợp lệ. Chấp nhận: ${VALID_DOC_VISIBILITIES.join(', ')}.`);
  }

  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  const content = typeof body.content === 'string' && body.content.trim() ? body.content.trim().slice(0, 20000) : null;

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

  let effectiveFrom: Date | null = null;
  if (body.effectiveFrom) {
    const d = new Date(body.effectiveFrom);
    if (Number.isNaN(d.getTime())) errors.push('effectiveFrom không đúng định dạng ngày.');
    else effectiveFrom = d;
  }

  let effectiveTo: Date | null = null;
  if (body.effectiveTo) {
    const d = new Date(body.effectiveTo);
    if (Number.isNaN(d.getTime())) errors.push('effectiveTo không đúng định dạng ngày.');
    else effectiveTo = d;
  }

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
      category: catStr as DocumentCategory,
      visibility: visStr as DocumentVisibility,
      description,
      content,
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
    const t = typeof body.title === 'string' ? body.title.trim() : '';
    if (t.length < 2 || t.length > 200) errors.push('Tiêu đề tài liệu phải từ 2 đến 200 ký tự.');
    else parsed.title = t;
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
  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    parsed.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'content')) {
    parsed.content = typeof body.content === 'string' && body.content.trim() ? body.content.trim().slice(0, 20000) : null;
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
    if (!body.effectiveFrom) parsed.effectiveFrom = null;
    else {
      const d = new Date(body.effectiveFrom);
      if (Number.isNaN(d.getTime())) errors.push('effectiveFrom không hợp lệ.');
      else parsed.effectiveFrom = d;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'effectiveTo')) {
    if (!body.effectiveTo) parsed.effectiveTo = null;
    else {
      const d = new Date(body.effectiveTo);
      if (Number.isNaN(d.getTime())) errors.push('effectiveTo không hợp lệ.');
      else parsed.effectiveTo = d;
    }
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }

  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
