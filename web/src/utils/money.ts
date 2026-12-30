// =========================================================================
// TIỆN ÍCH XỬ LÝ & ĐỊNH DẠNG TIỀN TỆ DÙNG CHUNG (SHARED MONEY UTILITIES)
// Bao gồm 2 nhóm logic tách bạch nhằm bảo toàn 100% ngữ nghĩa từng consumer:
//   1. Billing Decimal-Cents (chuyển nguyên từ web/src/pages/billing/money.ts)
//   2. Arbitrary-Precision VND Display & Remaining Amount (từ residentPortal.ts)
// =========================================================================

// -------------------------------------------------------------------------
// NHÓM 1: BILLING DECIMAL-CENTS & FORM VALIDATION
// -------------------------------------------------------------------------

export const MAX_SAFE_FEE_CENTS = 99999999999; // 999,999,999.99 VND
export const MAX_INVOICE_CENTS = 999999999999; // 9,999,999,999.99 VND
export const MAX_PAYMENT_CENTS = 999999999999; // 9,999,999,999.99 VND

export interface DecimalParseResult {
  isValid: boolean;
  cents: number;
  error?: string;
}

export function parseDecimalToCents(
  val: unknown,
  fieldName = 'Số tiền',
  isRequired = true,
  maxAllowedCents: number = MAX_INVOICE_CENTS
): DecimalParseResult {
  if (val === undefined || val === null || val === '') {
    if (isRequired) {
      return { isValid: false, cents: 0, error: `${fieldName} không được để trống.` };
    }
    return { isValid: true, cents: 0 };
  }

  let str = '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || Number.isNaN(val)) {
      return { isValid: false, cents: 0, error: `${fieldName} không phải là số hợp lệ.` };
    }
    if (val < 0) {
      return { isValid: false, cents: 0, error: `${fieldName} không được âm.` };
    }
    str = val.toString();
  } else if (typeof val === 'string') {
    str = val.trim();
    if (str === '') {
      if (isRequired) {
        return { isValid: false, cents: 0, error: `${fieldName} không được để trống.` };
      }
      return { isValid: true, cents: 0 };
    }
  } else {
    return { isValid: false, cents: 0, error: `${fieldName} có kiểu dữ liệu không hợp lệ.` };
  }

  const parts = str.split('.');
  if (parts.length > 2) {
    return { isValid: false, cents: 0, error: `${fieldName} sai định dạng số thập phân.` };
  }

  const intPartStr = parts[0];
  const decPartStr = parts.length === 2 ? parts[1] : '';

  if (!/^\d+$/.test(intPartStr)) {
    return { isValid: false, cents: 0, error: `${fieldName} chứa ký tự không hợp lệ.` };
  }

  if (parts.length === 2) {
    if (!/^\d+$/.test(decPartStr)) {
      return { isValid: false, cents: 0, error: `Phần thập phân của ${fieldName} không hợp lệ.` };
    }
    if (decPartStr.length > 2) {
      return { isValid: false, cents: 0, error: `${fieldName} chỉ được tối đa 2 chữ số thập phân.` };
    }
  }

  const intVal = parseInt(intPartStr, 10);
  const decVal =
    decPartStr.length === 0
      ? 0
      : decPartStr.length === 1
        ? parseInt(decPartStr, 10) * 10
        : parseInt(decPartStr, 10);

  const totalCents = intVal * 100 + decVal;

  if (!Number.isSafeInteger(totalCents)) {
    return { isValid: false, cents: 0, error: `${fieldName} vượt quá giới hạn tính toán an toàn của hệ thống.` };
  }

  if (totalCents > maxAllowedCents) {
    const maxVndFormatted = (maxAllowedCents / 100).toLocaleString('vi-VN');
    return { isValid: false, cents: 0, error: `${fieldName} vượt quá giới hạn tối đa cho phép (${maxVndFormatted} VND).` };
  }

  return { isValid: true, cents: totalCents };
}

export function toCents(
  val: unknown,
  isRequired = true,
  maxAllowedCents: number = MAX_INVOICE_CENTS
): number | null {
  const res = parseDecimalToCents(val, 'Số tiền', isRequired, maxAllowedCents);
  return res.isValid ? res.cents : null;
}

export function addMoney(aCents: number | null, bCents: number | null): number | null {
  if (aCents === null || bCents === null) return null;
  if (!Number.isSafeInteger(aCents) || !Number.isSafeInteger(bCents)) return null;
  const sum = aCents + bCents;
  return Number.isSafeInteger(sum) ? sum : null;
}

