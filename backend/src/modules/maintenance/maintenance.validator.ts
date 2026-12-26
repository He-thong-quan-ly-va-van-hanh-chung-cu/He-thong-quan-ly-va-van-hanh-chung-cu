// =========================================================================
// VALIDATOR BẢO TRÌ ĐỊNH KỲ & WORK ORDER (PROMPT 6/10)
// =========================================================================

import {
  MaintenanceFrequency,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  StaffDepartment,
  WorkOrderStatus,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_PM_FREQUENCIES = Object.values(MaintenanceFrequency);
export const VALID_PM_PLAN_STATUSES = Object.values(MaintenancePlanStatus);
export const VALID_PM_RUN_STATUSES = Object.values(MaintenanceRunStatus);
export const VALID_WORK_ORDER_STATUSES = Object.values(WorkOrderStatus);
export const VALID_DEPARTMENTS = Object.values(StaffDepartment);

function parseDate(raw: unknown): Date | null {
  if (!raw) return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function validateCreatePlanInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const assetId = parsePositiveInt(body.assetId);
  if (!assetId) errors.push('Mã tài sản (assetId) phải là số nguyên dương.');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 150) errors.push('Tên kế hoạch (name) phải từ 2 đến 150 ký tự.');

  const frequency = body.frequency ? String(body.frequency).trim().toUpperCase() : '';
  if (!VALID_PM_FREQUENCIES.includes(frequency as MaintenanceFrequency)) {
    errors.push(`Tần suất không hợp lệ. Chấp nhận: ${VALID_PM_FREQUENCIES.join(', ')}.`);
  }

  const intervalValue = body.intervalValue !== undefined ? parsePositiveInt(body.intervalValue) : 1;
  if (!intervalValue || intervalValue > 365) {
    errors.push('intervalValue phải là số nguyên từ 1 đến 365.');
  }

  const startDate = parseDate(body.startDate);
  if (!startDate) errors.push('Ngày bắt đầu (startDate) không hợp lệ.');

  const endDate = body.endDate ? parseDate(body.endDate) : null;
  if (body.endDate && !endDate) errors.push('Ngày kết thúc (endDate) không hợp lệ.');
  if (startDate && endDate && endDate < startDate) {
    errors.push('Ngày kết thúc (endDate) không được trước ngày bắt đầu.');
  }

  const nextRunAt = body.nextRunAt ? parseDate(body.nextRunAt) : startDate;
  if (!nextRunAt) errors.push('nextRunAt không hợp lệ.');

  let assignedDepartment: StaffDepartment | null = null;
  if (body.assignedDepartment) {
    const dep = String(body.assignedDepartment).trim().toUpperCase();
    if (!VALID_DEPARTMENTS.includes(dep as StaffDepartment) || dep === StaffDepartment.UNASSIGNED) {
      errors.push('Phòng ban phụ trách (assignedDepartment) không hợp lệ.');
    } else {
      assignedDepartment = dep as StaffDepartment;
    }
  }

  let assignedUserId: number | null = null;
  if (body.assignedUserId !== undefined && body.assignedUserId !== null && body.assignedUserId !== '') {
    const uid = parsePositiveInt(body.assignedUserId);
    if (!uid) errors.push('assignedUserId không hợp lệ.');
    else assignedUserId = uid;
  }

  let estimatedDuration: number | null = null;
  if (body.estimatedDuration !== undefined && body.estimatedDuration !== null && body.estimatedDuration !== '') {
    const dur = parsePositiveInt(body.estimatedDuration);
    if (!dur || dur > 10080) errors.push('estimatedDuration (phút) phải từ 1 đến 10080.');
    else estimatedDuration = dur;
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      assetId: assetId!,
      name,
      description: typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null,
      procedure: typeof body.procedure === 'string' && body.procedure.trim() ? body.procedure.trim().slice(0, 2000) : null,
      frequency: frequency as MaintenanceFrequency,
      intervalValue: intervalValue!,
      startDate: startDate!,
      endDate,
      nextRunAt: nextRunAt!,
      assignedDepartment,
      assignedUserId,
      estimatedDuration,
    },
  };
}

export function validateUpdatePlanInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const parsed: Record<string, any> = {};
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 150) errors.push('Tên kế hoạch phải từ 2 đến 150 ký tự.');
    else parsed.name = name;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    parsed.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'procedure')) {
    parsed.procedure = typeof body.procedure === 'string' && body.procedure.trim() ? body.procedure.trim().slice(0, 2000) : null;
  }
  if (body.frequency !== undefined) {
    const f = String(body.frequency).trim().toUpperCase();
    if (!VALID_PM_FREQUENCIES.includes(f as MaintenanceFrequency)) errors.push('Tần suất không hợp lệ.');
    else parsed.frequency = f as MaintenanceFrequency;
  }
  if (body.intervalValue !== undefined) {
    const iv = parsePositiveInt(body.intervalValue);
    if (!iv || iv > 365) errors.push('intervalValue phải từ 1 đến 365.');
    else parsed.intervalValue = iv;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'endDate')) {
    if (body.endDate === null || body.endDate === '') parsed.endDate = null;
    else {
      const ed = parseDate(body.endDate);
      if (!ed) errors.push('endDate không hợp lệ.');
      else parsed.endDate = ed;
    }
  }
  if (body.nextRunAt !== undefined) {
    const nr = parseDate(body.nextRunAt);
    if (!nr) errors.push('nextRunAt không hợp lệ.');
    else parsed.nextRunAt = nr;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'assignedDepartment')) {
    if (!body.assignedDepartment) parsed.assignedDepartment = null;
    else {
      const dep = String(body.assignedDepartment).trim().toUpperCase();
      if (!VALID_DEPARTMENTS.includes(dep as StaffDepartment) || dep === StaffDepartment.UNASSIGNED) errors.push('Phòng ban không hợp lệ.');
      else parsed.assignedDepartment = dep as StaffDepartment;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'assignedUserId')) {
    if (body.assignedUserId === null || body.assignedUserId === '') parsed.assignedUserId = null;
    else {
      const uid = parsePositiveInt(body.assignedUserId);
      if (!uid) errors.push('assignedUserId không hợp lệ.');
      else parsed.assignedUserId = uid;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'estimatedDuration')) {
    if (body.estimatedDuration === null || body.estimatedDuration === '') parsed.estimatedDuration = null;
    else {
      const dur = parsePositiveInt(body.estimatedDuration);
      if (!dur || dur > 10080) errors.push('estimatedDuration không hợp lệ.');
      else parsed.estimatedDuration = dur;
    }
  }
  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
