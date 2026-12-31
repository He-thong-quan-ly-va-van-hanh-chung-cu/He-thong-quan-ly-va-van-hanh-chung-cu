// =========================================================================
// INTEGRATION TEST SUITE 22/22: RAG WAVE 1/4 — DOCUMENT SECURITY, METADATA,
// ANTI-FORK VERSIONING, EFFECTIVE WINDOWS & FEATURE-FLAGGED INGESTION
// =========================================================================

import http from 'http';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  DocumentCategory,
  DocumentStatus,
  DocumentVisibility,
  PermissionOverrideEffect,
  Role,
  RoomStatus,
  StaffDepartment,
} from '@prisma/client';
import { createExpressApp } from '../../main';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';

interface ApiRes {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: any;
}

export async function runDocumentsWave1IntegrationTests(
  prisma: any,
  tracker: ResourceTracker
): Promise<{ passed: number; failed: number }> {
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

  console.log('\n======================================================');
  console.log('🔐 INTEGRATION SUITE 22/22: RAG WAVE 1/4 DOCUMENTS');
  console.log('======================================================\n');

  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  }
  const jwtSecret = process.env.JWT_SECRET;
  const RUN = `W1_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const CODE_TAG = RUN.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-8);

  const app = createExpressApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;

  const callApi = (opts: {
    method: string;
    path: string;
    token: string;
    body?: any;
  }): Promise<ApiRes> =>
    new Promise((resolve, reject) => {
      const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
      const req = http.request(
        {
          host: '127.0.0.1',
          port: addr.port,
          method: opts.method,
          path: `/api${opts.path}`,
          headers: {
            Authorization: `Bearer ${opts.token}`,
            ...(payload !== undefined
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload, 'utf8'),
                }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed: any = null;
            try {
              parsed = raw ? JSON.parse(raw) : null;
            } catch {
              parsed = raw;
            }
            resolve({ statusCode: res.statusCode || 0, headers: res.headers, body: parsed });
          });
        }
      );
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });

  const pwHash = await bcrypt.hash('TestPass@123', 10);
  const mkUser = async (
    prefix: string,
    role: Role,
    department: StaffDepartment | null,
    roomId: number | null
  ) => {
    const user = await prisma.user.create({
      data: {
        username: `${prefix}_${RUN}`.toLowerCase(),
        password: pwHash,
        fullName: `${prefix} ${RUN}`,
        role,
        department,
        roomId,
        isActive: true,
        isApproved: true,
      },
    });
    tracker.trackUser(user.id);
    const token = await createTestSessionToken(prisma, user, jwtSecret);
    return { user, token };
  };

  try {
    const room = await prisma.room.create({
      data: {
        roomNumber: `W1-${CODE_TAG}`,
        floor: 2,
        area: 70,
        status: RoomStatus.OCCUPIED,
      },
    });
    tracker.trackRoom(room.id);

    const recep = await mkUser('w1_rec', Role.STAFF, StaffDepartment.RECEPTION, null);
    const recep2 = await mkUser('w1_rec2', Role.STAFF, StaffDepartment.RECEPTION, null);
    const ops = await mkUser('w1_ops', Role.STAFF, StaffDepartment.OPERATIONS, null);
    const ops2 = await mkUser('w1_ops2', Role.STAFF, StaffDepartment.OPERATIONS, null);
    const tech = await mkUser('w1_tech', Role.STAFF, StaffDepartment.TECHNICAL, null);
    const security = await mkUser('w1_sec', Role.STAFF, StaffDepartment.SECURITY, null);
    const accounting = await mkUser('w1_acc', Role.STAFF, StaffDepartment.ACCOUNTING, null);
    const otherStaff = await mkUser('w1_oth', Role.STAFF, StaffDepartment.OTHER, null);
    // Legacy BQT user is decommissioned and cannot authenticate (403 ROLE_DECOMMISSIONED)
    const bqtDb = await prisma.user.create({
      data: {
        username: `${RUN}_w1_bqt`,
        password: pwHash,
        fullName: 'w1_bqt',
        role: Role.BQT,
        isActive: false,
      },
    });
    tracker.trackUser(bqtDb.id);
    const bqtLoginDenied = await callApi({
      method: 'POST',
      path: '/auth/login',
      token: '',
      body: { identifier: bqtDb.username, password: 'TestPass@123' },
    });
    assert(
      bqtLoginDenied.statusCode === 403 && bqtLoginDenied.body?.code === 'ROLE_DECOMMISSIONED',
      'KM-ACTOR-1: Legacy BQT login blocked (403 ROLE_DECOMMISSIONED)'
    );
    const admin = await mkUser('w1_adm', Role.ADMIN, null, null);
    const admin2 = await mkUser('w1_adm2', Role.ADMIN, null, null);
    const resident = await mkUser('w1_res', Role.RESIDENT, null, room.id);

    const trackDocNotifications = async (docId: number) => {
      const notifs = await prisma.notification.findMany({
        where: { entityType: 'BuildingDocument', entityId: String(docId) },
        select: { id: true },
      });
      for (const n of notifs) tracker.trackNotification(n.id);
      return notifs;
    };

    // 1. DB CHECK constraint rejects INTERNAL_SOP + RESIDENTS
    let dbCheckRejected = false;
    try {
      const bad = await prisma.buildingDocument.create({
        data: {
          title: `Bad DB SOP ${RUN}`,
          category: DocumentCategory.INTERNAL_SOP,
          visibility: DocumentVisibility.RESIDENTS,
          status: DocumentStatus.DRAFT,
          content: 'Should be rejected by PostgreSQL CHECK',
          createdById: recep.user.id,
        },
      });
      tracker.trackBuildingDocument(bad.id);
    } catch {
      dbCheckRejected = true;
    }
    assert(dbCheckRejected, 'W1-DB-1: PostgreSQL CHECK rejects INTERNAL_SOP with visibility=RESIDENTS');

    // 2. API blocks INTERNAL_SOP + RESIDENTS and protects /download + /media/access
    const sopBadApi = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Bad API SOP ${RUN}`,
        category: 'INTERNAL_SOP',
        visibility: 'RESIDENTS',
        content: 'Should fail 400',
      },
    });
    assert(sopBadApi.statusCode === 400, 'W1-API-1: POST /documents rejects INTERNAL_SOP + RESIDENTS (400)');

    const sharedAsset = await prisma.mediaAsset.create({
      data: {
        publicId: `apartment/documents/w1_shared_${CODE_TAG}`,
        url: `https://res.cloudinary.com/demo/raw/authenticated/v1/apartment/documents/w1_shared_${CODE_TAG}.pdf`,
        resourceType: 'raw',
        deliveryType: 'authenticated',
        purpose: 'documents',
        bytes: 2048,
        format: 'pdf',
        uploaderId: recep.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    tracker.trackMediaAsset(sharedAsset.id);

    const sopDocRes = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `SOP Shared Media ${RUN}`,
        documentCode: `W1-SOP-${CODE_TAG}`,
        category: 'INTERNAL_SOP',
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `QT-${CODE_TAG}`,
        content: 'Tài liệu nội bộ nhạy cảm',
        mediaAssetId: sharedAsset.id,
      },
    });
    const sopDocId = sopDocRes.body?.data?.id;
    if (sopDocId) tracker.trackBuildingDocument(sopDocId);
    assert(
      sopDocRes.statusCode === 201 && sopDocRes.body?.data?.visibility === DocumentVisibility.STAFF_ONLY,
      'W1-API-2: INTERNAL_SOP defaults to STAFF_ONLY on create'
    );

    const crossScopeRes = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Resident Cross Scope ${RUN}`,
        documentCode: `W1-XSC-${CODE_TAG}`,
        category: 'REGULATIONS',
        visibility: 'RESIDENTS',
        content: 'Không được gắn tệp chung với INTERNAL_SOP',
        mediaAssetId: sharedAsset.id,
      },
    });
    assert(
      crossScopeRes.statusCode === 400,
      'W1-API-3: Blocks reusing INTERNAL_SOP MediaAsset in RESIDENTS document (400)'
    );

    // Force-link a resident published doc directly in DB to verify read-side /media/access guard too
    const bypassDoc = await prisma.buildingDocument.create({
      data: {
        title: `Bypass Link ${RUN}`,
        documentCode: `W1-BYP-${CODE_TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        publishedById: admin.user.id,
        publishedAt: new Date(),
        sourceAuthority: 'Ban Quản Lý',
        sourceReference: `REF-${CODE_TAG}`,
        content: 'Nội dung cư dân',
        mediaAssetId: sharedAsset.id,
        createdById: recep.user.id,
      },
    });
    tracker.trackBuildingDocument(bypassDoc.id);

    const mediaAccessBlocked = await callApi({
      method: 'GET',
      path: `/media/access/${encodeURIComponent(sharedAsset.publicId)}`,
      token: resident.token,
    });
    assert(
      mediaAccessBlocked.statusCode === 403,
      'W1-API-4: /api/media/access blocks RESIDENT when asset is also linked to INTERNAL_SOP (403)'
    );

    const resSopFilter = await callApi({
      method: 'GET',
      path: '/documents?category=INTERNAL_SOP',
      token: resident.token,
    });
    assert(
      resSopFilter.statusCode === 200 && Array.isArray(resSopFilter.body?.data) && resSopFilter.body.data.length === 0,
      'W1-API-5: RESIDENT GET /documents?category=INTERNAL_SOP returns empty list'
    );

    // 3. Provenance required on publish + 100k UTF-8 body support + no silent truncation
    const draftNoProv = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Draft No Prov ${RUN}`,
        category: 'REGULATIONS',
        visibility: 'RESIDENTS',
        content: 'Nội dung hợp lệ nhưng thiếu nguồn gốc.',
      },
    });
    const draftNoProvId = draftNoProv.body?.data?.id;
    if (draftNoProvId) tracker.trackBuildingDocument(draftNoProvId);
    const pubNoProv = await callApi({
      method: 'POST',
      path: `/documents/${draftNoProvId}/submit-review`,
      token: recep.token,
    });
    assert(pubNoProv.statusCode === 400, 'W1-PUB-1: Submit-review rejects document missing provenance (400)');

    const largeViContent = 'á'.repeat(100_000);
    const largeOk = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Large UTF8 ${RUN}`,
        category: 'REGULATIONS',
        content: largeViContent,
      },
    });
    if (largeOk.body?.data?.id) tracker.trackBuildingDocument(largeOk.body.data.id);
    assert(
      largeOk.statusCode === 201 && largeOk.body?.data?.content?.length === 100_000,
      'W1-LEN-1: POST /documents accepts 100,000 Vietnamese UTF-8 chars (~200KB+) without truncation',
      `status=${largeOk.statusCode} len=${largeOk.body?.data?.content?.length}`
    );

    const largeTooBig = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Too Large ${RUN}`,
        category: 'REGULATIONS',
        content: 'a'.repeat(100_001),
      },
    });
    assert(largeTooBig.statusCode === 400, 'W1-LEN-2: POST /documents rejects 100,001 chars with 400');

    // 4. Anti-fork concurrent versioning & future effective window handoff
    const docCode = `W1-VER-${CODE_TAG}`;
    const v1From = new Date('2026-01-01T00:00:00.000Z');
    const v2FutureFrom = new Date(Date.now() + 14 * 86400_000);

    const v1Res = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Quy chế v1 ${RUN}`,
        documentCode: docCode,
        category: 'REGULATIONS',
        visibility: 'RESIDENTS',
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `QC-V1-${CODE_TAG}`,
        effectiveFrom: v1From.toISOString(),
        content: 'Phiên bản 1 đang có hiệu lực.',
      },
    });
    const v1Id = v1Res.body?.data?.id;
    if (v1Id) tracker.trackBuildingDocument(v1Id);
    const subV1 = await callApi({ method: 'POST', path: `/documents/${v1Id}/submit-review`, token: recep.token });
    await trackDocNotifications(v1Id);
    const pubV1 = await callApi({ method: 'POST', path: `/documents/${v1Id}/approve`, token: admin.token });
    assert(subV1.statusCode === 200 && pubV1.statusCode === 200, 'W1-VER-1: Submitted and independently approved v1 with documentCode');

    // Concurrent fork attempt against v1
    const [forkA, forkB] = await Promise.all([
      callApi({
        method: 'POST',
        path: '/documents',
        token: recep.token,
        body: {
          title: `Quy chế v2A ${RUN}`,
          previousVersionId: v1Id,
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          sourceAuthority: 'Ban Quản Lý Tòa Nhà',
          sourceReference: `QC-V2A-${CODE_TAG}`,
          effectiveFrom: v2FutureFrom.toISOString(),
          content: 'Phiên bản 2A tương lai.',
        },
      }),
      callApi({
        method: 'POST',
        path: '/documents',
        token: recep2.token,
        body: {
          title: `Quy chế v2B ${RUN}`,
          previousVersionId: v1Id,
          category: 'REGULATIONS',
          visibility: 'RESIDENTS',
          sourceAuthority: 'Ban Quản Lý Tòa Nhà',
          sourceReference: `QC-V2B-${CODE_TAG}`,
          effectiveFrom: v2FutureFrom.toISOString(),
          content: 'Phiên bản 2B tương lai.',
        },
      }),
    ]);
    if (forkA.body?.data?.id) tracker.trackBuildingDocument(forkA.body.data.id);
    if (forkB.body?.data?.id) tracker.trackBuildingDocument(forkB.body.data.id);
    const forkCodes = [forkA.statusCode, forkB.statusCode].sort((a, b) => a - b);
    assert(forkCodes[0] === 201 && forkCodes[1] === 409, 'W1-VER-2: Concurrent version fork yields exactly 201 & 409');

    const v2Id = forkA.statusCode === 201 ? forkA.body.data.id : forkB.body.data.id;
    const v2DocCode = forkA.statusCode === 201 ? forkA.body.data.documentCode : forkB.body.data.documentCode;
    assert(v2DocCode === docCode, 'W1-VER-3: Child version automatically inherits parent documentCode');

    // Submit & independently approve future v2 -> v1 MUST stay PUBLISHED with effectiveTo = v2FutureFrom - 1ms
    await callApi({ method: 'POST', path: `/documents/${v2Id}/submit-review`, token: recep.token });
    await trackDocNotifications(v2Id);
    const pubV2 = await callApi({ method: 'POST', path: `/documents/${v2Id}/approve`, token: admin.token });
    const v1After = await prisma.buildingDocument.findUnique({ where: { id: v1Id } });
    const expectedV1End = v2FutureFrom.getTime() - 1;
    assert(
      pubV2.statusCode === 200 &&
        v1After?.status === DocumentStatus.PUBLISHED &&
        v1After?.effectiveTo?.getTime() === expectedV1End,
      'W1-VER-4: Future v2 publish trims v1 effectiveTo to v2.effectiveFrom - 1ms without archiving v1',
      `pubV2=${pubV2.statusCode} v1Status=${v1After?.status} v1End=${v1After?.effectiveTo?.toISOString()}`
    );

    // Unresolvable overlap (same effectiveFrom as v2 with higher standalone doc or earlier start)
    const overlapDoc = await prisma.buildingDocument.create({
      data: {
        title: `Overlap v3 ${RUN}`,
        documentCode: docCode,
        version: 3,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PENDING_REVIEW,
        ownerDepartment: StaffDepartment.RECEPTION,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `QC-V3-${CODE_TAG}`,
        effectiveFrom: v1From, // Earlier than v2 start -> unresolvable overlap with v1/v2
        content: 'Bị chồng lấn cửa sổ hiệu lực.',
        createdById: recep.user.id,
        submittedById: recep.user.id,
        submittedAt: new Date(),
      },
    });
    tracker.trackBuildingDocument(overlapDoc.id);
    const pubOverlap = await callApi({
      method: 'POST',
      path: `/documents/${overlapDoc.id}/approve`,
      token: admin.token,
    });
    assert(pubOverlap.statusCode === 409, 'W1-VER-5: Unresolvable effective window overlap rejected with 409');

    // 5. Feature flag OFF blocks /api/documents/:id/ingest cleanly
    const prevIngest = process.env.RAG_INGESTION_ENABLED;
    delete process.env.RAG_INGESTION_ENABLED;
    const ingestOff = await callApi({
      method: 'POST',
      path: `/documents/${v1Id}/ingest`,
      token: recep.token,
    });
    if (prevIngest !== undefined) process.env.RAG_INGESTION_ENABLED = prevIngest;
    assert(
      ingestOff.statusCode === 503 && ingestOff.body?.code === 'RAG_INGESTION_DISABLED',
      'W1-ING-1: /api/documents/:id/ingest returns 503 when RAG_INGESTION_ENABLED is off'
    );

    // 6. KM-ADMIN-01 & KM-ADMIN-02A Governance, Department Scope, Maker-Checker, Audit History & Extraction Safety
    const summaryRes = await callApi({ method: 'GET', path: '/documents/summary', token: admin.token });
    assert(
      summaryRes.statusCode === 200 &&
        typeof summaryRes.body?.data?.total === 'number' &&
        typeof summaryRes.body?.data?.pendingReview === 'number' &&
        typeof summaryRes.body?.data?.withdrawn === 'number' &&
        typeof summaryRes.body?.data?.needsManualReview === 'number',
      'KM-API-1: GET /documents/summary returns governance counters for ADMIN'
    );

    const summaryResident = await callApi({ method: 'GET', path: '/documents/summary', token: resident.token });
    const summaryOther = await callApi({ method: 'GET', path: '/documents/summary', token: otherStaff.token });
    assert(
      summaryResident.statusCode === 403 && summaryOther.statusCode === 403,
      'KM-RBAC-1: RESIDENT and OTHER blocked from GET /documents/summary (403)'
    );

    // Unauthorized role checks (OTHER, RESIDENT cannot create documents)
    for (const [label, tok] of [
      ['OTHER', otherStaff.token],
      ['RESIDENT', resident.token],
    ] as const) {
      const deniedCreate = await callApi({
        method: 'POST',
        path: '/documents',
        token: tok,
        body: { title: `Denied ${label}`, category: 'REGULATIONS', content: 'Denied' },
      });
      assert(deniedCreate.statusCode === 403, `KM-RBAC-2-${label}: ${label} blocked from POST /documents (403)`);
    }

    // Maker departments (TECHNICAL, SECURITY, ACCOUNTING) create within their OWN scope; arbitrary ownerDepartment rejected
    const arbitraryDept = await callApi({
      method: 'POST',
      path: '/documents',
      token: tech.token,
      body: {
        title: `Spoof Dept ${RUN}`,
        category: 'INTERNAL_SOP',
        ownerDepartment: 'SECURITY',
        content: 'Cố tình gán sai phòng ban sở hữu.',
      },
    });
    assert(
      arbitraryDept.statusCode === 403 && arbitraryDept.body?.code === 'DEPARTMENT_SCOPE_VIOLATION',
      'KM02A-SC-1: Arbitrary ownerDepartment assignment rejected (403)'
    );

    const secAsset = await prisma.mediaAsset.create({
      data: {
        publicId: `apartment/documents/km02a_sec_${CODE_TAG}`,
        url: `https://res.cloudinary.com/demo/raw/authenticated/v1/apartment/documents/km02a_sec_${CODE_TAG}.pdf`,
        resourceType: 'raw',
        deliveryType: 'authenticated',
        purpose: 'documents',
        bytes: 2048,
        format: 'pdf',
        uploaderId: security.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    tracker.trackMediaAsset(secAsset.id);

    const secSopRes = await callApi({
      method: 'POST',
      path: '/documents',
      token: security.token,
      body: {
        title: `Quy trình an ninh nội bộ ${RUN}`,
        documentCode: `KM-SEC-${CODE_TAG}`,
        category: 'INTERNAL_SOP',
        sourceAuthority: 'Bộ phận An ninh',
        sourceReference: `AN-${CODE_TAG}`,
        content: 'Quy trình kiểm soát ra vào mật của An ninh.',
        mediaAssetId: secAsset.id,
      },
    });
    const secDocId = secSopRes.body?.data?.id;
    if (secDocId) tracker.trackBuildingDocument(secDocId);
    assert(
      secSopRes.statusCode === 201 &&
        secSopRes.body?.data?.ownerDepartment === StaffDepartment.SECURITY &&
        secSopRes.body?.data?.visibility === DocumentVisibility.STAFF_ONLY,
      'KM02A-SC-2: SECURITY creates INTERNAL_SOP locked to SECURITY + STAFF_ONLY'
    );

    // Cross-department read/edit/transcription/submit/archive/download/media access (even RECEPTION with media.view_all!)
    const techListSec = await callApi({ method: 'GET', path: `/documents?search=KM-SEC-${CODE_TAG}`, token: tech.token });
    const techReadSec = await callApi({ method: 'GET', path: `/documents/${secDocId}`, token: tech.token });
    const techEditSec = await callApi({ method: 'PUT', path: `/documents/${secDocId}`, token: tech.token, body: { description: 'Sửa chéo' } });
    const techTransSec = await callApi({ method: 'PUT', path: `/documents/${secDocId}/transcription`, token: tech.token, body: { manualTranscriptionText: 'Chép tay trái phép phòng ban khác.' } });
    const techSubSec = await callApi({ method: 'POST', path: `/documents/${secDocId}/submit-review`, token: tech.token });
    const techArchSec = await callApi({ method: 'POST', path: `/documents/${secDocId}/archive`, token: tech.token, body: { reason: 'Xóa chéo' } });
    const techDlSec = await callApi({ method: 'GET', path: `/documents/${secDocId}/download`, token: tech.token });
    const recepMediaSec = await callApi({ method: 'GET', path: `/media/access/${encodeURIComponent(secAsset.publicId)}`, token: recep.token });
    assert(
      (techListSec.body?.data || []).length === 0 &&
        techReadSec.statusCode === 403 &&
        techEditSec.statusCode === 403 &&
        techTransSec.statusCode === 403 &&
        techSubSec.statusCode === 403 &&
        techArchSec.statusCode === 403 &&
        techDlSec.statusCode === 403 &&
        recepMediaSec.statusCode === 403,
      'KM02A-SC-3: Cross-department read/list/edit/transcription/submit/archive/download and /media/access (even media.view_all) all blocked'
    );

    // Orphan INTERNAL_SOP missing ownerDepartment fails closed for STAFF
    const orphanDoc = await prisma.buildingDocument.create({
      data: {
        title: `Orphan SOP ${RUN}`,
        category: DocumentCategory.INTERNAL_SOP,
        visibility: DocumentVisibility.STAFF_ONLY,
        status: DocumentStatus.DRAFT,
        ownerDepartment: null,
        content: 'Thiếu ownerDepartment -> fail-closed với STAFF.',
        createdById: admin.user.id,
      },
    });
    tracker.trackBuildingDocument(orphanDoc.id);
    const orphanReadStaff = await callApi({ method: 'GET', path: `/documents/${orphanDoc.id}`, token: security.token });
    assert(orphanReadStaff.statusCode === 403, 'KM02A-SC-4: STAFF_ONLY document missing ownerDepartment fails closed (403)');

    // P1-01: NOT_PROCESSED attached PDF (even with free-form content!) cannot be submitted
    const secUnprocSubmit = await callApi({
      method: 'POST',
      path: `/documents/${secDocId}/submit-review`,
      token: security.token,
    });
    assert(
      secUnprocSubmit.statusCode === 400,
      'KM02A-P1-1: NOT_PROCESSED attached PDF rejected on submit-review even when content is non-empty (400)'
    );

    // Image attachment requires manual transcription before submit-review
    const imgAsset = await prisma.mediaAsset.create({
      data: {
        publicId: `apartment/documents/km02a_img_${CODE_TAG}`,
        url: `https://res.cloudinary.com/demo/image/authenticated/v1/apartment/documents/km02a_img_${CODE_TAG}.png`,
        resourceType: 'image',
        deliveryType: 'authenticated',
        purpose: 'documents',
        bytes: 102400,
        format: 'png',
        uploaderId: accounting.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    tracker.trackMediaAsset(imgAsset.id);
    const accImgDoc = await callApi({
      method: 'POST',
      path: '/documents',
      token: accounting.token,
      body: {
        title: `Chính sách phí ảnh scan ${RUN}`,
        documentCode: `KM-ACC-${CODE_TAG}`,
        category: 'REGULATIONS',
        visibility: 'RESIDENTS',
        sourceAuthority: 'Phòng Kế toán',
        sourceReference: `KT-${CODE_TAG}`,
        content: 'Mô tả kèm ảnh chưa chép tay.',
        mediaAssetId: imgAsset.id,
      },
    });
    const accImgId = accImgDoc.body?.data?.id;
    if (accImgId) tracker.trackBuildingDocument(accImgId);
    const accImgPrev = await callApi({ method: 'POST', path: `/documents/${accImgId}/extract-preview`, token: accounting.token });
    const accImgSubNoTrans = await callApi({ method: 'POST', path: `/documents/${accImgId}/submit-review`, token: accounting.token });
    assert(
      accImgPrev.statusCode === 200 &&
        accImgPrev.body?.data?.ingestionStatus === 'NEEDS_MANUAL_REVIEW' &&
        accImgSubNoTrans.statusCode === 400,
      'KM02A-P1-2: Attached image cannot bypass manual review via content and requires transcription (400)'
    );

    // OPERATIONS creates draft -> extract-preview -> manual transcription -> submit-review
    const kmCode = `KM-GOV-${CODE_TAG}`;
    const kmDraft = await callApi({
      method: 'POST',
      path: '/documents',
      token: ops.token,
      body: {
        title: `Hướng dẫn sử dụng thang máy ${RUN}`,
        documentCode: kmCode,
        category: 'UTILITY_GUIDE',
        visibility: 'RESIDENTS',
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `HD-${CODE_TAG}`,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z').toISOString(),
        content: '# Hướng dẫn thang máy\nƯu tiên người già và trẻ nhỏ.',
      },
    });
    const kmDocId = kmDraft.body?.data?.id;
    if (kmDocId) tracker.trackBuildingDocument(kmDocId);
    assert(
      kmDraft.statusCode === 201 && kmDraft.body?.data?.ownerDepartment === StaffDepartment.OPERATIONS,
      'KM-WF-1: OPERATIONS creates DRAFT with ownerDepartment=OPERATIONS'
    );

    // P0-01: Direct publish of DRAFT blocked for RECEPTION, OPERATIONS and ADMIN!
    const opsPubDraft = await callApi({ method: 'POST', path: `/documents/${kmDocId}/publish`, token: ops.token });
    const recepPubDraft = await callApi({ method: 'POST', path: `/documents/${kmDocId}/publish`, token: recep.token });
    const adminPubDraft = await callApi({ method: 'POST', path: `/documents/${kmDocId}/publish`, token: admin.token });
    assert(
      opsPubDraft.statusCode === 403 &&
        recepPubDraft.statusCode === 403 &&
        adminPubDraft.statusCode === 409 &&
        adminPubDraft.body?.code === 'REVIEW_REQUIRED',
      'KM02A-P0-1: Direct DRAFT publish blocked (403 for STAFF, 409 REVIEW_REQUIRED for ADMIN)'
    );

    const previewRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/extract-preview`,
      token: ops.token,
    });
    assert(
      previewRes.statusCode === 200 && previewRes.body?.data?.ingestionStatus === 'EXTRACTED',
      'KM-WF-2: extract-preview parses Markdown content without overwriting original'
    );

    const transRes = await callApi({
      method: 'PUT',
      path: `/documents/${kmDocId}/transcription`,
      token: ops.token,
      body: { manualTranscriptionText: 'Bản chép tay kiểm chứng cho hướng dẫn thang máy tòa nhà.' },
    });
    assert(
      transRes.statusCode === 200 && transRes.body?.data?.hasManualTranscription === true,
      'KM-WF-3: manual transcription saved separately from immutable source'
    );

    // P0-04: STAFF without audit_logs.view does NOT receive raw auditHistory on own doc; ADMIN does
    const opsDetailBefore = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: ops.token });
    const adminDetailBefore = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: admin.token });
    assert(
      opsDetailBefore.statusCode === 200 &&
        opsDetailBefore.body?.data?.auditHistory === undefined &&
        adminDetailBefore.statusCode === 200 &&
        Array.isArray(adminDetailBefore.body?.data?.auditHistory),
      'KM02A-P0-4: Raw auditHistory hidden from STAFF lacking audit_logs.view and visible to ADMIN'
    );

    const submitRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/submit-review`,
      token: ops.token,
    });
    assert(
      submitRes.statusCode === 200 && submitRes.body?.data?.status === DocumentStatus.PENDING_REVIEW,
      'KM-WF-4: OPERATIONS submits DRAFT -> PENDING_REVIEW'
    );

    // P1-02: extract-preview blocked on PENDING_REVIEW (409)
    const prevPending = await callApi({ method: 'POST', path: `/documents/${kmDocId}/extract-preview`, token: ops.token });
    assert(prevPending.statusCode === 409, 'KM02A-P1-3: extract-preview blocked on PENDING_REVIEW (409)');

    const reviewNotifs = await trackDocNotifications(kmDocId);
    assert(reviewNotifs.length >= 1, 'KM-WF-5: submit-review persists durable Notification to reviewers');

    // OPERATIONS & RECEPTION lack documents.review -> 403
    const opsSelfApprove = await callApi({ method: 'POST', path: `/documents/${kmDocId}/approve`, token: ops.token });
    const recepApprove = await callApi({ method: 'POST', path: `/documents/${kmDocId}/approve`, token: recep.token });
    assert(opsSelfApprove.statusCode === 403 && recepApprove.statusCode === 403, 'KM-RBAC-3: OPERATIONS and RECEPTION blocked from approve (403)');

    // Maker-Checker: ADMIN self-approve blocked (403 MAKER_CHECKER_VIOLATION, no bypass)
    const adminOwnDoc = await prisma.buildingDocument.create({
      data: {
        title: `Tài liệu tự duyệt ADMIN ${RUN}`,
        documentCode: `KM-ADM-${CODE_TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PENDING_REVIEW,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `ADM-${CODE_TAG}`,
        content: 'ADMIN không được tự phê duyệt tài liệu của chính mình.',
        createdById: admin.user.id,
        submittedById: admin.user.id,
        submittedAt: new Date(),
      },
    });
    tracker.trackBuildingDocument(adminOwnDoc.id);
    const adminSelfApprove = await callApi({ method: 'POST', path: `/documents/${adminOwnDoc.id}/approve`, token: admin.token });
    assert(
      adminSelfApprove.statusCode === 403 && adminSelfApprove.body?.code === 'MAKER_CHECKER_VIOLATION',
      'KM-MC-1: Strict Maker-Checker blocks ADMIN self-approval with 403 MAKER_CHECKER_VIOLATION (no bypass)'
    );

    // request-changes -> DRAFT -> re-submit -> reject -> edit resets to DRAFT -> re-submit -> concurrent approve
    const badReasonReject = await callApi({ method: 'POST', path: `/documents/${kmDocId}/reject`, token: admin.token, body: { reason: 'ok' } });
    assert(badReasonReject.statusCode === 400, 'KM-WF-6: reject requires reason >= 5 chars (400)');

    const reqChanges = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/request-changes`,
      token: admin.token,
      body: { reason: 'Vui lòng bổ sung số điện thoại bảo trì thang máy.' },
    });
    assert(reqChanges.statusCode === 200 && reqChanges.body?.data?.status === DocumentStatus.DRAFT, 'KM-WF-7: request-changes returns PENDING_REVIEW -> DRAFT with reviewNote');

    await callApi({ method: 'POST', path: `/documents/${kmDocId}/submit-review`, token: ops.token });
    const rejectRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/reject`,
      token: admin.token,
      body: { reason: 'Chưa xác minh phiên bản ban hành chính thức.' },
    });
    assert(rejectRes.statusCode === 200 && rejectRes.body?.data?.status === DocumentStatus.REJECTED, 'KM-WF-8: reject moves PENDING_REVIEW -> REJECTED');

    const editRejected = await callApi({
      method: 'PUT',
      path: `/documents/${kmDocId}`,
      token: ops.token,
      body: { description: 'Đã cập nhật theo góp ý kiểm duyệt.' },
    });
    assert(editRejected.statusCode === 200 && editRejected.body?.data?.status === DocumentStatus.DRAFT, 'KM-WF-9: Editing REJECTED document automatically resets status to DRAFT');

    await callApi({ method: 'POST', path: `/documents/${kmDocId}/submit-review`, token: ops.token });
    await trackDocNotifications(kmDocId);

    const [concApp1, concApp2] = await Promise.all([
      callApi({ method: 'POST', path: `/documents/${kmDocId}/approve`, token: admin.token, body: { note: 'Đã đối chiếu nội dung.' } }),
      callApi({ method: 'POST', path: `/documents/${kmDocId}/approve`, token: admin2.token, body: { note: 'Duyệt song song.' } }),
    ]);
    const concCodes = [concApp1.statusCode, concApp2.statusCode].sort((a, b) => a - b);
    assert(concCodes[0] === 200 && concCodes[1] === 409, 'KM-WF-10: Concurrent independent approvals yield exact 200 & 409');

    // P1-02: extract-preview blocked on PUBLISHED (409)
    const prevPub = await callApi({ method: 'POST', path: `/documents/${kmDocId}/extract-preview`, token: ops.token });
    assert(prevPub.statusCode === 409, 'KM02A-P1-4: extract-preview blocked on PUBLISHED (409)');

    // P0-02: OPERATIONS & RECEPTION cannot archive PUBLISHED document (409 USE_WITHDRAW_FOR_PUBLISHED)
    const opsArchPub = await callApi({ method: 'POST', path: `/documents/${kmDocId}/archive`, token: ops.token, body: { reason: 'Cố tình lưu trữ' } });
    const recepArchPub = await callApi({ method: 'POST', path: `/documents/${kmDocId}/archive`, token: recep.token, body: { reason: 'Cố tình lưu trữ' } });
    assert(
      opsArchPub.statusCode === 409 &&
        opsArchPub.body?.code === 'USE_WITHDRAW_FOR_PUBLISHED' &&
        recepArchPub.statusCode === 403,
      'KM02A-P0-2: Published document cannot be archived (409 for owner dept, 403 for foreign dept)'
    );

    // P1-04: Safe lineage media reuse by teammate without media.view_all + IDOR block on unrelated asset
    const opsAsset = await prisma.mediaAsset.create({
      data: {
        publicId: `apartment/documents/km02a_ops_${CODE_TAG}`,
        url: `https://res.cloudinary.com/demo/raw/authenticated/v1/apartment/documents/km02a_ops_${CODE_TAG}.pdf`,
        resourceType: 'raw',
        deliveryType: 'authenticated',
        purpose: 'documents',
        bytes: 4096,
        format: 'pdf',
        uploaderId: ops.user.id,
        isConfirmed: true,
        confirmedAt: new Date(),
      },
    });
    tracker.trackMediaAsset(opsAsset.id);
    const opsV1 = await prisma.buildingDocument.create({
      data: {
        title: `Ops PDF v1 ${RUN}`,
        documentCode: `KM-OPS-${CODE_TAG}`,
        version: 1,
        category: DocumentCategory.UTILITY_GUIDE,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.OPERATIONS,
        sourceAuthority: 'Phòng Vận hành',
        sourceReference: `VH-${CODE_TAG}`,
        mediaAssetId: opsAsset.id,
        ingestionStatus: 'EXTRACTED',
        extractedText: 'Extracted v1 text',
        extractedAt: new Date(),
        createdById: ops.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    tracker.trackBuildingDocument(opsV1.id);
    const ops2ReuseV1 = await callApi({
      method: 'POST',
      path: '/documents',
      token: ops2.token,
      body: {
        title: `Ops PDF v2 ${RUN}`,
        previousVersionId: opsV1.id,
        category: 'UTILITY_GUIDE',
        visibility: 'RESIDENTS',
        sourceAuthority: 'Phòng Vận hành',
        sourceReference: `VH-V2-${CODE_TAG}`,
        mediaAssetId: opsAsset.id,
      },
    });
    if (ops2ReuseV1.body?.data?.id) tracker.trackBuildingDocument(ops2ReuseV1.body.data.id);
    const ops2IdorSec = await callApi({
      method: 'POST',
      path: '/documents',
      token: ops2.token,
      body: {
        title: `IDOR Asset ${RUN}`,
        category: 'UTILITY_GUIDE',
        visibility: 'RESIDENTS',
        mediaAssetId: secAsset.id,
      },
    });
    assert(
      ops2ReuseV1.statusCode === 201 && ops2IdorSec.statusCode === 400,
      'KM02A-P1-5: Teammate reuses parent mediaAssetId without media.view_all (201) while unrelated asset IDOR is blocked (400)'
    );

    // Server-side filters check
    const filterDept = await callApi({
      method: 'GET',
      path: `/documents?ownerDepartment=OPERATIONS&effectiveState=ACTIVE&fileType=TEXT_ONLY&search=${kmDocId}`,
      token: admin.token,
    });
    assert(
      filterDept.statusCode === 200 && filterDept.body?.data?.some((d: any) => d.id === kmDocId),
      'KM-FIL-1: GET /documents filters by ownerDepartment, effectiveState, fileType and numeric ID'
    );

    // Resident detail & foreign STAFF detail strip internal governance fields
    const resDetail = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: resident.token });
    const techPublicDetail = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: tech.token });
    assert(
      resDetail.statusCode === 200 &&
        resDetail.body?.data?.reviewNote === undefined &&
        resDetail.body?.data?.manualTranscriptionText === undefined &&
        resDetail.body?.data?.auditHistory === undefined &&
        resDetail.body?.data?.validationChecklist === undefined &&
        resDetail.body?.data?.aiIndexing === undefined &&
        techPublicDetail.statusCode === 200 &&
        techPublicDetail.body?.data?.reviewNote === undefined &&
        techPublicDetail.body?.data?.manualTranscriptionText === undefined &&
        techPublicDetail.body?.data?.auditHistory === undefined,
      'KM-SEC-1: Both RESIDENT and foreign STAFF strip internal review/transcription/audit/checklist fields'
    );

    // Withdraw requires valid reason, immediately revokes resident access, blocks re-publish, and allows archive afterward
    const blankWithdraw = await callApi({ method: 'POST', path: `/documents/${kmDocId}/withdraw`, token: admin.token, body: { reason: '   ' } });
    const withdrawRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/withdraw`,
      token: admin.token,
      body: { reason: 'Phát hiện sai sót quy định giờ vận hành thang máy.' },
    });
    assert(
      blankWithdraw.statusCode === 400 &&
        withdrawRes.statusCode === 200 &&
        withdrawRes.body?.data?.status === DocumentStatus.WITHDRAWN,
      'KM-WD-1: withdraw rejects blank reason (400) and moves PUBLISHED -> WITHDRAWN with valid reason'
    );

    const resAfterWithdraw = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: resident.token });
    const resListAfterWithdraw = await callApi({ method: 'GET', path: `/documents?search=${kmCode}`, token: resident.token });
    const repubWithdraw = await callApi({ method: 'POST', path: `/documents/${kmDocId}/publish`, token: admin.token });
    const prevWithdraw = await callApi({ method: 'POST', path: `/documents/${kmDocId}/extract-preview`, token: ops.token });
    const archWithdrawn = await callApi({ method: 'POST', path: `/documents/${kmDocId}/archive`, token: ops.token, body: { reason: 'Lưu trữ bản đã thu hồi' } });
    assert(
      resAfterWithdraw.statusCode === 403 &&
        !(resListAfterWithdraw.body?.data || []).some((d: any) => d.id === kmDocId) &&
        repubWithdraw.statusCode === 409 &&
        prevWithdraw.statusCode === 409 &&
        archWithdrawn.statusCode === 200 &&
        archWithdrawn.body?.data?.status === DocumentStatus.ARCHIVED,
      'KM-WD-2: WITHDRAWN revokes resident access, blocks re-publish & extract-preview (409), and permits retention archive (200)'
    );

    // =========================================================================
    // AUD-B01: Real HTTP Integration Tests for UserPermissionOverride on STAFF
    // =========================================================================
    const createdOverrideIds: number[] = [];
    try {
      const [permReview, permPublish, permManage] = await Promise.all([
        prisma.permission.findUnique({ where: { key: 'documents.review' }, select: { id: true } }),
        prisma.permission.findUnique({ where: { key: 'documents.publish' }, select: { id: true } }),
        prisma.permission.findUnique({ where: { key: 'documents.manage' }, select: { id: true } }),
      ]);
      assert(
        Boolean(permReview?.id && permPublish?.id && permManage?.id),
        'KM02B-OV-0: Seeded Permission records exist for documents.review, documents.publish and documents.manage'
      );

      if (permReview?.id && permPublish?.id) {
        const ovReview = await prisma.userPermissionOverride.create({
          data: {
            userId: ops2.user.id,
            permissionId: permReview.id,
            effect: PermissionOverrideEffect.GRANT,
            reason: `KM02B override test ${RUN}`,
            grantedById: admin.user.id,
          },
        });
        createdOverrideIds.push(ovReview.id);
        const ovPublish = await prisma.userPermissionOverride.create({
          data: {
            userId: ops2.user.id,
            permissionId: permPublish.id,
            effect: PermissionOverrideEffect.GRANT,
            reason: `KM02B override test ${RUN}`,
            grantedById: admin.user.id,
          },
        });
        createdOverrideIds.push(ovPublish.id);

        // 1. Cross-department review/approve/reject/request-changes with overrides -> 403 DEPARTMENT_SCOPE_VIOLATION
        const secPendingDoc = await prisma.buildingDocument.create({
          data: {
            title: `Security pending review ${RUN}`,
            documentCode: `KM-SCP-${CODE_TAG}`,
            category: DocumentCategory.INTERNAL_SOP,
            visibility: DocumentVisibility.STAFF_ONLY,
            status: DocumentStatus.PENDING_REVIEW,
            ownerDepartment: StaffDepartment.SECURITY,
            sourceAuthority: 'Phòng An ninh',
            sourceReference: `ANP-${CODE_TAG}`,
            content: '# Quy trình kiểm soát cổng mật\nNội dung nội bộ An ninh.',
            ingestionStatus: 'EXTRACTED',
            extractedText: '# Quy trình kiểm soát cổng mật\nNội dung nội bộ An ninh.',
            extractedAt: new Date(),
            createdById: security.user.id,
            submittedById: security.user.id,
            submittedAt: new Date(),
          },
        });
        tracker.trackBuildingDocument(secPendingDoc.id);

        const ovCrossApprove = await callApi({ method: 'POST', path: `/documents/${secPendingDoc.id}/approve`, token: ops2.token });
        const ovCrossReject = await callApi({ method: 'POST', path: `/documents/${secPendingDoc.id}/reject`, token: ops2.token, body: { reason: 'Cố tình từ chối phòng ban khác.' } });
        const ovCrossChanges = await callApi({ method: 'POST', path: `/documents/${secPendingDoc.id}/request-changes`, token: ops2.token, body: { reason: 'Cố tình yêu cầu sửa phòng ban khác.' } });
        assert(
          ovCrossApprove.statusCode === 403 &&
            ovCrossApprove.body?.code === 'DEPARTMENT_SCOPE_VIOLATION' &&
            ovCrossReject.statusCode === 403 &&
            ovCrossReject.body?.code === 'DEPARTMENT_SCOPE_VIOLATION' &&
            ovCrossChanges.statusCode === 403 &&
            ovCrossChanges.body?.code === 'DEPARTMENT_SCOPE_VIOLATION',
          'KM02B-OV-1: STAFF with documents.review/publish overrides cannot review another department (403 DEPARTMENT_SCOPE_VIOLATION)'
        );

        // 2. Self-approve / self-reject with overrides -> 403 MAKER_CHECKER_VIOLATION
        const ops2OwnDraft = await callApi({
          method: 'POST',
          path: '/documents',
          token: ops2.token,
          body: {
            title: `Ops2 own draft ${RUN}`,
            documentCode: `KM-O2S-${CODE_TAG}`,
            category: 'UTILITY_GUIDE',
            visibility: 'RESIDENTS',
            sourceAuthority: 'Phòng Vận hành',
            sourceReference: `O2S-${CODE_TAG}`,
            content: '# Quy định nội bộ vận hành\nNgười tạo không tự duyệt.',
          },
        });
        const ops2OwnId = ops2OwnDraft.body?.data?.id;
        if (ops2OwnId) tracker.trackBuildingDocument(ops2OwnId);
        await callApi({ method: 'POST', path: `/documents/${ops2OwnId}/extract-preview`, token: ops2.token });
        await callApi({ method: 'POST', path: `/documents/${ops2OwnId}/submit-review`, token: ops2.token });
        await trackDocNotifications(ops2OwnId);

        const ovSelfApprove = await callApi({ method: 'POST', path: `/documents/${ops2OwnId}/approve`, token: ops2.token });
        const ovSelfReject = await callApi({ method: 'POST', path: `/documents/${ops2OwnId}/reject`, token: ops2.token, body: { reason: 'Cố tình tự từ chối tài liệu.' } });
        assert(
          ovSelfApprove.statusCode === 403 &&
            ovSelfApprove.body?.code === 'MAKER_CHECKER_VIOLATION' &&
            ovSelfReject.statusCode === 403 &&
            ovSelfReject.body?.code === 'MAKER_CHECKER_VIOLATION',
          'KM02B-OV-2: STAFF with documents.review/publish overrides cannot bypass Maker-Checker on own doc (403)'
        );

        // 3. Different authorized reviewer in the same OPERATIONS department succeeds
        const opsPeerDraft = await callApi({
          method: 'POST',
          path: '/documents',
          token: ops.token,
          body: {
            title: `Ops peer draft ${RUN}`,
            documentCode: `KM-OPP-${CODE_TAG}`,
            category: 'UTILITY_GUIDE',
            visibility: 'RESIDENTS',
            sourceAuthority: 'Phòng Vận hành',
            sourceReference: `OPP-${CODE_TAG}`,
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z').toISOString(),
            content: '# Hướng dẫn vận hành cùng phòng\nDuyệt bởi đồng nghiệp có override.',
          },
        });
        const opsPeerId = opsPeerDraft.body?.data?.id;
        if (opsPeerId) tracker.trackBuildingDocument(opsPeerId);
        await callApi({ method: 'POST', path: `/documents/${opsPeerId}/extract-preview`, token: ops.token });
        await callApi({ method: 'POST', path: `/documents/${opsPeerId}/submit-review`, token: ops.token });
        await trackDocNotifications(opsPeerId);

        const ovPeerApprove = await callApi({
          method: 'POST',
          path: `/documents/${opsPeerId}/approve`,
          token: ops2.token,
          body: { note: 'Đồng nghiệp cùng phòng ban phê duyệt.' },
        });
        assert(
          ovPeerApprove.statusCode === 200 &&
            ovPeerApprove.body?.data?.status === DocumentStatus.PUBLISHED,
          'KM02B-OV-3: Independent same-department STAFF reviewer with overrides approves successfully (200 PUBLISHED)'
        );
      }

      // =========================================================================
      // AUD-C01: Real HTTP Integration Tests for POST /api/documents/:id/ingest
      // =========================================================================
      const secSopSecretHeading = `SECRET_SEC_SOP_HEADING_${CODE_TAG}`;
      const secPubSecretHeading = `SEC_PUBLIC_DRAFT_HEADING_${CODE_TAG}`;

      const secSopDraft = await prisma.buildingDocument.create({
        data: {
          title: `Security SOP Ingest ${RUN}`,
          documentCode: `KM-ISOP-${CODE_TAG}`,
          category: DocumentCategory.INTERNAL_SOP,
          visibility: DocumentVisibility.STAFF_ONLY,
          status: DocumentStatus.DRAFT,
          ownerDepartment: StaffDepartment.SECURITY,
          sourceAuthority: 'Phòng An ninh',
          sourceReference: `ISOP-${CODE_TAG}`,
          content: `# ${secSopSecretHeading}\nQuy trình an ninh nội bộ chỉ dành cho An ninh.`,
          createdById: security.user.id,
        },
      });
      tracker.trackBuildingDocument(secSopDraft.id);

      const secPubDraft = await prisma.buildingDocument.create({
        data: {
          title: `Security Public Draft Ingest ${RUN}`,
          documentCode: `KM-IPUB-${CODE_TAG}`,
          category: DocumentCategory.RESIDENT_INFO,
          visibility: DocumentVisibility.RESIDENTS,
          status: DocumentStatus.DRAFT,
          ownerDepartment: StaffDepartment.SECURITY,
          sourceAuthority: 'Phòng An ninh',
          sourceReference: `IPUB-${CODE_TAG}`,
          content: `# ${secPubSecretHeading}\nHướng dẫn giữ an ninh chung cho cư dân.`,
          createdById: security.user.id,
        },
      });
      tracker.trackBuildingDocument(secPubDraft.id);

      const secNoManage = await mkUser('w1_secnomg', Role.STAFF, StaffDepartment.SECURITY, null);
      if (permManage?.id) {
        const revokeManage = await prisma.userPermissionOverride.create({
          data: {
            userId: secNoManage.user.id,
            permissionId: permManage.id,
            effect: PermissionOverrideEffect.REVOKE,
            reason: `KM02B revoke manage test ${RUN}`,
            grantedById: admin.user.id,
          },
        });
        createdOverrideIds.push(revokeManage.id);
      }

      const prevRagFlag = process.env.RAG_INGESTION_ENABLED;
      delete process.env.RAG_INGESTION_ENABLED;

      // 7. Disabled feature flag returns 503 RAG_INGESTION_DISABLED
      const ingestDisabledBefore = await callApi({ method: 'POST', path: `/documents/${secPubDraft.id}/ingest`, token: security.token });
      assert(
        ingestDisabledBefore.statusCode === 503 &&
          ingestDisabledBefore.body?.code === 'RAG_INGESTION_DISABLED' &&
          ingestDisabledBefore.body?.data === null,
        'KM02B-ING-0: POST /documents/:id/ingest returns 503 RAG_INGESTION_DISABLED when flag is off'
      );

      try {
        process.env.RAG_INGESTION_ENABLED = 'true';

        // 1. Foreign STAFF -> SECURITY INTERNAL_SOP -> 403 DEPARTMENT_SCOPE_VIOLATION, zero leak
        const techIngSop = await callApi({ method: 'POST', path: `/documents/${secSopDraft.id}/ingest`, token: tech.token });
        const techIngSopRaw = JSON.stringify(techIngSop.body ?? {});
        assert(
          techIngSop.statusCode === 403 &&
            techIngSop.body?.code === 'DEPARTMENT_SCOPE_VIOLATION' &&
            techIngSop.body?.data === null &&
            !techIngSopRaw.includes(secSopSecretHeading) &&
            !techIngSopRaw.includes('sections'),
          'KM02B-ING-1: Foreign STAFF cannot ingest SECURITY INTERNAL_SOP (403 DEPARTMENT_SCOPE_VIOLATION, zero leak)'
        );

        // 2. Foreign STAFF -> SECURITY resident-visible DRAFT -> 403 DEPARTMENT_SCOPE_VIOLATION, zero leak
        const techIngPub = await callApi({ method: 'POST', path: `/documents/${secPubDraft.id}/ingest`, token: tech.token });
        const techIngPubRaw = JSON.stringify(techIngPub.body ?? {});
        assert(
          techIngPub.statusCode === 403 &&
            techIngPub.body?.code === 'DEPARTMENT_SCOPE_VIOLATION' &&
            techIngPub.body?.data === null &&
            !techIngPubRaw.includes(secPubSecretHeading) &&
            !techIngPubRaw.includes('sections'),
          'KM02B-ING-2: Foreign STAFF cannot ingest SECURITY resident-visible DRAFT (403 DEPARTMENT_SCOPE_VIOLATION, zero leak)'
        );

        // 3. Same-department STAFF lacking documents.manage (REVOKE override) -> 403, zero leak
        const noPermIng = await callApi({ method: 'POST', path: `/documents/${secPubDraft.id}/ingest`, token: secNoManage.token });
        const noPermIngRaw = JSON.stringify(noPermIng.body ?? {});
        assert(
          noPermIng.statusCode === 403 &&
            !noPermIngRaw.includes(secPubSecretHeading) &&
            !noPermIngRaw.includes('sections'),
          'KM02B-ING-3: Same-department STAFF without documents.manage is denied (403, zero leak)'
        );

        // 4 & 5. Immutable lifecycle states rejected with 409 IMMUTABLE_DOCUMENT
        const immutDocIds: Array<{ status: DocumentStatus; id: number }> = [];
        for (const immutStatus of [
          DocumentStatus.PENDING_REVIEW,
          DocumentStatus.PUBLISHED,
          DocumentStatus.WITHDRAWN,
          DocumentStatus.ARCHIVED,
        ]) {
          const nowTs = new Date();
          const d = await prisma.buildingDocument.create({
            data: {
              title: `Security ${immutStatus} ${RUN}`,
              documentCode: `KM-IM-${immutStatus.slice(0, 3)}-${CODE_TAG}`,
              category: DocumentCategory.INTERNAL_SOP,
              visibility: DocumentVisibility.STAFF_ONLY,
              status: immutStatus,
              ownerDepartment: StaffDepartment.SECURITY,
              sourceAuthority: 'Phòng An ninh',
              sourceReference: `IM-${immutStatus.slice(0, 3)}-${CODE_TAG}`,
              content: `# IMMUT_${immutStatus}_${CODE_TAG}\nTrạng thái bất biến.`,
              createdById: security.user.id,
              ...(immutStatus === DocumentStatus.PENDING_REVIEW
                ? { submittedById: security.user.id, submittedAt: nowTs }
                : {}),
              ...(immutStatus === DocumentStatus.PUBLISHED
                ? { publishedById: admin.user.id, publishedAt: nowTs }
                : {}),
              ...(immutStatus === DocumentStatus.WITHDRAWN
                ? {
                    publishedById: admin.user.id,
                    publishedAt: nowTs,
                    withdrawnById: admin.user.id,
                    withdrawnAt: nowTs,
                    withdrawalReason: 'Đã thu hồi kiểm thử trạng thái bất biến.',
                  }
                : {}),
              ...(immutStatus === DocumentStatus.ARCHIVED
                ? { archivedById: security.user.id, archivedAt: nowTs }
                : {}),
            },
          });
          tracker.trackBuildingDocument(d.id);
          immutDocIds.push({ status: immutStatus, id: d.id });
        }

        let immutAllOk = true;
        for (const entry of immutDocIds) {
          const r = await callApi({ method: 'POST', path: `/documents/${entry.id}/ingest`, token: security.token });
          const raw = JSON.stringify(r.body ?? {});
          if (
            r.statusCode !== 409 ||
            r.body?.code !== 'IMMUTABLE_DOCUMENT' ||
            r.body?.data !== null ||
            raw.includes(`IMMUT_${entry.status}_${CODE_TAG}`)
          ) {
            immutAllOk = false;
          }
        }
        assert(
          immutAllOk,
          'KM02B-ING-4: Authorized same-department STAFF rejected with 409 IMMUTABLE_DOCUMENT on PENDING_REVIEW, PUBLISHED, WITHDRAWN, ARCHIVED'
        );

        // 6. Authorized same-department STAFF succeeds on eligible mutable DRAFT
        const okIng = await callApi({ method: 'POST', path: `/documents/${secPubDraft.id}/ingest`, token: security.token });
        const dbAfterIng = await prisma.buildingDocument.findUnique({
          where: { id: secPubDraft.id },
          select: { ingestionStatus: true, extractedText: true },
        });
        assert(
          okIng.statusCode === 200 &&
            okIng.body?.data?.ingestionStatus === 'EXTRACTED' &&
            okIng.body?.data?.sectionCount >= 1 &&
            dbAfterIng?.ingestionStatus === 'EXTRACTED' &&
            Boolean(dbAfterIng?.extractedText?.includes(secPubSecretHeading)),
          'KM02B-ING-5: Authorized same-department STAFF ingests eligible DRAFT when flag enabled (200 EXTRACTED)'
        );
      } finally {
        if (prevRagFlag === undefined) {
          delete process.env.RAG_INGESTION_ENABLED;
        } else {
          process.env.RAG_INGESTION_ENABLED = prevRagFlag;
        }
      }

      // Restore check: flag is off again -> 503
      const ingestDisabledAfter = await callApi({ method: 'POST', path: `/documents/${secPubDraft.id}/ingest`, token: security.token });
      assert(
        ingestDisabledAfter.statusCode === 503 && ingestDisabledAfter.body?.code === 'RAG_INGESTION_DISABLED',
        'KM02B-ING-6: Restoring RAG_INGESTION_ENABLED returns 503 RAG_INGESTION_DISABLED'
      );
    } finally {
      if (createdOverrideIds.length > 0) {
        await prisma.userPermissionOverride.deleteMany({
          where: { id: { in: createdOverrideIds } },
        });
      }
    }
  } finally {
    server.close();
  }

  console.log(`\n📊 TỔNG KẾT SUITE 22/22 (RAG WAVE 1): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
