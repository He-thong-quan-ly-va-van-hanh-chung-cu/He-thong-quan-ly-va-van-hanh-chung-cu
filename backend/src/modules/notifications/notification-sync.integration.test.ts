// =========================================================================
// INTEGRATION TEST SUITE 15/15: PROMPT 8/10 (POSTGRESQL 16)
// Covers:
//   - Unified Notification audience isolation (BUILDING, ROOM, DEPARTMENT, ROLE, USER, MULTI, UNRESOLVED_LEGACY)
//   - Legacy roomNumber rename preserves resident Notification & Activity scope via targetRoomId
//   - NotificationRead persistence, idempotency, concurrent dual-tab mark-read, mark-all cutoff
//   - ActivityKey read state, cross-user isolation, one-time legacy import idempotency
//   - Feedback_repliedById_idx existence in pg_indexes
//   - Recoverable MediaAsset orphan cleanup across ALL relations + announcements protection
//   - Concurrent dual cleanup workers & retryable DELETE_FAILED / 'not found' idempotency
//   - Media access hardening (unconfirmed/claimed blocked, sensitive SecurityLog even with media.view_all)
//   - Expired IdempotencyRecord (IN_PROGRESS grace) & UserSession (30d retention) cleanup
// =========================================================================

import http from 'http';
import crypto from 'crypto';
import express from 'express';
import { io as ioClient, Socket as ClientSocket } from 'socket.io-client';
import {
  DocumentCategory,
  MediaCleanupStatus,
  NotificationTargetScope,
  Role,
  RoomStatus,
  SecurityLogEventType,
  StaffDepartment,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { hashPassword } from '../../common/utils/security';
import { getJwtSecret } from '../../common/middleware/auth';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';
import { reconcileOrphanedMediaAssets } from '../media/media-cleanup.service';
import {
  cleanupExpiredIdempotencyRecords,
  cleanupExpiredUserSessions,
} from '../../common/services/expired-records-cleanup.service';
import { getRecentActivityWithReadState } from './activity.service';
import { initSocketServer } from './notifications.socket';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runPrompt08IntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 15/15: PROMPT 8 (NOTIFICATIONS, READ STATE, MEDIA & CLEANUP)');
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
  const ioServer = initSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const socketOrigin = `http://127.0.0.1:${addr.port}`;
  const baseUrl = `${socketOrigin}/api`;

  const callApi = async (opts: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    body?: any;
  }) => {
    const res = await fetch(`${baseUrl}${opts.path}`, {
      method: opts.method,
      headers: {
        'content-type': 'application/json',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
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

  const RUN = `p8_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  try {
    const pwdHash = await hashPassword('Test@12345');
    const mkUser = async (
      suffix: string,
      role: Role,
      department: StaffDepartment | null = null,
      roomId: number | null = null
    ) => {
      const user = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`,
          password: pwdHash,
          fullName: `P8 ${suffix}`,
          role,
          department,
          roomId,
          isActive: true,
          isApproved: true,
        },
      });
      tracker.trackUser(user.id);
      const token = await createTestSessionToken(prisma, user, getJwtSecret());
      return { user, token };
    };

    const roomA = await prisma.room.create({
      data: { roomNumber: `P8A-${RUN.slice(-5)}`, floor: 8, area: 70, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(roomA.id);
    const roomB = await prisma.room.create({
      data: { roomNumber: `P8B-${RUN.slice(-5)}`, floor: 8, area: 70, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(roomB.id);

    const admin = await mkUser('admin', Role.ADMIN);
    const admin2 = await mkUser('admin2', Role.ADMIN);
    const tech = await mkUser('tech', Role.STAFF, StaffDepartment.TECHNICAL);
    const rec = await mkUser('rec', Role.STAFF, StaffDepartment.RECEPTION);
    const sec = await mkUser('sec', Role.STAFF, StaffDepartment.SECURITY);
    const acc = await mkUser('acc', Role.STAFF, StaffDepartment.ACCOUNTING);
    const ops = await mkUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const resA = await mkUser('resA', Role.RESIDENT, null, roomA.id);
    const resB = await mkUser('resB', Role.RESIDENT, null, roomB.id);

    // ------------------------------------------------------------------
    // 1. DATABASE INDEX & UNIFIED AUDIENCE ISOLATION
    // ------------------------------------------------------------------
    console.log('1. Indexes & Unified Audience Isolation:');
    const idxRows: any[] = await prisma.$queryRawUnsafe(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Feedback' AND indexname = 'Feedback_repliedById_idx'`
    );
    assert(idxRows.length === 1, 'P8-IDX-1: Feedback_repliedById_idx exists in PostgreSQL');

    const bldRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 Building ${RUN}`, content: 'Thông báo chung toàn tòa nhà P8.', targetScope: 'BUILDING', priority: 'HIGH' },
    });
    const bldId = bldRes.body?.data?.id;
    if (bldId) tracker.trackNotification(bldId);

    const roomARes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 RoomA ${RUN}`, content: 'Thông báo riêng căn hộ A.', targetScope: 'ROOM', targetRoomId: roomA.id },
    });
    const roomAId = roomARes.body?.data?.id;
    if (roomAId) tracker.trackNotification(roomAId);

    const techRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 TechOnly ${RUN}`, content: 'Chỉ gửi bộ phận kỹ thuật.', targetScope: 'DEPARTMENT', targetDepartment: 'TECHNICAL' },
    });
    const techId = techRes.body?.data?.id;
    if (techId) tracker.trackNotification(techId);

    const multiRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: {
        title: `P8 Contracts ${RUN}`,
        content: 'Cảnh báo hợp đồng nội bộ P8.',
        targetScope: 'MULTI',
        audiencePreset: 'INTERNAL_CONTRACTS',
        priority: 'URGENT',
        entityType: 'Contract',
        targetPath: '/contracts',
      },
    });
    const multiId = multiRes.body?.data?.id;
    if (multiId) tracker.trackNotification(multiId);

    const userRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 DirectUser ${RUN}`, content: 'Tin riêng cho cư dân A.', targetScope: 'USER', targetUserId: resA.user.id },
    });
    const userIdNotif = userRes.body?.data?.id;
    if (userIdNotif) tracker.trackNotification(userIdNotif);

    const roleRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 RoleBQT ${RUN}`, content: 'Bị chặn gửi vai trò BQT.', targetScope: 'ROLE', targetRole: 'BQT' },
    });
    assert(roleRes.statusCode === 400, 'P8-AUD-BQT: Reject creating ROLE:BQT notification (400)');

    const roleAdminRes = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 RoleAdmin ${RUN}`, content: 'Chỉ gửi vai trò ADMIN.', targetScope: 'ROLE', targetRole: 'ADMIN' },
    });
    const roleIdNotif = roleAdminRes.body?.data?.id;
    if (roleIdNotif) tracker.trackNotification(roleIdNotif);

    // Direct DB unresolved legacy row (fail-closed)
    const legacyUnresolved = await prisma.notification.create({
      data: {
        title: `P8 Unresolved ${RUN}`,
        content: 'Legacy unresolved room string.',
        targetScope: NotificationTargetScope.UNRESOLVED_LEGACY,
        targetRoom: 'GHOST_ROOM_ZZZ',
        targetRoomId: null,
        authorId: admin.user.id,
      },
    });
    tracker.trackNotification(legacyUnresolved.id);

    const badPath = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: 'Bad Link', content: 'Testing evil deep link', targetScope: 'BUILDING', targetPath: 'javascript:alert(1)' },
    });
    assert(badPath.statusCode === 400, 'P8-AUD-1: Reject unsafe deep-link targetPath (400)');

    const getIds = async (token: string) => {
      const r = await callApi({ method: 'GET', path: '/notifications?limit=50', token });
      return new Set<number>((r.body?.data || []).map((n: any) => n.id));
    };
    const [techIds, recIds, secIds, accIds, opsIds, admin2Ids, resAIds, resBIds] = await Promise.all([
      getIds(tech.token),
      getIds(rec.token),
      getIds(sec.token),
      getIds(acc.token),
      getIds(ops.token),
      getIds(admin2.token),
      getIds(resA.token),
      getIds(resB.token),
    ]);

    assert(
      techIds.has(techId) && techIds.has(bldId) && !recIds.has(techId) && !secIds.has(techId) && !accIds.has(techId) && !resAIds.has(techId),
      'P8-AUD-2: DEPARTMENT:TECHNICAL strictly isolated from RECEPTION/SECURITY/ACCOUNTING/RESIDENT'
    );
    assert(
      accIds.has(multiId) && opsIds.has(multiId) && admin2Ids.has(multiId) && !resAIds.has(multiId) && !secIds.has(multiId) && !techIds.has(multiId),
      'P8-AUD-3: MULTI internal contracts reaches ADMIN/ACCOUNTING/OPERATIONS only'
    );
    assert(
      resAIds.has(roomAId) && resAIds.has(userIdNotif) && !resBIds.has(roomAId) && !resBIds.has(userIdNotif) && admin2Ids.has(roleIdNotif) && !resAIds.has(roleIdNotif),
      'P8-AUD-4: ROOM, USER & ROLE scopes strictly isolated'
    );
    assert(
      !resAIds.has(legacyUnresolved.id) && !techIds.has(legacyUnresolved.id) && !admin2Ids.has(legacyUnresolved.id),
      'P8-AUD-5: UNRESOLVED_LEGACY fails closed in inbox for every role'
    );

    // Room rename preserves resident Notification & Activity feed via targetRoomId
    const newRoomName = `P8A2-${RUN.slice(-5)}`;
    await prisma.room.update({ where: { id: roomA.id }, data: { roomNumber: newRoomName } });
    const resAAfterRename = await getIds(resA.token);
    const resAActivity = await getRecentActivityWithReadState(
      { id: resA.user.id, role: Role.RESIDENT, roomId: roomA.id },
      50,
      prisma
    );
    assert(
      resAAfterRename.has(roomAId) && resAActivity.items.some((i) => i.notificationId === roomAId),
      'P8-AUD-6: Room rename preserves resident notification & activity feed via immutable targetRoomId'
    );

    // ------------------------------------------------------------------
    // 2. SERVER-SIDE NotificationRead, CONCURRENCY, CUTOFF & CROSS-USER
    // ------------------------------------------------------------------
    console.log('\n2. Server-Side NotificationRead & Multi-Tab Sync:');
    // Concurrent dual-tab mark-read -> EXACTLY 1 row in NotificationRead
    const [mr1, mr2] = await Promise.all([
      callApi({ method: 'POST', path: `/notifications/${bldId}/read`, token: resA.token }),
      callApi({ method: 'POST', path: `/notifications/${bldId}/read`, token: resA.token }),
    ]);
    const nrCount = await prisma.notificationRead.count({
      where: { userId: resA.user.id, notificationId: bldId },
    });
    assert(
      mr1.statusCode === 200 && mr2.statusCode === 200 && nrCount === 1,
      'P8-READ-1: Concurrent dual-tab mark-read is idempotent (exactly 1 DB row)'
    );

    // Cross-user isolation: User B cannot mark User A's private notification
    const crossRead = await callApi({ method: 'POST', path: `/notifications/${roomAId}/read`, token: resB.token });
    assert(crossRead.statusCode === 403, 'P8-READ-2: Resident B blocked (403) from marking Room A notification read');

    // Mark-all cutoff does NOT mark a notification created AFTER cutoff
    const beforeMarkAll = new Date(Date.now() - 2000).toISOString();
    const markAllRes = await callApi({
      method: 'POST',
      path: '/notifications/read-all',
      token: resA.token,
      body: { before: beforeMarkAll },
    });
    const futureNotif = await callApi({
      method: 'POST',
      path: '/notifications',
      token: admin.token,
      body: { title: `P8 Future ${RUN}`, content: 'Created after mark-all cutoff.', targetScope: 'ROOM', targetRoomId: roomA.id },
    });
    const futureId = futureNotif.body?.data?.id;
    if (futureId) tracker.trackNotification(futureId);
    const futureReadRow = await prisma.notificationRead.findFirst({
      where: { userId: resA.user.id, notificationId: futureId },
    });
    assert(
      markAllRes.statusCode === 200 && !futureReadRow,
      'P8-READ-3: Mark-all cutoff never marks notifications created after cutoff'
    );

    // Legacy import idempotency
    const imp1 = await callApi({
      method: 'POST',
      path: '/notifications/activity/import-read-state',
      token: resB.token,
      body: { readIds: [`notif-${bldId}`, `notif-${roomAId}`] },
    });
    const imp2 = await callApi({
      method: 'POST',
      path: '/notifications/activity/import-read-state',
      token: resB.token,
      body: { readIds: [`notif-${bldId}`, `notif-${roomAId}`] },
    });
    const resBUnauthorizedRead = await prisma.notificationRead.findFirst({
      where: { userId: resB.user.id, notificationId: roomAId },
    });
    assert(
      imp1.statusCode === 200 && imp2.statusCode === 200 && imp2.body?.data?.importedCount === 0 && !resBUnauthorizedRead,
      'P8-READ-4: Legacy read-state import is idempotent and ignores out-of-audience notification IDs'
    );

    // Real Socket.IO cross-browser read-state sync (resA Tab 1 & Tab 2 vs resB)
    const sockA1: ClientSocket = ioClient(socketOrigin, { transports: ['websocket'], auth: { token: resA.token }, autoConnect: false });
    const sockA2: ClientSocket = ioClient(socketOrigin, { transports: ['websocket'], auth: { token: resA.token }, autoConnect: false });
    const sockB: ClientSocket = ioClient(socketOrigin, { transports: ['websocket'], auth: { token: resB.token }, autoConnect: false });
    try {
      const waitConnect = (s: ClientSocket) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('socket connect timeout')), 5000);
          s.once('connect', () => { clearTimeout(timer); resolve(); });
          s.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
          s.connect();
        });
      await Promise.all([waitConnect(sockA1), waitConnect(sockA2), waitConnect(sockB)]);

      const receivedA2: any[] = [];
      const receivedB: any[] = [];
      const tab2GotRead = new Promise<void>((resolve) => {
        const t = setTimeout(() => resolve(), 2000);
        sockA2.on('notification:read', (p: any) => {
          receivedA2.push(p);
          if (p?.notificationId === roomAId) { clearTimeout(t); resolve(); }
        });
      });
      sockB.on('notification:read', (p: any) => receivedB.push(p));

      await callApi({ method: 'POST', path: `/notifications/${roomAId}/read`, token: resA.token });
      await tab2GotRead;
      assert(
        receivedA2.some((p) => p?.notificationId === roomAId && p?.userId === resA.user.id) &&
          receivedB.length === 0,
        'P8-READ-5: Cross-browser Socket.IO notification:read syncs ONLY to same user (never User B)'
      );
    } finally {
      sockA1.disconnect();
      sockA2.disconnect();
      sockB.disconnect();
    }

    // ------------------------------------------------------------------
    // 3. MEDIA ACCESS HARDENING & RECOVERABLE ORPHAN CLEANUP
    // ------------------------------------------------------------------
    console.log('\n3. Media Access Hardening & Safe Orphan Cleanup:');
    const oldDate = new Date(Date.now() - 48 * 3600 * 1000);
    const mkMedia = async (suffix: string, purpose: string, extra: Record<string, any> = {}) => {
      const a = await prisma.mediaAsset.create({
        data: {
          publicId: `p8/${RUN}/${suffix}`,
          url: `https://res.cloudinary.com/demo/image/authenticated/p8/${RUN}/${suffix}.png`,
          resourceType: 'image',
          deliveryType: purpose === 'announcements' ? 'upload' : 'authenticated',
          purpose,
          bytes: 1024,
          format: 'png',
          uploaderId: ops.user.id,
          isConfirmed: true,
          confirmedAt: oldDate,
          createdAt: oldDate,
          ...extra,
        },
      });
      tracker.trackMediaAsset(a.id);
      return a;
    };

    const unconfirmedAsset = await mkMedia('unconf', 'documents', { isConfirmed: false, confirmedAt: null });
    const unconfRes = await callApi({
      method: 'GET',
      path: `/media/access/${encodeURIComponent(unconfirmedAsset.publicId)}`,
      token: ops.token,
    });
    assert(unconfRes.statusCode === 403, 'P8-MED-1: Unconfirmed MediaAsset blocked (403) on /media/access');

    // Sensitive SecurityLog media blocked even with media.view_all (admin lacks? check rec which HAS media.view_all, lacks security_logs.view_sensitive!)
    const secMedia = await mkMedia('sec_sens', 'security_logs', { uploaderId: sec.user.id });
    const secLog = await prisma.securityLog.create({
      data: {
        logNumber: `SEC-P8-${RUN.slice(-6)}`,
        eventType: SecurityLogEventType.INCIDENT_REPORTED,
        location: 'Phòng camera',
        description: 'Minh chứng nhạy cảm kiểm thử Prompt 8',
        isSensitive: true,
        recordedById: sec.user.id,
        mediaAssetId: secMedia.id,
      },
    });
    tracker.trackSecurityLog(secLog.id);
    const recSensAttempt = await callApi({
      method: 'GET',
      path: `/media/access/${encodeURIComponent(secMedia.publicId)}`,
      token: rec.token,
    });
    assert(
      recSensAttempt.statusCode === 403,
      'P8-MED-2: media.view_all (RECEPTION) CANNOT bypass security_logs.view_sensitive on sensitive evidence'
    );

    // Referenced doc & announcement MUST NEVER be deleted; orphan MUST transition DELETE_FAILED on error, then purge on retry
    const docMedia = await mkMedia('doc_ref', 'documents', { resourceType: 'raw', format: 'pdf' });
    const docRow = await prisma.buildingDocument.create({
      data: {
        title: `P8 Doc ${RUN}`,
        category: DocumentCategory.REGULATIONS,
        version: 1,
        mediaAssetId: docMedia.id,
        createdById: ops.user.id,
      },
    });
    tracker.trackBuildingDocument(docRow.id);

    const annMedia = await mkMedia('ann_keep', 'announcements');
    const orphanDoc = await mkMedia('orphan_retry', 'documents', { resourceType: 'raw', format: 'pdf' });

    const dryRes = await reconcileOrphanedMediaAssets({ dryRun: true, prismaClient: prisma, logger: () => {} });
    const dryIds = new Set(dryRes.candidates.map((c) => c.id));
    assert(
      dryIds.has(orphanDoc.id) && !dryIds.has(docMedia.id) && !dryIds.has(secMedia.id) && !dryIds.has(annMedia.id),
      'P8-CLN-1: Orphan scan flags unreferenced doc, protects SecurityLog, BuildingDocument & announcements'
    );

    // Transient failure -> DELETE_FAILED (isConfirmed remains true!)
    await reconcileOrphanedMediaAssets({
      dryRun: false,
      prismaClient: prisma,
      destroyFn: async () => {
        throw new Error('Simulated Cloudinary 503');
      },
      logger: () => {},
    });
    const afterFail = await prisma.mediaAsset.findUnique({ where: { id: orphanDoc.id } });
    assert(
      afterFail?.cleanupStatus === MediaCleanupStatus.DELETE_FAILED &&
        afterFail?.isConfirmed === true &&
        afterFail?.cleanupAttempts === 1,
      'P8-CLN-2: Cloudinary failure marks DELETE_FAILED retryable without flipping isConfirmed=false'
    );

    // Make retry due immediately and run TWO concurrent cleanup workers -> deleted ONCE (with 'not found' idempotency)
    await prisma.mediaAsset.update({
      where: { id: orphanDoc.id },
      data: { cleanupRetryAfter: new Date(Date.now() - 1000) },
    });
    const [w1, w2] = await Promise.all([
      reconcileOrphanedMediaAssets({
        dryRun: false,
        prismaClient: prisma,
        destroyFn: async () => ({ result: 'not found' }),
        logger: () => {},
      }),
      reconcileOrphanedMediaAssets({
        dryRun: false,
        prismaClient: prisma,
        destroyFn: async () => ({ result: 'ok' }),
        logger: () => {},
      }),
    ]);
    const stillExists = await prisma.mediaAsset.findUnique({ where: { id: orphanDoc.id } });
    const totalClaimed = w1.claimedCount + w2.claimedCount;
    assert(
      !stillExists && totalClaimed >= 1 && (w1.deletedDbCount + w2.deletedDbCount) === 1,
      'P8-CLN-3: Concurrent dual cleanup workers purge orphan exactly once with not-found idempotency'
    );

    // ------------------------------------------------------------------
    // 4. EXPIRED IDEMPOTENCYRECORD & USERSESSION CLEANUP
    // ------------------------------------------------------------------
    console.log('\n4. Expired IdempotencyRecord & UserSession Cleanup:');
    const now = new Date();
    const past2h = new Date(now.getTime() - 2 * 3600 * 1000);
    const future2h = new Date(now.getTime() + 2 * 3600 * 1000);
    const idmExpired = await prisma.idempotencyRecord.create({
      data: {
        userId: ops.user.id,
        endpoint: '/api/p8-test',
        idempotencyKey: `exp_${RUN}`,
        requestHash: 'h1',
        state: 'COMPLETED',
        statusCode: 200,
        expiresAt: past2h,
      },
    });
    const idmActiveInProg = await prisma.idempotencyRecord.create({
      data: {
        userId: ops.user.id,
        endpoint: '/api/p8-test',
        idempotencyKey: `act_${RUN}`,
        requestHash: 'h2',
        state: 'IN_PROGRESS',
        expiresAt: past2h,
        updatedAt: now,
      },
    });
    const idmUnexpired = await prisma.idempotencyRecord.create({
      data: {
        userId: ops.user.id,
        endpoint: '/api/p8-test',
        idempotencyKey: `unexp_${RUN}`,
        requestHash: 'h3',
        state: 'COMPLETED',
        statusCode: 200,
        expiresAt: future2h,
      },
    });
    await cleanupExpiredIdempotencyRecords({
      dryRun: false,
      staleInProgressGraceMinutes: 15,
      now,
      prismaClient: prisma,
    });
    const [e1, e2, e3] = await Promise.all([
      prisma.idempotencyRecord.findUnique({ where: { id: idmExpired.id } }),
      prisma.idempotencyRecord.findUnique({ where: { id: idmActiveInProg.id } }),
      prisma.idempotencyRecord.findUnique({ where: { id: idmUnexpired.id } }),
    ]);
    assert(
      !e1 && Boolean(e2) && Boolean(e3),
      'P8-EXP-1: Idempotency cleanup purges expired COMPLETED, preserves active IN_PROGRESS & unexpired'
    );

    // UserSession 30-day retention
    const old40d = new Date(now.getTime() - 40 * 24 * 3600 * 1000);
    const recent5d = new Date(now.getTime() - 5 * 24 * 3600 * 1000);
    const sOld = await prisma.userSession.create({
      data: {
        sessionId: crypto.randomUUID(),
        userId: ops.user.id,
        tokenHash: crypto.createHash('sha256').update(`old_${RUN}`).digest('hex'),
        expiresAt: old40d,
        revokedAt: old40d,
      },
    });
    const sRecentRevoked = await prisma.userSession.create({
      data: {
        sessionId: crypto.randomUUID(),
        userId: ops.user.id,
        tokenHash: crypto.createHash('sha256').update(`rec_${RUN}`).digest('hex'),
        expiresAt: future2h,
        revokedAt: recent5d,
      },
    });
    await cleanupExpiredUserSessions({ dryRun: false, retentionDays: 30, now, prismaClient: prisma });
    const [s1, s2] = await Promise.all([
      prisma.userSession.findUnique({ where: { id: sOld.id } }),
      prisma.userSession.findUnique({ where: { id: sRecentRevoked.id } }),
    ]);
    assert(
      !s1 && Boolean(s2),
      'P8-EXP-2: UserSession cleanup purges >30d expired/revoked and preserves recent revoked (<30d)'
    );
  } finally {
    await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n📊 TỔNG KẾT SUITE 15/15 (PROMPT 8): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
