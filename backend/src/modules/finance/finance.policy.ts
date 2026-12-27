// =========================================================================
// CHÍNH SÁCH TÀI CHÍNH DÙNG CHUNG (ROUNDING, ACCOUNTING PERIOD, MAKER-CHECKER)
// - Chính sách làm tròn VND duy nhất: Prisma.Decimal.ROUND_HALF_UP về 0 chữ số thập phân
//   (lưu trữ cột DECIMAL(12,2) ở dạng .00 cho các hóa đơn VND mới)
// - Không tự làm tròn lại hóa đơn lịch sử.
// =========================================================================

import {
  AccountingPeriodStatus,
  InvoiceLineCategory,
  InvoiceStatus,
  PaymentReversalStatus,
  Prisma,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { getOrCreateBuildingConfig } from '../settings/settings.service';

export const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');
export const MAX_QUANTITY_10_2 = new Prisma.Decimal('99999999.99');
export const PERIOD_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DEFAULT_BUILDING_TIMEZONE = 'Asia/Ho_Chi_Minh';

/**
 * Chính sách làm tròn VND duy nhất: HALF_UP về số nguyên VND.
 */
export function roundVndHalfUp(value: Prisma.Decimal.Value): Prisma.Decimal {
  return new Prisma.Decimal(value)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Parse chuỗi/số sang Prisma.Decimal nghiêm ngặt (chặn NaN/Infinity/boolean).
 */
export function parseStrictDecimal(raw: unknown, scale = 2): Prisma.Decimal | null {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return null;
  }
  const str = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!str || !/^-?\d+(\.\d+)?$/.test(str)) {
    return null;
  }
  try {
    const dec = new Prisma.Decimal(str);
    if (!dec.isFinite() || dec.isNaN()) return null;
    return dec.toDecimalPlaces(scale, Prisma.Decimal.ROUND_HALF_UP);
  } catch {
    return null;
  }
}

/**
 * Chuyển timestamp UTC sang kỳ kế toán YYYY-MM theo timezone tòa nhà (mặc định Asia/Ho_Chi_Minh).
 */
