// =========================================================================
// VALIDATOR PHÂN HỆ QUẢN LÝ CĂN HỘ (ROOMS MODULE)
// Phụ trách: Việt Hoàng (Backend Lead)
// =========================================================================

import { RoomStatus, RoomType } from '@prisma/client';
import { MAX_POSTGRES_INT4, parsePositiveInt } from '../../common/utils/validation';

function parseStrictInteger(val: unknown): number | null {
  if (val === undefined || val === null || typeof val === 'boolean') return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && Math.abs(num) <= MAX_POSTGRES_INT4 ? num : null;
  }
  if (typeof val === 'number') {
    return Number.isInteger(val) && Math.abs(val) <= MAX_POSTGRES_INT4 ? val : null;
  }
  return null;
}

function parseStrictPositiveNumber(val: unknown): number | null {
  if (val === undefined || val === null || typeof val === 'boolean') return null;
  if (typeof val === 'string' && val.trim() === '') return null;
  if (typeof val !== 'string' && typeof val !== 'number') return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export interface ValidationResult<T> {
  isValid: boolean;
  errors: string[];
  parsed?: T;
}

export interface RoomsQuery {
  page: number;
  limit: number;
  search?: string;
  floor?: number;
  status?: RoomStatus;
  type?: RoomType;
  isArchived?: boolean;
  includeArchived?: boolean;
}

export interface CreateRoomInput {
  roomNumber: string;
  floor: number;
  area: number;
  type: RoomType;
  status: RoomStatus;
}

export interface UpdateRoomInput {
  roomNumber?: string;
  floor?: number;
  area?: number;
  type?: RoomType;
  status?: RoomStatus;
}

const VALID_ROOM_STATUSES: RoomStatus[] = [
  RoomStatus.VACANT,
  RoomStatus.OCCUPIED,
  RoomStatus.MAINTENANCE,
];

export const VALID_ROOM_TYPES: RoomType[] = [
  RoomType.STUDIO,
  RoomType.ONE_BEDROOM,
  RoomType.TWO_BEDROOM,
  RoomType.THREE_BEDROOM,
  RoomType.PENTHOUSE,
  RoomType.SHOPHOUSE,
  RoomType.OTHER,
];

/**
 * Validate query params cho API GET /api/rooms
 */
export function validateRoomsQuery(query: any): ValidationResult<RoomsQuery> {
  const errors: string[] = [];
  const q = query || {};

  let page = 1;
  if (q.page !== undefined && q.page !== '') {
    const parsedPage = parsePositiveInt(q.page);
    if (!parsedPage) {
      errors.push("Tham số 'page' phải là số nguyên dương lớn hơn hoặc bằng 1.");
    } else {
      page = parsedPage;
    }
  }

  let limit = 20;
  if (q.limit !== undefined && q.limit !== '') {
    const parsedLimit = parsePositiveInt(q.limit);
    if (!parsedLimit || parsedLimit > 100) {
      errors.push("Tham số 'limit' phải là số nguyên từ 1 đến 100.");
    } else {
      limit = parsedLimit;
    }
  }

  if (Number(page - 1) * Number(limit) > MAX_POSTGRES_INT4) {
    errors.push("Tham số 'page' vượt quá giới hạn phân trang cho phép.");
  }

  let floor: number | undefined;
  if (q.floor !== undefined && q.floor !== '') {
    const parsedFloor = parseStrictInteger(q.floor);
    if (parsedFloor === null) {
      errors.push("Tham số 'floor' phải là số nguyên hợp lệ.");
    } else {
      floor = parsedFloor;
    }
  }

  let status: RoomStatus | undefined;
  if (q.status !== undefined && q.status !== '') {
    const statusStr = String(q.status).toUpperCase();
    if (VALID_ROOM_STATUSES.includes(statusStr as RoomStatus)) {
      status = statusStr as RoomStatus;
    } else {
      errors.push(
        `Tham số 'status' không hợp lệ. Các giá trị hợp lệ: ${VALID_ROOM_STATUSES.join(', ')}.`
      );
    }
  }

  let type: RoomType | undefined;
  if (q.type !== undefined && q.type !== '') {
    const typeStr = String(q.type).toUpperCase();
    if (VALID_ROOM_TYPES.includes(typeStr as RoomType)) {
      type = typeStr as RoomType;
    } else {
      errors.push(`Tham số 'type' không hợp lệ. Các giá trị hợp lệ: ${VALID_ROOM_TYPES.join(', ')}.`);
    }
  }

  let isArchived: boolean | undefined;
  if (q.isArchived !== undefined && q.isArchived !== '') {
    const val = String(q.isArchived).trim().toLowerCase();
    if (val === 'true') isArchived = true;
    else if (val === 'false') isArchived = false;
    else errors.push("Tham số 'isArchived' phải là boolean ('true' hoặc 'false').");
  }

  let includeArchived: boolean | undefined;
  if (q.includeArchived !== undefined && q.includeArchived !== '') {
    const val = String(q.includeArchived).trim().toLowerCase();
    if (val === 'true') includeArchived = true;
    else if (val === 'false') includeArchived = false;
    else errors.push("Tham số 'includeArchived' phải là boolean ('true' hoặc 'false').");
  }

  const search = typeof q.search === 'string' && q.search.trim() ? q.search.trim().slice(0, 100) : undefined;

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed: { page, limit, search, floor, status, type, isArchived, includeArchived },
  };
}

