// =========================================================================
// UNIT TEST: PREVENTIVE MAINTENANCE SCHEDULER & VALIDATORS (PROMPT 6/10)
// =========================================================================

import { MaintenanceFrequency, MaintenanceRunStatus, Role, StaffDepartment, WorkOrderStatus } from '@prisma/client';
import { buildWorkOrderNumber, computeNextRunAt } from './maintenance.scheduler';
import {
  assertTechnicalAssignee,
  canTransitionMaintenanceRunStatus,
  canTransitionWorkOrderStatus,
  validateCreatePlanInput,
  validateUpdatePlanInput,
} from './maintenance.validator';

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

console.log('\n🧪 PREVENTIVE MAINTENANCE UNIT TESTS');

// Asia/Ho_Chi_Minh = UTC+7
const base = new Date('2026-01-31T02:00:00.000Z'); // 2026-01-31 09:00 ICT
assert(
  computeNextRunAt(base, MaintenanceFrequency.DAILY, 3, 'Asia/Ho_Chi_Minh').toISOString() === '2026-02-03T02:00:00.000Z',
  'PM-U1: DAILY +3 ngày chính xác'
);
assert(
  computeNextRunAt(base, MaintenanceFrequency.WEEKLY, 2, 'Asia/Ho_Chi_Minh').toISOString() === '2026-02-14T02:00:00.000Z',
  'PM-U2: WEEKLY +2 tuần chính xác'
);
// Jan 31 + 1 month in non-leap year 2026 => Feb 28 09:00 ICT (02:00 UTC)
assert(
  computeNextRunAt(base, MaintenanceFrequency.MONTHLY, 1, 'Asia/Ho_Chi_Minh').toISOString() === '2026-02-28T02:00:00.000Z',
  'PM-U3: MONTHLY clamp cuối tháng (31/01 -> 28/02)'
);
// Leap year 2024-02-29 + 1 year => 2025-02-28
assert(
  computeNextRunAt(new Date('2024-02-29T02:00:00.000Z'), MaintenanceFrequency.YEARLY, 1, 'Asia/Ho_Chi_Minh').toISOString() ===
    '2025-02-28T02:00:00.000Z',
  'PM-U4: YEARLY clamp năm nhuận (29/02 -> 28/02)'
);
assert(
  computeNextRunAt(new Date('2026-01-15T02:00:00.000Z'), MaintenanceFrequency.QUARTERLY, 1, 'Asia/Ho_Chi_Minh').toISOString() ===
    '2026-04-15T02:00:00.000Z',
  'PM-U5: QUARTERLY +3 tháng chính xác'
);
// Midnight rollover ICT boundary: 2026-01-31 18:00 UTC = 2026-02-01 01:00 ICT
const ictBoundary = new Date('2026-01-31T18:00:00.000Z');
assert(
  computeNextRunAt(ictBoundary, MaintenanceFrequency.MONTHLY, 1, 'Asia/Ho_Chi_Minh').toISOString() === '2026-02-28T18:00:00.000Z',
  'PM-U6: Timezone boundary ICT (01/02 ICT + 1 tháng = 01/03 ICT)'
);

const woNum = buildWorkOrderNumber(12, base);
assert(woNum.startsWith('WO-PM-12-20260131-'), 'PM-U7: buildWorkOrderNumber sinh mã chuẩn duy nhất');

const validPlan = validateCreatePlanInput({
  assetId: 1,
  name: 'Bảo trì máy phát điện định kỳ',
  frequency: 'MONTHLY',
  intervalValue: 1,
  startDate: '2026-06-01T02:00:00.000Z',
});
assert(validPlan.isValid, 'PM-U8: validateCreatePlanInput chấp nhận plan hợp lệ');

const badDates = validateCreatePlanInput({
  assetId: 1,
  name: 'Bad dates',
  frequency: 'MONTHLY',
  startDate: '2026-06-10T00:00:00.000Z',
  endDate: '2026-06-01T00:00:00.000Z',
});
assert(!badDates.isValid, 'PM-U9: Chặn endDate < startDate');

const badUpdate = validateUpdatePlanInput({});
assert(!badUpdate.isValid, 'PM-U10: Chặn update plan rỗng');

