// =========================================================================
// INTEGRATION TEST SUITE 14/14: PROMPT 7/10
// Covers Shifts, Checklists, Visitors, Vehicle Verification,
// Append-Only SecurityLogs (DB ACL blocks UPDATE/DELETE/TRUNCATE),
// Prompt 6 CLI Scheduled Jobs (idempotency + SYSTEM JOB audit),
// and strict RBAC / RESIDENT 403 isolation.
// =========================================================================

import http from 'http';
import express from 'express';
import {
  AssetCategory,
  AssetLocationType,
  ChecklistItemResult,
  ChecklistRunStatus,
  ChecklistTemplateStatus,
  MaintenanceFrequency,
  Role,
  RoomStatus,
  SecurityLogEventType,
  ShiftAssignmentStatus,
  StaffDepartment,
  VehicleStatus,
  VehicleType,
  VisitorStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../integration-setup';
import { runMaintenanceDueRunsJob } from '../../jobs/maintenance-due-runs.job';
import { runContractExpiryRemindersJob } from '../../jobs/contract-expiry-reminders.job';
import { normalizeLicensePlate } from '../../modules/vehicles/vehicles.validator';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runOperationsP7IntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 14/14: SHIFTS, CHECKLISTS, VISITORS, SECURITY LOGS');
  console.log('======================================================\n');

  resetAllRateLimiters();
  let passed = 0;
  let failed = 0;

  const assert = (cond: boolean, label: string, detail?: string) => {
    if (cond) {
      console.log(`  ✅ [PASS] ${label}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
      failed++;
    }
  };

  const app = express();
  app.use(express.json());
  app.use('/api', rootRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  const callApi = async (opts: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    body?: any;
    headers?: Record<string, string>;
  }) => {
    const res = await fetch(`${baseUrl}${opts.path}`, {
      method: opts.method,
      headers: {
        'content-type': 'application/json',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { statusCode: res.status, body };
  };

  const RUN = `p7_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  try {
    const pwdHash = await hashPassword('Test@12345');
    const mkUser = async (
      tag: string,
      role: Role,
      department: StaffDepartment | null,
      roomId: number | null = null,
      isActive = true
    ) => {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${RUN}`,
          password: pwdHash,
          fullName: `P7 ${tag.toUpperCase()}`,
          email: `${tag}_${RUN}@example.invalid`,
          role,
          department,
          roomId,
          isApproved: true,
          isActive,
        },
      });
      tracker.trackUser(u.id);
      const token = await createTestSessionToken(prisma, u, getJwtSecret());
      return { user: u, token };
    };

    const room = await prisma.room.create({
      data: { roomNumber: `P7A-${RUN.slice(-4)}`, floor: 8, area: 75, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(room.id);

    const archivedRoom = await prisma.room.create({
      data: {
        roomNumber: `P7X-${RUN.slice(-4)}`,
        floor: 8,
        area: 75,
        status: RoomStatus.VACANT,
        isArchived: true,
        archivedAt: new Date(),
        archiveReason: 'Test archive',
      },
    });
    tracker.trackRoom(archivedRoom.id);

    const ops = await mkUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const sec1 = await mkUser('sec1', Role.STAFF, StaffDepartment.SECURITY);
    const sec2 = await mkUser('sec2', Role.STAFF, StaffDepartment.SECURITY);
    const secInactive = await mkUser('seci', Role.STAFF, StaffDepartment.SECURITY, null, false);
    const rec = await mkUser('rec', Role.STAFF, StaffDepartment.RECEPTION);
    const tech = await mkUser('tec', Role.STAFF, StaffDepartment.TECHNICAL);
    const acct = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const admin = await mkUser('adm', Role.ADMIN, null);
    const bqt = await mkUser('bqt', Role.BQT, null);
    const resUser = await mkUser('res', Role.RESIDENT, null, room.id);

    // ------------------------------------------------------------------
    // 1. RBAC & RESIDENT ISOLATION
    // ------------------------------------------------------------------
    console.log('1. RBAC & RESIDENT Isolation:');
    const resBlocked = await Promise.all([
      callApi({ method: 'GET', path: '/operations/shifts', token: resUser.token }),
      callApi({ method: 'GET', path: '/operations/checklists/templates', token: resUser.token }),
      callApi({ method: 'GET', path: '/security/visitors', token: resUser.token }),
      callApi({ method: 'GET', path: '/security/logs', token: resUser.token }),
    ]);
    assert(resBlocked.every((r) => r.statusCode === 403), 'P7-RBAC-1: RESIDENT blocked (403) from all 4 Prompt 7 modules');

    const acctBlockedSec = await callApi({ method: 'GET', path: '/security/logs', token: acct.token });
    assert(acctBlockedSec.statusCode === 403, 'P7-RBAC-2: ACCOUNTING blocked (403) from SecurityLogs');

    const recBlockedSec = await callApi({ method: 'GET', path: '/security/logs', token: rec.token });
    assert(recBlockedSec.statusCode === 403, 'P7-RBAC-3: RECEPTION blocked (403) from SecurityLogs');

    // ------------------------------------------------------------------
    // 2. SHIFTS: CROSS-MIDNIGHT, OVERLAP CONCURRENCY, ATTENDANCE, HANDOVER
    // ------------------------------------------------------------------
    console.log('\n2. Shifts & Handover:');
    const s1Res = await callApi({
      method: 'POST',
      path: '/operations/shifts',
      token: ops.token,
      body: {
        shiftCode: `S1-${RUN.slice(-6)}`,
        title: 'Ca đêm An ninh 1',
        department: StaffDepartment.SECURITY,
        startsAt: '2026-12-30T15:00:00.000Z',
        endsAt: '2026-12-30T23:00:00.000Z',
      },
    });
    const s1Id = s1Res.body?.data?.id;
    if (s1Id) tracker.trackShiftSchedule(s1Id);
    assert(s1Res.statusCode === 201 && Boolean(s1Id), 'P7-SHF-1: Create cross-midnight ShiftSchedule succeeds');

    const s1Dup = await callApi({
      method: 'POST',
      path: '/operations/shifts',
      token: ops.token,
      body: {
        shiftCode: `S1-${RUN.slice(-6)}`,
        title: 'Dup shift',
        department: StaffDepartment.SECURITY,
        startsAt: '2026-12-31T01:00:00.000Z',
        endsAt: '2026-12-31T09:00:00.000Z',
      },
    });
    assert(s1Dup.statusCode === 409, 'P7-SHF-2: Duplicate shiftCode rejected (409)');

    // Reject inactive staff & department mismatch
    const assignInactive = await callApi({
      method: 'POST',
      path: `/operations/shifts/${s1Id}/assignments`,
      token: ops.token,
      body: { userIds: [secInactive.user.id] },
    });
    const assignDeptMismatch = await callApi({
      method: 'POST',
      path: `/operations/shifts/${s1Id}/assignments`,
      token: ops.token,
      body: { userIds: [tech.user.id] },
    });
    assert(assignInactive.statusCode === 400 && assignDeptMismatch.statusCode === 400, 'P7-SHF-3: Inactive staff & department mismatch rejected (400)');

    // Overlapping second shift
    const sOverlapRes = await callApi({
      method: 'POST',
      path: '/operations/shifts',
      token: ops.token,
      body: {
        shiftCode: `S2-${RUN.slice(-6)}`,
        title: 'Ca đêm chồng giờ',
        department: StaffDepartment.SECURITY,
        startsAt: '2026-12-30T21:00:00.000Z',
        endsAt: '2026-12-31T05:00:00.000Z',
      },
    });
    const s2Id = sOverlapRes.body?.data?.id;
    if (s2Id) tracker.trackShiftSchedule(s2Id);

    // Concurrent overlapping assignment for sec1 -> EXACTLY 1 succeeds!
    const [a1, a2] = await Promise.all([
      callApi({ method: 'POST', path: `/operations/shifts/${s1Id}/assignments`, token: ops.token, body: { userIds: [sec1.user.id] } }),
      callApi({ method: 'POST', path: `/operations/shifts/${s2Id}/assignments`, token: ops.token, body: { userIds: [sec1.user.id] } }),
    ]);
    const aStatuses = [a1.statusCode, a2.statusCode].sort((x, y) => x - y);
    const dbAssignments = await prisma.shiftAssignment.findMany({ where: { userId: sec1.user.id } });
    for (const a of dbAssignments) tracker.trackShiftAssignment(a.id);
    assert(
      aStatuses[0] === 201 && aStatuses[1] === 409 && dbAssignments.length === 1,
      'P7-SHF-4: Concurrent overlapping shift assignments allow EXACTLY 1 assignment',
      `statuses=${aStatuses.join(',')} count=${dbAssignments.length}`
    );

    const assignedShiftId = dbAssignments[0].shiftScheduleId;

    // Check-out before check-in rejected
    const coEarly = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-out`, token: sec1.token });
    assert(coEarly.statusCode === 409, 'P7-SHF-5: Check-out before check-in rejected (409)');

    // Check-in, duplicate check-in, check-out, duplicate check-out
    const ci1 = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-in`, token: sec1.token });
    const ciDup = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-in`, token: sec1.token });
    const co1 = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-out`, token: sec1.token });
    const coDup = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-out`, token: sec1.token });
    assert(
      ci1.statusCode === 200 &&
        ci1.body?.data?.status === ShiftAssignmentStatus.CHECKED_IN &&
        ciDup.statusCode === 409 &&
        co1.statusCode === 200 &&
        co1.body?.data?.status === ShiftAssignmentStatus.CHECKED_OUT &&
        coDup.statusCode === 409,
      'P7-SHF-6: Check-in / duplicate block / check-out / duplicate block enforced'
    );

    // Override attendance for sec2 with mandatory reason
    await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/assignments`, token: ops.token, body: { userIds: [sec2.user.id] } });
    const ovBad = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-in`, token: ops.token, body: { userId: sec2.user.id } });
    const ovOk = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/check-in`, token: ops.token, body: { userId: sec2.user.id, reason: 'Nhân viên quên máy chấm công' } });
    assert(ovBad.statusCode === 400 && ovOk.statusCode === 200, 'P7-SHF-7: Attendance override requires reason');

    // Handover creates immutable SecurityLog SHIFT_HANDOVER
    const hoSelf = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/handover`, token: sec1.token, body: { recipientId: sec1.user.id, summary: 'Tự bàn giao' } });
    const hoOk = await callApi({ method: 'POST', path: `/operations/shifts/${assignedShiftId}/handover`, token: sec1.token, body: { recipientId: sec2.user.id, summary: 'Bàn giao đầy đủ khóa cổng và bộ đàm', location: 'Chốt cổng A' } });
    if (hoOk.body?.data?.id) tracker.trackSecurityLog(hoOk.body.data.id);
    const hoHist = await callApi({ method: 'GET', path: '/operations/shifts/handovers', token: ops.token });
    assert(
      hoSelf.statusCode === 400 &&
        hoOk.statusCode === 201 &&
        hoOk.body?.data?.eventType === SecurityLogEventType.SHIFT_HANDOVER &&
        hoHist.statusCode === 200 &&
        hoHist.body?.data?.some((x: any) => x.id === hoOk.body?.data?.id),
      'P7-SHF-8: Shift handover blocks self-handover, creates SHIFT_HANDOVER log, appears in history'
    );

    // ------------------------------------------------------------------
    // 3. CHECKLISTS: VERSIONING, SNAPSHOT, IDEMPOTENT RUN, FAIL NOTE, REVIEW/REOPEN
    // ------------------------------------------------------------------
    console.log('\n3. Checklists:');
    const tCreate = await callApi({
      method: 'POST',
      path: '/operations/checklists/templates',
      token: ops.token,
      body: {
        templateCode: `CHK-${RUN.slice(-6)}`,
        name: 'Checklist kiểm tra sảnh',
        category: 'CLEANING',
        department: StaffDepartment.OPERATIONS,
        frequency: MaintenanceFrequency.DAILY,
        items: [
          { orderIndex: 1, title: 'Đèn sảnh tầng 1', isRequired: true, requiresNoteOnFailure: true },
          { orderIndex: 2, title: 'Ghi chú phụ', isRequired: false, requiresNoteOnFailure: false },
        ],
      },
    });
    const t1Id = tCreate.body?.data?.id;
    if (t1Id) tracker.trackChecklistTemplate(t1Id);
    const tPub = await callApi({ method: 'POST', path: `/operations/checklists/templates/${t1Id}/publish`, token: ops.token });
    assert(tCreate.statusCode === 201 && tPub.body?.data?.status === ChecklistTemplateStatus.PUBLISHED, 'P7-CHK-1: Create & publish template v1 succeeds');

    // Concurrent idempotent Run generation -> EXACTLY 1 Run!
    const schedKey = `2026-12-30-AM-${RUN.slice(-4)}`;
    const [rg1, rg2] = await Promise.all([
      callApi({ method: 'POST', path: '/operations/checklists/runs/generate', token: ops.token, body: { templateId: t1Id, scheduleKey: schedKey } }),
      callApi({ method: 'POST', path: '/operations/checklists/runs/generate', token: ops.token, body: { templateId: t1Id, scheduleKey: schedKey } }),
    ]);
    const dbRuns = await prisma.checklistRun.findMany({ where: { templateId: t1Id, scheduleKey: schedKey }, include: { items: true } });
    for (const r of dbRuns) tracker.trackChecklistRun(r.id);
    assert(rg1.statusCode >= 200 && rg2.statusCode >= 200 && dbRuns.length === 1, 'P7-CHK-2: Concurrent checklist run generation yields EXACTLY 1 Run');

    const runId = dbRuns[0].id;
    const item1Id = dbRuns[0].items.find((i: any) => i.orderIndex === 1).id;

    // Editing PUBLISHED template creates version 2 without modifying Run v1 snapshot!
    const tV2 = await callApi({
      method: 'PUT',
      path: `/operations/checklists/templates/${t1Id}`,
      token: ops.token,
      body: { name: 'Checklist v2', items: [{ orderIndex: 1, title: 'Đèn sảnh v2 đổi tên', isRequired: true }] },
    });
    if (tV2.body?.data?.id) tracker.trackChecklistTemplate(tV2.body.data.id);
    const runItemAfterV2 = await prisma.checklistRunItem.findUnique({ where: { id: item1Id } });
    assert(
      tV2.statusCode === 201 &&
        tV2.body?.data?.version === 2 &&
        runItemAfterV2.titleSnapshot === 'Đèn sảnh tầng 1',
      'P7-CHK-3: Editing published template creates v2 while preserving v1 Run snapshot'
    );

    // Submit blocked when required item is PENDING; FAIL requires note
    const subBlocked = await callApi({ method: 'POST', path: `/operations/checklists/runs/${runId}/submit`, token: ops.token });
    const failNoNote = await callApi({ method: 'PUT', path: `/operations/checklists/runs/${runId}/items/${item1Id}`, token: ops.token, body: { result: ChecklistItemResult.FAIL, notes: '' } });
    const failOk = await callApi({ method: 'PUT', path: `/operations/checklists/runs/${runId}/items/${item1Id}`, token: ops.token, body: { result: ChecklistItemResult.FAIL, notes: 'Bóng đèn bị nhấp nháy' } });
    assert(subBlocked.statusCode === 400 && failNoNote.statusCode === 400 && failOk.statusCode === 200, 'P7-CHK-4: Submit blocks PENDING required item & FAIL requires note');

    // Submit -> Review -> Lock edit -> Reopen with reason
    const subOk = await callApi({ method: 'POST', path: `/operations/checklists/runs/${runId}/submit`, token: ops.token });
    const revOk = await callApi({ method: 'POST', path: `/operations/checklists/runs/${runId}/review`, token: ops.token });
    const editLocked = await callApi({ method: 'PUT', path: `/operations/checklists/runs/${runId}/items/${item1Id}`, token: ops.token, body: { result: ChecklistItemResult.PASS } });
    const reopenOk = await callApi({ method: 'POST', path: `/operations/checklists/runs/${runId}/reopen`, token: admin.token, body: { reason: 'Cần bổ sung ảnh kiểm chứng' } });
    assert(
      subOk.body?.data?.status === ChecklistRunStatus.SUBMITTED &&
        revOk.body?.data?.status === ChecklistRunStatus.REVIEWED &&
        editLocked.statusCode === 409 &&
        reopenOk.body?.data?.status === ChecklistRunStatus.IN_PROGRESS,
      'P7-CHK-5: Submit -> Review locks editing -> Reopen with reason succeeds'
    );

    // ------------------------------------------------------------------
    // 4. VISITORS, VEHICLE VERIFICATION & PII PRIVACY
    // ------------------------------------------------------------------
    console.log('\n4. Visitors & Vehicle Verification:');
    const plateDigits = String(10000 + Math.floor(Math.random() * 89999));
    const activePlate = `30A-${plateDigits}`;
    const revokedPlate = `29B-${plateDigits}`;
    const activeNorm = normalizeLicensePlate(activePlate).normalizedPlate!;
    const revokedNorm = normalizeLicensePlate(revokedPlate).normalizedPlate!;
    const vActive = await prisma.vehicle.create({
      data: {
        roomId: room.id,
        registeredById: resUser.user.id,
        vehicleType: VehicleType.CAR,
        licensePlate: activePlate,
        normalizedPlate: activeNorm,
        activeNormalizedPlate: activeNorm,
        status: VehicleStatus.APPROVED,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });
    tracker.trackVehicle(vActive.id);
    const vRevoked = await prisma.vehicle.create({
      data: {
        roomId: room.id,
        registeredById: resUser.user.id,
        vehicleType: VehicleType.MOTORBIKE,
        licensePlate: revokedPlate,
        normalizedPlate: revokedNorm,
        activeNormalizedPlate: null,
        status: VehicleStatus.REVOKED,
        revokedAt: new Date('2026-06-01T00:00:00Z'),
        revokeReason: 'Sold',
      },
    });
    tracker.trackVehicle(vRevoked.id);

    const verActive = await callApi({ method: 'GET', path: `/security/visitors/verify-vehicle?plate=${encodeURIComponent(activePlate.toLowerCase())}`, token: sec1.token });
    const verRevoked = await callApi({ method: 'GET', path: `/security/visitors/verify-vehicle?plate=${encodeURIComponent(revokedPlate)}`, token: sec1.token });
    assert(
      verActive.body?.data?.matchStatus === 'REGISTERED_ACTIVE_APARTMENT_VEHICLE' &&
        verActive.body?.data?.roomNumber === room.roomNumber &&
        verActive.body?.data?.phone === undefined &&
        verRevoked.body?.data?.matchStatus === 'INVALID_OR_REVOKED_REGISTRATION',
      'P7-VIS-1: Vehicle verification matches APPROVED (no PII leaked) and flags REVOKED'
    );

    const visArchived = await callApi({
      method: 'POST',
      path: '/security/visitors',
      token: rec.token,
      body: { fullName: 'Khách Phòng Cũ', purpose: 'Thăm', hostRoomId: archivedRoom.id },
    });
    assert(visArchived.statusCode === 409, 'P7-VIS-2: Reject visitor for archived room (409)');

    const visCreate = await callApi({
      method: 'POST',
      path: '/security/visitors',
      token: rec.token,
      body: { fullName: 'Khách Giao Hàng', phone: '0901234567', purpose: 'Giao hàng', hostRoomId: room.id, hostResidentId: resUser.user.id, vehiclePlate: activePlate },
    });
    const visId = visCreate.body?.data?.id;
    if (visId) tracker.trackVisitorLog(visId);

    // OPERATIONS lacks visitors.view_contact -> visitor phone MUST be masked null!
    const opsList = await callApi({ method: 'GET', path: `/security/visitors/${visId}`, token: ops.token });
    assert(
      visCreate.statusCode === 201 &&
        visCreate.body?.data?.linkedVehicleId === vActive.id &&
        opsList.body?.data?.phone === null,
      'P7-VIS-3: Visitor registered with server-verified vehicle & phone masked without visitors.view_contact'
    );

    const ciV = await callApi({ method: 'POST', path: `/security/visitors/${visId}/check-in`, token: sec1.token });
    const ciVDup = await callApi({ method: 'POST', path: `/security/visitors/${visId}/check-in`, token: sec1.token });
    const inside = await callApi({ method: 'GET', path: '/security/visitors/currently-inside', token: sec1.token });
    const coV = await callApi({ method: 'POST', path: `/security/visitors/${visId}/check-out`, token: sec1.token });
    const coVDup = await callApi({ method: 'POST', path: `/security/visitors/${visId}/check-out`, token: sec1.token });
    assert(
      ciV.body?.data?.status === VisitorStatus.CHECKED_IN &&
        ciVDup.statusCode === 409 &&
        inside.body?.data?.some((x: any) => x.id === visId) &&
        coV.body?.data?.status === VisitorStatus.CHECKED_OUT &&
        coVDup.statusCode === 409,
      'P7-VIS-4: Visitor check-in / duplicate block / currently-inside / check-out / duplicate block enforced'
    );

    // ------------------------------------------------------------------
    // 5. SECURITY LOGS: PATROL, INCIDENT CHAIN, APPEND-ONLY DB ACL
    // ------------------------------------------------------------------
    console.log('\n5. SecurityLogs (Append-Only DB ACL):');
    const patrolRes = await callApi({
      method: 'POST',
      path: '/security/logs',
      token: sec1.token,
      body: { eventType: SecurityLogEventType.PATROL_CHECKPOINT, location: 'Tầng hầm B1', checkpointCode: 'CP-B1', description: 'Tất cả cửa thoát hiểm khóa an toàn' },
    });
    if (patrolRes.body?.data?.id) tracker.trackSecurityLog(patrolRes.body.data.id);

    const incRes = await callApi({
      method: 'POST',
      path: '/security/logs',
      token: sec1.token,
      body: { eventType: SecurityLogEventType.INCIDENT_REPORTED, severity: 'HIGH', location: 'Cổng phụ', description: 'Phát hiện xe lạ đỗ chắn lối PCCC', isSensitive: true },
    });
    const incId = incRes.body?.data?.id;
    if (incId) tracker.trackSecurityLog(incId);

    // BQT lacks security_logs.view_sensitive -> 403 on sensitive log
    const bqtSens = await callApi({ method: 'GET', path: `/security/logs/${incId}`, token: bqt.token });
    const fuRes = await callApi({ method: 'POST', path: `/security/logs/${incId}/follow-up`, token: sec1.token, body: { description: 'Đã liên hệ chủ xe' } });
    const rsRes = await callApi({ method: 'POST', path: `/security/logs/${incId}/resolve`, token: sec1.token, body: { description: 'Chủ xe đã di chuyển', actionTaken: 'Nhắc nhở và mở thông lối PCCC' } });
    if (fuRes.body?.data?.id) tracker.trackSecurityLog(fuRes.body.data.id);
    if (rsRes.body?.data?.id) tracker.trackSecurityLog(rsRes.body.data.id);
    assert(
      patrolRes.statusCode === 201 &&
        bqtSens.statusCode === 403 &&
        fuRes.statusCode === 201 &&
        rsRes.statusCode === 201 &&
        rsRes.body?.data?.eventType === SecurityLogEventType.INCIDENT_RESOLVED,
      'P7-SEC-1: Patrol, sensitive gating, follow-up & resolve append-only chain succeed'
    );

    // Verify PostgreSQL ACL blocks UPDATE, DELETE & TRUNCATE on SecurityLog for test_app_user!
    let secUpd = false, secDel = false, secTr = false;
    try { await prisma.securityLog.update({ where: { id: incId }, data: { description: 'Tampered' } }); } catch { secUpd = true; }
    try { await prisma.securityLog.delete({ where: { id: incId } }); } catch { secDel = true; }
    try { await prisma.$executeRawUnsafe('TRUNCATE TABLE public."SecurityLog"'); } catch { secTr = true; }
    assert(secUpd && secDel && secTr, 'P7-SEC-2: PostgreSQL ACL blocks UPDATE, DELETE & TRUNCATE on append-only SecurityLog');

    // ------------------------------------------------------------------
    // 6. PROMPT 6 SCHEDULED CLI JOBS (IDEMPOTENT + SYSTEM AUDIT)
    // ------------------------------------------------------------------
    console.log('\n6. Prompt 6 Scheduled CLI Jobs:');
    const asset = await prisma.asset.create({
      data: {
        assetCode: `AST-J-${RUN.slice(-5)}`,
        name: 'Asset CLI job',
        category: AssetCategory.OTHER,
        locationType: AssetLocationType.COMMON_AREA,
        locationDescription: 'Sảnh CLI job',
        createdById: ops.user.id,
      },
    });
    tracker.trackAsset(asset.id);
    const due = new Date('2026-12-20T02:00:00Z');
    const pmPlan = await prisma.preventiveMaintenancePlan.create({
      data: { assetId: asset.id, name: 'PM CLI Test', frequency: MaintenanceFrequency.MONTHLY, startDate: due, nextRunAt: due, createdById: ops.user.id },
    });
    tracker.trackMaintenancePlan(pmPlan.id);

    const jr1 = await runMaintenanceDueRunsJob(prisma, { asOf: new Date('2026-12-21T02:00:00Z'), planId: pmPlan.id });
    const jr2 = await runMaintenanceDueRunsJob(prisma, { asOf: new Date('2026-12-21T02:00:00Z'), planId: pmPlan.id });
    const createdRuns = await prisma.preventiveMaintenanceRun.findMany({ where: { planId: pmPlan.id } });
    for (const r of createdRuns) {
      tracker.trackMaintenanceRun(r.id);
      if (r.workOrderId) tracker.trackWorkOrder(r.workOrderId);
    }
    const sysAudit = await prisma.auditLog.findFirst({ where: { entityType: 'PreventiveMaintenanceRun', entityId: String(createdRuns[0]?.id) } });
    const crJob = await runContractExpiryRemindersJob(prisma, { asOf: new Date('2026-12-21T02:00:00Z') });
    assert(
      jr1.createdRuns === 1 &&
        jr2.createdRuns === 0 &&
        sysAudit?.actorUserId === null &&
        String(sysAudit?.userAgent || '').startsWith('system-job/') &&
        crJob.scanned >= 0,
      'P7-JOB-1: CLI scheduled jobs are idempotent with SYSTEM JOB audit attribution'
    );
  } finally {
    server.close();
  }

  console.log(`\n📊 TỔNG KẾT SUITE 14/14 (PROMPT 7): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
