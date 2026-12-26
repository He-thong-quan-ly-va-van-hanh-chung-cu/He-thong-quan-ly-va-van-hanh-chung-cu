// =========================================================================
// UNIT TESTS: EXPIRED IDEMPOTENCYRECORD & USERSESSION CLEANUP (Prompt 8/10)
// =========================================================================

import {
  cleanupExpiredIdempotencyRecords,
  cleanupExpiredUserSessions,
} from './expired-records-cleanup.service';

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
  console.log('\n🧪 EXPIRED RECORDS CLEANUP UNIT TESTS:');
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

  await test('Idempotency cleanup apply enforces grace cutoff on IN_PROGRESS', async () => {
    let capturedWhere: any = null;
    const mockPrisma = {
      idempotencyRecord: {
        findMany: async ({ where }: any) => {
          if (where?.state === 'IN_PROGRESS') {
            expect(where.updatedAt.lte.getTime() === now.getTime() - 15 * 60 * 1000, 'must enforce 15m grace');
            return [{ id: 9 }];
          }
          return [{ id: 8 }];
        },
        deleteMany: async ({ where }: any) => {
          capturedWhere = where;
          return { count: 2 };
        },
      },
    };
    const res = await cleanupExpiredIdempotencyRecords({ dryRun: false, now, staleInProgressGraceMinutes: 15, prismaClient: mockPrisma });
    expect(res.deletedCount === 2, 'should delete 2');
    expect(Array.isArray(capturedWhere?.OR), 'deleteMany must re-check OR guard');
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

  console.log(`📊 EXPIRED RECORDS CLEANUP TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

run();
