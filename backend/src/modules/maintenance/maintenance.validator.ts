// =========================================================================
// VALIDATOR BẢO TRÌ ĐỊNH KỲ & WORK ORDER (PROMPT 6/10)
// =========================================================================

import {
  MaintenanceFrequency,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  Role,
  StaffDepartment,
  WorkOrderStatus,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_PM_FREQUENCIES = Object.values(MaintenanceFrequency);
export const VALID_PM_PLAN_STATUSES = Object.values(MaintenancePlanStatus);
export const VALID_PM_RUN_STATUSES = Object.values(MaintenanceRunStatus);
export const VALID_WORK_ORDER_STATUSES = Object.values(WorkOrderStatus);
export const VALID_DEPARTMENTS = Object.values(StaffDepartment);

/**
 * Kiểm tra người được phân công cho công việc kỹ thuật (PM Plan / Run / WorkOrder):
 *   - Bắt buộc tồn tại, isActive === true, role === STAFF, department === TECHNICAL
 *   - Nếu có expectedDepartment thì phải khớp chính xác (TECHNICAL)
 */
export function assertTechnicalAssignee(
  user: { id: number; role: Role; isActive: boolean; department: StaffDepartment | null } | null,
  expectedDepartment?: StaffDepartment | null
): { id: number; role: Role; isActive: boolean; department: StaffDepartment } {
  if (!user || !user.isActive || user.role !== Role.STAFF || user.department !== StaffDepartment.TECHNICAL) {
    throw new Error('INVALID_ASSIGNEE');
  }
  if (expectedDepartment && expectedDepartment !== user.department) {
    throw new Error('DEPARTMENT_MISMATCH');
  }
  return {
    id: user.id,
    role: user.role,
    isActive: user.isActive,
    department: StaffDepartment.TECHNICAL,
  };
}

/**
 * Ma trận chuyển đổi trạng thái hợp lệ cho WorkOrder (ngăn rollback trái phép & đảm bảo retry từ FAILED).
 */
export function canTransitionWorkOrderStatus(
  current: WorkOrderStatus,
  target: WorkOrderStatus,
  opts: { hasAssignee: boolean; canAssign: boolean }
): { allowed: boolean; code?: 'FORBIDDEN' | 'INVALID_TRANSITION'; reason?: string } {
  if (current === target) {
    return {
      allowed: false,
      code: 'INVALID_TRANSITION',
      reason: `WorkOrder đang ở trạng thái ${current}.`,
    };
  }
  if (current === WorkOrderStatus.COMPLETED || current === WorkOrderStatus.CANCELLED) {
    return {
      allowed: false,
      code: 'INVALID_TRANSITION',
      reason: `WorkOrder đã kết thúc (${current}), không thể chuyển trạng thái.`,
    };
  }

  switch (current) {
    case WorkOrderStatus.OPEN:
      if (target === WorkOrderStatus.ASSIGNED) {
        return opts.hasAssignee
          ? { allowed: true }
          : { allowed: false, code: 'INVALID_TRANSITION', reason: 'Cần phân công kỹ thuật viên trước khi chuyển ASSIGNED.' };
      }
      if (target === WorkOrderStatus.CANCELLED) {
        return opts.canAssign
          ? { allowed: true }
          : { allowed: false, code: 'FORBIDDEN', reason: 'Chỉ người có quyền maintenance.assign mới được hủy WorkOrder.' };
      }
      return { allowed: false, code: 'INVALID_TRANSITION', reason: `Không thể chuyển WorkOrder từ OPEN sang ${target}.` };

    case WorkOrderStatus.ASSIGNED:
      if (
        target === WorkOrderStatus.IN_PROGRESS ||
        target === WorkOrderStatus.COMPLETED ||
        target === WorkOrderStatus.FAILED
      ) {
        return opts.hasAssignee
          ? { allowed: true }
          : { allowed: false, code: 'INVALID_TRANSITION', reason: 'WorkOrder chưa có kỹ thuật viên được phân công.' };
      }
      if (target === WorkOrderStatus.CANCELLED) {
        return opts.canAssign
          ? { allowed: true }
          : { allowed: false, code: 'FORBIDDEN', reason: 'Chỉ người có quyền maintenance.assign mới được hủy WorkOrder.' };
      }
      return { allowed: false, code: 'INVALID_TRANSITION', reason: `Không thể chuyển ngược WorkOrder từ ASSIGNED sang ${target}.` };

    case WorkOrderStatus.IN_PROGRESS:
      if (target === WorkOrderStatus.COMPLETED || target === WorkOrderStatus.FAILED) {
        return { allowed: true };
      }
      if (target === WorkOrderStatus.CANCELLED) {
        return opts.canAssign
          ? { allowed: true }
          : { allowed: false, code: 'FORBIDDEN', reason: 'Chỉ người có quyền maintenance.assign mới được hủy WorkOrder.' };
      }
      return { allowed: false, code: 'INVALID_TRANSITION', reason: `Không thể chuyển ngược WorkOrder từ IN_PROGRESS sang ${target}.` };

    case WorkOrderStatus.FAILED:
      if (target === WorkOrderStatus.ASSIGNED) {
        return opts.hasAssignee
          ? { allowed: true }
          : { allowed: false, code: 'INVALID_TRANSITION', reason: 'Cần phân công kỹ thuật viên khi xử lý lại WorkOrder FAILED.' };
      }
      if (target === WorkOrderStatus.OPEN || target === WorkOrderStatus.CANCELLED) {
        return opts.canAssign
          ? { allowed: true }
          : { allowed: false, code: 'FORBIDDEN', reason: 'Chỉ người có quyền maintenance.assign mới được mở lại hoặc hủy WorkOrder FAILED.' };
      }
      return { allowed: false, code: 'INVALID_TRANSITION', reason: `Không thể chuyển WorkOrder từ FAILED sang ${target}. Hãy phân công xử lý lại trước.` };

    default:
      return { allowed: false, code: 'INVALID_TRANSITION', reason: `Chuyển trạng thái ${current} -> ${target} không hợp lệ.` };
  }
}

/**
 * Ma trận chuyển đổi trạng thái hợp lệ cho endpoint trực tiếp của PreventiveMaintenanceRun.
 * Mở lại Run từ FAILED chỉ được thực hiện thông qua quy trình phân công/retry WorkOrder.
 */
export function canTransitionMaintenanceRunStatus(
  current: MaintenanceRunStatus,
  target: MaintenanceRunStatus
): boolean {
  if (current === target) return false;
  if (
    current === MaintenanceRunStatus.COMPLETED ||
    current === MaintenanceRunStatus.FAILED ||
    current === MaintenanceRunStatus.CANCELLED
  ) {
    return false;
  }
  if (current === MaintenanceRunStatus.SCHEDULED || current === MaintenanceRunStatus.PENDING) {
    return (
      target === MaintenanceRunStatus.IN_PROGRESS ||
      target === MaintenanceRunStatus.COMPLETED ||
      target === MaintenanceRunStatus.FAILED ||
      target === MaintenanceRunStatus.CANCELLED
    );
  }
  if (current === MaintenanceRunStatus.IN_PROGRESS) {
    return (
      target === MaintenanceRunStatus.COMPLETED ||
      target === MaintenanceRunStatus.FAILED ||
      target === MaintenanceRunStatus.CANCELLED
    );
  }
  return false;
}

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
