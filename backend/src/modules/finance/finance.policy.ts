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

export type ApprovalThresholdKey =
  | 'expenseAdminMax'
  | 'requireBqtAbove'
  | 'invoiceBqtAbove'
  | 'adjustmentBqtAbove'
  | 'reversalBqtAbove';

function parseThresholdDecimal(raw: unknown): Prisma.Decimal | null {
  if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') {
    return null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  // IMPORTANT: legacy DB value 0 stays Decimal(0) (active threshold for any amount > 0), NEVER null.
  return new Prisma.Decimal(num);
}

/**
 * Single shared resolver for approval thresholds used by BOTH submit routing and Maker-Checker.
 * - Explicit thresholdKey wins when present and non-null/non-empty.
 * - Otherwise falls back to requireBqtAbove when present and non-null/non-empty.
 * - Legacy value 0 resolves to Decimal(0), never silently disabled to null.
 */
export function resolveApprovalThreshold(
  thresholds: Record<string, unknown> | null | undefined,
  thresholdKey: ApprovalThresholdKey
): Prisma.Decimal | null {
  if (!thresholds || typeof thresholds !== 'object') {
    return null;
  }
  const hasOwn = (k: string) => Object.prototype.hasOwnProperty.call(thresholds, k);
  if (hasOwn(thresholdKey)) {
    const val = thresholds[thresholdKey];
    if (val !== undefined && val !== null && val !== '') {
      return parseThresholdDecimal(val);
    }
  }
  if (thresholdKey !== 'requireBqtAbove' && hasOwn('requireBqtAbove')) {
    const fallbackVal = thresholds.requireBqtAbove;
    if (fallbackVal !== undefined && fallbackVal !== null && fallbackVal !== '') {
      return parseThresholdDecimal(fallbackVal);
    }
  }
  return null;
}

