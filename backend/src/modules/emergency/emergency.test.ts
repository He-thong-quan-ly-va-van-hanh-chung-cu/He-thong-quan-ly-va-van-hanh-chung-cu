// =========================================================================
// UNIT TESTS: EMERGENCY SOS & FIRE_ALARM + SLA / QUOTE / PII / RBAC GUARDS
// =========================================================================

import { EmergencyAlertStatus, EmergencyAlertType, Role, StaffDepartment, TicketPriority, TicketStatus } from '@prisma/client';
import {
  canTransitionEmergencyStatus,
  validateResolveEmergencyInput,
  validateTriggerEmergencyInput,
} from './emergency.validator';
import { canUserViewEmergencyAlert, serializeEmergencyForViewer } from './emergency.service';
import { computeSlaDueAt, computeSlaStatus, resolveSlaHoursMap } from '../tickets/tickets.sla';
import { canApproveQuoteMakerChecker, validateQuoteInput } from '../tickets/tickets.quotes.service';
import { NON_OVERRIDABLE_PERMISSIONS } from '../rbac/rbac.catalog';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string) {
  if (cond) {
    passed++;
    console.log(`  ✅ [PASS] ${label}`);
  } else {
    failed++;
    console.error(`  ❌ [FAIL] ${label}`);
  }
}

console.log('\n============================================================');
console.log('UNIT TESTS: Emergency Alerts, SLA, Quotes & Security Guards');
console.log('============================================================\n');

// 1. Emergency validator
assert(validateTriggerEmergencyInput({ type: 'SOS', message: 'Cần hỗ trợ khẩn cấp' }).isValid === true, 'EMR-U01: Chấp nhận SOS hợp lệ');
assert(validateTriggerEmergencyInput({ type: 'FIRE_ALARM', locationNote: 'Tầng 5 hành lang' }).isValid === true, 'EMR-U02: Chấp nhận FIRE_ALARM hợp lệ');
assert(validateTriggerEmergencyInput({ type: 'INVALID' }).isValid === false, 'EMR-U03: Từ chối type không hợp lệ');
assert(validateTriggerEmergencyInput({ type: 'SOS', message: 'a'.repeat(501) }).isValid === false, 'EMR-U04: Từ chối message > 500 ký tự');

// 2. FALSE_ALARM note requirement
assert(validateResolveEmergencyInput({ status: 'FALSE_ALARM', resolutionNote: 'ok' }).isValid === false, 'EMR-U05: Chặn FALSE_ALARM thiếu lý do >= 5 ký tự');
assert(validateResolveEmergencyInput({ status: 'FALSE_ALARM', resolutionNote: 'Kiểm tra xác nhận bấm nhầm' }).isValid === true, 'EMR-U06: Chấp nhận FALSE_ALARM có lý do rõ ràng');
assert(validateResolveEmergencyInput({ status: 'RESOLVED' }).isValid === true, 'EMR-U07: Chấp nhận RESOLVED không bắt buộc note');
assert(validateResolveEmergencyInput({ status: 'ACTIVE' }).isValid === false, 'EMR-U08: Chặn resolve về ACTIVE');

// 3. Emergency state machine
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.ACTIVE, 'ACKNOWLEDGE').allowed === true, 'EMR-U09: ACTIVE -> ACKNOWLEDGED hợp lệ');
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.ACKNOWLEDGED, 'ACKNOWLEDGE').allowed === false, 'EMR-U10: Chặn double acknowledge');
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.ACKNOWLEDGED, 'RESPOND').allowed === true, 'EMR-U11: ACKNOWLEDGED -> RESPONDING hợp lệ');
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.RESPONDING, 'RESOLVE').allowed === true, 'EMR-U12: RESPONDING -> RESOLVED/FALSE_ALARM hợp lệ');
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.RESOLVED, 'RESPOND').allowed === false, 'EMR-U13: Chặn chuyển trạng thái sau RESOLVED');
assert(canTransitionEmergencyStatus(EmergencyAlertStatus.FALSE_ALARM, 'ACKNOWLEDGE').allowed === false, 'EMR-U14: Chặn chuyển trạng thái sau FALSE_ALARM');

