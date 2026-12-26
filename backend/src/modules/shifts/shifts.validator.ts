// =========================================================================
// VALIDATOR LỊCH CA TRỰC, PHÂN CÔNG, ĐIỂM DANH & BÀN GIAO CA (PROMPT 7/10)
// Hỗ trợ ca qua đêm (endsAt > startsAt theo UTC), hiển thị theo BuildingConfig.timezone
// =========================================================================

import { ShiftAssignmentStatus, ShiftScheduleStatus, StaffDepartment } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_SHIFT_STATUSES = Object.values(ShiftScheduleStatus);
export const VALID_ASSIGNMENT_STATUSES = Object.values(ShiftAssignmentStatus);
export const ASSIGNABLE_SHIFT_DEPARTMENTS: StaffDepartment[] = [
  StaffDepartment.RECEPTION,
  StaffDepartment.TECHNICAL,
  StaffDepartment.SECURITY,
  StaffDepartment.ACCOUNTING,
  StaffDepartment.OPERATIONS,
  StaffDepartment.OTHER,
];

/**
 * Kiểm tra hai khoảng thời gian [aStart, aEnd) và [bStart, bEnd) có chồng nhau không.
 * Hỗ trợ đầy đủ ca qua ngày hôm sau (cross-midnight) vì so sánh theo mốc UTC tuyệt đối.
 */
export function doShiftsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

export function isShiftEditable(status: ShiftScheduleStatus): boolean {
  return status === ShiftScheduleStatus.PLANNED;
}

export function canCheckInAssignment(shiftStatus: ShiftScheduleStatus, assignmentStatus: ShiftAssignmentStatus): boolean {
  if (shiftStatus === ShiftScheduleStatus.COMPLETED || shiftStatus === ShiftScheduleStatus.CANCELLED) return false;
  return assignmentStatus === ShiftAssignmentStatus.ASSIGNED;
}

export function canCheckOutAssignment(shiftStatus: ShiftScheduleStatus, assignmentStatus: ShiftAssignmentStatus, checkedInAt: Date | null): boolean {
  if (shiftStatus === ShiftScheduleStatus.CANCELLED) return false;
  return assignmentStatus === ShiftAssignmentStatus.CHECKED_IN && checkedInAt !== null;
}

export function validateCreateShiftInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const shiftCode = typeof body.shiftCode === 'string' ? body.shiftCode.trim().toUpperCase() : '';
  if (shiftCode.length < 2 || shiftCode.length > 40) errors.push('Mã ca trực (shiftCode) phải từ 2–40 ký tự.');

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 2 || title.length > 150) errors.push('Tiêu đề ca trực (title) phải từ 2–150 ký tự.');

  const deptStr = typeof body.department === 'string' ? body.department.trim().toUpperCase() : '';
  if (!ASSIGNABLE_SHIFT_DEPARTMENTS.includes(deptStr as StaffDepartment)) {
    errors.push(`Phòng ban ca trực không hợp lệ. Chấp nhận: ${ASSIGNABLE_SHIFT_DEPARTMENTS.join(', ')}.`);
  }

  const startsAt = body.startsAt ? new Date(body.startsAt) : new Date(NaN);
  const endsAt = body.endsAt ? new Date(body.endsAt) : new Date(NaN);
  if (Number.isNaN(startsAt.getTime())) errors.push('Thời điểm bắt đầu (startsAt) không hợp lệ.');
  if (Number.isNaN(endsAt.getTime())) errors.push('Thời điểm kết thúc (endsAt) không hợp lệ.');
  if (!Number.isNaN(startsAt.getTime()) && !Number.isNaN(endsAt.getTime())) {
    if (endsAt.getTime() <= startsAt.getTime()) {
      errors.push('Thời điểm kết thúc (endsAt) phải lớn hơn thời điểm bắt đầu (startsAt).');
    } else if (endsAt.getTime() - startsAt.getTime() > 24 * 3600_000) {
      errors.push('Thời lượng một ca trực không được vượt quá 24 giờ.');
    }
  }

  const shiftDate = body.shiftDate ? new Date(body.shiftDate) : startsAt;
  if (Number.isNaN(shiftDate.getTime())) errors.push('Ngày trực (shiftDate) không hợp lệ.');

  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      shiftCode,
      title,
      department: deptStr as StaffDepartment,
      shiftDate,
      startsAt,
      endsAt,
      notes,
    },
  };
}

export function validateAssignStaffInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const rawList: unknown[] = Array.isArray(body.userIds)
    ? body.userIds
    : body.userId !== undefined
      ? [body.userId]
      : [];
  const uniqueIds = Array.from(
    new Set(
      rawList
        .map((v) => parsePositiveInt(v))
        .filter((v): v is number => v !== null)
    )
  ).sort((a, b) => a - b); // Lock order ascending by userId

  if (uniqueIds.length === 0) {
    errors.push('Cần cung cấp ít nhất một userId nhân viên hợp lệ.');
  }
  const assignedRole =
    typeof body.assignedRole === 'string' && body.assignedRole.trim()
      ? body.assignedRole.trim().toUpperCase().slice(0, 40)
      : 'MEMBER';
  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 500) : null;

  return errors.length > 0
    ? { isValid: false, errors }
    : { isValid: true, errors: [], parsed: { userIds: uniqueIds, assignedRole, notes } };
}

export function validateHandoverInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const recipientId = parsePositiveInt(body.recipientId);
  if (!recipientId) errors.push('Người nhận bàn giao (recipientId) phải là số nguyên dương.');

  const summary = typeof body.summary === 'string' ? body.summary.trim() : '';
  if (summary.length < 5 || summary.length > 2000) {
    errors.push('Nội dung bàn giao ca (summary) phải từ 5–2000 ký tự.');
  }

  const location = typeof body.location === 'string' && body.location.trim() ? body.location.trim().slice(0, 150) : 'Văn phòng ca trực';
  const pendingItems = typeof body.pendingItems === 'string' && body.pendingItems.trim() ? body.pendingItems.trim().slice(0, 2000) : null;

  return errors.length > 0
    ? { isValid: false, errors }
    : { isValid: true, errors: [], parsed: { recipientId: recipientId!, summary, location, pendingItems } };
}
