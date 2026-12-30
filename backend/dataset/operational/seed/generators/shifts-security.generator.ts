// =========================================================================
// BỘ SINH & KIỂM ĐỊNH DỮ LIỆU GIẢ LẬP CA TRỰC, CHECKLIST, KHÁCH & AN NINH (PROMPT 7/10)
// Deterministic, KHÔNG PII thật, KHÔNG SĐT thật, KHÔNG ca chồng nhau,
// KHÔNG checklist thiếu mục bắt buộc, KHÔNG Visitor phòng archived.
// =========================================================================

import {
  ChecklistItemResult,
  ChecklistRunStatus,
  ChecklistTemplateStatus,
  MaintenanceFrequency,
  SecurityLogEventType,
  SecurityLogSeverity,
  ShiftAssignmentStatus,
  ShiftScheduleStatus,
  StaffDepartment,
  VisitorStatus,
} from '@prisma/client';
import { doShiftsOverlap } from '../../../../src/modules/shifts/shifts.validator';
import { evaluateRunSubmitEligibility } from '../../../../src/modules/checklists/checklists.validator';

export interface GeneratedOperationsP7Dataset {
  shiftSchedules: Array<{
    id: number;
    shiftCode: string;
    title: string;
    department: StaffDepartment;
    shiftDate: Date;
    startsAt: Date;
    endsAt: Date;
    status: ShiftScheduleStatus;
    createdById: number;
  }>;
  shiftAssignments: Array<{
    id: number;
    shiftScheduleId: number;
    userId: number;
    assignedRole: string;
    status: ShiftAssignmentStatus;
    checkedInAt: Date | null;
    checkedOutAt: Date | null;
    isUserActive: boolean;
    userDepartment: StaffDepartment;
  }>;
  checklistTemplates: Array<{
    id: number;
    templateCode: string;
    version: number;
    name: string;
    category: string;
    department: StaffDepartment;
    frequency: MaintenanceFrequency;
    status: ChecklistTemplateStatus;
    publishedAt: Date | null;
    createdById: number;
  }>;
  checklistTemplateItems: Array<{
    id: number;
    templateId: number;
    orderIndex: number;
    title: string;
    isRequired: boolean;
    requiresNoteOnFailure: boolean;
    requiresEvidenceOnFailure: boolean;
  }>;
  checklistRuns: Array<{
    id: number;
    runNumber: string;
    templateId: number;
    templateVersion: number;
    scheduleKey: string;
    scheduledFor: Date;
    submittedAt: Date | null;
    reviewedAt: Date | null;
    reviewedById: number | null;
    assignedDepartment: StaffDepartment;
    status: ChecklistRunStatus;
  }>;
  checklistRunItems: Array<{
    id: number;
    checklistRunId: number;
    templateItemId: number;
    orderIndex: number;
    titleSnapshot: string;
    isRequiredSnapshot: boolean;
    requiresNoteOnFailure: boolean;
    requiresEvidenceOnFailure: boolean;
    result: ChecklistItemResult;
    notes: string | null;
    evidenceMediaAssetId: number | null;
  }>;
  visitorLogs: Array<{
    id: number;
    visitorCode: string;
    fullName: string;
    phone: null;
    purpose: string;
    hostRoomId: number | null;
    hostRoomArchived: boolean;
    status: VisitorStatus;
    checkedInAt: Date | null;
    checkedOutAt: Date | null;
    vehiclePlate: string | null;
    normalizedVehiclePlate: string | null;
    linkedVehicleId: number | null;
    linkedVehicleApproved: boolean;
    registeredById: number;
  }>;
  securityLogs: Array<{
    id: number;
    logNumber: string;
    eventType: SecurityLogEventType;
    severity: SecurityLogSeverity;
    occurredAt: Date;
    location: string;
    checkpointCode: string | null;
    description: string;
    actionTaken: string | null;
    recordedById: number;
    handoverRecipientId: number | null;
    relatedLogId: number | null;
  }>;
}

