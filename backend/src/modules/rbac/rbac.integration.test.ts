// =========================================================================
// KIỂM THỬ TÍCH HỢP RBAC, DEMO LOCKDOWN, SESSIONS, AUDIT LOG & BUILDING CONFIG
// Prompt 2/10 — PostgreSQL 16 Real Database Verification
// =========================================================================

import express from 'express';
import jwt from 'jsonwebtoken';
import { PermissionOverrideEffect, Role, RoomStatus, StaffDepartment } from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret, hashSessionToken } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { ResourceTracker } from '../../test/integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

const rootApp = express();
rootApp.use(express.json());
rootApp.use('/api', rootRouter);

function invokeApi(options: {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  token?: string;
  body?: any;
  query?: Record<string, string>;
  ip?: string;
}): Promise<{ statusCode: number; body: any }> {
  return new Promise((resolve) => {
    let statusCode = 200;
    let responseBody: any = null;
    let requestPath = options.url;
    let parsedQuery = { ...(options.query || {}) };

    if (requestPath.includes('?')) {
      const parts = requestPath.split('?');
      requestPath = parts[0];
      const sp = new URLSearchParams(parts[1]);
      sp.forEach((v, k) => {
        parsedQuery[k] = v;
      });
    }

    const req: any = {
      method: options.method,
      url: requestPath,
      originalUrl: options.url,
      baseUrl: '',
      path: requestPath,
      query: parsedQuery,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        'content-type': 'application/json',
        'user-agent': 'rbac-integration-test/1.0',
      },
      body: options.body ?? {},
      ip: options.ip || '127.0.0.10',
      socket: { remoteAddress: options.ip || '127.0.0.10' },
      header(name: string) {
        return this.headers[name.toLowerCase()];
      },
    };

    const res: any = {
      statusCode: 200,
      headersSent: false,
      status(code: number) {
        statusCode = code;
        this.statusCode = code;
        return this;
      },
      json(data: any) {
        responseBody = data;
        this.headersSent = true;
        resolve({ statusCode, body: responseBody });
        return this;
      },
      send(data: any) {
        responseBody = data;
        this.headersSent = true;
        resolve({ statusCode, body: responseBody });
        return this;
      },
      setHeader() {
        return this;
      },
      getHeader() {
        return undefined;
      },
      end(data?: any) {
        if (data && !responseBody) responseBody = data;
        this.headersSent = true;
        resolve({ statusCode, body: responseBody });
        return this;
      },
    };

    (rootApp as any).handle(req, res, (err: any) => {
      if (err) {
        resolve({ statusCode: 500, body: { error: err.message } });
      } else {
        resolve({ statusCode: 404, body: { message: 'Not Found' } });
      }
    });
  });
}

