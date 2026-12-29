// =========================================================================
// REAL ASYNC REPORT EXPORT WORKER (PROMPT 10/10)
//   - Atomic job claim via SELECT ... FOR UPDATE SKIP LOCKED (multi-worker safe)
//   - Lease owner + expiration + retry policy with exponential backoff
//   - Live RBAC permission re-verification before generating payload
//   - Timeout protection + owner-guarded CAS completion (COMPLETED / FAILED)
//   - AuditLog emitted for COMPLETED / FAILED without leaking payload bytes
// =========================================================================

import crypto from 'crypto';
import zlib from 'zlib';
import { AuditSeverity, Prisma, ReportExportJobStatus, Role } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { writeAuditLogSafe } from '../audit/audit.service';
import { resolveEffectivePermissions } from '../rbac/rbac.service';
import { buildSafeCsvBuffer, ExportMetadata } from './export-csv';
import { buildSafeXlsxBuffer } from './export-xlsx';
import {
  ExportFormat,
  hasExportPermission,
  loadReportExportDataset,
} from './reports.export.service';
import { ReportType, VALID_REPORT_TYPES, validateReportFilters } from './reports.validator';

export interface ClaimedExportJob {
  id: number;
  jobCode: string;
  reportType: string;
  format: string;
  filters: Record<string, unknown>;
  requestedById: number;
  attemptCount: number;
  maxAttempts: number;
  snapshotAt: Date;
  expiresAt: Date;
  fileName: string | null;
  contentType: string | null;
  leaseOwnerId: string;
}

export interface ProcessExportJobOptions {
  prismaClient?: any;
  workerId?: string;
  leaseMs?: number;
  timeoutMs?: number;
  maxBatch?: number;
  now?: Date;
  /** Optional hook for deterministic PG16 lease-loss concurrency tests. */
  onAfterClaim?: (job: ClaimedExportJob) => Promise<void>;
  /** Optional hook invoked right before failJob attempts its CAS transition. */
  onBeforeFailJob?: (job: ClaimedExportJob, err: unknown) => Promise<void>;
}

export interface ProcessExportResult {
  claimed: boolean;
  jobId?: number;
  jobCode?: string;
  finalStatus?: ReportExportJobStatus;
  rowCount?: number;
  truncated?: boolean;
  leaseLost?: boolean;
  error?: string;
}

export interface ReapExportJobsResult {
  expiredCount: number;
  failedStaleRunningCount: number;
  failedExhaustedPendingCount: number;
}

const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;

function computeRetryDelayMs(attemptCount: number): number {
  const baseMs = 30_000;
  return Math.min(30 * 60_000, baseMs * Math.pow(2, Math.max(0, attemptCount - 1)));
}

/**
 * Multi-worker-safe reaper using FOR UPDATE SKIP LOCKED + CAS updateMany.
 * Handles:
 *   1. Expired jobs (expiresAt <= now) -> EXPIRED (clears lease & payloadBytes)
 *   2. Stale RUNNING jobs that reached maxAttempts -> FAILED (prevents stuck RUNNING forever)
 *   3. Exhausted PENDING jobs (attemptCount >= maxAttempts) -> FAILED (prevents infinite retries)
 * Emits AuditLog ONLY when the CAS update succeeds (count === 1).
 */
