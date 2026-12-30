// =========================================================================
// KIỂM THỬ SHARED MONEY UTILITIES (web/src/utils/money.ts)
// Bao gồm kiểm thử 2 nhóm logic (Billing decimal-cents & Resident VND/BigInt),
// xác nhận khác biệt ngữ nghĩa được bảo toàn 100%, và kiểm thử re-export cũ.
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as moneyUtil from '../src/utils/money.ts';
import * as billingMoneyCompat from '../src/pages/billing/money.ts';
import * as residentPortalCompat from '../src/utils/residentPortal.ts';

const {
  MAX_SAFE_FEE_CENTS,
  MAX_INVOICE_CENTS,
  MAX_PAYMENT_CENTS,
  parseDecimalToCents,
  toCents,
  addMoney,
  subtractMoney,
  centsToApiNumber,
  formatCents,
  formatCurrency,
  formatVnd,
  formatResidentMoney,
  computeRemainingAmount,
  computeResidentRemainingAmount,
} = moneyUtil;

describe('1. Billing Decimal-Cents Group (web/src/utils/money.ts)', () => {
  it('MU-01: Bảo toàn các hằng số giới hạn an toàn Decimal', () => {
    assert.strictEqual(MAX_SAFE_FEE_CENTS, 99999999999);
    assert.strictEqual(MAX_INVOICE_CENTS, 999999999999);
    assert.strictEqual(MAX_PAYMENT_CENTS, 999999999999);
  });

  it('MU-02: parseDecimalToCents và toCents xử lý hợp lệ, rỗng, âm, >2 thập phân, invalid và vượt trần', () => {
    assert.deepStrictEqual(parseDecimalToCents('1500000'), { isValid: true, cents: 150000000 });
    assert.deepStrictEqual(parseDecimalToCents('250.5'), { isValid: true, cents: 25050 });
    assert.deepStrictEqual(parseDecimalToCents('250.50'), { isValid: true, cents: 25050 });
    assert.deepStrictEqual(parseDecimalToCents(100), { isValid: true, cents: 10000 });
    assert.deepStrictEqual(parseDecimalToCents('', 'Phí', false), { isValid: true, cents: 0 });
    assert.strictEqual(parseDecimalToCents('', 'Phí', true).isValid, false);
    assert.strictEqual(parseDecimalToCents(null, 'Phí', true).isValid, false);
    assert.strictEqual(parseDecimalToCents(undefined, 'Phí', true).isValid, false);

    assert.strictEqual(parseDecimalToCents(-1).isValid, false);
    assert.strictEqual(parseDecimalToCents('-1500').isValid, false);
    assert.strictEqual(parseDecimalToCents('125000.556').isValid, false);
    assert.strictEqual(parseDecimalToCents(Number.NaN).isValid, false);
    assert.strictEqual(parseDecimalToCents(Number.POSITIVE_INFINITY).isValid, false);
    assert.strictEqual(parseDecimalToCents('abc').isValid, false);
    assert.strictEqual(parseDecimalToCents('1.2.3').isValid, false);
    assert.strictEqual(parseDecimalToCents('1000000000', 'Phí', true, MAX_SAFE_FEE_CENTS).isValid, false);
    assert.strictEqual(parseDecimalToCents('999999999.99', 'Phí', true, MAX_SAFE_FEE_CENTS).isValid, true);

    assert.strictEqual(toCents('100.25'), 10025);
    assert.strictEqual(toCents('abc'), null);
    assert.strictEqual(toCents('', false), 0);
  });

  it('MU-03: addMoney, subtractMoney và centsToApiNumber bảo toàn số nguyên an toàn', () => {
    assert.strictEqual(addMoney(10050, 2525), 12575);
    assert.strictEqual(addMoney(null, 100), null);
    assert.strictEqual(addMoney(1.5, 100), null);

    assert.strictEqual(subtractMoney(10050, 2525), 7525);
    assert.strictEqual(subtractMoney(100, 500), 0);
    assert.strictEqual(subtractMoney(null, 100), null);

    assert.strictEqual(centsToApiNumber(150000000), 1500000);
    assert.strictEqual(centsToApiNumber(25050), 250.5);
    assert.throws(() => centsToApiNumber(null));
    assert.throws(() => centsToApiNumber(Number.NaN));
  });

  it('MU-04: formatCents và formatCurrency giữ đúng quy tắc N/A, 0 ₫, dấu âm và 2 chữ số thập phân', () => {
    assert.strictEqual(formatCents(150000000), '1.500.000 ₫');
    assert.strictEqual(formatCents(25050), '250,50 ₫');
    assert.strictEqual(formatCents(0), '0 ₫');
    assert.strictEqual(formatCents(-150000), '-1.500 ₫');
    assert.strictEqual(formatCents(null), 'N/A');
    assert.strictEqual(formatCents(undefined), 'N/A');
    assert.strictEqual(formatCents(Number.NaN), 'N/A');

    assert.strictEqual(formatCurrency(null, false), '0 ₫');
    assert.strictEqual(formatCurrency('', false), '0 ₫');
    assert.strictEqual(formatCurrency(null, true), 'N/A');
    assert.strictEqual(formatCurrency('', true), 'N/A');
    assert.strictEqual(formatCurrency('1500000'), '1.500.000 ₫');
    assert.strictEqual(formatCurrency('250.50'), '250,50 ₫');
    assert.strictEqual(formatCurrency('-1500'), 'N/A');
    assert.strictEqual(formatCurrency('125000.556'), 'N/A');
    assert.strictEqual(formatCurrency('abc'), 'N/A');
    assert.strictEqual(formatCurrency(Number.POSITIVE_INFINITY), 'N/A');
  });
});

