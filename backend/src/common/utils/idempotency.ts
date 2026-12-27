// =========================================================================
// DB-BACKED PERSISTENT IDEMPOTENCY UTILITY (CHỐNG GỬI LẶP & LOST RESPONSE RETRY)
// Prompt 9/10: Bổ sung Lease Owner + Lease Expiration + Heartbeat + CAS Completion
// Bảo đảm cleanup KHÔNG BAO GIỜ xóa bản ghi IN_PROGRESS của request đang chạy.
// =========================================================================

import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import defaultPrisma from '../../database/prisma';

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_IN_PROGRESS_LEASE_MS = 30_000;

export class IdempotencyValidationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'IdempotencyValidationError';
    this.statusCode = statusCode;
  }
}

function canonicalizeValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null || typeof val !== 'object') return val;
  if (val instanceof Date) return val.toISOString();
  if (val instanceof Prisma.Decimal) return val.toString();
  if (Array.isArray(val)) return val.map(canonicalizeValue);

  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(val as Record<string, unknown>).sort()) {
    const v = (val as Record<string, unknown>)[key];
    if (v !== undefined) {
      sorted[key] = canonicalizeValue(v);
    }
  }
  return sorted;
}

export function computeRequestFingerprint(payload: unknown): string {
  const normalized = JSON.stringify(canonicalizeValue(payload));
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export function extractIdempotencyKeyHeader(rawHeader: string | string[] | undefined): string | null {
  if (rawHeader === undefined) return null;
  if (Array.isArray(rawHeader)) {
    throw new IdempotencyValidationError('Header Idempotency-Key chỉ được phép xuất hiện một lần.');
  }
  const trimmed = rawHeader.trim();
  if (!trimmed) {
    throw new IdempotencyValidationError('Header Idempotency-Key không được để trống.');
  }
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    throw new IdempotencyValidationError(
      'Header Idempotency-Key không hợp lệ (1-128 ký tự ASCII [A-Za-z0-9._:-]).'
    );
  }
  return trimmed;
}

export interface IdempotentExecutionResult<T = any> {
  statusCode: number;
  body: T;
  replayed: boolean;
  retryAfterSeconds?: number;
}

export interface ExecuteWithIdempotencyParams<T = any> {
  userId: number;
  endpoint: string;
  idempotencyKey: string | null;
  requestPayload: unknown;
  ttlMs?: number;
  leaseMs?: number;
  heartbeatIntervalMs?: number;
  prismaClient?: any;
  runInTransaction: (tx: any) => Promise<{ statusCode: number; body: T; persistIdempotency?: boolean }>;
}

/**
 * Thực thi nghiệp vụ bên trong prisma.$transaction kèm khóa Idempotency bền vững trong PostgreSQL:
 * - Gắn leaseOwnerId (UUID), leaseExpiresAt và lastHeartbeatAt cho mỗi bản ghi IN_PROGRESS.
 * - Gia hạn lease định kỳ qua heartbeat (CAS theo đúng leaseOwnerId).
 * - Chỉ hoàn tất (COMPLETED) bằng CAS theo { id, state: 'IN_PROGRESS', leaseOwnerId };
 *   nếu lease đã bị mất trước khi commit, transaction sẽ rollback nguyên tử (không tạo side-effect trùng).
 * - Chỉ giải phóng khóa khi có lỗi/5xx đúng theo leaseOwnerId (không bao giờ xóa khóa của owner khác).
 */