export function isValidIanaTimezone(timezone: unknown): timezone is string {
  if (typeof timezone !== 'string') return false;
  const tz = timezone.trim();
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function assertValidIanaTimezone(timezone: unknown): string {
  if (!isValidIanaTimezone(timezone)) {
    throw new Error(`INVALID_TIMEZONE: Múi giờ IANA không hợp lệ (${String(timezone ?? '')}).`);
  }
  return timezone.trim();
}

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
  const tz = isValidIanaTimezone(timezone) ? timezone.trim() : DEFAULT_BUILDING_TIMEZONE;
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
      if (isValidIanaTimezone(cfg?.timezone)) {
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
  if (!isValidPeriod(period)) {
    throw new Error(`INVALID_PERIOD: Kỳ kế toán không hợp lệ (${period}). Định dạng chuẩn: YYYY-MM.`);
  }
  const tz = assertValidIanaTimezone(timezone);
  const now = new Date();
  if (dateToPeriod(now, tz) === period) {
    return now;
  }

  const [yearStr, monthStr] = period.split('-');
  const targetYear = Number(yearStr);
  const targetMonth = Number(monthStr);
  const targetWallUtcMs = Date.UTC(targetYear, targetMonth - 1, 1, 12, 0, 0);

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  // Deterministic convergence to local wall-clock YYYY-MM-01 12:00:00 in any IANA timezone (incl. DST)
  let candidateMs = targetWallUtcMs;
  for (let i = 0; i < 4; i++) {
    const parts = formatter.formatToParts(new Date(candidateMs));
    const getPart = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const localYear = getPart('year');
    const localMonth = getPart('month');
    const localDay = getPart('day');
    const localHourRaw = getPart('hour');
    const localHour = localHourRaw === 24 ? 0 : localHourRaw;
    const localMinute = getPart('minute');
    const localSecond = getPart('second');

    const observedWallUtcMs = Date.UTC(
      localYear,
      localMonth - 1,
      localDay,
      localHour,
      localMinute,
      localSecond
    );
    const diffMs = targetWallUtcMs - observedWallUtcMs;
    if (diffMs === 0) break;
    candidateMs += diffMs;
  }

  const candidate = new Date(candidateMs);
  if (dateToPeriod(candidate, tz) !== period) {
    throw new Error(
      `TIMEZONE_CONVERSION_FAILED: Không thể tính ngày mặc định hợp lệ cho kỳ ${period} theo múi giờ ${tz}.`
    );
  }
  return candidate;
}

/**
 * Chuyển đổi thời điểm wall-clock (year, month 1..12, day, hour, minute, second, ms)
 * tại múi giờ IANA `timezone` sang UTC Date (DST-safe qua Intl.DateTimeFormat).
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): Date {
  const tz = assertValidIanaTimezone(timezone);
  const targetWallUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  let candidateMs = targetWallUtcMs;
  for (let i = 0; i < 4; i++) {
    const parts = formatter.formatToParts(new Date(candidateMs));
    const getPart = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const localYear = getPart('year');
    const localMonth = getPart('month');
    const localDay = getPart('day');
    const localHourRaw = getPart('hour');
    const localHour = localHourRaw === 24 ? 0 : localHourRaw;
    const localMinute = getPart('minute');
    const localSecond = getPart('second');

    const observedWallUtcMs = Date.UTC(
      localYear,
      localMonth - 1,
      localDay,
      localHour,
      localMinute,
      localSecond,
      ms
    );
    const diffMs = targetWallUtcMs - observedWallUtcMs;
    if (diffMs === 0) break;
    candidateMs += diffMs;
  }

  return new Date(candidateMs);
}

/**
 * Biên thời gian [start, end] UTC tương ứng với tháng lịch `YYYY-MM` tại múi giờ tòa nhà.
 * `end` được tính là `(00:00:00.000 ngày 1 tháng sau tại timezone) - 1ms` để bao quát chính xác DST 23h/25h.
 */
export function periodBoundsInTimezone(
  period: string,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): { start: Date; end: Date } {
  if (!isValidPeriod(period)) {
    throw new Error(`INVALID_PERIOD: Kỳ kế toán không hợp lệ (${period}). Định dạng chuẩn: YYYY-MM.`);
  }
  const tz = assertValidIanaTimezone(timezone);
  const [yStr, mStr] = period.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const start = zonedWallTimeToUtc(year, month, 1, 0, 0, 0, 0, tz);
  const nextStart = zonedWallTimeToUtc(nextYear, nextMonth, 1, 0, 0, 0, 0, tz);
  return { start, end: new Date(nextStart.getTime() - 1) };
}

/**
 * Chuyển đổi ngày không kèm giờ (`YYYY-MM-DD`) sang đầu ngày hoặc cuối ngày (inclusive) theo múi giờ tòa nhà.
 */
export function dateBoundsInTimezone(
  dateStr: string,
  endOfDay: boolean,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): Date {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  if (!m) {
    throw new Error(`INVALID_DATE: Ngày không hợp lệ (${dateStr}). Định dạng chuẩn: YYYY-MM-DD.`);
  }
  const tz = assertValidIanaTimezone(timezone);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!endOfDay) {
    return zonedWallTimeToUtc(year, month, day, 0, 0, 0, 0, tz);
  }
  const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
  const nextStart = zonedWallTimeToUtc(
    nextUtc.getUTCFullYear(),
    nextUtc.getUTCMonth() + 1,
    nextUtc.getUTCDate(),
    0,
    0,
    0,
    0,
    tz
  );
  return new Date(nextStart.getTime() - 1);
}

export function isValidPeriod(period: unknown): period is string {
  return typeof period === 'string' && PERIOD_REGEX.test(period.trim());
}

export const ACCOUNTING_PERIOD_LOCK_NAMESPACE = 20260402;

/**
 * Khóa kỳ kế toán mức transaction bằng PostgreSQL advisory lock (hoạt động cả khi chưa có dòng AccountingPeriod).
 * Khóa được giữ đến khi transaction COMMIT hoặc ROLLBACK.
 * Không được truyền root PrismaClient (có $transaction) — bắt buộc gọi bên trong interactive transaction.
 */
export async function lockAccountingPeriodTx(tx: any, period: string): Promise<void> {
  if (!isValidPeriod(period)) {
    throw new Error(`INVALID_PERIOD: Kỳ kế toán không hợp lệ (${period}). Định dạng chuẩn: YYYY-MM.`);
  }
  if (typeof tx?.$transaction === 'function') {
    throw new Error(
      `PERIOD_LOCK_REQUIRED: Phải khóa kỳ kế toán ${period} bên trong PostgreSQL transaction.`
    );
  }
  if (typeof tx?.$queryRaw === 'function') {
    await tx.$queryRaw<Array<{ locked: number }>>`
      SELECT 1 AS locked
      FROM (
        SELECT pg_advisory_xact_lock(${ACCOUNTING_PERIOD_LOCK_NAMESPACE}::int, hashtext(${period}))
      ) AS period_lock
    `;
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `PERIOD_LOCK_REQUIRED: Không thể thiết lập transaction lock cho kỳ kế toán ${period} trong môi trường production.`
    );
  }
}