export function generateOperationsP7Dataset(input: {
  roomId: number;
  opsUserId: number;
  secUserId1: number;
  secUserId2: number;
  recUserId: number;
}): GeneratedOperationsP7Dataset {
  const { roomId, opsUserId, secUserId1, secUserId2, recUserId } = input;
  return {
    shiftSchedules: [
      {
        id: 1,
        shiftCode: 'CA-AN-20261230-NGAY',
        title: 'Ca ngày An ninh cổng chính',
        department: StaffDepartment.SECURITY,
        shiftDate: new Date('2026-12-30T00:00:00.000Z'),
        startsAt: new Date('2026-12-30T00:00:00.000Z'), // 07:00 VN
        endsAt: new Date('2026-12-30T08:00:00.000Z'),   // 15:00 VN
        status: ShiftScheduleStatus.COMPLETED,
        createdById: opsUserId,
      },
      {
        id: 2,
        shiftCode: 'CA-AN-20261230-DEM',
        title: 'Ca đêm An ninh tuần tra',
        department: StaffDepartment.SECURITY,
        shiftDate: new Date('2026-12-30T00:00:00.000Z'),
        startsAt: new Date('2026-12-30T15:00:00.000Z'), // 22:00 VN
        endsAt: new Date('2026-12-30T23:00:00.000Z'),   // 06:00 VN (+1 day)
        status: ShiftScheduleStatus.PLANNED,
        createdById: opsUserId,
      },
    ],
    shiftAssignments: [
      {
        id: 1,
        shiftScheduleId: 1,
        userId: secUserId1,
        assignedRole: 'LEAD',
        status: ShiftAssignmentStatus.CHECKED_OUT,
        checkedInAt: new Date('2026-12-30T00:05:00.000Z'),
        checkedOutAt: new Date('2026-12-30T08:02:00.000Z'),
        isUserActive: true,
        userDepartment: StaffDepartment.SECURITY,
      },
      {
        id: 2,
        shiftScheduleId: 2,
        userId: secUserId2,
        assignedRole: 'MEMBER',
        status: ShiftAssignmentStatus.ASSIGNED,
        checkedInAt: null,
        checkedOutAt: null,
        isUserActive: true,
        userDepartment: StaffDepartment.SECURITY,
      },
    ],
    checklistTemplates: [
      {
        id: 1,
        templateCode: 'CHK-AN-PCCC',
        version: 1,
        name: 'Kiểm tra cửa thoát hiểm & PCCC hành lang',
        category: 'FIRE_SAFETY',
        department: StaffDepartment.SECURITY,
        frequency: MaintenanceFrequency.DAILY,
        status: ChecklistTemplateStatus.PUBLISHED,
        publishedAt: new Date('2026-12-01T00:00:00.000Z'),
        createdById: opsUserId,
      },
    ],
    checklistTemplateItems: [
      {
        id: 1,
        templateId: 1,
        orderIndex: 1,
        title: 'Lối thoát hiểm tầng 1 thông thoáng',
        isRequired: true,
        requiresNoteOnFailure: true,
        requiresEvidenceOnFailure: false,
      },
      {
        id: 2,
        templateId: 1,
        orderIndex: 2,
        title: 'Đồng hồ áp suất bình chữa cháy trong vùng xanh',
        isRequired: true,
        requiresNoteOnFailure: true,
        requiresEvidenceOnFailure: false,
      },
    ],
    checklistRuns: [
      {
        id: 1,
        runNumber: 'CHK-1-20261230-01',
        templateId: 1,
        templateVersion: 1,
        scheduleKey: '2026-12-30',
        scheduledFor: new Date('2026-12-30T01:00:00.000Z'),
        submittedAt: new Date('2026-12-30T02:00:00.000Z'),
        reviewedAt: new Date('2026-12-30T03:00:00.000Z'),
        reviewedById: opsUserId,
        assignedDepartment: StaffDepartment.SECURITY,
        status: ChecklistRunStatus.REVIEWED,
      },
    ],
    checklistRunItems: [
      {
        id: 1,
        checklistRunId: 1,
        templateItemId: 1,
        orderIndex: 1,
        titleSnapshot: 'Lối thoát hiểm tầng 1 thông thoáng',
        isRequiredSnapshot: true,
        requiresNoteOnFailure: true,
        requiresEvidenceOnFailure: false,
        result: ChecklistItemResult.PASS,
        notes: null,
        evidenceMediaAssetId: null,
      },
      {
        id: 2,
        checklistRunId: 1,
        templateItemId: 2,
        orderIndex: 2,
        titleSnapshot: 'Đồng hồ áp suất bình chữa cháy trong vùng xanh',
        isRequiredSnapshot: true,
        requiresNoteOnFailure: true,
        requiresEvidenceOnFailure: false,
        result: ChecklistItemResult.PASS,
        notes: null,
        evidenceMediaAssetId: null,
      },
    ],
    visitorLogs: [
      {
        id: 1,
        visitorCode: 'VIS-20261230-001',
        fullName: 'Khach Gia lap 01',
        phone: null,
        purpose: 'Giao hang gia lap',
        hostRoomId: roomId,
        hostRoomArchived: false,
        status: VisitorStatus.CHECKED_OUT,
        checkedInAt: new Date('2026-12-30T02:00:00.000Z'),
        checkedOutAt: new Date('2026-12-30T02:20:00.000Z'),
        vehiclePlate: null,
        normalizedVehiclePlate: null,
        linkedVehicleId: null,
        linkedVehicleApproved: false,
        registeredById: recUserId,
      },
    ],
    securityLogs: [
      {
        id: 1,
        logNumber: 'SEC-PT-20261230-001',
        eventType: SecurityLogEventType.PATROL_CHECKPOINT,
        severity: SecurityLogSeverity.INFO,
        occurredAt: new Date('2026-12-30T03:00:00.000Z'),
        location: 'Tang ham B1',
        checkpointCode: 'CP-B1',
        description: 'Kiem tra cua thoat hiem va he thong den su co on dinh',
        actionTaken: null,
        recordedById: secUserId1,
        handoverRecipientId: null,
        relatedLogId: null,
      },
      {
        id: 2,
        logNumber: 'SEC-HO-20261230-001',
        eventType: SecurityLogEventType.SHIFT_HANDOVER,
        severity: SecurityLogSeverity.INFO,
        occurredAt: new Date('2026-12-30T08:00:00.000Z'),
        location: 'Phong truc cong chinh',
        checkpointCode: null,
        description: 'Ban giao bo dam va chia khoa phong ky thuat day du',
        actionTaken: null,
        recordedById: secUserId1,
        handoverRecipientId: secUserId2,
        relatedLogId: null,
      },
    ],
  };
}