export function subtractMoney(aCents: number | null, bCents: number | null): number | null {
  if (aCents === null || bCents === null) return null;
  if (!Number.isSafeInteger(aCents) || !Number.isSafeInteger(bCents)) return null;
  return Math.max(0, aCents - bCents);
}

export function centsToApiNumber(cents: number | null): number {
  if (cents === null || !Number.isFinite(cents) || Number.isNaN(cents)) {
    throw new Error('Số tiền không hợp lệ.');
  }
  return cents / 100;
}

export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents) || Number.isNaN(cents)) {
    return 'N/A';
  }
  const sign = cents < 0 ? '-' : '';
  const absCents = Math.abs(cents);
  const intPart = Math.floor(absCents / 100);
  const decPart = absCents % 100;

  const intFormatted = new Intl.NumberFormat('vi-VN').format(intPart);
  if (decPart === 0) {
    return `${sign}${intFormatted} ₫`;
  }
  const decFormatted = decPart < 10 ? `0${decPart}` : `${decPart}`;
  return `${sign}${intFormatted},${decFormatted} ₫`;
}

export function formatCurrency(
  val: unknown,
  isRequired = false,
  maxAllowedCents: number = MAX_INVOICE_CENTS
): string {
  if (val === undefined || val === null || val === '') {
    return isRequired ? 'N/A' : '0 ₫';
  }
  const res = parseDecimalToCents(val, 'Tiền tệ', isRequired, maxAllowedCents);
  if (res.isValid) {
    return formatCents(res.cents);
  }
  return 'N/A';
}

// -------------------------------------------------------------------------
// NHÓM 2: ARBITRARY-PRECISION VND DISPLAY & REMAINING AMOUNT (RESIDENT/REPORTS)
// -------------------------------------------------------------------------

function parseNonNegativeCents(value: string | number | null | undefined): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  let raw: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
      return null;
    }
    raw = String(value);
  } else if (typeof value === 'string') {
    raw = value.trim();
    if (!raw) return null;
  } else {
    return null;
  }

  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return null;
  const intPart = BigInt(match[1]);
  const fracRaw = (match[2] || '').padEnd(2, '0');
  const fracPart = BigInt(fracRaw.slice(0, 2));
  return intPart * 100n + fracPart;
}

/**
 * Tính số tiền còn thiếu chính xác theo chuỗi thập phân (không dùng số thực IEEE-754).
 */
export function computeRemainingAmount(
  totalAmount: string | number | null | undefined,
  paidAmount: string | number | null | undefined
): string | null {
  const totalCents = parseNonNegativeCents(totalAmount);
  const paidCents = parseNonNegativeCents(paidAmount);
  if (totalCents === null || paidCents === null) return null;

  const remainingCents = totalCents > paidCents ? totalCents - paidCents : 0n;
  const whole = remainingCents / 100n;
  const frac = remainingCents % 100n;
  if (frac === 0n) {
    return whole.toString();
  }
  return `${whole.toString()}.${frac.toString().padStart(2, '0').replace(/0+$/, '')}`;
}

/**
 * Định dạng tiền tệ bằng phép xử lý chuỗi/chữ số chính xác (tránh sai số float).
 */
export function formatVnd(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  let raw: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return '—';
    if (value === 0 || Object.is(value, -0) || Math.abs(value) < 0.001) return '0 ₫';
    raw = String(value);
  } else if (typeof value === 'string') {
    raw = value.trim();
    if (!raw) return '—';
  } else {
    return '—';
  }

  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return '—';
  const sign = match[1] === '-' ? '-' : '';
  const intDigits = match[2].replace(/^0+(?=\d)/, '');
  const fracRaw = match[3] || '';
  const frac2 = fracRaw.slice(0, 2).padEnd(2, '0');
  let combined = (intDigits + frac2).split('').map(Number);

  if (fracRaw.length > 2 && fracRaw[2] >= '5') {
    let carry = 1;
    for (let i = combined.length - 1; i >= 0 && carry; i--) {
      const next = combined[i] + carry;
      combined[i] = next % 10;
      carry = next >= 10 ? 1 : 0;
    }
    if (carry) combined = [1, ...combined];
  }

  const roundedInt = combined.slice(0, combined.length - 2).join('') || '0';
  const roundedFrac = combined.slice(combined.length - 2).join('').replace(/0+$/, '');
  const isZero = roundedInt === '0' && roundedFrac === '';
  const grouped = roundedInt.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${isZero ? '' : sign}${grouped}${roundedFrac ? `,${roundedFrac}` : ''} ₫`;
}

// Backward-compatible aliases (canonical implementations live above)
export const formatResidentMoney = formatVnd;
export const computeResidentRemainingAmount = computeRemainingAmount;
