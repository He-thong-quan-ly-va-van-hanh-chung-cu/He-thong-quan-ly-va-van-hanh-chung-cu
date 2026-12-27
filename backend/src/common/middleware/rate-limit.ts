// =========================================================================
// ROUTE-LEVEL RATE LIMITING & ACCOUNT LOCKOUT (PROCESS-LOCAL + REDIS-READY INTERFACE)
// Lưu ý kiến trúc: Store mặc định là InMemoryRateLimitStore (chỉ đồng bộ trong 1 tiến trình Node.js).
// Không tuyên bố bảo vệ phân tán đa instance cho đến khi cấu hình adapter Redis dùng chung.
// =========================================================================

import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import {
  getConfiguredRedisStore,
  hashRedisKeyPart,
  resolveRedisFailurePolicy,
} from './redis-rate-limit.store';

export interface RateLimitCounter {
  count: number;
  resetAt: number;
}

export interface RateLimitStore {
  increment(key: string, windowMs: number, now?: number): RateLimitCounter;
  get(key: string, now?: number): RateLimitCounter | null;
  reset(key: string): void;
  clear(): void;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly store = new Map<string, RateLimitCounter>();
  private readonly maxEntries: number;

  constructor(maxEntries = 20000) {
    this.maxEntries = maxEntries;
    setInterval(() => this.purgeExpired(Date.now()), 60_000).unref();
  }

  private purgeExpired(now: number): void {
    for (const [k, entry] of this.store.entries()) {
      if (entry.resetAt <= now) {
        this.store.delete(k);
      }
    }
  }

  increment(key: string, windowMs: number, now = Date.now()): RateLimitCounter {
    const existing = this.store.get(key);
    let next: RateLimitCounter;

    if (!existing || existing.resetAt <= now) {
      next = { count: 1, resetAt: now + windowMs };
    } else {
      next = { count: existing.count + 1, resetAt: existing.resetAt };
    }

    if (!this.store.has(key) && this.store.size >= this.maxEntries) {
      this.purgeExpired(now);
      while (this.store.size >= this.maxEntries) {
        const oldest = this.store.keys().next().value;
        if (oldest === undefined) break;
        this.store.delete(oldest);
      }
    }

    this.store.delete(key);
    this.store.set(key, next);
    return next;
  }

  get(key: string, now = Date.now()): RateLimitCounter | null {
    const existing = this.store.get(key);
    if (!existing) return null;
    if (existing.resetAt <= now) {
      this.store.delete(key);
      return null;
    }
    return existing;
  }

  reset(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

function normalizeIpAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (!cleaned) return null;
  if (cleaned.toLowerCase().startsWith('::ffff:')) {
    const candidate = cleaned.slice(7);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate)) {
      cleaned = candidate;
    }
  }
  return cleaned;
}

export function getClientIp(req: Request): string {
  // Ưu tiên req.ip vì Express chỉ tin X-Forwarded-For theo đúng app.set('trust proxy', ...).
  // Không bao giờ tự đọc X-Forwarded-For trực tiếp. Fallback sang socket khi req.ip rỗng.
  try {
    return normalizeIpAddress(req?.ip) || normalizeIpAddress(req?.socket?.remoteAddress) || 'unknown';
  } catch {
    return 'unknown';
  }
}

export interface RouteRateLimitOptions {
  namespace: string;
  windowMs: number;
  maxRequests: number;
  message: string;
  keyGenerator?: (req: Request) => string;
  store?: RateLimitStore;
  bypassInUnitTests?: boolean;
}

const sharedStore = new InMemoryRateLimitStore(25000);

export function createRateLimiterMiddleware(options: RouteRateLimitOptions) {
  const localStore = options.store ?? sharedStore;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const rawKey = options.keyGenerator
      ? options.keyGenerator(req)
      : req.user?.id
        ? `user:${req.user.id}`
        : `ip:${getClientIp(req)}`;
    const namespacedKey = `${options.namespace}:${rawKey}`;

    const applyDecision = (entry: RateLimitCounter): void => {
      const remaining = Math.max(0, options.maxRequests - entry.count);
      const resetSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

      res.setHeader?.('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader?.('X-RateLimit-Remaining', String(remaining));
      res.setHeader?.('X-RateLimit-Reset', String(resetSeconds));

      if (entry.count > options.maxRequests) {
        res.setHeader?.('Retry-After', String(resetSeconds));
        res.status(429).json({
          success: false,
          data: null,
          message: `${options.message} Vui lòng thử lại sau ${resetSeconds} giây.`,
        });
        return;
      }

      next();
    };

    const redisStore = options.store ? null : getConfiguredRedisStore();
    if (!redisStore) {
      applyDecision(localStore.increment(namespacedKey, options.windowMs, now));
      return;
    }

    redisStore
      .increment(namespacedKey, options.windowMs, now)
      .then(applyDecision)
      .catch(() => {
        if (resolveRedisFailurePolicy(redisStore.failurePolicy) === 'fail-closed') {
          res.status(503).json({
            success: false,
            data: null,
            message: 'Hệ thống kiểm soát truy cập tạm thời gián đoạn. Vui lòng thử lại sau.',
          });
          return;
        }
        applyDecision(localStore.increment(namespacedKey, options.windowMs, now));
      });
  };
}

