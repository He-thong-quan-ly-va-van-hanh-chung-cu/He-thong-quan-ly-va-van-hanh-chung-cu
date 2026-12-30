// =========================================================================
// UNIT TEST SUITE: APARTMENTS, HOUSEHOLDS, VEHICLES, PARKING & DOCUMENTS (PROMPT 5/10)
// Chạy bằng: npx ts-node src/test/suites/apartments-lifecycle.test.ts
// =========================================================================

import {
  FeeRateBasis,
  InvoiceLineCategory,
  Prisma,
  RoomStatus,
  RoomType,
  VehicleStatus,
  VehicleType,
} from '@prisma/client';
import {
  validateArchiveRoomInput,
  validateCreateRoomInput,
  validateRoomsQuery,
} from '../../modules/rooms/rooms.validator';
import { validateCreateResidentInput, validateResidentsQuery } from '../../modules/users/users.validator';
import {
  isDocumentAccessibleToResident,
  isDocumentEffectiveAt,
} from '../../modules/documents/documents.policy';
import {
  validateCreateHouseholdMemberInput,
  validateUpdateHouseholdMemberInput,
} from '../../modules/households/households.validator';
import {
  normalizeLicensePlate,
  validateCreateVehicleInput,
} from '../../modules/vehicles/vehicles.validator';
import {
  validateCreateDocumentInput,
  validateUpdateDocumentInput,
} from '../../modules/documents/documents.validator';
import {
  buildRoomBatchPlan,
  computeBillableVehiclesForPeriod,
} from '../../modules/invoices/invoices.parking.service';
import { validateSignatureRequest } from '../../modules/media/media.validator';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

console.log('\n======================================================');
console.log('🧪 UNIT TEST: PROMPT 5 APARTMENTS LIFECYCLE & PARKING');
console.log('======================================================\n');

// 1. Room Validators
console.log('1. Room Type & Archive Validators:');
const validRoom = validateCreateRoomInput({ roomNumber: 'A-1201', floor: 12, area: 82.5, type: 'THREE_BEDROOM', status: 'VACANT' });
assert(validRoom.isValid && validRoom.parsed?.type === RoomType.THREE_BEDROOM, 'ROOM-U1: Hợp lệ tạo phòng THREE_BEDROOM VACANT');
const badRoomStatus = validateCreateRoomInput({ roomNumber: 'A-1202', floor: 12, area: 60, status: 'OCCUPIED' });
assert(!badRoomStatus.isValid, 'ROOM-U2: Chặn khởi tạo phòng OCCUPIED khi chưa có cư dân');
const badRoomType = validateCreateRoomInput({ roomNumber: 'A-1203', floor: 12, area: 60, type: 'CASTLE' });
assert(!badRoomType.isValid, 'ROOM-U3: Chặn loại phòng không hợp lệ');
const queryArchived = validateRoomsQuery({ type: 'STUDIO', isArchived: 'true', includeArchived: 'true' });
assert(queryArchived.isValid && queryArchived.parsed?.isArchived === true && queryArchived.parsed?.type === RoomType.STUDIO, 'ROOM-U4: Query lọc type & isArchived hợp lệ');
assert(!validateArchiveRoomInput({ reason: 'abc' }).isValid, 'ROOM-U5: Chặn lý do archive quá ngắn (<5 ký tự)');
assert(validateArchiveRoomInput({ reason: 'Cải tạo toàn bộ tầng kỹ thuật' }).isValid, 'ROOM-U6: Chấp nhận lý do archive hợp lệ');

// 2. Resident Validators (isApproved bypass + isActive query)
console.log('\n2. Resident Approval Guard & Query Filter:');
const createResBypass = validateCreateResidentInput({
  username: 'res_p5_bypass',
  password: 'Password@123',
  fullName: 'Cư dân test',
  roomId: 1,
  isApproved: true,
});
assert(!createResBypass.isValid, 'RES-U1: Chặn residents.create tự đặt isApproved=true');
const resQuery = validateResidentsQuery({ isActive: 'false', isApproved: 'true' });
assert(resQuery.isValid && resQuery.parsed?.isActive === false && resQuery.parsed?.isApproved === true, 'RES-U2: validateResidentsQuery hỗ trợ isActive boolean');
assert(!validateResidentsQuery({ isActive: 'maybe' }).isValid, 'RES-U3: Chặn giá trị isActive không phải boolean');

// 3. Household Validators
console.log('\n3. Household Validators:');
const hmOk = validateCreateHouseholdMemberInput({ fullName: 'Nguyễn Thị B', relationship: 'SPOUSE', memberType: 'PERMANENT', phone: '0901234567' });
assert(hmOk.isValid && hmOk.parsed?.relationship === 'SPOUSE', 'HM-U1: Đăng ký thành viên hộ hợp lệ');
assert(!validateCreateHouseholdMemberInput({ fullName: 'A', relationship: 'SPOUSE' }).isValid, 'HM-U2: Chặn tên quá ngắn');
assert(!validateUpdateHouseholdMemberInput({}).isValid, 'HM-U3: Chặn update payload rỗng');

