// =========================================================================
// UNIT TESTS: SAFE CSV/XLSX EXPORT, FORMULA INJECTION, AUDIT & RBAC
// =========================================================================

import express from 'express';
import { Prisma, Role, StaffDepartment } from '@prisma/client';
import rootRouter from '../../app.module';
import prisma from '../../database/prisma';
import { installUnitTestRbacStubs, signMockSessionJwt } from '../../test/mock-rbac';
installUnitTestRbacStubs(prisma);
import { getJwtSecret } from '../../common/middleware/auth';
import { buildSafeCsvBuffer, neutralizeCsvFormula } from './export-csv';
import { buildSafeXlsxBuffer, extractZipEntries } from './export-xlsx';
import { generateExportFile, hasExportPermission } from './reports.export.service';
import { serializeAppliedFilters, validateReportFilters } from './reports.validator';

const app = express();
app.use(express.json());
app.use('/api', rootRouter);

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function invokePost(url: string, user: any, body: any): Promise<{ statusCode: number; body: any }> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${signMockSessionJwt(user, getJwtSecret(), { expiresIn: '1h' })}`,
    };
    const req: any = {
      method: 'POST',
      url,
      originalUrl: url,
      headers,
      body,
      query: {},
      params: {},
      get: (k: string) => headers[k.toLowerCase()],
      header: (k: string) => headers[k.toLowerCase()],
      socket: { remoteAddress: '127.0.0.1' },
    };
    let statusCode = 200;
    const res: any = {
      statusCode: 200,
      status(c: number) { statusCode = c; this.statusCode = c; return this; },
      json(b: any) { resolve({ statusCode, body: b }); return this; },
      setHeader() { return this; },
      send(b: any) { resolve({ statusCode, body: b }); return this; },
      end(b?: any) { resolve({ statusCode, body: b }); return this; },
    };
    (app as any).handle(req, res);
  });
}

async function run() {
  console.log('\n🧪 SAFE CSV & XLSX EXPORT UNIT TESTS:');

  // 1. Formula injection neutralization
  assert(neutralizeCsvFormula('=cmd|"/C calc"!A0') === `'=cmd|"/C calc"!A0`, 'Neutralizes =formula');
  assert(neutralizeCsvFormula('+1+1') === `'+1+1`, 'Neutralizes +formula');
  assert(neutralizeCsvFormula('-2+3') === `'-2+3`, 'Neutralizes -formula on text col');
  assert(neutralizeCsvFormula('@SUM(A1:A5)') === `'@SUM(A1:A5)`, 'Neutralizes @formula');
  assert(neutralizeCsvFormula('\t=1+1') === `'\t=1+1`, 'Neutralizes tab-prefixed formula');
  assert(neutralizeCsvFormula('   =1+1') === `'   =1+1`, 'Neutralizes space-prefixed formula');
  assert(neutralizeCsvFormula('\x00=1+1') === `'\x00=1+1`, 'Neutralizes control-char-prefixed formula');
  assert(neutralizeCsvFormula('-125000.50', true) === '-125000.50', 'Preserves signed numeric on trusted numeric col');
  assert(neutralizeCsvFormula('Bình thường', false) === 'Bình thường', 'Preserves clean Vietnamese text');

  // 2. CSV escaping, Unicode, newline & BOM
  const csvBuf = buildSafeCsvBuffer({
    columns: [
      { key: 'title', label: 'Tiêu đề' },
      { key: 'amount', label: 'Số tiền', isNumeric: true },
    ],
    rows: [
      { title: 'Quản lý, "tháng 12"\nDòng 2', amount: '150000.00' },
      { title: '=HYPERLINK("http://evil")', amount: '-500.00' },
    ],
    metadata: {
      reportType: 'financial',
      snapshotAt: '2026-12-27T00:00:00.000Z',
      timezone: 'Asia/Ho_Chi_Minh',
      filters: { period: '2026-12' },
      rowCount: 2,
    },
  });
  const csvText = csvBuf.toString('utf8');
  assert(csvText.charCodeAt(0) === 0xfeff, 'CSV starts with UTF-8 BOM');
  assert(csvText.includes('"Quản lý, ""tháng 12""\nDòng 2"'), 'CSV escapes quotes, commas, and newlines');
  assert(csvText.includes(`"'=HYPERLINK(""http://evil"")"`), 'CSV neutralizes formula inside quoted cell');
  assert(csvText.includes('-500.00'), 'CSV preserves negative numeric cell');

  // 3. XLSX zero-dependency OOXML validity, inlineStr, ZERO <f> formula tags
  const xlsxBuf = buildSafeXlsxBuffer({
    columns: [
      { key: 'name', label: 'Tên' },
      { key: 'value', label: 'Giá trị', isNumeric: true },
    ],
    rows: [
      { name: '=SUM(A1:A2)', value: '12345.67' },
      { name: 'Cư dân <A&B>', value: '-200.00' },
    ],
    metadata: {
      reportType: 'financial',
      snapshotAt: '2026-12-27T00:00:00.000Z',
      timezone: 'Asia/Ho_Chi_Minh',
      filters: {},
      rowCount: 2,
    },
  });
  const entries = extractZipEntries(xlsxBuf);
  const sheet1 = entries['xl/worksheets/sheet1.xml'] || '';
  const sheet2 = entries['xl/worksheets/sheet2.xml'] || '';
  assert(xlsxBuf[0] === 0x50 && xlsxBuf[1] === 0x4b, 'XLSX starts with PK zip magic');
  assert(Boolean(sheet1) && Boolean(sheet2), 'XLSX contains Data & Metadata worksheets');
  assert(!sheet1.includes('<f>') && !sheet1.includes('<f '), 'XLSX contains ZERO <f> formula elements');
  assert(sheet1.includes('t="inlineStr"') && sheet1.includes(`&apos;=SUM(A1:A2)`), 'XLSX stores formula-like user string as neutralized inlineStr');
  assert(sheet1.includes('Cư dân &lt;A&amp;B&gt;'), 'XLSX escapes XML entities safely');
  assert(sheet1.includes('<v>12345.67</v>') && sheet1.includes('<v>-200.00</v>'), 'XLSX writes trusted numeric values');

  // 4. Export permissions matrix
  assert(hasExportPermission({ id: 1, role: Role.ADMIN, permissions: ['reports.financial.view', 'reports.financial.export'] } as any, 'financial'), 'ADMIN can export financial');
  assert(!hasExportPermission({ id: 2, role: Role.RESIDENT, permissions: ['reports.financial.view', 'reports.financial.export'] } as any, 'financial'), 'RESIDENT ALWAYS denied export');
  assert(!hasExportPermission({ id: 3, role: Role.STAFF, permissions: ['reports.financial.view'] } as any, 'financial'), 'view-only denied export without .export perm');

  // 5. AuditLog written without payload leak
  const capturedAudits: any[] = [];
  const origAuditCreate = (prisma.auditLog as any).create;
  (prisma.auditLog as any).create = async ({ data }: any) => {
    capturedAudits.push(data);
    return { id: 1, ...data };
  };
  try {
    const fakeFinPrisma = {
      buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
      invoice: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [] },
      invoiceLineItem: { groupBy: async () => [] },
      payment: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
      paymentReversal: { aggregate: async () => ({ _count: { id: 0 }, _sum: {} }), groupBy: async () => [], findMany: async () => [] },
      expenseVoucher: { groupBy: async () => [] },
      budget: { findMany: async () => [] },
      auditLog: prisma.auditLog,
    };
    const out = await generateExportFile({
      reportType: 'financial',
      format: 'csv',
      filters: validateReportFilters({ period: '2026-12' }).data,
      user: { id: 10, role: Role.ADMIN, permissions: ['reports.financial.view', 'reports.financial.export'] } as any,
      auditCtx: { actorUserId: 10, actorRole: Role.ADMIN, requestId: 'req-exp-1' },
      prismaClient: fakeFinPrisma,
    });
    assert(!out.isAsyncJob && out.contentType.includes('text/csv'), 'Sync CSV export returns buffer');
    assert(
      capturedAudits.length === 1 &&
        capturedAudits[0].action === 'REPORT_EXPORTED' &&
        capturedAudits[0].afterData?.exportedFormat === 'csv' &&
        capturedAudits[0].afterData?.buffer === undefined,
      'AuditLog records REPORT_EXPORTED metadata without raw file bytes'
    );
  } finally {
    (prisma.auditLog as any).create = origAuditCreate;
  }

  // 6. Real async export creates PENDING job ONLY (zero sync dataset load)
  {
    const createdJobs: any[] = [];
    const asyncAudits: any[] = [];
    const origAuditCreate2 = (prisma.auditLog as any).create;
    (prisma.auditLog as any).create = async ({ data }: any) => {
      asyncAudits.push(data);
      return { id: 2, ...data };
    };
    let datasetLoaded = false;
    const mockAsyncPrisma: any = {
      invoice: {
        count: async () => { datasetLoaded = true; return 5000; },
        aggregate: async () => { datasetLoaded = true; return { _count: { id: 0 }, _sum: {} }; },
      },
      reportExportJob: {
        create: async ({ data }: any) => {
          const row = { id: 99, createdAt: new Date(), ...data };
          createdJobs.push(row);
          return row;
        },
      },
    };
    try {
      const out = await generateExportFile({
        reportType: 'financial',
        format: 'xlsx',
        filters: validateReportFilters({ period: '2026-12' }).data,
        user: { id: 10, role: Role.ADMIN, permissions: ['reports.financial.view', 'reports.financial.export'] } as any,
        auditCtx: { actorUserId: 10, actorRole: Role.ADMIN, requestId: 'req-async-1' },
        prismaClient: mockAsyncPrisma,
        mode: 'async',
      });
      assert(
        out.isAsyncJob &&
          out.job.status === 'PENDING' &&
          out.job.snapshotAt === null &&
          createdJobs[0].payloadBytes === null &&
          datasetLoaded === false &&
          asyncAudits[0]?.action === 'REPORT_EXPORT_JOB_CREATED',
        'Async export enqueues PENDING job (snapshotAt=null) without loading dataset or building payload synchronously'
      );
    } finally {
      (prisma.auditLog as any).create = origAuditCreate2;
    }
  }

  // 7. Serialized applied filters containing explicit nulls round-trip cleanly
  const roundTrip = validateReportFilters(serializeAppliedFilters(validateReportFilters({}).data));
  assert(
    roundTrip.isValid === true && roundTrip.errors.length === 0,
    'validateReportFilters ignores explicit null values from serializeAppliedFilters',
    roundTrip.errors.join('; ')
  );

  // 8. Unauthorized export HTTP 403
  const origUserFindUnique = (prisma.user as any).findUnique;
  (prisma.user as any).findUnique = async ({ where }: any) => ({
    id: where.id,
    role: where.id === 1 ? Role.RESIDENT : Role.STAFF,
    department: where.id === 2 ? StaffDepartment.SECURITY : StaffDepartment.ACCOUNTING,
    roomId: where.id === 1 ? 1 : null,
    isActive: true,
    isApproved: true,
    mustChangePassword: false,
    tokenVersion: 0,
    username: 'u',
    fullName: 'U',
  });
  try {
    const r1 = await invokePost('/api/reports/export', { id: 1, role: Role.RESIDENT, username: 'r1', fullName: 'R1' }, { reportType: 'financial', format: 'csv' });
    const r2 = await invokePost('/api/reports/export', { id: 2, role: Role.STAFF, department: StaffDepartment.SECURITY, username: 's1', fullName: 'S1' }, { reportType: 'financial', format: 'xlsx' });
    assert(r1.statusCode === 403 && r2.statusCode === 403, 'HTTP POST /reports/export blocks RESIDENT & SECURITY from financial export (403)');
  } finally {
    (prisma.user as any).findUnique = origUserFindUnique;
  }

  console.log(`\n📊 SAFE EXPORT TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