export function dateToPeriod(
  date: Date = new Date(),
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): string {
  const tz = typeof timezone === 'string' && timezone.trim() ? timezone.trim() : DEFAULT_BUILDING_TIMEZONE;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    if (year && month) {
      return `${year}-${month}`;
    }
  } catch {
    // Fallback an toàn về UTC+7 (Việt Nam không có DST)
  }
  const ict = new Date(date.getTime() + 7 * 60 * 60_000);
  const y = ict.getUTCFullYear();
  const m = String(ict.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export async function resolveBuildingTimezone(dbClient: any = prisma): Promise<string> {
  if (typeof dbClient?.buildingConfig?.findUnique === 'function') {
    try {
      const cfg = await dbClient.buildingConfig.findUnique({
        where: { id: 1 },
        select: { timezone: true },
      });
      if (typeof cfg?.timezone === 'string' && cfg.timezone.trim()) {
        return cfg.timezone.trim();
      }
    } catch {
      // Fallback safely to building default timezone
    }
  }
  return DEFAULT_BUILDING_TIMEZONE;
}

export function defaultDateForPeriod(
  period: string,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): Date {
  const now = new Date();
  if (dateToPeriod(now, timezone) === period) {
    return now;
  }
  // 05:00Z = 12:00 ICT (mùng 1 giữa trưa), đảm bảo dateToPeriod(d, tz) === period ở hầu hết timezone
  return new Date(`${period}-01T05:00:00.000Z`);
}

export function isValidPeriod(period: unknown): period is string {
  return typeof period === 'string' && PERIOD_REGEX.test(period.trim());
}

/**
 * Chặn mọi thao tác ghi tài chính vào kỳ kế toán LOCKED hoặc CLOSED.
 */
export async function assertPeriodOpen(period: string, dbClient: any = prisma): Promise<void> {
  if (!isValidPeriod(period)) {
    throw new Error(`INVALID_PERIOD: Kỳ kế toán không hợp lệ (${period}). Định dạng chuẩn: YYYY-MM.`);
  }
  if (typeof dbClient?.accountingPeriod?.findUnique !== 'function') {
    return;
  }
  const row = await dbClient.accountingPeriod.findUnique({
    where: { period },
    select: { period: true, status: true },
  });
  if (row && (row.status === AccountingPeriodStatus.LOCKED || row.status === AccountingPeriodStatus.CLOSED)) {
    throw new Error(
      `PERIOD_LOCKED: Kỳ kế toán ${period} đang ở trạng thái [${row.status}]. Không được phép tạo hoặc sửa đổi giao dịch tài chính.`
    );
  }
}

/**
 * Kiểm tra Maker-Checker và ngưỡng phê duyệt theo BuildingConfig.approvalThresholds.
 */
export async function assertMakerChecker(options: {
  createdById: number | null | undefined;
  approverUser: NonNullable<Express.Request['user']>;
  amount?: Prisma.Decimal;
  thresholdKey?: 'expenseAdminMax' | 'requireBqtAbove' | 'invoiceBqtAbove' | 'adjustmentBqtAbove' | 'reversalBqtAbove';
  entityLabel: string;
  dbClient?: any;
}): Promise<void> {
  const { createdById, approverUser, amount, thresholdKey, entityLabel, dbClient } = options;

  if (createdById !== null && createdById !== undefined && createdById === approverUser.id) {
    throw new Error(
      `MAKER_CHECKER_VIOLATION: Người lập ${entityLabel} không được tự phê duyệt chứng từ do chính mình tạo.`
    );
  }

  if (amount && thresholdKey) {
    const cfg = await getOrCreateBuildingConfig(dbClient ?? prisma);
    const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
    const rawLimit = thresholds[thresholdKey] ?? thresholds.requireBqtAbove;
    const limitNum = Number(rawLimit);
    if (Number.isFinite(limitNum) && limitNum > 0 && amount.gt(new Prisma.Decimal(limitNum))) {
      if (!hasRequestPermission(approverUser, 'finance.approve')) {
        throw new Error(
          `THRESHOLD_APPROVAL_REQUIRED: Giá trị ${entityLabel} (${amount.toFixed(2)} VND) vượt ngưỡng phê duyệt (${limitNum.toLocaleString('vi-VN')} VND). Bắt buộc người có quyền [finance.approve] phê duyệt.`
        );
      }
    }
  }
}

/**
 * Tính lại các cột summary của Invoice từ danh sách InvoiceLineItem (nguồn chi tiết có thẩm quyền).
 */
export function summarizeInvoiceLineItems(
  lines: Array<{ category: InvoiceLineCategory; lineTotal: Prisma.Decimal.Value }>
): {
  managementFee: Prisma.Decimal;
  parkingFee: Prisma.Decimal;
  waterFee: Prisma.Decimal;
  electricFee: Prisma.Decimal;
  repairFee: Prisma.Decimal;
  otherFee: Prisma.Decimal;
  adjustmentTotal: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
} {
  let managementFee = new Prisma.Decimal('0.00');
  let parkingFee = new Prisma.Decimal('0.00');
  let waterFee = new Prisma.Decimal('0.00');
  let electricFee = new Prisma.Decimal('0.00');
  let repairFee = new Prisma.Decimal('0.00');
  let otherFee = new Prisma.Decimal('0.00');
  let adjustmentTotal = new Prisma.Decimal('0.00');

  for (const line of lines) {
    const val = new Prisma.Decimal(line.lineTotal);
    switch (line.category) {
      case InvoiceLineCategory.MANAGEMENT:
        managementFee = managementFee.plus(val);
        break;
      case InvoiceLineCategory.PARKING:
        parkingFee = parkingFee.plus(val);
        break;
      case InvoiceLineCategory.WATER:
        waterFee = waterFee.plus(val);
        break;
      case InvoiceLineCategory.ELECTRIC:
        electricFee = electricFee.plus(val);
        break;
      case InvoiceLineCategory.REPAIR:
        repairFee = repairFee.plus(val);
        break;
      case InvoiceLineCategory.OTHER:
        otherFee = otherFee.plus(val);
        break;
      case InvoiceLineCategory.ADJUSTMENT:
        adjustmentTotal = adjustmentTotal.plus(val);
        break;
    }
  }

  const totalAmount = managementFee
    .plus(parkingFee)
    .plus(waterFee)
    .plus(electricFee)
    .plus(repairFee)
    .plus(otherFee)
    .plus(adjustmentTotal)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

  return {
    managementFee: managementFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    parkingFee: parkingFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    waterFee: waterFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    electricFee: electricFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    repairFee: repairFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    otherFee: otherFee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    adjustmentTotal: adjustmentTotal.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
    totalAmount,
  };
}

/**
 * Suy ra InvoiceStatus duy nhất hợp lệ từ paidAmount & totalAmount.
 */
export function deriveInvoicePaymentStatus(
  paidAmount: Prisma.Decimal,
  totalAmount: Prisma.Decimal
): InvoiceStatus {
  if (paidAmount.lte(0)) return InvoiceStatus.UNPAID;
  if (paidAmount.gte(totalAmount)) return InvoiceStatus.PAID;
  return InvoiceStatus.PARTIALLY_PAID;
}

/**
 * Tính lại paidAmount ròng của Invoice từ các Payment trừ các PaymentReversal đã POSTED.
 */
export async function computeNetPaidAmountTx(
  invoiceId: number,
  tx: any
): Promise<Prisma.Decimal> {
  const payments = await tx.payment.findMany({
    where: { invoiceId },
    select: {
      amount: true,
      reversals: {
        where: { status: PaymentReversalStatus.POSTED },
        select: { amount: true },
      },
    },
  });

  let net = new Prisma.Decimal('0.00');
  for (const p of payments) {
    net = net.plus(new Prisma.Decimal(p.amount));
    for (const rev of p.reversals || []) {
      net = net.minus(new Prisma.Decimal(rev.amount));
    }
  }
  return Prisma.Decimal.max(new Prisma.Decimal('0.00'), net).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP
  );
}

/**
 * Catalog nhãn hạng mục khoản thu dùng chung toàn Backend.
 */
export const INVOICE_LINE_CATEGORY_LABELS: Record<InvoiceLineCategory, string> = {
  [InvoiceLineCategory.MANAGEMENT]: 'Phí quản lý',
  [InvoiceLineCategory.PARKING]: 'Phí gửi xe',
  [InvoiceLineCategory.WATER]: 'Tiền nước',
  [InvoiceLineCategory.ELECTRIC]: 'Tiền điện',
  [InvoiceLineCategory.REPAIR]: 'Phí sửa chữa',
  [InvoiceLineCategory.OTHER]: 'Phí khác',
  [InvoiceLineCategory.ADJUSTMENT]: 'Điều chỉnh hóa đơn',
};
