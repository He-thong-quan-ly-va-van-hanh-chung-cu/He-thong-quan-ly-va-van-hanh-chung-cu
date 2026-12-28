// =========================================================================
// VALIDATOR QUẢN LÝ TÀI SẢN (ASSETS) — Prompt 6/10
// Kiểm soát chặt chẽ loại trừ lẫn nhau vị trí APARTMENT vs COMMON_AREA, giá mua Decimal >= 0.
// =========================================================================

import {
  AssetCategory,
  AssetCriticality,
  AssetLocationType,
  AssetStatus,
  Prisma,
} from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_ASSET_CATEGORIES = Object.values(AssetCategory);
export const VALID_ASSET_LOCATION_TYPES = Object.values(AssetLocationType);
export const VALID_ASSET_CRITICALITIES = Object.values(AssetCriticality);
export const VALID_ASSET_STATUSES = Object.values(AssetStatus);

export interface ValidationResult<T> {
  isValid: boolean;
  errors: string[];
  parsed?: T;
}

function parseOptionalDate(raw: unknown, label: string, errors: string[]): Date | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) {
    errors.push(`${label} không đúng định dạng ngày hợp lệ.`);
    return null;
  }
  return d;
}

function parseOptionalNonNegDecimal(raw: unknown, label: string, errors: string[]): Prisma.Decimal | null {
  if (raw === undefined || raw === null || raw === '') return null;
  try {
    const str = String(raw).trim();
    if (!/^-?\d+(\.\d{1,2})?$/.test(str)) {
      errors.push(`${label} phải là số thập phân tối đa 2 chữ số lẻ.`);
      return null;
    }
    const dec = new Prisma.Decimal(str);
    if (dec.lt(0) || dec.gt(new Prisma.Decimal('9999999999.99'))) {
      errors.push(`${label} phải từ 0 đến 9,999,999,999.99.`);
      return null;
    }
    return dec;
  } catch {
    errors.push(`${label} không hợp lệ.`);
    return null;
  }
}

export function validateCreateAssetInput(body: any): ValidationResult<{
  assetCode: string;
  name: string;
  category: AssetCategory;
  description: string | null;
  serialNumber: string | null;
  locationType: AssetLocationType;
  roomId: number | null;
  locationDescription: string | null;
  vendorId: number | null;
  purchaseDate: Date | null;
  commissionedAt: Date | null;
  warrantyExpiresAt: Date | null;
  purchasePrice: Prisma.Decimal | null;
  criticality: AssetCriticality;
  status: AssetStatus;
  mediaAssetId: number | null;
}> {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const assetCode = typeof body.assetCode === 'string' ? body.assetCode.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9\-_]{1,39}$/.test(assetCode)) {
    errors.push('Mã tài sản (assetCode) phải dài 2-40 ký tự, chỉ gồm chữ in hoa, số, "-" và "_".');
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 150) {
    errors.push('Tên tài sản (name) phải từ 2 đến 150 ký tự.');
  }

  const category = body.category ? String(body.category).trim().toUpperCase() : AssetCategory.OTHER;
  if (!VALID_ASSET_CATEGORIES.includes(category as AssetCategory)) {
    errors.push(`Danh mục tài sản (category) không hợp lệ. Chấp nhận: ${VALID_ASSET_CATEGORIES.join(', ')}.`);
  }

  const locationType = body.locationType ? String(body.locationType).trim().toUpperCase() : '';
  if (!VALID_ASSET_LOCATION_TYPES.includes(locationType as AssetLocationType)) {
    errors.push('Loại vị trí (locationType) bắt buộc là APARTMENT hoặc COMMON_AREA.');
  }

  let roomId: number | null = null;
  if (body.roomId !== undefined && body.roomId !== null && body.roomId !== '') {
    const r = parsePositiveInt(body.roomId);
    if (!r) errors.push('Mã căn hộ (roomId) phải là số nguyên dương.');
    else roomId = r;
  }

  const locDescRaw = typeof body.locationDescription === 'string' ? body.locationDescription.trim() : '';
  const locationDescription = locDescRaw ? locDescRaw.slice(0, 250) : null;

  if (locationType === AssetLocationType.APARTMENT) {
    if (!roomId) errors.push('Tài sản thuộc căn hộ (APARTMENT) bắt buộc có roomId hợp lệ.');
    if (locationDescription) errors.push('Tài sản thuộc căn hộ (APARTMENT) không được khai báo đồng thời locationDescription.');
  } else if (locationType === AssetLocationType.COMMON_AREA) {
    if (roomId) errors.push('Tài sản khu vực chung (COMMON_AREA) không được khai báo đồng thời roomId.');
    if (!locationDescription || locationDescription.length < 2) {
      errors.push('Tài sản khu vực chung (COMMON_AREA) bắt buộc có locationDescription (>= 2 ký tự).');
    }
  }

  let vendorId: number | null = null;
  if (body.vendorId !== undefined && body.vendorId !== null && body.vendorId !== '') {
    const v = parsePositiveInt(body.vendorId);
    if (!v) errors.push('Mã nhà cung cấp (vendorId) phải là số nguyên dương.');
    else vendorId = v;
  }

  let mediaAssetId: number | null = null;
  if (body.mediaAssetId !== undefined && body.mediaAssetId !== null && body.mediaAssetId !== '') {
    const m = parsePositiveInt(body.mediaAssetId);
    if (!m) errors.push('Mã ảnh tài sản (mediaAssetId) không hợp lệ.');
    else mediaAssetId = m;
  }

  const criticality = body.criticality ? String(body.criticality).trim().toUpperCase() : AssetCriticality.MEDIUM;
  if (!VALID_ASSET_CRITICALITIES.includes(criticality as AssetCriticality)) {
    errors.push(`Mức độ quan trọng (criticality) không hợp lệ. Chấp nhận: ${VALID_ASSET_CRITICALITIES.join(', ')}.`);
  }

  const status = body.status ? String(body.status).trim().toUpperCase() : AssetStatus.IN_SERVICE;
  if (!VALID_ASSET_STATUSES.includes(status as AssetStatus)) {
    errors.push(`Trạng thái (status) không hợp lệ.`);
  }
  if (status === AssetStatus.RETIRED) {
    errors.push('Không được tạo mới tài sản trực tiếp ở trạng thái RETIRED.');
  }

  const purchaseDate = parseOptionalDate(body.purchaseDate, 'Ngày mua (purchaseDate)', errors);
  const commissionedAt = parseOptionalDate(body.commissionedAt, 'Ngày đưa vào sử dụng (commissionedAt)', errors);
  const warrantyExpiresAt = parseOptionalDate(body.warrantyExpiresAt, 'Ngày hết bảo hành (warrantyExpiresAt)', errors);
  const purchasePrice = parseOptionalNonNegDecimal(body.purchasePrice, 'Giá mua (purchasePrice)', errors);

  if (purchaseDate && warrantyExpiresAt && warrantyExpiresAt < purchaseDate) {
    errors.push('Ngày hết bảo hành không được nhỏ hơn ngày mua.');
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      assetCode,
      name,
      category: category as AssetCategory,
      description: typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null,
      serialNumber: typeof body.serialNumber === 'string' && body.serialNumber.trim() ? body.serialNumber.trim().slice(0, 100) : null,
      locationType: locationType as AssetLocationType,
      roomId,
      locationDescription,
      vendorId,
      purchaseDate,
      commissionedAt,
      warrantyExpiresAt,
      purchasePrice,
      criticality: criticality as AssetCriticality,
      status: status as AssetStatus,
      mediaAssetId,
    },
  };
}