// =========================================================================
// CƠ CHẾ KHÓA TÀI KHOẢN KHI ĐĂNG NHẬP SAI (CHỐNG EVICTION & PASSWORD SPRAY)
// Tách biệt Map khóa đang hoạt động (activeAccountLocks) khỏi bộ đếm rolling
// để attacker không thể dùng username rác làm tràn LRU và giải khóa tài khoản nạn nhân.
// =========================================================================
interface AccountFailureEntry {
  count: number;
  firstAttemptAt: number;
}

const MAX_ACCOUNT_FAILED_ATTEMPTS = 5;
const ACCOUNT_WINDOW_MS = 5 * 60 * 1000;
const ACCOUNT_LOCK_DURATION_MS = 5 * 60 * 1000;
const MAX_FAILURE_COUNTERS = 20000;
const MAX_ACTIVE_LOCKOUTS = 50000;

const accountFailureCounters = new Map<string, AccountFailureEntry>();
const activeAccountLocks = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  for (const [k, unlockAt] of activeAccountLocks.entries()) {
    if (unlockAt <= now) activeAccountLocks.delete(k);
  }
  for (const [k, entry] of accountFailureCounters.entries()) {
    if (now - entry.firstAttemptAt > ACCOUNT_WINDOW_MS) accountFailureCounters.delete(k);
  }
}, 60_000).unref();

export function checkAccountLoginLockout(keys: string[], now = Date.now()): { locked: boolean; retryAfterSeconds: number } {
  let maxRemainingMs = 0;
  for (const key of keys) {
    if (!key) continue;
    const lockedUntil = activeAccountLocks.get(key);
    if (lockedUntil && lockedUntil > now) {
      maxRemainingMs = Math.max(maxRemainingMs, lockedUntil - now);
    } else if (lockedUntil && lockedUntil <= now) {
      activeAccountLocks.delete(key);
    }
  }
  return {
    locked: maxRemainingMs > 0,
    retryAfterSeconds: maxRemainingMs > 0 ? Math.ceil(maxRemainingMs / 1000) : 0,
  };
}

export function recordAccountLoginFailure(keys: string[], now = Date.now()): boolean {
  let triggeredLock = false;

  for (const key of keys) {
    if (!key) continue;
    const existing = accountFailureCounters.get(key);
    let next: AccountFailureEntry;
    if (!existing || now - existing.firstAttemptAt > ACCOUNT_WINDOW_MS) {
      next = { count: 1, firstAttemptAt: now };
    } else {
      next = { count: existing.count + 1, firstAttemptAt: existing.firstAttemptAt };
    }

    if (!accountFailureCounters.has(key) && accountFailureCounters.size >= MAX_FAILURE_COUNTERS) {
      const oldest = accountFailureCounters.keys().next().value;
      if (oldest !== undefined) accountFailureCounters.delete(oldest);
    }
    accountFailureCounters.delete(key);
    accountFailureCounters.set(key, next);

    if (next.count >= MAX_ACCOUNT_FAILED_ATTEMPTS) {
      if (activeAccountLocks.size >= MAX_ACTIVE_LOCKOUTS) {
        for (const [lk, unlockAt] of activeAccountLocks.entries()) {
          if (unlockAt <= now) activeAccountLocks.delete(lk);
        }
      }
      activeAccountLocks.set(key, now + ACCOUNT_LOCK_DURATION_MS);
      triggeredLock = true;
    }
  }

  return triggeredLock;
}

export function clearAccountLoginFailure(keys: string[]): void {
  for (const key of keys) {
    if (!key) continue;
    accountFailureCounters.delete(key);
    activeAccountLocks.delete(key);
  }
}

export function hashThrottleIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 24);
}

/**
 * Xóa toàn bộ các bộ đếm/khóa đăng nhập liên quan tới định danh người dùng (khi Admin reset mật khẩu).
 * Hỗ trợ định dạng key cũ và key mới `ip:<ip>:id:<hash>`.
 */
