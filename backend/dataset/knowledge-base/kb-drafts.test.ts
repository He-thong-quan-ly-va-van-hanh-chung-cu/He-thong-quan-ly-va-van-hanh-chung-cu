// =========================================================================
// AUTOMATED VALIDATOR FOR PUBLIC-KB-02 KNOWLEDGE BASE DRAFTS (v2)
// Executed both standalone and as part of `source-register.test.ts` in CI.
// =========================================================================

import fs from 'node:fs';
import path from 'node:path';

const KB_ROOT = __dirname;
const REGISTER_PATH = path.join(KB_ROOT, 'sources', 'source-register.json');
const MANIFEST_PATH = path.join(KB_ROOT, 'manifest.json');
const REPORT_PATH = path.join(KB_ROOT, 'PUBLIC_KB_02_CORPUS_REPORT.md');

interface DraftSpec {
  docId: string;
  relPath: string;
  mustIncludeSourceIds: string[];
  exactSourceIds?: string[];
}

const DRAFT_SPECS: DraftSpec[] = [
  {
    docId: 'KB-REG-001',
    relPath: 'regulations/KB-REG-001-resident-rights-obligations.md',
    mustIncludeSourceIds: ['SRC-HOUSING-LAW-79-2026', 'SRC-VBHN-BXD-17-2026', 'SRC-VBHN-BXD-21-2026'],
  },
  {
    docId: 'KB-REG-002',
    relPath: 'regulations/KB-REG-002-common-area-and-maintenance.md',
    mustIncludeSourceIds: ['SRC-HOUSING-LAW-79-2026', 'SRC-VBHN-BXD-17-2026', 'SRC-VBHN-BXD-21-2026'],
  },
  {
    docId: 'KB-REP-001',
    relPath: 'repairs-maintenance/KB-REP-001-apartment-repair-renovation.md',
    mustIncludeSourceIds: [
      'SRC-HOUSING-LAW-79-2026',
      'SRC-VBHN-BXD-17-2026',
      'SRC-VBHN-VPQH-58-2026',
      'SRC-PCCC-LAW-240-2026',
    ],
  },
  {
    docId: 'KB-FIRE-001',
    relPath: 'fire-safety-emergency/KB-FIRE-001-resident-fire-safety-basics.md',
    mustIncludeSourceIds: [
      'SRC-PCCC-LAW-240-2026',
      'SRC-VBHN-VPQH-58-2026',
      'SRC-DECREE-PCCC-105-2025',
      'SRC-PCCC-QCVN06-92-2026',
      'SRC-PCCC-TECH-GUIDE-MOC',
      'SRC-CIRCULAR-QCVN04-31-2026',
      'SRC-VBHN-QCVN04-95-2026',
    ],
  },
  {
    docId: 'KB-APP-001',
    relPath: 'app-guide/KB-APP-001-resident-portal-guide.md',
    mustIncludeSourceIds: [],
    exactSourceIds: [],
  },
];

const EXCLUDED_FROM_ACTIVE_SOURCES = [
  'SRC-LAW-HOUSING-56-2026',
  'SRC-LAW-PCCC-42-2026',
  'SRC-PERSONAL-DATA-LAW-91-2025',
];

const VALID_TRACE_TAGS = [
  'TRỰC_TIẾP_PHÁP_LUẬT',
  'HƯỚNG_DẪN_KỸ_THUẬT_CHÍNH_THỨC',
  'GIÁO_DỤC_CHUNG',
  'HƯỚNG_DẪN_ỨNG_DỤNG',
];

const FORBIDDEN_BRAND_NAMES = ['Vinhomes', 'Masterise', 'Ecopark', 'Phú Mỹ Hưng', 'Gamuda'];

