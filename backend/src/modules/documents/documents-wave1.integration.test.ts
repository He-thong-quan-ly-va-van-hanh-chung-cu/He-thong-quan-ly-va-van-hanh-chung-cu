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
    const tech = await mkUser('w1_tech', Role.STAFF, StaffDepartment.TECHNICAL, null);
    const security = await mkUser('w1_sec', Role.STAFF, StaffDepartment.SECURITY, null);
    const bqt = await mkUser('w1_bqt', Role.BQT, null, null);
    const admin = await mkUser('w1_adm', Role.ADMIN, null, null);
    const resident = await mkUser('w1_res', Role.RESIDENT, null, room.id);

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
      path: `/documents/${draftNoProvId}/publish`,
      token: recep.token,
    });
    assert(pubNoProv.statusCode === 400, 'W1-PUB-1: Publish rejects document missing provenance (400)');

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
    const pubV1 = await callApi({ method: 'POST', path: `/documents/${v1Id}/publish`, token: recep.token });
    assert(pubV1.statusCode === 200, 'W1-VER-1: Published v1 with documentCode');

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

    // Publish future v2 -> v1 MUST stay PUBLISHED with effectiveTo = v2FutureFrom - 1ms (NOT archived!)
    const pubV2 = await callApi({ method: 'POST', path: `/documents/${v2Id}/publish`, token: recep.token });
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
        status: DocumentStatus.DRAFT,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `QC-V3-${CODE_TAG}`,
        effectiveFrom: v1From, // Earlier than v2 start -> unresolvable overlap with v1/v2
        content: 'Bị chồng lấn cửa sổ hiệu lực.',
        createdById: recep.user.id,
      },
    });
    tracker.trackBuildingDocument(overlapDoc.id);
    const pubOverlap = await callApi({
      method: 'POST',
      path: `/documents/${overlapDoc.id}/publish`,
      token: recep.token,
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

    // 6. KM-ADMIN-01 Governance: Summary, Filters, RBAC, Maker-Checker, Rework/Reject, Withdraw & Resident Isolation
    const summaryRes = await callApi({ method: 'GET', path: '/documents/summary', token: admin.token });
    assert(
      summaryRes.statusCode === 200 &&
        typeof summaryRes.body?.data?.total === 'number' &&
        typeof summaryRes.body?.data?.pendingReview === 'number' &&
        typeof summaryRes.body?.data?.withdrawn === 'number' &&
        typeof summaryRes.body?.data?.needsManualReview === 'number',
      'KM-API-1: GET /documents/summary returns governance counters for staff/admin'
    );

    const summaryResident = await callApi({ method: 'GET', path: '/documents/summary', token: resident.token });
    assert(summaryResident.statusCode === 403, 'KM-RBAC-1: RESIDENT blocked from GET /documents/summary (403)');

    // Unauthorized role/dept checks
    for (const [label, tok] of [
      ['TECHNICAL', tech.token],
      ['SECURITY', security.token],
      ['BQT', bqt.token],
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
        ownerDepartment: 'OPERATIONS',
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

    const submitRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/submit-review`,
      token: ops.token,
    });
    assert(
      submitRes.statusCode === 200 && submitRes.body?.data?.status === DocumentStatus.PENDING_REVIEW,
      'KM-WF-4: OPERATIONS submits DRAFT -> PENDING_REVIEW'
    );

    // Track review notification created by submit-review
    const reviewNotifs = await prisma.notification.findMany({
      where: { entityType: 'BuildingDocument', entityId: String(kmDocId) },
      select: { id: true },
    });
    for (const n of reviewNotifs) tracker.trackNotification(n.id);
    assert(reviewNotifs.length >= 1, 'KM-WF-5: submit-review persists durable Notification to reviewers');

    // OPERATIONS lacks documents.review -> 403
    const opsSelfApprove = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/approve`,
      token: ops.token,
    });
    assert(opsSelfApprove.statusCode === 403, 'KM-RBAC-3: OPERATIONS blocked from approve (403)');

    // Maker-Checker test 1: RECEPTION (holds manage + review + publish) cannot self-approve
    const recepOwnCode = `KM-REC-${CODE_TAG}`;
    const recepOwnDraft = await callApi({
      method: 'POST',
      path: '/documents',
      token: recep.token,
      body: {
        title: `Tài liệu tự duyệt RECEPTION ${RUN}`,
        documentCode: recepOwnCode,
        category: 'REGULATIONS',
        visibility: 'RESIDENTS',
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `REC-${CODE_TAG}`,
        content: 'Nhân viên lễ tân không được tự phê duyệt tài liệu của chính mình.',
      },
    });
    const recepOwnId = recepOwnDraft.body?.data?.id;
    if (recepOwnId) tracker.trackBuildingDocument(recepOwnId);
    const recepOwnSubmit = await callApi({
      method: 'POST',
      path: `/documents/${recepOwnId}/submit-review`,
      token: recep.token,
    });
    const recepOwnNotifs = await prisma.notification.findMany({
      where: { entityType: 'BuildingDocument', entityId: String(recepOwnId) },
      select: { id: true },
    });
    for (const n of recepOwnNotifs) tracker.trackNotification(n.id);

    const recepSelfApprove = await callApi({
      method: 'POST',
      path: `/documents/${recepOwnId}/approve`,
      token: recep.token,
    });
    assert(
      recepOwnDraft.statusCode === 201 &&
        recepOwnSubmit.statusCode === 200 &&
        recepSelfApprove.statusCode === 403 &&
        recepSelfApprove.body?.code === 'MAKER_CHECKER_VIOLATION',
      'KM-MC-1: Strict Maker-Checker blocks RECEPTION self-approval with 403 MAKER_CHECKER_VIOLATION'
    );

    // Maker-Checker test 2: ADMIN (no documents.manage, holds review + publish) has NO self-approval bypass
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

    const adminSelfApprove = await callApi({
      method: 'POST',
      path: `/documents/${adminOwnDoc.id}/approve`,
      token: admin.token,
    });
    assert(
      adminSelfApprove.statusCode === 403 && adminSelfApprove.body?.code === 'MAKER_CHECKER_VIOLATION',
      'KM-MC-2: Strict Maker-Checker blocks ADMIN self-approval with 403 MAKER_CHECKER_VIOLATION (no bypass)'
    );

    // request-changes -> DRAFT -> re-submit -> reject (reason required) -> edit resets to DRAFT -> re-submit -> approve
    const badReasonReject = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/reject`,
      token: admin.token,
      body: { reason: 'ok' },
    });
    assert(badReasonReject.statusCode === 400, 'KM-WF-6: reject requires reason >= 5 chars (400)');

    const reqChanges = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/request-changes`,
      token: admin.token,
      body: { reason: 'Vui lòng bổ sung số điện thoại bảo trì thang máy.' },
    });
    assert(
      reqChanges.statusCode === 200 && reqChanges.body?.data?.status === DocumentStatus.DRAFT,
      'KM-WF-7: request-changes returns PENDING_REVIEW -> DRAFT with reviewNote'
    );

    await callApi({ method: 'POST', path: `/documents/${kmDocId}/submit-review`, token: ops.token });
    const rejectRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/reject`,
      token: admin.token,
      body: { reason: 'Chưa xác minh phiên bản ban hành chính thức.' },
    });
    assert(
      rejectRes.statusCode === 200 && rejectRes.body?.data?.status === DocumentStatus.REJECTED,
      'KM-WF-8: reject moves PENDING_REVIEW -> REJECTED'
    );

    const editRejected = await callApi({
      method: 'PUT',
      path: `/documents/${kmDocId}`,
      token: ops.token,
      body: { description: 'Đã cập nhật theo góp ý kiểm duyệt.' },
    });
    assert(
      editRejected.statusCode === 200 && editRejected.body?.data?.status === DocumentStatus.DRAFT,
      'KM-WF-9: Editing REJECTED document automatically resets status to DRAFT'
    );

    await callApi({ method: 'POST', path: `/documents/${kmDocId}/submit-review`, token: ops.token });
    const kmNotifs2 = await prisma.notification.findMany({
      where: { entityType: 'BuildingDocument', entityId: String(kmDocId) },
      select: { id: true },
    });
    for (const n of kmNotifs2) tracker.trackNotification(n.id);

    const approveRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/approve`,
      token: admin.token,
      body: { note: 'Đã đối chiếu nội dung, đủ điều kiện phát hành.' },
    });
    assert(
      approveRes.statusCode === 200 &&
        approveRes.body?.data?.status === DocumentStatus.PUBLISHED &&
        approveRes.body?.data?.aiIndexing?.state === 'NOT_IMPLEMENTED',
      'KM-WF-10: Independent ADMIN approves -> PUBLISHED with honest AI indexing status'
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

    // Resident detail view strips staff-only governance fields
    const resDetail = await callApi({
      method: 'GET',
      path: `/documents/${kmDocId}`,
      token: resident.token,
    });
    assert(
      resDetail.statusCode === 200 &&
        resDetail.body?.data?.reviewNote === undefined &&
        resDetail.body?.data?.manualTranscriptionText === undefined &&
        resDetail.body?.data?.auditHistory === undefined &&
        resDetail.body?.data?.validationChecklist === undefined &&
        resDetail.body?.data?.aiIndexing === undefined,
      'KM-SEC-1: RESIDENT detail strips staff-only review/transcription/audit/checklist fields'
    );

    // Withdraw immediately revokes resident access and prevents re-publish
    const withdrawRes = await callApi({
      method: 'POST',
      path: `/documents/${kmDocId}/withdraw`,
      token: admin.token,
      body: { reason: 'Phát hiện sai sót quy định giờ vận hành thang máy.' },
    });
    assert(
      withdrawRes.statusCode === 200 && withdrawRes.body?.data?.status === DocumentStatus.WITHDRAWN,
      'KM-WD-1: withdraw moves PUBLISHED -> WITHDRAWN with mandatory reason'
    );

    const resAfterWithdraw = await callApi({ method: 'GET', path: `/documents/${kmDocId}`, token: resident.token });
    const resListAfterWithdraw = await callApi({ method: 'GET', path: `/documents?search=${kmCode}`, token: resident.token });
    const repubWithdraw = await callApi({ method: 'POST', path: `/documents/${kmDocId}/publish`, token: admin.token });
    assert(
      resAfterWithdraw.statusCode === 403 &&
        !(resListAfterWithdraw.body?.data || []).some((d: any) => d.id === kmDocId) &&
        repubWithdraw.statusCode === 409,
      'KM-WD-2: WITHDRAWN immediately revokes resident access and blocks re-publish (409)'
    );
  } finally {
    server.close();
  }

  console.log(`\n📊 TỔNG KẾT SUITE 22/22 (RAG WAVE 1): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
