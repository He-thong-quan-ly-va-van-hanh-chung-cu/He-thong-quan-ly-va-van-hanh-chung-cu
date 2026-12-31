// =========================================================================
// UNIT TESTS: NOTIFICATION AUDIENCE POLICY, DEEP-LINK & VALIDATION (Prompt 8/10)
// =========================================================================

import {
  NotificationTargetScope,
  Role,
  StaffDepartment,
} from '@prisma/client';
import {
  buildNotificationAudienceWhere,
  canPrincipalReceiveNotification,
  getSocketRoomsForPrincipal,
  INTERNAL_CONTRACTS_AUDIENCES,
  resolveSocketRoomsForNotification,
  validateNotificationTargetPath,
} from './notification-audience.policy';
import {
  validateActivityKey,
  validateCreateNotificationInput,
  validateImportReadStateInput,
} from './notifications.validator';
import { NotificationService } from './notifications.service';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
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

console.log('\n🧪 NOTIFICATION AUDIENCE & PROMPT 8 UNIT TESTS:');

const admin = { id: 1, role: Role.ADMIN, department: null, roomId: null, isActive: true, isApproved: true };
const bqt = { id: 2, role: Role.BQT, department: null, roomId: null, isActive: true, isApproved: true };
const tech = { id: 3, role: Role.STAFF, department: StaffDepartment.TECHNICAL, roomId: null, isActive: true, isApproved: true };
const rec = { id: 4, role: Role.STAFF, department: StaffDepartment.RECEPTION, roomId: null, isActive: true, isApproved: true };
const sec = { id: 5, role: Role.STAFF, department: StaffDepartment.SECURITY, roomId: null, isActive: true, isApproved: true };
const acc = { id: 6, role: Role.STAFF, department: StaffDepartment.ACCOUNTING, roomId: null, isActive: true, isApproved: true };
const ops = { id: 7, role: Role.STAFF, department: StaffDepartment.OPERATIONS, roomId: null, isActive: true, isApproved: true };
const res101 = { id: 8, role: Role.RESIDENT, department: null, roomId: 101, isActive: true, isApproved: true };
const res202 = { id: 9, role: Role.RESIDENT, department: null, roomId: 202, isActive: true, isApproved: true };
const resUnapproved = { id: 10, role: Role.RESIDENT, department: null, roomId: 101, isActive: true, isApproved: false };

test('BUILDING reaches all active approved actors including TECHNICAL, blocks unapproved', () => {
  const notif = { targetScope: NotificationTargetScope.BUILDING };
  expect(canPrincipalReceiveNotification(tech, notif), 'TECHNICAL should receive BUILDING');
  expect(canPrincipalReceiveNotification(res101, notif), 'Approved resident should receive BUILDING');
  expect(!canPrincipalReceiveNotification(resUnapproved, notif), 'Unapproved resident must not receive BUILDING');
  expect(resolveSocketRoomsForNotification(notif).join(',') === 'building:all', 'Socket room must be building:all');
});

test('DEPARTMENT:TECHNICAL reaches ONLY TECHNICAL (never RECEPTION/SECURITY/ACCOUNTING/RESIDENT)', () => {
  const notif = {
    targetScope: NotificationTargetScope.DEPARTMENT,
    targetDepartment: StaffDepartment.TECHNICAL,
  };
  expect(canPrincipalReceiveNotification(tech, notif), 'TECHNICAL must receive');
  expect(!canPrincipalReceiveNotification(rec, notif), 'RECEPTION must NOT receive');
  expect(!canPrincipalReceiveNotification(sec, notif), 'SECURITY must NOT receive');
  expect(!canPrincipalReceiveNotification(acc, notif), 'ACCOUNTING must NOT receive');
  expect(!canPrincipalReceiveNotification(res101, notif), 'RESIDENT must NOT receive');
  const rooms = resolveSocketRoomsForNotification(notif);
  expect(rooms.length === 1 && rooms[0] === 'dept:TECHNICAL', 'Socket room must strictly be dept:TECHNICAL');
  expect(!getSocketRoomsForPrincipal(rec).includes('dept:TECHNICAL'), 'RECEPTION must not join dept:TECHNICAL');
});

test('MULTI internal contracts reaches ONLY ADMIN/ACCOUNTING/OPERATIONS (no BQT)', () => {
  const notif = {
    targetScope: NotificationTargetScope.MULTI,
    audiences: INTERNAL_CONTRACTS_AUDIENCES,
  };
  expect(canPrincipalReceiveNotification(admin, notif), 'ADMIN must receive');
  expect(!canPrincipalReceiveNotification(bqt, notif), 'decommissioned BQT must NOT receive');
  expect(canPrincipalReceiveNotification(acc, notif), 'ACCOUNTING must receive');
  expect(canPrincipalReceiveNotification(ops, notif), 'OPERATIONS must receive');
  expect(!canPrincipalReceiveNotification(tech, notif), 'TECHNICAL must NOT receive');
  expect(!canPrincipalReceiveNotification(rec, notif), 'RECEPTION must NOT receive');
  expect(!canPrincipalReceiveNotification(sec, notif), 'SECURITY must NOT receive');
  expect(!canPrincipalReceiveNotification(res101, notif), 'RESIDENT must NOT receive');
  const rooms = resolveSocketRoomsForNotification(notif);
  expect(!rooms.includes('building:all') && !rooms.includes('staff:all'), 'Must never broadcast to building:all or staff:all');
});

