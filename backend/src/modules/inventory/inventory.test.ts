// =========================================================================
// UNIT TEST: INVENTORY CALCULATIONS & VALIDATORS (PROMPT 6/10)
// =========================================================================

import { Prisma, StockTransactionType } from '@prisma/client';
import { computeNewStockBalance } from './inventory.service';
import { validateCreateInventoryItemInput, validateUpdateInventoryItemInput } from './inventory.validator';

let passed = 0;
let failed = 0;
function assert(cond: boolean, label: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${label}`);
    failed++;
  }
}

console.log('\n🧪 INVENTORY UNIT TESTS');

const rec = computeNewStockBalance(new Prisma.Decimal('5.000'), StockTransactionType.RECEIPT, new Prisma.Decimal('2.500'));
assert(rec.ok && rec.quantityAfter.equals(new Prisma.Decimal('7.500')), 'INV-U1: RECEIPT cộng chính xác Decimal(12,3)');

const iss = computeNewStockBalance(new Prisma.Decimal('5.000'), StockTransactionType.ISSUE, new Prisma.Decimal('4.000'));
assert(iss.ok && iss.quantityAfter.equals(new Prisma.Decimal('1.000')), 'INV-U2: ISSUE trừ chính xác (5 - 4 = 1)');

const issOver = computeNewStockBalance(new Prisma.Decimal('1.000'), StockTransactionType.ISSUE, new Prisma.Decimal('4.000'));
assert(!issOver.ok && issOver.errorCode === 'INSUFFICIENT_STOCK', 'INV-U3: Chặn xuất quá tồn (chống âm kho)');

const ret = computeNewStockBalance(new Prisma.Decimal('1.000'), StockTransactionType.RETURN, new Prisma.Decimal('1.250'));
assert(ret.ok && ret.quantityAfter.equals(new Prisma.Decimal('2.250')), 'INV-U4: RETURN hoàn kho chính xác');

const adjDecBad = computeNewStockBalance(new Prisma.Decimal('2.000'), StockTransactionType.ADJUSTMENT, new Prisma.Decimal('3.000'), 'DECREASE');
assert(!adjDecBad.ok && adjDecBad.errorCode === 'INSUFFICIENT_STOCK', 'INV-U5: Chặn ADJUSTMENT DECREASE gây âm kho');

const adjNoDir = computeNewStockBalance(new Prisma.Decimal('2.000'), StockTransactionType.ADJUSTMENT, new Prisma.Decimal('1.000'));
assert(!adjNoDir.ok && adjNoDir.errorCode === 'INVALID_DIRECTION', 'INV-U6: ADJUSTMENT thiếu direction bị từ chối');

const zeroQty = computeNewStockBalance(new Prisma.Decimal('5.000'), StockTransactionType.RECEIPT, new Prisma.Decimal('0'));
assert(!zeroQty.ok, 'INV-U7: Chặn quantity <= 0');

const badUpd = validateUpdateInventoryItemInput({ quantityOnHand: 999 });
assert(!badUpd.isValid, 'INV-U8: PUT item chặn client sửa trực tiếp quantityOnHand');

const okItem = validateCreateInventoryItemInput({
  sku: 'BLT-M8',
  name: 'Bu lông inox M8',
  category: 'Cơ khí',
  unit: 'cái',
  minimumStock: '10',
  initialQuantity: '50',
});
assert(Boolean(okItem.isValid && okItem.parsed?.initialQuantity.equals(new Prisma.Decimal('50'))), 'INV-U9: Tạo vật tư hợp lệ');

console.log(`\n📊 KẾT QUẢ INVENTORY UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
if (failed > 0) process.exit(1);