export async function reapStaleAndExpiredExportJobs(
  opts: Pick<ProcessExportJobOptions, 'prismaClient' | 'now'> & { limit?: number } = {}
): Promise<ReapExportJobsResult> {
  const prisma = opts.prismaClient ?? defaultPrisma;
  const now = opts.now ?? new Date();
  const limit = Math.max(1, Math.min(200, Math.floor(opts.limit ?? 50)));

  let expiredCount = 0;
  let failedStaleRunningCount = 0;
  let failedExhaustedPendingCount = 0;

  // 1. Reap expired jobs
  const expiredJobs: Array<{
    id: number;
    jobCode: string;
    reportType: string;
    format: string;
    status: ReportExportJobStatus;
    requestedById: number;
    attemptCount: number;
    maxAttempts: number;
  }> = await prisma.$transaction(async (tx: any) => {
    const rows: any[] = await tx.$queryRaw(Prisma.sql`
      SELECT "id", "jobCode", "reportType", "format", "status"::text AS "status",
             "requestedById", "attemptCount", "maxAttempts"
      FROM "ReportExportJob"
      WHERE "expiresAt" <= ${now}
        AND "status" IN ('PENDING', 'RUNNING', 'COMPLETED')
      ORDER BY "expiresAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    `);
    const transitioned: any[] = [];
    for (const r of rows || []) {
      const id = Number(r.id);
      const cas = await tx.reportExportJob.updateMany({
        where: {
          id,
          status: r.status as ReportExportJobStatus,
          expiresAt: { lte: now },
        },
        data: {
          status: ReportExportJobStatus.EXPIRED,
          payloadBytes: null,
          leaseOwnerId: null,
          leaseExpiresAt: null,
          nextRetryAt: null,
          errorMessage:
            r.status === ReportExportJobStatus.COMPLETED
              ? null
              : 'JOB_EXPIRED: Tác vụ xuất báo cáo đã hết hạn trước khi hoàn tất.',
        },
      });
      if (cas?.count === 1) transitioned.push(r);
    }
    return transitioned;
  });

  for (const job of expiredJobs) {
    expiredCount += 1;
    await writeAuditLogSafe({
      actorUserId: job.requestedById,
      requestId: `export-reaper:${job.jobCode}`,
      userAgent: 'system-job/report-export-reaper',
      action: 'REPORT_EXPORT_JOB_EXPIRED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.INFO,
      beforeData: { status: job.status },
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        status: ReportExportJobStatus.EXPIRED,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
      },
    });
  }

  // 2. Reap stale RUNNING jobs at final attempt (attemptCount >= maxAttempts)
  const staleRunningJobs: Array<{
    id: number;
    jobCode: string;
    reportType: string;
    format: string;
    requestedById: number;
    attemptCount: number;
    maxAttempts: number;
    leaseOwnerId: string | null;
  }> = await prisma.$transaction(async (tx: any) => {
    const rows: any[] = await tx.$queryRaw(Prisma.sql`
      SELECT "id", "jobCode", "reportType", "format",
             "requestedById", "attemptCount", "maxAttempts", "leaseOwnerId"
      FROM "ReportExportJob"
      WHERE "status" = 'RUNNING'
        AND "expiresAt" > ${now}
        AND "attemptCount" >= "maxAttempts"
        AND "leaseExpiresAt" IS NOT NULL
        AND "leaseExpiresAt" <= ${now}
      ORDER BY "leaseExpiresAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    `);
    const transitioned: any[] = [];
    for (const r of rows || []) {
      const id = Number(r.id);
      const cas = await tx.reportExportJob.updateMany({
        where: {
          id,
          status: ReportExportJobStatus.RUNNING,
          leaseOwnerId: r.leaseOwnerId ?? null,
          leaseExpiresAt: { lte: now },
        },
        data: {
          status: ReportExportJobStatus.FAILED,
          leaseOwnerId: null,
          leaseExpiresAt: null,
          nextRetryAt: null,
          errorMessage: 'LEASE_EXPIRED_MAX_ATTEMPTS: Worker mất lease ở lần thử cuối cùng.',
        },
      });
      if (cas?.count === 1) transitioned.push(r);
    }
    return transitioned;
  });

  for (const job of staleRunningJobs) {
    failedStaleRunningCount += 1;
    await writeAuditLogSafe({
      actorUserId: job.requestedById,
      requestId: `export-reaper:${job.jobCode}`,
      userAgent: 'system-job/report-export-reaper',
      action: 'REPORT_EXPORT_JOB_FAILED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.CRITICAL,
      beforeData: { status: ReportExportJobStatus.RUNNING },
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        status: ReportExportJobStatus.FAILED,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        errorMessage: 'LEASE_EXPIRED_MAX_ATTEMPTS',
      },
    });
  }

  // 3. Reap exhausted PENDING jobs (attemptCount >= maxAttempts)
  const exhaustedPendingJobs: Array<{
    id: number;
    jobCode: string;
    reportType: string;
    format: string;
    requestedById: number;
    attemptCount: number;
    maxAttempts: number;
  }> = await prisma.$transaction(async (tx: any) => {
    const rows: any[] = await tx.$queryRaw(Prisma.sql`
      SELECT "id", "jobCode", "reportType", "format",
             "requestedById", "attemptCount", "maxAttempts"
      FROM "ReportExportJob"
      WHERE "status" = 'PENDING'
        AND "expiresAt" > ${now}
        AND "attemptCount" >= "maxAttempts"
      ORDER BY "createdAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    `);
    const transitioned: any[] = [];
    for (const r of rows || []) {
      const id = Number(r.id);
      const cas = await tx.reportExportJob.updateMany({
        where: {
          id,
          status: ReportExportJobStatus.PENDING,
          attemptCount: { gte: Number(r.maxAttempts) },
        },
        data: {
          status: ReportExportJobStatus.FAILED,
          leaseOwnerId: null,
          leaseExpiresAt: null,
          nextRetryAt: null,
          errorMessage: 'MAX_ATTEMPTS_EXCEEDED: Đã hết số lần thử lại.',
        },
      });
      if (cas?.count === 1) transitioned.push(r);
    }
    return transitioned;
  });

  for (const job of exhaustedPendingJobs) {
    failedExhaustedPendingCount += 1;
    await writeAuditLogSafe({
      actorUserId: job.requestedById,
      requestId: `export-reaper:${job.jobCode}`,
      userAgent: 'system-job/report-export-reaper',
      action: 'REPORT_EXPORT_JOB_FAILED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.CRITICAL,
      beforeData: { status: ReportExportJobStatus.PENDING },
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        status: ReportExportJobStatus.FAILED,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        errorMessage: 'MAX_ATTEMPTS_EXCEEDED',
      },
    });
  }

  return {
    expiredCount,
    failedStaleRunningCount,
    failedExhaustedPendingCount,
  };
}

