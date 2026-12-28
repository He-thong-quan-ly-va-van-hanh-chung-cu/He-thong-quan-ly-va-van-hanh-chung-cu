// =========================================================================
// UNIT TEST: VENDORS, TAX CODE, CONTRACTS & EXPIRY REMINDERS (PROMPT 6/10)
// =========================================================================

import { ContractReminderType, ContractStatus } from '@prisma/client';
import { normalizeTaxCode, validateCreateVendorInput } from './vendors.validator';
import { validateCreateContractInput } from '../contracts/contracts.validator';
import { evaluateContractExpiry } from '../contracts/contracts.reminders.service';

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

console.log('\n🧪 VENDORS & CONTRACTS UNIT TESTS');

const tax = normalizeTaxCode('010-1234 567');
assert(tax.isValid && tax.normalizedTaxCode === '0101234567', 'VND-U1: Chuẩn hóa MST giữ nguyên số 0 đầu');

const badTax = normalizeTaxCode('12345');
assert(!badTax.isValid, 'VND-U2: Chặn MST quá ngắn');

const okVendor = validateCreateVendorInput({
  vendorCode: 'NCC-TEST-01',
  legalName: 'Công ty Dịch vụ Giả lập Test',
  taxCode: '0301234567-001',
  serviceCategories: ['Thang máy', 'thang máy', 'Điện'],
});
assert(okVendor.isValid && okVendor.parsed?.serviceCategories.length === 2, 'VND-U3: Tạo vendor hợp lệ & loại trùng categories');

const okContract = validateCreateContractInput({
  contractNumber: 'HD-2026/001',
  vendorId: 1,
  name: 'Hợp đồng bảo trì thang máy 2026',
  contractType: 'MAINTENANCE',
  startDate: '2026-01-01T00:00:00.000Z',
  endDate: '2026-12-31T23:59:59.000Z',
  contractValue: '120000000.00',
});
assert(okContract.isValid, 'CTR-U1: Hợp đồng hợp lệ');

const badDates = validateCreateContractInput({
  contractNumber: 'HD-BAD',
  vendorId: 1,
  name: 'Hợp đồng sai ngày',
  contractType: 'MAINTENANCE',
  startDate: '2026-12-31T00:00:00.000Z',
  endDate: '2026-01-01T00:00:00.000Z',
  contractValue: '1000',
});
assert(!badDates.isValid, 'CTR-U2: Chặn endDate < startDate');

const now = new Date('2026-06-01T00:00:00.000Z');
assert(
  evaluateContractExpiry({ status: ContractStatus.ACTIVE, endDate: new Date('2026-07-20T00:00:00.000Z') }, now).reminderType === ContractReminderType.BEFORE_60_DAYS,
  'CTR-U3: Cảnh báo đúng mốc 60 ngày'
);
assert(
  evaluateContractExpiry({ status: ContractStatus.ACTIVE, endDate: new Date('2026-06-20T00:00:00.000Z') }, now).reminderType === ContractReminderType.BEFORE_30_DAYS,
  'CTR-U4: Cảnh báo đúng mốc 30 ngày'
);
const expDec = evaluateContractExpiry({ status: ContractStatus.ACTIVE, endDate: new Date('2026-05-20T00:00:00.000Z') }, now);
assert(expDec.reminderType === ContractReminderType.EXPIRED && expDec.shouldMarkExpired, 'CTR-U5: Nhận diện EXPIRED và yêu cầu cập nhật trạng thái');
assert(
  evaluateContractExpiry({ status: ContractStatus.TERMINATED, endDate: new Date('2026-06-10T00:00:00.000Z') }, now).reminderType === null,
  'CTR-U6: Không gửi cảnh báo cho hợp đồng TERMINATED'
);

console.log(`\n📊 KẾT QUẢ VENDORS & CONTRACTS UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
if (failed > 0) process.exit(1);
