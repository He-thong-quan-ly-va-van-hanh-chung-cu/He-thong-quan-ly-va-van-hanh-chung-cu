// =========================================================================
// VALIDATOR & STATE MACHINE CHO CẢNH BÁO KHẨN CẤP (SOS / FIRE_ALARM)
// Độc lập hoàn toàn với TicketStatus. Không hỗ trợ xóa cứng.
// =========================================================================

import { EmergencyAlertStatus, EmergencyAlertType } from '@prisma/client';

export function isValidEmergencyType(value: unknown): value is EmergencyAlertType {
  return typeof value === 'string' && Object.values(EmergencyAlertType).includes(value as EmergencyAlertType);
}

export function isValidEmergencyStatus(value: unknown): value is EmergencyAlertStatus {
  return typeof value === 'string' && Object.values(EmergencyAlertStatus).includes(value as EmergencyAlertStatus);
}

export function validateTriggerEmergencyInput(body: any): {
  isValid: boolean;
  errors: string[];
  parsed?: {
    type: EmergencyAlertType;
    locationNote: string | null;
    message: string | null;
  };
} {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Dữ liệu gửi lên không đúng định dạng JSON.'] };
  }

  const rawType = typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
  if (!isValidEmergencyType(rawType)) {
    errors.push(`Loại cảnh báo không hợp lệ. Chỉ chấp nhận: ${Object.values(EmergencyAlertType).join(', ')}.`);
  }

  let locationNote: string | null = null;
  if (body.locationNote !== undefined && body.locationNote !== null) {
    if (typeof body.locationNote !== 'string') {
      errors.push('Ghi chú vị trí phải là chuỗi văn bản.');
    } else {
      const trimmed = body.locationNote.trim();
      if (trimmed.length > 200) {
        errors.push('Ghi chú vị trí không được vượt quá 200 ký tự.');
      }
      locationNote = trimmed || null;
    }
  }

  let message: string | null = null;
  if (body.message !== undefined && body.message !== null) {
    if (typeof body.message !== 'string') {
      errors.push('Nội dung cảnh báo phải là chuỗi văn bản.');
    } else {
      const trimmed = body.message.trim();
      if (trimmed.length > 500) {
        errors.push('Nội dung cảnh báo không được vượt quá 500 ký tự.');
      }
      message = trimmed || null;
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed: {
      type: rawType as EmergencyAlertType,
      locationNote,
      message,
    },
  };
}

export function validateResolveEmergencyInput(body: any): {
  isValid: boolean;
  error?: string;
  parsed?: {
    resolutionStatus: 'RESOLVED' | 'FALSE_ALARM';
    resolutionNote: string | null;
  };
} {
  const rawStatus = typeof body?.status === 'string' ? body.status.trim().toUpperCase() : 'RESOLVED';
  if (rawStatus !== EmergencyAlertStatus.RESOLVED && rawStatus !== EmergencyAlertStatus.FALSE_ALARM) {
    return {
      isValid: false,
      error: 'Trạng thái kết thúc cảnh báo chỉ chấp nhận RESOLVED hoặc FALSE_ALARM.',
    };
  }

  const rawNote = typeof body?.resolutionNote === 'string' ? body.resolutionNote.trim() : '';
  if (rawNote.length > 1000) {
    return { isValid: false, error: 'Ghi chú xử lý không được vượt quá 1000 ký tự.' };
  }

  if (rawStatus === EmergencyAlertStatus.FALSE_ALARM && rawNote.length < 5) {
    return {
      isValid: false,
      error: 'Đánh dấu báo nhầm (FALSE_ALARM) bắt buộc phải nhập lý do xác minh tối thiểu 5 ký tự.',
    };
  }

  return {
    isValid: true,
    parsed: {
      resolutionStatus: rawStatus as 'RESOLVED' | 'FALSE_ALARM',
      resolutionNote: rawNote || null,
    },
  };
}

export function canTransitionEmergencyStatus(
  currentStatus: EmergencyAlertStatus,
  action: 'ACKNOWLEDGE' | 'RESPOND' | 'RESOLVE'
): { allowed: boolean; reason?: string } {
  if (currentStatus === EmergencyAlertStatus.RESOLVED || currentStatus === EmergencyAlertStatus.FALSE_ALARM) {
    return {
      allowed: false,
      reason: `Cảnh báo đã kết thúc (${currentStatus}), không thể thay đổi trạng thái.`,
    };
  }

  if (action === 'ACKNOWLEDGE') {
    if (currentStatus !== EmergencyAlertStatus.ACTIVE) {
      return {
        allowed: false,
        reason: `Cảnh báo đã được tiếp nhận trước đó (trạng thái hiện tại: ${currentStatus}).`,
      };
    }
    return { allowed: true };
  }

  if (action === 'RESPOND') {
    if (currentStatus !== EmergencyAlertStatus.ACTIVE && currentStatus !== EmergencyAlertStatus.ACKNOWLEDGED) {
      return {
        allowed: false,
        reason: `Không thể chuyển sang RESPONDING từ trạng thái ${currentStatus}.`,
      };
    }
    return { allowed: true };
  }

  return { allowed: true };
}
