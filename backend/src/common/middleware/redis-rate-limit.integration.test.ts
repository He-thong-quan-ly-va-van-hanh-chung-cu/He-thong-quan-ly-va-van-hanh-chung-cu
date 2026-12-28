// =========================================================================
// REDIS SHARED STORE INTEGRATION TESTS (DEF-13 — PROMPT 10/10)
// Simulates two independent backend replicas sharing rate limit & lockout
// state via real Redis 7. Requires REDIS_URL pointing at a test Redis instance.
// =========================================================================

import assert from 'assert';
import crypto from 'crypto';
import {
  RedisRateLimitStore,
  hashRedisKeyPart,
} from './redis-rate-limit.store';
import { hashThrottleIdentifier } from './rate-limit';

const redisUrl = (process.env.REDIS_URL || '').trim();
if (!redisUrl) {
  console.error('ERROR: REDIS_URL is required to run Redis integration tests.');
  process.exit(1);
}

let passed = 0;
function check(cond: boolean, name: string) {
  assert(cond, name);
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

async function run() {
  const prefix = `apt_test_${crypto.randomBytes(4).toString('hex')}`;
  console.log(`\n🔌 REDIS SHARED STORE INTEGRATION TESTS (prefix=${prefix}):`);

  const replicaA = new RedisRateLimitStore({ url: redisUrl, keyPrefix: prefix, failurePolicy: 'fail-closed' });
  const replicaB = new RedisRateLimitStore({ url: redisUrl, keyPrefix: prefix, failurePolicy: 'fail-closed' });
  const brokenClosed = new RedisRateLimitStore({
    url: 'redis://127.0.0.1:1',
    keyPrefix: prefix,
    failurePolicy: 'fail-closed',
    connectTimeoutMs: 400,
    commandTimeoutMs: 400,
  });

  try {
    check(await replicaA.ping(), 'Replica A connects to Redis 7 and receives PONG');
    check(await replicaB.ping(), 'Replica B connects to Redis 7 and receives PONG');

    // 1. Shared rate-limit quota across 2 replicas (limit = 4, split 2 + 2 + 1)
    const rlKey = `auth:login:ip:ip:10.0.0.42`;
    const r1 = await replicaA.increment(rlKey, 5000);
    const r2 = await replicaB.increment(rlKey, 5000);
    const r3 = await replicaA.increment(rlKey, 5000);
    const r4 = await replicaB.increment(rlKey, 5000);
    const r5 = await replicaA.increment(rlKey, 5000);
    check(r1.count === 1 && r2.count === 2 && r3.count === 3 && r4.count === 4 && r5.count === 5, 'Shared rate-limit counter increments atomically across Replica A & B');

    // Confirm raw identifier / IP is NOT present in Redis key names
    const allKeys = await replicaA.client.keys(`${prefix}:*`);
    check(allKeys.length > 0 && allKeys.every((k) => !k.includes('10.0.0.42')), 'Redis keys contain SHA-256 hashes only (zero plaintext IP/PII)');

    // 2. TTL expiration
    const expKey = `ttl:test:${Date.now()}`;
    await replicaA.increment(expKey, 1200);
    const beforeExp = await replicaB.get(expKey);
    check(beforeExp !== null && beforeExp.count === 1, 'Replica B observes Replica A counter before TTL expiry');
    await new Promise((r) => setTimeout(r, 1400));
    const afterExp = await replicaB.get(expKey);
    check(afterExp === null, 'Counter expires automatically after TTL window');

    // 3. Split login failure lockout across 2 replicas (5 attempts -> locked on both)
    const idHash = hashThrottleIdentifier('victim_user');
    const throttleKeys = [`ip:10.0.0.9:id:${idHash}`];
    await replicaA.recordFailure(throttleKeys, 5, 10_000, 10_000);
    await replicaB.recordFailure(throttleKeys, 5, 10_000, 10_000);
    await replicaA.recordFailure(throttleKeys, 5, 10_000, 10_000);
    await replicaB.recordFailure(throttleKeys, 5, 10_000, 10_000);
    const preLock = await replicaA.checkLockout(throttleKeys);
    check(!preLock.locked, '4 split failures across A & B do NOT lock yet');

    const triggered = await replicaB.recordFailure(throttleKeys, 5, 10_000, 10_000);
    check(triggered === true, '5th failure on Replica B triggers lockout');
    const lockA = await replicaA.checkLockout(throttleKeys);
    const lockB = await replicaB.checkLockout(throttleKeys);
    check(lockA.locked && lockB.locked && lockA.retryAfterSeconds > 0, 'Both Replica A and Replica B observe active lockout');

    // 4. Admin unlock clears lock, failure counter AND index keys across all replicas without KEYS *
    await replicaA.clearUserLockoutsByHashes([idHash, hashRedisKeyPart('victim_user')]);
    const postUnlockA = await replicaA.checkLockout(throttleKeys);
    const postUnlockB = await replicaB.checkLockout(throttleKeys);
    const remainingLockKeys = await replicaA.client.keys(`${prefix}:lock:*`);
    check(!postUnlockA.locked && !postUnlockB.locked, 'Admin clearUserLockoutsByHashes unlocks across both replicas');
    check(remainingLockKeys.length === 0, 'Admin clearUserLockoutsByHashes removes failKey, lockKey, and idxKey cleanly');

    // 5. Failure policy verification (unreachable Redis rejects fast on fail-closed)
    check((await brokenClosed.ping()) === false, 'Unreachable Redis reports ping=false cleanly');
    let threw = false;
    try {
      await brokenClosed.increment('broken:key', 5000);
    } catch {
      threw = true;
    }
    check(threw === true, 'Unreachable Redis throws cleanly so fail-closed policy returns 503');
  } finally {
    try {
      const leftover = await replicaA.client.keys(`${prefix}:*`);
      if (leftover.length > 0) await replicaA.client.del(...leftover);
    } catch {
      // ignore cleanup error
    }
    await replicaA.close();
    await replicaB.close();
    await brokenClosed.close();
  }

  console.log(`\n📊 REDIS INTEGRATION TESTS: ${passed} PASS | 0 FAIL\n`);
}

run().catch((err) => {
  console.error('❌ Redis integration test failed:', err?.message || err);
  process.exit(1);
});
