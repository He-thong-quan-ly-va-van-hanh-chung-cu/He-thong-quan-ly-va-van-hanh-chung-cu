// =========================================================================
// UNIT TEST SUITE: RAG WAVE 2/4 — CHUNKING, EMBEDDINGS, RRF & INDEXING POLICY
// Run: npm run test:rag-wave2
// Uses MockEmbeddingProvider only (zero 118 MB downloads / zero network).
// =========================================================================

import fs from 'fs';
import os from 'os';
import path from 'path';
import { DocumentCategory, DocumentStatus, DocumentVisibility } from '@prisma/client';
import {
  TokenCounter,
  buildFullPassageInput,
  chunkDocumentText,
  computeContentSha256,
  estimateTokenCount,
} from './chunking.service';
import {
  LocalTransformersEmbeddingProvider,
  MockEmbeddingProvider,
  inspectLocalModelCache,
  l2NormalizeVector,
  serializeVectorLiteral,
} from './embedding.service';
import {
  RAG_MODEL_MAX_INPUT_TOKENS,
  getRagEmbeddingLocalModelPath,
} from './rag.config';
import { resolveDocumentIndexableSource } from './indexing.service';
import {
  fuseResultsWithRrf,
  truncateExcerpt,
  validateResidentCategoryFilter,
  validateRetrievalQuery,
} from './retrieval.service';
import { buildAiIndexingStatus } from '../documents/documents.policy';

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

