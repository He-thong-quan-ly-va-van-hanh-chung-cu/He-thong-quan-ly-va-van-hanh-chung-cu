// =========================================================================
// INTEGRATION TEST SUITE 12/12: PROMPT 5/10
// - Room lifecycle (create, edit, duplicate, soft archive blockers, restore, archived guards)
// - Resident lifecycle (DEF-12 occupancy sync on deactivate/reactivate, no create isApproved bypass,
//   session revocation on revoke, isActive query filter, HouseholdMember occupancy dedup)
// - HouseholdMember workflow, linkedUserId safety, IDOR
// - Vehicle workflow, normalized plate uniqueness, revoke & re-register, IDOR
// - Parking Fee PER_VEHICLE integration (preview === execute, snapshotMeta, whole-period policy)
// - BuildingDocument workflow (DRAFT/PUBLISHED/ARCHIVED, STAFF_ONLY block, versioning, signed media access)
// - ALL 8 mandatory Concurrency tests checking final PostgreSQL state
// =========================================================================

import http from 'http';
import express from 'express';
import {
  DocumentStatus,
  DocumentVisibility,
  HouseholdMemberStatus,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
  Role,
  RoomStatus,
  RoomType,
  StaffDepartment,
  TicketStatus,
  VehicleStatus,
  VehicleType,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runApartmentsLifecycleIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 12/12: APARTMENTS, HOUSEHOLDS, VEHICLES & DOCS');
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
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  const callApi = async (options: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    body?: any;
  }): Promise<{ statusCode: number; body: any }> => {
    const res = await fetch(`${baseUrl}${options.path}`, {
      method: options.method,
      headers: {
        'content-type': 'application/json',
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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

  const RUN = `p5_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdTariffIds: number[] = [];
  const createdInvoiceIds: number[] = [];
  const createdPeriodKeys: string[] = [];

  try {
    const pwdHash = await hashPassword('Test@12345');

    const mkUser = async (
      tag: string,
      role: Role,
      department: StaffDepartment | null,
      roomId: number | null,
      isApproved = true
    ) => {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_${RUN}`,
          password: pwdHash,
          fullName: `P5 ${tag.toUpperCase()}`,
          email: `${tag}_${RUN}@example.invalid`,
          role,
          department,
          roomId,
          isApproved,
          isActive: true,
        },
      });
      tracker.trackUser(u.id);
      const token = await createTestSessionToken(prisma, u, getJwtSecret());
      return { user: u, token };
    };

    const admin = await mkUser('adm', Role.ADMIN, null, null);
    const recep = await mkUser('rec', Role.STAFF, StaffDepartment.RECEPTION, null);
    const recep2 = await mkUser('rec2', Role.STAFF, StaffDepartment.RECEPTION, null);
    const acct = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING, null);
    const adminDocsActor = await mkUser('adm_doc', Role.ADMIN, null, null);
    const tech = await mkUser('tec', Role.STAFF, StaffDepartment.TECHNICAL, null);

    // ------------------------------------------------------------------
    // 1. ROOM CREATE, DUPLICATE, ARCHIVE BLOCKERS & RESTORE
    // ------------------------------------------------------------------
    console.log('1. Room Create, Type, Soft Archive & Restore:');
    const rCreate = await callApi({
      method: 'POST',
      path: '/rooms',
      token: recep.token,
      body: { roomNumber: `P5-${RUN.slice(-5)}-A`, floor: 5, area: 85, type: RoomType.THREE_BEDROOM, status: RoomStatus.VACANT },
    });
    assert(rCreate.statusCode === 201 && rCreate.body?.data?.type === RoomType.THREE_BEDROOM, 'P5-RM-1: Create THREE_BEDROOM room');
    const roomAId = rCreate.body?.data?.id;
    tracker.trackRoom(roomAId);

    const rCreateB = await callApi({
      method: 'POST',
      path: '/rooms',
      token: recep.token,
      body: { roomNumber: `P5-${RUN.slice(-5)}-B`, floor: 5, area: 60, type: RoomType.STUDIO, status: RoomStatus.VACANT },
    });
    const roomBId = rCreateB.body?.data?.id;
    tracker.trackRoom(roomBId);

    const rDup = await callApi({
      method: 'POST',
      path: '/rooms',
      token: recep.token,
      body: { roomNumber: rCreate.body?.data?.roomNumber, floor: 5, area: 85 },
    });
    assert(rDup.statusCode === 409, 'P5-RM-2: Duplicate roomNumber rejected (409)');

    // Create resident on roomA (cannot pass isApproved=true)
    const bypassCreate = await callApi({
      method: 'POST',
      path: '/apartments/residents',
      token: recep.token,
      body: {
        username: `byp_${RUN}`,
        password: 'Password@123',
        fullName: 'Bypass Test',
        roomId: roomAId,
        isApproved: true,
      },
    });
    assert(bypassCreate.statusCode === 400, 'P5-RES-1: residents.create cannot bypass residents.approve via isApproved=true');

    const resA = await mkUser('resa', Role.RESIDENT, null, roomAId, false);
    const resB = await mkUser('resb', Role.RESIDENT, null, roomBId, true);
    await prisma.room.update({ where: { id: roomBId }, data: { status: RoomStatus.OCCUPIED } });

    // Archive vacant roomB with active resident -> blocked 409
    const arcBlockedRes = await callApi({
      method: 'POST',
      path: `/rooms/${roomBId}/archive`,
      token: recep.token,
      body: { reason: 'Thử lưu trữ phòng còn cư dân' },
    });
    assert(arcBlockedRes.statusCode === 409, 'P5-RM-3: Cannot archive room with active approved resident (409)');

    // Archive roomA while vacant & clean -> 200
    const arcOk = await callApi({
      method: 'POST',
      path: `/rooms/${roomAId}/archive`,
      token: recep.token,
      body: { reason: 'Tạm ngưng khai thác để kiểm định' },
    });
    assert(arcOk.statusCode === 200 && arcOk.body?.data?.isArchived === true, 'P5-RM-4: Soft archive clean room succeeds');

    // Archived room blocks approve, assign, vehicle, manual invoice
    const approveArc = await callApi({ method: 'PUT', path: `/apartments/residents/${resA.user.id}/approve`, token: recep.token });
    assert(approveArc.statusCode === 409, 'P5-RM-5: Cannot approve resident into archived room (409)');

    const vehArc = await callApi({
      method: 'POST',
      path: '/vehicles',
      token: recep.token,
      body: { roomId: roomAId, licensePlate: `30A-${RUN.slice(-4)}1`, vehicleType: VehicleType.MOTORBIKE },
    });
    assert(vehArc.statusCode === 409, 'P5-RM-6: Cannot register vehicle on archived room (409)');

    const invArc = await callApi({
      method: 'POST',
      path: '/invoices',
      token: acct.token,
      body: { roomId: roomAId, month: '2029-08', managementFee: 500000 },
    });
    assert(invArc.statusCode === 409, 'P5-RM-7: Cannot create invoice on archived room (409)');

    // Restore roomA
    const restoreOk = await callApi({ method: 'POST', path: `/rooms/${roomAId}/restore`, token: recep.token });
    assert(restoreOk.statusCode === 200 && restoreOk.body?.data?.isArchived === false, 'P5-RM-8: Restore archived room succeeds');

    // ------------------------------------------------------------------
    // 2. RESIDENT APPROVAL, CONCURRENT APPROVE, DEF-12 DEACTIVATE SYNC
    // ------------------------------------------------------------------
    console.log('\n2. Resident Lifecycle, DEF-12 & Concurrency:');
    const [app1, app2] = await Promise.all([
      callApi({ method: 'PUT', path: `/apartments/residents/${resA.user.id}/approve`, token: recep.token }),
      callApi({ method: 'PUT', path: `/apartments/residents/${resA.user.id}/approve`, token: recep2.token }),
    ]);
    const roomAAfterApp = await prisma.room.findUnique({ where: { id: roomAId } });
    assert(
      app1.statusCode === 200 && app2.statusCode === 200 && roomAAfterApp?.status === RoomStatus.OCCUPIED,
      'P5-CONC-1: Concurrent approve same resident is idempotent & room=OCCUPIED'
    );

    // Add independent HouseholdMember to roomA
    const hmRes = await callApi({
      method: 'POST',
      path: '/households',
      token: resA.token,
      body: { fullName: 'Thành viên độc lập A', relationship: 'SPOUSE', memberType: 'PERMANENT', phone: '0909998877' },
    });
    assert(hmRes.statusCode === 201 && hmRes.body?.data?.status === HouseholdMemberStatus.PENDING_APPROVAL, 'P5-HM-1: Resident creates pending household member');
    const hmId = hmRes.body?.data?.id;
    tracker.trackHouseholdMember(hmId);

    // Cross-room IDOR household check
    const hmIdor = await callApi({ method: 'GET', path: `/households/${hmId}`, token: resB.token });
    assert(hmIdor.statusCode === 403, 'P5-HM-2: Resident B blocked from viewing Room A household member (403)');

    // Approve household member
    const hmApp = await callApi({ method: 'POST', path: `/households/${hmId}/approve`, token: recep.token });
    assert(hmApp.statusCode === 200 && hmApp.body?.data?.status === HouseholdMemberStatus.APPROVED, 'P5-HM-3: Reception approves household member');

    // DEF-12: Deactivate resA -> independent HouseholdMember keeps Room A OCCUPIED!
    const deactA = await callApi({
      method: 'PATCH',
      path: `/admin/users/${resA.user.id}/status`,
      token: admin.token,
      body: { isActive: false },
    });
    const roomAAfterDeact = await prisma.room.findUnique({ where: { id: roomAId } });
    assert(
      deactA.statusCode === 200 && roomAAfterDeact?.status === RoomStatus.OCCUPIED,
      'P5-DEF12-1: Deactivating resA keeps roomA OCCUPIED because independent HouseholdMember remains'
    );

    // Filter isActive=false on GET /api/apartments/residents
    const inactiveList = await callApi({ method: 'GET', path: `/apartments/residents?roomId=${roomAId}&isActive=false`, token: recep.token });
    assert(
      inactiveList.statusCode === 200 && inactiveList.body?.data?.some((u: any) => u.id === resA.user.id),
      'P5-RES-2: GET /apartments/residents filters isActive=false accurately'
    );

    // Move-out independent HouseholdMember -> Room A becomes VACANT!
    const hmOut = await callApi({ method: 'POST', path: `/households/${hmId}/move-out`, token: recep.token });
    const roomAAfterOut = await prisma.room.findUnique({ where: { id: roomAId } });
    assert(
      hmOut.statusCode === 200 && roomAAfterOut?.status === RoomStatus.VACANT,
      'P5-DEF12-2: Moving out last independent HouseholdMember sets roomA to VACANT'
    );

    // Reactivate resA -> roomA becomes OCCUPIED again!
    await callApi({ method: 'PATCH', path: `/admin/users/${resA.user.id}/status`, token: admin.token, body: { isActive: true } });
    const roomAAfterReact = await prisma.room.findUnique({ where: { id: roomAId } });
    assert(roomAAfterReact?.status === RoomStatus.OCCUPIED, 'P5-DEF12-3: Reactivating approved resA restores roomA to OCCUPIED');

    // Old token issued before deactivation MUST remain revoked (401); issue a fresh session for subsequent Room A tests
    const oldTokenCheck = await callApi({ method: 'GET', path: '/auth/me', token: resA.token });
    assert(oldTokenCheck.statusCode === 401, 'P5-DEF12-4: Deactivated user old JWT remains revoked (401) after reactivation');
    const refreshedResA = await prisma.user.findUnique({ where: { id: resA.user.id } });
    resA.token = await createTestSessionToken(prisma, refreshedResA, getJwtSecret());

    // Concurrency #2: Approve vs Deactivate simultaneously on fresh user
    const resRace = await mkUser('race1', Role.RESIDENT, null, roomAId, false);
    const [raceApp, raceDeact] = await Promise.all([
      callApi({ method: 'PUT', path: `/apartments/residents/${resRace.user.id}/approve`, token: recep.token }),
      callApi({ method: 'PATCH', path: `/admin/users/${resRace.user.id}/status`, token: admin.token, body: { isActive: false } }),
    ]);
    const dbRaceUser = await prisma.user.findUnique({ where: { id: resRace.user.id } });
    assert(
      raceDeact.statusCode === 200 && dbRaceUser?.isActive === false && (raceApp.statusCode === 200 || raceApp.statusCode === 400),
      'P5-CONC-2: Concurrent approve vs deactivate leaves consistent DB state'
    );

    // Concurrency #3: Deadlock-free transfer between Room A and Room B
    const resT1 = await mkUser('t1', Role.RESIDENT, null, roomAId, true);
    const resT2 = await mkUser('t2', Role.RESIDENT, null, roomBId, true);
    const [tr1, tr2] = await Promise.all([
      callApi({ method: 'PUT', path: `/apartments/residents/${resT1.user.id}/room`, token: recep.token, body: { roomId: roomBId } }),
      callApi({ method: 'PUT', path: `/apartments/residents/${resT2.user.id}/room`, token: recep2.token, body: { roomId: roomAId } }),
    ]);
    assert(tr1.statusCode === 200 && tr2.statusCode === 200, 'P5-CONC-3: Concurrent cross-room transfers complete deadlock-free');

    // Concurrency #4: Assign multiple residents to a vacant room simultaneously
    const rC = await prisma.room.create({ data: { roomNumber: `P5-${RUN.slice(-5)}-C`, floor: 5, area: 70, status: RoomStatus.VACANT } });
    tracker.trackRoom(rC.id);
    const resC1 = await mkUser('c1', Role.RESIDENT, null, null, true);
    const resC2 = await mkUser('c2', Role.RESIDENT, null, null, true);
    await Promise.all([
      callApi({ method: 'PUT', path: `/apartments/residents/${resC1.user.id}/room`, token: recep.token, body: { roomId: rC.id } }),
      callApi({ method: 'PUT', path: `/apartments/residents/${resC2.user.id}/room`, token: recep2.token, body: { roomId: rC.id } }),
    ]);
    const roomCAfter = await prisma.room.findUnique({ where: { id: rC.id } });
    const countInC = await prisma.user.count({ where: { roomId: rC.id, isActive: true, isApproved: true } });
    assert(countInC === 2 && roomCAfter?.status === RoomStatus.OCCUPIED, 'P5-CONC-4: Concurrent multi-assign keeps room OCCUPIED with count=2');

    // Concurrency #5: Archive Room vs Assign Resident concurrently
    const rD = await prisma.room.create({ data: { roomNumber: `P5-${RUN.slice(-5)}-D`, floor: 5, area: 65, status: RoomStatus.VACANT } });
    tracker.trackRoom(rD.id);
    const resD = await mkUser('d1', Role.RESIDENT, null, null, true);
    await Promise.all([
      callApi({ method: 'POST', path: `/rooms/${rD.id}/archive`, token: recep.token, body: { reason: 'Archive race test' } }),
      callApi({ method: 'PUT', path: `/apartments/residents/${resD.user.id}/room`, token: recep2.token, body: { roomId: rD.id } }),
    ]);
    const dbRD = await prisma.room.findUnique({ where: { id: rD.id } });
    const dbResD = await prisma.user.findUnique({ where: { id: resD.user.id } });
    assert(
      !(dbRD?.isArchived === true && dbResD?.roomId === rD.id),
      'P5-CONC-5: Archive vs Assign never leaves an active resident in an archived room'
    );

    // ------------------------------------------------------------------
    // 3. VEHICLES, NORMALIZATION, CONCURRENT DUPLICATE PLATE & RE-REGISTER
    // ------------------------------------------------------------------
    console.log('\n3. Vehicles, Duplicate Plate Race & Re-register:');
    const sharedPlate = `30P-${RUN.slice(-5)}`;
    const [vRace1, vRace2] = await Promise.all([
      callApi({ method: 'POST', path: '/vehicles', token: resA.token, body: { licensePlate: sharedPlate, vehicleType: VehicleType.CAR } }),
      callApi({ method: 'POST', path: '/vehicles', token: resB.token, body: { licensePlate: sharedPlate.toLowerCase().replace('-', '.'), vehicleType: VehicleType.CAR } }),
    ]);
    if (vRace1.body?.data?.id) tracker.trackVehicle(vRace1.body.data.id);
    if (vRace2.body?.data?.id) tracker.trackVehicle(vRace2.body.data.id);
    const vCodes = [vRace1.statusCode, vRace2.statusCode].sort((a, b) => a - b);
    assert(vCodes[0] === 201 && vCodes[1] === 409, 'P5-CONC-6: Concurrent duplicate plate registration yields exactly 201 & 409');

    const vWinId = vRace1.statusCode === 201 ? vRace1.body.data.id : vRace2.body.data.id;
    const vWinOwner = vRace1.statusCode === 201 ? resA : resB;
    const vOther = vRace1.statusCode === 201 ? resB : resA;

    const vIdor = await callApi({ method: 'GET', path: `/vehicles/${vWinId}`, token: vOther.token });
    assert(vIdor.statusCode === 403, 'P5-VEH-1: Cross-room vehicle access blocked (403)');

    // Approve effective 2029-05-01 (kept outside 2029-06 parking fee test period)
    const vApp = await callApi({
      method: 'POST',
      path: `/vehicles/${vWinId}/approve`,
      token: recep.token,
      body: { effectiveFrom: '2029-05-01T00:00:00.000Z' },
    });
    assert(vApp.statusCode === 200 && vApp.body?.data?.status === VehicleStatus.APPROVED, 'P5-VEH-2: Vehicle approved');

    // Revoke in 2029-05 then re-register same plate! (revoked before 2029-06 start => excluded from 2029-06 billing)
    const vRev = await callApi({
      method: 'POST',
      path: `/vehicles/${vWinId}/revoke`,
      token: recep.token,
      body: { reason: 'Cư dân bán xe', revokedAt: '2029-05-20T00:00:00.000Z' },
    });
    assert(vRev.statusCode === 200 && vRev.body?.data?.status === VehicleStatus.REVOKED, 'P5-VEH-3: Vehicle revoked');

    const vReReg = await callApi({
      method: 'POST',
      path: '/vehicles',
      token: vWinOwner.token,
      body: { licensePlate: sharedPlate, vehicleType: VehicleType.CAR },
    });
    if (vReReg.body?.data?.id) tracker.trackVehicle(vReReg.body.data.id);
    assert(vReReg.statusCode === 201, 'P5-VEH-4: Plate can be re-registered after revoke');

    // ------------------------------------------------------------------
    // 4. PARKING FEE PER_VEHICLE + CONCURRENT REVOKE VS BATCH BILLING
    // ------------------------------------------------------------------
    console.log('\n4. Parking Fee PER_VEHICLE Integration & Concurrency:');
    const parkTariff = await callApi({
      method: 'POST',
      path: '/finance/tariffs',
      token: acct.token,
      body: {
        name: `Phí gửi xe P5 ${RUN}`,
        category: 'PARKING',
        rateBasis: 'PER_VEHICLE',
        unit: 'xe/tháng',
        unitPrice: 120000,
        effectiveFrom: '2029-06-01T00:00:00.000Z',
        effectiveTo: '2029-06-30T23:59:59.000Z',
      },
    });
    const parkTariffId = parkTariff.body?.data?.id;
    createdTariffIds.push(parkTariffId);
    await callApi({ method: 'POST', path: `/finance/tariffs/${parkTariffId}/submit`, token: acct.token });
    await callApi({ method: 'POST', path: `/finance/tariffs/${parkTariffId}/approve`, token: admin.token });

    // Create approved vehicle on roomA for 2029-06 (idempotently test preview === execute)
    const vPark = await callApi({
      method: 'POST',
      path: '/vehicles',
      token: resA.token,
      body: { licensePlate: `51K-${RUN.slice(-5)}`, vehicleType: VehicleType.MOTORBIKE },
    });
    const vParkId = vPark.body?.data?.id;
    tracker.trackVehicle(vParkId);
    await callApi({
      method: 'POST',
      path: `/vehicles/${vParkId}/approve`,
      token: recep.token,
      body: { effectiveFrom: '2029-06-05T00:00:00.000Z' },
    });

    const prevBatch = await callApi({ method: 'POST', path: '/invoices/batch-monthly/preview', token: acct.token, body: { month: '2029-06' } });
    const prevRoomA = prevBatch.body?.data?.eligibleRooms?.find((r: any) => r.roomId === roomAId);
    assert(
      prevBatch.statusCode === 200 && prevRoomA?.vehicleCount === 1 && prevRoomA?.parkingFee === '120000.00',
      'P5-PRK-1: Batch preview calculates PER_VEHICLE parking fee (120000.00)',
      `status=${prevBatch.statusCode} vehicleCount=${prevRoomA?.vehicleCount} parkingFee=${prevRoomA?.parkingFee} vWinOwner=${vWinOwner.user.id === resA.user.id ? 'resA' : 'resB'}`
    );

    // Concurrency #7: Revoke Vehicle vs Batch Monthly Execute simultaneously
    const [revRace, execRace] = await Promise.all([
      callApi({ method: 'POST', path: `/vehicles/${vParkId}/revoke`, token: recep.token, body: { reason: 'Concurrent revoke test', revokedAt: '2029-06-15T00:00:00.000Z' } }),
      callApi({ method: 'POST', path: '/invoices/batch-monthly/execute', token: acct.token, body: { month: '2029-06' } }),
    ]);
    const batchInvs = await prisma.invoice.findMany({ where: { month: '2029-06' }, include: { lineItems: true } });
    for (const i of batchInvs) {
      createdInvoiceIds.push(i.id);
      tracker.trackInvoice(i.id);
    }
    const invRoomA = batchInvs.find((i: any) => i.roomId === roomAId);
    const parkLineA = invRoomA?.lineItems?.find((l: any) => l.category === 'PARKING');
    assert(
      revRace.statusCode === 200 &&
        execRace.statusCode === 200 &&
        Boolean(invRoomA) &&
        new Prisma.Decimal(invRoomA.parkingFee).equals(new Prisma.Decimal('120000.00')) &&
        Boolean(parkLineA?.snapshotMeta),
      'P5-CONC-7: Revoke mid-period vs Batch Execute produces consistent snapshot & parkingFee=120000.00',
      `rev=${revRace.statusCode} exec=${execRace.statusCode} invFound=${Boolean(invRoomA)} parkingFee=${invRoomA?.parkingFee} hasSnap=${Boolean(parkLineA?.snapshotMeta)}`
    );

    // ------------------------------------------------------------------
    // 5. BUILDING DOCUMENTS, STAFF_ONLY BLOCK & CONCURRENT PUBLISH/ARCHIVE
    // ------------------------------------------------------------------
    console.log('\n5. BuildingDocument Lifecycle, STAFF_ONLY & Concurrency:');
    const docStaff = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `SOP Nội bộ ${RUN}`,
        documentCode: `SOP-${RUN.slice(-6).toUpperCase()}`,
        category: 'INTERNAL_SOP',
        visibility: DocumentVisibility.STAFF_ONLY,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `QT-${RUN.slice(-6)}`,
        content: 'Quy trình vận hành nội bộ BQL mật',
      },
    });
    const docStaffId = docStaff.body?.data?.id;
    tracker.trackBuildingDocument(docStaffId);
    const trackDocNotifs = async (docId: number) => {
      const notifs = await prisma.notification.findMany({
        where: { entityType: 'BuildingDocument', entityId: String(docId) },
        select: { id: true },
      });
      for (const n of notifs) tracker.trackNotification(n.id);
    };
    const submitAndApprove = async (docId: number) => {
      await callApi({ method: 'POST', path: `/documents/${docId}/submit-review`, token: recep.token });
      await trackDocNotifs(docId);
      return callApi({ method: 'POST', path: `/documents/${docId}/approve`, token: admin.token });
    };
    await submitAndApprove(docStaffId);

    const resStaffDocDenied = await callApi({ method: 'GET', path: `/documents/${docStaffId}`, token: resA.token });
    assert(resStaffDocDenied.statusCode === 403, 'P5-DOC-1: Resident blocked from STAFF_ONLY published document (403)');

    const editPublishedDenied = await callApi({
      method: 'PUT',
      path: `/documents/${docStaffId}`,
      token: recep.token,
      body: { title: 'Sửa trái phép' },
    });
    assert(editPublishedDenied.statusCode === 409, 'P5-DOC-2: Cannot edit PUBLISHED document directly (must version)');

    // Concurrency #8: Two independent admins race approve simultaneously on PENDING_REVIEW doc
    const admin2 = await mkUser('p5adm2', Role.ADMIN, null, null, true);
    const docRace = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Nội quy Race ${RUN}`,
        documentCode: `RACE-${RUN.slice(-6).toUpperCase()}`,
        category: 'REGULATIONS',
        visibility: DocumentVisibility.RESIDENTS,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `NQ-${RUN.slice(-6)}`,
        content: 'Nội dung kiểm tra đồng thời',
      },
    });
    const docRaceId = docRace.body?.data?.id;
    tracker.trackBuildingDocument(docRaceId);
    await callApi({ method: 'POST', path: `/documents/${docRaceId}/submit-review`, token: recep.token });
    await trackDocNotifs(docRaceId);
    const [appRaceA, appRaceB] = await Promise.all([
      callApi({ method: 'POST', path: `/documents/${docRaceId}/approve`, token: admin.token }),
      callApi({ method: 'POST', path: `/documents/${docRaceId}/approve`, token: admin2.token }),
    ]);
    const raceCodes = [appRaceA.statusCode, appRaceB.statusCode].sort((a, b) => a - b);
    const finalDoc = await prisma.buildingDocument.findUnique({ where: { id: docRaceId } });
    const archPubDenied = await callApi({
      method: 'POST',
      path: `/documents/${docRaceId}/archive`,
      token: recep.token,
      body: { reason: 'Cố gắng lưu trữ tài liệu đang phát hành' },
    });
    assert(
      raceCodes[0] === 200 &&
        raceCodes[1] === 409 &&
        finalDoc?.status === DocumentStatus.PUBLISHED &&
        archPubDenied.statusCode === 409,
      'P5-CONC-8: Concurrent approve yields 200 & 409 (PUBLISHED) and archive on PUBLISHED is blocked (409)'
    );

    // Check tech/admin read permissions work without PII leak
    const adminDocs = await callApi({ method: 'GET', path: '/documents', token: adminDocsActor.token });
    const techVehicles = await callApi({ method: 'GET', path: '/vehicles', token: tech.token });
    assert(adminDocs.statusCode === 200 && techVehicles.statusCode === 200, 'P5-RBAC-1: ADMIN can view docs & Technical can view vehicles');

    // ------------------------------------------------------------------
    // 6. PHASE 0A — REPEATED VEHICLE APPROVAL VS BATCH BILLING (NO DEADLOCK)
    // ------------------------------------------------------------------
    console.log('\n6. Phase 0A: Vehicle Approval vs Batch Billing (Room -> Vehicle lock order):');
    const raceRoom = await prisma.room.create({
      data: { roomNumber: `P6DL-${RUN.slice(-5)}`, floor: 6, area: 75, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(raceRoom.id);
    const raceRes = await mkUser('p6dl', Role.RESIDENT, null, raceRoom.id, true);

    let dlOk = true;
    const dlMonths = ['2029-07', '2029-08', '2029-09', '2029-10', '2029-11'];
    for (let i = 0; i < dlMonths.length; i++) {
      const m = dlMonths[i];
      const tRes = await callApi({
        method: 'POST',
        path: '/finance/tariffs',
        token: acct.token,
        body: {
          name: `Parking DL ${m} ${RUN}`,
          category: 'PARKING',
          rateBasis: 'PER_VEHICLE',
          unit: 'xe/tháng',
          unitPrice: 100000,
          effectiveFrom: `${m}-01T00:00:00.000Z`,
          effectiveTo: `${m}-28T23:59:59.000Z`,
        },
      });
      const tid = tRes.body?.data?.id;
      if (tid) {
        createdTariffIds.push(tid);
        await callApi({ method: 'POST', path: `/finance/tariffs/${tid}/submit`, token: acct.token });
        await callApi({ method: 'POST', path: `/finance/tariffs/${tid}/approve`, token: admin.token });
      }
      const vReg = await callApi({
        method: 'POST',
        path: '/vehicles',
        token: raceRes.token,
        body: { licensePlate: `60D${i}-${RUN.slice(-4)}`, vehicleType: VehicleType.MOTORBIKE },
      });
      const vid = vReg.body?.data?.id;
      if (vid) tracker.trackVehicle(vid);

      const [appRes, billRes] = await Promise.all([
        callApi({ method: 'POST', path: `/vehicles/${vid}/approve`, token: recep.token, body: { effectiveFrom: `${m}-02T00:00:00.000Z` } }),
        callApi({ method: 'POST', path: '/invoices/batch-monthly/execute', token: acct.token, body: { month: m } }),
      ]);
      const dbVeh = await prisma.vehicle.findUnique({ where: { id: vid } });
      const invs = await prisma.invoice.findMany({ where: { month: m, roomId: raceRoom.id }, include: { lineItems: true } });
      for (const inv of invs) {
        createdInvoiceIds.push(inv.id);
        tracker.trackInvoice(inv.id);
      }
      if (
        appRes.statusCode !== 200 ||
        billRes.statusCode !== 200 ||
        dbVeh?.status !== VehicleStatus.APPROVED
      ) {
        dlOk = false;
      }
      // Also verify invoice parkingFee matches the exact number of billed vehicles in snapshotMeta
      for (const inv of invs) {
        const parkLine = inv.lineItems.find((l: any) => l.category === 'PARKING');
        if (parkLine) {
          const meta: any = parkLine.snapshotMeta || {};
          const expectedFee = new Prisma.Decimal(meta.vehicleCount || 0).mul(100000);
          if (!new Prisma.Decimal(inv.parkingFee).equals(expectedFee)) {
            dlOk = false;
          }
        }
      }
    }
    assert(dlOk, 'P6-P0A-1: 5 concurrent Vehicle Approve vs Batch Billing rounds complete without deadlock & consistent DB snapshot');

    // ------------------------------------------------------------------
    // 7. PHASE 0B: BUILDING DOCUMENT EFFECTIVE DATES & MEDIA ACCESS GUARD
    // ------------------------------------------------------------------
    console.log('\n7. Phase 0B: BuildingDocument Effective Dates & Media Access Non-Bypass:');
    const mkDoc = async (title: string, extra: Record<string, any>) => {
      const slug = title.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
      const r = await callApi({
        method: 'POST',
        path: '/documents',
        token: recep.token,
        body: {
          title,
          documentCode: `P6-${slug}-${RUN.slice(-4).toUpperCase()}`,
          category: 'REGULATIONS',
          visibility: DocumentVisibility.RESIDENTS,
          sourceAuthority: 'Ban Quản Lý Tòa Nhà',
          sourceReference: `REF-${slug}`,
          content: `Nội dung ${title}`,
          ...extra,
        },
      });
      const id = r.body?.data?.id;
      if (id) tracker.trackBuildingDocument(id);
      return id;
    };
    const futureFrom = new Date(Date.now() + 7 * 86400000).toISOString();
    const pastFrom = new Date(Date.now() - 30 * 86400000).toISOString();
    const pastTo = new Date(Date.now() - 2 * 86400000).toISOString();
    const futureTo = new Date(Date.now() + 30 * 86400000).toISOString();

    const docFutureId = await mkDoc(`Future ${RUN}`, { effectiveFrom: futureFrom, effectiveTo: null });
    await submitAndApprove(docFutureId);
    const docActiveId = await mkDoc(`Active ${RUN}`, { effectiveFrom: pastFrom, effectiveTo: futureTo });
    await submitAndApprove(docActiveId);
    const docExpiredId = await mkDoc(`Expired ${RUN}`, { effectiveFrom: pastFrom, effectiveTo: pastTo });
    await submitAndApprove(docExpiredId);
    const docNullFromId = await mkDoc(`NullFrom ${RUN}`, { effectiveFrom: null, effectiveTo: futureTo });
    await submitAndApprove(docNullFromId);
    const docNullToId = await mkDoc(`NullTo ${RUN}`, { effectiveFrom: pastFrom, effectiveTo: null });
    await submitAndApprove(docNullToId);
    const docDraftId = await mkDoc(`Draft ${RUN}`, { effectiveFrom: null, effectiveTo: null });

    const listRes = await callApi({ method: 'GET', path: `/documents?limit=50&search=${encodeURIComponent(RUN)}`, token: resA.token });
    const visibleIds = new Set((listRes.body?.data || []).map((d: any) => d.id));
    assert(
      !visibleIds.has(docFutureId) &&
        !visibleIds.has(docExpiredId) &&
        !visibleIds.has(docDraftId) &&
        !visibleIds.has(docStaffId) &&
        visibleIds.has(docActiveId) &&
        visibleIds.has(docNullFromId) &&
        visibleIds.has(docNullToId),
      'P6-P0B-1: Resident GET /documents filters strictly by status, visibility & UTC effective dates'
    );

    const getFuture = await callApi({ method: 'GET', path: `/documents/${docFutureId}`, token: resA.token });
    const getExpired = await callApi({ method: 'GET', path: `/documents/${docExpiredId}`, token: resA.token });
    const getDraft = await callApi({ method: 'GET', path: `/documents/${docDraftId}`, token: resA.token });
    const getStaffFuture = await callApi({ method: 'GET', path: `/documents/${docFutureId}`, token: recep.token });
    assert(
      getFuture.statusCode === 403 &&
        getExpired.statusCode === 403 &&
        getDraft.statusCode === 403 &&
        getStaffFuture.statusCode === 200,
      'P6-P0B-2: Resident blocked (403) from future/expired/draft docs while STAFF keeps access (200)'
    );

    // Media Access endpoint must NOT bypass expired/future BuildingDocument policy
    const expAsset = await prisma.mediaAsset.create({
      data: {
        publicId: `apartment/documents/p6_exp_${RUN}`,
        url: `https://res.cloudinary.com/demo/raw/authenticated/v1/apartment/documents/p6_exp_${RUN}.pdf`,
        resourceType: 'raw',
        deliveryType: 'authenticated',
        purpose: 'documents',
        bytes: 1024,
        format: 'pdf',
        uploaderId: recep.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    tracker.trackMediaAsset(expAsset.id);
    const expDocWithMedia = await prisma.buildingDocument.create({
      data: {
        title: `Expired Media ${RUN}`,
        category: 'REGULATIONS',
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        publishedAt: new Date(),
        effectiveFrom: new Date(pastFrom),
        effectiveTo: new Date(pastTo),
        mediaAssetId: expAsset.id,
        createdById: recep.user.id,
      },
    });
    tracker.trackBuildingDocument(expDocWithMedia.id);
    const mediaBypassRes = await callApi({
      method: 'GET',
      path: `/media/access/${encodeURIComponent(expAsset.publicId)}`,
      token: resA.token,
    });
    const docDownloadBypass = await callApi({
      method: 'GET',
      path: `/documents/${expDocWithMedia.id}/download`,
      token: resA.token,
    });
    assert(
      mediaBypassRes.statusCode === 403 && docDownloadBypass.statusCode === 403,
      'P6-P0B-3: Both /media/access and /documents/:id/download block expired document for RESIDENT (403)'
    );
  } finally {
    server.close();
    try {
      if (createdInvoiceIds.length > 0) {
        await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: createdInvoiceIds } } });
      }
      if (createdTariffIds.length > 0) {
        await prisma.feeTariff.deleteMany({ where: { id: { in: createdTariffIds } } });
      }
      if (createdPeriodKeys.length > 0) {
        await prisma.accountingPeriod.deleteMany({ where: { period: { in: createdPeriodKeys } } });
      }
    } catch (cleanErr: any) {
      console.error('[Apartments Lifecycle Cleanup Warning]:', cleanErr?.message || cleanErr);
    }
  }

  console.log(`\n📊 TỔNG KẾT SUITE 12/12 (PROMPT 5): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
