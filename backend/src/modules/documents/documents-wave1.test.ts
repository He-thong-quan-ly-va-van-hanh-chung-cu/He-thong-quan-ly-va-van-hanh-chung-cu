// =========================================================================
// UNIT TEST SUITE: RAG WAVE 1/4 — DOCUMENT SECURITY, METADATA & INGESTION
// Run: npm run test:documents-wave1
// =========================================================================

import { DocumentCategory, DocumentIngestionStatus, DocumentStatus, DocumentVisibility, Role, StaffDepartment } from '@prisma/client';
import {
  AI_INDEXING_HONEST_LABEL,
  buildAiIndexingStatus,
  buildDocumentScopeWhere,
  buildResidentEffectiveDocumentWhere,
  canUserManageDocumentInScope,
  canUserReadDocument,
  canUserReviewOrWithdrawInScope,
  canUserSeeInternalGovernanceFields,
  classifyDocumentEffectiveState,
  computeAdjustedEffectiveTo,
  doEffectiveWindowsOverlap,
  isDocumentAccessibleToResident,
} from './documents.policy';
import {
  computeContentSha256,
  MAX_DOCUMENT_CONTENT_LENGTH,
  MAX_DOCUMENT_DESCRIPTION_LENGTH,
  validateCreateDocumentInput,
  validateDocumentForPublish,
  validateManualTranscriptionInput,
  validateReviewDecisionReason,
  validateUpdateDocumentInput,
} from './documents.validator';
import { parseMarkdownDocument } from './ingestion/markdown.parser';
import { extractPdfTextSafe } from './ingestion/pdf.extractor';
import {
  extractDocumentPreviewAndPersist,
  ingestDocumentSource,
  isRagIngestionEnabled,
  sanitizeIngestionError,
} from './ingestion/document-ingestion.service';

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