// 4. Vehicle Plate Normalization
console.log('\n4. Vehicle Plate Normalization:');
const p1 = normalizeLicensePlate(' 30a-123.45 ');
const p2 = normalizeLicensePlate('30A 12345');
assert(p1.isValid && p2.isValid && p1.normalizedPlate === '30A12345' && p1.normalizedPlate === p2.normalizedPlate, 'VEH-U1: Chuẩn hóa biển số đồng nhất qua dấu phân cách');
assert(!normalizeLicensePlate('30A-Đ!123').isValid, 'VEH-U2: Chặn biển số chứa ký tự không hợp lệ');
assert(!normalizeLicensePlate('AB1').isValid, 'VEH-U3: Chặn biển số quá ngắn (<4 ký tự)');
const vIn = validateCreateVehicleInput({ licensePlate: '51g-999.88', vehicleType: 'CAR', brand: 'Toyota' });
assert(vIn.isValid && vIn.parsed?.normalizedPlate === '51G99988' && vIn.parsed?.vehicleType === VehicleType.CAR, 'VEH-U4: Validate đăng ký xe ô tô hợp lệ');

// 5. Building Document & Media Validators
console.log('\n5. Building Document & Media Purpose Validators:');
assert(!validateCreateDocumentInput({ title: 'Nội quy', visibility: 'RESIDENTS' }).isValid, 'DOC-U1: Chặn tài liệu thiếu cả content và mediaAssetId');
assert(
  validateCreateDocumentInput({
    title: 'Nội quy tòa nhà 2027',
    category: 'REGULATIONS',
    visibility: 'RESIDENTS',
    content: 'Nội dung nội quy chi tiết...',
  }).isValid,
  'DOC-U2: Chấp nhận tài liệu chỉ có content'
);
assert(
  !validateCreateDocumentInput({
    title: 'Tài liệu sai ngày',
    content: 'ABC',
    effectiveFrom: '2027-06-01',
    effectiveTo: '2027-05-01',
  }).isValid,
  'DOC-U3: Chặn effectiveTo < effectiveFrom'
);
assert(!validateUpdateDocumentInput({}).isValid, 'DOC-U4: Chặn update tài liệu rỗng');
const sigPdf = validateSignatureRequest({ purpose: 'documents', resourceType: 'raw' });
assert(sigPdf.isValid && sigPdf.data?.resourceType === 'raw', 'MED-U1: Cho phép resourceType=raw cho purpose=documents');
assert(!validateSignatureRequest({ purpose: 'tickets', resourceType: 'raw' }).isValid, 'MED-U2: Chặn resourceType=raw cho purpose=tickets');
assert(!validateSignatureRequest({ purpose: 'documents', resourceType: 'video' }).isValid, 'MED-U3: Chặn video cho purpose=documents');

// 6. Parking Fee Calculation (Whole-period, Decimal, SnapshotMeta, No Full Plates)
console.log('\n6. Parking Fee Calculation & Archived Room Billing Guard:');
const start = new Date('2029-06-01T00:00:00.000Z');
const end = new Date('2029-06-30T23:59:59.999Z');
const sampleVehicles = [
  { id: 1, vehicleType: 'MOTORBIKE', status: VehicleStatus.APPROVED, approvedAt: new Date('2029-05-10T00:00:00Z'), effectiveFrom: new Date('2029-05-10T00:00:00Z'), revokedAt: null },
  { id: 2, vehicleType: 'CAR', status: VehicleStatus.REVOKED, approvedAt: new Date('2029-01-01T00:00:00Z'), effectiveFrom: new Date('2029-01-01T00:00:00Z'), revokedAt: new Date('2029-06-15T00:00:00Z') }, // Revoked mid-period -> billed whole period
  { id: 3, vehicleType: 'MOTORBIKE', status: VehicleStatus.REVOKED, approvedAt: new Date('2029-01-01T00:00:00Z'), effectiveFrom: new Date('2029-01-01T00:00:00Z'), revokedAt: new Date('2029-05-31T23:59:59Z') }, // Revoked before period -> excluded
  { id: 4, vehicleType: 'CAR', status: VehicleStatus.PENDING_APPROVAL, approvedAt: null, effectiveFrom: null, revokedAt: null }, // Pending -> excluded
  { id: 5, vehicleType: 'ELECTRIC_VEHICLE', status: VehicleStatus.REJECTED, approvedAt: null, effectiveFrom: null, revokedAt: null }, // Rejected -> excluded
  { id: 6, vehicleType: 'CAR', status: VehicleStatus.APPROVED, approvedAt: new Date('2029-07-02T00:00:00Z'), effectiveFrom: new Date('2029-07-02T00:00:00Z'), revokedAt: null }, // Starts next period -> excluded
];