export function validateUpdateAssetInput(body: any): ValidationResult<Record<string, any>> {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const parsed: Record<string, any> = {};
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 150) errors.push('Tên tài sản phải từ 2 đến 150 ký tự.');
    else parsed.name = name;
  }
  if (body.category !== undefined) {
    const cat = String(body.category).trim().toUpperCase();
    if (!VALID_ASSET_CATEGORIES.includes(cat as AssetCategory)) errors.push('Danh mục tài sản không hợp lệ.');
    else parsed.category = cat as AssetCategory;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    parsed.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'serialNumber')) {
    parsed.serialNumber = typeof body.serialNumber === 'string' && body.serialNumber.trim() ? body.serialNumber.trim().slice(0, 100) : null;
  }
  if (body.locationType !== undefined) {
    const lt = String(body.locationType).trim().toUpperCase();
    if (!VALID_ASSET_LOCATION_TYPES.includes(lt as AssetLocationType)) errors.push('Loại vị trí không hợp lệ.');
    else parsed.locationType = lt as AssetLocationType;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'roomId')) {
    if (body.roomId === null || body.roomId === '') parsed.roomId = null;
    else {
      const r = parsePositiveInt(body.roomId);
      if (!r) errors.push('Mã căn hộ (roomId) không hợp lệ.');
      else parsed.roomId = r;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'locationDescription')) {
    parsed.locationDescription =
      typeof body.locationDescription === 'string' && body.locationDescription.trim()
        ? body.locationDescription.trim().slice(0, 250)
        : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'vendorId')) {
    if (body.vendorId === null || body.vendorId === '') parsed.vendorId = null;
    else {
      const v = parsePositiveInt(body.vendorId);
      if (!v) errors.push('Mã nhà cung cấp (vendorId) không hợp lệ.');
      else parsed.vendorId = v;
    }
  }
  if (body.criticality !== undefined) {
    const c = String(body.criticality).trim().toUpperCase();
    if (!VALID_ASSET_CRITICALITIES.includes(c as AssetCriticality)) errors.push('Mức độ quan trọng không hợp lệ.');
    else parsed.criticality = c as AssetCriticality;
  }
  if (body.status !== undefined) {
    const s = String(body.status).trim().toUpperCase();
    if (!VALID_ASSET_STATUSES.includes(s as AssetStatus)) errors.push('Trạng thái tài sản không hợp lệ.');
    else if (s === AssetStatus.RETIRED) errors.push('Vui lòng sử dụng endpoint POST /api/assets/:id/retire để ngừng sử dụng tài sản.');
    else parsed.status = s as AssetStatus;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'purchaseDate')) {
    parsed.purchaseDate = parseOptionalDate(body.purchaseDate, 'Ngày mua', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'commissionedAt')) {
    parsed.commissionedAt = parseOptionalDate(body.commissionedAt, 'Ngày đưa vào sử dụng', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'warrantyExpiresAt')) {
    parsed.warrantyExpiresAt = parseOptionalDate(body.warrantyExpiresAt, 'Ngày hết bảo hành', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'purchasePrice')) {
    parsed.purchasePrice = parseOptionalNonNegDecimal(body.purchasePrice, 'Giá mua', errors);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'mediaAssetId') && body.mediaAssetId !== null && body.mediaAssetId !== '') {
    const m = parsePositiveInt(body.mediaAssetId);
    if (!m) errors.push('Mã ảnh tài sản không hợp lệ.');
    else parsed.mediaAssetId = m;
  }

  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