function parseScalar(raw: string): string | number | boolean | null {
  const v = raw.trim();
  if (v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === '[]') return '[]';
  if (/^-?\d+$/.test(v)) return Number(v);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function parseFrontmatter(content: string): { fm: Record<string, any>; body: string } | null {
  const normalized = content.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return null;
  const lines = match[1].split('\n');
  const fm: Record<string, any> = {};
  let currentListKey: string | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const itemMatch = line.match(/^  - (.*)$/);
    if (itemMatch && currentListKey) {
      if (!Array.isArray(fm[currentListKey])) fm[currentListKey] = [];
      fm[currentListKey].push(parseScalar(itemMatch[1]));
      continue;
    }
    if (/^    /.test(line)) continue;
    const kvMatch = line.match(/^([A-Za-z0-9_]+):(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const rest = kvMatch[2].trim();
      if (rest === '') {
        fm[key] = [];
        currentListKey = key;
      } else if (rest === '[]') {
        fm[key] = [];
        currentListKey = null;
      } else {
        fm[key] = parseScalar(rest);
        currentListKey = null;
      }
    }
  }
  return { fm, body: match[2] };
}

export function runKbDraftsValidation(): { passed: number; failed: number } {
  let passed = 0;
  let failed = 0;

  const assert = (cond: boolean, label: string, detail?: string): void => {
    if (cond) {
      console.log(`  ✅ [PASS] ${label}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
      failed++;
    }
  };

  console.log('\n======================================================');
  console.log('🧪 PUBLIC-KB-02 KNOWLEDGE BASE DRAFTS VALIDATION (v2)');
  console.log('======================================================\n');

  const reg = JSON.parse(fs.readFileSync(REGISTER_PATH, 'utf8'));
  const man = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const regIdsList: string[] = (reg.sources || []).map((s: any) => s.sourceId);
  const regIds = new Set<string>(regIdsList);

  const parsedDrafts: Array<{ spec: DraftSpec; fm: Record<string, any>; body: string; raw: string }> = [];

  // KB-01: All 5 drafts exist with valid frontmatter & non-empty body
  let kb01Ok = true;
  for (const spec of DRAFT_SPECS) {
    const abs = path.join(KB_ROOT, spec.relPath);
    if (!fs.existsSync(abs)) {
      kb01Ok = false;
      console.error(`    Missing draft file: ${spec.relPath}`);
      continue;
    }
    const raw = fs.readFileSync(abs, 'utf8');
    const parsed = parseFrontmatter(raw);
    if (!parsed || parsed.body.trim().length < 200) {
      kb01Ok = false;
      console.error(`    Invalid frontmatter or empty body: ${spec.relPath}`);
      continue;
    }
    parsedDrafts.push({ spec, fm: parsed.fm, body: parsed.body, raw });
  }
  assert(kb01Ok && parsedDrafts.length === 5, 'KB-01: All 5 KB draft files exist with valid YAML frontmatter and non-empty body');

  // KB-02: Unique docId, version === 2, legalCutoffDate === 2026-12-31
  const docIds = parsedDrafts.map((d) => d.fm.docId);
  const kb02Ok =
    docIds.length === new Set(docIds).size &&
    parsedDrafts.every(
      (d) => d.fm.docId === d.spec.docId && d.fm.version === 2 && d.fm.legalCutoffDate === '2026-12-31'
    );
  assert(kb02Ok, 'KB-02: Unique docIds preserved, version=2, and legalCutoffDate=2026-12-31 across all 5 drafts');

  // KB-03: Draft/review/doNotIndex guardrails
  const kb03Ok = parsedDrafts.every(
    (d) =>
      d.fm.status === 'DRAFT' &&
      d.fm.reviewStatus === 'PENDING_REVIEW' &&
      d.fm.doNotIndex === true &&
      d.fm.visibility === 'RESIDENTS' &&
      d.fm.approvedBy === null &&
      d.fm.lastReviewedAt === null
  );
  assert(
    kb03Ok,
    'KB-03: Every draft enforces status=DRAFT, reviewStatus=PENDING_REVIEW, doNotIndex=true, visibility=RESIDENTS, approvedBy=null, lastReviewedAt=null'
  );

  // KB-04: All SRC-* references exist in source-register.json and no duplicate sourceIds in register
  let kb04Ok = regIdsList.length === regIds.size;
  const srcRefPattern = /SRC-[A-Z0-9-]+/g;
  for (const d of parsedDrafts) {
    const fmIds = [...(d.fm.sourceIds || []), ...(d.fm.excludedSourceIds || [])];
    const bodyMatches = d.body.match(srcRefPattern) || [];
    for (const id of [...fmIds, ...bodyMatches]) {
      if (!regIds.has(id)) {
        kb04Ok = false;
        console.error(`    Unknown SRC-* reference in ${d.spec.docId}: ${id}`);
      }
    }
  }
  assert(kb04Ok, 'KB-04: Every referenced SRC-* ID exists in source-register.json and register has unique sourceIds');

  // KB-05: Authoritative source hierarchy per draft
  let kb05Ok = true;
  for (const d of parsedDrafts) {
    const activeIds: string[] = Array.isArray(d.fm.sourceIds) ? d.fm.sourceIds : [];
    for (const reqId of d.spec.mustIncludeSourceIds) {
      if (!activeIds.includes(reqId)) {
        kb05Ok = false;
        console.error(`    Missing required sourceId ${reqId} in ${d.spec.docId}`);
      }
    }
    if (d.spec.exactSourceIds && activeIds.length !== d.spec.exactSourceIds.length) {
      kb05Ok = false;
      console.error(`    Expected exact sourceIds ${JSON.stringify(d.spec.exactSourceIds)} in ${d.spec.docId}, got ${JSON.stringify(activeIds)}`);
    }
  }
  assert(
    kb05Ok,
    'KB-05: Housing drafts use SRC-HOUSING-LAW-79-2026, KB-FIRE-001 includes 240/58/105/QCVN06/HD-QC06/QCVN04, KB-APP-001 keeps sourceIds=[]'
  );

  // KB-06: Excluded future/internal sources, 114 preservation, no [PLACEHOLDER], no third-party brands
  let kb06Ok = true;
  const bad114Re = /114\s*(?:đã\s*)?(?:bị\s*)?(?:bãi bỏ|hủy bỏ|ngừng\s*hoạt\s*động|thay\s*thế\s*bằng\s*\d+)/i;
  for (const d of parsedDrafts) {
    const activeIds: string[] = Array.isArray(d.fm.sourceIds) ? d.fm.sourceIds : [];
    for (const ex of EXCLUDED_FROM_ACTIVE_SOURCES) {
      if (activeIds.includes(ex)) {
        kb06Ok = false;
        console.error(`    Forbidden active sourceId ${ex} in ${d.spec.docId}`);
      }
    }
    if (d.raw.includes('[PLACEHOLDER]')) {
      kb06Ok = false;
      console.error(`    Found [PLACEHOLDER] in ${d.spec.docId}`);
    }
    for (const brand of FORBIDDEN_BRAND_NAMES) {
      if (new RegExp(brand, 'i').test(d.raw)) {
        kb06Ok = false;
        console.error(`    Found forbidden RESEARCH_ONLY brand "${brand}" in ${d.spec.docId}`);
      }
    }
    const stripped = d.body.replace(/KHÔNG[^.\n]*bãi bỏ[^.\n]*/gi, '').replace(/không[^.\n]*bị\s*bãi\s*bỏ[^.\n]*/gi, '');
    if (bad114Re.test(stripped)) {
      kb06Ok = false;
      console.error(`    Suspicious 114 abolition/replacement claim in ${d.spec.docId}`);
    }
  }
  assert(
    kb06Ok,
    'KB-06: Future/internal sources excluded from sourceIds, 114 preserved, zero [PLACEHOLDER] or third-party apartment brands'
  );

  // KB-07: Required sections: Revision History, 6-way Knowledge Boundary, Source Traceability Table
  let kb07Ok = true;
  for (const d of parsedDrafts) {
    const hasRev = d.body.includes('Lịch sử phiên bản');
    const hasBoundary = d.body.includes('Ranh giới tri thức');
    const hasTrace = d.body.includes('Bảng truy vết nguồn');
    const hasValidTag = VALID_TRACE_TAGS.some((t) => d.body.includes(t));
    if (!hasRev || !hasBoundary || !hasTrace || !hasValidTag) {
      kb07Ok = false;
      console.error(`    Missing structural section in ${d.spec.docId}: rev=${hasRev} boundary=${hasBoundary} trace=${hasTrace} tag=${hasValidTag}`);
    }
  }
  assert(
    kb07Ok,
    'KB-07: Every draft includes Revision History, 6-way Knowledge Boundary, and Source Traceability Table with valid classification tags'
  );

  // KB-08: manifest.json untouched (0 approved) & consolidated report exists with all 5 docIds
  const reportExists = fs.existsSync(REPORT_PATH);
  const reportText = reportExists ? fs.readFileSync(REPORT_PATH, 'utf8') : '';
  const allDocsInReport = DRAFT_SPECS.every((s) => reportText.includes(s.docId));
  const manifestClean =
    man.approvedDocumentCount === 0 && Array.isArray(man.documents) && man.documents.length === 0;
  assert(
    manifestClean && reportExists && allDocsInReport,
    'KB-08: manifest.json remains 0 approved documents and PUBLIC_KB_02_CORPUS_REPORT.md exists covering all 5 docIds'
  );

  console.log(`\n📊 KB DRAFTS VALIDATION: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  return { passed, failed };
}

if (require.main === module) {
  const res = runKbDraftsValidation();
  if (res.failed > 0) process.exit(1);
}
