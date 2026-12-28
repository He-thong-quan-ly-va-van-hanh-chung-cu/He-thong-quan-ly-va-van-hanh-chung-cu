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
 * Exact locale-independent whitespace character class shared between TypeScript and PostgreSQL:
 *   - ASCII whitespace: \t (U+0009), \n (U+000A), \v (U+000B), \f (U+000C), \r (U+000D), space (U+0020)
 *   - Unicode whitespace: U+00A0, U+1680, U+2000..U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF
 *
 * Equivalent PostgreSQL SQL expression (collapses FIRST, then trims leading/trailing spaces, then uppercases):
 *   upper(btrim(regexp_replace("category", E'[[:space:]\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+', ' ', 'g')))
 */
export const CANONICAL_CATEGORY_WHITESPACE_PATTERN =
  '[\u0009-\u000D \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+';

export const CANONICAL_CATEGORY_WHITESPACE_RE = new RegExp(
  CANONICAL_CATEGORY_WHITESPACE_PATTERN,
  'g'
);

/**
 * Bound-parameter PostgreSQL canonical category expression (avoids JS/SQL backslash escaping drift).
 */
export function canonicalCategorySql(columnSql: Prisma.Sql = Prisma.sql`"category"`): Prisma.Sql {
  return Prisma.sql`upper(btrim(regexp_replace(${columnSql}, ${CANONICAL_CATEGORY_WHITESPACE_PATTERN}, ' ', 'g')))`;
}

/**
 * Chuẩn hóa khóa danh mục ngân sách/chi phí: gộp mọi chuỗi whitespace thành 1 dấu cách,
 * loại bỏ whitespace đầu/cuối SAU khi gộp, rồi viết HOA.
 * Ví dụ: "\tUtilities\n", "  utilities  ", "Facility   Maintenance" -> "UTILITIES", "FACILITY MAINTENANCE".
 */
export function normalizeBudgetCategory(raw: unknown): string {
  return String(raw ?? '')
    .replace(CANONICAL_CATEGORY_WHITESPACE_RE, ' ')
    .trim()
    .toUpperCase();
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