export function clearUserLoginLockouts(identifiers: Array<string | null | undefined>, userId?: number): void {
  const normalizedHashes = identifiers
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => hashThrottleIdentifier(v));
  const rawLowers = identifiers
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  const matchesKey = (key: string): boolean => {
    if (userId && (key === `user:${userId}` || key.endsWith(`:user:${userId}`))) {
      return true;
    }
    for (const h of normalizedHashes) {
      if (key.endsWith(`:id:${h}`)) return true;
    }
    for (const raw of rawLowers) {
      if (key === `id:${raw}` || key.endsWith(`:${raw}`)) return true;
    }
    return false;
  };

  for (const key of Array.from(activeAccountLocks.keys())) {
    if (matchesKey(key)) activeAccountLocks.delete(key);
  }
  for (const key of Array.from(accountFailureCounters.keys())) {
    if (matchesKey(key)) accountFailureCounters.delete(key);
  }
}

export function getActiveLockoutStoreSize(): number {
  return activeAccountLocks.size;
}

export function getFailureCounterStoreSize(): number {
  return accountFailureCounters.size;
}

export interface LockoutCheckAsyncResult {
  locked: boolean;
  retryAfterSeconds: number;
  unavailable?: boolean;
  degradedFallback?: boolean;
}

export interface LockoutRecordAsyncResult {
  triggeredLock: boolean;
  unavailable?: boolean;
  degradedFallback?: boolean;
}

export interface LockoutClearAsyncResult {
  cleared: boolean;
  unavailable?: boolean;
  degradedFallback?: boolean;
}

export interface AdminLockoutClearResult {
  clearedLocal: boolean;
  redisCleared: boolean | null;
  redisError?: string;
}

// =========================================================================
// ASYNC REDIS-BACKED LOCKOUT HELPERS (DEF-13)
// - failurePolicy='fail-closed': KHÔNG fallback sang in-memory và KHÔNG nuốt lỗi;
//   caller phải trả HTTP 503 khi Redis không thể xác minh/ghi nhận/xóa lockout.
// - failurePolicy='fail-open': fallback in-memory kèm log cảnh báo đã sanitize
//   (chỉ bảo vệ cục bộ trên 1 instance, KHÔNG phải shared lockout khi Redis down).
// =========================================================================
export async function checkAccountLoginLockoutAsync(
  keys: string[],
  now = Date.now()
): Promise<LockoutCheckAsyncResult> {
  const redisStore = getConfiguredRedisStore();
  if (!redisStore) return checkAccountLoginLockout(keys, now);
  try {
    return await redisStore.checkLockout(keys);
  } catch {
    if (resolveRedisFailurePolicy(redisStore.failurePolicy) === 'fail-closed') {
      return { locked: false, retryAfterSeconds: 5, unavailable: true };
    }
    console.warn('[Auth Lockout] Redis unavailable during check; using local in-memory fallback (fail-open, single-instance only).');
    return { ...checkAccountLoginLockout(keys, now), degradedFallback: true };
  }
}

export async function recordAccountLoginFailureAsync(
  keys: string[],
  now = Date.now()
): Promise<LockoutRecordAsyncResult> {
  const redisStore = getConfiguredRedisStore();
  if (!redisStore) {
    return { triggeredLock: recordAccountLoginFailure(keys, now) };
  }
  try {
    const triggeredLock = await redisStore.recordFailure(
      keys,
      MAX_ACCOUNT_FAILED_ATTEMPTS,
      ACCOUNT_WINDOW_MS,
      ACCOUNT_LOCK_DURATION_MS
    );
    return { triggeredLock };
  } catch {
    if (resolveRedisFailurePolicy(redisStore.failurePolicy) === 'fail-closed') {
      console.error('[Auth Lockout] Redis unavailable while recording login failure under fail-closed policy (no local fallback).');
      return { triggeredLock: false, unavailable: true };
    }
    console.warn('[Auth Lockout] Redis unavailable while recording failure; using local in-memory fallback (fail-open, single-instance only).');
    return { triggeredLock: recordAccountLoginFailure(keys, now), degradedFallback: true };
  }
}

export async function clearAccountLoginFailureAsync(keys: string[]): Promise<LockoutClearAsyncResult> {
  const redisStore = getConfiguredRedisStore();
  if (!redisStore) {
    clearAccountLoginFailure(keys);
    return { cleared: true };
  }
  try {
    await redisStore.clearLockout(keys);
    return { cleared: true };
  } catch {
    if (resolveRedisFailurePolicy(redisStore.failurePolicy) === 'fail-closed') {
      console.error('[Auth Lockout] Redis unavailable while clearing login lockout under fail-closed policy.');
      return { cleared: false, unavailable: true };
    }
    console.warn('[Auth Lockout] Redis unavailable while clearing lockout; cleared local in-memory fallback only (fail-open).');
    clearAccountLoginFailure(keys);
    return { cleared: true, degradedFallback: true };
  }
}

