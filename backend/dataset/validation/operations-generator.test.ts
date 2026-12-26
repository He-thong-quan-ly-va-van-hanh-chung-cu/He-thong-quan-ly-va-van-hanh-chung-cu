// =========================================================================
// KIỂM THỬ ĐƠN VỊ GENERATOR & VALIDATOR PHÂN HỆ VẬN HÀNH (PROMPT 6/10)
// =========================================================================

import * as assert from 'assert';
import {
  AssetLocationType,
  MaintenancePlanStatus,
  Prisma,
} from '@prisma/client';
import { generateOperationsDataset } from '../seed/generators/operations.generator';
import { checkOperationsIntegrity } from './checks/operations.check';

let passed = 0;
let total = 0;

function runTest(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

console.log('======================================================');
console.log('🧪 OPERATIONS DATASET GENERATOR & INTEGRITY TESTS (P6)');
console.log('======================================================');

const input = {
  roomIds: [1, 2, 3],
  adminUserId: 1,
  opsUserId: 2,
  techUserId: 3,
  approverUserId: 4,
};

runTest('1. Generator tạo dữ liệu đơn định và vượt qua checkOperationsIntegrity', () => {
  const ds1 = generateOperationsDataset(input);
  const ds2 = generateOperationsDataset(input);
  assert.deepStrictEqual(ds1, ds2);

  const check = checkOperationsIntegrity(ds1);
  assert.strictEqual(check.passed, true, check.errors.join('; '));
});

runTest('2. Không chứa PII điện thoại thật hoặc email công cộng', () => {
  const ds = generateOperationsDataset(input);
  for (const v of ds.vendors) {
    assert.strictEqual(v.phone, null);
    assert.ok(v.email.endsWith('@example.invalid'));
  }
});

runTest('3. Từ chối tồn kho âm hoặc lệch sổ cái StockTransaction', () => {
  const ds = generateOperationsDataset(input);
  ds.inventoryItems[0].quantityOnHand = new Prisma.Decimal('99.000');
  const mismatch = checkOperationsIntegrity(ds);
  assert.strictEqual(mismatch.passed, false);
  assert.ok(mismatch.errors.some((e) => e.includes('lệch tồn kho')));

  const dsNeg = generateOperationsDataset(input);
  dsNeg.inventoryItems[0].quantityOnHand = new Prisma.Decimal('-1.000');
  const neg = checkOperationsIntegrity(dsNeg);
  assert.strictEqual(neg.passed, false);
  assert.ok(neg.errors.some((e) => e.includes('tồn kho âm')));
});

runTest('4. Từ chối trùng cặp (planId, scheduledFor)', () => {
  const ds = generateOperationsDataset(input);
  ds.maintenanceRuns[1].scheduledFor = new Date(ds.maintenanceRuns[0].scheduledFor);
  const res = checkOperationsIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('trùng cặp (planId, scheduledFor)')));
});

runTest('5. Từ chối Asset RETIRED vẫn có PM Plan ACTIVE', () => {
  const ds = generateOperationsDataset(input);
  ds.maintenancePlans[2].status = MaintenancePlanStatus.ACTIVE;
  const res = checkOperationsIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('Asset RETIRED')));
});

runTest('6. Từ chối Contract vi phạm Maker-Checker (self-approval)', () => {
  const ds = generateOperationsDataset(input);
  ds.contracts[0].approvedById = ds.contracts[0].createdById;
  const res = checkOperationsIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('Maker-Checker')));
});

runTest('7. Từ chối Asset vi phạm mutual exclusion vị trí', () => {
  const ds = generateOperationsDataset(input);
  ds.assets[2].locationType = AssetLocationType.APARTMENT;
  ds.assets[2].locationDescription = 'Sai: không được có mô tả chung';
  const res = checkOperationsIntegrity(ds);
  assert.strictEqual(res.passed, false);
  assert.ok(res.errors.some((e) => e.includes('mutual exclusion')));
});

console.log('======================================================');
console.log(`🎉 TOÀN BỘ ${passed}/${total} TESTS OPERATIONS DATASET ĐẠT CHUẨN!`);
console.log('======================================================');
