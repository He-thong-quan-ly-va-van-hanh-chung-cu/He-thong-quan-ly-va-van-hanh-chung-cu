// =========================================================================
// VALIDATOR QUẢN LÝ PHƯƠNG TIỆN (VEHICLES) — Prompt 5/10
// Chuẩn hóa biển số phía server; tuyệt đối không tin normalizedPlate do client gửi.
// =========================================================================

import { VehicleStatus, VehicleType } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_VEHICLE_TYPES = Object.values(VehicleType);
export const VALID_VEHICLE_STATUSES = Object.values(VehicleStatus);

/**
 * Chuẩn hóa biển số xe:
 * - Bỏ khoảng trắng đầu/cuối, đổi chữ hoa.
 * - Loại bỏ dấu phân cách '-', '.', ' ', '_'.
 * - Chỉ giữ chữ cái ASCII A-Z và số 0-9; độ dài 4..15 ký tự.
 */
export function normalizeLicensePlate(raw: unknown): {
  isValid: boolean;
  displayPlate?: string;
  normalizedPlate?: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return { isValid: false, error: 'Biển số xe (licensePlate) phải là chuỗi ký tự.' };
  }
  const trimmed = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { isValid: false, error: 'Biển số xe (licensePlate) là bắt buộc.' };
  }
  if (!/^[A-Z0-9\s.\-_]+$/.test(trimmed)) {
    return { isValid: false, error: 'Biển số xe chứa ký tự không hợp lệ (chỉ cho phép chữ cái không dấu, số, khoảng trắng, dấu gạch ngang và dấu chấm).' };
  }
  const normalized = trimmed.replace(/[\s.\-_]+/g, '');
  if (normalized.length < 4 || normalized.length > 15) {
    return { isValid: false, error: 'Biển số xe sau chuẩn hóa phải có từ 4 đến 15 ký tự.' };
  }
  return {
    isValid: true,
    displayPlate: trimmed.slice(0, 30),
    normalizedPlate: normalized,
  };
}

export function validateCreateVehicleInput(body: any) {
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

  const plate = normalizeLicensePlate(body.licensePlate);
  if (!plate.isValid) errors.push(plate.error!);

  const typeStr = body.vehicleType ? String(body.vehicleType).trim().toUpperCase() : VehicleType.MOTORBIKE;
  if (!VALID_VEHICLE_TYPES.includes(typeStr as VehicleType)) {
    errors.push(`Loại phương tiện không hợp lệ. Chấp nhận: ${VALID_VEHICLE_TYPES.join(', ')}.`);
  }

  let householdMemberId: number | null = null;
  if (body.householdMemberId !== undefined && body.householdMemberId !== null && body.householdMemberId !== '') {
    const mid = parsePositiveInt(body.householdMemberId);
    if (!mid) errors.push('Mã thành viên hộ (householdMemberId) không hợp lệ.');
    else householdMemberId = mid;
  }

  const brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim().slice(0, 50) : null;
  const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim().slice(0, 50) : null;
  const color = typeof body.color === 'string' && body.color.trim() ? body.color.trim().slice(0, 30) : null;

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      roomId,
      householdMemberId,
      vehicleType: typeStr as VehicleType,
      licensePlate: plate.displayPlate!,
      normalizedPlate: plate.normalizedPlate!,
      brand,
      model,
      color,
    },
  };
}

export function validateUpdateVehicleInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const parsed: any = {};
  if (body.licensePlate !== undefined) {
    const plate = normalizeLicensePlate(body.licensePlate);
    if (!plate.isValid) errors.push(plate.error!);
    else {
      parsed.licensePlate = plate.displayPlate;
      parsed.normalizedPlate = plate.normalizedPlate;
      parsed.activeNormalizedPlate = plate.normalizedPlate;
    }
  }
  if (body.vehicleType !== undefined) {
    const typeStr = String(body.vehicleType).trim().toUpperCase();
    if (!VALID_VEHICLE_TYPES.includes(typeStr as VehicleType)) errors.push('Loại phương tiện không hợp lệ.');
    else parsed.vehicleType = typeStr as VehicleType;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'brand')) {
    parsed.brand = typeof body.brand === 'string' && body.brand.trim() ? body.brand.trim().slice(0, 50) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'model')) {
    parsed.model = typeof body.model === 'string' && body.model.trim() ? body.model.trim().slice(0, 50) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'color')) {
    parsed.color = typeof body.color === 'string' && body.color.trim() ? body.color.trim().slice(0, 30) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'householdMemberId')) {
    if (body.householdMemberId === null || body.householdMemberId === '') parsed.householdMemberId = null;
    else {
      const mid = parsePositiveInt(body.householdMemberId);
      if (!mid) errors.push('householdMemberId không hợp lệ.');
      else parsed.householdMemberId = mid;
    }
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