function escapePdfLiteral(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildMinimalPdfBuffer(lines: string[]): Buffer {
  const streamLines = ['BT', '/F1 12 Tf', '72 720 Td', '14 TL'];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) streamLines.push('T*');
    streamLines.push(`(${escapePdfLiteral(lines[i])}) Tj`);
  }
  streamLines.push('ET');
  const streamBody = streamLines.join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'ascii')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'ascii'));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, 'ascii');
  body += `xref\n0 ${objects.length + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, 'ascii');
}

async function main() {
  console.log('\n======================================================');
  console.log('🧪 UNIT TEST: RAG WAVE 1/4 DOCUMENTS & INGESTION');
  console.log('======================================================\n');

  // 1. P0 INTERNAL_SOP Policy & Validator Enforcement
  console.log('1. P0 INTERNAL_SOP Enforcement:');
  assert(
    !isDocumentAccessibleToResident({
      category: DocumentCategory.INTERNAL_SOP,
      visibility: DocumentVisibility.RESIDENTS,
      status: 'PUBLISHED',
    }),
    'W1-P0-1: INTERNAL_SOP + RESIDENTS still denied to RESIDENT'
  );
  assert(
    !isDocumentAccessibleToResident({
      category: undefined,
      visibility: DocumentVisibility.RESIDENTS,
      status: 'PUBLISHED',
    }),
    'W1-P0-2: Missing category fails closed for RESIDENT'
  );
  const residentWhere = buildResidentEffectiveDocumentWhere(new Date('2026-12-30T00:00:00Z'));
  assert(
    residentWhere.category?.not === DocumentCategory.INTERNAL_SOP &&
      residentWhere.visibility === DocumentVisibility.RESIDENTS,
    'W1-P0-3: buildResidentEffectiveDocumentWhere excludes INTERNAL_SOP'
  );

  const sopDefaultVis = validateCreateDocumentInput({
    title: 'Quy trình trực ca lễ tân',
    category: 'INTERNAL_SOP',
    content: 'Nội dung quy trình nội bộ.',
  });
  assert(
    sopDefaultVis.isValid && sopDefaultVis.parsed?.visibility === DocumentVisibility.STAFF_ONLY,
    'W1-P0-4: Omitted visibility for INTERNAL_SOP defaults to STAFF_ONLY'
  );

  const sopResidentRejected = validateCreateDocumentInput({
    title: 'Quy trình nội bộ rò rỉ',
    category: 'INTERNAL_SOP',
    visibility: 'RESIDENTS',
    content: 'Không được hiển thị cư dân.',
  });
  assert(!sopResidentRejected.isValid, 'W1-P0-5: INTERNAL_SOP + RESIDENTS rejected on create');

  const sopUpdateRejected = validateUpdateDocumentInput({
    category: 'INTERNAL_SOP',
    visibility: 'RESIDENTS',
  });
  assert(!sopUpdateRejected.isValid, 'W1-P0-6: INTERNAL_SOP + RESIDENTS rejected on update');

  // 2. No Silent Truncation + NFC/LF Normalization + Metadata/Provenance
  console.log('\n2. No Silent Truncation & Provenance Validation:');
  const exact100k = 'á'.repeat(MAX_DOCUMENT_CONTENT_LENGTH);
  const ok100k = validateCreateDocumentInput({
    title: 'Tài liệu dài hợp lệ',
    category: 'REGULATIONS',
    content: exact100k,
  });
  assert(
    ok100k.isValid && ok100k.parsed?.content?.length === MAX_DOCUMENT_CONTENT_LENGTH,
    'W1-VAL-1: Accepts exact 100,000 NFC Vietnamese chars without truncation'
  );

  const over100k = validateCreateDocumentInput({
    title: 'Tài liệu vượt giới hạn',
    category: 'REGULATIONS',
    content: 'a'.repeat(MAX_DOCUMENT_CONTENT_LENGTH + 1),
  });
  assert(!over100k.isValid, 'W1-VAL-2: Rejects 100,001 chars explicitly (no silent slice)');

  const overDesc = validateCreateDocumentInput({
    title: 'Mô tả vượt giới hạn',
    category: 'REGULATIONS',
    description: 'd'.repeat(MAX_DOCUMENT_DESCRIPTION_LENGTH + 1),
    content: 'Nội dung hợp lệ',
  });
  assert(!overDesc.isValid, 'W1-VAL-3: Rejects description > 1,000 chars explicitly');

  const nfdText = 'Quy đi\u0323nh\r\nDo\u0300ng 2';
  const normDoc = validateCreateDocumentInput({
    title: 'Kiểm tra NFC',
    documentCode: 'doc-reg-001',
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-01/2026',
    content: nfdText,
  });
  assert(
    normDoc.isValid &&
      normDoc.parsed?.documentCode === 'DOC-REG-001' &&
      normDoc.parsed?.content === nfdText.replace(/\r\n/g, '\n').normalize('NFC') &&
      normDoc.parsed?.contentSha256 === computeContentSha256(nfdText),
    'W1-VAL-4: Normalizes documentCode, UTF-8 NFC, LF and computes SHA-256'
  );

  const badPubMissingProv = validateDocumentForPublish({
    title: 'Nội quy chưa đủ provenance',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    content: 'Nội dung chính thức.',
  });
  assert(
    !badPubMissingProv.isValid && badPubMissingProv.errors.length >= 3,
    'W1-PUB-1: Publish rejects missing documentCode/sourceAuthority/sourceReference'
  );

  const badPubPlaceholder = validateDocumentForPublish({
    title: 'Nội quy mẫu',
    documentCode: 'DOC-REG-002',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý',
    sourceReference: 'QĐ-02/2026',
    content: 'Phí gửi xe: [PLACEHOLDER: điền mức phí thật]',
  });
  assert(!badPubPlaceholder.isValid, 'W1-PUB-2: Publish rejects [PLACEHOLDER] marker');

  const badPubNeedsReview = validateDocumentForPublish({
    title: 'PDF scan chưa rà soát',
    documentCode: 'DOC-REG-003',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý',
    sourceReference: 'QĐ-03/2026',
    mediaAssetId: 12,
    content: null,
    ingestionStatus: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
  });
  assert(!badPubNeedsReview.isValid, 'W1-PUB-3: Publish blocks PDF-only NEEDS_MANUAL_REVIEW document');

  // 3. UTC Effective Window Overlap Helpers
  console.log('\n3. Effective Window Helpers:');
  const t1 = new Date('2027-01-01T00:00:00.000Z');
  const t2 = new Date('2027-02-01T00:00:00.000Z');
  const adj = computeAdjustedEffectiveTo(t2);
  assert(
    doEffectiveWindowsOverlap({ effectiveFrom: t1, effectiveTo: null }, { effectiveFrom: t2, effectiveTo: null }) &&
      !doEffectiveWindowsOverlap({ effectiveFrom: t1, effectiveTo: adj }, { effectiveFrom: t2, effectiveTo: null }),
    'W1-WIN-1: Adjusted effectiveTo = newEffectiveFrom - 1ms eliminates UTC overlap'
  );

  // 4. Markdown Parser (NFC, H1-H3, Tables, Fenced Code)
  console.log('\n4. Markdown Parser:');
  const mdSample = [
    '# Nội quy tòa nhà',
    'Áp dụng cho toàn thể cư dân.',
    '## Giờ yên tĩnh',
    'Không gây ồn từ 22:00 đến 06:00.',
    '### Bảng khung giờ thi công',
    '| Ngày | Khung giờ |',
    '| --- | --- |',
    '| Thứ 2 - Thứ 6 | 08:00 - 17:00 |',
    '```md',
    '# Đây không phải heading',
    '```',
  ].join('\r\n');
  const parsedMd = parseMarkdownDocument(mdSample);
  assert(
    parsedMd.sectionCount === 3 &&
      parsedMd.tableCount === 1 &&
      parsedMd.sections[2].hasTable === true &&
      parsedMd.sections[2].headingPath.join(' > ') === 'Nội quy tòa nhà > Giờ yên tĩnh > Bảng khung giờ thi công' &&
      parsedMd.sections[0].sectionId.startsWith('sec-001-'),
    'W1-MD-1: Parses H1–H3, preserves Markdown tables, ignores fenced headings & builds stable sectionIds'
  );

  // 5. PDF Text Extraction Guards (real PDF via unpdf)
  console.log('\n5. PDF Extraction (unpdf + security guards):');
  const textPdf = buildMinimalPdfBuffer([
    'Apartment Regulations Building A',
    'Quiet hours start at 22:00 and end at 06:00 every night.',
    'Contact reception desk for elevator maintenance scheduling.',
  ]);
  const extracted = await extractPdfTextSafe(textPdf);
  assert(
    extracted.status === 'EXTRACTED' &&
      extracted.pageCount === 1 &&
      Boolean(extracted.extractedText?.includes('Quiet hours')) &&
      Boolean(extracted.contentSha256 && /^[a-f0-9]{64}$/.test(extracted.contentSha256)),
    'W1-PDF-1: Extracts page-ordered text and SHA-256 from valid PDF',
    `status=${extracted.status} err=${extracted.errorCode}`
  );

  const scanPdf = buildMinimalPdfBuffer(['Hi']);
  const scanRes = await extractPdfTextSafe(scanPdf);
  assert(
    scanRes.status === 'NEEDS_MANUAL_REVIEW' && scanRes.errorCode === 'SCANNED_OR_LOW_TEXT',
    'W1-PDF-2: Flags low-text/scanned PDF as NEEDS_MANUAL_REVIEW',
    `status=${scanRes.status} err=${scanRes.errorCode}`
  );

  const fakePdf = await extractPdfTextSafe(Buffer.from('NOT A REAL PDF FILE'));
  assert(
    fakePdf.status === 'FAILED' && fakePdf.errorCode === 'INVALID_MAGIC_BYTES',
    'W1-PDF-3: Rejects non-%PDF- magic bytes'
  );

  const oversizedPdf = await extractPdfTextSafe(textPdf, { maxBytes: 100 });
  assert(
    oversizedPdf.status === 'FAILED' && oversizedPdf.errorCode === 'PDF_TOO_LARGE',
    'W1-PDF-4: Rejects PDF exceeding byte limit'
  );

  const malformedPdf = await extractPdfTextSafe(Buffer.from('%PDF-1.4\ncorrupted-xref-garbage'));
  assert(
    malformedPdf.status === 'FAILED' && Boolean(malformedPdf.errorCode),
    'W1-PDF-5: Rejects malformed PDF gracefully without throwing'
  );

  // 6. Feature Flag & Error Sanitization
  console.log('\n6. Feature Flag & Sanitization:');
  const prevFlag = process.env.RAG_INGESTION_ENABLED;
  delete process.env.RAG_INGESTION_ENABLED;
  assert(!isRagIngestionEnabled(), 'W1-FLG-1: RAG_INGESTION_ENABLED defaults to false');
  if (prevFlag !== undefined) process.env.RAG_INGESTION_ENABLED = prevFlag;

  const sanitized = sanitizeIngestionError(
    'Failed at C:\\secret\\file.pdf token=supersecret123 postgresql://user:pass@host/db'
  );
  assert(
    Boolean(
      sanitized &&
        !sanitized.includes('supersecret123') &&
        !sanitized.includes('user:pass') &&
        !sanitized.includes('C:\\secret')
    ),
    'W1-FLG-2: sanitizeIngestionError redacts secrets, DSNs and local paths'
  );

  const mdOutcome = await ingestDocumentSource({ content: '# Tiêu đề\nNội dung kiểm thử.' });
  assert(
    mdOutcome.status === DocumentIngestionStatus.EXTRACTED && mdOutcome.sections.length === 1,
    'W1-ING-1: ingestDocumentSource processes Markdown directly without embeddings'
  );

  // 7. KM-ADMIN-01 Governance, Review Reason, Manual Transcription & Honest AI Indexing
  console.log('\n7. KM-ADMIN-01 Governance & Validators:');
  assert(
    validateReviewDecisionReason('Cần bổ sung căn cứ pháp lý').isValid &&
      !validateReviewDecisionReason('ngắn').isValid &&
      !validateReviewDecisionReason('a'.repeat(501)).isValid &&
      !validateReviewDecisionReason('bad\x07ctrl').isValid &&
      !validateReviewDecisionReason('data:image/png;base64,iVBORw0KGgo=').isValid,
    'KM-VAL-1: validateReviewDecisionReason enforces 5-500 chars, no control chars, no Base64'
  );

  assert(
    validateManualTranscriptionInput('Bản chép tay đầy đủ nội dung tài liệu scan.').isValid &&
      !validateManualTranscriptionInput('quá ngắn').isValid &&
      !validateManualTranscriptionInput('a'.repeat(MAX_DOCUMENT_CONTENT_LENGTH + 1)).isValid &&
      !validateManualTranscriptionInput('data:application/pdf;base64,JVBERi0xLjQ=').isValid,
    'KM-VAL-2: validateManualTranscriptionInput enforces 10-100,000 chars and rejects Base64'
  );

  const nowRef = new Date('2026-12-30T12:00:00.000Z');
  assert(
    classifyDocumentEffectiveState({ status: DocumentStatus.DRAFT }, nowRef) === 'NOT_PUBLISHED' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.PENDING_REVIEW }, nowRef) === 'NOT_PUBLISHED' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.REJECTED }, nowRef) === 'NOT_PUBLISHED' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.WITHDRAWN }, nowRef) === 'NOT_PUBLISHED' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.PUBLISHED, effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: '2027-01-01T00:00:00Z' }, nowRef) === 'ACTIVE' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.PUBLISHED, effectiveFrom: '2027-02-01T00:00:00Z' }, nowRef) === 'FUTURE' &&
      classifyDocumentEffectiveState({ status: DocumentStatus.PUBLISHED, effectiveTo: '2026-06-01T00:00:00Z' }, nowRef) === 'EXPIRED',
    'KM-POL-1: classifyDocumentEffectiveState handles all lifecycle and UTC effective states'
  );

  const deptValid = validateCreateDocumentInput({
    title: 'Hướng dẫn vận hành',
    category: 'UTILITY_GUIDE',
    ownerDepartment: 'OPERATIONS',
    content: 'Nội dung hướng dẫn.',
  });
  const deptInvalid = validateCreateDocumentInput({
    title: 'Hướng dẫn sai phòng ban',
    category: 'UTILITY_GUIDE',
    ownerDepartment: 'FAKE_DEPT',
    content: 'Nội dung hướng dẫn.',
  });
  assert(
    deptValid.isValid && deptValid.parsed?.ownerDepartment === StaffDepartment.OPERATIONS && !deptInvalid.isValid,
    'KM-VAL-3: ownerDepartment validates against StaffDepartment enum'
  );

  const pubWithTranscription = validateDocumentForPublish({
    title: 'PDF scan đã chép tay',
    documentCode: 'DOC-SCAN-001',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-09/2026',
    mediaAssetId: 12,
    content: null,
    manualTranscriptionText: 'Nội dung bản chép tay chính thức đã đối chiếu.',
    ingestionStatus: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
  });
  assert(
    pubWithTranscription.isValid,
    'KM-PUB-1: validateDocumentForPublish permits NEEDS_MANUAL_REVIEW PDF when manualTranscriptionText is provided'
  );

  const pubWithPlaceholderTrans = validateDocumentForPublish({
    title: 'PDF scan còn placeholder',
    documentCode: 'DOC-SCAN-002',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-10/2026',
    mediaAssetId: 12,
    content: null,
    manualTranscriptionText: 'Phí: [PLACEHOLDER: điền sau]',
    ingestionStatus: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
  });
  assert(!pubWithPlaceholderTrans.isValid, 'KM-PUB-2: validateDocumentForPublish rejects [PLACEHOLDER] inside manualTranscriptionText');

  const aiIdx = buildAiIndexingStatus(
    {
      category: DocumentCategory.REGULATIONS,
      visibility: DocumentVisibility.RESIDENTS,
      status: DocumentStatus.PUBLISHED,
    },
    nowRef
  );
  assert(
    aiIdx.state === 'NOT_INDEXED' &&
      aiIdx.label === AI_INDEXING_HONEST_LABEL &&
      aiIdx.eligibleForWave2 === true &&
      aiIdx.eligibleForFutureWave2 === true,
    'KM-AI-1: buildAiIndexingStatus reports honest NOT_INDEXED state when Wave 2 indexing is off'
  );

  // 8. KM-ADMIN-02A Security Hardening: Department Scope & Mandatory Processing
  console.log('\n8. KM-ADMIN-02A Department Scope & Source Readiness:');
  const adminActor = { id: 1, role: Role.ADMIN, department: null };
  const techActor = { id: 2, role: Role.STAFF, department: StaffDepartment.TECHNICAL };
  const secActor = { id: 3, role: Role.STAFF, department: StaffDepartment.SECURITY };
  const otherActor = { id: 4, role: Role.STAFF, department: StaffDepartment.OTHER };
  const bqtActor = { id: 5, role: Role.BQT, department: null };
  const resActor = { id: 6, role: Role.RESIDENT, department: null };

  const secSop = {
    category: DocumentCategory.INTERNAL_SOP,
    visibility: DocumentVisibility.STAFF_ONLY,
    status: DocumentStatus.PUBLISHED,
    ownerDepartment: StaffDepartment.SECURITY,
  };
  const orphanInternal = {
    category: DocumentCategory.INTERNAL_SOP,
    visibility: DocumentVisibility.STAFF_ONLY,
    status: DocumentStatus.DRAFT,
    ownerDepartment: null,
  };
  const techPublishedPublic = {
    category: DocumentCategory.UTILITY_GUIDE,
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.PUBLISHED,
    ownerDepartment: StaffDepartment.TECHNICAL,
    effectiveFrom: '2026-01-01T00:00:00Z',
  };

  assert(
    canUserReadDocument(secSop, adminActor, nowRef) &&
      canUserReadDocument(secSop, secActor, nowRef) &&
      !canUserReadDocument(secSop, techActor, nowRef) &&
      !canUserReadDocument(secSop, otherActor, nowRef) &&
      !canUserReadDocument(secSop, bqtActor, nowRef) &&
      !canUserReadDocument(secSop, resActor, nowRef),
    'KM02A-POL-1: Cross-department INTERNAL_SOP read denied for foreign STAFF, OTHER, BQT and RESIDENT'
  );
  assert(
    canUserReadDocument(orphanInternal, adminActor, nowRef) &&
      !canUserReadDocument(orphanInternal, secActor, nowRef) &&
      !canUserReadDocument(orphanInternal, techActor, nowRef),
    'KM02A-POL-2: Internal document missing ownerDepartment fails closed for STAFF'
  );
  assert(
    canUserReadDocument(techPublishedPublic, secActor, nowRef) &&
      !canUserSeeInternalGovernanceFields(techPublishedPublic, secActor) &&
      canUserSeeInternalGovernanceFields(techPublishedPublic, techActor) &&
      canUserSeeInternalGovernanceFields(techPublishedPublic, adminActor) &&
      !canUserManageDocumentInScope(techPublishedPublic, secActor) &&
      canUserManageDocumentInScope(techPublishedPublic, techActor) &&
      !canUserReviewOrWithdrawInScope(techPublishedPublic, secActor),
    'KM02A-POL-3: Foreign STAFF can read public active doc without internal fields and cannot manage/review it'
  );
  const techScopeWhere = buildDocumentScopeWhere(techActor, nowRef);
  const otherScopeWhere = buildDocumentScopeWhere(otherActor, nowRef);
  assert(
    Array.isArray(techScopeWhere.OR) &&
      techScopeWhere.OR[0]?.ownerDepartment === StaffDepartment.TECHNICAL &&
      !otherScopeWhere.OR,
    'KM02A-POL-4: buildDocumentScopeWhere scopes maker STAFF to own department and OTHER to resident-public only'
  );

  const unprocessedPdf = validateDocumentForPublish({
    title: 'PDF chưa trích xuất',
    documentCode: 'DOC-UNPROC-001',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-11/2026',
    mediaAssetId: 50,
    mediaAsset: { resourceType: 'raw', format: 'pdf' },
    content: 'Tóm tắt tự do không được thay thế trích xuất PDF.',
    ingestionStatus: DocumentIngestionStatus.NOT_PROCESSED,
  });
  assert(!unprocessedPdf.isValid, 'KM02A-PUB-1: Rejects NOT_PROCESSED attached PDF even when free-form content exists');

  const scannedPdfWithContentOnly = validateDocumentForPublish({
    title: 'PDF scan thiếu bản chép tay',
    documentCode: 'DOC-SCAN-003',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-12/2026',
    mediaAssetId: 51,
    mediaAsset: { resourceType: 'raw', format: 'pdf' },
    content: 'Nội dung tự do không thay thế bản chép tay PDF scan.',
    ingestionStatus: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
  });
  assert(!scannedPdfWithContentOnly.isValid, 'KM02A-PUB-2: Rejects NEEDS_MANUAL_REVIEW PDF when only free-form content exists');

  const imageNoTranscription = validateDocumentForPublish({
    title: 'Ảnh thông báo chưa chép tay',
    documentCode: 'DOC-IMG-001',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'TB-01/2026',
    mediaAssetId: 52,
    mediaAsset: { resourceType: 'image', format: 'png' },
    content: 'Không được coi ảnh là đã OCR.',
    ingestionStatus: DocumentIngestionStatus.EXTRACTED,
  });
  const imageWithTranscription = validateDocumentForPublish({
    title: 'Ảnh thông báo đã chép tay',
    documentCode: 'DOC-IMG-002',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'TB-02/2026',
    mediaAssetId: 52,
    mediaAsset: { resourceType: 'image', format: 'png' },
    manualTranscriptionText: 'Nội dung thông báo đã được nhân viên chép tay và đối chiếu đầy đủ.',
    ingestionStatus: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
  });
  assert(
    !imageNoTranscription.isValid && imageWithTranscription.isValid,
    'KM02A-PUB-3: Image attachment requires manualTranscriptionText (no fake OCR)'
  );

  const failedPdf = validateDocumentForPublish({
    title: 'PDF lỗi trích xuất',
    documentCode: 'DOC-FAIL-001',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    sourceAuthority: 'Ban Quản Lý Tòa Nhà',
    sourceReference: 'QĐ-13/2026',
    mediaAssetId: 53,
    mediaAsset: { resourceType: 'raw', format: 'pdf' },
    manualTranscriptionText: 'Bản chép tay vẫn phải chờ tệp PDF hợp lệ.',
    ingestionStatus: DocumentIngestionStatus.FAILED,
  });
  assert(!failedPdf.isValid, 'KM02A-PUB-4: Rejects FAILED extraction PDF');

  // 9. Direct extractDocumentPreviewAndPersist Unit Tests (AUD-E01)
  console.log('\n9. Direct extractDocumentPreviewAndPersist Unit Tests (AUD-E01):');

  const createMockDocDb = (initialDoc: Record<string, any>) => {
    const state = { ...initialDoc };
    const updates: Array<Record<string, any>> = [];
    const dbClient: any = {
      state,
      updates,
      buildingDocument: {
        findUnique: async () => ({ ...state }),
        update: async (args: any) => {
          updates.push({ ...args.data });
          Object.assign(state, args.data);
          return { ...state };
        },
      },
      $queryRaw: async () => [{ id: state.id }],
      $transaction: async (fn: (tx: any) => Promise<any>) => fn(dbClient),
    };
    return dbClient;
  };

  // Test A: Scanned/low-text PDF with non-empty manual content -> NEEDS_MANUAL_REVIEW (cannot bypass via content)
  const scanPreviewDb = createMockDocDb({
    id: 901,
    title: 'Scan PDF with content',
    documentCode: 'DOC-AUD-E01-A',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.DRAFT,
    ownerDepartment: StaffDepartment.OPERATIONS,
    sourceAuthority: 'Ban Quản Lý',
    sourceReference: 'TB-901/2026',
    content: '# Free-form manual summary\nMust NOT bypass scanned PDF review.',
    contentSha256: null,
    mediaAssetId: 701,
    mediaAsset: {
      id: 701,
      publicId: 'apartment/documents/scan_901',
      resourceType: 'raw',
      deliveryType: 'authenticated',
      format: 'pdf',
      bytes: scanPdf.byteLength,
      isConfirmed: true,
    },
    ingestionStatus: DocumentIngestionStatus.NOT_PROCESSED,
  });
  const scanPreviewRes = await extractDocumentPreviewAndPersist(901, {
    dbClient: scanPreviewDb,
    fetchPdfBytes: async () => ({ buffer: scanPdf }),
  });
  assert(
    scanPreviewRes.outcome.status === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW &&
      scanPreviewRes.outcome.extractedText === null &&
      scanPreviewRes.requiresManualReview === true &&
      scanPreviewRes.readyForReview === false &&
      scanPreviewDb.state.ingestionStatus === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW &&
      scanPreviewDb.state.extractedText === null &&
      scanPreviewDb.state.content.includes('Free-form manual summary'),
    'KM02B-EXT-1: Scanned PDF with non-empty content still produces NEEDS_MANUAL_REVIEW and never bypasses PDF review'
  );

  // Test B: Text PDF with differing non-empty manual content -> extracted PDF text is authoritative
  const textPreviewDb = createMockDocDb({
    id: 902,
    title: 'Text PDF with differing content',
    documentCode: 'DOC-AUD-E01-B',
    category: DocumentCategory.REGULATIONS,
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.DRAFT,
    ownerDepartment: StaffDepartment.OPERATIONS,
    sourceAuthority: 'Ban Quản Lý',
    sourceReference: 'TB-902/2026',
    content: 'DIFFERING_MANUAL_CONTENT_MARKER_SHOULD_NOT_BE_EXTRACTED',
    contentSha256: null,
    mediaAssetId: 702,
    mediaAsset: {
      id: 702,
      publicId: 'apartment/documents/text_902',
      resourceType: 'raw',
      deliveryType: 'authenticated',
      format: 'pdf',
      bytes: textPdf.byteLength,
      isConfirmed: true,
    },
    ingestionStatus: DocumentIngestionStatus.NOT_PROCESSED,
  });
  const textPreviewRes = await extractDocumentPreviewAndPersist(902, {
    dbClient: textPreviewDb,
    fetchPdfBytes: async () => ({ buffer: textPdf }),
  });
  assert(
    textPreviewRes.outcome.status === DocumentIngestionStatus.EXTRACTED &&
      textPreviewRes.pageCount === 1 &&
      Boolean(textPreviewRes.outcome.extractedText?.includes('Quiet hours start at 22:00')) &&
      !textPreviewRes.outcome.extractedText?.includes('DIFFERING_MANUAL_CONTENT_MARKER') &&
      textPreviewDb.state.extractedText === textPreviewRes.outcome.extractedText &&
      textPreviewDb.state.extractedPageCount === 1 &&
      textPreviewDb.state.content === 'DIFFERING_MANUAL_CONTENT_MARKER_SHOULD_NOT_BE_EXTRACTED',
    'KM02B-EXT-2: Text PDF is authoritative over differing doc.content without overwriting original content'
  );

  // Immutable states rejected before fetchPdfBytes or update
  let immutRejectedCount = 0;
  let immutFetchCalled = false;
  for (const st of [
    DocumentStatus.PENDING_REVIEW,
    DocumentStatus.PUBLISHED,
    DocumentStatus.WITHDRAWN,
    DocumentStatus.ARCHIVED,
  ]) {
    const immutDb = createMockDocDb({
      id: 903,
      status: st,
      content: 'Immutable content',
      mediaAssetId: 702,
      mediaAsset: {
        id: 702,
        publicId: 'apartment/documents/text_902',
        resourceType: 'raw',
        deliveryType: 'authenticated',
        format: 'pdf',
        bytes: textPdf.byteLength,
        isConfirmed: true,
      },
    });
    try {
      await extractDocumentPreviewAndPersist(903, {
        dbClient: immutDb,
        fetchPdfBytes: async () => {
          immutFetchCalled = true;
          return { buffer: textPdf };
        },
      });
    } catch (err: any) {
      if (err?.message === 'IMMUTABLE_DOCUMENT_EXTRACTION' && immutDb.updates.length === 0) {
        immutRejectedCount++;
      }
    }
  }
  assert(
    immutRejectedCount === 4 && !immutFetchCalled,
    'KM02B-EXT-3: Immutable states (PENDING_REVIEW/PUBLISHED/WITHDRAWN/ARCHIVED) rejected before fetch or update'
  );

  // Concurrent state mutation & concurrent content mutation rejected inside transaction
  const concStatusDb = createMockDocDb({
    id: 904,
    status: DocumentStatus.DRAFT,
    content: 'Original content',
    mediaAssetId: 702,
    mediaAsset: {
      id: 702,
      publicId: 'apartment/documents/text_902',
      resourceType: 'raw',
      deliveryType: 'authenticated',
      format: 'pdf',
      bytes: textPdf.byteLength,
      isConfirmed: true,
    },
  });
  let concStatusErr = '';
  try {
    await extractDocumentPreviewAndPersist(904, {
      dbClient: concStatusDb,
      fetchPdfBytes: async () => {
        concStatusDb.state.status = DocumentStatus.PENDING_REVIEW;
        return { buffer: textPdf };
      },
    });
  } catch (err: any) {
    concStatusErr = String(err?.message || '');
  }

  const concContentDb = createMockDocDb({
    id: 905,
    status: DocumentStatus.DRAFT,
    content: 'Original content v1',
    mediaAssetId: 702,
    mediaAsset: {
      id: 702,
      publicId: 'apartment/documents/text_902',
      resourceType: 'raw',
      deliveryType: 'authenticated',
      format: 'pdf',
      bytes: textPdf.byteLength,
      isConfirmed: true,
    },
  });
  let concContentErr = '';
  try {
    await extractDocumentPreviewAndPersist(905, {
      dbClient: concContentDb,
      fetchPdfBytes: async () => {
        concContentDb.state.content = 'Concurrently edited content v2';
        return { buffer: textPdf };
      },
    });
  } catch (err: any) {
    concContentErr = String(err?.message || '');
  }
  assert(
    concStatusErr === 'IMMUTABLE_DOCUMENT_EXTRACTION' &&
      concStatusDb.updates.length === 0 &&
      concContentErr === 'IMMUTABLE_DOCUMENT_EXTRACTION' &&
      concContentDb.updates.length === 0,
    'KM02B-EXT-4: Concurrent status or content mutation during fetch aborts cleanly inside transaction'
  );

  console.log(`\n📊 KẾT QUẢ DOCUMENTS WAVE 1 UNIT: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('❌ Fatal error in documents-wave1.test.ts:', err);
  process.exit(1);
});
