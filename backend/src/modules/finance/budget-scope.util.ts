// =========================================================================
// SHARED BUDGET SCOPE & CATEGORY NORMALIZATION HELPERS
//   - Single source of truth for category normalization (trim + collapse spaces + uppercase)
//   - Canonical budget & expense lookup/sum helpers handling un-migrated multi-space/case variants
//   - Annual budget excludes ONLY months with APPROVED monthly budgets
//     (DRAFT, PENDING_APPROVAL, REJECTED NEVER override ANNUAL)
//   - Fail-closed default unbudgeted expense policy evaluator
// =========================================================================

import { BudgetStatus, ExpenseVoucherStatus, Prisma } from '@prisma/client';

/**
 * Exact 25-codepoint locale-independent whitespace character class shared between
 * TypeScript and PostgreSQL (UTF-8 encoding; ZERO POSIX `[[:space:]]`):
 *   - ASCII whitespace (6): \t (U+0009), \n (U+000A), \v (U+000B), \f (U+000C), \r (U+000D), space (U+0020)
 *   - Unicode whitespace (19): U+00A0, U+1680, U+2000..U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF
 */
export const CANONICAL_CATEGORY_WHITESPACE_PATTERN =
  '[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+';

export const CANONICAL_CATEGORY_WHITESPACE_RE = new RegExp(
  CANONICAL_CATEGORY_WHITESPACE_PATTERN,
  'g'
);

/**
 * Exact 93-character 1-to-1 lowercase -> uppercase map (ASCII a-z + 67 Vietnamese NFC letters).
 * Using explicit mapping instead of JS `.toUpperCase()` / PG `upper()` guarantees identical
 * output regardless of OS/database LC_CTYPE, collation (`C`, `POSIX`, `tr_TR.utf8`), or ICU version.
 */
export const CANONICAL_CASE_LOWER =
  'abcdefghijklmnopqrstuvwxyzàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ';
export const CANONICAL_CASE_UPPER =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ';

const CANONICAL_CASE_MAP = new Map<string, string>();
for (let i = 0; i < CANONICAL_CASE_LOWER.length; i++) {
  CANONICAL_CASE_MAP.set(CANONICAL_CASE_LOWER[i], CANONICAL_CASE_UPPER[i]);
}

/**
 * Supported finance category charset contract (after canonical normalization):
 *   - ASCII uppercase A-Z, digits 0-9, space, `_ - / . & ( )`
 *   - Vietnamese NFC uppercase letters (À..Ỵ, Đ)
 * Rejects special non-contract Unicode case-folding chars such as `ß`, `ı`, `İ`.
 */
export const FINANCE_CATEGORY_ALLOWED_RE =
  /^[A-Z0-9 _\-/.&()ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ]+$/;

/**
 * Bound-parameter PostgreSQL canonical category expression (UTF-8, PG 13+):
 *   - normalize(..., NFC) -> built-in Unicode NFC table (locale-independent)
 *   - regexp_replace(..., explicit 25-codepoint class, ' ', 'g') -> ZERO `[[:space:]]`
 *   - btrim(..., ' ') -> trims collapsed spaces
 *   - translate(..., lower93, upper93) -> ZERO locale-dependent `upper()`
 */
export function canonicalCategorySql(columnSql: Prisma.Sql = Prisma.sql`"category"`): Prisma.Sql {
  return Prisma.sql`translate(btrim(regexp_replace(normalize(${columnSql}, NFC), ${CANONICAL_CATEGORY_WHITESPACE_PATTERN}, ' ', 'g'), ' '), ${CANONICAL_CASE_LOWER}, ${CANONICAL_CASE_UPPER})`;
}

/**
 * Chuẩn hóa khóa danh mục ngân sách/chi phí (100% tương đương canonicalCategorySql và migration.sql):
 *   1. Chuẩn hóa Unicode NFC.
 *   2. Gộp chuỗi whitespace (25 codepoint tường minh) thành 1 dấu cách U+0020.
 *   3. Loại bỏ dấu cách đầu/cuối SAU khi gộp.
 *   4. Ánh xạ chữ thường -> HOA theo bảng 93 ký tự cố định (ASCII + tiếng Việt NFC).
 */