async function main() {
  console.log('\n======================================================');
  console.log('🧪 UNIT TEST: RAG WAVE 2/4 CHUNKING, EMBEDDING & RRF');
  console.log('======================================================\n');

  // 1. Chunking: H1-H3 headings, page markers, lines, Unicode NFC & determinism
  console.log('1. Structured Chunking:');
  const mdDoc = [
    '<!-- page:1 -->',
    '# Nội quy chung cư',
    '',
    '## Quy định gửi xe',
    'Cư dân cần đăng ký thẻ xe tại quầy lễ tân tầng 1 trước khi sử dụng hầm xe.',
    '',
    '### Phí gửi xe tháng',
    '| Loại xe | Mức phí |',
    '| --- | --- |',
    '| Xe máy | 100.000đ |',
    '| Ô tô | 1.200.000đ |',
    '',
    '<!-- page:2 -->',
    '## Quy định sửa chữa',
    'Mọi công việc thi công gây tiếng ồn chỉ được thực hiện từ 08:00 đến 17:00 các ngày làm việc.',
  ].join('\n');

  const r1 = chunkDocumentText(mdDoc);
  const r2 = chunkDocumentText(mdDoc);
  assert(
    r1.chunks.length >= 3 && r1.documentHash === r2.documentHash,
    'W2-CHK-1: Deterministic chunking produces identical documentHash across runs'
  );
  assert(
    r1.chunks.every((c, idx) => c.chunkIndex === idx && /^[a-f0-9]{64}$/.test(c.contentHash)),
    'W2-CHK-2: Sequential chunkIndex and valid SHA-256 contentHash on every chunk'
  );
  assert(
    r1.chunks.every((c) => c.startLine >= 1 && c.endLine >= c.startLine && c.tokenCount >= 1),
    'W2-CHK-3: Valid startLine/endLine/tokenCount invariants for DB CHECK constraint'
  );
  const tableChunk = r1.chunks.find((c) => c.content.includes('| Xe máy | 100.000đ |'));
  assert(
    Boolean(
      tableChunk &&
        tableChunk.content.includes('| Loại xe | Mức phí |') &&
        tableChunk.content.includes('| Ô tô | 1.200.000đ |') &&
        tableChunk.pageNumber === 1 &&
        tableChunk.headingPath.includes('Phí gửi xe tháng')
    ),
    'W2-CHK-4: Markdown table kept intact with headingPath and pageNumber=1'
  );
  const page2Chunk = r1.chunks.find((c) => c.content.includes('tiếng ồn'));
  assert(
    Boolean(page2Chunk && page2Chunk.pageNumber === 2),
    'W2-CHK-5: <!-- page:2 --> marker tracked accurately on subsequent section'
  );
  assert(
    r1.chunks.every((c) => !c.content.includes('<!-- page:')),
    'W2-CHK-6: Page marker comments stripped from displayed chunk content'
  );

  // Oversized Markdown table splits at row boundaries & repeats header
  const manyRows = Array.from({ length: 28 }, (_, i) => `| Mục ${i + 1} | Mô tả chi tiết khoản phí dịch vụ số ${i + 1} trong tòa nhà chung cư |`).join('\n');
  const bigTableDoc = `# Biểu phí\n| Khoản mục | Nội dung chi tiết |\n| --- | --- |\n${manyRows}`;
  const bigTableRes = chunkDocumentText(bigTableDoc, { maxTokens: 160, overlapTokens: 20 });
  assert(
    bigTableRes.chunks.length >= 2 &&
      bigTableRes.chunks.every(
        (c) =>
          c.content.includes('| Khoản mục | Nội dung chi tiết |') &&
          c.content.includes('| --- | --- |')
      ),
    'W2-CHK-7: Oversized Markdown table splits cleanly at row boundaries repeating header'
  );

  // Oversized prose respects token cap with overlap
  const longPara = Array.from({ length: 220 }, (_, i) => `từ${i}`).join(' ');
  const longRes = chunkDocumentText(`# Hướng dẫn dài\n${longPara}`, { maxTokens: 120, overlapTokens: 25 });
  assert(
    longRes.chunks.length >= 2 &&
      longRes.chunks.every((c) => c.tokenCount <= 120 && c.tokenCountMode === 'ESTIMATED_HEURISTIC'),
    'W2-CHK-8: Oversized prose split within configured full-input token cap (honest ESTIMATED_HEURISTIC mode)'
  );

  // Unicode NFC normalization
  const nfd = 'Nội quy chung cư'.normalize('NFD');
  const nfc = 'Nội quy chung cư'.normalize('NFC');
  assert(
    computeContentSha256(nfd) === computeContentSha256(nfc),
    'W2-CHK-9: SHA-256 contentHash normalizes Vietnamese text to Unicode NFC'
  );

  // Vietnamese & English long text, 2000-char unbroken string, deep headings & oversized single table row
  const longViDoc = Array.from(
    { length: 140 },
    (_, i) => `Khoản ${i + 1}: Cư dân phải đăng ký phương tiện tại lễ tân và giữ gìn vệ sinh hành lang chung.`
  ).join(' ');
  const longEnDoc = Array.from(
    { length: 140 },
    (_, i) => `Section ${i + 1}: Residents must follow fire safety evacuation routes and elevator maintenance notices.`
  ).join(' ');
  const unbrokenStr = `https://example.invalid/doc/${'abc123đê'.repeat(260)}`;
  const oversizedRow = `| Siêu dài | ${'x9y8z7'.repeat(300)} |`;
  const deepDoc = [
    '# Tài liệu tổng hợp tòa nhà',
    '## Mục tiếng Việt dài',
    `### Quy định chi tiết về vận hành thang máy và phòng cháy chữa cháy`,
    longViDoc,
    '## Long English Section',
    longEnDoc,
    '## Unbroken String',
    unbrokenStr,
    '## Oversized Single Table Row',
    '| Cột 1 | Cột 2 |',
    '| --- | --- |',
    oversizedRow,
  ].join('\n\n');

  const deepRes = chunkDocumentText(deepDoc);
  assert(
    deepRes.tokenCountMode === 'ESTIMATED_HEURISTIC' &&
      deepRes.chunks.length >= 10 &&
      deepRes.chunks.every(
        (c) =>
          c.tokenCount <= RAG_MODEL_MAX_INPUT_TOKENS &&
          estimateTokenCount(buildFullPassageInput(c.headingPath, c.content)) <= RAG_MODEL_MAX_INPUT_TOKENS &&
          c.contentTokenCount <= c.tokenCount
      ),
    'W2-CHK-10: Vietnamese, English, unbroken 2000+ char string, deep headings & oversized table row all fit <= 512 full input budget'
  );

  // Exact tokenizer interface enforcement (counting full passage: + heading + content)
  const fakeExactCounter: TokenCounter = {
    mode: 'EXACT_MODEL_TOKENIZER',
    modelName: 'test/exact-tokenizer',
    countTokens: (text: string) => Array.from(text).length + 2,
  };
  const exactRes = chunkDocumentText(
    '# Tiêu đề chính\n## Phụ mục dài về quy trình\nNội dung ngắn gọn để kiểm chứng bộ đếm chính xác bao gồm tiền tố passage và tiêu đề.',
    { tokenCounter: fakeExactCounter, maxTokens: 160 }
  );
  assert(
    exactRes.tokenCountMode === 'EXACT_MODEL_TOKENIZER' &&
      exactRes.chunks.length >= 1 &&
      exactRes.chunks.every(
        (c) =>
          c.tokenCountMode === 'EXACT_MODEL_TOKENIZER' &&
          c.tokenCount === fakeExactCounter.countTokens(buildFullPassageInput(c.headingPath, c.content)) &&
          c.tokenCount <= 160
      ),
    'W2-CHK-11: Custom exact tokenizer counts complete passage: + heading + content and enforces budget strictly'
  );

  // Distinct cacheDir vs localModelPath & inspectLocalModelCache missing file detection
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-w2-cache-inspect-'));
  try {
    const distinctLocal = getRagEmbeddingLocalModelPath(tmpCache);
    const modelDir = path.join(tmpCache, 'Xenova', 'multilingual-e5-small');
    fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
    fs.writeFileSync(path.join(modelDir, 'config.json'), '{}');
    const partialInspect = inspectLocalModelCache(tmpCache, 'Xenova/multilingual-e5-small', distinctLocal);

    fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}');
    fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}');
    fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'bin');
    const fullInspect = inspectLocalModelCache(tmpCache, 'Xenova/multilingual-e5-small', distinctLocal);

    assert(
      path.resolve(distinctLocal) !== path.resolve(tmpCache) &&
        !partialInspect.ready &&
        partialInspect.missingFiles.includes('tokenizer.json') &&
        partialInspect.missingFiles.includes('tokenizer_config.json') &&
        partialInspect.missingFiles.includes('onnx/*.onnx') &&
        fullInspect.ready &&
        fullInspect.source === 'cacheDir',
      'W2-EMB-5: Distinct cacheDir/localModelPath enforced and inspectLocalModelCache detects missing tokenizer/ONNX files'
    );
  } finally {
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }

  // 2. Source eligibility & content priority
  console.log('\n2. Source Eligibility & Content Priority:');
  const baseEligible = {
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.PUBLISHED,
    effectiveFrom: new Date('2025-01-01T00:00:00.000Z'),
    effectiveTo: new Date('2028-01-01T00:00:00.000Z'),
    mediaAssetId: 10 as number | null,
    extractedText: 'Extracted PDF text here',
    manualTranscriptionText: 'Manual transcription text',
    content: 'Raw form content text',
  };
  const now = new Date('2026-06-01T00:00:00.000Z');

  assert(
    resolveDocumentIndexableSource(baseEligible, now)?.sourceType === 'EXTRACTED_TEXT',
    'W2-SRC-1: Priority #1 uses extractedText when present'
  );
  assert(
    resolveDocumentIndexableSource({ ...baseEligible, extractedText: '   ' }, now)?.sourceType ===
      'MANUAL_TRANSCRIPTION',
    'W2-SRC-2: Priority #2 falls back to manualTranscriptionText'
  );
  assert(
    resolveDocumentIndexableSource(
      { ...baseEligible, extractedText: null, manualTranscriptionText: null, mediaAssetId: 10 },
      now
    ) === null,
    'W2-SRC-3: NEVER indexes raw content when mediaAssetId is non-null'
  );
  assert(
    resolveDocumentIndexableSource(
      { ...baseEligible, extractedText: null, manualTranscriptionText: null, mediaAssetId: null },
      now
    )?.sourceType === 'INLINE_CONTENT',
    'W2-SRC-4: Priority #3 uses inline content ONLY when mediaAssetId === null'
  );
  assert(
    resolveDocumentIndexableSource({ ...baseEligible, category: DocumentCategory.INTERNAL_SOP }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, visibility: DocumentVisibility.STAFF_ONLY }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, status: DocumentStatus.DRAFT }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, status: DocumentStatus.PENDING_REVIEW }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, status: DocumentStatus.WITHDRAWN }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, status: DocumentStatus.ARCHIVED }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, effectiveFrom: new Date('2027-01-01T00:00:00Z') }, now) === null &&
      resolveDocumentIndexableSource({ ...baseEligible, effectiveTo: new Date('2026-01-01T00:00:00Z') }, now) === null,
    'W2-SRC-5: All ineligible statuses/categories/visibilities/windows return null'
  );

  // 3. Embedding helpers & strict offline guard
  console.log('\n3. Embeddings & Offline Runtime Guard:');
  const mockProvider = new MockEmbeddingProvider();
  const vA = await mockProvider.embedPassage('phí gửi xe máy tầng hầm');
  const vB = await mockProvider.embedQuery('phí gửi xe máy');
  const vC = await mockProvider.embedQuery('báo cháy lối thoát hiểm');
  const normA = Math.sqrt(vA.reduce((acc, x) => acc + x * x, 0));
  const simAB = vA.reduce((acc, x, i) => acc + x * vB[i], 0);
  const simAC = vA.reduce((acc, x, i) => acc + x * vC[i], 0);
  assert(
    vA.length === 384 && Math.abs(normA - 1) < 1e-6 && simAB > simAC,
    'W2-EMB-1: MockEmbeddingProvider returns 384-dim unit-norm vectors with semantic token affinity'
  );
  const vecLit = serializeVectorLiteral(vA, 384);
  assert(
    vecLit.startsWith('[') && vecLit.endsWith(']') && vecLit.split(',').length === 384,
    'W2-EMB-2: serializeVectorLiteral outputs safe pgvector literal with 384 floats'
  );
  let badNormErr = '';
  try {
    l2NormalizeVector(new Array(384).fill(0));
  } catch (e: any) {
    badNormErr = String(e?.message || '');
  }
  assert(badNormErr.includes('EMBEDDING_ZERO_NORM'), 'W2-EMB-3: Zero-norm vector rejected fail-closed');

  const offlineMissing = new LocalTransformersEmbeddingProvider({
    modelName: 'Xenova/multilingual-e5-small',
    cacheDir: path.join(os.tmpdir(), 'rag-wave2-nonexistent-cache-dir'),
  });
  let missingCacheErr = '';
  try {
    await offlineMissing.embedQuery('kiểm tra offline');
  } catch (e: any) {
    missingCacheErr = String(e?.message || '');
  }
  assert(
    !(await offlineMissing.isAvailable()) && missingCacheErr.includes('EMBEDDING_MODEL_NOT_CACHED'),
    'W2-EMB-4: LocalTransformersEmbeddingProvider fails closed offline when cache is absent'
  );

  // 4. Retrieval validation & RRF fusion
  console.log('\n4. Retrieval Validation & RRF Fusion:');
  assert(!validateRetrievalQuery('a').isValid, 'W2-RET-1: Rejects query shorter than 2 chars');
  assert(!validateRetrievalQuery('ok\u0000bad').isValid, 'W2-RET-2: Rejects null bytes in query');
  assert(
    !validateResidentCategoryFilter('INTERNAL_SOP').isValid,
    'W2-RET-3: Rejects INTERNAL_SOP category filter'
  );
  assert(
    validateResidentCategoryFilter('FIRE_SAFETY').category === DocumentCategory.FIRE_SAFETY,
    'W2-RET-4: Accepts valid resident category filter'
  );

  const mkRow = (chunkId: number, score: number) => ({
    chunkId,
    documentId: 1,
    documentCode: 'KB-01',
    title: 'Nội quy',
    category: 'REGULATIONS',
    version: 1,
    sectionId: 'sec-001',
    headingPath: ['Nội quy'],
    pageNumber: 1,
    startLine: 1,
    endLine: 5,
    content: `Chunk ${chunkId}`,
    sourceAuthority: 'BQL',
    sourceReference: 'Ref 1',
    effectiveFrom: null,
    effectiveTo: null,
    score,
  });

  const fused = fuseResultsWithRrf(
    [mkRow(10, 0.9), mkRow(20, 0.5)],
    [mkRow(20, 0.85), mkRow(30, 0.7)],
    5,
    60
  );
  assert(
    fused.length === 3 &&
      fused[0].chunkId === 20 &&
      fused[0].matchedBy.includes('KEYWORD') &&
      fused[0].matchedBy.includes('VECTOR'),
    'W2-RET-5: RRF boosts chunk appearing in both keyword and vector rankings'
  );
  assert(
    truncateExcerpt('a'.repeat(50), 20).endsWith('…') && truncateExcerpt('a'.repeat(50), 20).length === 21,
    'W2-RET-6: truncateExcerpt caps long excerpts cleanly'
  );

  // 5. buildAiIndexingStatus
  console.log('\n5. buildAiIndexingStatus States:');
  const indexedStatus = buildAiIndexingStatus(
    {
      category: DocumentCategory.REGULATIONS,
      visibility: DocumentVisibility.RESIDENTS,
      status: DocumentStatus.PUBLISHED,
      indexingStatus: 'INDEXED',
      indexedChunkCount: 7,
      indexedAt: now,
      indexedModel: 'Xenova/multilingual-e5-small',
    },
    now
  );
  assert(
    indexedStatus.state === 'INDEXED' &&
      indexedStatus.chunkCount === 7 &&
      indexedStatus.eligibleForWave2 === true &&
      indexedStatus.label.includes('7 đoạn'),
    'W2-POL-1: buildAiIndexingStatus reports INDEXED state with live chunk count'
  );
  const partialStatus = buildAiIndexingStatus(
    {
      category: DocumentCategory.REGULATIONS,
      visibility: DocumentVisibility.RESIDENTS,
      status: DocumentStatus.PUBLISHED,
      indexingStatus: 'PARTIAL',
      indexedChunkCount: 3,
      indexingError: 'MODEL_MISSING',
    },
    now
  );
  assert(
    partialStatus.state === 'PARTIAL' && partialStatus.indexingError === 'MODEL_MISSING',
    'W2-POL-2: buildAiIndexingStatus reports PARTIAL state with error detail'
  );

  console.log(`\n📊 KẾT QUẢ RAG WAVE 2 UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('❌ Fatal error in rag-wave2.test.ts:', err);
  process.exit(1);
});
