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
  } finally {
    server.close();
  }

  console.log(`\n📊 TỔNG KẾT SUITE 22/22 (RAG WAVE 1): ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