export function normalizeBudgetCategory(raw: unknown): string {
  const trimmed = String(raw ?? '')
    .normalize('NFC')
    .replace(CANONICAL_CATEGORY_WHITESPACE_RE, ' ')
    .trim();
  let out = '';
  for (const ch of trimmed) {
    out += CANONICAL_CASE_MAP.get(ch) ?? ch;
  }
  return out;
}

/**
 * Kiểm tra hợp đồng ký tự cho danh mục tài chính (dùng cho mọi API ghi Budget, ExpenseVoucher, Settings).
 * Từ chối các ký tự có quy tắc uppercase phụ thuộc locale/mở rộng nhiều ký tự (ví dụ: `ß`, `ı`, `İ`).
 */
export function validateFinanceCategory(raw: unknown): {
  isValid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeBudgetCategory(raw);
  if (!normalized || normalized.length > 80) {
    return {
      isValid: false,
      normalized,
      error: 'Danh mục phải từ 1 đến 80 ký tự sau chuẩn hóa.',
    };
  }
  if (!FINANCE_CATEGORY_ALLOWED_RE.test(normalized)) {
    return {
      isValid: false,
      normalized,
      error:
        'Danh mục chỉ hỗ trợ chữ cái ASCII, chữ cái tiếng Việt (NFC), chữ số, dấu cách và các ký tự _ - / . & ( ). Không chấp nhận ký tự Unicode đặc biệt như ß, ı, İ.',
    };
  }
  return { isValid: true, normalized };
}

/**
 * Tìm Budget theo scope chuẩn hóa (collapse khoảng trắng + không phân biệt hoa thường),
 * hoạt động chính xác cả với dữ liệu legacy chưa chạy migration chuẩn hóa.
 */
export async function findBudgetByCanonicalScopeTx(
  tx: any,
  params: {
    fiscalYear: number;
    period: string;
    category: string;
    status?: BudgetStatus;
    select?: Record<string, boolean>;
  }
): Promise<any | null> {
  const { fiscalYear, period, category, status, select } = params;
  const normalizedCategory = normalizeBudgetCategory(category);
  const where: Record<string, unknown> = { fiscalYear, period };
  if (status) where.status = status;

  if (typeof tx?.budget?.findMany === 'function') {
    const query: Record<string, unknown> = { where };
    if (select) {
      query.select = { ...select, category: true };
    }
    const rows = await tx.budget.findMany(query);
    if (!Array.isArray(rows)) return null;
    for (const row of rows) {
      if (row && (row.category === undefined || normalizeBudgetCategory(row.category) === normalizedCategory)) {
        return row;
      }
    }
    return null;
  }

  if (typeof tx?.budget?.findFirst === 'function') {
    const query: Record<string, unknown> = {
      where: {
        ...where,
        category: { equals: normalizedCategory, mode: 'insensitive' },
      },
    };
    if (select) query.select = select;
    return tx.budget.findFirst(query);
  }

  return null;
}

/**
 * Lấy danh sách các kỳ tháng (YYYY-MM) có ngân sách APPROVED cùng fiscalYear và category (canonical).
 * TUYỆT ĐỐI chỉ lọc status === APPROVED; DRAFT, PENDING_APPROVAL, REJECTED không ghi đè ANNUAL.
 */
export async function getApprovedMonthlyPeriodsForAnnualScope(
  tx: any,
  fiscalYear: number,
  category: string
): Promise<string[]> {
  const normalizedCategory = normalizeBudgetCategory(category);
  if (typeof tx?.budget?.findMany !== 'function') {
    return [];
  }
  const rows = await tx.budget.findMany({
    where: {
      fiscalYear,
      status: BudgetStatus.APPROVED,
      period: { not: 'ANNUAL' },
    },
    select: { period: true, category: true },
  });
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }
  const unique = new Set<string>();
  for (const r of rows) {
    if (typeof r?.period !== 'string' || r.period === 'ANNUAL') continue;
    // Preserve compatibility with unit mocks returning only { period }, while strictly filtering real rows.
    if (r.category !== undefined && normalizeBudgetCategory(r.category) !== normalizedCategory) {
      continue;
    }
    unique.add(r.period);
  }
  return Array.from(unique).sort();
}

