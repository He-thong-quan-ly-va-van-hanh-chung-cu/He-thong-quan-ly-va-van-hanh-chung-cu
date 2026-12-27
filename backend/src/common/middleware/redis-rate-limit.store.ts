// =========================================================================
// REDIS SHARED STORE FOR RATE LIMITING & ACCOUNT LOCKOUT (DEF-13 — PROMPT 10/10)
//   - Atomic Lua scripts for INCR + PEXPIRE + PTTL (race-free across replicas)
//   - SHA-256 hashed, namespaced keys (no plaintext PII/usernames/IPs in Redis)
//   - Short timeouts, TLS (rediss:// or REDIS_TLS=true), REDIS_PASSWORD support
//   - Explicit REDIS_FAILURE_POLICY: 'fail-closed' (prod default) | 'fail-open'
//   - Per-identifier index sets so admin unlock never uses blocking KEYS *
// =========================================================================

import crypto from 'crypto';
import Redis, { RedisOptions } from 'ioredis';

export type RedisFailurePolicy = 'fail-closed' | 'fail-open';

export interface RedisRateLimitCounter {
  count: number;
  resetAt: number;
}

export interface RedisLockoutResult {
  locked: boolean;
  retryAfterSeconds: number;
}

export interface RedisHealthSnapshot {
  enabled: boolean;
  status: 'disabled' | 'connected' | 'disconnected';
  failurePolicy: RedisFailurePolicy;
}

export interface RedisStoreConfig {
  url: string;
  password?: string;
  tls?: boolean;
  keyPrefix?: string;
  failurePolicy?: RedisFailurePolicy;
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
}

// Atomic fixed-window increment: always sets/repairs PEXPIRE so no key leaks forever.
const LUA_INCR_WITH_EXPIRE = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if current == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

// Atomic login failure record + optional lockout activation + identifier index registration.
const LUA_RECORD_FAILURE = `
local failKey = KEYS[1]
local lockKey = KEYS[2]
local idxKey = KEYS[3]
local windowMs = tonumber(ARGV[1])
local maxAttempts = tonumber(ARGV[2])
local lockMs = tonumber(ARGV[3])
local rawKeyRef = ARGV[4]

local count = redis.call('INCR', failKey)
local ttl = redis.call('PTTL', failKey)
if count == 1 or ttl < 0 then
  redis.call('PEXPIRE', failKey, windowMs)
end

redis.call('SADD', idxKey, failKey)
local idxTtl = math.max(windowMs, lockMs)
redis.call('PEXPIRE', idxKey, idxTtl)

local triggered = 0
if count >= maxAttempts then
  redis.call('SET', lockKey, '1', 'PX', lockMs)
  redis.call('SADD', idxKey, lockKey)
  redis.call('PEXPIRE', idxKey, idxTtl)
  triggered = 1
end

return {count, triggered, rawKeyRef}
`;

export function resolveRedisFailurePolicy(raw?: string): RedisFailurePolicy {
  const normalized = (raw || process.env.REDIS_FAILURE_POLICY || '').trim().toLowerCase();
  if (normalized === 'fail-open') return 'fail-open';
  if (normalized === 'fail-closed') return 'fail-closed';
  return (process.env.NODE_ENV || '').toLowerCase() === 'production' ? 'fail-closed' : 'fail-open';
}

