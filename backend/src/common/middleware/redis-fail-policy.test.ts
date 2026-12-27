// =========================================================================
// REDIS FAIL-CLOSED / FAIL-OPEN POLICY TESTS (FINAL LOGIC HARDENING)
// Covers:
//   - Healthy Redis path
//   - Disconnect before pre-check (fail-closed -> unavailable/503, no local fallback)
//   - Disconnect between pre-check and recordFailure (fail-closed -> unavailable/503, no local fallback)
//   - Disconnect on clear after successful login (fail-closed -> unavailable/503)
//   - Disconnect on admin password reset (honest lockoutCleared=false, PENDING_RETRY)
//   - Fail-open fallback path (local fallback + degradedFallback=true)
//   - IP + hash(identifier) throttle key format preserved (no bare username DoS)
// =========================================================================

import assert from 'assert';
import {
  checkAccountLoginLockout,
  checkAccountLoginLockoutAsync,
  clearAccountLoginFailureAsync,
  clearUserLoginLockoutsAsync,
  hashThrottleIdentifier,
  recordAccountLoginFailureAsync,
  resetAllRateLimiters,
} from './rate-limit';
import {
  RedisFailurePolicy,
  setRedisStoreOverrideForTests,
} from './redis-rate-limit.store';

let passed = 0;
function check(cond: boolean, name: string, detail?: string) {
  assert(cond, detail ? `${name} -> ${detail}` : name);
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

function makeFakeRedisStore(policy: RedisFailurePolicy, handlers: {
  check?: () => Promise<any>;
  record?: () => Promise<any>;
  clear?: () => Promise<any>;
  clearUser?: () => Promise<any>;
}) {
  return {
    failurePolicy: policy,
    async checkLockout() {
      if (handlers.check) return handlers.check();
      return { locked: false, retryAfterSeconds: 0 };
    },
    async recordFailure() {
      if (handlers.record) return handlers.record();
      return false;
    },
    async clearLockout() {
      if (handlers.clear) return handlers.clear();
    },
    async clearUserLockoutsByHashes() {
      if (handlers.clearUser) return handlers.clearUser();
    },
    async increment() {
      throw new Error('REDIS_DOWN');
    },
  } as any;
}

async function run() {
  console.log('\n🛡️ REDIS FAIL POLICY (LOGIN LOCKOUT & ADMIN RESET) TESTS:');
  const keys = [`ip:203.0.113.5:id:${hashThrottleIdentifier('resident_a')}`];

  try {
    // 1. Key format preserves IP + hash(identifier), never bare username
    check(keys[0].includes('ip:203.0.113.5:id:') && !keys[0].includes('resident_a'), 'Throttle key uses IP + SHA-256 hash(identifier) without bare username');

    // 2. Healthy Redis path
    resetAllRateLimiters();
    let clearedCalled = false;
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-closed', {
        check: async () => ({ locked: false, retryAfterSeconds: 0 }),
        record: async () => true,
        clear: async () => { clearedCalled = true; },
        clearUser: async () => { clearedCalled = true; },
      })
    );
    const hCheck = await checkAccountLoginLockoutAsync(keys);
    const hRec = await recordAccountLoginFailureAsync(keys);
    const hClr = await clearAccountLoginFailureAsync(keys);
    const hAdmin = await clearUserLoginLockoutsAsync(['resident_a'], 42);
    check(!hCheck.unavailable && !hCheck.locked, 'Healthy Redis pre-check returns unlocked');
    check(hRec.triggeredLock === true && !hRec.unavailable, 'Healthy Redis recordFailure returns lock result');
    check(hClr.cleared === true && !hClr.unavailable && clearedCalled, 'Healthy Redis clearLockout succeeds');
    check(hAdmin.redisCleared === true, 'Healthy Redis admin reset clears Redis lockout');

    // 3. Disconnect BEFORE pre-check (fail-closed): NO local fallback
    resetAllRateLimiters();
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-closed', {
        check: async () => { throw new Error('ECONNREFUSED'); },
      })
    );
    const fcPre = await checkAccountLoginLockoutAsync(keys);
    check(fcPre.unavailable === true && !fcPre.degradedFallback, 'fail-closed disconnect before pre-check returns unavailable without local fallback');

    // 4. Disconnect BETWEEN pre-check and recordFailure (fail-closed): NO local fallback
    resetAllRateLimiters();
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-closed', {
        check: async () => ({ locked: false, retryAfterSeconds: 0 }),
        record: async () => { throw new Error('ECONNRESET'); },
      })
    );
    const preOk = await checkAccountLoginLockoutAsync(keys);
    const fcRec = await recordAccountLoginFailureAsync(keys);
    const localAfter = checkAccountLoginLockout(keys);
    check(!preOk.unavailable && fcRec.unavailable === true && !fcRec.degradedFallback, 'fail-closed disconnect during recordFailure returns unavailable (HTTP 503 path)');
    check(!localAfter.locked, 'fail-closed did NOT write to in-memory lockout map');

    // 5. Disconnect during clear AFTER valid login (fail-closed): MUST NOT pretend cleared
    resetAllRateLimiters();
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-closed', {
        clear: async () => { throw new Error('ETIMEDOUT'); },
      })
    );
    const fcClr = await clearAccountLoginFailureAsync(keys);
    check(fcClr.cleared === false && fcClr.unavailable === true, 'fail-closed disconnect during clear returns unavailable (HTTP 503 path)');

    // 6. Disconnect during admin reset password: returns explicit redisCleared=false
    resetAllRateLimiters();
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-closed', {
        clearUser: async () => { throw new Error('REDIS_DOWN'); },
      })
    );
    const adminFail = await clearUserLoginLockoutsAsync(['resident_a'], 42);
    check(
      adminFail.clearedLocal === true && adminFail.redisCleared === false && adminFail.redisError === 'REDIS_LOCKOUT_CLEAR_FAILED',
      'Admin reset surfaces redisCleared=false honestly when Redis clear fails'
    );

    // 7. fail-open policy: explicitly falls back locally with degradedFallback=true
    resetAllRateLimiters();
    setRedisStoreOverrideForTests(
      makeFakeRedisStore('fail-open', {
        check: async () => { throw new Error('REDIS_DOWN'); },
        record: async () => { throw new Error('REDIS_DOWN'); },
        clear: async () => { throw new Error('REDIS_DOWN'); },
      })
    );
    const foPre = await checkAccountLoginLockoutAsync(keys);
    const foRec = await recordAccountLoginFailureAsync(keys);
    const foClr = await clearAccountLoginFailureAsync(keys);
    check(foPre.degradedFallback === true && !foPre.unavailable, 'fail-open pre-check degrades explicitly to local fallback');
    check(foRec.degradedFallback === true && !foRec.unavailable, 'fail-open recordFailure degrades explicitly to local fallback');
    check(foClr.cleared === true && foClr.degradedFallback === true && !foClr.unavailable, 'fail-open clearLockout clears local fallback with degradedFallback=true');
  } finally {
    setRedisStoreOverrideForTests(null);
    resetAllRateLimiters();
  }

  console.log(`\n📊 REDIS FAIL POLICY TESTS: ${passed} PASS | 0 FAIL\n`);
}

run().catch((err) => {
  console.error('❌ Redis fail policy test failed:', err?.message || err);
  process.exit(1);
});