// Fix 4: assertTechnicalAssignee (TECHNICAL active only)
let techOk = false;
try {
  const res = assertTechnicalAssignee({ id: 1, role: Role.STAFF, isActive: true, department: StaffDepartment.TECHNICAL }, StaffDepartment.TECHNICAL);
  techOk = res.department === StaffDepartment.TECHNICAL;
} catch {
  techOk = false;
}
assert(techOk, 'PM-U11: assertTechnicalAssignee accepts active STAFF/TECHNICAL');

for (const badUser of [
  { id: 2, role: Role.STAFF, isActive: true, department: StaffDepartment.RECEPTION },
  { id: 3, role: Role.STAFF, isActive: true, department: StaffDepartment.SECURITY },
  { id: 4, role: Role.STAFF, isActive: true, department: StaffDepartment.ACCOUNTING },
  { id: 5, role: Role.STAFF, isActive: true, department: StaffDepartment.OPERATIONS },
  { id: 6, role: Role.STAFF, isActive: true, department: StaffDepartment.UNASSIGNED },
  { id: 7, role: Role.STAFF, isActive: false, department: StaffDepartment.TECHNICAL },
  { id: 8, role: Role.ADMIN, isActive: true, department: null },
]) {
  let threw = false;
  try {
    assertTechnicalAssignee(badUser);
  } catch (e: any) {
    threw = e?.message === 'INVALID_ASSIGNEE';
  }
  assert(threw, `PM-U12: assertTechnicalAssignee rejects role=${badUser.role} dept=${badUser.department} active=${badUser.isActive}`);
}

let deptMismatchThrew = false;
try {
  assertTechnicalAssignee({ id: 1, role: Role.STAFF, isActive: true, department: StaffDepartment.TECHNICAL }, StaffDepartment.OPERATIONS);
} catch (e: any) {
  deptMismatchThrew = e?.message === 'DEPARTMENT_MISMATCH';
}
assert(deptMismatchThrew, 'PM-U13: assertTechnicalAssignee rejects mismatched expectedDepartment');

// Fix 3: WorkOrder & MaintenanceRun state transition matrices
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.OPEN, { hasAssignee: true, canAssign: true }).allowed === false,
  'PM-U14: WorkOrder IN_PROGRESS -> OPEN forbidden'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.ASSIGNED, { hasAssignee: true, canAssign: true }).allowed === false,
  'PM-U15: WorkOrder IN_PROGRESS -> ASSIGNED forbidden'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.IN_PROGRESS, WorkOrderStatus.FAILED, { hasAssignee: true, canAssign: false }).allowed === true,
  'PM-U16: WorkOrder IN_PROGRESS -> FAILED allowed'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.FAILED, WorkOrderStatus.COMPLETED, { hasAssignee: true, canAssign: true }).allowed === false,
  'PM-U17: WorkOrder FAILED -> COMPLETED directly forbidden'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.FAILED, WorkOrderStatus.ASSIGNED, { hasAssignee: true, canAssign: true }).allowed === true,
  'PM-U18: WorkOrder FAILED -> ASSIGNED retry allowed when assignee present'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.FAILED, WorkOrderStatus.OPEN, { hasAssignee: true, canAssign: false }).allowed === false &&
    canTransitionWorkOrderStatus(WorkOrderStatus.FAILED, WorkOrderStatus.OPEN, { hasAssignee: true, canAssign: true }).allowed === true,
  'PM-U19: WorkOrder FAILED -> OPEN requires maintenance.assign'
);
assert(
  canTransitionWorkOrderStatus(WorkOrderStatus.COMPLETED, WorkOrderStatus.IN_PROGRESS, { hasAssignee: true, canAssign: true }).allowed === false &&
    canTransitionWorkOrderStatus(WorkOrderStatus.OPEN, WorkOrderStatus.IN_PROGRESS, { hasAssignee: false, canAssign: true }).allowed === false,
  'PM-U20: WorkOrder COMPLETED is terminal and OPEN cannot jump to IN_PROGRESS'
);
assert(
  canTransitionMaintenanceRunStatus(MaintenanceRunStatus.PENDING, MaintenanceRunStatus.FAILED) === true &&
    canTransitionMaintenanceRunStatus(MaintenanceRunStatus.FAILED, MaintenanceRunStatus.COMPLETED) === false &&
    canTransitionMaintenanceRunStatus(MaintenanceRunStatus.FAILED, MaintenanceRunStatus.IN_PROGRESS) === false,
  'PM-U21: MaintenanceRun transitions treat FAILED as terminal for direct run endpoints'
);

console.log(`\n📊 KẾT QUẢ MAINTENANCE UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
if (failed > 0) process.exit(1);