export function hashRedisKeyPart(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

function extractIdHashFromThrottleKey(key: string): string | null {
  const idx = key.lastIndexOf(':id:');
  if (idx >= 0) {
    const part = key.slice(idx + 4).trim().toLowerCase();
    return part || null;
  }
  return null;
}

export class RedisRateLimitStore {
  public readonly client: Redis;
  public readonly keyPrefix: string;
  public readonly failurePolicy: RedisFailurePolicy;

  constructor(config: RedisStoreConfig) {
    const rawPrefix = (config.keyPrefix || process.env.REDIS_KEY_PREFIX || 'apt').trim().replace(/:+$/, '');
    this.keyPrefix = rawPrefix || 'apt';
    this.failurePolicy = config.failurePolicy ?? resolveRedisFailurePolicy();

    const useTls =
      config.tls === true ||
      config.url.toLowerCase().startsWith('rediss://') ||
      (process.env.REDIS_TLS || '').trim().toLowerCase() === 'true';

    const options: RedisOptions = {
      connectTimeout: config.connectTimeoutMs ?? 3000,
      commandTimeout: config.commandTimeoutMs ?? 2000,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times: number) => (times > 3 ? null : Math.min(times * 150, 750)),
      ...(config.password ? { password: config.password } : {}),
      ...(useTls ? { tls: {} } : {}),
    };

    this.client = new Redis(config.url, options);
    // Prevent unhandled 'error' event crashes when Redis is temporarily down
    this.client.on('error', () => {
      // Errors are handled explicitly per operation according to failurePolicy
    });
  }

  private rlKey(key: string): string {
    return `${this.keyPrefix}:rl:${hashRedisKeyPart(key)}`;
  }

  private failKey(key: string): string {
    return `${this.keyPrefix}:lock:fail:${hashRedisKeyPart(key)}`;
  }

  private lockKey(key: string): string {
    return `${this.keyPrefix}:lock:active:${hashRedisKeyPart(key)}`;
  }

  private idxKey(idHash: string): string {
    return `${this.keyPrefix}:lock:idx:${idHash}`;
  }

  async ensureConnected(): Promise<void> {
    if (this.client.status === 'ready') return;
    if (this.client.status === 'wait') {
      await this.client.connect();
      return;
    }
    if (this.client.status === 'connecting' || this.client.status === 'connect' || this.client.status === 'reconnecting') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('REDIS_CONNECT_TIMEOUT'));
        }, 3000);
        timer.unref?.();
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onErr = (err: Error) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          clearTimeout(timer);
          this.client.off('ready', onReady);
          this.client.off('error', onErr);
        };
        this.client.once('ready', onReady);
        this.client.once('error', onErr);
      });
      return;
    }
    await this.client.connect();
  }

  async increment(key: string, windowMs: number, now = Date.now()): Promise<RedisRateLimitCounter> {
    await this.ensureConnected();
    const res = (await this.client.eval(
      LUA_INCR_WITH_EXPIRE,
      1,
      this.rlKey(key),
      String(Math.max(1000, Math.floor(windowMs)))
    )) as [number | string, number | string];
    const count = Number(res[0]);
    const ttlMs = Math.max(1, Number(res[1]));
    return { count, resetAt: now + ttlMs };
  }

  async get(key: string, now = Date.now()): Promise<RedisRateLimitCounter | null> {
    await this.ensureConnected();
    const fullKey = this.rlKey(key);
    const pipeline = this.client.pipeline();
    pipeline.get(fullKey);
    pipeline.pttl(fullKey);
    const res = await pipeline.exec();
    const rawCount = res?.[0]?.[1];
    const rawTtl = Number(res?.[1]?.[1] ?? -1);
    if (rawCount === null || rawCount === undefined || rawTtl <= 0) return null;
    const count = Number(rawCount);
    if (!Number.isFinite(count) || count <= 0) return null;
    return { count, resetAt: now + rawTtl };
  }

  async reset(key: string): Promise<void> {
    await this.ensureConnected();
    await this.client.del(this.rlKey(key));
  }

  async checkLockout(keys: string[]): Promise<RedisLockoutResult> {
    await this.ensureConnected();
    const activeKeys = keys.filter(Boolean).map((k) => this.lockKey(k));
    if (activeKeys.length === 0) return { locked: false, retryAfterSeconds: 0 };

    const pipeline = this.client.pipeline();
    for (const lk of activeKeys) pipeline.pttl(lk);
    const results = await pipeline.exec();

    let maxRemainingMs = 0;
    for (const entry of results || []) {
      const ttl = Number(entry?.[1] ?? -1);
      if (ttl > maxRemainingMs) maxRemainingMs = ttl;
    }

    return {
      locked: maxRemainingMs > 0,
      retryAfterSeconds: maxRemainingMs > 0 ? Math.ceil(maxRemainingMs / 1000) : 0,
    };
  }

  async recordFailure(
    keys: string[],
    maxAttempts: number,
    windowMs: number,
    lockDurationMs: number
  ): Promise<boolean> {
    await this.ensureConnected();
    let triggeredLock = false;

    for (const key of keys) {
      if (!key) continue;
      const idHash = extractIdHashFromThrottleKey(key) || hashRedisKeyPart(key);
      const res = (await this.client.eval(
        LUA_RECORD_FAILURE,
        3,
        this.failKey(key),
        this.lockKey(key),
        this.idxKey(idHash),
        String(Math.max(1000, Math.floor(windowMs))),
        String(Math.max(1, Math.floor(maxAttempts))),
        String(Math.max(1000, Math.floor(lockDurationMs))),
        key
      )) as [number | string, number | string];
      if (Number(res[1]) === 1) triggeredLock = true;
    }

    return triggeredLock;
  }

  async clearLockout(keys: string[]): Promise<void> {
    await this.ensureConnected();
    const toDelete: string[] = [];
    for (const key of keys) {
      if (!key) continue;
      toDelete.push(this.failKey(key), this.lockKey(key));
    }
    if (toDelete.length > 0) {
      await this.client.del(...toDelete);
    }
  }

  async clearUserLockoutsByHashes(idHashes: string[]): Promise<void> {
    await this.ensureConnected();
    for (const idHash of idHashes) {
      if (!idHash) continue;
      const idx = this.idxKey(idHash);
      const members = await this.client.smembers(idx);
      const delKeys = [...members, idx];
      if (delKeys.length > 0) {
        await this.client.del(...delKeys);
      }
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.ensureConnected();
      const pong = await this.client.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    try {
      if (this.client.status !== 'end' && this.client.status !== 'close') {
        await this.client.quit();
      }
    } catch {
      this.client.disconnect();
    }
  }
}