export function checkOperationsP7Integrity(ds: GeneratedOperationsP7Dataset) {
  const errors: string[] = [];
  const shiftMap = new Map(ds.shiftSchedules.map((s) => [s.id, s]));

  // 1. Shifts validity & no overlap per staff
  for (const s of ds.shiftSchedules) {
    if (s.endsAt.getTime() <= s.startsAt.getTime()) {
      errors.push(`Shift ${s.shiftCode} có endsAt <= startsAt`);
    }
  }
  const byUser = new Map<number, typeof ds.shiftAssignments>();
  for (const a of ds.shiftAssignments) {
    const s = shiftMap.get(a.shiftScheduleId);
    if (!s) {
      errors.push(`ShiftAssignment ${a.id} tham chiếu shiftScheduleId không tồn tại`);
      continue;
    }
    if (!a.isUserActive) errors.push(`ShiftAssignment ${a.id} phân ca cho nhân viên inactive`);
    if (a.userDepartment !== s.department) errors.push(`ShiftAssignment ${a.id} sai phòng ban`);
    if (a.checkedOutAt && !a.checkedInAt) errors.push(`ShiftAssignment ${a.id} check-out trước check-in`);
    const list = byUser.get(a.userId) || [];
    list.push(a);
    byUser.set(a.userId, list);
  }
  for (const [uid, list] of byUser.entries()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const sA = shiftMap.get(list[i].shiftScheduleId);
        const sB = shiftMap.get(list[j].shiftScheduleId);
        if (sA && sB && doShiftsOverlap(sA.startsAt, sA.endsAt, sB.startsAt, sB.endsAt)) {
          errors.push(`Nhân viên #${uid} bị xếp ca chồng nhau (${sA.shiftCode} & ${sB.shiftCode})`);
        }
      }
    }
  }

  // 2. Checklist run idempotency & required items
  const runKeys = new Set<string>();
  for (const r of ds.checklistRuns) {
    const key = `${r.templateId}:${r.scheduleKey}`;
    if (runKeys.has(key)) errors.push(`ChecklistRun trùng cặp (templateId, scheduleKey): ${key}`);
    runKeys.add(key);
    if (r.status === ChecklistRunStatus.SUBMITTED || r.status === ChecklistRunStatus.REVIEWED) {
      const items = ds.checklistRunItems.filter((it) => it.checklistRunId === r.id);
      const elig = evaluateRunSubmitEligibility(ChecklistRunStatus.IN_PROGRESS, items);
      if (!elig.eligible) errors.push(`ChecklistRun ${r.runNumber} hoàn thành nhưng vi phạm: ${elig.errors.join('; ')}`);
    }
  }

  // 3. Visitor logs privacy, room archive & timestamps
  for (const v of ds.visitorLogs) {
    if (v.phone !== null) errors.push(`VisitorLog ${v.visitorCode} chứa SĐT trong synthetic dataset`);
    if (v.hostRoomArchived) errors.push(`VisitorLog ${v.visitorCode} gắn với phòng đã archived`);
    if (v.status === VisitorStatus.CHECKED_IN && !v.checkedInAt) errors.push(`VisitorLog ${v.visitorCode} CHECKED_IN thiếu checkedInAt`);
    if (v.status === VisitorStatus.CHECKED_OUT && (!v.checkedInAt || !v.checkedOutAt)) errors.push(`VisitorLog ${v.visitorCode} CHECKED_OUT thiếu timestamp`);
    if (v.linkedVehicleId && !v.linkedVehicleApproved) errors.push(`VisitorLog ${v.visitorCode} liên kết vehicle chưa APPROVED`);
  }

  // 4. Security logs actor & handover rules
  for (const l of ds.securityLogs) {
    if (!l.recordedById || !l.occurredAt) errors.push(`SecurityLog ${l.logNumber} thiếu actor/timestamp`);
    if (l.eventType === SecurityLogEventType.SHIFT_HANDOVER && (!l.handoverRecipientId || l.handoverRecipientId === l.recordedById)) {
      errors.push(`SecurityLog ${l.logNumber} vi phạm quy tắc người nhận bàn giao`);
    }
  }

  return {
    name: 'Operations P7 Integrity Check',
    passed: errors.length === 0,
    message: errors.length === 0 ? 'Toàn bộ dữ liệu giả lập Prompt 7 hợp lệ.' : `Phát hiện ${errors.length} vi phạm.`,
    errors,
  };
}
