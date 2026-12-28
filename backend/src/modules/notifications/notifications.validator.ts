// =========================================================================
// VALIDATOR PHÂN HỆ THÔNG BÁO TÒA NHÀ (NOTIFICATIONS VALIDATOR — Prompt 8/10)
//   - Hỗ trợ targetScope chuẩn hóa: BUILDING | ROOM | DEPARTMENT | ROLE | USER | MULTI
//   - TỪ CHỐI magic string legacy ('TECHNICIAN', 'INTERNAL_CONTRACTS') khi tạo mới
//   - Kiểm duyệt deep-link targetPath theo allowlist
//   - Validate query filters, activityKey và payload import read-state
// =========================================================================

import {
  NotificationAudienceType,
  NotificationPriority,
  NotificationTargetScope,
  Role,
  StaffDepartment,
} from '@prisma/client';
import { containsBase64Payload, parsePositiveInt } from '../../common/utils/validation';
import {
  INTERNAL_CONTRACTS_AUDIENCES,
  NotificationAudienceEntry,
  normalizeAudienceEntries,
  RESERVED_ROOM_NUMBERS,
  validateNotificationTargetPath,
} from './notification-audience.policy';

export interface CreateNotificationDto {
  title: string;
  content: string;
  targetScope: NotificationTargetScope;
  targetRoom: string | null;
  targetRoomId: number | null;
  targetDepartment: StaffDepartment | null;
  targetRole: Role | null;
  targetUserId: number | null;
  audiences: ReturnType<typeof normalizeAudienceEntries>;
  priority: NotificationPriority;
  entityType: string | null;
  entityId: string | null;
  targetPath: string | null;
}

export interface NotificationQueryDto {
  page: number;
  limit: number;
  targetRoom?: string;
  targetScope?: NotificationTargetScope;
  priority?: NotificationPriority;
  readStatus?: 'all' | 'read' | 'unread';
  entityType?: string;
  view?: 'inbox' | 'managed';
}

const VALID_CREATE_SCOPES = new Set<string>([
  NotificationTargetScope.BUILDING,
  NotificationTargetScope.ROOM,
  NotificationTargetScope.DEPARTMENT,
  NotificationTargetScope.ROLE,
  NotificationTargetScope.USER,
  NotificationTargetScope.MULTI,
]);

const VALID_QUERY_SCOPES = new Set<string>(Object.values(NotificationTargetScope));
const VALID_PRIORITIES = new Set<string>(Object.values(NotificationPriority));
const VALID_ROLES = new Set<string>(Object.values(Role));
const VALID_DEPARTMENTS = new Set<string>(
  Object.values(StaffDepartment).filter((d) => d !== StaffDepartment.UNASSIGNED)
);
const VALID_AUDIENCE_TYPES = new Set<string>(Object.values(NotificationAudienceType));

export const ACTIVITY_KEY_REGEX = /^[a-zA-Z0-9:._-]{3,120}$/;

export function validateActivityKey(raw: unknown): { isValid: boolean; value?: string; error?: string } {
  if (typeof raw !== 'string') {
    return { isValid: false, error: 'activityKey không hợp lệ.' };
  }
  const trimmed = raw.trim();
  if (!ACTIVITY_KEY_REGEX.test(trimmed)) {
    return { isValid: false, error: 'activityKey phải dài 3–120 ký tự và chỉ gồm chữ, số, :, ., _, -.' };
  }
  return { isValid: true, value: trimmed };
}

export function validateImportReadStateInput(payload: unknown): {
  isValid: boolean;
  data?: { readIds: string[]; lastReadAt: Date | null };
  error?: string;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { isValid: false, error: 'Payload import trạng thái đọc không hợp lệ.' };
  }
  const body = payload as Record<string, unknown>;
  const rawReadIds = body.readIds === undefined ? [] : body.readIds;
  if (!Array.isArray(rawReadIds)) {
    return { isValid: false, error: 'readIds phải là mảng chuỗi.' };
  }
  if (rawReadIds.length > 120) {
    return { isValid: false, error: 'Số lượng readIds tối đa trong một lần import là 120.' };
  }
  const readIds: string[] = [];
  const seen = new Set<string>();
  for (const item of rawReadIds) {
    const check = validateActivityKey(item);
    if (!check.isValid || !check.value) {
      return { isValid: false, error: `readId không hợp lệ: ${check.error}` };
    }
    if (!seen.has(check.value)) {
      seen.add(check.value);
      readIds.push(check.value);
    }
  }

  let lastReadAt: Date | null = null;
  if (body.lastReadAt !== undefined && body.lastReadAt !== null && body.lastReadAt !== '') {
    const parsed = new Date(String(body.lastReadAt));
    if (Number.isNaN(parsed.getTime())) {
      return { isValid: false, error: 'lastReadAt không phải thời gian ISO hợp lệ.' };
    }
    lastReadAt = parsed;
  }

  return { isValid: true, data: { readIds, lastReadAt } };
}