/**
 * Atomically claim the next eligible PENDING (or stale-leased RUNNING) ReportExportJob.
 */
export async function claimNextExportJob(
  opts: ProcessExportJobOptions = {}
): Promise<ClaimedExportJob | null> {
  const prisma = opts.prismaClient ?? defaultPrisma;
  const workerId = opts.workerId || `export-worker:${crypto.randomUUID()}`;
  const leaseMs = Math.max(1000, Math.floor(opts.leaseMs ?? DEFAULT_LEASE_MS));
  const now = opts.now ?? new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseMs);

  // Reap expired & max-attempt-exhausted jobs atomically before claiming next runnable job
  await reapStaleAndExpiredExportJobs({ prismaClient: prisma, now });

  return prisma.$transaction(async (tx: any) => {
    const rows: any[] = await tx.$queryRaw(Prisma.sql`
      SELECT "id"
      FROM "ReportExportJob"
      WHERE "expiresAt" > ${now}
        AND "attemptCount" < "maxAttempts"
        AND (
          ("status" = 'PENDING' AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= ${now}))
          OR ("status" = 'RUNNING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= ${now})
        )
      ORDER BY "createdAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    `);

    if (!rows || rows.length === 0) return null;
    const jobId = Number(rows[0].id);

    const updated = await tx.reportExportJob.update({
      where: { id: jobId },
      data: {
        status: ReportExportJobStatus.RUNNING,
        leaseOwnerId: workerId,
        leaseExpiresAt,
        startedAt: now,
        attemptCount: { increment: 1 },
        errorMessage: null,
      },
      select: {
        id: true,
        jobCode: true,
        reportType: true,
        format: true,
        filters: true,
        requestedById: true,
        attemptCount: true,
        maxAttempts: true,
        snapshotAt: true,
        expiresAt: true,
        fileName: true,
        contentType: true,
        leaseOwnerId: true,
      },
    });

    return updated as ClaimedExportJob;
  });
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`EXPORT_TIMEOUT: Tác vụ vượt quá ${timeoutMs}ms`)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Claim and process a single ReportExportJob with full permission recheck, CAS & retry policy.
 */
