// =========================================================================
// KIỂM THỬ ĐƠN VỊ SCHEDULED JOB RUNNERS (PROMPT 6/7)
// =========================================================================

import assert from 'assert';
import {
  buildSystemJobAuditContext,
  parseMaintenanceJobArgs,
  runMaintenanceDueRunsJob,
} from './maintenance-due-runs.job';
import {
  buildContractJobAuditContext,
  parseContractRemindersJobArgs,
  runContractExpiryRemindersJob,
} from './contract-expiry-reminders.job';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ [FAIL] ${name} -> ${err?.message || err}`);
    failed++;
  }
}

async function main() {
  console.log('\n======================================================');
  console.log('🧪 SCHEDULED JOB RUNNERS UNIT TESTS (PHASE 0B)');
  console.log('======================================================\n');

  await test('JOB-01: parseMaintenanceJobArgs hỗ trợ --as-of và --plan-id hợp lệ', () => {
    const parsed = parseMaintenanceJobArgs(['--as-of=2026-12-30T00:00:00.000Z', '--plan-id=7']);
    assert.strictEqual(parsed.planId, 7);
    assert.strictEqual(parsed.asOf?.toISOString(), '2026-12-30T00:00:00.000Z');
  });

  await test('JOB-02: parseMaintenanceJobArgs từ chối tham số sai định dạng', () => {
    assert.throws(() => parseMaintenanceJobArgs(['--as-of=not-a-date']));
    assert.throws(() => parseMaintenanceJobArgs(['--plan-id=0']));
    assert.throws(() => parseMaintenanceJobArgs(['--plan-id=abc']));
  });

  await test('JOB-03: parseContractRemindersJobArgs hỗ trợ --as-of và từ chối ngày lỗi', () => {
    const parsed = parseContractRemindersJobArgs(['--as-of=2026-12-30T01:00:00.000Z']);
    assert.strictEqual(parsed.asOf?.toISOString(), '2026-12-30T01:00:00.000Z');
    assert.throws(() => parseContractRemindersJobArgs(['--as-of=invalid']));
  });

  await test('JOB-04: SYSTEM JOB audit context không giả mạo tài khoản nhân viên', () => {
    const mCtx = buildSystemJobAuditContext('maintenance-due-runs');
    assert.strictEqual(mCtx.actorUserId, null);
    assert.strictEqual(mCtx.actorRole, null);
    assert.strictEqual(mCtx.userAgent, 'system-job/maintenance-due-runs');
    assert.ok(mCtx.requestId.startsWith('job:maintenance-due-runs:'));

    const cCtx = buildContractJobAuditContext();
    assert.strictEqual(cCtx.actorUserId, null);
    assert.strictEqual(cCtx.actorRole, null);
    assert.strictEqual(cCtx.userAgent, 'system-job/contract-expiry-reminders');
  });

  await test('JOB-05: runMaintenanceDueRunsJob gọi trực tiếp generateDueRunsForPlans & an toàn khi chạy lại (0 plans)', async () => {
    const mockPrisma: any = {
      buildingConfig: { findUnique: async () => ({ timezone: 'Asia/Ho_Chi_Minh' }) },
      preventiveMaintenancePlan: { findMany: async () => [] },
    };
    const r1 = await runMaintenanceDueRunsJob(mockPrisma, { asOf: new Date('2026-12-30T00:00:00.000Z') });
    const r2 = await runMaintenanceDueRunsJob(mockPrisma, { asOf: new Date('2026-12-30T00:00:00.000Z') });
    assert.deepStrictEqual(r1, { scannedPlans: 0, createdRuns: 0, createdWorkOrders: 0, skippedDuplicates: 0, runs: [] });
    assert.deepStrictEqual(r2, r1);
  });

  await test('JOB-06: runContractExpiryRemindersJob gọi trực tiếp dispatchContractExpiryReminders (0 contracts)', async () => {
    const mockPrisma: any = {
      contract: { findMany: async () => [] },
    };
    const r = await runContractExpiryRemindersJob(mockPrisma, { asOf: new Date('2026-12-30T00:00:00.000Z') });
    assert.deepStrictEqual(r, { scanned: 0, dispatched: 0, skippedDuplicates: 0, markedExpired: 0, reminders: [] });
  });

  console.log(`\n📊 TỔNG KẾT SCHEDULED JOBS: ${passed} ĐẠT | ${failed} THẤT BẠI\n`);
  if (failed > 0) process.exit(1);
}

void main();