export interface AssertPeriodOpenOptions {
  /** Chỉ dùng cho truy vấn xem trước read-only (không ghi dữ liệu). */
  allowReadOnlyOutsideTx?: boolean;
}

/**
 * Chặn mọi thao tác ghi tài chính vào kỳ kế toán LOCKED hoặc CLOSED.
 * Với thao tác ghi: bắt buộc lấy transaction-level advisory lock trước rồi mới đọc lại trạng thái AccountingPeriod.
 */
export async function assertPeriodOpen(
  period: string,
  dbClient: any = prisma,
  options?: AssertPeriodOpenOptions
): Promise<void> {
  if (!isValidPeriod(period)) {
    throw new Error(`INVALID_PERIOD: Kỳ kế toán không hợp lệ (${period}). Định dạng chuẩn: YYYY-MM.`);
  }
  const allowReadOnly = options?.allowReadOnlyOutsideTx === true;
  if (!allowReadOnly) {
    if (typeof dbClient?.$transaction === 'function') {
      throw new Error(
        `PERIOD_LOCK_REQUIRED: Kiểm tra kỳ kế toán ${period} cho thao tác ghi bắt buộc chạy trong PostgreSQL transaction.`
      );
    }
    await lockAccountingPeriodTx(dbClient, period);
  }
  if (typeof dbClient?.accountingPeriod?.findUnique !== 'function') {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        `PERIOD_LOCK_REQUIRED: Không thể xác minh trạng thái kỳ kế toán ${period} trong môi trường production.`
      );
    }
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
 * Khóa và kiểm tra nhiều kỳ kế toán theo thứ tự tăng dần lexicographical để ngăn deadlock.
 */
export async function assertPeriodsOpen(periods: string[], tx: any): Promise<void> {
  const uniqueSorted = Array.from(new Set(periods.map((p) => String(p ?? '').trim()))).sort((a, b) =>
    a.localeCompare(b)
  );
  for (const period of uniqueSorted) {
    await assertPeriodOpen(period, tx);
  }
}

/**
 * Kiểm tra Maker-Checker và ngưỡng phê duyệt theo BuildingConfig.approvalThresholds.
 */
export async function assertMakerChecker(options: {
  createdById: number | null | undefined;
  submittedById?: number | null | undefined;
  approverUser: NonNullable<Express.Request['user']>;
  amount?: Prisma.Decimal;
  thresholdKey?: 'expenseAdminMax' | 'requireBqtAbove' | 'invoiceBqtAbove' | 'adjustmentBqtAbove' | 'reversalBqtAbove';
  entityLabel: string;
  dbClient?: any;
}): Promise<void> {
  const { createdById, submittedById, approverUser, amount, thresholdKey, entityLabel, dbClient } = options;

  if (createdById !== null && createdById !== undefined && createdById === approverUser.id) {
    throw new Error(
      `MAKER_CHECKER_VIOLATION: Người lập ${entityLabel} không được tự phê duyệt chứng từ do chính mình tạo.`
    );
  }

  if (submittedById !== null && submittedById !== undefined && submittedById === approverUser.id) {
    throw new Error(
      `MAKER_CHECKER_VIOLATION: Người trình duyệt ${entityLabel} không được tự phê duyệt chứng từ do chính mình gửi.`
    );
  }

  if (amount && thresholdKey) {
    const cfg = await getOrCreateBuildingConfig(dbClient ?? prisma);
    const thresholds = (cfg?.approvalThresholds || {}) as Record<string, unknown>;
    const limitDec = resolveApprovalThreshold(thresholds, thresholdKey);
    if (limitDec !== null && amount.gt(limitDec)) {
      if (!hasRequestPermission(approverUser, 'finance.approve')) {
        throw new Error(
          `THRESHOLD_APPROVAL_REQUIRED: Giá trị ${entityLabel} (${amount.toFixed(2)} VND) vượt ngưỡng phê duyệt (${limitDec.toFixed(0)} VND). Bắt buộc ADMIN độc lập có quyền [finance.approve] phê duyệt.`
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