/**
 * Kiểm tra và chuẩn hóa payload tạo thông báo mới (POST /api/notifications)
 */
export function validateCreateNotificationInput(payload: unknown): {
  isValid: boolean;
  data?: CreateNotificationDto;
  error?: string;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { isValid: false, error: 'Payload không hợp lệ (yêu cầu một đối tượng JSON).' };
  }

  const body = payload as Record<string, unknown>;
  const { title, content, targetRoom } = body;

  // 1. Title
  if (typeof title !== 'string') {
    return { isValid: false, error: 'Tiêu đề thông báo là bắt buộc và phải là chuỗi ký tự.' };
  }
  const trimmedTitle = title.trim();
  if (trimmedTitle.length < 3) {
    return { isValid: false, error: 'Tiêu đề thông báo phải có độ dài tối thiểu 3 ký tự.' };
  }
  if (trimmedTitle.length > 200) {
    return { isValid: false, error: 'Tiêu đề thông báo không được vượt quá 200 ký tự.' };
  }
  if (containsBase64Payload(trimmedTitle)) {
    return { isValid: false, error: 'Tiêu đề không được chứa dữ liệu mã hóa Base64.' };
  }

  // 2. Content
  if (typeof content !== 'string') {
    return { isValid: false, error: 'Nội dung thông báo là bắt buộc và phải là chuỗi ký tự.' };
  }
  const trimmedContent = content.trim();
  if (trimmedContent.length < 5) {
    return { isValid: false, error: 'Nội dung thông báo phải có độ dài tối thiểu 5 ký tự.' };
  }
  if (trimmedContent.length > 5000) {
    return { isValid: false, error: 'Nội dung thông báo không được vượt quá 5000 ký tự.' };
  }
  if (containsBase64Payload(trimmedContent)) {
    return { isValid: false, error: 'Nội dung thông báo không được chứa dữ liệu mã hóa Base64. Hãy tải ảnh lên Cloud trước.' };
  }

  // 3. Reject legacy magic strings in targetRoom
  let normalizedTargetRoom: string | null = null;
  if (targetRoom !== undefined && targetRoom !== null) {
    if (typeof targetRoom !== 'string') {
      return { isValid: false, error: 'Căn hộ đích (targetRoom) phải là chuỗi ký tự tên phòng hoặc null.' };
    }
    const trimmedRoom = targetRoom.trim();
    if (trimmedRoom.length > 0) {
      if (RESERVED_ROOM_NUMBERS.has(trimmedRoom.toUpperCase())) {
        return {
          isValid: false,
          error: `Không chấp nhận mã đích cũ [${trimmedRoom}]. Vui lòng sử dụng targetScope='DEPARTMENT' (với targetDepartment) hoặc targetScope='MULTI' (với audiences).`,
        };
      }
      if (trimmedRoom.length > 50) {
        return { isValid: false, error: 'Tên căn hộ đích không được vượt quá 50 ký tự.' };
      }
      normalizedTargetRoom = trimmedRoom;
    }
  }

  // 4. Parse targetRoomId
  let targetRoomId: number | null = null;
  if (body.targetRoomId !== undefined && body.targetRoomId !== null && body.targetRoomId !== '') {
    const rid = parsePositiveInt(body.targetRoomId);
    if (!rid) {
      return { isValid: false, error: 'targetRoomId phải là số nguyên dương.' };
    }
    targetRoomId = rid;
  }

  // 5. Parse targetScope (infer ROOM when room specified without explicit targetScope)
  let targetScope: NotificationTargetScope;
  if (body.targetScope === undefined || body.targetScope === null || body.targetScope === '') {
    targetScope =
      targetRoomId || normalizedTargetRoom
        ? NotificationTargetScope.ROOM
        : NotificationTargetScope.BUILDING;
  } else {
    const rawScope = String(body.targetScope).trim().toUpperCase();
    if (!VALID_CREATE_SCOPES.has(rawScope)) {
      return {
        isValid: false,
        error: `targetScope không hợp lệ. Chấp nhận: ${Array.from(VALID_CREATE_SCOPES).join(', ')}.`,
      };
    }
    targetScope = rawScope as NotificationTargetScope;
  }

  // 6. Scope-specific fields (enforce strict mutual exclusivity)
  let targetDepartment: StaffDepartment | null = null;
  let targetRole: Role | null = null;
  let targetUserId: number | null = null;
  let audiences: ReturnType<typeof normalizeAudienceEntries> = [];

  if (targetScope === NotificationTargetScope.BUILDING) {
    if (targetRoomId || normalizedTargetRoom) {
      return { isValid: false, error: 'Thông báo BUILDING không được kèm targetRoom/targetRoomId.' };
    }
  } else if (targetScope === NotificationTargetScope.ROOM) {
    if (!targetRoomId && !normalizedTargetRoom) {
      return { isValid: false, error: 'Thông báo ROOM yêu cầu targetRoomId hoặc targetRoom.' };
    }
  } else if (targetScope === NotificationTargetScope.DEPARTMENT) {
    const rawDept = String(body.targetDepartment || '').trim().toUpperCase();
    if (!VALID_DEPARTMENTS.has(rawDept)) {
      return {
        isValid: false,
        error: `targetDepartment không hợp lệ. Chấp nhận: ${Array.from(VALID_DEPARTMENTS).join(', ')}.`,
      };
    }
    targetDepartment = rawDept as StaffDepartment;
    normalizedTargetRoom = null;
    targetRoomId = null;
  } else if (targetScope === NotificationTargetScope.ROLE) {
    const rawRole = String(body.targetRole || '').trim().toUpperCase();
    if (!VALID_ROLES.has(rawRole)) {
      return { isValid: false, error: `targetRole không hợp lệ. Chấp nhận: ${Array.from(VALID_ROLES).join(', ')}.` };
    }
    targetRole = rawRole as Role;
    normalizedTargetRoom = null;
    targetRoomId = null;
  } else if (targetScope === NotificationTargetScope.USER) {
    const uid = parsePositiveInt(body.targetUserId);
    if (!uid) {
      return { isValid: false, error: 'Thông báo USER yêu cầu targetUserId nguyên dương.' };
    }
    targetUserId = uid;
    normalizedTargetRoom = null;
    targetRoomId = null;
  } else if (targetScope === NotificationTargetScope.MULTI) {
    normalizedTargetRoom = null;
    targetRoomId = null;
    const rawPreset = typeof body.audiencePreset === 'string' ? body.audiencePreset.trim().toUpperCase() : '';
    if (rawPreset === 'INTERNAL_CONTRACTS') {
      audiences = INTERNAL_CONTRACTS_AUDIENCES.map((a) => ({ ...a }));
    } else {
      if (!Array.isArray(body.audiences) || body.audiences.length === 0) {
        return { isValid: false, error: 'Thông báo MULTI yêu cầu danh sách audiences không rỗng.' };
      }
      if (body.audiences.length > 50) {
        return { isValid: false, error: 'Số lượng audience tối đa là 50.' };
      }
      const parsedEntries: NotificationAudienceEntry[] = [];
      for (const item of body.audiences) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return { isValid: false, error: 'Mỗi phần tử audiences phải là JSON object.' };
        }
        const a = item as Record<string, unknown>;
        const t = String(a.targetType || '').trim().toUpperCase();
        if (!VALID_AUDIENCE_TYPES.has(t)) {
          return { isValid: false, error: `audience.targetType không hợp lệ: ${t}.` };
        }
        if (t === NotificationAudienceType.ROLE) {
          const r = String(a.targetRole || '').trim().toUpperCase();
          if (!VALID_ROLES.has(r)) return { isValid: false, error: `audience.targetRole không hợp lệ: ${r}.` };
          parsedEntries.push({ targetType: NotificationAudienceType.ROLE, targetRole: r as Role });
        } else if (t === NotificationAudienceType.DEPARTMENT) {
          const d = String(a.targetDepartment || '').trim().toUpperCase();
          if (!VALID_DEPARTMENTS.has(d)) return { isValid: false, error: `audience.targetDepartment không hợp lệ: ${d}.` };
          parsedEntries.push({
            targetType: NotificationAudienceType.DEPARTMENT,
            targetDepartment: d as StaffDepartment,
          });
        } else if (t === NotificationAudienceType.ROOM) {
          const rid = parsePositiveInt(a.targetRoomId);
          if (!rid) return { isValid: false, error: 'audience.targetRoomId phải là số nguyên dương.' };
          parsedEntries.push({ targetType: NotificationAudienceType.ROOM, targetRoomId: rid });
        } else if (t === NotificationAudienceType.USER) {
          const uid = parsePositiveInt(a.targetUserId);
          if (!uid) return { isValid: false, error: 'audience.targetUserId phải là số nguyên dương.' };
          parsedEntries.push({ targetType: NotificationAudienceType.USER, targetUserId: uid });
        }
      }
      audiences = normalizeAudienceEntries(parsedEntries);
    }
  }

  // 7. Priority
  let priority: NotificationPriority = NotificationPriority.NORMAL;
  if (body.priority !== undefined && body.priority !== null && body.priority !== '') {
    const rawPrio = String(body.priority).trim().toUpperCase();
    if (!VALID_PRIORITIES.has(rawPrio)) {
      return {
        isValid: false,
        error: `priority không hợp lệ. Chấp nhận: ${Array.from(VALID_PRIORITIES).join(', ')}.`,
      };
    }
    priority = rawPrio as NotificationPriority;
  }

  // 8. Metadata & deep-link allowlist
  const entityType =
    typeof body.entityType === 'string' && body.entityType.trim()
      ? body.entityType.trim().slice(0, 60)
      : 'Notification';
  const entityId =
    body.entityId !== undefined && body.entityId !== null && String(body.entityId).trim()
      ? String(body.entityId).trim().slice(0, 80)
      : null;

  const pathCheck = validateNotificationTargetPath(body.targetPath);
  if (!pathCheck.isValid) {
    return { isValid: false, error: pathCheck.error };
  }

  return {
    isValid: true,
    data: {
      title: trimmedTitle,
      content: trimmedContent,
      targetScope,
      targetRoom: normalizedTargetRoom,
      targetRoomId,
      targetDepartment,
      targetRole,
      targetUserId,
      audiences,
      priority,
      entityType,
      entityId,
      targetPath: pathCheck.value,
    },
  };
}