/**
 * Validate payload cho API POST /api/rooms
 */
export function validateCreateRoomInput(body: any): ValidationResult<CreateRoomInput> {
  const errors: string[] = [];

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      isValid: false,
      errors: ['Dữ liệu tạo căn hộ không hợp lệ (yêu cầu JSON object).'],
    };
  }

  const { roomNumber, floor, area, status, type } = body;

  // 1. Validate roomNumber
  if (roomNumber === undefined || roomNumber === null || typeof roomNumber !== 'string') {
    errors.push('Số phòng (roomNumber) là bắt buộc và phải là chuỗi văn bản.');
  } else {
    const trimmed = roomNumber.trim();
    if (!trimmed) {
      errors.push('Số phòng (roomNumber) không được để trống.');
    } else if (trimmed.length > 50) {
      errors.push('Số phòng (roomNumber) không được vượt quá 50 ký tự.');
    } else if (trimmed.includes(':')) {
      errors.push('Số phòng (roomNumber) không được chứa dấu hai chấm (:).');
    } else if (trimmed.toUpperCase() === 'TECHNICIAN' || trimmed.toUpperCase() === 'INTERNAL_CONTRACTS') {
      errors.push('Số phòng (roomNumber) không được trùng từ khóa hệ thống dành riêng (TECHNICIAN, INTERNAL_CONTRACTS).');
    }
  }

  // 2. Validate floor
  const parsedFloor = parseStrictInteger(floor);
  if (floor === undefined || floor === null || floor === '') {
    errors.push('Tầng (floor) là bắt buộc.');
  } else if (parsedFloor === null) {
    errors.push('Tầng (floor) phải là số nguyên hợp lệ.');
  }

  // 3. Validate area
  const parsedArea = parseStrictPositiveNumber(area);
  if (area === undefined || area === null || area === '') {
    errors.push('Diện tích (area) là bắt buộc.');
  } else if (parsedArea === null) {
    errors.push('Diện tích (area) phải là số dương lớn hơn 0.');
  }

  // 4. Validate type
  let roomType: RoomType = RoomType.TWO_BEDROOM;
  if (type !== undefined && type !== null && type !== '') {
    const typeStr = String(type).toUpperCase();
    if (VALID_ROOM_TYPES.includes(typeStr as RoomType)) {
      roomType = typeStr as RoomType;
    } else {
      errors.push(`Loại căn hộ (type) không hợp lệ. Chỉ chấp nhận: ${VALID_ROOM_TYPES.join(', ')}.`);
    }
  }

  // 5. Validate status (khởi tạo: chỉ chấp nhận VACANT hoặc MAINTENANCE, cấm OCCUPIED khi tạo mới)
  let initialStatus: RoomStatus = RoomStatus.VACANT;
  if (status !== undefined && status !== null && status !== '') {
    const statusStr = String(status).toUpperCase();
    if (statusStr === RoomStatus.OCCUPIED) {
      errors.push(
        'Không thể khởi tạo căn hộ ở trạng thái Đang có người ở (OCCUPIED) khi chưa có cư dân được phê duyệt.'
      );
    } else if (statusStr === RoomStatus.VACANT || statusStr === RoomStatus.MAINTENANCE) {
      initialStatus = statusStr as RoomStatus;
    } else {
      errors.push(
        `Trạng thái căn hộ không hợp lệ. Chỉ chấp nhận: ${RoomStatus.VACANT}, ${RoomStatus.MAINTENANCE}.`
      );
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed: {
      roomNumber: String(roomNumber).trim(),
      floor: Number(floor),
      area: Number(area),
      type: roomType,
      status: initialStatus,
    },
  };
}