let singletonRedisStore: RedisRateLimitStore | null = null;
let singletonRedisUrl: string | null = null;
let testRedisStoreOverride: RedisRateLimitStore | null = null;

export function setRedisStoreOverrideForTests(store: RedisRateLimitStore | null): void {
  testRedisStoreOverride = store;
}

export function getConfiguredRedisStore(): RedisRateLimitStore | null {
  if (testRedisStoreOverride) return testRedisStoreOverride;
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) return null;
  if (singletonRedisStore && singletonRedisUrl === url) {
    return singletonRedisStore;
  }
  if (singletonRedisStore) {
    void singletonRedisStore.close();
  }
  singletonRedisUrl = url;
  singletonRedisStore = new RedisRateLimitStore({
    url,
    password: (process.env.REDIS_PASSWORD || '').trim() || undefined,
    tls: (process.env.REDIS_TLS || '').trim().toLowerCase() === 'true',
    keyPrefix: (process.env.REDIS_KEY_PREFIX || '').trim() || undefined,
    failurePolicy: resolveRedisFailurePolicy(),
  });
  return singletonRedisStore;
}

export async function checkRedisHealth(): Promise<RedisHealthSnapshot> {
  const store = getConfiguredRedisStore();
  if (!store) {
    return {
      enabled: false,
      status: 'disabled',
      failurePolicy: resolveRedisFailurePolicy(),
    };
  }
  const ok = await store.ping();
  return {
    enabled: true,
    status: ok ? 'connected' : 'disconnected',
    failurePolicy: store.failurePolicy,
  };
}

export async function closeConfiguredRedisStore(): Promise<void> {
  if (!singletonRedisStore) return;
  const s = singletonRedisStore;
  singletonRedisStore = null;
  singletonRedisUrl = null;
  await s.close();
}
