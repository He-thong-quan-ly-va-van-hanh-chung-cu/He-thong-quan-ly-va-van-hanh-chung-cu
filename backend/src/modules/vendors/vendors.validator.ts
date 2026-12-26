// =========================================================================
// VALIDATOR QUẢN LÝ NHÀ CUNG CẤP (VENDORS) — Prompt 6/10
// Lưu taxCode dạng String để giữ số 0 đầu; chuẩn hóa phía server.
// =========================================================================

import { VendorStatus } from '@prisma/client';

export const VALID_VENDOR_STATUSES = Object.values(VendorStatus);

export function normalizeTaxCode(raw: unknown): {
  isValid: boolean;
  taxCode: string | null;
  normalizedTaxCode: string | null;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { isValid: true, taxCode: null, normalizedTaxCode: null };
  }
  if (typeof raw !== 'string') {
    return { isValid: false, taxCode: null, normalizedTaxCode: null, error: 'Mã số thuế (taxCode) phải là chuỗi ký tự.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { isValid: true, taxCode: null, normalizedTaxCode: null };
  if (!/^[0-9\-\s]{10,18}$/.test(trimmed)) {
    return { isValid: false, taxCode: null, normalizedTaxCode: null, error: 'Mã số thuế chỉ gồm chữ số, khoảng trắng hoặc dấu gạch ngang (10-14 chữ số).' };
  }
  const normalized = trimmed.replace(/[\-\s]+/g, '');
  if (!/^\d{10,14}$/.test(normalized)) {
    return { isValid: false, taxCode: null, normalizedTaxCode: null, error: 'Mã số thuế sau chuẩn hóa phải từ 10 đến 14 chữ số (giữ nguyên số 0 đầu).' };
  }
  return { isValid: true, taxCode: trimmed.slice(0, 30), normalizedTaxCode: normalized };
}

function normalizeCategories(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 60);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
    if (out.length >= 20) break;
  }
  return out;
}

export function validateCreateVendorInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const vendorCode = typeof body.vendorCode === 'string' ? body.vendorCode.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9\-_]{1,39}$/.test(vendorCode)) {
    errors.push('Mã nhà cung cấp (vendorCode) phải dài 2-40 ký tự, gồm chữ in hoa, số, "-" và "_".');
  }
  const legalName = typeof body.legalName === 'string' ? body.legalName.trim() : '';
  if (legalName.length < 2 || legalName.length > 200) {
    errors.push('Tên pháp lý (legalName) phải từ 2 đến 200 ký tự.');
  }
  const tax = normalizeTaxCode(body.taxCode);
  if (!tax.isValid) errors.push(tax.error!);

  const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('Email nhà cung cấp không hợp lệ.');
  }
  const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim().slice(0, 30) : null;
  if (phone && !/^[0-9+\-\s()]{7,20}$/.test(phone)) {
    errors.push('Số điện thoại nhà cung cấp không hợp lệ.');
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      vendorCode,
      legalName,
      taxCode: tax.taxCode,
      normalizedTaxCode: tax.normalizedTaxCode,
      contactPerson: typeof body.contactPerson === 'string' && body.contactPerson.trim() ? body.contactPerson.trim().slice(0, 120) : null,
      phone,
      email,
      address: typeof body.address === 'string' && body.address.trim() ? body.address.trim().slice(0, 300) : null,
      serviceCategories: normalizeCategories(body.serviceCategories),
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null,
    },
  };
}

export function validateUpdateVendorInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const parsed: Record<string, any> = {};
  if (body.legalName !== undefined) {
    const ln = typeof body.legalName === 'string' ? body.legalName.trim() : '';
    if (ln.length < 2 || ln.length > 200) errors.push('Tên pháp lý phải từ 2 đến 200 ký tự.');
    else parsed.legalName = ln;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'taxCode')) {
    const tax = normalizeTaxCode(body.taxCode);
    if (!tax.isValid) errors.push(tax.error!);
    else {
      parsed.taxCode = tax.taxCode;
      parsed.normalizedTaxCode = tax.normalizedTaxCode;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'contactPerson')) {
    parsed.contactPerson = typeof body.contactPerson === 'string' && body.contactPerson.trim() ? body.contactPerson.trim().slice(0, 120) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'phone')) {
    const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim().slice(0, 30) : null;
    if (phone && !/^[0-9+\-\s()]{7,20}$/.test(phone)) errors.push('Số điện thoại không hợp lệ.');
    else parsed.phone = phone;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'email')) {
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Email không hợp lệ.');
    else parsed.email = email;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'address')) {
    parsed.address = typeof body.address === 'string' && body.address.trim() ? body.address.trim().slice(0, 300) : null;
  }
  if (body.serviceCategories !== undefined) {
    parsed.serviceCategories = normalizeCategories(body.serviceCategories);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'notes')) {
    parsed.notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  }
  if (body.status !== undefined) {
    const s = String(body.status).trim().toUpperCase();
    if (!VALID_VENDOR_STATUSES.includes(s as VendorStatus)) errors.push('Trạng thái không hợp lệ.');
    else parsed.status = s as VendorStatus;
  }
  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
