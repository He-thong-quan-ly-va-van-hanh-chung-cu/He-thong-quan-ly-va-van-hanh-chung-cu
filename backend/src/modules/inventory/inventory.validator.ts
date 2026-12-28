// =========================================================================
// VALIDATOR QUẢN LÝ KHO VẬT TƯ (INVENTORY) — Prompt 6/10
// Không bao giờ nhận quantityOnHand / quantityBefore / quantityAfter từ client.
// =========================================================================

import { InventoryItemStatus, Prisma, StockTransactionType } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_INVENTORY_STATUSES = Object.values(InventoryItemStatus);
export const VALID_STOCK_TX_TYPES = Object.values(StockTransactionType);

export function parseStrictPositiveQty(raw: unknown): { ok: boolean; value?: Prisma.Decimal; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: false, error: 'Số lượng (quantity) là bắt buộc.' };
  }
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(str)) {
    return { ok: false, error: 'Số lượng phải là số dương tối đa 3 chữ số thập phân.' };
  }
  try {
    const dec = new Prisma.Decimal(str);
    if (dec.lte(0) || dec.gt(new Prisma.Decimal('999999999.999'))) {
      return { ok: false, error: 'Số lượng phải > 0 và không vượt giới hạn.' };
    }
    return { ok: true, value: dec };
  } catch {
    return { ok: false, error: 'Số lượng không hợp lệ.' };
  }
}

export function parseNonNegDecimal3(raw: unknown, label: string): { ok: boolean; value?: Prisma.Decimal; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: new Prisma.Decimal('0.000') };
  }
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(str)) {
    return { ok: false, error: `${label} phải là số không âm tối đa 3 chữ số thập phân.` };
  }
  const dec = new Prisma.Decimal(str);
  if (dec.lt(0) || dec.gt(new Prisma.Decimal('999999999.999'))) {
    return { ok: false, error: `${label} ngoài phạm vi cho phép.` };
  }
  return { ok: true, value: dec };
}

export function validateCreateInventoryItemInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const sku = typeof body.sku === 'string' ? body.sku.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9\-_]{1,39}$/.test(sku)) {
    errors.push('Mã SKU phải dài 2-40 ký tự, gồm chữ in hoa, số, "-" và "_".');
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 150) errors.push('Tên vật tư phải từ 2 đến 150 ký tự.');

  const category = typeof body.category === 'string' ? body.category.trim() : '';
  if (category.length < 2 || category.length > 80) errors.push('Danh mục vật tư phải từ 2 đến 80 ký tự.');

  const unit = typeof body.unit === 'string' ? body.unit.trim() : '';
  if (unit.length < 1 || unit.length > 30) errors.push('Đơn vị tính (unit) phải từ 1 đến 30 ký tự.');

  const minRes = parseNonNegDecimal3(body.minimumStock, 'Mức tồn tối thiểu (minimumStock)');
  if (!minRes.ok) errors.push(minRes.error!);

  let preferredVendorId: number | null = null;
  if (body.preferredVendorId !== undefined && body.preferredVendorId !== null && body.preferredVendorId !== '') {
    const vid = parsePositiveInt(body.preferredVendorId);
    if (!vid) errors.push('preferredVendorId không hợp lệ.');
    else preferredVendorId = vid;
  }

  // Optional initialQuantity creates an atomic RECEIPT transaction rather than bypassing the ledger
  let initialQuantity = new Prisma.Decimal('0.000');
  if (body.initialQuantity !== undefined && body.initialQuantity !== null && body.initialQuantity !== '' && Number(body.initialQuantity) !== 0) {
    const initRes = parseStrictPositiveQty(body.initialQuantity);
    if (!initRes.ok) errors.push(initRes.error!);
    else initialQuantity = initRes.value!;
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      sku,
      name,
      category,
      description: typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null,
      unit,
      minimumStock: minRes.value!,
      storageLocation: typeof body.storageLocation === 'string' && body.storageLocation.trim() ? body.storageLocation.trim().slice(0, 120) : null,
      preferredVendorId,
      initialQuantity,
    },
  };
}

export function validateUpdateInventoryItemInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  if (Object.prototype.hasOwnProperty.call(body, 'quantityOnHand')) {
    errors.push('Không được sửa trực tiếp quantityOnHand. Vui lòng tạo giao dịch kho (RECEIPT/ISSUE/RETURN/ADJUSTMENT).');
  }
  const parsed: Record<string, any> = {};
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 150) errors.push('Tên vật tư phải từ 2 đến 150 ký tự.');
    else parsed.name = name;
  }
  if (body.category !== undefined) {
    const cat = typeof body.category === 'string' ? body.category.trim() : '';
    if (cat.length < 2 || cat.length > 80) errors.push('Danh mục không hợp lệ.');
    else parsed.category = cat;
  }
  if (body.unit !== undefined) {
    const unit = typeof body.unit === 'string' ? body.unit.trim() : '';
    if (unit.length < 1 || unit.length > 30) errors.push('Đơn vị tính không hợp lệ.');
    else parsed.unit = unit;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    parsed.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim().slice(0, 1000) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'storageLocation')) {
    parsed.storageLocation = typeof body.storageLocation === 'string' && body.storageLocation.trim() ? body.storageLocation.trim().slice(0, 120) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'minimumStock')) {
    const minRes = parseNonNegDecimal3(body.minimumStock, 'Mức tồn tối thiểu');
    if (!minRes.ok) errors.push(minRes.error!);
    else parsed.minimumStock = minRes.value!;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'preferredVendorId')) {
    if (!body.preferredVendorId) parsed.preferredVendorId = null;
    else {
      const vid = parsePositiveInt(body.preferredVendorId);
      if (!vid) errors.push('preferredVendorId không hợp lệ.');
      else parsed.preferredVendorId = vid;
    }
  }
  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường hợp lệ để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
