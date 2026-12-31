// =========================================================================
// AUTOMATED VALIDATOR FOR KNOWLEDGE BASE SOURCE REGISTER (schema v1.1.0)
// Executed as part of `npm run test:dataset` inside existing CI dataset job.
// =========================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { runKbDraftsValidation } from '../kb-drafts.test';

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const REGISTER_PATH = path.join(__dirname, 'source-register.json');
const MANIFEST_PATH = path.resolve(__dirname, '../manifest.json');

let passed = 0;
let failed = 0;

function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    console.log(`  ✅ [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function checkMagic(buf: Buffer, ext: string): boolean {
  const lower = ext.toLowerCase();
  if (lower === '.pdf') return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  if (lower === '.docx') return buf.subarray(0, 4).toString('hex') === '504b0304';
  if (lower === '.doc') return buf.subarray(0, 4).toString('hex') === 'd0cf11e0';
  return false;
}

console.log('\n======================================================');
console.log('🧪 KNOWLEDGE BASE SOURCE REGISTER VALIDATION (v1.1.0)');
console.log('======================================================\n');

const reg = JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8'));
const man = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

assert(reg.schemaVersion === '1.1.0', 'SR-01: schemaVersion is 1.1.0');
assert(reg.approvedSourceCount === 0, 'SR-02: approvedSourceCount remains 0');
assert(
  man.approvedDocumentCount === 0 && Array.isArray(man.documents) && man.documents.length === 0,
  'SR-03: manifest.json remains strictly unapproved (0 documents)'
);

const requiredFields = [
  'sourceId', 'title', 'documentNumber', 'issuingAuthority',
  'issuedAt', 'consolidatedAt', 'effectiveFrom', 'effectiveTo',
  'legalStatus', 'jurisdiction', 'category', 'officialSourceUrl',
  'downloadedAt', 'localFilePath', 'sha256', 'supersedes',
  'amends', 'amendedBy', 'transitionalRules', 'applicabilityNotes', 'reviewStatus',
];

const sourceIds = new Set<string>();
const seenSha256 = new Set<string>();
let verifiedFileCount = 0;
let totalBytes = 0;
let allFieldsOk = true;
let allPendingOk = true;
let allUrlsGovOk = true;
let allFilesValid = true;
let consolidatedOk = true;
let futureOk = true;
let noDupHash = true;

for (const s of reg.sources || []) {
  sourceIds.add(s.sourceId);
  for (const field of requiredFields) {
    if (!(field in s)) {
      allFieldsOk = false;
      console.error(`    Missing field ${field} on ${s.sourceId}`);
    }
  }
  if (s.reviewStatus !== 'PENDING_REVIEW') allPendingOk = false;
  if (!/^https:\/\/[^/]*\.(?:gov\.vn|chinhphu\.vn)\//i.test(String(s.officialSourceUrl || ''))) {
    allUrlsGovOk = false;
    console.error(`    Non-gov.vn URL on ${s.sourceId}: ${s.officialSourceUrl}`);
  }
  if (s.consolidatedAt !== null) {
    if (s.effectiveFrom !== null || !Array.isArray(s.consolidatedInstruments) || s.consolidatedInstruments.length === 0) {
      consolidatedOk = false;
      console.error(`    Consolidated rule violated on ${s.sourceId}`);
    }
  }
  if (s.legalStatus === 'FUTURE_EFFECTIVE') {
    if (!s.effectiveFrom || s.effectiveFrom <= reg.asOfDate) {
      futureOk = false;
      console.error(`    FUTURE_EFFECTIVE date invalid on ${s.sourceId}: ${s.effectiveFrom}`);
    }
  }

  const allEntries = [...(s.files || []), ...(s.alternateRepresentations || [])];
  for (const entry of allEntries) {
    const abs = path.join(REPO_ROOT, entry.localFilePath);
    if (!fs.existsSync(abs)) {
      allFilesValid = false;
      console.error(`    Missing file: ${entry.localFilePath}`);
      continue;
    }
    const buf = fs.readFileSync(abs);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const ext = path.extname(entry.localFilePath);
    if (buf.length !== entry.bytes || hash !== entry.sha256 || !checkMagic(buf, ext)) {
      allFilesValid = false;
      console.error(`    Integrity mismatch: ${entry.localFilePath}`);
    }
    if (seenSha256.has(hash)) {
      noDupHash = false;
      console.error(`    Duplicate SHA-256 detected: ${entry.localFilePath}`);
    }
    seenSha256.add(hash);
    verifiedFileCount++;
    totalBytes += buf.length;
  }

  const primaryAbs = path.join(REPO_ROOT, s.localFilePath);
  if (!fs.existsSync(primaryAbs)) {
    allFilesValid = false;
  } else {
    const pHash = crypto.createHash('sha256').update(fs.readFileSync(primaryAbs)).digest('hex');
    if (pHash !== s.sha256) allFilesValid = false;
  }
}

assert(allFieldsOk, 'SR-04: All source records contain the 21 standardized metadata fields');
assert(allPendingOk, 'SR-05: Every source record stays reviewStatus=PENDING_REVIEW');
assert(allUrlsGovOk, 'SR-06: Every officialSourceUrl resolves to an official *.gov.vn or *.chinhphu.vn domain');
assert(allFilesValid, `SR-07: All ${verifiedFileCount} local files exist, match exact bytes, magic bytes & SHA-256`);
assert(noDupHash, 'SR-08: Zero accidental duplicate SHA-256 hashes across stored files');
assert(consolidatedOk, 'SR-09: Consolidated texts separate consolidatedAt from effectiveFrom=null');
assert(futureOk, 'SR-10: FUTURE_EFFECTIVE statutes have effectiveFrom > asOfDate');
assert(
  verifiedFileCount === reg.summary?.downloadedFileCount && totalBytes === reg.summary?.totalDownloadedBytes,
  'SR-11: Summary counts and total byte size match live disk files',
  `files=${verifiedFileCount}/${reg.summary?.downloadedFileCount} bytes=${totalBytes}/${reg.summary?.totalDownloadedBytes}`
);

const law56 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-HOUSING-56-2026');
const law27 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-HOUSING-27-2023');
const tt31 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-CIRCULAR-QCVN04-31-2026');
assert(
  Boolean(
    law56?.supersedes?.includes('SRC-LAW-HOUSING-27-2023') &&
      law27?.supersededBy?.includes('SRC-LAW-HOUSING-56-2026') &&
      Array.isArray(law27?.amendedBy) &&
      law27.amendedBy.length === 7 &&
      tt31?.relatedConsolidatedSourceId === 'SRC-VBHN-QCVN04-95-2026' &&
      sourceIds.has(tt31.relatedConsolidatedSourceId)
  ),
  'SR-12: Supersedes, amendment chain (7 laws) & QCVN cross-references are consistent'
);

const amendRefs = reg.amendingLawReferences || [];
assert(
  amendRefs.length === 7 &&
    amendRefs.every(
      (r: any) =>
        r.reviewStatus === 'PENDING_REVIEW' &&
        /^https:\/\/[^/]*\.(?:gov\.vn|chinhphu\.vn)\//i.test(r.officialSourceUrl) &&
        /^VERIFIED_FROM_PRIMARY_(PDF|DOC|DOCX)$/.test(String(r.verificationStatus || ''))
    ),
  'SR-13: All 7 amendingLawReferences are PENDING_REVIEW, use official *.gov.vn/*.chinhphu.vn URLs, and are verified from primary PDF/DOC/DOCX'
);

const pubKb01Ids = [
  'SRC-HOUSING-LAW-132-2025',
  'SRC-HOUSING-DECREE-54-2026',
  'SRC-PCCC-LAW-240-2026',
  'SRC-PCCC-QCVN06-92-2026',
  'SRC-PCCC-TECH-GUIDE-MOC',
  'SRC-PERSONAL-DATA-LAW-91-2025',
  'SRC-VBHN-BXD-21-2026',
  'SRC-VBHN-BXD-17-2026',
  'SRC-DECREE-PCCC-105-2025',
  'SRC-LAW-PCCC-42-2026',
  'SRC-LAW-HOUSING-56-2026',
];
const allPubKb01Guarded = pubKb01Ids.every((id) => {
  const s = (reg.sources || []).find((x: any) => x.sourceId === id);
  return Boolean(s && s.doNotIndex === true && s.reviewStatus === 'PENDING_REVIEW');
});
const allFutureGuarded = (reg.sources || [])
  .filter((s: any) => s.legalStatus === 'FUTURE_EFFECTIVE')
  .every((s: any) => s.doNotIndex === true && s.reviewStatus === 'PENDING_REVIEW');
const pdpl = (reg.sources || []).find((x: any) => x.sourceId === 'SRC-PERSONAL-DATA-LAW-91-2025');
const law240 = (reg.sources || []).find((x: any) => x.sourceId === 'SRC-PCCC-LAW-240-2026');
const hasFutureSegmentNote = Boolean(
  law240?.consolidatedInstruments?.some(
    (c: any) => c.documentNumber === '42/2026/QH16' && c.role === 'AMENDING_FUTURE_EFFECTIVE' && c.effectiveFrom === '2027-03-01'
  )
);
assert(
  allPubKb01Guarded &&
    allFutureGuarded &&
    pdpl?.intendedAudience === 'INTERNAL_GOVERNANCE' &&
    pdpl?.doNotIndex === true &&
    hasFutureSegmentNote,
  'SR-14: All PUBLIC-KB-01 & FUTURE_EFFECTIVE sources enforce doNotIndex=true, PENDING_REVIEW, PDPL=INTERNAL_GOVERNANCE, and 240/2026 flags 42/2026 future effective date'
);

// SR-15: PUBLIC-KB-01A reconciliation, zero duplicate sourceIds, 113/142 links & future legal gating
const allIds = (reg.sources || []).map((s: any) => s.sourceId);
const hasUniqueIds = allIds.length === new Set(allIds).size;
const src113 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-AMEND-113-2025');
const src142 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-AMEND-142-2025');
const src132 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-HOUSING-LAW-132-2025');
const src56 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-HOUSING-56-2026');
const src42 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-LAW-PCCC-42-2026');
const ref113 = amendRefs.find((r: any) => r.sourceId === 'REF-AMEND-113-2025-QH15');
const ref142 = amendRefs.find((r: any) => r.sourceId === 'REF-AMEND-142-2025-QH15');

assert(
  hasUniqueIds &&
    Boolean(src113 && src113.doNotIndex === true && src113.reviewStatus === 'PENDING_REVIEW' && src113.amends?.includes('SRC-HOUSING-LAW-132-2025')) &&
    Boolean(src142 && src142.doNotIndex === true && src142.reviewStatus === 'PENDING_REVIEW' && src142.amends?.includes('SRC-HOUSING-LAW-132-2025')) &&
    ref113?.downloadedSourceId === 'SRC-LAW-AMEND-113-2025' &&
    ref142?.downloadedSourceId === 'SRC-LAW-AMEND-142-2025' &&
    src132?.legalStatus === 'IN_FORCE_AMENDED' &&
    src56?.legalStatus === 'FUTURE_EFFECTIVE' &&
    src56?.effectiveFrom === '2027-07-01' &&
    src56?.doNotIndex === true &&
    src42?.legalStatus === 'FUTURE_EFFECTIVE' &&
    src42?.effectiveFrom === '2027-03-01' &&
    src42?.doNotIndex === true,
  'SR-15: Unique sourceIds, Laws 113/142 linked to 132/VBHN-VPQH (IN_FORCE_AMENDED), 56/2026 (2027-07-01) & 42/2026 (2027-03-01) gated FUTURE_EFFECTIVE + doNotIndex'
);

// SR-16: Latest official Housing consolidation 79/VBHN-VPQH (PUBLIC-KB-01B)
const src79 = (reg.sources || []).find((s: any) => s.sourceId === 'SRC-HOUSING-LAW-79-2026');
assert(
  Boolean(
    src79 &&
      src79.documentNumber === '79/VBHN-VPQH' &&
      src79.issuedAt === '2026-03-26' &&
      src79.consolidatedAt === '2026-03-26' &&
      src79.effectiveFrom === null &&
      src79.reviewStatus === 'PENDING_REVIEW' &&
      src79.doNotIndex === true &&
      src79.preferredCurrentConsolidation === true &&
      src79.relatedEarlierConsolidationId === 'SRC-HOUSING-LAW-132-2025' &&
      Array.isArray(src79.supersedes) &&
      !src79.supersedes.includes('SRC-HOUSING-LAW-132-2025') &&
      Array.isArray(src79.consolidatedInstruments) &&
      src79.consolidatedInstruments.length === 8 &&
      src79.files?.length === 1 &&
      src79.alternateRepresentations?.length === 1 &&
      src132?.newerConsolidationSourceId === 'SRC-HOUSING-LAW-79-2026' &&
      src132?.preferredCurrentConsolidation === false &&
      src56?.supersedes?.includes('SRC-HOUSING-LAW-79-2026') &&
      src56?.legalStatus === 'FUTURE_EFFECTIVE' &&
      src56?.doNotIndex === true &&
      src113?.consolidatedInto === 'SRC-HOUSING-LAW-79-2026' &&
      src142?.consolidatedInto === 'SRC-HOUSING-LAW-79-2026'
  ),
  'SR-16: 79/VBHN-VPQH registered as preferred consolidation (8 instruments, PDF+DOCX, PENDING_REVIEW, doNotIndex=true, does not repeal 132), 56/2026 stays FUTURE_EFFECTIVE'
);

console.log(`\n📊 SOURCE REGISTER VALIDATION: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
const kbRes = runKbDraftsValidation();
if (failed > 0 || kbRes.failed > 0) process.exit(1);
