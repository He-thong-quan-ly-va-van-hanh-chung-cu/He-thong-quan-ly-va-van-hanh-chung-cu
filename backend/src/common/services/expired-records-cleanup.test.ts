// =========================================================================
// UNIT TESTS: EXPIRED IDEMPOTENCYRECORD LEASE, USERSESSION & REPORTEXPORTJOB CLEANUP
// =========================================================================

import {
  cleanupExpiredIdempotencyRecords,
  cleanupExpiredReportExportJobs,
  cleanupExpiredUserSessions,
} from './expired-records-cleanup.service';
import { executeWithIdempotency } from '../utils/idempotency';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ [FAIL] ${name}: ${err?.message || err}`);
    failed++;
  }
}

function expect(cond: boolean, msg: string) {
  if (!cond) throw new Error(msg);
}

async function run() {
  console.log('\n🧪 EXPIRED RECORDS & IDEMPOTENCY LEASE UNIT TESTS:');
  const now = new Date('2026-12-27T00:00:00Z');

  await test('Idempotency cleanup dry-run deletes nothing & separates terminal vs stale IN_PROGRESS', async () => {
    let deleteCalled = false;
    const mockPrisma = {
      idempotencyRecord: {
        findMany: async ({ where }: any) => {
          if (where?.state?.in) return [{ id: 1 }, { id: 2 }];
          if (where?.state === 'IN_PROGRESS') return [{ id: 3 }];
          return [];
        },
        deleteMany: async () => {
          deleteCalled = true;
          return { count: 3 };
        },
      },
    };
    const res = await cleanupExpiredIdempotencyRecords({ dryRun: true, now, prismaClient: mockPrisma });
    expect(!deleteCalled, 'dryRun must not call deleteMany');
    expect(res.eligibleCompletedOrFailed === 2 && res.eligibleStaleInProgress === 1 && res.deletedCount === 0, 'counts mismatch');
  });

  await test('Idempotency cleanup uses leaseExpiresAt (NOT bare updatedAt) to protect live leases', async () => {
    let capturedStaleWhere: any = null;
    let capturedDeleteWhere: any = null;
    const mockPrisma = {
      idempotencyRecord: {
        findMany: async ({ where }: any) => {
          if (where?.state === 'IN_PROGRESS') {
            capturedStaleWhere = where;
            return [{ id: 9 }];
          }
          return [{ id: 8 }];
        },
        deleteMany: async ({ where }: any) => {
          capturedDeleteWhere = where;
          return { count: 2 };
        },
      },
    };
    const res = await cleanupExpiredIdempotencyRecords({
      dryRun: false,
      now,
      staleInProgressGraceMinutes: 15,
      prismaClient: mockPrisma,
    });
    expect(res.deletedCount === 2, 'should delete 2');
    expect(Array.isArray(capturedStaleWhere?.OR), 'stale check must split leased vs legacy null-lease rows');
    const leasedBranch = capturedStaleWhere.OR[0];
    expect(
      leasedBranch?.leaseExpiresAt?.not === null &&
        leasedBranch?.leaseExpiresAt?.lte?.getTime() === now.getTime() - 15 * 60 * 1000,
      'leased branch must guard strictly on leaseExpiresAt <= cutoff'
    );
    expect(Array.isArray(capturedDeleteWhere?.OR), 'deleteMany must re-verify OR guard atomically');
  });

  await test('executeWithIdempotency renews lease via heartbeat & rejects commit on lost lease (CAS)', async () => {
    let heartbeatHits = 0;
    let ownerCaptured = '';
    const record: any = {
      id: 77,
      state: 'IN_PROGRESS',
      leaseOwnerId: null,
      leaseExpiresAt: null,
    };
    const mockPrisma: any = {
      idempotencyRecord: {
        deleteMany: async () => ({ count: 0 }),
        create: async ({ data }: any) => {
          ownerCaptured = data.leaseOwnerId;
          Object.assign(record, data);
          return { ...record };
        },
        updateMany: async ({ where, data }: any) => {
          if (where.id !== record.id || where.state !== record.state || where.leaseOwnerId !== record.leaseOwnerId) {
            return { count: 0 };
          }
          if (data.state === 'COMPLETED') {
            Object.assign(record, data);
            return { count: 1 };
          }
          heartbeatHits++;
          Object.assign(record, data);
          return { count: 1 };
        },
      },
      $transaction: async (cb: any) => cb(mockPrisma),
    };

    const result = await executeWithIdempotency({
      userId: 1,
      endpoint: 'POST /test',
      idempotencyKey: 'lease-key-1',
      requestPayload: { amount: 100 },
      leaseMs: 300,
      heartbeatIntervalMs: 60,
      prismaClient: mockPrisma,
      runInTransaction: async () => {
        await new Promise((r) => setTimeout(r, 180));
        return { statusCode: 201, body: { success: true, id: 123 } };
      },
    });
    expect(Boolean(ownerCaptured), 'must assign leaseOwnerId');
    expect(heartbeatHits >= 1, `expected heartbeat renewal >= 1, got ${heartbeatHits}`);
    expect(result.statusCode === 201 && record.state === 'COMPLETED' && record.leaseOwnerId === null, 'must complete and clear lease');

    // Simulate stolen/expired lease before commit -> must throw & abort transaction
    let threwLeaseLost = false;
    const lostPrisma: any = {
      idempotencyRecord: {
        deleteMany: async () => ({ count: 0 }),
        create: async ({ data }: any) => ({ id: 88, ...data }),
        updateMany: async () => ({ count: 0 }),
      },
      $transaction: async (cb: any) => cb(lostPrisma),
    };
    try {
      await executeWithIdempotency({
        userId: 1,
        endpoint: 'POST /test',
        idempotencyKey: 'lease-key-2',
        requestPayload: { amount: 200 },
        leaseMs: 500,
        heartbeatIntervalMs: 400,
        prismaClient: lostPrisma,
        runInTransaction: async () => ({ statusCode: 201, body: { success: true } }),
      });
    } catch (err: any) {
      threwLeaseLost = String(err?.message || '').includes('IDEMPOTENCY_LEASE_LOST');
    }
    expect(threwLeaseLost, 'must throw IDEMPOTENCY_LEASE_LOST when CAS updateMany count !== 1');
  });

  await test('UserSession cleanup preserves active & recent revoked sessions (< 30d retention)', async () => {
    let capturedCutoff: Date | null = null;
    const mockPrisma = {
      userSession: {
        findMany: async ({ where }: any) => {
          capturedCutoff = where.OR[0].expiresAt.lte;
          return [{ id: 100 }];
        },
        deleteMany: async () => ({ count: 1 }),
      },
    };
    const res = await cleanupExpiredUserSessions({ dryRun: false, retentionDays: 30, now, prismaClient: mockPrisma });
    expect(res.deletedCount === 1, 'should delete 1 old session');
    const expectedCutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    expect(capturedCutoff!.getTime() === expectedCutoff, 'must enforce exact 30d retention');
  });

  await test('ReportExportJob cleanup deletes only expired jobs', async () => {
    let capturedWhere: any = null;
    const mockPrisma = {
      reportExportJob: {
        findMany: async ({ where }: any) => {
          capturedWhere = where;
          return [{ id: 5 }];
        },
        deleteMany: async () => ({ count: 1 }),
      },
    };
    const res = await cleanupExpiredReportExportJobs({ dryRun: false, now, prismaClient: mockPrisma });
    expect(res.deletedCount === 1, 'should delete 1 expired export job');
    expect(capturedWhere?.expiresAt?.lte?.getTime() === now.getTime(), 'must guard on expiresAt <= now');
  });

  console.log(`📊 EXPIRED RECORDS & LEASE TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