/**
 * Kiểm tra và chuẩn hóa query params (GET /api/notifications)
 */
export function validateNotificationQuery(query: Record<string, unknown>): NotificationQueryDto {
  let page = 1;
  let limit = 20;

  if (query.page !== undefined) {
    const parsedPage = parseInt(String(query.page), 10);
    if (!isNaN(parsedPage) && parsedPage > 0) page = parsedPage;
  }
  if (query.limit !== undefined) {
    const parsedLimit = parseInt(String(query.limit), 10);
    if (!isNaN(parsedLimit) && parsedLimit > 0) limit = Math.min(parsedLimit, 50);
  }

  const targetRoom =
    typeof query.targetRoom === 'string' && query.targetRoom.trim() ? query.targetRoom.trim() : undefined;

  let targetScope: NotificationTargetScope | undefined;
  if (typeof query.targetScope === 'string' && query.targetScope.trim()) {
    const s = query.targetScope.trim().toUpperCase();
    if (VALID_QUERY_SCOPES.has(s)) targetScope = s as NotificationTargetScope;
  }

  let priority: NotificationPriority | undefined;
  if (typeof query.priority === 'string' && query.priority.trim()) {
    const p = query.priority.trim().toUpperCase();
    if (VALID_PRIORITIES.has(p)) priority = p as NotificationPriority;
  }

  let readStatus: 'all' | 'read' | 'unread' = 'all';
  if (typeof query.readStatus === 'string' && query.readStatus.trim()) {
    const rs = query.readStatus.trim().toLowerCase();
    if (rs === 'read' || rs === 'unread' || rs === 'all') readStatus = rs;
  }

  const entityType =
    typeof query.entityType === 'string' && query.entityType.trim()
      ? query.entityType.trim().slice(0, 60)
      : undefined;

  let view: 'inbox' | 'managed' = 'inbox';
  if (typeof query.view === 'string' && query.view.trim().toLowerCase() === 'managed') {
    view = 'managed';
  }

  return { page, limit, targetRoom, targetScope, priority, readStatus, entityType, view };
}
