// =========================================================================
// INTEGRATION TEST SUITE 24/24: RAG WAVE 2/4 — PGVECTOR, HNSW, GIN FTS,
// CHUNK INDEXING, HYBRID RETRIEVAL, LIVE-JOIN ISOLATION & NON-ROLLBACK
// Uses MockEmbeddingProvider only (zero 118 MB downloads in CI).
// =========================================================================

import http from 'http';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  DocumentCategory,
  DocumentIndexingStatus,
  DocumentIngestionStatus,
  DocumentStatus,
  DocumentVisibility,
  Role,
  StaffDepartment,
} from '@prisma/client';
import { createExpressApp } from '../../main';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';
import {
  MockEmbeddingProvider,
  serializeVectorLiteral,
  setEmbeddingProviderForTests,
} from './embedding.service';
import { indexDocument } from './indexing.service';
import { retrieveResidentKnowledge } from './retrieval.service';

interface ApiRes {
  statusCode: number;
  body: any;
}

export async function runRagWave2IntegrationTests(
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
  console.log('🧠 INTEGRATION SUITE 24/24: RAG WAVE 2/4 PGVECTOR & RETRIEVAL');
  console.log('======================================================\n');

  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  }
  const jwtSecret = process.env.JWT_SECRET;
  const origIndexingFlag = process.env.RAG_INDEXING_ENABLED;
  const origRetrievalFlag = process.env.RAG_RETRIEVAL_ENABLED;

  const RUN = `W2_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const TAG = RUN.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-8);
  const SENTINEL = `RAGW2TOK${TAG}`;

  const app = createExpressApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any;

  const callApi = (opts: {
    method: string;
    path: string;
    token?: string;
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
            ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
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
              parsed = { raw };
            }
            resolve({ statusCode: res.statusCode || 0, body: parsed });
          });
        }
      );
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });

  const createdDocIds: number[] = [];
  const trackDoc = (id: number) => {
    createdDocIds.push(id);
    return id;
  };

  try {
    // 1. Verify pgvector extension & indexes
    console.log('1. PostgreSQL pgvector Extension & Indexes:');
    const extRows = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname = 'vector'
    `;
    const idxRows = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'DocumentChunk'
    `;
    const idxNames = new Set(idxRows.map((r: any) => r.indexname));
    assert(extRows.length === 1, 'W2-PG-1: pgvector extension "vector" is enabled');
    assert(
      idxNames.has('DocumentChunk_embedding_hnsw_idx') &&
        idxNames.has('DocumentChunk_searchVector_idx') &&
        idxNames.has('DocumentChunk_documentId_chunkIndex_key'),
      'W2-PG-2: HNSW cosine, GIN FTS, and unique (documentId, chunkIndex) indexes exist'
    );

    // 2. Seed isolated users
    const pwHash = await bcrypt.hash(`Pass!${RUN}`, 4);
    const makeUser = async (
      key: string,
      role: Role,
      department: StaffDepartment | null
    ) => {
      const u = await prisma.user.create({
        data: {
          username: `ragw2_${key}_${TAG}`.toLowerCase(),
          password: pwHash,
          fullName: `RAG W2 ${key}`,
          role,
          department,
          isApproved: true,
          isActive: true,
        },
      });
      tracker.trackUser(u.id);
      const token = await createTestSessionToken(prisma, u, jwtSecret);
      return { user: u, token };
    };

    const admin = await makeUser('admin', Role.ADMIN, null);
    const admin2 = await makeUser('admin2', Role.ADMIN, null);
    const staffRec = await makeUser('staff', Role.STAFF, StaffDepartment.RECEPTION);
    const resident = await makeUser('res', Role.RESIDENT, null);

    // 3. Seed eligible & ineligible documents
    const pastDate = new Date('2025-01-01T00:00:00.000Z');
    const futureDate = new Date('2030-01-01T00:00:00.000Z');
    const expiredDate = new Date('2025-06-01T00:00:00.000Z');

    const eligibleText = [
      '<!-- page:1 -->',
      `# Nội quy gửi xe ${SENTINEL}`,
      '',
      '## Biểu phí giữ xe cư dân',
      `Cư dân mang mã ${SENTINEL} được đăng ký thẻ gửi xe máy tại quầy lễ tân tầng 1. Phí gửi xe máy tiêu chuẩn là 120.000 đồng mỗi tháng và ô tô là 1.200.000 đồng mỗi tháng.`,
      '',
      '<!-- page:2 -->',
      '## Quy định giờ hoạt động hầm xe',
      `Cổng hầm xe mở cửa 24/7 cho cư dân có thẻ từ ${SENTINEL}. Khách vãng lai vui lòng đăng ký bảo vệ.`,
    ].join('\n');

    const eligibleDoc = await prisma.buildingDocument.create({
      data: {
        title: `Nội quy gửi xe ${TAG}`,
        documentCode: `KB-PK-${TAG}`,
        category: DocumentCategory.VEHICLE_PROCESS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        sourceAuthority: 'Ban Quản Lý Tòa Nhà',
        sourceReference: `VB-${TAG}`,
        content: eligibleText,
        contentSha256: crypto.createHash('sha256').update(eligibleText, 'utf8').digest('hex'),
        ingestionStatus: DocumentIngestionStatus.EXTRACTED,
        extractedAt: new Date(),
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        submittedById: staffRec.user.id,
        submittedAt: new Date(),
        reviewedById: admin.user.id,
        reviewedAt: new Date(),
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(eligibleDoc.id);

    const mockProvider = new MockEmbeddingProvider();
    setEmbeddingProviderForTests(mockProvider);

    // 4. Indexing & Idempotency
    console.log('\n2. Indexing Idempotency & Atomic Replacement:');
    const idx1 = await indexDocument(eligibleDoc.id, { provider: mockProvider });
    assert(
      idx1.status === 'INDEXED' && idx1.chunkCount >= 2 && idx1.embeddedCount === idx1.chunkCount,
      'W2-IDX-1: First index populates all chunks with embeddings and FTS vectors'
    );

    const idx2 = await indexDocument(eligibleDoc.id, { provider: mockProvider });
    assert(
      idx2.status === 'SKIPPED_UNCHANGED',
      'W2-IDX-2: Second index with unchanged content & model skips idempotently'
    );

    const idx3 = await indexDocument(eligibleDoc.id, { provider: mockProvider, force: true });
    const chunkRows = await prisma.documentChunk.findMany({
      where: { documentId: eligibleDoc.id },
      orderBy: { chunkIndex: 'asc' },
    });
    assert(
      idx3.status === 'INDEXED' &&
        chunkRows.length === idx1.chunkCount &&
        chunkRows.every((r: any, i: number) => r.chunkIndex === i),
      'W2-IDX-3: Forced re-index replaces chunks atomically with zero duplicate chunkIndex'
    );

    // 5. Full Isolation Matrix + Stale Chunk Live-JOIN Blocking
    console.log('\n3. Security Isolation Matrix & Live-JOIN Stale-Chunk Blocking:');
    const blockedSpecs: Array<{
      label: string;
      category: DocumentCategory;
      visibility: DocumentVisibility;
      status: DocumentStatus;
      effectiveFrom?: Date | null;
      effectiveTo?: Date | null;
    }> = [
      { label: 'DRAFT', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.DRAFT },
      { label: 'PENDING_REVIEW', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.PENDING_REVIEW },
      { label: 'REJECTED', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.REJECTED },
      { label: 'WITHDRAWN', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.WITHDRAWN },
      { label: 'ARCHIVED', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.ARCHIVED },
      { label: 'STAFF_ONLY', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.STAFF_ONLY, status: DocumentStatus.PUBLISHED },
      { label: 'INTERNAL_SOP', category: DocumentCategory.INTERNAL_SOP, visibility: DocumentVisibility.STAFF_ONLY, status: DocumentStatus.PUBLISHED },
      { label: 'FUTURE_EFFECTIVE', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.PUBLISHED, effectiveFrom: futureDate },
      { label: 'EXPIRED_EFFECTIVE', category: DocumentCategory.REGULATIONS, visibility: DocumentVisibility.RESIDENTS, status: DocumentStatus.PUBLISHED, effectiveFrom: pastDate, effectiveTo: expiredDate },
    ];

    const secretVec = serializeVectorLiteral(
      await mockProvider.embedPassage(`bí mật nội bộ ${SENTINEL} phí gửi xe`),
      384
    );

    const blockedDocIds: number[] = [];
    for (const spec of blockedSpecs) {
      const bDoc = await prisma.buildingDocument.create({
        data: {
          title: `Blocked ${spec.label} ${TAG}`,
          documentCode: `BLK-${spec.label.slice(0, 6)}-${TAG}`,
          category: spec.category,
          visibility: spec.visibility,
          status: spec.status,
          ownerDepartment: StaffDepartment.RECEPTION,
          content: `Bí mật ${spec.label} ${SENTINEL} phí gửi xe`,
          effectiveFrom: spec.effectiveFrom ?? pastDate,
          effectiveTo: spec.effectiveTo ?? futureDate,
          indexingStatus: DocumentIndexingStatus.INDEXED,
          indexedAt: new Date(),
          createdById: staffRec.user.id,
          ...(spec.status === DocumentStatus.PUBLISHED
            ? { publishedById: admin.user.id, publishedAt: new Date() }
            : {}),
          ...(spec.status === DocumentStatus.ARCHIVED
            ? { archivedById: admin.user.id, archivedAt: new Date(), archiveReason: 'Test archive fixture' }
            : {}),
          ...(spec.status === DocumentStatus.WITHDRAWN
            ? { withdrawnById: admin.user.id, withdrawnAt: new Date(), withdrawalReason: 'Test withdraw fixture' }
            : {}),
        },
      });
      trackDoc(bDoc.id);
      blockedDocIds.push(bDoc.id);

      // Manually inject a STALE DocumentChunk row directly into Postgres to prove live JOIN blocks leakage!
      const staleContent = `STALE_LEAK_${spec.label} ${SENTINEL} phí gửi xe`;
      const staleHash = crypto.createHash('sha256').update(staleContent, 'utf8').digest('hex');
      await prisma.$executeRaw`
        INSERT INTO "DocumentChunk" (
          "documentId", "chunkIndex", "sectionId", "headingPath",
          "pageNumber", "startLine", "endLine", "content", "contentHash",
          "tokenCount", "embedding", "embeddingModel", "searchVector",
          "createdAt", "updatedAt"
        )
        VALUES (
          ${bDoc.id}, 0, 'sec-stale', ARRAY['Stale']::text[],
          1, 1, 2, ${staleContent}, ${staleHash},
          12, ${secretVec}::vector, ${mockProvider.modelName},
          to_tsvector('simple', ${staleContent}),
          NOW(), NOW()
        )
      `;
    }

    const isoCheck = await retrieveResidentKnowledge({
      query: `${SENTINEL} phí gửi xe`,
      topK: 10,
      provider: mockProvider,
      minVectorSimilarity: 0,
    });
    const leakedIds = isoCheck.results
      .map((r) => r.documentId)
      .filter((id) => blockedDocIds.includes(id));
    assert(
      isoCheck.total >= 1 &&
        isoCheck.results.every((r) => !blockedDocIds.includes(r.documentId)) &&
        leakedIds.length === 0,
      'W2-SEC-1: Live INNER JOIN blocks all 9 ineligible doc states even with stale chunks in DB',
      leakedIds.length ? `Leaked doc IDs: ${leakedIds.join(',')}` : undefined
    );

    // Also test a live document getting WITHDRAWN after being indexed
    const liveThenWithdraw = await prisma.buildingDocument.create({
      data: {
        title: `Live Withdraw ${TAG}`,
        documentCode: `KB-WD-${TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Mã riêng ${SENTINEL}_WDONLY thông tin tạm thời trước thu hồi.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(liveThenWithdraw.id);
    await indexDocument(liveThenWithdraw.id, { provider: mockProvider });
    await prisma.buildingDocument.update({
      where: { id: liveThenWithdraw.id },
      data: {
        status: DocumentStatus.WITHDRAWN,
        withdrawnById: admin.user.id,
        withdrawnAt: new Date(),
        withdrawalReason: 'Kiểm thử live-JOIN chặn ngay sau thu hồi',
      },
    });
    const afterWithdraw = await retrieveResidentKnowledge({
      query: `${SENTINEL}_WDONLY`,
      topK: 5,
      provider: mockProvider,
    });
    assert(
      afterWithdraw.results.every((r) => r.documentId !== liveThenWithdraw.id),
      'W2-SEC-2: Withdrawn document stops appearing immediately even before stale chunks are purged'
    );

    // 6. HTTP API guards for /api/documents/:id/reindex & /api/assistant/retrieve
    console.log('\n4. API Auth, Feature Flags & Citations:');
    process.env.RAG_INDEXING_ENABLED = 'false';
    process.env.RAG_RETRIEVAL_ENABLED = 'false';

    const reindexUnauth = await callApi({ method: 'POST', path: `/documents/${eligibleDoc.id}/reindex` });
    const reindexRes = await callApi({ method: 'POST', path: `/documents/${eligibleDoc.id}/reindex`, token: resident.token });
    const reindexStaff = await callApi({ method: 'POST', path: `/documents/${eligibleDoc.id}/reindex`, token: staffRec.token });
    const reindexFlagOff = await callApi({ method: 'POST', path: `/documents/${eligibleDoc.id}/reindex`, token: admin.token });
    assert(
      reindexUnauth.statusCode === 401 &&
        reindexRes.statusCode === 403 &&
        reindexStaff.statusCode === 403 &&
        reindexFlagOff.statusCode === 503 &&
        reindexFlagOff.body?.code === 'RAG_INDEXING_DISABLED',
      'W2-API-1: /api/documents/:id/reindex enforces 401 unauth, 403 RESIDENT/STAFF, and 503 when flag off'
    );

    process.env.RAG_INDEXING_ENABLED = 'true';
    const reindexAdmin = await callApi({
      method: 'POST',
      path: `/documents/${eligibleDoc.id}/reindex`,
      token: admin.token,
      body: { force: true },
    });
    const reindexAudit = await prisma.auditLog.findFirst({
      where: {
        action: 'DOCUMENT_REINDEXED',
        entityType: 'BuildingDocument',
        entityId: String(eligibleDoc.id),
      },
      orderBy: { id: 'desc' },
    });
    assert(
      reindexAdmin.statusCode === 200 && reindexAdmin.body?.data?.status === 'INDEXED' && Boolean(reindexAudit),
      'W2-API-2: ADMIN /api/documents/:id/reindex succeeds 200 and writes AuditLog'
    );

    const retUnauth = await callApi({ method: 'POST', path: '/assistant/retrieve', body: { query: SENTINEL } });
    const retAdmin = await callApi({ method: 'POST', path: '/assistant/retrieve', token: admin.token, body: { query: SENTINEL } });
    const retStaff = await callApi({ method: 'POST', path: '/assistant/retrieve', token: staffRec.token, body: { query: SENTINEL } });
    const retFlagOff = await callApi({ method: 'POST', path: '/assistant/retrieve', token: resident.token, body: { query: SENTINEL } });
    assert(
      retUnauth.statusCode === 401 &&
        retAdmin.statusCode === 403 &&
        retStaff.statusCode === 403 &&
        retFlagOff.statusCode === 503 &&
        retFlagOff.body?.code === 'RAG_RETRIEVAL_DISABLED',
      'W2-API-3: /api/assistant/retrieve enforces 401 unauth, 403 ADMIN/STAFF, and 503 when flag off'
    );

    process.env.RAG_RETRIEVAL_ENABLED = 'true';
    const retBadSop = await callApi({
      method: 'POST',
      path: '/assistant/retrieve',
      token: resident.token,
      body: { query: SENTINEL, category: 'INTERNAL_SOP' },
    });
    const retBadQuery = await callApi({
      method: 'POST',
      path: '/assistant/retrieve',
      token: resident.token,
      body: { query: 'x' },
    });
    assert(
      retBadSop.statusCode === 400 && retBadQuery.statusCode === 400,
      'W2-API-4: /api/assistant/retrieve rejects INTERNAL_SOP filter and invalid query with 400'
    );

    const retOk = await callApi({
      method: 'POST',
      path: '/assistant/retrieve',
      token: resident.token,
      body: { query: `${SENTINEL} phí gửi xe máy`, topK: 5 },
    });
    const topHit = retOk.body?.data?.results?.[0];
    assert(
      retOk.statusCode === 200 &&
        retOk.body?.data?.mode === 'HYBRID' &&
        topHit?.documentId === eligibleDoc.id &&
        topHit?.pageNumber === 1 &&
        topHit?.reviewNote === undefined &&
        topHit?.ownerDepartment === undefined &&
        topHit?.manualTranscriptionText === undefined &&
        topHit?.indexingError === undefined,
      'W2-API-5: RESIDENT hybrid retrieval returns exact citation with ZERO internal governance fields'
    );

    const retNoMatch = await callApi({
      method: 'POST',
      path: '/assistant/retrieve',
      token: resident.token,
      body: { query: `zzqxvunmatched9911_${TAG}`, topK: 5 },
    });
    assert(
      retNoMatch.statusCode === 200 &&
        Array.isArray(retNoMatch.body?.data?.results),
      'W2-API-6: Unmatched query returns 200 cleanly without hallucination'
    );

    // 7. KEYWORD_FALLBACK when embedding provider fails
    const failingProvider = new MockEmbeddingProvider({ shouldFail: true, failMessage: 'SIMULATED_OOM' });
    setEmbeddingProviderForTests(failingProvider);
    const retFallback = await callApi({
      method: 'POST',
      path: '/assistant/retrieve',
      token: resident.token,
      body: { query: `${SENTINEL} xe máy`, topK: 5 },
    });
    assert(
      retFallback.statusCode === 200 &&
        retFallback.body?.data?.mode === 'KEYWORD_FALLBACK' &&
        retFallback.body?.data?.fallbackReason === 'EMBEDDING_UNAVAILABLE' &&
        retFallback.body?.data?.total >= 1,
      'W2-FB-1: Retrieval degrades cleanly to KEYWORD_FALLBACK when embedding provider fails'
    );

    // 8. Publish Non-Rollback under failing embedding hook
    console.log('\n5. Publish Non-Rollback & PARTIAL Degradation:');
    const pendingText = `Hướng dẫn phòng cháy ${SENTINEL}_PUBHOOK luôn sử dụng cầu thang bộ thoát hiểm.`;
    const pendingDoc = await prisma.buildingDocument.create({
      data: {
        title: `PCCC Hook ${TAG}`,
        documentCode: `KB-PH-${TAG}`,
        category: DocumentCategory.FIRE_SAFETY,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PENDING_REVIEW,
        ownerDepartment: StaffDepartment.RECEPTION,
        sourceAuthority: 'Ban Quản Lý',
        sourceReference: `PH-${TAG}`,
        content: pendingText,
        contentSha256: crypto.createHash('sha256').update(pendingText, 'utf8').digest('hex'),
        ingestionStatus: DocumentIngestionStatus.EXTRACTED,
        extractedAt: new Date(),
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        submittedById: staffRec.user.id,
        submittedAt: new Date(),
      },
    });
    trackDoc(pendingDoc.id);

    const approveRes = await callApi({
      method: 'POST',
      path: `/documents/${pendingDoc.id}/approve`,
      token: admin2.token,
      body: { note: 'Phê duyệt kiểm thử non-rollback' },
    });

    // Wait briefly for setImmediate post-publish indexing hook to finish
    let refreshedDoc: any = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      await new Promise((r) => setTimeout(r, 80));
      refreshedDoc = await prisma.buildingDocument.findUnique({ where: { id: pendingDoc.id } });
      if (refreshedDoc?.indexingStatus === DocumentIndexingStatus.PARTIAL) break;
    }
    const ftsOnlyHit = await retrieveResidentKnowledge({
      query: `${SENTINEL}_PUBHOOK thoát hiểm`,
      topK: 5,
      provider: failingProvider,
    });
    assert(
      approveRes.statusCode === 200 &&
        refreshedDoc?.status === DocumentStatus.PUBLISHED &&
        refreshedDoc?.indexingStatus === DocumentIndexingStatus.PARTIAL &&
        refreshedDoc?.indexedChunkCount >= 1 &&
        ftsOnlyHit.mode === 'KEYWORD_FALLBACK' &&
        ftsOnlyHit.results.some((r) => r.documentId === pendingDoc.id),
      'W2-PUB-1: Publish succeeds 200 even if post-publish embedding fails; doc degrades to PARTIAL and stays FTS-searchable'
    );

    // 9. Embedding-model isolation: never compare query vectors across different embeddingModel values
    console.log('\n6. Embedding-Model Isolation & Stale-Source Guard:');
    const modelA = new MockEmbeddingProvider({ modelName: 'mock/model-a-v1' });
    const modelB = new MockEmbeddingProvider({ modelName: 'mock/model-b-v2' });
    const isoTermA = `${SENTINEL}_MODELA_ONLY`;
    const isoTermB = `${SENTINEL}_MODELB_ONLY`;

    const docModelA = await prisma.buildingDocument.create({
      data: {
        title: `Model A Doc ${TAG}`,
        documentCode: `KB-MA-${TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Quy định ${isoTermA} dành riêng kiểm thử cách ly mô hình embedding.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(docModelA.id);

    const docModelB = await prisma.buildingDocument.create({
      data: {
        title: `Model B Doc ${TAG}`,
        documentCode: `KB-MB-${TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Quy định ${isoTermB} dành riêng kiểm thử cách ly mô hình embedding.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(docModelB.id);

    await indexDocument(docModelA.id, { provider: modelA, force: true });
    await indexDocument(docModelB.id, { provider: modelB, force: true });

    // Query using modelB for shared term: Doc A must NEVER get a VECTOR match; Doc B gets VECTOR match
    const isoBothRes = await retrieveResidentKnowledge({
      query: `${isoTermA} ${isoTermB} kiểm thử cách ly`,
      topK: 10,
      provider: modelB,
      minVectorSimilarity: 0,
    });
    const hitA = isoBothRes.results.find((r) => r.documentId === docModelA.id);
    const hitB = isoBothRes.results.find((r) => r.documentId === docModelB.id);
    assert(
      isoBothRes.mode === 'HYBRID' &&
        isoBothRes.fallbackReason === null &&
        isoBothRes.embeddingModel === 'mock/model-b-v2' &&
        Boolean(hitB && hitB.matchedBy.includes('VECTOR') && hitB.scores.vector !== null) &&
        (!hitA || (!hitA.matchedBy.includes('VECTOR') && hitA.scores.vector === null)),
      'W2-ISO-1: Vector search filters strictly by c."embeddingModel" = provider.modelName (Model A vectors ignored under Model B)'
    );

    // Query using modelB for term unique to Doc A with category/scope having ZERO modelB docs -> KEYWORD_FALLBACK
    const docModelAOnlyCat = await prisma.buildingDocument.create({
      data: {
        title: `Model A MoveIn ${TAG}`,
        documentCode: `KB-MAMV-${TAG}`,
        category: DocumentCategory.MOVE_IN_OUT,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Hướng dẫn chuyển đồ ${SENTINEL}_MVONLY sử dụng thang hàng.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(docModelAOnlyCat.id);
    await indexDocument(docModelAOnlyCat.id, { provider: modelA, force: true });

    const isoFallbackRes = await retrieveResidentKnowledge({
      query: `${SENTINEL}_MVONLY thang hàng`,
      category: DocumentCategory.MOVE_IN_OUT,
      topK: 5,
      provider: modelB,
      minVectorSimilarity: 0,
    });
    assert(
      isoFallbackRes.mode === 'KEYWORD_FALLBACK' &&
        isoFallbackRes.fallbackReason === 'NO_EMBEDDED_CHUNKS' &&
        isoFallbackRes.results.some(
          (r) =>
            r.documentId === docModelAOnlyCat.id &&
            r.matchedBy.includes('KEYWORD') &&
            !r.matchedBy.includes('VECTOR') &&
            r.scores.vector === null
        ),
      'W2-ISO-2: Model A-only category queried with Model B stays FTS-retrievable and reports KEYWORD_FALLBACK / NO_EMBEDDED_CHUNKS'
    );

    // 10. Stale indexing protection: source mutates during embedding generation
    const oldContent = `Nội dung ban đầu ${SENTINEL}_OLDVER trước khi chỉnh sửa.`;
    const newContent = `Nội dung mới ${SENTINEL}_NEWVER sau khi chỉnh sửa đồng thời.`;
    const staleDoc = await prisma.buildingDocument.create({
      data: {
        title: `Stale Guard ${TAG}`,
        documentCode: `KB-STALE-${TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: oldContent,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(staleDoc.id);

    const mutatingProvider = new MockEmbeddingProvider({ modelName: 'mock/stale-test-v1' });
    const originalEmbedPassages = mutatingProvider.embedPassages.bind(mutatingProvider);
    let mutatedOnce = false;
    mutatingProvider.embedPassages = async (texts: string[]) => {
      const vecs = await originalEmbedPassages(texts);
      if (!mutatedOnce) {
        mutatedOnce = true;
        await prisma.buildingDocument.update({
          where: { id: staleDoc.id },
          data: { content: newContent },
        });
      }
      return vecs;
    };

    const staleAttempt = await indexDocument(staleDoc.id, { provider: mutatingProvider });
    const staleDocAfter = await prisma.buildingDocument.findUnique({ where: { id: staleDoc.id } });
    const staleChunksCount = await prisma.documentChunk.count({ where: { documentId: staleDoc.id } });
    assert(
      staleAttempt.status === 'STALE_SOURCE' &&
        staleAttempt.retryable === true &&
        staleDocAfter?.indexingStatus === DocumentIndexingStatus.PENDING &&
        staleDocAfter?.indexingError?.includes('STALE_SOURCE_CHANGED') &&
        staleChunksCount === 0,
      'W2-STALE-1: Source mutation during embedding aborts commit, keeps 0 stale chunks, and marks PENDING retryable'
    );

    const retryAttempt = await indexDocument(staleDoc.id, { provider: mutatingProvider });
    const retryChunks = await prisma.documentChunk.findMany({ where: { documentId: staleDoc.id } });
    assert(
      retryAttempt.status === 'INDEXED' &&
        retryChunks.length >= 1 &&
        retryChunks.every((c: any) => !c.content.includes(`${SENTINEL}_OLDVER`)) &&
        retryChunks.some((c: any) => c.content.includes(`${SENTINEL}_NEWVER`)),
      'W2-STALE-2: Retry after STALE_SOURCE indexes the NEW content cleanly as INDEXED'
    );

    // 11. Pre-existing indexed document stale-source regression (full 12-step verification)
    console.log('\n7. Pre-Existing Index Stale-Source, PROCESSING/PENDING/FAILED/NOT_INDEXED & PARTIAL:');
    const preOldMarker = `${SENTINEL}_OLD_SOURCE_MARKER`;
    const preNewMarker = `${SENTINEL}_NEW_SOURCE_MARKER`;
    const preIndexedProvider = new MockEmbeddingProvider({ modelName: 'mock/preindexed-v1' });
    const preIndexedDoc = await prisma.buildingDocument.create({
      data: {
        title: `Pre-Indexed Stale Guard ${TAG}`,
        documentCode: `KB-PREST-${TAG}`,
        category: DocumentCategory.REGULATIONS,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Nội quy ban đầu ${preOldMarker} quy định sử dụng hồ bơi tầng thượng.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(preIndexedDoc.id);

    const preIdx1 = await indexDocument(preIndexedDoc.id, { provider: preIndexedProvider });
    const beforeReindexHit = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi tầng thượng`,
      topK: 5,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    const preOldHitBefore = beforeReindexHit.results.find((r) => r.documentId === preIndexedDoc.id);
    assert(
      preIdx1.status === 'INDEXED' &&
        beforeReindexHit.mode === 'HYBRID' &&
        Boolean(
          preOldHitBefore &&
            preOldHitBefore.matchedBy.includes('KEYWORD') &&
            preOldHitBefore.matchedBy.includes('VECTOR') &&
            preOldHitBefore.excerpt.includes(preOldMarker)
        ),
      'W2-STALE-3A: Pre-indexed doc is initially searchable via BOTH keyword and vector retrieval'
    );

    let processingHiddenVerified = false;
    let mutatedPreOnce = false;
    const preReindexProvider = new MockEmbeddingProvider({ modelName: 'mock/preindexed-v1' });
    const origPreEmbed = preReindexProvider.embedPassages.bind(preReindexProvider);
    preReindexProvider.embedPassages = async (texts: string[]) => {
      // While status is PROCESSING, old chunks STILL exist physically in DB but retrieval MUST exclude them!
      const docWhileProcessing = await prisma.buildingDocument.findUnique({ where: { id: preIndexedDoc.id } });
      const searchWhileProcessing = await retrieveResidentKnowledge({
        query: `${preOldMarker} hồ bơi tầng thượng`,
        topK: 10,
        provider: preIndexedProvider,
        minVectorSimilarity: 0,
      });
      processingHiddenVerified =
        docWhileProcessing?.indexingStatus === DocumentIndexingStatus.PROCESSING &&
        searchWhileProcessing.results.every((r) => r.documentId !== preIndexedDoc.id);

      const vecs = await origPreEmbed(texts);
      if (!mutatedPreOnce) {
        mutatedPreOnce = true;
        await prisma.buildingDocument.update({
          where: { id: preIndexedDoc.id },
          data: {
            content: `Nội quy mới ${preNewMarker} quy định mở cửa phòng sinh hoạt cộng đồng.`,
          },
        });
      }
      return vecs;
    };

    const preStaleAttempt = await indexDocument(preIndexedDoc.id, {
      force: true,
      provider: preReindexProvider,
    });
    const preDocAfterStale = await prisma.buildingDocument.findUnique({ where: { id: preIndexedDoc.id } });
    const prePhysicalChunksAfterStale = await prisma.documentChunk.count({
      where: { documentId: preIndexedDoc.id },
    });

    // Check BOTH hybrid (FTS + vector) AND keyword-fallback retrieval while PENDING
    const pendingHybridCheck = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi tầng thượng`,
      topK: 10,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    const pendingFtsCheck = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi`,
      topK: 10,
      provider: new MockEmbeddingProvider({ shouldFail: true }),
    });

    assert(
      processingHiddenVerified &&
        preStaleAttempt.status === 'STALE_SOURCE' &&
        preStaleAttempt.retryable === true &&
        preDocAfterStale?.indexingStatus === DocumentIndexingStatus.PENDING &&
        prePhysicalChunksAfterStale >= 1 &&
        pendingHybridCheck.results.every((r) => r.documentId !== preIndexedDoc.id) &&
        pendingFtsCheck.results.every((r) => r.documentId !== preIndexedDoc.id),
      'W2-STALE-3B: Old chunks physically remain after STALE_SOURCE, yet retrieval excludes the doc in BOTH PROCESSING and PENDING (FTS + vector)'
    );

    // Also verify FAILED and NOT_INDEXED exclude physical chunks fail-closed
    await prisma.buildingDocument.update({
      where: { id: preIndexedDoc.id },
      data: { indexingStatus: DocumentIndexingStatus.FAILED, indexingError: 'SIMULATED_FAIL' },
    });
    const failedCheck = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi`,
      topK: 10,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    await prisma.buildingDocument.update({
      where: { id: preIndexedDoc.id },
      data: { indexingStatus: DocumentIndexingStatus.NOT_INDEXED, indexingError: null },
    });
    const notIndexedCheck = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi`,
      topK: 10,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    assert(
      failedCheck.results.every((r) => r.documentId !== preIndexedDoc.id) &&
        notIndexedCheck.results.every((r) => r.documentId !== preIndexedDoc.id),
      'W2-STALE-3C: FAILED and NOT_INDEXED documents are excluded fail-closed even with physical chunks present'
    );

    // Retry indexing -> INDEXED with NEW_SOURCE_MARKER only
    const preRetry = await indexDocument(preIndexedDoc.id, { provider: preIndexedProvider });
    const afterRetryNewHit = await retrieveResidentKnowledge({
      query: `${preNewMarker} phòng sinh hoạt cộng đồng`,
      topK: 5,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    const afterRetryOldHit = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi tầng thượng`,
      topK: 10,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    const afterRetryOldFts = await retrieveResidentKnowledge({
      query: `${preOldMarker} hồ bơi`,
      topK: 10,
      provider: new MockEmbeddingProvider({ shouldFail: true }),
    });
    const afterRetryDbChunks = await prisma.documentChunk.findMany({
      where: { documentId: preIndexedDoc.id },
    });
    const newHitDoc = afterRetryNewHit.results.find((r) => r.documentId === preIndexedDoc.id);
    assert(
      preRetry.status === 'INDEXED' &&
        Boolean(
          newHitDoc &&
            newHitDoc.matchedBy.includes('KEYWORD') &&
            newHitDoc.matchedBy.includes('VECTOR') &&
            newHitDoc.excerpt.includes(preNewMarker)
        ) &&
        afterRetryDbChunks.length >= 1 &&
        afterRetryDbChunks.every((c: any) => !c.content.includes(preOldMarker)) &&
        afterRetryOldFts.results.every((r) => r.documentId !== preIndexedDoc.id) &&
        afterRetryOldHit.results.every((r) => !r.excerpt.includes(preOldMarker)),
      'W2-STALE-4: Retry indexes NEW_SOURCE_MARKER cleanly (KEYWORD + VECTOR) and OLD_SOURCE_MARKER is never returned'
    );

    // 12. PARTIAL document remains searchable through keyword retrieval
    const partialMarker = `${SENTINEL}_PARTIAL_FTS_OK`;
    const partialDoc = await prisma.buildingDocument.create({
      data: {
        title: `Partial FTS Doc ${TAG}`,
        documentCode: `KB-PART-${TAG}`,
        category: DocumentCategory.UTILITY_GUIDE,
        visibility: DocumentVisibility.RESIDENTS,
        status: DocumentStatus.PUBLISHED,
        ownerDepartment: StaffDepartment.RECEPTION,
        content: `Hướng dẫn phòng gym ${partialMarker} mở cửa từ 06:00 sáng hàng ngày.`,
        effectiveFrom: pastDate,
        effectiveTo: futureDate,
        createdById: staffRec.user.id,
        publishedById: admin.user.id,
        publishedAt: new Date(),
      },
    });
    trackDoc(partialDoc.id);
    const partialIdx = await indexDocument(partialDoc.id, {
      provider: new MockEmbeddingProvider({ shouldFail: true, failMessage: 'MODEL_MISSING' }),
    });
    const partialWithWorkingProvider = await retrieveResidentKnowledge({
      query: `${partialMarker} phòng gym`,
      category: DocumentCategory.UTILITY_GUIDE,
      topK: 5,
      provider: preIndexedProvider,
      minVectorSimilarity: 0,
    });
    const partialWithFailingProvider = await retrieveResidentKnowledge({
      query: `${partialMarker} phòng gym`,
      category: DocumentCategory.UTILITY_GUIDE,
      topK: 5,
      provider: new MockEmbeddingProvider({ shouldFail: true }),
    });
    assert(
      partialIdx.status === 'PARTIAL' &&
        partialWithWorkingProvider.mode === 'KEYWORD_FALLBACK' &&
        partialWithWorkingProvider.results.some(
          (r) =>
            r.documentId === partialDoc.id &&
            r.matchedBy.includes('KEYWORD') &&
            r.scores.vector === null
        ) &&
        partialWithFailingProvider.mode === 'KEYWORD_FALLBACK' &&
        partialWithFailingProvider.results.some((r) => r.documentId === partialDoc.id),
      'W2-PARTIAL-1: PARTIAL documents remain searchable via keyword FTS under both working and failing embedding providers'
    );
  } finally {
    setEmbeddingProviderForTests(null);
    if (origIndexingFlag === undefined) delete process.env.RAG_INDEXING_ENABLED;
    else process.env.RAG_INDEXING_ENABLED = origIndexingFlag;
    if (origRetrievalFlag === undefined) delete process.env.RAG_RETRIEVAL_ENABLED;
    else process.env.RAG_RETRIEVAL_ENABLED = origRetrievalFlag;

    if (createdDocIds.length > 0) {
      await prisma.buildingDocument.deleteMany({ where: { id: { in: createdDocIds } } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n📊 KẾT QUẢ RAG WAVE 2 INTEGRATION: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}