export async function processNextReportExportJob(
  opts: ProcessExportJobOptions = {}
): Promise<ProcessExportResult> {
  const prisma = opts.prismaClient ?? defaultPrisma;
  const workerId = opts.workerId || `export-worker:${crypto.randomUUID()}`;
  const timeoutMs = Math.max(500, Math.floor(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const now = opts.now ?? new Date();

  const job = await claimNextExportJob({ ...opts, workerId, now });
  if (!job) return { claimed: false };

  if (opts.onAfterClaim) {
    await opts.onAfterClaim(job);
  }

  const auditBase = {
    actorUserId: job.requestedById,
    requestId: `export-worker:${job.jobCode}`,
    userAgent: 'system-job/report-export-worker',
  };

  const failJob = async (rawErr: unknown, forcePermanent = false): Promise<ProcessExportResult> => {
    if (opts.onBeforeFailJob) {
      await opts.onBeforeFailJob(job, rawErr);
    }
    const safeMsg = sanitizeForLog(String((rawErr as any)?.message || rawErr || 'Unknown export error')).slice(0, 400);
    const shouldRetry = !forcePermanent && job.attemptCount < job.maxAttempts;
    const nextStatus = shouldRetry ? ReportExportJobStatus.PENDING : ReportExportJobStatus.FAILED;
    const nextRetryAt = shouldRetry ? new Date(Date.now() + computeRetryDelayMs(job.attemptCount)) : null;

    const casFail = await prisma.reportExportJob.updateMany({
      where: {
        id: job.id,
        status: ReportExportJobStatus.RUNNING,
        leaseOwnerId: workerId,
      },
      data: {
        status: nextStatus,
        leaseOwnerId: null,
        leaseExpiresAt: null,
        nextRetryAt,
        errorMessage: safeMsg,
      },
    });

    // CRITICAL: NEVER emit RETRY/FAILED AuditLog if another worker already reclaimed or completed this job!
    if (!casFail || casFail.count !== 1) {
      return {
        claimed: true,
        jobId: job.id,
        jobCode: job.jobCode,
        finalStatus: ReportExportJobStatus.RUNNING,
        leaseLost: true,
        error: 'LEASE_LOST',
      };
    }

    await writeAuditLogSafe({
      ...auditBase,
      action: shouldRetry ? 'REPORT_EXPORT_JOB_RETRY_SCHEDULED' : 'REPORT_EXPORT_JOB_FAILED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: shouldRetry ? AuditSeverity.WARNING : AuditSeverity.CRITICAL,
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        attemptCount: job.attemptCount,
        maxAttempts: job.maxAttempts,
        status: nextStatus,
        errorMessage: safeMsg,
      },
    });

    return {
      claimed: true,
      jobId: job.id,
      jobCode: job.jobCode,
      finalStatus: nextStatus,
      error: safeMsg,
    };
  };

  try {
    if (!VALID_REPORT_TYPES.has(job.reportType)) {
      return await failJob(new Error(`INVALID_REPORT_TYPE: ${job.reportType}`), true);
    }
    if (job.format !== 'csv' && job.format !== 'xlsx') {
      return await failJob(new Error(`INVALID_FORMAT: ${job.format}`), true);
    }

    // Re-verify live user status & permissions from PostgreSQL
    const dbUser = await prisma.user.findUnique({
      where: { id: job.requestedById },
      select: {
        id: true,
        role: true,
        department: true,
        roomId: true,
        username: true,
        fullName: true,
        isActive: true,
        isApproved: true,
      },
    });
    if (!dbUser || !dbUser.isActive || (dbUser.role === Role.RESIDENT && !dbUser.isApproved)) {
      return await failJob(new Error('PERMISSION_DENIED: Tài khoản yêu cầu không còn hoạt động.'), true);
    }
    const { effectivePermissions } = await resolveEffectivePermissions(
      dbUser.id,
      dbUser.role,
      dbUser.department,
      prisma
    );
    const liveUser = {
      id: dbUser.id,
      role: dbUser.role,
      department: dbUser.department,
      roomId: dbUser.roomId,
      username: dbUser.username,
      fullName: dbUser.fullName,
      permissions: effectivePermissions,
    } as Express.Request['user'];

    if (!hasExportPermission(liveUser, job.reportType as ReportType)) {
      return await failJob(new Error('PERMISSION_REVOKED: Quyền xuất báo cáo đã bị thu hồi.'), true);
    }

    const rawFilters = job.filters && typeof job.filters === 'object' && !Array.isArray(job.filters) ? job.filters : {};
    const sanitizedFilters = Object.fromEntries(
      Object.entries(rawFilters).filter(([, v]) => v !== null && v !== undefined)
    );
    const parsed = validateReportFilters(sanitizedFilters);
    if (!parsed.isValid) {
      return await failJob(new Error(`INVALID_FILTERS: ${parsed.errors.join(' ')}`), true);
    }

    const dataset = await withTimeout(
      loadReportExportDataset(job.reportType as ReportType, parsed.data, liveUser, prisma),
      timeoutMs
    );
    const capturedSnapshotAt = dataset.snapshotAt;

    const metadata: ExportMetadata = {
      reportType: job.reportType,
      snapshotAt: capturedSnapshotAt.toISOString(),
      timezone: dataset.timezone,
      filters: job.filters || {},
      rowCount: dataset.rows.length,
    };

    const rawBuf =
      (job.format as ExportFormat) === 'xlsx'
        ? buildSafeXlsxBuffer({ columns: dataset.columns, rows: dataset.rows, metadata })
        : buildSafeCsvBuffer({ columns: dataset.columns, rows: dataset.rows, metadata });
    const compressed = zlib.gzipSync(rawBuf);

    // Owner-guarded CAS completion: atomically record captured REPEATABLE READ snapshotAt
    const casRes = await prisma.reportExportJob.updateMany({
      where: {
        id: job.id,
        status: ReportExportJobStatus.RUNNING,
        leaseOwnerId: workerId,
      },
      data: {
        status: ReportExportJobStatus.COMPLETED,
        rowCount: dataset.rows.length,
        payloadBytes: compressed,
        snapshotAt: capturedSnapshotAt,
        completedAt: new Date(),
        leaseOwnerId: null,
        leaseExpiresAt: null,
        nextRetryAt: null,
        errorMessage: null,
      },
    });

    if (!casRes || casRes.count !== 1) {
      return {
        claimed: true,
        jobId: job.id,
        jobCode: job.jobCode,
        finalStatus: ReportExportJobStatus.RUNNING,
        leaseLost: true,
        error: 'LEASE_LOST',
      };
    }

    await writeAuditLogSafe({
      ...auditBase,
      action: 'REPORT_EXPORT_JOB_COMPLETED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.INFO,
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        exportedRowCount: dataset.rows.length,
        truncated: dataset.truncated,
        compressedBytes: compressed.length,
        snapshotAt: capturedSnapshotAt.toISOString(),
      },
    });

    return {
      claimed: true,
      jobId: job.id,
      jobCode: job.jobCode,
      finalStatus: ReportExportJobStatus.COMPLETED,
      rowCount: dataset.rows.length,
      truncated: dataset.truncated,
    };
  } catch (err) {
    return await failJob(err, false);
  }
}

export async function runExportWorkerBatch(opts: ProcessExportJobOptions = {}) {
  const maxBatch = Math.max(1, Math.min(50, Math.floor(opts.maxBatch ?? 5)));
  const results: ProcessExportResult[] = [];
  for (let i = 0; i < maxBatch; i++) {
    const res = await processNextReportExportJob(opts);
    if (!res.claimed) break;
    results.push(res);
  }
  return {
    processedCount: results.length,
    completedCount: results.filter((r) => r.finalStatus === ReportExportJobStatus.COMPLETED).length,
    failedCount: results.filter((r) => r.finalStatus === ReportExportJobStatus.FAILED).length,
    retriedCount: results.filter((r) => r.finalStatus === ReportExportJobStatus.PENDING).length,
    results,
  };
}