export async function executeWithIdempotency<T = any>(
  params: ExecuteWithIdempotencyParams<T>
): Promise<IdempotentExecutionResult<T>> {
  const prisma = params.prismaClient ?? defaultPrisma;

  if (!params.idempotencyKey || typeof prisma.idempotencyRecord?.create !== 'function') {
    const outcome = await prisma.$transaction(async (tx: any) => params.runInTransaction(tx));
    return {
      statusCode: outcome.statusCode,
      body: outcome.body,
      replayed: false,
    };
  }

  const now = new Date();
  const leaseMs = Math.max(100, Math.floor(params.leaseMs ?? DEFAULT_IN_PROGRESS_LEASE_MS));
  const heartbeatIntervalMs = Math.max(
    50,
    Math.floor(params.heartbeatIntervalMs ?? Math.max(1000, Math.floor(leaseMs / 3)))
  );
  const leaseOwnerId = crypto.randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + leaseMs);
  const completedExpiresAt = new Date(now.getTime() + (params.ttlMs ?? DEFAULT_TTL_MS));
  const requestHash = computeRequestFingerprint(params.requestPayload);
  const keyWhere = {
    userId_endpoint_idempotencyKey: {
      userId: params.userId,
      endpoint: params.endpoint,
      idempotencyKey: params.idempotencyKey,
    },
  };

  // Chỉ thu hồi bản ghi ĐÃ HẾT HẠN (COMPLETED/FAILED hết TTL hoặc IN_PROGRESS hết lease).
  // TUYỆT ĐỐI không xóa bản ghi IN_PROGRESS đang còn lease hợp lệ!
  try {
    await prisma.idempotencyRecord.deleteMany({
      where: {
        userId: params.userId,
        endpoint: params.endpoint,
        idempotencyKey: params.idempotencyKey,
        OR: [
          { state: { in: ['COMPLETED', 'FAILED'] }, expiresAt: { lte: now } },
          { state: 'IN_PROGRESS', leaseExpiresAt: { not: null, lte: now } },
          { state: 'IN_PROGRESS', leaseExpiresAt: null, expiresAt: { lte: now } },
        ],
      },
    });
  } catch {
    // Best-effort pre-insert cleanup
  }

  let lockRecordId: number;
  try {
    const created = await prisma.idempotencyRecord.create({
      data: {
        userId: params.userId,
        endpoint: params.endpoint,
        idempotencyKey: params.idempotencyKey,
        requestHash,
        state: 'IN_PROGRESS',
        leaseOwnerId,
        leaseExpiresAt,
        lastHeartbeatAt: now,
        expiresAt: leaseExpiresAt,
      },
    });
    lockRecordId = created.id;
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const existing = await prisma.idempotencyRecord.findUnique({ where: keyWhere });
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return {
            statusCode: 409,
            body: {
              success: false,
              data: null,
              message: 'Idempotency-Key đã được sử dụng cho một yêu cầu khác (payload không khớp).',
            } as unknown as T,
            replayed: false,
          };
        }

        if (existing.state === 'COMPLETED' && existing.statusCode && existing.responseBody !== null) {
          return {
            statusCode: existing.statusCode,
            body: existing.responseBody as T,
            replayed: true,
          };
        }

        return {
          statusCode: 409,
          body: {
            success: false,
            data: null,
            message: 'Yêu cầu với Idempotency-Key này đang được xử lý. Vui lòng thử lại sau ít giây.',
          } as unknown as T,
          replayed: false,
          retryAfterSeconds: 1,
        };
      }
    }
    throw err;
  }

  // Heartbeat gia hạn lease trong suốt thời gian request chạy (chỉ cập nhật khi đúng owner & IN_PROGRESS)
  let heartbeatStopped = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  if (typeof prisma.idempotencyRecord?.updateMany === 'function') {
    heartbeatTimer = setInterval(() => {
      if (heartbeatStopped) return;
      const hbNow = new Date();
      prisma.idempotencyRecord
        .updateMany({
          where: {
            id: lockRecordId,
            state: 'IN_PROGRESS',
            leaseOwnerId,
          },
          data: {
            leaseExpiresAt: new Date(hbNow.getTime() + leaseMs),
            lastHeartbeatAt: hbNow,
            expiresAt: new Date(hbNow.getTime() + leaseMs),
          },
        })
        .catch(() => {
          // Heartbeat best-effort; CAS check khi commit sẽ chặn nếu lease đã mất
        });
    }, heartbeatIntervalMs);
    if (typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }
  }

  const releaseOwnedLock = async () => {
    await prisma.idempotencyRecord
      .deleteMany({
        where: {
          id: lockRecordId,
          state: 'IN_PROGRESS',
          leaseOwnerId,
        },
      })
      .catch(() => {});
  };

  try {
    const outcome = await prisma.$transaction(async (tx: any) => {
      const resOutcome = await params.runInTransaction(tx);
      const shouldPersist = resOutcome.persistIdempotency !== false && resOutcome.statusCode < 500;
      if (shouldPersist) {
        const persistedBody = JSON.parse(JSON.stringify(resOutcome.body));
        if (typeof tx.idempotencyRecord?.updateMany === 'function') {
          const casRes = await tx.idempotencyRecord.updateMany({
            where: {
              id: lockRecordId,
              state: 'IN_PROGRESS',
              leaseOwnerId,
            },
            data: {
              state: 'COMPLETED',
              statusCode: resOutcome.statusCode,
              responseBody: persistedBody,
              expiresAt: completedExpiresAt,
              leaseOwnerId: null,
              leaseExpiresAt: null,
              lastHeartbeatAt: new Date(),
            },
          });
          if (!casRes || casRes.count !== 1) {
            const leaseErr: any = new Error(
              'IDEMPOTENCY_LEASE_LOST: Khóa Idempotency đã hết hạn hoặc bị thu hồi trước khi giao dịch hoàn tất.'
            );
            leaseErr.statusCode = 409;
            throw leaseErr;
          }
        } else {
          // Tương thích ngược với mock unit test chỉ cài update()
          await tx.idempotencyRecord.update({
            where: { id: lockRecordId },
            data: {
              state: 'COMPLETED',
              statusCode: resOutcome.statusCode,
              responseBody: persistedBody,
              expiresAt: completedExpiresAt,
              leaseOwnerId: null,
              leaseExpiresAt: null,
              lastHeartbeatAt: new Date(),
            },
          });
        }
      }
      return resOutcome;
    });

    if (outcome.persistIdempotency === false || outcome.statusCode >= 500) {
      await releaseOwnedLock();
    }

    return {
      statusCode: outcome.statusCode,
      body: outcome.body,
      replayed: false,
    };
  } catch (txError) {
    await releaseOwnedLock();
    throw txError;
  } finally {
    heartbeatStopped = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }
}
