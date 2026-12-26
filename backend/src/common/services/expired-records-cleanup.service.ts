// =========================================================================
// DỊCH VỤ DỌN DẸP IDEMPOTENCYRECORD & USERSESSION HẾT HẠN (PROMPT 8/10)
//   - TUYỆT ĐỐI không xóa AuditLog, User, hay session còn hiệu lực
//   - Bảo vệ IdempotencyRecord IN_PROGRESS còn trong grace period
//   - Giữ UserSession đã hết hạn / revoked tối thiểu retentionDays (mặc định 30 ngày)
//   - Mặc định dryRun=true; chỉ xóa khi dryRun=false
// =========================================================================

import { AuditSeverity } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { writeAuditLogSafe } from '../../modules/audit/audit.service';

export interface IdempotencyCleanupOptions {
  dryRun?: boolean;
  limit?: number;
  staleInProgressGraceMinutes?: number;
  now?: Date;
  prismaClient?: any;
  auditCtx?: Record<string, any>;
}

export interface SessionCleanupOptions {
  dryRun?: boolean;
  limit?: number;
  retentionDays?: number;
  now?: Date;
  prismaClient?: any;
  auditCtx?: Record<string, any>;
}

export async function cleanupExpiredIdempotencyRecords(
  options: IdempotencyCleanupOptions = {}
): Promise<{
  dryRun: boolean;
  eligibleCompletedOrFailed: number;
  eligibleStaleInProgress: number;
  deletedCount: number;
}> {
  const dryRun = options.dryRun !== false;
  const limit = Math.max(1, Math.min(5000, Math.floor(options.limit ?? 500)));
  const graceMinutes = Math.max(1, Math.floor(options.staleInProgressGraceMinutes ?? 15));
  const now = options.now ?? new Date();
  const staleCutoff = new Date(now.getTime() - graceMinutes * 60 * 1000);
  const prisma = options.prismaClient ?? defaultPrisma;

  const terminalWhere = {
    state: { in: ['COMPLETED', 'FAILED'] },
    expiresAt: { lte: now },
  };
  const staleInProgressWhere = {
    state: 'IN_PROGRESS',
    expiresAt: { lte: now },
    updatedAt: { lte: staleCutoff },
  };

  const [terminalRows, staleRows] = await Promise.all([
    prisma.idempotencyRecord.findMany({
      where: terminalWhere,
      select: { id: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
    }),
    prisma.idempotencyRecord.findMany({
      where: staleInProgressWhere,
      select: { id: true },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    }),
  ]);

  let deletedCount = 0;
  if (!dryRun) {
    const ids = Array.from(
      new Set([...terminalRows.map((r: any) => r.id), ...staleRows.map((r: any) => r.id)])
    ).slice(0, limit);
    if (ids.length > 0) {
      const res = await prisma.idempotencyRecord.deleteMany({
        where: {
          id: { in: ids },
          OR: [terminalWhere, staleInProgressWhere],
        },
      });
      deletedCount = res?.count || 0;
    }
    if (options.auditCtx) {
      await writeAuditLogSafe({
        ...options.auditCtx,
        action: 'IDEMPOTENCY_CLEANUP_RUN',
        entityType: 'IdempotencyRecord',
        severity: AuditSeverity.INFO,
        afterData: {
          eligibleCompletedOrFailed: terminalRows.length,
          eligibleStaleInProgress: staleRows.length,
          deletedCount,
        },
      });
    }
  }

  return {
    dryRun,
    eligibleCompletedOrFailed: terminalRows.length,
    eligibleStaleInProgress: staleRows.length,
    deletedCount,
  };
}

export async function cleanupExpiredUserSessions(
  options: SessionCleanupOptions = {}
): Promise<{
  dryRun: boolean;
  retentionCutoffIso: string;
  eligibleCount: number;
  deletedCount: number;
}> {
  const dryRun = options.dryRun !== false;
  const limit = Math.max(1, Math.min(5000, Math.floor(options.limit ?? 500)));
  const retentionDays = Math.max(1, Math.floor(options.retentionDays ?? 30));
  const now = options.now ?? new Date();
  const retentionCutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const prisma = options.prismaClient ?? defaultPrisma;

  const purgeWhere = {
    OR: [
      { expiresAt: { lte: retentionCutoff } },
      { revokedAt: { not: null, lte: retentionCutoff } },
    ],
  };

  const candidates = await prisma.userSession.findMany({
    where: purgeWhere,
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });

  let deletedCount = 0;
  if (!dryRun && candidates.length > 0) {
    const ids = candidates.map((s: any) => s.id);
    const res = await prisma.userSession.deleteMany({
      where: {
        id: { in: ids },
        ...purgeWhere,
      },
    });
    deletedCount = res?.count || 0;
    if (options.auditCtx) {
      await writeAuditLogSafe({
        ...options.auditCtx,
        action: 'USER_SESSION_CLEANUP_RUN',
        entityType: 'UserSession',
        severity: AuditSeverity.INFO,
        afterData: {
          retentionDays,
          retentionCutoffIso: retentionCutoff.toISOString(),
          eligibleCount: candidates.length,
          deletedCount,
        },
      });
    }
  }

  return {
    dryRun,
    retentionCutoffIso: retentionCutoff.toISOString(),
    eligibleCount: candidates.length,
    deletedCount,
  };
}
