// =========================================================================
// KIỂM THỬ ĐƠN VỊ GENERATOR & VALIDATOR REPORTING / BQT (PROMPT 9/10)
// =========================================================================

import * as assert from 'assert';
import { ExpenseVoucherStatus, Prisma, TicketStatus } from '@prisma/client';
import { generateReportingBqtDataset } from '../seed/generators/reporting-bqt.generator';
import { checkReportingBqtIntegrity } from './checks/reporting-bqt.check';

let passed = 0;
let total = 0;

function runTest(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

console.log('======================================================');
console.log('🧪 REPORTING / BQT / EXPORT DATASET TESTS (PROMPT 9)');
console.log('======================================================');

const input = {
  roomIds: [1, 2],
  makerUserId: 10,
  bqtUserId: 20,
  adminUserId: 30,
};

runTest('1. Generator đơn định và PASS checkReportingBqtIntegrity (5 bucket tuổi nợ, POSTED vs PENDING reversal)', () => {
  const ds1 = generateReportingBqtDataset(input);
  const ds2 = generateReportingBqtDataset(input);
  assert.deepStrictEqual(ds1, ds2);
  const res = checkReportingBqtIntegrity(ds1);
  assert.strictEqual(res.passed, true, res.errors.join('; '));
  assert.strictEqual(res.summary.issuedReceivable, '6750000.00');
  assert.strictEqual(res.summary.netCashCollected, '500000.00');
  assert.strictEqual(res.summary.slaEvaluated, 2);
  assert.strictEqual(res.summary.slaSkipped, 1);
  assert.strictEqual(res.summary.pendingBqtCount, 1);
});

runTest('2. Từ chối lệch paidAmount so với Payment - POSTED Reversal', () => {
  const ds = generateReportingBqtDataset(input);
  ds.invoices[0].paidAmount = new Prisma.Decimal('400000.00');
  const res = checkReportingBqtIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('lệch paidAmount')));
});

runTest('3. Từ chối Ticket CANCELLED có completedAt và tồn kho âm', () => {
  const ds = generateReportingBqtDataset(input);
  const cancelled = ds.tickets.find((t) => t.status === TicketStatus.CANCELLED)!;
  cancelled.completedAt = new Date('2026-12-03T12:00:00.000Z');
  ds.inventoryItems[0].quantityOnHand = new Prisma.Decimal('-1.000');
  const res = checkReportingBqtIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('CANCELLED')));
  assert.ok(res.errors.some((e) => e.includes('tồn kho âm')));
});

runTest('4. Từ chối phiếu chi BQT vi phạm Maker-Checker, không vượt ngưỡng hoặc chứa PII', () => {
  const ds = generateReportingBqtDataset(input);
  ds.expenseVouchers[0].approvedById = ds.expenseVouchers[0].createdById;
  ds.expenseVouchers[0].payeePhone = '0901234567';
  const pending = ds.expenseVouchers.find((v) => v.status === ExpenseVoucherStatus.PENDING_BQT_APPROVAL)!;
  pending.amount = new Prisma.Decimal('1000000.00');
  const res = checkReportingBqtIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('Maker-Checker')));
  assert.ok(res.errors.some((e) => e.includes('payeePhone')));
  assert.ok(res.errors.some((e) => e.includes('không vượt ngưỡng')));
});

runTest('5. Từ chối mẫu CSV formula injection không được trung hòa', () => {
  const ds = generateReportingBqtDataset(input);
  ds.formulaInjectionSamples.push('SAFE_TEXT');
  const res = checkReportingBqtIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('formula injection')));
});

console.log('======================================================');
console.log(`🎉 TOÀN BỘ ${passed}/${total} TESTS REPORTING / BQT DATASET ĐẠT CHUẨN!`);
console.log('======================================================');