// 4. Emergency scope & PII projection
assert(
  canUserViewEmergencyAlert(
    { id: 10, role: Role.STAFF, department: StaffDepartment.TECHNICAL, permissions: ['emergency.view'] },
    { triggeredById: 99, type: EmergencyAlertType.SOS }
  ) === false,
  'EMR-U15: TECHNICAL không xem được SOS'
);
assert(
  canUserViewEmergencyAlert(
    { id: 10, role: Role.STAFF, department: StaffDepartment.TECHNICAL, permissions: ['emergency.view'] },
    { triggeredById: 99, type: EmergencyAlertType.FIRE_ALARM }
  ) === true,
  'EMR-U16: TECHNICAL xem được FIRE_ALARM để phối hợp'
);
assert(
  canUserViewEmergencyAlert(
    { id: 2, role: Role.RESIDENT, permissions: ['emergency.view'] },
    { triggeredById: 99, type: EmergencyAlertType.SOS }
  ) === false,
  'EMR-U17: RESIDENT không xem được cảnh báo của cư dân khác'
);
const serializedForTech = serializeEmergencyForViewer(
  { id: 1, triggeredById: 99, triggeredBy: { id: 99, fullName: 'Resident A', phone: '0909123456' } },
  { id: 10, role: Role.STAFF, department: StaffDepartment.TECHNICAL, permissions: ['emergency.view'] }
);
assert(!('phone' in serializedForTech.triggeredBy), 'EMR-U18: Ẩn SĐT cư dân khỏi TECHNICAL trên cảnh báo FIRE_ALARM');

// 5. SLA helper
const slaMap = resolveSlaHoursMap({ URGENT: 2, HIGH: 12, LOW: 9999 });
assert(slaMap.URGENT === 2 && slaMap.HIGH === 12 && slaMap.LOW === 72, 'SLA-U01: Đọc cấu hình hợp lệ và fallback an toàn khi vượt ngưỡng');
const base = new Date('2026-12-26T10:00:00.000Z');
const due = computeSlaDueAt(base, 4);
assert(computeSlaStatus({ status: TicketStatus.PENDING, createdAt: base, slaDueAt: due }, new Date('2026-12-26T10:30:00.000Z')) === 'ON_TRACK', 'SLA-U02: ON_TRACK khi còn nhiều thời gian');
assert(computeSlaStatus({ status: TicketStatus.PENDING, createdAt: base, slaDueAt: due }, new Date('2026-12-26T13:30:00.000Z')) === 'AT_RISK', 'SLA-U03: AT_RISK khi gần hết hạn');
assert(computeSlaStatus({ status: TicketStatus.PENDING, createdAt: base, slaDueAt: due }, new Date('2026-12-26T15:00:00.000Z')) === 'OVERDUE', 'SLA-U04: OVERDUE khi quá hạn');
assert(computeSlaStatus({ status: TicketStatus.COMPLETED, createdAt: base, slaDueAt: due, completedAt: new Date('2026-12-26T13:00:00.000Z') }) === 'MET', 'SLA-U05: MET khi hoàn thành trước hạn');
assert(computeSlaStatus({ status: TicketStatus.COMPLETED, createdAt: base, slaDueAt: due, completedAt: new Date('2026-12-26T16:00:00.000Z') }) === 'BREACHED', 'SLA-U06: BREACHED khi hoàn thành trễ hạn');
assert(computeSlaStatus({ status: TicketStatus.CANCELLED, createdAt: base, slaDueAt: due }) === 'NONE', 'SLA-U07: CANCELLED không tính SLA overdue');
assert(Boolean(TicketPriority.URGENT), 'SLA-U08: Enum TicketPriority sẵn sàng');

// 6. Quote validation & Maker-Checker
const qOk = validateQuoteInput({
  lines: [
    { description: 'Van khóa đồng 21mm', quantity: '2', unit: 'cái', unitPrice: '125000.50' },
    { description: 'Công thay thế', quantity: 1, unit: 'lần', unitPrice: 200000 },
  ],
  totalAmount: 1, // Cố tình gửi sai từ client -> server phải bỏ qua và tự tính!
});
assert(qOk.isValid === true && qOk.totalAmount?.toFixed(2) === '450001.00', 'QUOTE-U01: Tính tổng Decimal chính xác và bỏ qua totalAmount giả từ client');
assert(validateQuoteInput({ lines: [{ description: 'Test', quantity: 0, unit: 'cái', unitPrice: 1000 }] }).isValid === false, 'QUOTE-U02: Chặn quantity <= 0');
assert(validateQuoteInput({ lines: [{ description: 'Test', quantity: 1, unit: 'cái', unitPrice: -10 }] }).isValid === false, 'QUOTE-U03: Chặn unitPrice âm');
assert(canApproveQuoteMakerChecker(5, 5) === false, 'QUOTE-U04: Maker-Checker chặn tự duyệt');
assert(canApproveQuoteMakerChecker(5, 6) === true, 'QUOTE-U05: Maker-Checker cho phép người khác duyệt');
assert(NON_OVERRIDABLE_PERMISSIONS.has('users.manage_permissions'), 'RBAC-U01: Chặn cấp users.manage_permissions qua override');

console.log(`\nEmergency/SLA/Quote Unit Tests: ${passed} PASS | ${failed} FAIL`);
if (failed > 0) process.exit(1);
