// =========================================================================
// VALIDATOR QUẢN LÝ KHÁCH RA/VÀO & XÁC MINH PHƯƠNG TIỆN (PROMPT 7/10)
// Tái sử dụng normalizeLicensePlate() từ vehicles.validator.ts — KHÔNG nhân bản logic.
// KHÔNG lưu CCCD / hộ chiếu / ảnh giấy tờ tùy thân.
// =========================================================================

import { VehicleStatus, VisitorStatus } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';
import { normalizeLicensePlate } from '../vehicles/vehicles.validator';

export { normalizeLicensePlate };

export const VALID_VISITOR_STATUSES = Object.values(VisitorStatus);

export type VehicleMatchStatus =
  | 'REGISTERED_ACTIVE_APARTMENT_VEHICLE'
  | 'INVALID_OR_REVOKED_REGISTRATION'
  | 'UNKNOWN_VISITOR_VEHICLE';

export function evaluateVehicleVerification(
  vehicle: {
    id: number;
    vehicleType: string;
    status: VehicleStatus;
    effectiveFrom: Date | null;
    revokedAt: Date | null;
    room?: { roomNumber: string } | null;
  } | null,
  now: Date = new Date()
): {
  matchStatus: VehicleMatchStatus;
  linkedVehicleId: number | null;
  vehicleType: string | null;
  roomNumber: string | null;
} {
  if (!vehicle) {
    return {
      matchStatus: 'UNKNOWN_VISITOR_VEHICLE',
      linkedVehicleId: null,
      vehicleType: null,
      roomNumber: null,
    };
  }
  const effectiveOk = !vehicle.effectiveFrom || vehicle.effectiveFrom.getTime() <= now.getTime();
  const notRevoked = !vehicle.revokedAt || vehicle.revokedAt.getTime() > now.getTime();
  if (vehicle.status === VehicleStatus.APPROVED && effectiveOk && notRevoked) {
    return {
      matchStatus: 'REGISTERED_ACTIVE_APARTMENT_VEHICLE',
      linkedVehicleId: vehicle.id,
      vehicleType: vehicle.vehicleType,
      roomNumber: vehicle.room?.roomNumber ?? null,
    };
  }
  return {
    matchStatus: 'INVALID_OR_REVOKED_REGISTRATION',
    linkedVehicleId: null,
    vehicleType: null,
    roomNumber: null,
  };
}

export function maskVisitorForCaller<T extends { phone?: string | null }>(row: T, canViewContact: boolean): T {
  if (canViewContact) return row;
  return { ...row, phone: null };
}

export function validateRegisterVisitorInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  if (fullName.length < 2 || fullName.length > 120) errors.push('Họ tên khách (fullName) phải từ 2–120 ký tự.');

  const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
  if (purpose.length < 2 || purpose.length > 200) errors.push('Mục đích đến (purpose) phải từ 2–200 ký tự.');

  const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim().slice(0, 20) : null;
  const company = typeof body.company === 'string' && body.company.trim() ? body.company.trim().slice(0, 120) : null;
  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;

  let hostRoomId: number | null = null;
  if (body.hostRoomId !== undefined && body.hostRoomId !== null && body.hostRoomId !== '') {
    const rid = parsePositiveInt(body.hostRoomId);
    if (!rid) errors.push('hostRoomId không hợp lệ.');
    else hostRoomId = rid;
  }

  let hostResidentId: number | null = null;
  if (body.hostResidentId !== undefined && body.hostResidentId !== null && body.hostResidentId !== '') {
    const uid = parsePositiveInt(body.hostResidentId);
    if (!uid) errors.push('hostResidentId không hợp lệ.');
    else hostResidentId = uid;
  }

  let expectedAt: Date | null = null;
  if (body.expectedAt !== undefined && body.expectedAt !== null && body.expectedAt !== '') {
    const dt = new Date(body.expectedAt);
    if (Number.isNaN(dt.getTime())) errors.push('expectedAt không hợp lệ.');
    else expectedAt = dt;
  }

  let vehiclePlate: string | null = null;
  let normalizedVehiclePlate: string | null = null;
  if (body.vehiclePlate !== undefined && body.vehiclePlate !== null && String(body.vehiclePlate).trim() !== '') {
    const np = normalizeLicensePlate(body.vehiclePlate);
    if (!np.isValid) errors.push(np.error!);
    else {
      vehiclePlate = np.displayPlate!;
      normalizedVehiclePlate = np.normalizedPlate!;
    }
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      fullName,
      phone,
      company,
      purpose,
      hostRoomId,
      hostResidentId,
      expectedAt,
      vehiclePlate,
      normalizedVehiclePlate,
      notes,
    },
  };
}
