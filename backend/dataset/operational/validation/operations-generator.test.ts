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
import {
  checkOperationsP7Integrity,
  generateOperationsP7Dataset,
} from '../seed/generators/shifts-security.generator';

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

// Prompt 7 Dataset Checks
const p7Input = { roomId: 1, opsUserId: 2, secUserId1: 3, secUserId2: 4, recUserId: 5 };
runTest('8. Prompt 7 generator đơn định và PASS checkOperationsP7Integrity', () => {
  const a = generateOperationsP7Dataset(p7Input);
  const b = generateOperationsP7Dataset(p7Input);
  assert.deepStrictEqual(a, b);
  const r = checkOperationsP7Integrity(a);
  assert.strictEqual(r.passed, true, r.errors.join('; '));
});
runTest('9. Prompt 7 check từ chối ca chồng nhau, nhân viên inactive, Visitor phòng archived & phone PII', () => {
  const ov = generateOperationsP7Dataset(p7Input);
  ov.shiftAssignments[1].userId = ov.shiftAssignments[0].userId;
  ov.shiftSchedules[1].startsAt = new Date('2026-12-30T07:00:00.000Z');
  assert.strictEqual(checkOperationsP7Integrity(ov).passed, false);

  const inact = generateOperationsP7Dataset(p7Input);
  inact.shiftAssignments[0].isUserActive = false;
  assert.strictEqual(checkOperationsP7Integrity(inact).passed, false);

  const visBad = generateOperationsP7Dataset(p7Input);
  visBad.visitorLogs[0].hostRoomArchived = true;
  assert.strictEqual(checkOperationsP7Integrity(visBad).passed, false);

  const piiBad = generateOperationsP7Dataset(p7Input);
  (piiBad.visitorLogs[0] as any).phone = '0901234567';
  assert.strictEqual(checkOperationsP7Integrity(piiBad).passed, false);
});
runTest('10. Prompt 7 check từ chối duplicate ChecklistRun & thiếu required item', () => {
  const dup = generateOperationsP7Dataset(p7Input);
  dup.checklistRuns.push({ ...dup.checklistRuns[0], id: 2, runNumber: 'DUP-2' });
  assert.strictEqual(checkOperationsP7Integrity(dup).passed, false);

  const miss = generateOperationsP7Dataset(p7Input);
  miss.checklistRunItems[0].result = 'PENDING' as any;
  assert.strictEqual(checkOperationsP7Integrity(miss).passed, false);
});
console.log(`🎉 TỔNG CỘNG OPERATIONS P6+P7 DATASET: ${passed}/${total} PASS!`);