/**
 * Lấy bản đồ các kỳ tháng (YYYY-MM) có ngân sách APPROVED theo khóa `${fiscalYear}:${canonicalCategory}`
 * bằng 1 truy vấn duy nhất (tránh N+1 khi dựng báo cáo Budget vs Actual).
 * TUYỆT ĐỐI chỉ lọc status === APPROVED; DRAFT, PENDING_APPROVAL, REJECTED không ghi đè ANNUAL.
 */
export async function getApprovedMonthlyPeriodsMapTx(
  tx: any,
  fiscalYears: number[]
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const uniqueYears = Array.from(new Set(fiscalYears.filter((y) => Number.isInteger(y) && y > 0)));
  if (uniqueYears.length === 0 || typeof tx?.budget?.findMany !== 'function') {
    return result;
  }

  const rows = await tx.budget.findMany({
    where: {
      fiscalYear: { in: uniqueYears },
      status: BudgetStatus.APPROVED,
      period: { not: 'ANNUAL' },
    },
    select: { fiscalYear: true, period: true, category: true },
  });
  if (!Array.isArray(rows) || rows.length === 0) {
    return result;
  }

  const tempSets = new Map<string, Set<string>>();
  for (const r of rows) {
    if (typeof r?.period !== 'string' || r.period === 'ANNUAL') continue;
    if (r.fiscalYear === undefined || r.category === undefined) continue;
    const key = `${r.fiscalYear}:${normalizeBudgetCategory(r.category)}`;
    let set = tempSets.get(key);
    if (!set) {
      set = new Set<string>();
      tempSets.set(key, set);
    }
    set.add(r.period);
  }

  for (const [key, set] of tempSets.entries()) {
    result.set(key, Array.from(set).sort());
  }
  return result;
}

/**
 * Xây dựng bộ lọc period cho ExpenseVoucher thuộc phạm vi ngân sách ANNUAL,
 * loại trừ toàn bộ các tháng đã có ngân sách tháng APPROVED.
 */
export function buildAnnualExpensePeriodFilter(
  fiscalYear: number,
  excludedMonthlyPeriods: string[]
): Prisma.StringFilter {
  if (excludedMonthlyPeriods.length > 0) {
    return {
      startsWith: `${fiscalYear}-`,
      notIn: excludedMonthlyPeriods,
    };
  }
  return {
    startsWith: `${fiscalYear}-`,
  };
}

/**
 * Tính tổng ExpenseVoucher.amount bằng Decimal chính xác ở PostgreSQL theo danh mục chuẩn hóa
 * qua canonicalCategorySql() (đồng nhất 100% với normalizeBudgetCategory).
 * Fallback sang Prisma aggregate chỉ khi môi trường unit mock không trả về cột `total`.
 */
