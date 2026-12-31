// =========================================================================
// KIỂM THỬ ĐƠN VỊ FINANCE POLICY (ROUNDING, PERIOD LOCK, MAKER-CHECKER, SUMMARY)
// Prompt 4/10
// =========================================================================

import fs from 'fs';
import path from 'path';
import {
  AccountingPeriodStatus,
  InvoiceLineCategory,
  InvoiceStatus,
  Prisma,
  Role,
  StaffDepartment,
} from '@prisma/client';
import {
  assertMakerChecker,
  assertPeriodOpen,
  assertValidIanaTimezone,
  dateToPeriod,
  defaultDateForPeriod,
  deriveInvoicePaymentStatus,
  isValidIanaTimezone,
  isValidPeriod,
  parseStrictDecimal,
  resolveApprovalThreshold,
  roundVndHalfUp,
  summarizeInvoiceLineItems,
} from './finance.policy';
import {
  CANONICAL_CASE_LOWER,
  CANONICAL_CASE_UPPER,
  CANONICAL_CATEGORY_WHITESPACE_PATTERN,
  canonicalCategorySql,
  evaluateUnbudgetedExpensePolicy,
  findBudgetByCanonicalScopeTx,
  getApprovedMonthlyPeriodsForAnnualScope,
  isCategoryBudgetRequired,
  normalizeBudgetCategory,
  sumExpensesByCanonicalCategoryTx,
  validateFinanceCategory,
} from './budget-scope.util';
import { validateBuildingConfigInput } from '../settings/settings.service';
import { verifyUtilityReadingMediaOwnership } from '../media/services/media-permission.service';

