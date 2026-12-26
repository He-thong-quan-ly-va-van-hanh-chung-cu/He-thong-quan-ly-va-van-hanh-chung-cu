// =========================================================================
// VALIDATOR NHẬT KÝ AN NINH & TUẦN TRA (APPEND-ONLY) — PROMPT 7/10
// KHÔNG cho phép PUT/PATCH/DELETE. Mọi cập nhật sự cố phải tạo bản ghi mới liên kết relatedLogId.
// =========================================================================

import { SecurityLogEventType, SecurityLogSeverity } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_SECURITY_EVENT_TYPES = Object.values(SecurityLogEventType);
export const VALID_SECURITY_SEVERITIES = Object.values(SecurityLogSeverity);

export function validateCreateSecurityLogInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const eventTypeStr = typeof body.eventType === 'string' ? body.eventType.trim().toUpperCase() : '';
  if (!VALID_SECURITY_EVENT_TYPES.includes(eventTypeStr as SecurityLogEventType)) {
    errors.push(`eventType không hợp lệ. Chấp nhận: ${VALID_SECURITY_EVENT_TYPES.join(', ')}.`);
  }
  const eventType = eventTypeStr as SecurityLogEventType;
  if (eventType === SecurityLogEventType.SHIFT_HANDOVER) {
    errors.push('Bàn giao ca phải được ghi nhận qua endpoint POST /api/operations/shifts/:id/handover.');
  }
  if (eventType === SecurityLogEventType.INCIDENT_FOLLOW_UP || eventType === SecurityLogEventType.INCIDENT_RESOLVED) {
    errors.push('Theo dõi/giải quyết sự cố phải sử dụng endpoint /:id/follow-up hoặc /:id/resolve.');
  }

  const severityStr = typeof body.severity === 'string' ? body.severity.trim().toUpperCase() : SecurityLogSeverity.INFO;
  if (!VALID_SECURITY_SEVERITIES.includes(severityStr as SecurityLogSeverity)) {
    errors.push('Mức độ nghiêm trọng (severity) không hợp lệ.');
  }

  const location = typeof body.location === 'string' ? body.location.trim() : '';
  if (location.length < 2 || location.length > 150) errors.push('Vị trí (location) phải từ 2–150 ký tự.');

  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (description.length < 3 || description.length > 2000) errors.push('Nội dung mô tả (description) phải từ 3–2000 ký tự.');

  const checkpointCode = typeof body.checkpointCode === 'string' && body.checkpointCode.trim() ? body.checkpointCode.trim().toUpperCase().slice(0, 50) : null;
  const actionTaken = typeof body.actionTaken === 'string' && body.actionTaken.trim() ? body.actionTaken.trim().slice(0, 1000) : null;
  const isSensitive = body.isSensitive === true;

  const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) errors.push('occurredAt không hợp lệ.');

  const shiftAssignmentId = body.shiftAssignmentId ? parsePositiveInt(body.shiftAssignmentId) : null;
  const relatedVisitorLogId = body.relatedVisitorLogId ? parsePositiveInt(body.relatedVisitorLogId) : null;
  const relatedAlertId = body.relatedAlertId ? parsePositiveInt(body.relatedAlertId) : null;
  const mediaAssetId = body.mediaAssetId ? parsePositiveInt(body.mediaAssetId) : null;

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      eventType,
      severity: severityStr as SecurityLogSeverity,
      occurredAt,
      location,
      checkpointCode,
      description,
      actionTaken,
      isSensitive,
      shiftAssignmentId,
      relatedVisitorLogId,
      relatedAlertId,
      mediaAssetId,
    },
  };
}

export function validateIncidentAppendInput(body: any, requireActionTaken: boolean) {
  const errors: string[] = [];
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  if (description.length < 3 || description.length > 2000) {
    errors.push('Nội dung cập nhật (description) phải từ 3–2000 ký tự.');
  }
  const actionTaken = typeof body?.actionTaken === 'string' ? body.actionTaken.trim() : '';
  if (requireActionTaken && actionTaken.length < 3) {
    errors.push('Kết thúc sự cố bắt buộc nhập hành động xử lý (actionTaken >= 3 ký tự).');
  }
  const mediaAssetId = body?.mediaAssetId ? parsePositiveInt(body.mediaAssetId) : null;
  return errors.length > 0
    ? { isValid: false, errors }
    : { isValid: true, errors: [], parsed: { description, actionTaken: actionTaken || null, mediaAssetId } };
}