describe('2. Resident / Arbitrary-Precision VND Display Group (web/src/utils/money.ts)', () => {
  it('MU-05: formatVnd xử lý null, rỗng, invalid, số âm, half-up rounding, trailing zeros và giá trị lớn', () => {
    assert.strictEqual(formatVnd(null), '—');
    assert.strictEqual(formatVnd(undefined), '—');
    assert.strictEqual(formatVnd(''), '—');
    assert.strictEqual(formatVnd('   '), '—');
    assert.strictEqual(formatVnd('abc'), '—');
    assert.strictEqual(formatVnd(Number.NaN), '—');
    assert.strictEqual(formatVnd(Number.POSITIVE_INFINITY), '—');
    assert.strictEqual(formatVnd(Number.MAX_SAFE_INTEGER + 100), '—');

    assert.strictEqual(formatVnd(0), '0 ₫');
    assert.strictEqual(formatVnd(-0), '0 ₫');
    assert.strictEqual(formatVnd('0'), '0 ₫');
    assert.strictEqual(formatVnd('1500000'), '1.500.000 ₫');
    assert.strictEqual(formatVnd('-1500000'), '-1.500.000 ₫');
    assert.strictEqual(formatVnd('125000.556'), '125.000,56 ₫');
    assert.strictEqual(formatVnd('250.50'), '250,5 ₫');
    assert.strictEqual(formatVnd('999999999999999999.99'), '999.999.999.999.999.999,99 ₫');
  });

  it('MU-06: computeRemainingAmount dùng BigInt chính xác và chặn biên lỗi', () => {
    assert.strictEqual(computeRemainingAmount('1500000', '500000'), '1000000');
    assert.strictEqual(computeRemainingAmount('1000.50', '250.25'), '750.25');
    assert.strictEqual(computeRemainingAmount('1000', '1000'), '0');
    assert.strictEqual(computeRemainingAmount('1000', '1500'), '0');
    assert.strictEqual(computeRemainingAmount(null, '0'), null);
    assert.strictEqual(computeRemainingAmount('abc', '0'), null);
    assert.strictEqual(computeRemainingAmount('999999999999999999.50', '0.25'), '999999999999999999.25');
  });
});

describe('3. Semantic Preservation & Backward Compatibility Re-exports', () => {
  it('MU-07: Khác biệt ngữ nghĩa giữa Billing formatter và Resident formatter được giữ nguyên', () => {
    assert.strictEqual(formatCurrency(null, true), 'N/A');
    assert.strictEqual(formatVnd(null), '—');

    assert.strictEqual(formatCurrency('-1500'), 'N/A');
    assert.strictEqual(formatVnd('-1500'), '-1.500 ₫');

    assert.strictEqual(formatCurrency('125000.556'), 'N/A');
    assert.strictEqual(formatVnd('125000.556'), '125.000,56 ₫');

    assert.strictEqual(formatCurrency('250.50'), '250,50 ₫');
    assert.strictEqual(formatVnd('250.50'), '250,5 ₫');
  });

  it('MU-08: Re-exports tại pages/billing/money.ts và utils/residentPortal.ts trỏ đúng implementation chuẩn', () => {
    assert.strictEqual(billingMoneyCompat.MAX_SAFE_FEE_CENTS, MAX_SAFE_FEE_CENTS);
    assert.strictEqual(billingMoneyCompat.MAX_INVOICE_CENTS, MAX_INVOICE_CENTS);
    assert.strictEqual(billingMoneyCompat.MAX_PAYMENT_CENTS, MAX_PAYMENT_CENTS);
    assert.strictEqual(billingMoneyCompat.parseDecimalToCents, parseDecimalToCents);
    assert.strictEqual(billingMoneyCompat.toCents, toCents);
    assert.strictEqual(billingMoneyCompat.addMoney, addMoney);
    assert.strictEqual(billingMoneyCompat.subtractMoney, subtractMoney);
    assert.strictEqual(billingMoneyCompat.centsToApiNumber, centsToApiNumber);
    assert.strictEqual(billingMoneyCompat.formatCents, formatCents);
    assert.strictEqual(billingMoneyCompat.formatCurrency, formatCurrency);
    assert.strictEqual(billingMoneyCompat.formatVnd, formatVnd);
    assert.strictEqual(billingMoneyCompat.computeRemainingAmount, computeRemainingAmount);

    assert.strictEqual(formatResidentMoney, formatVnd);
    assert.strictEqual(computeResidentRemainingAmount, computeRemainingAmount);
    assert.strictEqual(residentPortalCompat.formatResidentMoney, formatVnd);
    assert.strictEqual(residentPortalCompat.computeResidentRemainingAmount, computeRemainingAmount);
    assert.strictEqual(residentPortalCompat.formatResidentMoney('125000.556'), '125.000,56 ₫');
    assert.strictEqual(residentPortalCompat.computeResidentRemainingAmount('1500000', '500000'), '1000000');
  });
});
