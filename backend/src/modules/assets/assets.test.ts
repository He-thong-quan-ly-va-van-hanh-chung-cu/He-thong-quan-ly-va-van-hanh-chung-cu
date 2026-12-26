// =========================================================================
// UNIT TEST: ASSET MANAGEMENT VALIDATORS (PROMPT 6/10)
// =========================================================================

import { AssetCategory, AssetLocationType, AssetStatus } from '@prisma/client';
import { validateCreateAssetInput, validateUpdateAssetInput } from './assets.validator';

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

console.log('\n🧪 ASSET MANAGEMENT UNIT TESTS');

const okCommon = validateCreateAssetInput({
  assetCode: 'ELV-01',
  name: 'Thang máy Schindler A1',
  category: AssetCategory.ELEVATOR,
  locationType: AssetLocationType.COMMON_AREA,
  locationDescription: 'Sảnh tầng 1 - Block A',
  purchasePrice: '1500000000.00',
});
assert(okCommon.isValid && okCommon.parsed?.roomId === null, 'AST-U1: COMMON_AREA asset hợp lệ');

const okApt = validateCreateAssetInput({
  assetCode: 'AC-101',
  name: 'Điều hòa Daikin phòng 101',
  category: AssetCategory.HVAC,
  locationType: AssetLocationType.APARTMENT,
  roomId: 101,
});
assert(okApt.isValid && okApt.parsed?.locationDescription === null, 'AST-U2: APARTMENT asset hợp lệ');

const conflictLoc = validateCreateAssetInput({
  assetCode: 'BAD-01',
  name: 'Tài sản vị trí mâu thuẫn',
  locationType: AssetLocationType.APARTMENT,
  roomId: 101,
  locationDescription: 'Sảnh tầng 1',
});
assert(!conflictLoc.isValid, 'AST-U3: Chặn khai báo đồng thời roomId và locationDescription');

const commonNoDesc = validateCreateAssetInput({
  assetCode: 'BAD-02',
  name: 'Tài sản chung thiếu mô tả',
  locationType: AssetLocationType.COMMON_AREA,
});
assert(!commonNoDesc.isValid, 'AST-U4: COMMON_AREA thiếu locationDescription bị từ chối');

const retiredCreate = validateCreateAssetInput({
  assetCode: 'BAD-03',
  name: 'Tạo trực tiếp RETIRED',
  locationType: AssetLocationType.COMMON_AREA,
  locationDescription: 'Kho B1',
  status: AssetStatus.RETIRED,
});
assert(!retiredCreate.isValid, 'AST-U5: Chặn tạo mới tài sản trực tiếp trạng thái RETIRED');

const negPrice = validateCreateAssetInput({
  assetCode: 'BAD-04',
  name: 'Giá âm',
  locationType: AssetLocationType.COMMON_AREA,
  locationDescription: 'Kho B1',
  purchasePrice: '-100',
});
assert(!negPrice.isValid, 'AST-U6: Chặn purchasePrice âm');

const updRetired = validateUpdateAssetInput({ status: AssetStatus.RETIRED });
assert(!updRetired.isValid, 'AST-U7: PUT không cho đổi trực tiếp sang RETIRED');

console.log(`\n📊 KẾT QUẢ ASSETS UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
if (failed > 0) process.exit(1);