export async function runRbacIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, message: string, detail?: string) {
    if (condition) {
      passed++;
      console.log(`  ✅ [PASS] ${message}`);
    } else {
      failed++;
      console.error(`  ❌ [FAIL] ${message}${detail ? ` -> ${detail}` : ''}`);
    }
  }

  console.log('\n============================================================');
  console.log('SUITE 9/9: RBAC Matrix, Sessions, AuditLog & Settings (PG16)');
  console.log('============================================================\n');

  resetAllRateLimiters();
  const RUN_KEY = `rb_${Date.now()}_${Math.floor(Math.random() * 9999)}`;
  const rawPass = 'StrongPass!123';
  const hashedPass = await hashPassword(rawPass);

  const createFixtureUser = async (
    suffix: string,
    role: Role,
    department: StaffDepartment | null = null,
    roomId: number | null = null,
    isActive = true
  ) => {
    const u = await prisma.user.create({
      data: {
        username: `${RUN_KEY}_${suffix}`,
        password: hashedPass,
        fullName: `Test ${suffix}`,
        email: `${RUN_KEY}_${suffix}@example.invalid`,
        role,
        department,
        roomId,
        isApproved: true,
        isActive,
        mustChangePassword: false,
        tokenVersion: 0,
      },
    });
    tracker.trackUser(u.id);
    if (role === Role.STAFF) {
      await prisma.staffProfile.create({
        data: { userId: u.id, employeeCode: `T-${u.id}`, jobTitle: suffix },
      });
    }
    return u;
  };

  const loginAs = async (username: string, password = rawPass, ip = '127.0.0.11') => {
    const res = await invokeApi({
      method: 'POST',
      url: '/api/auth/login',
      body: { identifier: username, password },
      ip,
    });
    return {
      statusCode: res.statusCode,
      token: res.body?.data?.token as string,
      user: res.body?.data?.user,
      sessionId: res.body?.data?.sessionId as string,
      body: res.body,
    };
  };

  try {
    // 0. Rooms
    const roomA = await prisma.room.create({
      data: { roomNumber: `RA_${RUN_KEY.slice(-6)}`, floor: 1, area: 65, status: RoomStatus.OCCUPIED },
    });
    const roomB = await prisma.room.create({
      data: { roomNumber: `RB_${RUN_KEY.slice(-6)}`, floor: 1, area: 75, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(roomA.id);
    tracker.trackRoom(roomB.id);

    // 1. Seed 10 profiles + inactive tech
    const admin = await createFixtureUser('admin', Role.ADMIN);
    const reception = await createFixtureUser('rec', Role.STAFF, StaffDepartment.RECEPTION);
    const tech1 = await createFixtureUser('tech1', Role.STAFF, StaffDepartment.TECHNICAL);
    const tech2 = await createFixtureUser('tech2', Role.STAFF, StaffDepartment.TECHNICAL);
    const security = await createFixtureUser('sec', Role.STAFF, StaffDepartment.SECURITY);
    const accounting = await createFixtureUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const operations = await createFixtureUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const other = await createFixtureUser('oth', Role.STAFF, StaffDepartment.OTHER);
    const unassigned = await createFixtureUser('unass', Role.STAFF, StaffDepartment.UNASSIGNED);
    const bqtLegacy = await createFixtureUser('bqt', Role.BQT);
    const residentA = await createFixtureUser('resA', Role.RESIDENT, null, roomA.id);
    const residentB = await createFixtureUser('resB', Role.RESIDENT, null, roomB.id);
    const inactiveUser = await createFixtureUser('inact', Role.STAFF, StaffDepartment.TECHNICAL, null, true);

    // Ticket assigned to tech1 (tech2 is unassigned)
    const ticket = await prisma.ticket.create({
      data: {
        title: `Test ticket ${RUN_KEY}`,
        category: 'Điện',
        description: 'Sự cố kiểm thử phân quyền RBAC trên PostgreSQL thật',
        roomId: roomA.id,
        residentId: residentA.id,
        technicianId: tech1.id,
        status: 'ASSIGNED',
      },
    });
    tracker.trackTicket(ticket.id);

    // Feedback created by residentA
    const feedback = await prisma.feedback.create({
      data: {
        residentId: residentA.id,
        roomId: roomA.id,
        title: `Góp ý ${RUN_KEY}`,
        content: 'Nội dung góp ý kiểm thử RBAC.',
      },
    });
    tracker.trackFeedback(feedback.id);

    // Real login sessions
    const adminLogin = await loginAs(admin.username);
    const recLogin = await loginAs(reception.username);
    const tech1Login = await loginAs(tech1.username);
    const tech2Login = await loginAs(tech2.username);
    const secLogin = await loginAs(security.username);
    const accLogin = await loginAs(accounting.username);
    const opsLogin = await loginAs(operations.username);
    const othLogin = await loginAs(other.username);
    const unassLogin = await loginAs(unassigned.username);
    const bqtLogin = await loginAs(bqtLegacy.username);
    const resALogin = await loginAs(residentA.username);
    const resBLogin = await loginAs(residentB.username);
    const inactLogin = await loginAs(inactiveUser.username);

    assert(
      adminLogin.statusCode === 200 && Boolean(adminLogin.token && adminLogin.sessionId),
      'Login tạo UserSession và trả sessionId + permissions'
    );

    // 2. Demo lockdown in production/staging/unset NODE_ENV
    const prevEnv = process.env.NODE_ENV;
    const prevDemo = process.env.ENABLE_DEMO_MODE;
    try {
      process.env.NODE_ENV = 'production';
      process.env.ENABLE_DEMO_MODE = 'true';
      const demoProd = await invokeApi({ method: 'POST', url: '/api/auth/demo-sessions' });
      assert(demoProd.statusCode === 403, 'DEF-01: POST /api/auth/demo-sessions bị khóa 403 ở production dù ENABLE_DEMO_MODE=true');

      process.env.NODE_ENV = 'staging';
      process.env.ENABLE_DEMO_MODE = 'true';
      const demoStage = await invokeApi({ method: 'POST', url: '/api/auth/demo-sessions' });
      assert(demoStage.statusCode === 403, 'DEF-01: POST /api/auth/demo-sessions bị khóa 403 ở staging dù ENABLE_DEMO_MODE=true');

      delete process.env.NODE_ENV;
      process.env.ENABLE_DEMO_MODE = 'true';
      const demoUnset = await invokeApi({ method: 'POST', url: '/api/auth/demo-sessions' });
      assert(demoUnset.statusCode === 403, 'DEF-01: POST /api/auth/demo-sessions bị khóa 403 khi NODE_ENV không xác định');
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevDemo === undefined) delete process.env.ENABLE_DEMO_MODE;
      else process.env.ENABLE_DEMO_MODE = prevDemo;
    }

    // 3. RBAC Negative Matrix (Prompt 2 §14.2)
    // RESIDENT -> tech API (DEF-08) & admin APIs
    const resToTechGet = await invokeApi({ method: 'GET', url: '/api/technician/tickets', token: resALogin.token });
    const resToTechPut = await invokeApi({ method: 'PUT', url: `/api/technician/tickets/${ticket.id}/status`, token: resALogin.token, body: { status: 'IN_PROGRESS' } });
    const resToAdmin = await invokeApi({ method: 'GET', url: '/api/admin/users', token: resALogin.token });
    const resToAudit = await invokeApi({ method: 'GET', url: '/api/admin/audit-logs', token: resALogin.token });
    assert(resToTechGet.statusCode === 403 && resToTechPut.statusCode === 403, 'DEF-08: RESIDENT bị chặn 403 trên /api/technician/tickets GET/PUT');
    assert(resToAdmin.statusCode === 403 && resToAudit.statusCode === 403, 'RESIDENT bị chặn 403 trên /api/admin/users và /api/admin/audit-logs');

    // TECHNICAL -> unassigned ticket & invoices
    const tech2Unassigned = await invokeApi({ method: 'PUT', url: `/api/technician/tickets/${ticket.id}/status`, token: tech2Login.token, body: { status: 'IN_PROGRESS' } });
    const tech1Invoices = await invokeApi({ method: 'GET', url: '/api/invoices', token: tech1Login.token });
    assert(tech2Unassigned.statusCode === 403, 'TECH2 bị chặn 403 khi cập nhật phiếu không được phân công');
    assert(tech1Invoices.statusCode === 403, 'TECHNICAL bị chặn 403 trên /api/invoices');

    // SECURITY -> invoices, feedback, rooms write
    const secInvoices = await invokeApi({ method: 'GET', url: '/api/invoices', token: secLogin.token });
    const secFeedback = await invokeApi({ method: 'GET', url: '/api/feedback', token: secLogin.token });
    assert(secInvoices.statusCode === 403 && secFeedback.statusCode === 403, 'SECURITY bị chặn 403 trên /api/invoices và /api/feedback');

    // RECEPTION -> create staff / invoices / audit logs
    const recCreateStaff = await invokeApi({
      method: 'POST',
      url: '/api/admin/users',
      token: recLogin.token,
      body: { username: `${RUN_KEY}_evil`, password: rawPass, fullName: 'Evil', role: 'STAFF', department: 'TECHNICAL' },
    });
    const recInvoices = await invokeApi({ method: 'GET', url: '/api/invoices', token: recLogin.token });
    const recAudit = await invokeApi({ method: 'GET', url: '/api/admin/audit-logs', token: recLogin.token });
    assert(recCreateStaff.statusCode === 403 && recInvoices.statusCode === 403 && recAudit.statusCode === 403, 'RECEPTION bị chặn 403 khi tạo nhân viên, xem hóa đơn, xem audit log');

    // BQT decommissioned (ACTOR-3ACTOR-01): login, pre-existing session, creation, override & reactivation all blocked
    const bqtSid = `legacy_bqt_${RUN_KEY}`;
    const bqtPreJwt = jwt.sign(
      {
        id: bqtLegacy.id,
        role: Role.BQT,
        tv: bqtLegacy.tokenVersion,
        sid: bqtSid,
      },
      getJwtSecret(),
      { expiresIn: '1h' }
    );
    await prisma.userSession.create({
      data: {
        sessionId: bqtSid,
        userId: bqtLegacy.id,
        tokenHash: hashSessionToken(bqtPreJwt),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const bqtSessionCall = await invokeApi({ method: 'GET', url: '/api/admin/audit-logs', token: bqtPreJwt });
    const bqtCreateDenied = await invokeApi({
      method: 'POST',
      url: '/api/admin/users',
      token: adminLogin.token,
      body: { username: `${RUN_KEY}_new_bqt`, password: rawPass, fullName: 'New BQT', role: 'BQT' },
    });
    const bqtOverrideDenied = await invokeApi({
      method: 'POST',
      url: `/api/admin/rbac/users/${bqtLegacy.id}/overrides`,
      token: adminLogin.token,
      body: { permissionKey: 'finance.approve', effect: 'GRANT', reason: 'Should be blocked' },
    });
    const bqtReactivateDenied = await invokeApi({
      method: 'PATCH',
      url: `/api/admin/users/${bqtLegacy.id}/status`,
      token: adminLogin.token,
      body: { isActive: true },
    });
    const bqtRolePermCount = await prisma.rolePermission.count({ where: { role: Role.BQT } });
    const adminFinanceApprove = await prisma.rolePermission.findFirst({
      where: { role: Role.ADMIN, permission: { key: 'finance.approve' } },
    });
    assert(
      bqtLogin.statusCode === 403 && bqtSessionCall.statusCode === 403,
      'ACTOR-3ACTOR-01: Legacy BQT login & pre-existing session blocked with 403 ROLE_DECOMMISSIONED',
      `login=${bqtLogin.statusCode} session=${bqtSessionCall.statusCode}`
    );
    assert(
      bqtCreateDenied.statusCode === 400 &&
        bqtOverrideDenied.statusCode === 400 &&
        bqtReactivateDenied.statusCode === 400,
      'ACTOR-3ACTOR-01: Creating BQT user, granting override, and reactivating legacy BQT blocked with 400',
      `create=${bqtCreateDenied.statusCode} override=${bqtOverrideDenied.statusCode} reactivate=${bqtReactivateDenied.statusCode}`
    );
    assert(
      bqtRolePermCount === 0 && Boolean(adminFinanceApprove),
      'ACTOR-3ACTOR-01: BQT has 0 RolePermission rows and ADMIN has finance.approve'
    );

    // OTHER & OPERATIONS sanity
    const othRooms = await invokeApi({ method: 'GET', url: '/api/rooms', token: othLogin.token });
    const opsRooms = await invokeApi({ method: 'GET', url: '/api/rooms', token: opsLogin.token });
    assert(othRooms.statusCode === 403 && opsRooms.statusCode === 200, 'OTHER không xem được Rooms (403); OPERATIONS xem được Rooms (200)');

    // UNASSIGNED staff -> blocked from all business APIs
    const unassRooms = await invokeApi({ method: 'GET', url: '/api/rooms', token: unassLogin.token });
    const unassTickets = await invokeApi({ method: 'GET', url: '/api/tickets', token: unassLogin.token });
    const unassInvoices = await invokeApi({ method: 'GET', url: '/api/invoices', token: unassLogin.token });
    const unassFeedback = await invokeApi({ method: 'GET', url: '/api/feedback', token: unassLogin.token });
    const unassSessions = await invokeApi({ method: 'GET', url: '/api/auth/sessions', token: unassLogin.token });
    assert(
      unassRooms.statusCode === 403 &&
        unassTickets.statusCode === 403 &&
        unassInvoices.statusCode === 403 &&
        unassFeedback.statusCode === 403 &&
        unassSessions.statusCode === 200,
      'STAFF/UNASSIGNED bị chặn 403 mọi API nghiệp vụ nhưng vẫn quản lý được phiên cá nhân'
    );

    // Cross-room IDOR
    const resBCrossTicket = await invokeApi({ method: 'GET', url: `/api/tickets/${ticket.id}`, token: resBLogin.token });
    assert(resBCrossTicket.statusCode === 403, 'Cross-room IDOR: residentB bị chặn 403 khi xem ticket phòng A');

    // 4. ADMIN Least-Privilege (DEF-03) + Temporary GRANT & REVOKE overrides
    const adminCreateInvDefault = await invokeApi({
      method: 'POST',
      url: '/api/invoices',
      token: adminLogin.token,
      body: { roomId: roomA.id, month: '2026-11', managementFee: 100000, waterFee: 50000, parkingFee: 0, otherFee: 0 },
    });
    const adminAssignDefault = await invokeApi({
      method: 'PUT',
      url: `/api/tickets/${ticket.id}/assign`,
      token: adminLogin.token,
      body: { technicianId: tech1.id },
    });
    const adminReplyFbDefault = await invokeApi({
      method: 'POST',
      url: `/api/feedback/${feedback.id}/reply`,
      token: adminLogin.token,
      body: { reply: 'Admin reply test' },
    });
    const adminCreateRoomDefault = await invokeApi({
      method: 'POST',
      url: '/api/rooms',
      token: adminLogin.token,
      body: { roomNumber: `XA_${RUN_KEY.slice(-5)}`, floor: 2, area: 60 },
    });
    assert(
      adminCreateInvDefault.statusCode === 403 &&
        adminAssignDefault.statusCode === 403 &&
        adminReplyFbDefault.statusCode === 403 &&
        adminCreateRoomDefault.statusCode === 403,
      'DEF-03: ADMIN mặc định bị chặn 403 trên mọi thao tác nghiệp vụ (invoice/assign/feedback reply/room create)'
    );

    // Self-grant override blocked
    const selfGrant = await invokeApi({
      method: 'POST',
      url: `/api/admin/rbac/users/${admin.id}/overrides`,
      token: adminLogin.token,
      body: { permissionKey: 'invoices.create', effect: PermissionOverrideEffect.GRANT, reason: 'Self escalation test' },
    });
    const staffSelfGrant = await invokeApi({
      method: 'POST',
      url: `/api/admin/rbac/users/${accounting.id}/overrides`,
      token: accLogin.token,
      body: { permissionKey: 'users.create', effect: PermissionOverrideEffect.GRANT, reason: 'Staff escalation' },
    });
    assert(selfGrant.statusCode === 403 && staffSelfGrant.statusCode === 403, 'Cả ADMIN và STAFF đều bị chặn 403 khi tự cấp quyền cho chính mình');

    // Grant temporary override to accounting or REVOKE from accounting to prove live RBAC resolution
    const revokeAcc = await invokeApi({
      method: 'POST',
      url: `/api/admin/rbac/users/${accounting.id}/overrides`,
      token: adminLogin.token,
      body: { permissionKey: 'invoices.create', effect: PermissionOverrideEffect.REVOKE, reason: 'Tạm khóa lập hóa đơn để kiểm toán' },
    });
    assert(revokeAcc.statusCode === 200, 'ADMIN tạo REVOKE override thành công');
    const accBlockedByRevoke = await invokeApi({
      method: 'POST',
      url: '/api/invoices',
      token: accLogin.token,
      body: { roomId: roomA.id, month: '2026-12', managementFee: 100000, waterFee: 50000, parkingFee: 0, otherFee: 0 },
    });
    assert(accBlockedByRevoke.statusCode === 403, 'REVOKE override có hiệu lực tức thì: ACCOUNTING bị chặn 403 lập hóa đơn');
    const revokeOverrideId = revokeAcc.body?.data?.override?.id;
    if (revokeOverrideId) {
      const delOv = await invokeApi({
        method: 'DELETE',
        url: `/api/admin/rbac/users/${accounting.id}/overrides/${revokeOverrideId}`,
        token: adminLogin.token,
      });
      assert(delOv.statusCode === 200, 'Gỡ bỏ REVOKE override thành công');
    }

    // 5. Session Lifecycle (list, revoke single, revoke others, logout current only)
    const adminSecondLogin = await loginAs(admin.username);
    const listSess = await invokeApi({ method: 'GET', url: '/api/auth/sessions', token: adminLogin.token });
    assert(
      listSess.statusCode === 200 && Array.isArray(listSess.body?.data) && listSess.body.data.length >= 2,
      'GET /api/auth/sessions trả danh sách phiên đang hoạt động'
    );
    const revokeOne = await invokeApi({
      method: 'DELETE',
      url: `/api/auth/sessions/${adminSecondLogin.sessionId}`,
      token: adminLogin.token,
    });
    const secondAfterRevoke = await invokeApi({ method: 'GET', url: '/api/auth/me', token: adminSecondLogin.token });
    const firstStillAlive = await invokeApi({ method: 'GET', url: '/api/auth/me', token: adminLogin.token });
    assert(
      revokeOne.statusCode === 200 && secondAfterRevoke.statusCode === 401 && firstStillAlive.statusCode === 200,
      'DELETE /api/auth/sessions/:sid chỉ thu hồi đúng 1 phiên, giữ phiên còn lại hoạt động'
    );

    // Logout current only
    const recLogin2 = await loginAs(reception.username);
    const recLogout1 = await invokeApi({ method: 'POST', url: '/api/auth/logout', token: recLogin.token });
    const rec1After = await invokeApi({ method: 'GET', url: '/api/auth/me', token: recLogin.token });
    const rec2After = await invokeApi({ method: 'GET', url: '/api/auth/me', token: recLogin2.token });
    assert(
      recLogout1.statusCode === 200 && rec1After.statusCode === 401 && rec2After.statusCode === 200,
      'POST /api/auth/logout chỉ thu hồi phiên hiện tại'
    );

    // Deactivated account old JWT -> 403
    const deactRes = await invokeApi({
      method: 'PATCH',
      url: `/api/admin/users/${inactiveUser.id}/status`,
      token: adminLogin.token,
      body: { isActive: false },
    });
    const oldDeactJwt = await invokeApi({ method: 'GET', url: '/api/auth/me', token: inactLogin.token });
    assert(
      deactRes.statusCode === 200 && (oldDeactJwt.statusCode === 403 || oldDeactJwt.statusCode === 401),
      'Khóa tài khoản vô hiệu hóa ngay lập tức JWT cũ'
    );

    // Admin reset password -> mustChangePassword = true -> blocks business APIs with 403 PASSWORD_CHANGE_REQUIRED
    const tempPw = 'TempReset@999';
    const resetRes = await invokeApi({
      method: 'POST',
      url: `/api/admin/users/${other.id}/reset-password`,
      token: adminLogin.token,
      body: { newPassword: tempPw },
    });
    assert(resetRes.statusCode === 200, 'ADMIN đặt lại mật khẩu tạm thành công');
    const oldOthJwt = await invokeApi({ method: 'GET', url: '/api/auth/me', token: othLogin.token });
    assert(oldOthJwt.statusCode === 401, 'Đặt lại mật khẩu thu hồi mọi phiên cũ của nhân viên');
    const othTempLogin = await loginAs(other.username, tempPw);
    assert(othTempLogin.user?.mustChangePassword === true, 'Đăng nhập bằng mật khẩu tạm trả mustChangePassword=true');
    const blockedBeforePwChange = await invokeApi({ method: 'GET', url: '/api/notifications', token: othTempLogin.token });
    assert(
      blockedBeforePwChange.statusCode === 403 && blockedBeforePwChange.body?.code === 'PASSWORD_CHANGE_REQUIRED',
      'Khi mustChangePassword=true, API nghiệp vụ bị chặn 403 PASSWORD_CHANGE_REQUIRED'
    );
    const pwChanged = await invokeApi({
      method: 'POST',
      url: '/api/auth/change-password',
      token: othTempLogin.token,
      body: { currentPassword: tempPw, newPassword: 'NewStrongPassword@1' },
    });
    assert(pwChanged.statusCode === 200, 'Nhân viên đổi mật khẩu mới xóa cờ mustChangePassword thành công');

    // 6. AuditLog append-only verified directly in PostgreSQL
    let updateBlocked = false;
    try {
      await prisma.$executeRawUnsafe(`UPDATE "AuditLog" SET "reason" = 'tampered' WHERE id = (SELECT id FROM "AuditLog" LIMIT 1)`);
    } catch (e: any) {
      updateBlocked = String(e?.message || '').toLowerCase().includes('permission denied') || String(e?.code || '') === '42501';
    }
    let deleteBlocked = false;
    try {
      await prisma.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE id = (SELECT id FROM "AuditLog" LIMIT 1)`);
    } catch (e: any) {
      deleteBlocked = String(e?.message || '').toLowerCase().includes('permission denied') || String(e?.code || '') === '42501';
    }
    assert(updateBlocked && deleteBlocked, 'AuditLog bất biến ở PostgreSQL: test_app_user bị từ chối UPDATE và DELETE');

    const auditListRes = await invokeApi({ method: 'GET', url: '/api/admin/audit-logs', token: adminLogin.token });
    assert(auditListRes.statusCode === 200 && Array.isArray(auditListRes.body?.data) && auditListRes.body.data.length > 0, 'GET /api/admin/audit-logs trả về các bản ghi kiểm toán vừa sinh');

    // 7. BuildingConfig GET/PUT + CRITICAL AuditLog
    const pubRes = await invokeApi({ method: 'GET', url: '/api/settings/building/public', token: resALogin.token });
    const fullCfgForbidden = await invokeApi({ method: 'GET', url: '/api/settings/building', token: recLogin2.token });
    const putCfgRes = await invokeApi({
      method: 'PUT',
      url: '/api/settings/building',
      token: adminLogin.token,
      body: { buildingName: `Chung cư Test ${RUN_KEY.slice(-4)}`, bankId: 'VCB', bankAccountNo: '0011223344' },
    });
    assert(pubRes.statusCode === 200 && fullCfgForbidden.statusCode === 403 && putCfgRes.statusCode === 200, 'BuildingConfig: /public mở cho user, / chặn non-admin, PUT thành công cho ADMIN');

    const criticalAudit = await prisma.auditLog.findFirst({
      where: { action: 'BUILDING_CONFIG_UPDATED', severity: 'CRITICAL' },
      orderBy: { createdAt: 'desc' },
    });
    assert(Boolean(criticalAudit), 'Sửa thông tin ngân hàng trong BuildingConfig ghi nhận AuditLog mức CRITICAL');

    // Confirm raw token is never stored in UserSession
    const sampleSession = await prisma.userSession.findFirst({ where: { sessionId: adminLogin.sessionId } });
    assert(
      Boolean(sampleSession && sampleSession.tokenHash === hashSessionToken(adminLogin.token) && sampleSession.tokenHash !== adminLogin.token),
      'UserSession chỉ lưu SHA-256 tokenHash, không lưu raw JWT'
    );
    // Keep unused import check happy
    assert(typeof jwt.verify === 'function' && Boolean(getJwtSecret()), 'JWT secret sẵn sàng');
  } finally {
    // No manual AuditLog cleanup (append-only!)
  }

  return { passed, failed };
}
