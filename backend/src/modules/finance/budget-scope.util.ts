// =========================================================================
// SHARED BUDGET SCOPE & CATEGORY NORMALIZATION HELPERS
// One-Pass Final Hardening (Fixes 1 & 6):
//   - Single source of truth for category normalization (trim + collapse spaces + uppercase)
//   - Annual budget excludes ONLY months with APPROVED monthly budgets
//     (DRAFT, PENDING_APPROVAL, REJECTED NEVER override ANNUAL)
//   - Policy check for categories requiring an APPROVED budget before expense approval
// =========================================================================

import { BudgetStatus, Prisma } from '@prisma/client';

/**
 * Chuẩn hóa khóa danh mục ngân sách/chi phí: trim, gộp khoảng trắng thừa, viết HOA.
 * Ví dụ: "  Maintenance  ", "maintenance", "MAINTENANCE" -> "MAINTENANCE".
 */
export function normalizeBudgetCategory(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * Lấy danh sách các kỳ tháng (YYYY-MM) có ngân sách APPROVED cùng fiscalYear và category.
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
      category: { equals: normalizedCategory, mode: 'insensitive' },
      status: BudgetStatus.APPROVED,
      period: { not: 'ANNUAL' },
    },
    select: { period: true },
  });
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }
  const unique = new Set<string>();
  for (const r of rows) {
    if (typeof r?.period === 'string' && r.period !== 'ANNUAL') {
      unique.add(r.period);
    }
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
 * Xác định danh mục có bắt buộc phải có ngân sách APPROVED theo BuildingConfig.approvalThresholds.
 * Hỗ trợ:
 *   - allowUnbudgetedExpenses: false => MỌI danh mục đều bắt buộc có ngân sách APPROVED
 *   - requireApprovedBudgetCategories: ['*', 'MAINTENANCE', ...] => danh sách danh mục bắt buộc
 */
export function isCategoryBudgetRequired(
  thresholds: Record<string, unknown> | null | undefined,
  normalizedCategory: string
): boolean {
  if (!thresholds || typeof thresholds !== 'object') {
    return false;
  }
  if (thresholds.allowUnbudgetedExpenses === false) {
    return true;
  }
  const list = thresholds.requireApprovedBudgetCategories;
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const norm = normalizeBudgetCategory(item);
      if (norm === '*' || norm === normalizedCategory) {
        return true;
      }
    }
  }
  return false;
}
