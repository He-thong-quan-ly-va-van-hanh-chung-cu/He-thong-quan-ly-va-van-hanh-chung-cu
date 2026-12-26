// =========================================================================
// VALIDATOR QUẢN LÝ HỢP ĐỒNG (CONTRACTS) — Prompt 6/10
// =========================================================================

import { ContractStatus, Prisma } from '@prisma/client';
import { parsePositiveInt } from '../../common/utils/validation';

export const VALID_CONTRACT_STATUSES = Object.values(ContractStatus);

function parseDate(raw: unknown): Date | null {
  if (!raw) return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseContractValue(raw: unknown): Prisma.Decimal | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const str = String(raw).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) return null;
  const dec = new Prisma.Decimal(str);
  if (dec.lt(0) || dec.gt(new Prisma.Decimal('9999999999.99'))) return null;
  return dec.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function validateCreateContractInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }

  const contractNumber = typeof body.contractNumber === 'string' ? body.contractNumber.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9\-_/]{1,49}$/.test(contractNumber)) {
    errors.push('Số hợp đồng (contractNumber) phải dài 2-50 ký tự, gồm chữ in hoa, số, "-", "_", "/".');
  }

  const vendorId = parsePositiveInt(body.vendorId);
  if (!vendorId) errors.push('Nhà cung cấp (vendorId) phải là số nguyên dương.');

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 200) errors.push('Tên hợp đồng phải từ 2 đến 200 ký tự.');

  const contractType = typeof body.contractType === 'string' ? body.contractType.trim() : '';
  if (contractType.length < 2 || contractType.length > 80) errors.push('Loại hợp đồng (contractType) phải từ 2 đến 80 ký tự.');

  const startDate = parseDate(body.startDate);
  const endDate = parseDate(body.endDate);
  if (!startDate) errors.push('Ngày bắt đầu (startDate) không hợp lệ.');
  if (!endDate) errors.push('Ngày kết thúc (endDate) không hợp lệ.');
  if (startDate && endDate && endDate < startDate) {
    errors.push('Ngày kết thúc (endDate) phải lớn hơn hoặc bằng ngày bắt đầu.');
  }

  const contractValue = parseContractValue(body.contractValue);
  if (!contractValue) errors.push('Giá trị hợp đồng (contractValue) phải là số >= 0 (tối đa 2 chữ số lẻ).');

  let previousContractId: number | null = null;
  if (body.previousContractId !== undefined && body.previousContractId !== null && body.previousContractId !== '') {
    const pid = parsePositiveInt(body.previousContractId);
    if (!pid) errors.push('previousContractId không hợp lệ.');
    else previousContractId = pid;
  }

  if (errors.length > 0) return { isValid: false, errors };
  return {
    isValid: true,
    errors: [],
    parsed: {
      contractNumber,
      vendorId: vendorId!,
      name,
      contractType,
      scope: typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim().slice(0, 2000) : null,
      startDate: startDate!,
      endDate: endDate!,
      contractValue: contractValue!,
      previousContractId,
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null,
    },
  };
}

export function validateUpdateContractInput(body: any) {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Payload phải là JSON object hợp lệ.'] };
  }
  const parsed: Record<string, any> = {};
  if (body.name !== undefined) {
    const n = typeof body.name === 'string' ? body.name.trim() : '';
    if (n.length < 2 || n.length > 200) errors.push('Tên hợp đồng phải từ 2 đến 200 ký tự.');
    else parsed.name = n;
  }
  if (body.contractType !== undefined) {
    const ct = typeof body.contractType === 'string' ? body.contractType.trim() : '';
    if (ct.length < 2 || ct.length > 80) errors.push('Loại hợp đồng không hợp lệ.');
    else parsed.contractType = ct;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'scope')) {
    parsed.scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim().slice(0, 2000) : null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'notes')) {
    parsed.notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  }
  if (body.startDate !== undefined) {
    const sd = parseDate(body.startDate);
    if (!sd) errors.push('startDate không hợp lệ.');
    else parsed.startDate = sd;
  }
  if (body.endDate !== undefined) {
    const ed = parseDate(body.endDate);
    if (!ed) errors.push('endDate không hợp lệ.');
    else parsed.endDate = ed;
  }
  if (body.contractValue !== undefined) {
    const cv = parseContractValue(body.contractValue);
    if (!cv) errors.push('contractValue phải >= 0.');
    else parsed.contractValue = cv;
  }
  if (Object.keys(parsed).length === 0 && errors.length === 0) {
    errors.push('Cần cung cấp ít nhất một trường để cập nhật.');
  }
  return errors.length > 0 ? { isValid: false, errors } : { isValid: true, errors: [], parsed };
}
