// =========================================================================
// VALIDATOR & BỘ LỌC DÙNG CHUNG CHO REPORTING CENTER (PROMPT 9/10)
// Không tin cậy department/role từ client để nâng quyền; validate chặt mọi param.
// =========================================================================

import {
  StaffDepartment,
  TicketPriority,
} from '@prisma/client';
import {
  assertValidIanaTimezone,
  dateBoundsInTimezone,
  DEFAULT_BUILDING_TIMEZONE,
  periodBoundsInTimezone,
} from '../finance/finance.policy';
import {
  CANONICAL_CATEGORY_WHITESPACE_RE,
  normalizeBudgetCategory,
} from '../finance/budget-scope.util';

export type ReportBasis = 'accrual' | 'cash' | 'both';
export type ReportType =
  | 'financial'
  | 'debt-aging'
  | 'tickets'
  | 'operations'
  | 'assets'
  | 'inventory'
  | 'security';

export const VALID_REPORT_TYPES: Set<string> = new Set<ReportType>([
  'financial',
  'debt-aging',
  'tickets',
  'operations',
  'assets',
  'inventory',
  'security',
]);

export interface ParsedReportFilters {
  from: Date | null;
  to: Date | null;
  /** Raw YYYY-MM-DD when client passed a date-only `from` (no time/offset); aligned to BuildingConfig.timezone at query time. */
  rawFromDateOnly?: string | null;
  /** Raw YYYY-MM-DD when client passed a date-only `to` (no time/offset); aligned to BuildingConfig.timezone at query time. */
  rawToDateOnly?: string | null;
  /** True when `from`/`to` were derived automatically from `period`/`month`/`quarter`/`year`. */
  dateRangeDerivedFromPeriod?: boolean;
  month: string | null;
  quarter: number | null;
  year: number | null;
  period: string | null;
  cutoffDate: Date;
  department: StaffDepartment | null;
  roomId: number | null;
  category: string | null;
  status: string | null;
  priority: TicketPriority | null;
  staffId: number | null;
  vendorId: number | null;
  basis: ReportBasis;
  page: number;
  limit: number;
  sortBy: string | null;
  sortOrder: 'asc' | 'desc';
}

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const VALID_DEPARTMENTS = new Set<string>(Object.values(StaffDepartment));
const VALID_PRIORITIES = new Set<string>(Object.values(TicketPriority));

function parsePositiveIntStrict(raw: unknown, fieldName: string): { value: number | null; error?: string } {
  if (raw === undefined || raw === null || raw === '') return { value: null };
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return { value: null, error: `Tham số ${fieldName} phải là số nguyên dương.` };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2_147_483_647) {
    return { value: null, error: `Tham số ${fieldName} nằm ngoài phạm vi hợp lệ.` };
  }
  return { value: num };
}