export async function sumExpensesByCanonicalCategoryTx(
  tx: any,
  params: {
    category: string;
    statuses: ExpenseVoucherStatus[];
    period?: string;
    fiscalYear?: number;
    excludedMonthlyPeriods?: string[];
    excludeExpenseId?: number;
  }
): Promise<Prisma.Decimal> {
  const {
    category,
    statuses,
    period,
    fiscalYear,
    excludedMonthlyPeriods = [],
    excludeExpenseId,
  } = params;
  const normalizedCategory = normalizeBudgetCategory(category);
  if (!statuses.length) return new Prisma.Decimal('0.00');

  if (typeof tx?.$queryRaw === 'function') {
    const conds: Prisma.Sql[] = [
      Prisma.sql`${canonicalCategorySql()} = ${normalizedCategory}`,
      Prisma.sql`"status"::text IN (${Prisma.join(statuses.map((s) => String(s)))})`,
    ];
    if (excludeExpenseId !== undefined) {
      conds.push(Prisma.sql`"id" <> ${excludeExpenseId}`);
    }
    if (period !== undefined) {
      conds.push(Prisma.sql`"period" = ${period}`);
    } else if (fiscalYear !== undefined) {
      conds.push(Prisma.sql`"period" LIKE ${`${fiscalYear}-%`}`);
      if (excludedMonthlyPeriods.length > 0) {
        conds.push(Prisma.sql`"period" NOT IN (${Prisma.join(excludedMonthlyPeriods)})`);
      }
    }

    const rows = await tx.$queryRaw(Prisma.sql`
      SELECT COALESCE(SUM("amount"), 0)::numeric(18,2)::text AS "total"
      FROM "ExpenseVoucher"
      WHERE ${Prisma.join(conds, ' AND ')}
    `);
    if (Array.isArray(rows) && rows.length > 0 && typeof rows[0]?.total === 'string') {
      return new Prisma.Decimal(rows[0].total).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    }
  }

  const periodFilter: Prisma.StringFilter | string | undefined =
    period !== undefined
      ? period
      : fiscalYear !== undefined
        ? buildAnnualExpensePeriodFilter(fiscalYear, excludedMonthlyPeriods)
        : undefined;

  const where: Prisma.ExpenseVoucherWhereInput = {
    category: { equals: normalizedCategory, mode: 'insensitive' },
    status: { in: statuses },
    ...(excludeExpenseId !== undefined ? { id: { not: excludeExpenseId } } : {}),
    ...(periodFilter !== undefined ? { period: periodFilter } : {}),
  };

  const agg = await tx.expenseVoucher.aggregate({
    where,
    _sum: { amount: true },
  });
  return new Prisma.Decimal(agg?._sum?.amount || 0).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export type UnbudgetedExpensePolicyResult =
  | 'BLOCKED_REQUIRED_CATEGORY'
  | 'BLOCKED_BY_DEFAULT'
  | 'OPT_IN_OVERRIDE_REQUIRED'
  | 'EXEMPT_BY_POLICY';

/**
 * Đánh giá chính sách chi phí chưa có ngân sách APPROVED (FAIL-CLOSED mặc định).
 * Thứ tự ưu tiên:
 *   1. requireApprovedBudgetCategories (gồm '*' hoặc category) -> BLOCKED_REQUIRED_CATEGORY
 *   2. allowUnbudgetedExpenses === false hoặc thiếu cấu hình -> BLOCKED_BY_DEFAULT
 *   3. unbudgetedAllowedCategories (khớp chính xác category, bỏ qua '*') -> EXEMPT_BY_POLICY
 *   4. allowUnbudgetedExpenses === true -> OPT_IN_OVERRIDE_REQUIRED
 *   5. Mặc định còn lại -> BLOCKED_BY_DEFAULT
 */
export function evaluateUnbudgetedExpensePolicy(
  thresholds: Record<string, unknown> | null | undefined,
  normalizedCategory: string
): UnbudgetedExpensePolicyResult {
  const targetCat = normalizeBudgetCategory(normalizedCategory);
  if (thresholds && typeof thresholds === 'object') {
    const requiredList = thresholds.requireApprovedBudgetCategories;
    if (Array.isArray(requiredList)) {
      for (const item of requiredList) {
        if (typeof item !== 'string') continue;
        const norm = normalizeBudgetCategory(item);
        if (norm === '*' || norm === targetCat) {
          return 'BLOCKED_REQUIRED_CATEGORY';
        }
      }
    }
  }

  if (!thresholds || typeof thresholds !== 'object') {
    return 'BLOCKED_BY_DEFAULT';
  }

  if (thresholds.allowUnbudgetedExpenses === false) {
    return 'BLOCKED_BY_DEFAULT';
  }

  const exemptList = thresholds.unbudgetedAllowedCategories;
  if (Array.isArray(exemptList)) {
    for (const item of exemptList) {
      if (typeof item !== 'string') continue;
      const norm = normalizeBudgetCategory(item);
      if (norm && norm !== '*' && norm === targetCat) {
        return 'EXEMPT_BY_POLICY';
      }
    }
  }

  if (thresholds.allowUnbudgetedExpenses === true) {
    return 'OPT_IN_OVERRIDE_REQUIRED';
  }

  return 'BLOCKED_BY_DEFAULT';
}

/**
 * Wrapper tương thích ngược: mặc định fail-closed (chỉ false khi danh mục nằm trong unbudgetedAllowedCategories).
 */
export function isCategoryBudgetRequired(
  thresholds: Record<string, unknown> | null | undefined,
  normalizedCategory: string
): boolean {
  return evaluateUnbudgetedExpensePolicy(thresholds, normalizedCategory) !== 'EXEMPT_BY_POLICY';
}