export async function clearUserLoginLockoutsAsync(
  identifiers: Array<string | null | undefined>,
  userId?: number
): Promise<AdminLockoutClearResult> {
  clearUserLoginLockouts(identifiers, userId);
  const redisStore = getConfiguredRedisStore();
  if (!redisStore) {
    return { clearedLocal: true, redisCleared: null };
  }
  const idHashes = identifiers
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((v) => [hashThrottleIdentifier(v), hashRedisKeyPart(v)]);
  if (userId) {
    idHashes.push(hashRedisKeyPart(`user:${userId}`));
  }
  try {
    await redisStore.clearUserLockoutsByHashes(Array.from(new Set(idHashes)));
    return { clearedLocal: true, redisCleared: true };
  } catch {
    console.error('[Admin Reset] Redis lockout clear failed; password was reset in DB, retry lockout clear required.');
    return {
      clearedLocal: true,
      redisCleared: false,
      redisError: 'REDIS_LOCKOUT_CLEAR_FAILED',
    };
  }
}

// =========================================================================
// ROUTE RATE LIMITERS CẤU HÌNH SẴN
// =========================================================================
export const loginIpRateLimiter = createRateLimiterMiddleware({
  namespace: 'auth:login:ip',
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => `ip:${getClientIp(req)}`,
  message: 'Quá nhiều yêu cầu đăng nhập từ địa chỉ mạng của bạn.',
});

export const registerIpRateLimiter = createRateLimiterMiddleware({
  namespace: 'auth:register:ip',
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyGenerator: (req) => `ip:${getClientIp(req)}`,
  message: 'Quá nhiều yêu cầu đăng ký tài khoản từ địa chỉ mạng của bạn.',
});

export const changePasswordRateLimiter = createRateLimiterMiddleware({
  namespace: 'auth:change_password',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Bạn đã thực hiện quá nhiều lần đổi mật khẩu.',
});

export const mediaSignatureRateLimiter = createRateLimiterMiddleware({
  namespace: 'media:signature',
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Bạn đã yêu cầu chữ ký tải tệp quá nhiều lần liên tiếp.',
});

export const mediaConfirmRateLimiter = createRateLimiterMiddleware({
  namespace: 'media:confirm',
  windowMs: 15 * 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Bạn đã xác nhận tệp quá nhiều lần liên tiếp.',
});

export const mediaAccessRateLimiter = createRateLimiterMiddleware({
  namespace: 'media:access',
  windowMs: 5 * 60 * 1000,
  maxRequests: 120,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Quá nhiều yêu cầu truy cập tệp đa phương tiện.',
});

export const invoicesRateLimiter = createRateLimiterMiddleware({
  namespace: 'invoices:api',
  windowMs: 10 * 60 * 1000,
  maxRequests: 120,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Quá nhiều yêu cầu thao tác hóa đơn trong thời gian ngắn.',
});

export const roomsRateLimiter = createRateLimiterMiddleware({
  namespace: 'rooms:api',
  windowMs: 10 * 60 * 1000,
  maxRequests: 120,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Quá nhiều yêu cầu thao tác căn hộ trong thời gian ngắn.',
});

export const residentsRateLimiter = createRateLimiterMiddleware({
  namespace: 'residents:api',
  windowMs: 10 * 60 * 1000,
  maxRequests: 120,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Quá nhiều yêu cầu thao tác cư dân trong thời gian ngắn.',
});

export const ticketCreateRateLimiter = createRateLimiterMiddleware({
  namespace: 'tickets:create',
  windowMs: 10 * 60 * 1000,
  maxRequests: 25,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Bạn đã gửi quá nhiều phiếu sự cố trong thời gian ngắn.',
});

export const emergencyTriggerRateLimiter = createRateLimiterMiddleware({
  namespace: 'emergency:trigger',
  windowMs: 60 * 1000,
  maxRequests: 5,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Bạn đã gửi cảnh báo khẩn cấp quá liên tục. Nếu nguy cấp, vui lòng gọi trực tiếp 114 / 113 / 115.',
});

export const sensitiveActionRateLimiter = createRateLimiterMiddleware({
  namespace: 'api:sensitive',
  windowMs: 10 * 60 * 1000,
  maxRequests: 40,
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${getClientIp(req)}`),
  message: 'Quá nhiều yêu cầu thao tác nhạy cảm trong thời gian ngắn.',
});

export function resetAllRateLimiters(): void {
  sharedStore.clear();
  accountFailureCounters.clear();
  activeAccountLocks.clear();
}
