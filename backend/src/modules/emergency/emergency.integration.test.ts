// =========================================================================
// INTEGRATION TEST SUITE 10/10: PROMPT 3
// - Emergency SOS & FIRE_ALARM (persist, idempotency, race condition, routing, FALSE_ALARM)
// - Unified Ticket Type A & B, Quote Lifecycle, Maker-Checker, Concurrent Accept, Expired Quote
// - Prompt 2 Security Carry-Over: Mandatory sid (HTTP), users.manage_permissions override block,
//   residents.view_contact PII projection & search oracle prevention
// =========================================================================

import http from 'http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import {
  disconnectSessionSockets,
  emitEmergencyAlert,
  initSocketServer,
  syncUserSocketDepartment,
} from '../notifications/notifications.socket';
import {
  EmergencyAlertStatus,
  EmergencyAlertType,
  PermissionOverrideEffect,
  Role,
  RoomStatus,
  StaffDepartment,
  TicketPriority,
  TicketQuoteStatus,
  TicketStatus,
  TicketType,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

const app = express();
app.use(express.json());
app.use('/api', rootRouter);

function callApi(options: {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  token?: string;
  body?: any;
  headers?: Record<string, string>;
}): Promise<{ statusCode: number; body: any }> {
  return new Promise((resolve) => {
    let statusCode = 200;
    let requestPath = options.url;
    const query: Record<string, string> = {};
    if (requestPath.includes('?')) {
      const [p, qs] = requestPath.split('?');
      requestPath = p;
      new URLSearchParams(qs).forEach((v, k) => (query[k] = v));
    }

    const req: any = {
      method: options.method,
      url: requestPath,
      originalUrl: options.url,
      baseUrl: '',
      path: requestPath,
      query,
      headers: {
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        'content-type': 'application/json',
        'user-agent': 'prompt3-int-test/1.0',
        ...(options.headers || {}),
      },
      body: options.body ?? {},
      ip: '127.0.0.20',
      socket: { remoteAddress: '127.0.0.20' },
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
        this.headersSent = true;
        resolve({ statusCode, body: data });
        return this;
      },
      send(data: any) {
        this.headersSent = true;
        resolve({ statusCode, body: data });
        return this;
      },
      setHeader() {
        return this;
      },
      getHeader() {
        return undefined;
      },
      end(data?: any) {
        this.headersSent = true;
        resolve({ statusCode, body: data });
        return this;
      },
    };

    (app as any).handle(req, res, (err: any) => {
      resolve({ statusCode: err ? 500 : 404, body: { error: err?.message || 'Not Found' } });
    });
  });
}

