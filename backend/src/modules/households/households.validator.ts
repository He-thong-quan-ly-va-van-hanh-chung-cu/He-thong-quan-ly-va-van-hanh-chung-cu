// =========================================================================
// VALIDATOR QUẢN LÝ THÀNH VIÊN HỘ GIA ĐÌNH (HOUSEHOLDS)
// Prompt 5/10 — không thu thập CCCD hay ngày sinh không cần thiết
// =========================================================================

import {
  HouseholdMemberStatus,
  HouseholdMemberType,
  HouseholdRelationship,
} from '@prisma/client';
import { normalizePhone } from '../../common/utils/security';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_RELATIONSHIPS = Object.values(HouseholdRelationship);
export const VALID_MEMBER_TYPES = Object.values(HouseholdMemberType);
export const VALID_MEMBER_STATUSES = Object.values(HouseholdMemberStatus);

export interface ValidationResult<T> {
  isValid: boolean;
  errors: string[];
  parsed?: T;
}

function parseOptionalDate(raw: unknown, label: string, errors: string[]): Date | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) {
    errors.push(`${label} không đúng định dạng ngày hợp lệ.`);
    return undefined;
  }
  return d;
}

export function validateCreateHouseholdMemberInput(body: any): ValidationResult<{
  roomId?: number;
  fullName: string;
  relationship: HouseholdRelationship;
  memberType: HouseholdMemberType;
  phone: string | null;
  linkedUserId: number | null;
  moveInDate: Date;
}> {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  let roomId: number | undefined;
  if (body.roomId !== undefined && body.roomId !== null && body.roomId !== '') {
    const parsedRoom = parsePositiveInt(body.roomId);
    if (!parsedRoom) errors.push('Mã căn hộ (roomId) phải là số nguyên dương.');
    else roomId = parsedRoom;
  }

  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  if (fullName.length < 2 || fullName.length > 100) {
    errors.push('Họ và tên thành viên (fullName) phải từ 2 đến 100 ký tự.');
  }

  const relStr = body.relationship ? String(body.relationship).trim().toUpperCase() : HouseholdRelationship.RELATIVE;
  if (!VALID_RELATIONSHIPS.includes(relStr as HouseholdRelationship)) {
    errors.push(`Quan hệ (relationship) không hợp lệ. Chấp nhận: ${VALID_RELATIONSHIPS.join(', ')}.`);
  }

  const typeStr = body.memberType ? String(body.memberType).trim().toUpperCase() : HouseholdMemberType.PERMANENT;
  if (!VALID_MEMBER_TYPES.includes(typeStr as HouseholdMemberType)) {
    errors.push(`Phân loại cư trú (memberType) không hợp lệ. Chấp nhận: ${VALID_MEMBER_TYPES.join(', ')}.`);
  }

  let phone: string | null = null;
  if (body.phone !== undefined && body.phone !== null && body.phone !== '') {
    if (typeof body.phone !== 'string') {
      errors.push('Số điện thoại phải là chuỗi ký tự.');
    } else {
      const normalized = normalizePhone(body.phone);
      if (normalized && !/^(0|\+)[0-9]{7,15}$/.test(normalized) && !/^[0-9]{8,15}$/.test(normalized)) {
        errors.push('Số điện thoại không hợp lệ (8 đến 15 chữ số).');
      } else {
        phone = normalized || null;
      }
    }
  }

  let linkedUserId: number | null = null;
  if (body.linkedUserId !== undefined && body.linkedUserId !== null && body.linkedUserId !== '') {
    const parsedUid = parsePositiveInt(body.linkedUserId);
    if (!parsedUid) errors.push('Mã tài khoản liên kết (linkedUserId) phải là số nguyên dương.');
    else linkedUserId = parsedUid;
  }

  const moveInDate = parseOptionalDate(body.moveInDate, 'Ngày chuyển đến (moveInDate)', errors) ?? new Date();

  if (errors.length > 0) return { isValid: false, errors };

  return {
    isValid: true,
    errors: [],
    parsed: {
      roomId,
      fullName,
      relationship: relStr as HouseholdRelationship,
      memberType: typeStr as HouseholdMemberType,
      phone,
      linkedUserId,
      moveInDate,
    },
  };
}

export function validateUpdateHouseholdMemberInput(body: any): ValidationResult<{
  fullName?: string;
  relationship?: HouseholdRelationship;
  memberType?: HouseholdMemberType;
  phone?: string | null;
  linkedUserId?: number | null;
  moveInDate?: Date;
}> {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const parsed: any = {};
  if (body.fullName !== undefined) {
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    if (fullName.length < 2 || fullName.length > 100) errors.push('Họ và tên (fullName) phải từ 2 đến 100 ký tự.');
    else parsed.fullName = fullName;
  }
  if (body.relationship !== undefined) {
    const relStr = String(body.relationship).trim().toUpperCase();
    if (!VALID_RELATIONSHIPS.includes(relStr as HouseholdRelationship)) errors.push('Quan hệ (relationship) không hợp lệ.');
    else parsed.relationship = relStr as HouseholdRelationship;
  }
  if (body.memberType !== undefined) {
    const typeStr = String(body.memberType).trim().toUpperCase();
    if (!VALID_MEMBER_TYPES.includes(typeStr as HouseholdMemberType)) errors.push('Phân loại cư trú (memberType) không hợp lệ.');
    else parsed.memberType = typeStr as HouseholdMemberType;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'phone')) {
    if (body.phone === null || body.phone === '') {
      parsed.phone = null;
    } else if (typeof body.phone !== 'string') {
      errors.push('Số điện thoại phải là chuỗi ký tự.');
    } else {
      const normalized = normalizePhone(body.phone);
      if (normalized && !/^(0|\+)[0-9]{7,15}$/.test(normalized) && !/^[0-9]{8,15}$/.test(normalized)) {
        errors.push('Số điện thoại không hợp lệ.');
      } else {
        parsed.phone = normalized || null;
      }
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'linkedUserId')) {
    if (body.linkedUserId === null || body.linkedUserId === '') {
      parsed.linkedUserId = null;
    } else {
      const uid = parsePositiveInt(body.linkedUserId);
      if (!uid) errors.push('linkedUserId phải là số nguyên dương.');
      else parsed.linkedUserId = uid;
    }
  }
  if (body.moveInDate !== undefined) {
    const d = parseOptionalDate(body.moveInDate, 'Ngày chuyển đến (moveInDate)', errors);
    if (d) parsed.moveInDate = d;
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }

  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