function parseDateStrict(
  raw: unknown,
  fieldName: string,
  endOfDay = false
): { value: Date | null; rawDateOnly: string | null; error?: string } {
  if (raw === undefined || raw === null || raw === '') return { value: null, rawDateOnly: null };
  const str = String(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return {
      value: null,
      rawDateOnly: null,
      error: `Tham số ${fieldName} phải theo định dạng YYYY-MM-DD hoặc ISO-8601.`,
    };
  }
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str);
  const iso = isDateOnly
    ? `${str}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
    : str;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return { value: null, rawDateOnly: null, error: `Tham số ${fieldName} không phải ngày hợp lệ.` };
  }
  return { value: parsed, rawDateOnly: isDateOnly ? str : null };
}

export function periodBoundsUtc(period: string): { start: Date; end: Date } {
  const [yStr, mStr] = period.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const start = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59, 999));
  return { start, end };
}

/**
 * Hợp đồng timezone thống nhất cho bộ lọc báo cáo tài chính:
 *   - Nếu `from`/`to` được suy ra từ `period`/`month`/`quarter`/`year` -> tính lại biên [start, end] theo BuildingConfig.timezone.
 *   - Nếu người dùng truyền ngày không kèm giờ (`YYYY-MM-DD`) -> hiểu là đầu ngày / cuối ngày tại BuildingConfig.timezone.
 *   - Nếu người dùng truyền timestamp ISO-8601 có offset/`Z` -> giữ nguyên thời điểm tuyệt đối.
 */
export function resolveReportDateBoundsForTimezone(
  filters: ParsedReportFilters,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): { from: Date | null; to: Date | null } {
  const tz = assertValidIanaTimezone(timezone);
  const effectivePeriod = filters.period || filters.month;

  if (filters.dateRangeDerivedFromPeriod) {
    if (effectivePeriod) {
      const b = periodBoundsInTimezone(effectivePeriod, tz);
      return { from: b.start, to: b.end };
    }
    if (filters.year !== null && filters.quarter !== null) {
      const startMonth = (filters.quarter - 1) * 3 + 1;
      const endMonth = startMonth + 2;
      const startP = `${filters.year}-${String(startMonth).padStart(2, '0')}`;
      const endP = `${filters.year}-${String(endMonth).padStart(2, '0')}`;
      return {
        from: periodBoundsInTimezone(startP, tz).start,
        to: periodBoundsInTimezone(endP, tz).end,
      };
    }
    if (filters.year !== null) {
      return {
        from: periodBoundsInTimezone(`${filters.year}-01`, tz).start,
        to: periodBoundsInTimezone(`${filters.year}-12`, tz).end,
      };
    }
  }

  const from = filters.rawFromDateOnly
    ? dateBoundsInTimezone(filters.rawFromDateOnly, false, tz)
    : filters.from;
  const to = filters.rawToDateOnly
    ? dateBoundsInTimezone(filters.rawToDateOnly, true, tz)
    : filters.to;
  return { from, to };
}

export function validateReportFilters(
  query: Record<string, any> | undefined,
  defaultCutoff: Date = new Date(),
  options?: { reportType?: ReportType }
): { isValid: boolean; errors: string[]; data: ParsedReportFilters } {
  const q = query && typeof query === 'object' && !Array.isArray(query) ? query : {};
  const errors: string[] = [];

  let from: Date | null = null;
  let to: Date | null = null;
  let month: string | null = null;
  let period: string | null = null;
  let quarter: number | null = null;
  let year: number | null = null;

  const fromRes = parseDateStrict(q.from, 'from', false);
  if (fromRes.error) errors.push(fromRes.error);
  else from = fromRes.value;
  const rawFromDateOnly = fromRes.error ? null : fromRes.rawDateOnly;

  const toRes = parseDateStrict(q.to, 'to', true);
  if (toRes.error) errors.push(toRes.error);
  else to = toRes.value;
  const rawToDateOnly = toRes.error ? null : toRes.rawDateOnly;

  if (q.period !== undefined && q.period !== null && q.period !== '') {
    const p = String(q.period).trim();
    if (!PERIOD_RE.test(p)) errors.push('Tham số period phải theo định dạng YYYY-MM.');
    else period = p;
  }

  if (q.month !== undefined && q.month !== null && q.month !== '') {
    const m = String(q.month).trim();
    if (!PERIOD_RE.test(m)) errors.push('Tham số month phải theo định dạng YYYY-MM.');
    else month = m;
  }

  if (q.year !== undefined && q.year !== null && q.year !== '') {
    const yStr = String(q.year).trim();
    if (!/^\d{4}$/.test(yStr)) errors.push('Tham số year phải gồm 4 chữ số.');
    else {
      const yNum = Number(yStr);
      if (yNum < 2000 || yNum > 2100) errors.push('Tham số year phải nằm trong 2000..2100.');
      else year = yNum;
    }
  }

  if (q.quarter !== undefined && q.quarter !== null && q.quarter !== '') {
    const qStr = String(q.quarter).trim();
    if (!/^[1-4]$/.test(qStr)) errors.push('Tham số quarter phải là 1, 2, 3 hoặc 4.');
    else quarter = Number(qStr);
  }

  if (quarter !== null && year === null) {
    errors.push('Tham số quarter yêu cầu truyền kèm year.');
  }

  // Derive date range cleanly if from/to omitted
  let dateRangeDerivedFromPeriod = false;
  const effectivePeriod = period || month;
  if (!from && !to && effectivePeriod) {
    const b = periodBoundsUtc(effectivePeriod);
    from = b.start;
    to = b.end;
    dateRangeDerivedFromPeriod = true;
  } else if (!from && !to && year !== null && quarter !== null) {
    const startMonth = (quarter - 1) * 3;
    from = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0, 0));
    to = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999));
    dateRangeDerivedFromPeriod = true;
  } else if (!from && !to && year !== null) {
    from = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
    to = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
    dateRangeDerivedFromPeriod = true;
  }

  if (from && to && from.getTime() > to.getTime()) {
    errors.push('Khoảng thời gian không hợp lệ: from phải <= to.');
  }

  const cutoffRes = parseDateStrict(q.cutoffDate, 'cutoffDate', true);
  if (cutoffRes.error) errors.push(cutoffRes.error);
  const cutoffDate = cutoffRes.value ?? defaultCutoff;

  let department: StaffDepartment | null = null;
  if (q.department !== undefined && q.department !== null && q.department !== '') {
    const d = String(q.department).trim().toUpperCase();
    if (!VALID_DEPARTMENTS.has(d)) errors.push(`Bộ phận [${d}] không hợp lệ.`);
    else department = d as StaffDepartment;
  }

  const roomRes = parsePositiveIntStrict(q.roomId, 'roomId');
  if (roomRes.error) errors.push(roomRes.error);

  const staffRes = parsePositiveIntStrict(q.staffId, 'staffId');
  if (staffRes.error) errors.push(staffRes.error);

  const vendorRes = parsePositiveIntStrict(q.vendorId, 'vendorId');
  if (vendorRes.error) errors.push(vendorRes.error);

  let category: string | null = null;
  if (q.category !== undefined && q.category !== null && q.category !== '') {
    const collapsed = String(q.category).replace(CANONICAL_CATEGORY_WHITESPACE_RE, ' ').trim();
    if (collapsed.length > 80) {
      errors.push('Tham số category tối đa 80 ký tự.');
    } else if (collapsed.length > 0) {
      category =
        options?.reportType === 'financial' ? normalizeBudgetCategory(collapsed) : collapsed;
    }
  }

  let status: string | null = null;
  if (q.status !== undefined && q.status !== null && q.status !== '') {
    const s = String(q.status).trim().toUpperCase();
    if (!/^[A-Z0-9_]{1,40}$/.test(s)) errors.push('Tham số status không hợp lệ.');
    else status = s;
  }

  let priority: TicketPriority | null = null;
  if (q.priority !== undefined && q.priority !== null && q.priority !== '') {
    const p = String(q.priority).trim().toUpperCase();
    if (!VALID_PRIORITIES.has(p)) errors.push(`Mức ưu tiên [${p}] không hợp lệ.`);
    else priority = p as TicketPriority;
  }

  let basis: ReportBasis = 'both';
  if (q.basis !== undefined && q.basis !== null && q.basis !== '') {
    const b = String(q.basis).trim().toLowerCase();
    if (b === 'accrual' || b === 'cash' || b === 'both') basis = b;
    else errors.push('Tham số basis phải là accrual, cash hoặc both.');
  }

  let page = 1;
  if (q.page !== undefined && q.page !== null && q.page !== '') {
    const pRes = parsePositiveIntStrict(q.page, 'page');
    if (pRes.error) errors.push(pRes.error);
    else if (pRes.value) page = pRes.value;
  }

  let limit = 20;
  if (q.limit !== undefined && q.limit !== null && q.limit !== '') {
    const lRes = parsePositiveIntStrict(q.limit, 'limit');
    if (lRes.error) errors.push(lRes.error);
    else if (lRes.value) limit = Math.min(100, lRes.value);
  }

  let sortBy: string | null = null;
  if (q.sortBy !== undefined && q.sortBy !== null && q.sortBy !== '') {
    const sb = String(q.sortBy).trim();
    if (!/^[A-Za-z0-9_]{1,40}$/.test(sb)) errors.push('Tham số sortBy không hợp lệ.');
    else sortBy = sb;
  }

  let sortOrder: 'asc' | 'desc' = 'desc';
  if (q.sortOrder !== undefined && q.sortOrder !== null && q.sortOrder !== '') {
    const so = String(q.sortOrder).trim().toLowerCase();
    if (so === 'asc' || so === 'desc') sortOrder = so;
    else errors.push('Tham số sortOrder phải là asc hoặc desc.');
  }

  return {
    isValid: errors.length === 0,
    errors,
    data: {
      from,
      to,
      rawFromDateOnly,
      rawToDateOnly,
      dateRangeDerivedFromPeriod,
      month,
      quarter,
      year,
      period,
      cutoffDate,
      department,
      roomId: roomRes.value,
      category,
      status,
      priority,
      staffId: staffRes.value,
      vendorId: vendorRes.value,
      basis,
      page,
      limit,
      sortBy,
      sortOrder,
    },
  };
}

export function serializeAppliedFilters(filters: ParsedReportFilters): Record<string, string | number | null> {
  return {
    from: filters.from ? filters.from.toISOString() : null,
    to: filters.to ? filters.to.toISOString() : null,
    month: filters.month,
    quarter: filters.quarter,
    year: filters.year,
    period: filters.period,
    cutoffDate: filters.cutoffDate.toISOString(),
    department: filters.department,
    roomId: filters.roomId,
    category: filters.category,
    status: filters.status,
    priority: filters.priority,
    staffId: filters.staffId,
    vendorId: filters.vendorId,
    basis: filters.basis,
  };
}