export async function runEmergencyIntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  let passed = 0;
  let failed = 0;
  const assert = (cond: boolean, label: string, detail?: string) => {
    if (cond) {
      passed++;
      console.log(`  ✅ [PASS] ${label}`);
    } else {
      failed++;
      console.error(`  ❌ [FAIL] ${label}${detail ? ` — ${detail}` : ''}`);
    }
  };

  console.log('\n============================================================');
  console.log('SUITE 10/10: Emergency, Quotes, Ticket A/B & Security Gaps');
  console.log('============================================================\n');

  resetAllRateLimiters();
  const RUN = `p3_${Date.now().toString(36)}`;
  const pwHash = await hashPassword('StrongPass@123');
  const secret = getJwtSecret();

  const makeUser = async (suffix: string, role: Role, department: StaffDepartment | null = null, roomId: number | null = null) => {
    const u = await prisma.user.create({
      data: {
        username: `${RUN}_${suffix}`,
        password: pwHash,
        fullName: `P3 ${suffix}`,
        phone: role === Role.RESIDENT ? `0987${String(Math.floor(100000 + Math.random() * 899999))}` : null,
        email: `${RUN}_${suffix}@test.local`,
        role,
        department,
        roomId,
        isApproved: true,
        isActive: true,
      },
    });
    tracker.trackUser(u.id);
    const token = await createTestSessionToken(prisma, u, secret);
    return { user: u, token };
  };

  const roomA = await prisma.room.create({
    data: { roomNumber: `P3A_${RUN.slice(-4)}`, floor: 3, area: 70, status: RoomStatus.OCCUPIED },
  });
  const roomB = await prisma.room.create({
    data: { roomNumber: `P3B_${RUN.slice(-4)}`, floor: 4, area: 80, status: RoomStatus.OCCUPIED },
  });
  tracker.trackRoom(roomA.id);
  tracker.trackRoom(roomB.id);

  const admin = await makeUser('admin', Role.ADMIN);
  const rec = await makeUser('rec', Role.STAFF, StaffDepartment.RECEPTION);
  const tech = await makeUser('tech', Role.STAFF, StaffDepartment.TECHNICAL);
  const sec = await makeUser('sec', Role.STAFF, StaffDepartment.SECURITY);
  const acc = await makeUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
  const bqt = await makeUser('bqt', Role.BQT);
  const resA = await makeUser('resA', Role.RESIDENT, null, roomA.id);
  const resA2 = await makeUser('resA2', Role.RESIDENT, null, roomA.id);
  const resB = await makeUser('resB', Role.RESIDENT, null, roomB.id);

  // 1. Prompt 2 §4.1: Legacy JWT without `sid` MUST be rejected 401
  const legacyNoSidToken = jwt.sign(
    { id: admin.user.id, role: admin.user.role, tv: 0 },
    secret,
    { algorithm: 'HS256', expiresIn: '1h' }
  );
  const legacyRes = await callApi({ method: 'GET', url: '/api/auth/me', token: legacyNoSidToken });
  assert(legacyRes.statusCode === 401, 'SEC-4.1: JWT thiếu sid bị từ chối 401 (không fallback legacy)');

  // 2. Prompt 2 §4.2: Override users.manage_permissions blocked & non-ADMIN blocked
  const nonAdminOv = await callApi({
    method: 'POST',
    url: `/api/admin/rbac/users/${tech.user.id}/overrides`,
    token: rec.token,
    body: { permissionKey: 'rooms.create', effect: PermissionOverrideEffect.GRANT, reason: 'Try escalation' },
  });
  assert(nonAdminOv.statusCode === 403, 'SEC-4.2: STAFF không phải ADMIN bị chặn 403 gọi endpoint override');

  const permEscalation = await callApi({
    method: 'POST',
    url: `/api/admin/rbac/users/${rec.user.id}/overrides`,
    token: admin.token,
    body: { permissionKey: 'users.manage_permissions', effect: PermissionOverrideEffect.GRANT, reason: 'Escalate perm manager' },
  });
  assert(permEscalation.statusCode === 403, 'SEC-4.2: Chặn cấp users.manage_permissions qua UserPermissionOverride (403)');

  const wildcardOv = await callApi({
    method: 'POST',
    url: `/api/admin/rbac/users/${rec.user.id}/overrides`,
    token: admin.token,
    body: { permissionKey: '*', effect: PermissionOverrideEffect.GRANT, reason: 'Wildcard attack' },
  });
  assert(wildcardOv.statusCode === 400, 'SEC-4.2: Chặn wildcard * trong override (400)');

  // 3. Prompt 2 §4.3: PII projection (`residents.view_contact`) & search oracle prevention
  const secResidents = await callApi({ method: 'GET', url: `/api/apartments/residents?search=${encodeURIComponent(resA.user.username)}`, token: sec.token });
  const secRow = secResidents.body?.data?.find((r: any) => r.id === resA.user.id);
  assert(secResidents.statusCode === 200 && secRow && !('phone' in secRow) && !('email' in secRow), 'SEC-4.3: SECURITY không nhận phone/email từ Residents API');

  const secPhoneOracle = await callApi({ method: 'GET', url: `/api/apartments/residents?search=${encodeURIComponent(resA.user.phone)}`, token: sec.token });
  assert(secPhoneOracle.statusCode === 200 && (secPhoneOracle.body?.data?.length ?? 0) === 0, 'SEC-4.3: SECURITY không thể dùng phone làm search oracle');

  const accResidents = await callApi({ method: 'GET', url: `/api/apartments/residents?search=${encodeURIComponent(resA.user.username)}`, token: acc.token });
  const accRow = accResidents.body?.data?.find((r: any) => r.id === resA.user.id);
  assert(accResidents.statusCode === 200 && accRow && !('phone' in accRow) && !('email' in accRow), 'SEC-4.3: ACCOUNTING không nhận phone/email từ Residents API');

  const recResidents = await callApi({ method: 'GET', url: `/api/apartments/residents?search=${encodeURIComponent(resA.user.username)}`, token: rec.token });
  const recRow = recResidents.body?.data?.find((r: any) => r.id === resA.user.id);
  assert(recResidents.statusCode === 200 && recRow?.phone === resA.user.phone && recRow?.email === resA.user.email, 'SEC-4.3: RECEPTION có residents.view_contact nhận được thông tin liên hệ');

  // 4. Unified Ticket Type B (PAID_REPAIR) + Quotes + Maker-Checker + Race Condition + Strict Resident Ownership
  const createPaid = await callApi({
    method: 'POST',
    url: '/api/tickets',
    token: resA.token,
    body: {
      title: 'Thay van nước riêng trong căn hộ',
      category: 'Nước',
      description: 'Cần thay van nước nóng trong phòng tắm master.',
      ticketType: TicketType.PAID_REPAIR,
      priority: TicketPriority.HIGH,
    },
  });
  const paidTicketId = createPaid.body?.data?.id;
  if (paidTicketId) tracker.trackTicket(paidTicketId);
  assert(
    createPaid.statusCode === 201 &&
      createPaid.body?.data?.ticketType === TicketType.PAID_REPAIR &&
      createPaid.body?.data?.priority === TicketPriority.HIGH &&
      Boolean(createPaid.body?.data?.slaDueAt),
    'TICKET-B01: Tạo Ticket PAID_REPAIR kèm priority & SLA thành công'
  );

  // Strict resident ownership: co-resident resA2 in the SAME roomA MUST NOT see resA's ticket!
  const coResDetail = await callApi({ method: 'GET', url: `/api/tickets/${paidTicketId}`, token: resA2.token });
  assert(coResDetail.statusCode === 403, 'IDOR-P3: Đồng cư dân cùng phòng không xem được Ticket của cư dân khác (403)');

  // PAID_REPAIR gate: cannot assign technician before ACCEPTED quote!
  const prematureAssign = await callApi({
    method: 'PUT',
    url: `/api/tickets/${paidTicketId}/assign`,
    token: rec.token,
    body: { technicianId: tech.user.id },
  });
  assert(
    prematureAssign.statusCode === 409 && prematureAssign.body?.code === 'QUOTE_ACCEPTANCE_REQUIRED',
    'QUOTE-GATE: Chặn phân công Ticket PAID_REPAIR khi chưa có báo giá ACCEPTED (409)'
  );

  // Technical creates estimate v1 -> Accounting creates official quote v2 (supersedes v1!)
  const estRes = await callApi({
    method: 'POST',
    url: `/api/tickets/${paidTicketId}/quotes`,
    token: tech.token,
    body: {
      lines: [{ description: 'Ước tính van đồng', quantity: 1, unit: 'cái', unitPrice: 150000 }],
      note: 'Đề xuất vật tư',
    },
  });
  const q1Id = estRes.body?.data?.id;
  if (q1Id) tracker.trackTicketQuote(q1Id);
  assert(estRes.statusCode === 201 && estRes.body?.data?.version === 1, 'QUOTE-01: TECHNICAL tạo ước tính v1 thành công');

  const q2Res = await callApi({
    method: 'POST',
    url: `/api/tickets/${paidTicketId}/quotes`,
    token: acc.token,
    body: {
      lines: [
        { description: 'Van khóa đồng chịu nhiệt', quantity: 2, unit: 'cái', unitPrice: 150000 },
        { description: 'Nhân công lắp đặt', quantity: 1, unit: 'lần', unitPrice: 200000 },
      ],
      totalAmount: 999, // forged total ignored!
    },
  });
  const q2Id = q2Res.body?.data?.id;
  if (q2Id) tracker.trackTicketQuote(q2Id);
  assert(
    q2Res.statusCode === 201 &&
      q2Res.body?.data?.version === 2 &&
      q2Res.body?.data?.totalAmount === '500000.00',
    'QUOTE-02: ACCOUNTING tạo v2 (supersede v1), server tự tính Decimal 500000.00'
  );

  // Submit v2 -> Maker-Checker: acc cannot approve own quote -> Admin approves -> Reception sends
  const subRes = await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/submit`, token: acc.token });
  assert(subRes.statusCode === 200 && subRes.body?.data?.status === TicketQuoteStatus.PENDING_APPROVAL, 'QUOTE-03: Trình duyệt v2 sang PENDING_APPROVAL');

  const sendWithoutApprove = await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/send`, token: rec.token });
  assert(sendWithoutApprove.statusCode === 409, 'QUOTE-04: Chặn gửi báo giá chưa được phê duyệt nội bộ (409)');

  const approveSelfCheck = await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/approve`, token: admin.token, body: { reason: 'Giá hợp lý' } });
  assert(approveSelfCheck.statusCode === 200 && approveSelfCheck.body?.data?.approvedById === admin.user.id, 'QUOTE-05: ADMIN phê duyệt báo giá do ACCOUNTING tạo (Maker-Checker PASS)');

  const sendRes = await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/send`, token: rec.token });
  assert(sendRes.statusCode === 200 && sendRes.body?.data?.status === TicketQuoteStatus.SENT, 'QUOTE-06: Gửi báo giá v2 cho cư dân thành công');

  // Cannot edit SENT quote
  const editSent = await callApi({
    method: 'PUT',
    url: `/api/tickets/${paidTicketId}/quotes/${q2Id}`,
    token: acc.token,
    body: { lines: [{ description: 'Tamper', quantity: 1, unit: 'lần', unitPrice: 1 }] },
  });
  assert(editSent.statusCode === 409, 'QUOTE-07: Chặn sửa trực tiếp báo giá đã SENT (409)');

  // Other resident resB cannot respond
  const otherResResp = await callApi({
    method: 'POST',
    url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/respond`,
    token: resB.token,
    body: { decision: 'ACCEPT' },
  });
  assert(otherResResp.statusCode === 403, 'QUOTE-08: Cư dân khác bị chặn 403 phản hồi báo giá');

  // Superseded v1 cannot be accepted
  const acceptOld = await callApi({
    method: 'POST',
    url: `/api/tickets/${paidTicketId}/quotes/${q1Id}/respond`,
    token: resA.token,
    body: { decision: 'ACCEPT' },
  });
  assert(acceptOld.statusCode === 409, 'QUOTE-09: Chặn chấp nhận báo giá cũ đã SUPERSEDED (409)');

  // Concurrent ACCEPT + REJECT race on v2
  const [raceA, raceB] = await Promise.all([
    callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/respond`, token: resA.token, body: { decision: 'ACCEPT' } }),
    callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q2Id}/respond`, token: resA.token, body: { decision: 'REJECT' } }),
  ]);
  const statuses = [raceA.statusCode, raceB.statusCode].sort();
  assert(statuses[0] === 200 && statuses[1] === 409, 'QUOTE-RACE: Tranh chấp ACCEPT/REJECT đồng thời: đúng 1 thành công (200), 1 xung đột (409)');

  // Ensure quote ends ACCEPTED for assign gate verification (if REJECT won race, create v3 quickly)
  let currentAccepted = await prisma.ticketQuote.findFirst({ where: { ticketId: paidTicketId, status: TicketQuoteStatus.ACCEPTED } });
  if (!currentAccepted) {
    const q3 = await callApi({
      method: 'POST',
      url: `/api/tickets/${paidTicketId}/quotes`,
      token: acc.token,
      body: { lines: [{ description: 'Báo giá chốt lại', quantity: 1, unit: 'lần', unitPrice: 500000 }] },
    });
    const q3Id = q3.body?.data?.id;
    if (q3Id) tracker.trackTicketQuote(q3Id);
    await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q3Id}/submit`, token: acc.token });
    await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q3Id}/approve`, token: admin.token });
    await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q3Id}/send`, token: rec.token });
    await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/quotes/${q3Id}/respond`, token: resA.token, body: { decision: 'ACCEPT' } });
    currentAccepted = await prisma.ticketQuote.findFirst({ where: { ticketId: paidTicketId, status: TicketQuoteStatus.ACCEPTED } });
  }

  const assignAfterAccept = await callApi({
    method: 'PUT',
    url: `/api/tickets/${paidTicketId}/assign`,
    token: rec.token,
    body: { technicianId: tech.user.id },
  });
  assert(Boolean(currentAccepted) && assignAfterAccept.statusCode === 200, 'QUOTE-GATE-PASS: Sau khi có báo giá ACCEPTED, phân công kỹ thuật viên thành công (200)');

  // Internal note hidden from resident in history
  await callApi({ method: 'POST', url: `/api/tickets/${paidTicketId}/notes`, token: rec.token, body: { content: 'Ghi chú nội bộ mật cho kỹ thuật', isInternal: true } });
  const resHistory = await callApi({ method: 'GET', url: `/api/tickets/${paidTicketId}/history`, token: resA.token });
  const staffHistory = await callApi({ method: 'GET', url: `/api/tickets/${paidTicketId}/history`, token: rec.token });
  assert(
    resHistory.statusCode === 200 &&
      !(resHistory.body?.data || []).some((h: any) => h.isInternal === true) &&
      (staffHistory.body?.data || []).some((h: any) => h.isInternal === true),
    'HISTORY-01: Ghi chú nội bộ ẩn khỏi RESIDENT nhưng hiển thị đầy đủ cho nhân sự'
  );

  // Cancel uses CANCELLED (never CLOSED)
  const cancelTicket = await callApi({
    method: 'POST',
    url: '/api/tickets',
    token: resA.token,
    body: { category: 'Khác', description: 'Phiếu sẽ được cư dân tự hủy ngay' },
  });
  const cancelTicketId = cancelTicket.body?.data?.id;
  if (cancelTicketId) tracker.trackTicket(cancelTicketId);
  const cancelRes = await callApi({ method: 'POST', url: `/api/tickets/${cancelTicketId}/cancel`, token: resA.token, body: { reason: 'Tự khắc phục được' } });
  assert(cancelRes.statusCode === 200 && cancelRes.body?.data?.status === TicketStatus.CANCELLED, 'TICKET-CANCEL: Hủy phiếu chuyển đúng sang CANCELLED (không dùng CLOSED)');

  // 5. Emergency Alerts (SOS & FIRE_ALARM) + Idempotency + Concurrency + Routing Scope
  const nonResTrigger = await callApi({ method: 'POST', url: '/api/emergency-alerts', token: sec.token, body: { type: EmergencyAlertType.SOS } });
  assert(nonResTrigger.statusCode === 403, 'EMR-INT-01: Chỉ RESIDENT mới được kích hoạt cảnh báo khẩn cấp (403)');

  const idemKey = `emr-${RUN}`;
  const sos1 = await callApi({
    method: 'POST',
    url: '/api/emergency-alerts',
    token: resA.token,
    headers: { 'idempotency-key': idemKey },
    body: { type: EmergencyAlertType.SOS, roomId: roomB.id, triggeredById: resB.user.id, message: 'Cần hỗ trợ y tế' },
  });
  const sos2 = await callApi({
    method: 'POST',
    url: '/api/emergency-alerts',
    token: resA.token,
    headers: { 'idempotency-key': idemKey },
    body: { type: EmergencyAlertType.SOS, roomId: roomB.id, triggeredById: resB.user.id, message: 'Cần hỗ trợ y tế' },
  });
  const sosId = sos1.body?.data?.id;
  if (sosId) tracker.trackEmergencyAlert(sosId);
  assert(
    sos1.statusCode === 201 &&
      sos1.body?.data?.roomId === roomA.id &&
      sos1.body?.data?.triggeredById === resA.user.id &&
      sos2.body?.data?.id === sosId,
    'EMR-INT-02: SOS tự gắn roomId/triggeredById từ DB (chống giả mạo) và idempotent theo key'
  );

  // TECHNICAL cannot see SOS
  const techGetSos = await callApi({ method: 'GET', url: `/api/emergency-alerts/${sosId}`, token: tech.token });
  assert(techGetSos.statusCode === 403, 'EMR-INT-03: TECHNICAL bị chặn 403 khi xem cảnh báo SOS');

  // Other resident cannot see resA's SOS
  const otherResSos = await callApi({ method: 'GET', url: `/api/emergency-alerts/${sosId}`, token: resB.token });
  assert(otherResSos.statusCode === 403, 'EMR-INT-04: Cư dân khác bị chặn 403 xem cảnh báo SOS');

  // Concurrent acknowledge: exactly 1 succeeds (200), 1 gets 409
  const [ack1, ack2] = await Promise.all([
    callApi({ method: 'PATCH', url: `/api/emergency-alerts/${sosId}/acknowledge`, token: sec.token }),
    callApi({ method: 'PATCH', url: `/api/emergency-alerts/${sosId}/acknowledge`, token: admin.token }),
  ]);
  const ackCodes = [ack1.statusCode, ack2.statusCode].sort();
  assert(ackCodes[0] === 200 && ackCodes[1] === 409, 'EMR-INT-05: Concurrent acknowledge: đúng 1 thành công (200), 1 xung đột (409)');

  // FALSE_ALARM without note rejected
  const badFalseAlarm = await callApi({
    method: 'PATCH',
    url: `/api/emergency-alerts/${sosId}/resolve`,
    token: sec.token,
    body: { status: EmergencyAlertStatus.FALSE_ALARM, resolutionNote: 'no' },
  });
  assert(badFalseAlarm.statusCode === 400, 'EMR-INT-06: Từ chối FALSE_ALARM thiếu lý do xác minh (400)');

  const goodResolve = await callApi({
    method: 'PATCH',
    url: `/api/emergency-alerts/${sosId}/resolve`,
    token: sec.token,
    body: { status: EmergencyAlertStatus.FALSE_ALARM, resolutionNote: 'Đã gọi điện xác minh cư dân bấm nhầm' },
  });
  assert(goodResolve.statusCode === 200 && goodResolve.body?.data?.status === EmergencyAlertStatus.FALSE_ALARM, 'EMR-INT-07: Đóng FALSE_ALARM có lý do thành công');

  // BQT cannot resolve emergency
  const bqtResolve = await callApi({
    method: 'PATCH',
    url: `/api/emergency-alerts/${sosId}/resolve`,
    token: bqt.token,
    body: { status: EmergencyAlertStatus.RESOLVED },
  });
  assert(bqtResolve.statusCode === 403, 'EMR-INT-08: BQT bị chặn 403 xử lý cảnh báo khẩn cấp');

  // FIRE_ALARM visible to TECHNICAL (without phone PII)
  const fire = await callApi({
    method: 'POST',
    url: '/api/emergency-alerts',
    token: resA.token,
    body: { type: EmergencyAlertType.FIRE_ALARM, locationNote: 'Hành lang tầng 3' },
  });
  const fireId = fire.body?.data?.id;
  if (fireId) tracker.trackEmergencyAlert(fireId);
  const techGetFire = await callApi({ method: 'GET', url: `/api/emergency-alerts/${fireId}`, token: tech.token });
  assert(
    fire.statusCode === 201 &&
      techGetFire.statusCode === 200 &&
      !('phone' in (techGetFire.body?.data?.triggeredBy || {})),
    'EMR-INT-09: FIRE_ALARM hiển thị cho TECHNICAL để phối hợp nhưng ẩn SĐT cư dân'
  );

  // Confirm no DELETE endpoint exists
  const delAttempt = await callApi({ method: 'DELETE', url: `/api/emergency-alerts/${fireId}`, token: admin.token });
  assert(delAttempt.statusCode === 404, 'EMR-INT-10: Không tồn tại API xóa cứng EmergencyAlert');

  // Ensure Accounting (no residents.view_contact) sees PAID_REPAIR ticket list without phone/email
  const accTickets = await callApi({ method: 'GET', url: '/api/tickets', token: acc.token });
  const accTicket = (accTickets.body?.data || []).find((t: any) => t.id === paidTicketId);
  assert(
    accTickets.statusCode === 200 &&
      Boolean(accTicket) &&
      !('phone' in (accTicket.resident || {})) &&
      !('email' in (accTicket.resident || {})),
    'PII-TICKET: ACCOUNTING xem danh sách Ticket PAID_REPAIR nhưng KHÔNG lộ phone/email cư dân'
  );

  // 6. Live Socket.IO Realtime Hardening Tests
  // - Reject handshake missing sid
  // - disconnectSessionSockets only disconnects target session (keeps session 2 alive)
  // - SOS reaches ADMIN/SECURITY/RECEPTION only (NEVER TECHNICAL or RESIDENT)
  // - FIRE_ALARM reaches ADMIN/SECURITY/RECEPTION/TECHNICAL (NEVER RESIDENT)
  // - syncUserSocketDepartment removes old dept:SECURITY and adds dept:TECHNICAL + emits permissions:updated
  const server = http.createServer(app);
  const ioServer = initSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const socketUrl = `http://127.0.0.1:${port}`;
  const clients: ClientSocket[] = [];

  const connectClient = (token: string) =>
    new Promise<{ ok: boolean; socket?: ClientSocket; error?: string }>((resolve) => {
      const c = ioClient(socketUrl, {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        timeout: 4000,
      });
      clients.push(c);
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 4500);
      c.once('connect', () => {
        clearTimeout(timer);
        resolve({ ok: true, socket: c });
      });
      c.once('connect_error', (err) => {
        clearTimeout(timer);
        resolve({ ok: false, error: err?.message || 'connect_error' });
      });
    });

  try {
    // 6.1 Handshake without sid rejected
    const noSidConn = await connectClient(legacyNoSidToken);
    assert(noSidConn.ok === false, 'RT-01: Socket.IO từ chối JWT thiếu sid');

    // 6.2 Connect 2 sessions of same admin + sec + rec + tech + resB
    const adminToken2 = await createTestSessionToken(prisma, admin.user, secret);
    const adminSid1 = (jwt.decode(admin.token) as any).sid as string;
    const [cAdm1, cAdm2, cSec, cRec, cTech, cResB] = await Promise.all([
      connectClient(admin.token),
      connectClient(adminToken2),
      connectClient(sec.token),
      connectClient(rec.token),
      connectClient(tech.token),
      connectClient(resB.token),
    ]);
    assert(
      cAdm1.ok && cAdm2.ok && cSec.ok && cRec.ok && cTech.ok && cResB.ok,
      'RT-02: Kết nối Socket.IO thành công cho tất cả actor với sid hợp lệ'
    );

    // 6.3 SOS routing: ADMIN, SECURITY, RECEPTION receive; TECHNICAL & RESIDENT do NOT
    const sosReceived = new Set<string>();
    cAdm1.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90001) sosReceived.add('ADMIN'); });
    cSec.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90001) sosReceived.add('SECURITY'); });
    cRec.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90001) sosReceived.add('RECEPTION'); });
    cTech.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90001) sosReceived.add('TECHNICAL'); });
    cResB.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90001) sosReceived.add('RESIDENT'); });

    const basePayload = {
      id: 90001,
      type: 'SOS' as const,
      status: 'ACTIVE',
      roomId: roomA.id,
      roomNumber: roomA.roomNumber,
      floor: roomA.floor,
      locationNote: null,
      message: 'SOS routing test',
      triggeredById: resA.user.id,
      triggeredByName: resA.user.fullName,
      acknowledgedById: null,
      acknowledgedAt: null,
      respondingAt: null,
      resolvedById: null,
      resolvedAt: null,
      resolutionNote: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    emitEmergencyAlert('emergency:alert', basePayload);
    await new Promise((r) => setTimeout(r, 150));
    assert(
      sosReceived.has('ADMIN') &&
        sosReceived.has('SECURITY') &&
        sosReceived.has('RECEPTION') &&
        !sosReceived.has('TECHNICAL') &&
        !sosReceived.has('RESIDENT'),
      'RT-03: SOS chỉ phát tới ADMIN/SECURITY/RECEPTION (không tới TECHNICAL hay RESIDENT)'
    );

    // 6.4 FIRE_ALARM routing: adds TECHNICAL, still NEVER RESIDENT
    const fireReceived = new Set<string>();
    cAdm1.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90002) fireReceived.add('ADMIN'); });
    cSec.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90002) fireReceived.add('SECURITY'); });
    cRec.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90002) fireReceived.add('RECEPTION'); });
    cTech.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90002) fireReceived.add('TECHNICAL'); });
    cResB.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90002) fireReceived.add('RESIDENT'); });
    emitEmergencyAlert('emergency:alert', { ...basePayload, id: 90002, type: 'FIRE_ALARM' });
    await new Promise((r) => setTimeout(r, 150));
    assert(
      fireReceived.has('ADMIN') &&
        fireReceived.has('SECURITY') &&
        fireReceived.has('RECEPTION') &&
        fireReceived.has('TECHNICAL') &&
        !fireReceived.has('RESIDENT'),
      'RT-04: FIRE_ALARM phát tới ADMIN/SECURITY/RECEPTION/TECHNICAL (không tới RESIDENT)'
    );

    // 6.5 Department resync: move SECURITY -> TECHNICAL; must receive permissions:updated and stop getting SOS
    let gotPermUpdate = false;
    let movedGotSos = false;
    cSec.socket!.on('permissions:updated', () => { gotPermUpdate = true; });
    cSec.socket!.on('emergency:alert', (p: any) => { if (p?.id === 90003) movedGotSos = true; });
    await syncUserSocketDepartment(sec.user.id, Role.STAFF, StaffDepartment.TECHNICAL);
    emitEmergencyAlert('emergency:alert', { ...basePayload, id: 90003, type: 'SOS' });
    await new Promise((r) => setTimeout(r, 150));
    assert(gotPermUpdate && !movedGotSos, 'RT-05: Chuyển SECURITY -> TECHNICAL cập nhật Socket room & phát permissions:updated (ngừng nhận SOS)');

    // 6.6 Single-session disconnect keeps second device alive
    let adm1Disconnected = false;
    let adm2Disconnected = false;
    cAdm1.socket!.on('disconnect', () => { adm1Disconnected = true; });
    cAdm2.socket!.on('disconnect', () => { adm2Disconnected = true; });
    await disconnectSessionSockets(adminSid1, 'SESSION_REVOKED');
    await new Promise((r) => setTimeout(r, 150));
    assert(
      adm1Disconnected && !adm2Disconnected && cAdm2.socket!.connected,
      'RT-06: Thu hồi 1 session chỉ ngắt đúng socket của session đó, giữ nguyên phiên thiết bị khác'
    );
  } finally {
    for (const c of clients) {
      try { c.removeAllListeners(); c.disconnect(); } catch {}
    }
    ioServer.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nEmergency/Quotes/Security Integration Result: ${passed} PASS | ${failed} FAIL`);
  return { passed, failed };
}