/**
 * Validate payload cho API PUT /api/rooms/:id
 */
export function validateUpdateRoomInput(body: any): ValidationResult<UpdateRoomInput> {
  const errors: string[] = [];

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      isValid: false,
      errors: ['Dữ liệu cập nhật căn hộ không hợp lệ (yêu cầu JSON object).'],
    };
  }

  const { roomNumber, floor, area, status, type } = body;
  const hasUpdateFields =
    roomNumber !== undefined ||
    floor !== undefined ||
    area !== undefined ||
    status !== undefined ||
    type !== undefined;

  if (!hasUpdateFields) {
    return {
      isValid: false,
      errors: ['Cần cung cấp ít nhất một trường để cập nhật (roomNumber, floor, area, type, status).'],
    };
  }

  const parsed: UpdateRoomInput = {};

  // 1. roomNumber nếu có
  if (roomNumber !== undefined) {
    if (typeof roomNumber !== 'string') {
      errors.push('Số phòng (roomNumber) phải là chuỗi văn bản.');
    } else {
      const trimmed = roomNumber.trim();
      if (!trimmed) {
        errors.push('Số phòng (roomNumber) không được để trống.');
      } else if (trimmed.length > 50) {
        errors.push('Số phòng (roomNumber) không được vượt quá 50 ký tự.');
      } else if (trimmed.includes(':')) {
        errors.push('Số phòng (roomNumber) không được chứa dấu hai chấm (:).');
      } else if (trimmed.toUpperCase() === 'TECHNICIAN' || trimmed.toUpperCase() === 'INTERNAL_CONTRACTS') {
        errors.push('Số phòng (roomNumber) không được trùng từ khóa hệ thống dành riêng (TECHNICIAN, INTERNAL_CONTRACTS).');
      } else {
        parsed.roomNumber = trimmed;
      }
    }
  }

  // 2. floor nếu có
  if (floor !== undefined) {
    const parsedFloor = parseStrictInteger(floor);
    if (parsedFloor === null) {
      errors.push('Tầng (floor) phải là số nguyên hợp lệ.');
    } else {
      parsed.floor = parsedFloor;
    }
  }

  // 3. area nếu có
  if (area !== undefined) {
    const parsedArea = parseStrictPositiveNumber(area);
    if (parsedArea === null) {
      errors.push('Diện tích (area) phải là số dương lớn hơn 0.');
    } else {
      parsed.area = parsedArea;
    }
  }

  // 4. type nếu có
  if (type !== undefined) {
    const typeStr = String(type).toUpperCase();
    if (VALID_ROOM_TYPES.includes(typeStr as RoomType)) {
      parsed.type = typeStr as RoomType;
    } else {
      errors.push(`Loại căn hộ (type) không hợp lệ. Các giá trị hợp lệ: ${VALID_ROOM_TYPES.join(', ')}.`);
    }
  }

  // 5. status nếu có
  if (status !== undefined) {
    const statusStr = String(status).toUpperCase();
    if (VALID_ROOM_STATUSES.includes(statusStr as RoomStatus)) {
      parsed.status = statusStr as RoomStatus;
    } else {
      errors.push(
        `Trạng thái căn hộ không hợp lệ. Các giá trị hợp lệ: ${VALID_ROOM_STATUSES.join(', ')}.`
      );
    }
  }

  if (errors.length > 0) {
    return { isValid: false, errors };
  }

  return {
    isValid: true,
    errors: [],
    parsed,
  };
}

/**
 * Validate param id cho API phòng
 */
export function validateRoomIdParam(paramId: any): { isValid: boolean; roomId?: number; error?: string } {
  if (paramId === undefined || paramId === null || paramId === '') {
    return { isValid: false, error: 'Mã định danh căn hộ (id) là bắt buộc.' };
  }

  const id = parsePositiveInt(paramId);
  if (!id) {
    return { isValid: false, error: 'Mã định danh căn hộ (id) phải là số nguyên dương.' };
  }

  return { isValid: true, roomId: id };
}

/**
 * Validate lý do lưu trữ căn hộ (POST /api/rooms/:id/archive)
 */
export function validateArchiveRoomInput(body: any): ValidationResult<{ reason: string }> {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 5 || reason.length > 500) {
    return {
      isValid: false,
      errors: ['Lý do lưu trữ căn hộ (reason) phải từ 5 đến 500 ký tự.'],
    };
  }
  return { isValid: true, errors: [], parsed: { reason } };
}