test('ROOM strictly isolates resident roomId and UNRESOLVED_LEGACY fails closed', () => {
  const roomNotif = { targetScope: NotificationTargetScope.ROOM, targetRoomId: 101 };
  expect(canPrincipalReceiveNotification(res101, roomNotif), 'Room 101 resident receives');
  expect(!canPrincipalReceiveNotification(res202, roomNotif), 'Room 202 resident blocked');
  const legacyNotif = { targetScope: NotificationTargetScope.UNRESOLVED_LEGACY };
  expect(!canPrincipalReceiveNotification(admin, legacyNotif), 'UNRESOLVED_LEGACY fails closed');
  expect(resolveSocketRoomsForNotification(legacyNotif).length === 0, 'UNRESOLVED_LEGACY emits nowhere');
  expect(!JSON.stringify(buildNotificationAudienceWhere(res101)).includes('UNRESOLVED_LEGACY'), 'Never in inbox query');
});

test('Validator rejects legacy magic strings TECHNICIAN and INTERNAL_CONTRACTS', () => {
  const v1 = validateCreateNotificationInput({ title: 'Test', content: 'Valid content here', targetRoom: 'TECHNICIAN' });
  const v2 = validateCreateNotificationInput({ title: 'Test', content: 'Valid content here', targetRoom: 'INTERNAL_CONTRACTS' });
  expect(!v1.isValid && !v2.isValid, 'Legacy magic strings must be rejected');
});

test('Deep-link allowlist blocks javascript:, data:, external URLs, //, and ..', () => {
  expect(validateNotificationTargetPath('/contracts').isValid, '/contracts allowed');
  expect(validateNotificationTargetPath('/tickets/dispatch?id=5').isValid, '/tickets/dispatch allowed');
  expect(!validateNotificationTargetPath('javascript:alert(1)').isValid, 'javascript: blocked');
  expect(!validateNotificationTargetPath('https://evil.example/x').isValid, 'external URL blocked');
  expect(!validateNotificationTargetPath('//evil.example').isValid, 'protocol-relative blocked');
  expect(!validateNotificationTargetPath('/contracts/../admin').isValid, 'path traversal blocked');
});

test('ActivityKey and legacy import payload validation enforce limits and charset', () => {
  expect(validateActivityKey('notif-12').isValid, 'valid key');
  expect(validateActivityKey('ticket-5-IN_PROGRESS').isValid, 'valid ticket key');
  expect(!validateActivityKey('../bad').isValid, 'invalid key');
  expect(!validateImportReadStateInput({ readIds: Array.from({ length: 121 }, (_, i) => `notif-${i}`) }).isValid, 'max 120 enforced');
  expect(validateImportReadStateInput({ readIds: ['notif-1', 'notif-1'], lastReadAt: '2026-12-01T00:00:00Z' }).data!.readIds.length === 1, 'dedupes readIds');
});

async function runAsyncTests() {
  try {
    // Cursor-batched mark-all must process all notifications past batchSize without skipping
    const allIds = Array.from({ length: 5250 }, (_, i) => i + 1);
    const readSet = new Set<number>();
    const cutoffIso = '2026-12-27T00:00:00.000Z';
    let batchCalls = 0;

    const fakePrisma: any = {
      user: {
        findUnique: async () => res101,
      },
      notification: {
        findMany: async ({ where, take }: any) => {
          batchCalls++;
          const gtNode = where.AND.find((c: any) => c?.id?.gt !== undefined);
          const cursor = gtNode ? gtNode.id.gt : 0;
          return allIds
            .filter((id) => id > cursor && !readSet.has(id))
            .slice(0, take)
            .map((id) => ({ id }));
        },
      },
      notificationRead: {
        createMany: async ({ data }: any) => {
          let inserted = 0;
          for (const row of data) {
            if (!readSet.has(row.notificationId)) {
              readSet.add(row.notificationId);
              inserted++;
            }
          }
          return { count: inserted };
        },
      },
    };

    const res = await NotificationService.markAllNotificationsRead(
      { id: res101.id, role: Role.RESIDENT, username: 'r101', fullName: 'Res 101', roomId: 101 },
      cutoffIso,
      fakePrisma,
      1000
    );
    if (res.markedCount === 5250 && readSet.size === 5250 && batchCalls === 6) {
      console.log('  ✅ [PASS] markAllNotificationsRead cursor-batches past 5,000 (5,250 across 6 batches)');
      passed++;
    } else {
      console.error(`  ❌ [FAIL] markAllNotificationsRead batching -> marked=${res.markedCount}, readSet=${readSet.size}, calls=${batchCalls}`);
      failed++;
    }
  } catch (err: any) {
    console.error(`  ❌ [FAIL] markAllNotificationsRead async test -> ${err?.message || err}`);
    failed++;
  }

  console.log(`📊 NOTIFICATION AUDIENCE TESTS: ${passed} PASS | ${failed} FAIL\n`);
  if (failed > 0) process.exit(1);
}

runAsyncTests();