const billable = computeBillableVehiclesForPeriod(sampleVehicles, start, end);
assert(
  billable.vehicleCount === 2 &&
    billable.vehicleIds.join(',') === '1,2' &&
    billable.vehicleTypesBreakdown.MOTORBIKE === 1 &&
    billable.vehicleTypesBreakdown.CAR === 1,
  'PRK-U1: Tính đúng 2 xe (gồm xe revoke giữa kỳ, loại pending/rejected/revoked trước kỳ/future)'
);

const parkingTariff = {
  id: 77,
  name: 'Phí gửi xe tiêu chuẩn',
  category: InvoiceLineCategory.PARKING,
  rateBasis: FeeRateBasis.PER_VEHICLE,
  unit: 'xe/tháng',
  unitPrice: new Prisma.Decimal('150000.00'),
};

const planActive = buildRoomBatchPlan({
  room: { id: 10, roomNumber: '101', area: 80, status: RoomStatus.OCCUPIED, isArchived: false },
  month: '2029-06',
  periodStart: start,
  periodEnd: end,
  tariffs: [parkingTariff],
  alreadyBilled: false,
  allowNonOccupied: false,
  roomReadings: [],
  roomVehicles: sampleVehicles,
});
assert(
  planActive.eligible &&
    planActive.parkingFee === '300000.00' &&
    planActive.vehicleCount === 2 &&
    planActive.lines[0]?.snapshotMeta !== undefined &&
    !JSON.stringify(planActive.lines[0].snapshotMeta).includes('30A'),
  'PRK-U2: buildRoomBatchPlan tính PER_VEHICLE Decimal chính xác (300000.00) & lưu snapshotMeta không lộ biển số'
);

const planArchived = buildRoomBatchPlan({
  room: { id: 11, roomNumber: '999', area: 80, status: RoomStatus.VACANT, isArchived: true },
  month: '2029-06',
  periodStart: start,
  periodEnd: end,
  tariffs: [parkingTariff],
  alreadyBilled: false,
  allowNonOccupied: true, // Even when enabled, archived room MUST be excluded!
  roomReadings: [],
  roomVehicles: sampleVehicles,
});
assert(!planArchived.eligible && planArchived.reason === 'ROOM_ARCHIVED', 'PRK-U3: Phòng archived luôn bị bỏ qua dù allowBillingNonOccupiedRooms=true');

// 5. Phase 0B: BuildingDocument Effective Date Policy (UTC inclusive)
const docNow = new Date('2026-12-27T00:00:00.000Z');
const futureDate = new Date('2026-12-28T00:00:00.000Z');
const pastDate = new Date('2026-12-26T23:59:59.000Z');
const earlierDate = new Date('2026-12-01T00:00:00.000Z');

assert(
  !isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: futureDate, effectiveTo: null }, docNow),
  'DOC-P0-1: Chưa đến effectiveFrom bị từ chối với RESIDENT'
);
assert(
  isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: earlierDate, effectiveTo: futureDate }, docNow),
  'DOC-P0-2: Trong khoảng effectiveFrom..effectiveTo được phép với RESIDENT'
);
assert(
  !isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: earlierDate, effectiveTo: pastDate }, docNow),
  'DOC-P0-3: Quá effectiveTo bị từ chối với RESIDENT'
);
assert(
  isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: null, effectiveTo: futureDate }, docNow),
  'DOC-P0-4: effectiveFrom=null không giới hạn ngày bắt đầu'
);
assert(
  isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: earlierDate, effectiveTo: null }, docNow),
  'DOC-P0-5: effectiveTo=null không giới hạn ngày kết thúc'
);
assert(
  !isDocumentAccessibleToResident({ category: 'INTERNAL_SOP', visibility: 'STAFF_ONLY', status: 'PUBLISHED', effectiveFrom: null, effectiveTo: null }, docNow),
  'DOC-P0-6: STAFF_ONLY luôn bị chặn với RESIDENT'
);
assert(
  !isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'DRAFT', effectiveFrom: null, effectiveTo: null }, docNow) &&
    !isDocumentAccessibleToResident({ category: 'REGULATIONS', visibility: 'RESIDENTS', status: 'ARCHIVED', effectiveFrom: null, effectiveTo: null }, docNow),
  'DOC-P0-7: DRAFT và ARCHIVED luôn bị chặn với RESIDENT'
);
assert(
  !isDocumentAccessibleToResident({ category: 'INTERNAL_SOP', visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: null, effectiveTo: null }, docNow) &&
    !isDocumentAccessibleToResident({ visibility: 'RESIDENTS', status: 'PUBLISHED', effectiveFrom: null, effectiveTo: null }, docNow),
  'DOC-P0-9: INTERNAL_SOP hoặc thiếu category luôn bị chặn khỏi RESIDENT (fail-closed)'
);
assert(
  isDocumentEffectiveAt({ effectiveFrom: docNow, effectiveTo: docNow }, docNow),
  'DOC-P0-8: Biên UTC inclusive cho phép khi now === effectiveFrom === effectiveTo'
);

console.log(`\n📊 KẾT QUẢ APARTMENTS LIFECYCLE UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
if (failed > 0) process.exit(1);
