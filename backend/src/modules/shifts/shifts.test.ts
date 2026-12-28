import assert from 'assert';
import { ShiftAssignmentStatus, ShiftScheduleStatus, StaffDepartment } from '@prisma/client';
import {
  canCheckInAssignment,
  canCheckOutAssignment,
  doShiftsOverlap,
  validateAssignStaffInput,
  validateCreateShiftInput,
  validateHandoverInput,
} from './shifts.validator';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  console.log(`  ✅ [PASS] ${name}`);
  passed++;
};

console.log('\n🧪 SHIFTS UNIT TESTS:');
test('Cross-midnight shift overlap detection', () => {
  const s1Start = new Date('2026-12-30T15:00:00Z'); // 22:00 VN
  const s1End = new Date('2026-12-30T23:00:00Z');   // 06:00 next day VN
  const s2Start = new Date('2026-12-30T22:00:00Z');
  const s2End = new Date('2026-12-31T06:00:00Z');
  const s3Start = new Date('2026-12-30T23:00:00Z'); // adjacent, no overlap
  const s3End = new Date('2026-12-31T07:00:00Z');
  assert.strictEqual(doShiftsOverlap(s1Start, s1End, s2Start, s2End), true);
  assert.strictEqual(doShiftsOverlap(s1Start, s1End, s3Start, s3End), false);
});

test('Shift creation validation rejects endsAt <= startsAt and > 24h', () => {
  assert.strictEqual(
    validateCreateShiftInput({ shiftCode: 'CA-1', title: 'Ca dem', department: StaffDepartment.SECURITY, startsAt: '2026-12-30T10:00:00Z', endsAt: '2026-12-30T10:00:00Z' }).isValid,
    false
  );
  assert.strictEqual(
    validateCreateShiftInput({ shiftCode: 'CA-1', title: 'Ca dai', department: StaffDepartment.SECURITY, startsAt: '2026-12-30T00:00:00Z', endsAt: '2026-12-31T02:00:00Z' }).isValid,
    false
  );
  assert.strictEqual(
    validateCreateShiftInput({ shiftCode: 'CA-DEM-1', title: 'Ca dem an ninh', department: StaffDepartment.SECURITY, startsAt: '2026-12-30T15:00:00Z', endsAt: '2026-12-30T23:00:00Z' }).isValid,
    true
  );
});

test('Reject UNASSIGNED department shift creation', () => {
  assert.strictEqual(
    validateCreateShiftInput({ shiftCode: 'CA-X', title: 'Bad dept', department: StaffDepartment.UNASSIGNED, startsAt: '2026-12-30T01:00:00Z', endsAt: '2026-12-30T09:00:00Z' }).isValid,
    false
  );
});

test('Check-in / check-out state guards', () => {
  assert.strictEqual(canCheckInAssignment(ShiftScheduleStatus.PLANNED, ShiftAssignmentStatus.ASSIGNED), true);
  assert.strictEqual(canCheckInAssignment(ShiftScheduleStatus.COMPLETED, ShiftAssignmentStatus.ASSIGNED), false);
  assert.strictEqual(canCheckInAssignment(ShiftScheduleStatus.CANCELLED, ShiftAssignmentStatus.ASSIGNED), false);
  assert.strictEqual(canCheckOutAssignment(ShiftScheduleStatus.IN_PROGRESS, ShiftAssignmentStatus.ASSIGNED, null), false);
  assert.strictEqual(canCheckOutAssignment(ShiftScheduleStatus.IN_PROGRESS, ShiftAssignmentStatus.CHECKED_IN, new Date()), true);
  assert.strictEqual(canCheckOutAssignment(ShiftScheduleStatus.IN_PROGRESS, ShiftAssignmentStatus.CHECKED_OUT, new Date()), false);
});

test('Assign input sorts userIds ascending for deadlock-free locking', () => {
  const res = validateAssignStaffInput({ userIds: [9, 2, 5, 2] });
  assert.strictEqual(res.isValid, true);
  assert.deepStrictEqual(res.parsed?.userIds, [2, 5, 9]);
});

test('Handover validation requires recipientId and summary >= 5 chars', () => {
  assert.strictEqual(validateHandoverInput({ recipientId: 0, summary: 'Bàn giao ok' }).isValid, false);
  assert.strictEqual(validateHandoverInput({ recipientId: 3, summary: 'ok' }).isValid, false);
  assert.strictEqual(validateHandoverInput({ recipientId: 3, summary: 'Đã kiểm tra đầy đủ các tầng' }).isValid, true);
});

console.log(`📊 SHIFTS UNIT TESTS: ${passed}/6 PASS\n`);
