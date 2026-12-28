// =========================================================================
// VALIDATOR QUẢN LÝ MẪU & LƯỢT THỰC HIỆN CHECKLIST (PROMPT 7/10)
// =========================================================================

import {
  ChecklistItemResult,
  ChecklistRunStatus,
  MaintenanceFrequency,
  StaffDepartment,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';
import { ASSIGNABLE_SHIFT_DEPARTMENTS } from '../shifts/shifts.validator';

export const VALID_CHECKLIST_FREQUENCIES = Object.values(MaintenanceFrequency);
export const VALID_CHECKLIST_RESULTS = Object.values(ChecklistItemResult);

export interface TemplateItemInput {
  orderIndex: number;
  title: string;
  instruction: string | null;
  isRequired: boolean;
  requiresNoteOnFailure: boolean;
  requiresEvidenceOnFailure: boolean;
}

export function validateChecklistTemplateInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const templateCode = typeof body.templateCode === 'string' ? body.templateCode.trim().toUpperCase() : '';
  if (templateCode.length < 2 || templateCode.length > 40) errors.push('Mã mẫu checklist (templateCode) phải từ 2–40 ký tự.');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 150) errors.push('Tên mẫu checklist (name) phải từ 2–150 ký tự.');

  const category = typeof body.category === 'string' ? body.category.trim().toUpperCase() : 'OPERATIONS';
  if (category.length < 2 || category.length > 50) errors.push('Danh mục (category) không hợp lệ.');

  const deptStr = typeof body.department === 'string' ? body.department.trim().toUpperCase() : '';
  if (!ASSIGNABLE_SHIFT_DEPARTMENTS.includes(deptStr as StaffDepartment)) {
    errors.push(`Phòng ban không hợp lệ. Chấp nhận: ${ASSIGNABLE_SHIFT_DEPARTMENTS.join(', ')}.`);
  }

  const freqStr = typeof body.frequency === 'string' ? body.frequency.trim().toUpperCase() : MaintenanceFrequency.DAILY;
  if (!VALID_CHECKLIST_FREQUENCIES.includes(freqStr as MaintenanceFrequency)) {
    errors.push('Tần suất (frequency) không hợp lệ.');
  }

  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  const location = typeof body.location === 'string' && body.location.trim() ? body.location.trim().slice(0, 150) : null;

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) errors.push('Mẫu checklist phải có ít nhất 1 mục kiểm tra.');

  const seenOrder = new Set<number>();
  const items: TemplateItemInput[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i];
    const orderIndex = parsePositiveInt(it?.orderIndex ?? i + 1);
    if (!orderIndex) {
      errors.push(`Mục #${i + 1}: orderIndex phải là số nguyên dương.`);
      continue;
    }
    if (seenOrder.has(orderIndex)) {
      errors.push(`Mục #${i + 1}: trùng orderIndex (${orderIndex}).`);
      continue;
    }
    seenOrder.add(orderIndex);
    const title = typeof it?.title === 'string' ? it.title.trim() : '';
    if (title.length < 2 || title.length > 200) {
      errors.push(`Mục #${i + 1}: tiêu đề phải từ 2–200 ký tự.`);
      continue;
    }
    items.push({
      orderIndex,
      title,
      instruction: typeof it?.instruction === 'string' && it.instruction.trim() ? it.instruction.trim().slice(0, 500) : null,
      isRequired: it?.isRequired !== false,
      requiresNoteOnFailure: it?.requiresNoteOnFailure !== false,
      requiresEvidenceOnFailure: it?.requiresEvidenceOnFailure === true,
    });
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      templateCode,
      name,
      description,
      category,
      department: deptStr as StaffDepartment,
      location,
      frequency: freqStr as MaintenanceFrequency,
      items: items.sort((a, b) => a.orderIndex - b.orderIndex),
    },
  };
}

export function validateChecklistRunItemUpdate(
  itemSpec: { requiresNoteOnFailure: boolean; requiresEvidenceOnFailure: boolean },
  body: any
): { isValid: boolean; errors: string[]; parsed?: { result: ChecklistItemResult; notes: string | null; evidenceMediaAssetId: number | null } } {
  const errors: string[] = [];
  const resultStr = typeof body?.result === 'string' ? body.result.trim().toUpperCase() : '';
  if (!VALID_CHECKLIST_RESULTS.includes(resultStr as ChecklistItemResult)) {
    return { isValid: false, errors: [`Kết quả không hợp lệ. Chấp nhận: ${VALID_CHECKLIST_RESULTS.join(', ')}.`] };
  }
  const result = resultStr as ChecklistItemResult;
  const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  let evidenceMediaAssetId: number | null = null;
  if (body?.evidenceMediaAssetId !== undefined && body?.evidenceMediaAssetId !== null && body?.evidenceMediaAssetId !== '') {
    const parsedId = parsePositiveInt(body.evidenceMediaAssetId);
    if (!parsedId) errors.push('evidenceMediaAssetId không hợp lệ.');
    else evidenceMediaAssetId = parsedId;
  }

  if (result === ChecklistItemResult.FAIL) {
    if (itemSpec.requiresNoteOnFailure && (!notes || notes.length < 3)) {
      errors.push('Mục đánh giá FAIL bắt buộc nhập ghi chú mô tả lỗi (tối thiểu 3 ký tự).');
    }
    if (itemSpec.requiresEvidenceOnFailure && !evidenceMediaAssetId) {
      errors.push('Mục này yêu cầu ảnh minh chứng (evidenceMediaAssetId) khi đánh giá FAIL.');
    }
  }

  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed: { result, notes, evidenceMediaAssetId } };
}

export function evaluateRunSubmitEligibility(
  status: ChecklistRunStatus,
  items: Array<{
    orderIndex: number;
    isRequiredSnapshot: boolean;
    requiresNoteOnFailure: boolean;
    requiresEvidenceOnFailure: boolean;
    result: ChecklistItemResult;
    notes: string | null;
    evidenceMediaAssetId: number | null;
  }>
): { eligible: boolean; errors: string[] } {
  const errors: string[] = [];
  if (status !== ChecklistRunStatus.IN_PROGRESS && status !== ChecklistRunStatus.SCHEDULED) {
    return { eligible: false, errors: [`Không thể nộp checklist ở trạng thái ${status}.`] };
  }
  for (const it of items) {
    if (it.isRequiredSnapshot && it.result === ChecklistItemResult.PENDING) {
      errors.push(`Mục #${it.orderIndex} bắt buộc chưa được đánh giá (PENDING).`);
    }
    if (it.result === ChecklistItemResult.FAIL) {
      if (it.requiresNoteOnFailure && (!it.notes || it.notes.trim().length < 3)) {
        errors.push(`Mục #${it.orderIndex} (FAIL) thiếu ghi chú bắt buộc.`);
      }
      if (it.requiresEvidenceOnFailure && !it.evidenceMediaAssetId) {
        errors.push(`Mục #${it.orderIndex} (FAIL) thiếu ảnh minh chứng bắt buộc.`);
      }
    }
  }
  return { eligible: errors.length === 0, errors };
}