let passCount = 0;
let failCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passCount++;
  } else {
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` -> ${detail}` : ''}`);
    failCount++;
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('🧪 BẮT ĐẦU KIỂM THỬ ĐƠN VỊ FINANCE POLICY & MEDIA');
  console.log('======================================================\n');

  // 1. Rounding & Decimal parsing
  assert(roundVndHalfUp('1234.50').toFixed(2) === '1235.00', 'roundVndHalfUp: 1234.50 -> 1235.00');
  assert(roundVndHalfUp('1234.49').toFixed(2) === '1234.00', 'roundVndHalfUp: 1234.49 -> 1234.00');
  assert(parseStrictDecimal('1000.25')?.toFixed(2) === '1000.25', 'parseStrictDecimal: accepts decimal string');
  assert(parseStrictDecimal('NaN') === null, 'parseStrictDecimal: rejects NaN');
  assert(parseStrictDecimal(true) === null, 'parseStrictDecimal: rejects boolean');
  assert(isValidPeriod('2026-12') === true, 'isValidPeriod: accepts 2026-12');
  assert(isValidPeriod('2026-13') === false, 'isValidPeriod: rejects 2026-13');
  assert(isValidPeriod('2026-1') === false, 'isValidPeriod: rejects 2026-1');

  // 2. Line item summary separates electricFee vs otherFee vs repairFee vs adjustmentTotal
  const summary = summarizeInvoiceLineItems([
    { category: InvoiceLineCategory.MANAGEMENT, lineTotal: '500000.00' },
    { category: InvoiceLineCategory.PARKING, lineTotal: '100000.00' },
    { category: InvoiceLineCategory.WATER, lineTotal: '80000.00' },
    { category: InvoiceLineCategory.ELECTRIC, lineTotal: '320000.00' },
    { category: InvoiceLineCategory.REPAIR, lineTotal: '250000.00' },
    { category: InvoiceLineCategory.OTHER, lineTotal: '50000.00' },
    { category: InvoiceLineCategory.ADJUSTMENT, lineTotal: '-20000.00' },
  ]);
  assert(summary.managementFee.toFixed(2) === '500000.00', 'summary.managementFee = 500000.00');
  assert(summary.electricFee.toFixed(2) === '320000.00', 'summary.electricFee = 320000.00 (isolated from otherFee)');
  assert(summary.repairFee.toFixed(2) === '250000.00', 'summary.repairFee = 250000.00');
  assert(summary.otherFee.toFixed(2) === '50000.00', 'summary.otherFee = 50000.00');
  assert(summary.adjustmentTotal.toFixed(2) === '-20000.00', 'summary.adjustmentTotal = -20000.00');
  assert(summary.totalAmount.toFixed(2) === '1280000.00', 'summary.totalAmount = 1280000.00');

  // 3. Payment status derivation
  assert(
    deriveInvoicePaymentStatus(new Prisma.Decimal('0'), new Prisma.Decimal('500000')) === InvoiceStatus.UNPAID,
    'deriveInvoicePaymentStatus: 0/500k -> UNPAID'
  );
  assert(
    deriveInvoicePaymentStatus(new Prisma.Decimal('100000'), new Prisma.Decimal('500000')) === InvoiceStatus.PARTIALLY_PAID,
    'deriveInvoicePaymentStatus: 100k/500k -> PARTIALLY_PAID'
  );
  assert(
    deriveInvoicePaymentStatus(new Prisma.Decimal('500000'), new Prisma.Decimal('500000')) === InvoiceStatus.PAID,
    'deriveInvoicePaymentStatus: 500k/500k -> PAID'
  );

  // 4. Period lock guard
  const lockedDb = {
    accountingPeriod: {
      findUnique: async () => ({ period: '2026-10', status: AccountingPeriodStatus.LOCKED }),
    },
  };
  let periodRejected = false;
  try {
    await assertPeriodOpen('2026-10', lockedDb);
  } catch (err: any) {
    periodRejected = String(err.message).startsWith('PERIOD_LOCKED:');
  }
  assert(periodRejected, 'assertPeriodOpen rejects LOCKED period');

  const openDb = {
    accountingPeriod: {
      findUnique: async () => ({ period: '2026-11', status: AccountingPeriodStatus.OPEN }),
    },
  };
  await assertPeriodOpen('2026-11', openDb);
  assert(true, 'assertPeriodOpen allows OPEN period');

  // 4b. assertPeriodOpen rejects root client (with $transaction) unless allowReadOnlyOutsideTx=true
  const rootLikeDb = {
    $transaction: async (fn: any) => fn(openDb),
    accountingPeriod: openDb.accountingPeriod,
  };
  let rootBlocked = false;
  try {
    await assertPeriodOpen('2026-11', rootLikeDb);
  } catch (err: any) {
    rootBlocked = String(err.message).startsWith('PERIOD_LOCK_REQUIRED:');
  }
  assert(rootBlocked, 'assertPeriodOpen rejects root PrismaClient outside tx');
  await assertPeriodOpen('2026-11', rootLikeDb, { allowReadOnlyOutsideTx: true });
  assert(true, 'assertPeriodOpen permits read-only preview outside tx');

  // 5. Maker-Checker & threshold approval
  const mockDb = {
    buildingConfig: {
      findUnique: async () => ({
        id: 1,
        approvalThresholds: { expenseAdminMax: 5000000, requireBqtAbove: 20000000 },
      }),
    },
  };
  let selfApprovedRejected = false;
  try {
    await assertMakerChecker({
      createdById: 10,
      approverUser: { id: 10, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any,
      entityLabel: 'phiếu chi TEST',
      dbClient: mockDb,
    });
  } catch (err: any) {
    selfApprovedRejected = String(err.message).startsWith('MAKER_CHECKER_VIOLATION:');
  }
  assert(selfApprovedRejected, 'assertMakerChecker blocks self-approval');

  let thresholdRejected = false;
  try {
    await assertMakerChecker({
      createdById: 10,
      approverUser: { id: 20, role: Role.ADMIN, permissions: ['expenses.approve'] } as any,
      amount: new Prisma.Decimal('6000000'),
      thresholdKey: 'expenseAdminMax',
      entityLabel: 'phiếu chi TEST',
      dbClient: mockDb,
    });
  } catch (err: any) {
    thresholdRejected = String(err.message).startsWith('THRESHOLD_APPROVAL_REQUIRED:');
  }
  assert(thresholdRejected, 'assertMakerChecker blocks approval over expenseAdminMax without finance.approve');

  await assertMakerChecker({
    createdById: 10,
    approverUser: { id: 30, role: Role.ADMIN, permissions: ['expenses.approve', 'finance.approve'] } as any,
    amount: new Prisma.Decimal('6000000'),
    thresholdKey: 'expenseAdminMax',
    entityLabel: 'phiếu chi TEST',
    dbClient: mockDb,
  });
  assert(true, 'assertMakerChecker allows approval over expenseAdminMax WITH finance.approve');

  // 6. verifyUtilityReadingMediaOwnership
  const okMediaDb = {
    mediaAsset: {
      findUnique: async () => ({
        id: 77,
        uploaderId: 5,
        purpose: 'utility_readings',
        resourceType: 'image',
        isConfirmed: true,
        ticketId: null,
      }),
    },
  };
  const okRes = await verifyUtilityReadingMediaOwnership({ mediaAssetId: 77, userId: 5, dbClient: okMediaDb });
  assert(okRes.isValid && okRes.assetId === 77, 'verifyUtilityReadingMediaOwnership accepts confirmed own image');

  const wrongUserRes = await verifyUtilityReadingMediaOwnership({ mediaAssetId: 77, userId: 9, dbClient: okMediaDb });
  assert(!wrongUserRes.isValid, 'verifyUtilityReadingMediaOwnership rejects foreign uploader');

  const videoMediaDb = {
    mediaAsset: {
      findUnique: async () => ({
        id: 78,
        uploaderId: 5,
        purpose: 'utility_readings',
        resourceType: 'video',
        isConfirmed: true,
        ticketId: null,
      }),
    },
  };
  const videoRes = await verifyUtilityReadingMediaOwnership({ mediaAssetId: 78, userId: 5, dbClient: videoMediaDb });
  assert(!videoRes.isValid, 'verifyUtilityReadingMediaOwnership rejects video resourceType');

  // Quick check of unused enum import
  assert(Boolean(StaffDepartment.ACCOUNTING), 'StaffDepartment.ACCOUNTING enum available');

  // 7. Timezone-aware dateToPeriod (Fix 8 — Asia/Ho_Chi_Minh default)
  assert(dateToPeriod(new Date('2026-04-30T17:30:00.000Z')) === '2026-05', 'dateToPeriod: 00:30 ICT May 1 -> 2026-05');
  assert(dateToPeriod(new Date('2026-04-30T23:59:00.000Z')) === '2026-05', 'dateToPeriod: 06:59 ICT May 1 -> 2026-05');
  assert(dateToPeriod(new Date('2026-05-01T00:00:00.000Z')) === '2026-05', 'dateToPeriod: 07:00 ICT May 1 -> 2026-05');
  assert(dateToPeriod(new Date('2026-05-31T16:59:59.000Z')) === '2026-05', 'dateToPeriod: 23:59:59 ICT May 31 -> 2026-05');
  assert(dateToPeriod(new Date('2026-12-31T16:59:59.000Z')) === '2026-12', 'dateToPeriod: 23:59:59 ICT Dec 31 -> 2026-12');
  assert(dateToPeriod(new Date('2026-12-31T17:30:00.000Z')) === '2027-01', 'dateToPeriod: 00:30 ICT Jan 1 -> 2027-01');
  assert(dateToPeriod(new Date('2026-04-30T17:30:00.000Z'), 'UTC') === '2026-04', 'dateToPeriod: explicit UTC keeps 2026-04');

  // 8. Category normalization & fail-closed budget policy
  assert(normalizeBudgetCategory('  Maintenance  ') === 'MAINTENANCE', 'normalizeBudgetCategory trims & uppercases');
  assert(normalizeBudgetCategory('utilities   power') === 'UTILITIES POWER', 'normalizeBudgetCategory collapses spaces');
  assert(isCategoryBudgetRequired({ allowUnbudgetedExpenses: false }, 'ANYTHING') === true, 'allowUnbudgetedExpenses=false requires budget for all');
  assert(isCategoryBudgetRequired({ requireApprovedBudgetCategories: ['maintenance'] }, 'MAINTENANCE') === true, 'requireApprovedBudgetCategories matches case-insensitively');
  assert(isCategoryBudgetRequired({ requireApprovedBudgetCategories: ['SECURITY'] }, 'MAINTENANCE') === true, 'unlisted category is fail-closed when allowUnbudgetedExpenses unset');
  assert(evaluateUnbudgetedExpensePolicy(undefined, 'MAINTENANCE') === 'BLOCKED_BY_DEFAULT', 'missing config blocks unbudgeted by default');
  assert(evaluateUnbudgetedExpensePolicy({ allowUnbudgetedExpenses: false }, 'MAINTENANCE') === 'BLOCKED_BY_DEFAULT', 'explicit false blocks unbudgeted');
  assert(evaluateUnbudgetedExpensePolicy({ allowUnbudgetedExpenses: true, requireApprovedBudgetCategories: ['maintenance'] }, 'MAINTENANCE') === 'BLOCKED_REQUIRED_CATEGORY', 'requireApprovedBudgetCategories overrides allowUnbudgetedExpenses=true');
  assert(evaluateUnbudgetedExpensePolicy({ allowUnbudgetedExpenses: true }, 'MAINTENANCE') === 'OPT_IN_OVERRIDE_REQUIRED', 'allowUnbudgetedExpenses=true requires opt-in override');
  assert(evaluateUnbudgetedExpensePolicy({ unbudgetedAllowedCategories: ['  petty   cash  '] }, 'PETTY CASH') === 'EXEMPT_BY_POLICY', 'unbudgetedAllowedCategories matches normalized category');
  assert(evaluateUnbudgetedExpensePolicy({ unbudgetedAllowedCategories: ['*'] }, 'MAINTENANCE') === 'BLOCKED_BY_DEFAULT', 'unbudgetedAllowedCategories ignores wildcard *');

  // 9. Unified approvalThreshold validation & resolver (reject 0 on write, legacy 0 stays Decimal(0))
  for (const key of ['expenseAdminMax', 'requireBqtAbove', 'invoiceBqtAbove', 'adjustmentBqtAbove', 'reversalBqtAbove'] as const) {
    assert(!validateBuildingConfigInput({ approvalThresholds: { [key]: 0 } }).isValid, `validateBuildingConfigInput rejects ${key}=0`);
    assert(!validateBuildingConfigInput({ approvalThresholds: { [key]: true } }).isValid, `validateBuildingConfigInput rejects boolean for ${key}`);
    assert(!validateBuildingConfigInput({ approvalThresholds: { [key]: null } }).isValid, `validateBuildingConfigInput rejects ${key}=null without confirm`);
    assert(validateBuildingConfigInput({ approvalThresholds: { [key]: null }, confirmDisableThresholds: true }).isValid, `validateBuildingConfigInput allows ${key}=null with confirmDisableThresholds=true`);
    assert(validateBuildingConfigInput({ approvalThresholds: { [key]: 1000000 } }).isValid, `validateBuildingConfigInput accepts positive ${key}`);
  }
  assert(!validateBuildingConfigInput({ approvalThresholds: { unbudgetedAllowedCategories: ['*'] } }).isValid, 'rejects wildcard * in unbudgetedAllowedCategories');
  const legacyZeroThresh = resolveApprovalThreshold({ expenseAdminMax: 0, requireBqtAbove: 20000000 }, 'expenseAdminMax');
  assert(legacyZeroThresh !== null && legacyZeroThresh.eq(0), 'resolveApprovalThreshold keeps legacy 0 as Decimal(0) (never null)');
  const fallbackThresh = resolveApprovalThreshold({ requireBqtAbove: 15000000 }, 'expenseAdminMax');
  assert(fallbackThresh !== null && fallbackThresh.eq(15000000), 'resolveApprovalThreshold falls back to requireBqtAbove when key deleted');
  assert(resolveApprovalThreshold({}, 'expenseAdminMax') === null, 'resolveApprovalThreshold returns null when both key and fallback absent');

  let legacyZeroBlocked = false;
  try {
    await assertMakerChecker({
      createdById: 10,
      approverUser: { id: 20, role: Role.ADMIN, permissions: ['expenses.approve'] } as any,
      amount: new Prisma.Decimal('1'),
      thresholdKey: 'expenseAdminMax',
      entityLabel: 'phiếu chi LEGACY0',
      dbClient: { buildingConfig: { findUnique: async () => ({ approvalThresholds: { expenseAdminMax: 0, requireBqtAbove: 20000000 } }) } },
    });
  } catch (err: any) {
    legacyZeroBlocked = String(err.message).startsWith('THRESHOLD_APPROVAL_REQUIRED:');
  }
  assert(legacyZeroBlocked, 'assertMakerChecker enforces legacy DB threshold 0 for positive amount (1 VND)');

  // 10. Real IANA timezone defaultDateForPeriod convergence (incl. DST, Jan/Dec, leap years, invalid tz)
  const testTimezones = ['Asia/Ho_Chi_Minh', 'UTC', 'America/Los_Angeles', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Niue'];
  const testPeriods = ['2026-01', '2026-03', '2026-11', '2026-12', '2024-02', '2028-02'];
  let allTzOk = true;
  for (const tz of testTimezones) {
    for (const p of testPeriods) {
      const d = defaultDateForPeriod(p, tz);
      if (dateToPeriod(d, tz) !== p) {
        allTzOk = false;
        assert(false, `defaultDateForPeriod(${p}, ${tz}) self-check failed -> ${d.toISOString()} => ${dateToPeriod(d, tz)}`);
      }
    }
  }
  assert(allTzOk, 'defaultDateForPeriod matches period across all IANA/DST/Jan/Dec/leap-year combinations');
  assert(defaultDateForPeriod('2026-01', 'America/Los_Angeles').toISOString() === '2026-01-01T20:00:00.000Z', 'America/Los_Angeles 2026-01 resolves to 12:00 PST (20:00Z, not 05:00Z)');
  assert(!isValidIanaTimezone('Invalid/Not_A_Zone'), 'isValidIanaTimezone rejects invalid timezone');
  let badTzThrew = false;
  try {
    assertValidIanaTimezone('Invalid/Not_A_Zone');
  } catch (err: any) {
    badTzThrew = String(err.message).startsWith('INVALID_TIMEZONE:');
  }
  assert(badTzThrew, 'assertValidIanaTimezone throws INVALID_TIMEZONE on bad zone');

  // 11. Canonical category matching helpers (all 25 whitespace codepoints, 93-char case map, Unicode special chars, migration SQL check)
  assert(
    CANONICAL_CASE_LOWER.length === 93 && CANONICAL_CASE_UPPER.length === 93,
    'CANONICAL_CASE_LOWER and CANONICAL_CASE_UPPER have exact length 93'
  );
  const all25Ws = [
    '\u0009', '\u000A', '\u000B', '\u000C', '\u000D', '\u0020',
    '\u00A0', '\u1680',
    '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005',
    '\u2006', '\u2007', '\u2008', '\u2009', '\u200A',
    '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF',
  ];
  assert(
    all25Ws.length === 25 &&
      all25Ws.every(
        (ws) => normalizeBudgetCategory(`${ws}a${ws}b${ws}`) === 'A B'
      ),
    'normalizeBudgetCategory collapses and trims all 25 explicit whitespace codepoints'
  );
  assert(normalizeBudgetCategory('\tUTILITIES') === 'UTILITIES', 'normalizeBudgetCategory strips leading tab');
  assert(normalizeBudgetCategory('UTILITIES\n') === 'UTILITIES', 'normalizeBudgetCategory strips trailing newline');
  assert(normalizeBudgetCategory('\r\n\t UTILITIES \t\n') === 'UTILITIES', 'normalizeBudgetCategory strips mixed ASCII whitespace');
  assert(normalizeBudgetCategory('\u00A0UTILITIES\u00A0') === 'UTILITIES', 'normalizeBudgetCategory strips Unicode NBSP');
  assert(normalizeBudgetCategory('Facility   Maintenance') === 'FACILITY MAINTENANCE', 'normalizeBudgetCategory collapses repeated spaces');
  assert(normalizeBudgetCategory('Facility\t\n\u00A0Maintenance') === 'FACILITY MAINTENANCE', 'normalizeBudgetCategory collapses tabs/newlines/NBSP');
  assert(normalizeBudgetCategory('bảo trì điện nước') === 'BẢO TRÌ ĐIỆN NƯỚC', 'normalizeBudgetCategory uppercases Vietnamese NFC deterministically');
  assert(normalizeBudgetCategory('ba\u0309o tri\u0300') === 'BẢO TRÌ', 'normalizeBudgetCategory normalizes Vietnamese NFD to NFC before case map');
  assert(
    normalizeBudgetCategory('i') === 'I' &&
      normalizeBudgetCategory('đ') === 'Đ' &&
      normalizeBudgetCategory('Đ') === 'Đ' &&
      normalizeBudgetCategory('ı') === 'ı' &&
      normalizeBudgetCategory('İ') === 'İ' &&
      normalizeBudgetCategory('ß') === 'ß',
    'normalizeBudgetCategory avoids locale-dependent .toUpperCase() on ı/İ/ß while handling i/đ/Đ'
  );
  assert(
    validateFinanceCategory('bảo trì điện nước').isValid &&
      validateFinanceCategory('FACILITY_MAINT (A-1)').isValid &&
      !validateFinanceCategory('straße').isValid &&
      !validateFinanceCategory('ısı').isValid &&
      !validateFinanceCategory('İstanbul').isValid,
    'validateFinanceCategory accepts ASCII/Vietnamese and rejects ß/ı/İ'
  );
  const canonSqlFrag = canonicalCategorySql();
  assert(
    canonSqlFrag.sql.includes('translate(btrim(regexp_replace(normalize(') &&
      !canonSqlFrag.sql.includes('[[:space:]]') &&
      !canonSqlFrag.sql.includes('upper(') &&
      canonSqlFrag.values.includes(CANONICAL_CATEGORY_WHITESPACE_PATTERN) &&
      canonSqlFrag.values.includes(CANONICAL_CASE_LOWER) &&
      canonSqlFrag.values.includes(CANONICAL_CASE_UPPER),
    'canonicalCategorySql uses normalize+regexp_replace+btrim+translate with bound params (zero [[:space:]] / upper())'
  );
  const migSqlPath = path.resolve(
    __dirname,
    '../../database/migrations/20261231100000_normalize_finance_categories/migration.sql'
  );
  const migSqlContent = fs
    .readFileSync(migSqlPath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  assert(
    migSqlContent.includes('translate(') &&
      migSqlContent.includes('normalize("category", NFC)') &&
      !migSqlContent.includes('[[:space:]]') &&
      !migSqlContent.includes('upper('),
    'migration.sql executable SQL contains zero [[:space:]] and zero upper()'
  );
  const canonTx = {
    budget: {
      findMany: async ({ where }: any) => [
        { id: 1, fiscalYear: where.fiscalYear, period: '2026-04', category: '  facility   maint  ', status: 'APPROVED' },
        { id: 2, fiscalYear: where.fiscalYear, period: '2026-05', category: 'OTHER', status: 'APPROVED' },
      ],
    },
    $queryRaw: async () => [{ total: '123456.78' }],
  };
  const foundCanon = await findBudgetByCanonicalScopeTx(canonTx, { fiscalYear: 2026, period: '2026-04', category: 'Facility Maint' });
  assert(foundCanon?.id === 1, 'findBudgetByCanonicalScopeTx matches multi-space/case legacy category');
  const exclPeriods = await getApprovedMonthlyPeriodsForAnnualScope(canonTx, 2026, 'FACILITY MAINT');
  assert(exclPeriods.length === 1 && exclPeriods[0] === '2026-04', 'getApprovedMonthlyPeriodsForAnnualScope filters canonically');
  const rawSum = await sumExpensesByCanonicalCategoryTx(canonTx, { category: '  facility  maint ', statuses: ['APPROVED' as any], period: '2026-04' });
  assert(rawSum.eq(new Prisma.Decimal('123456.78')), 'sumExpensesByCanonicalCategoryTx parses exact Decimal total');

  console.log(`\n======================================================`);
  console.log(`📊 TỔNG KẾT FINANCE UNIT TEST: ${passCount} ĐẠT | ${failCount} THẤT BẠI`);
  console.log(`======================================================\n`);
  if (failCount > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
