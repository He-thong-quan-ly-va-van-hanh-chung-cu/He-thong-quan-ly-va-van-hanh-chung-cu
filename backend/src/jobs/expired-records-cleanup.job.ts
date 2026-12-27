// =========================================================================
// CLI SCHEDULED JOB: EXPIRED IDEMPOTENCY & USERSESSION CLEANUP (Prompt 8/10)
//   - Dry-run là MẶC ĐỊNH.
//   - --apply bắt buộc có ALLOW_EXPIRED_RECORDS_CLEANUP=true (fail-closed exit 1).
//   - Không bao giờ xóa AuditLog, User hoặc session còn hiệu lực.
// =========================================================================

import crypto from 'crypto';
import prisma from '../database/prisma';
import {
  cleanupExpiredIdempotencyRecords,
  cleanupExpiredReportExportJobs,
  cleanupExpiredUserSessions,
} from '../common/services/expired-records-cleanup.service';

export function parseExpiredCleanupArgs(argv: string[]) {
  const apply = argv.includes('--apply');
  const readNum = (flag: string, fallback: number) => {
    const idx = argv.indexOf(flag);
    if (idx === -1 || !argv[idx + 1]) return fallback;
    const n = Number(argv[idx + 1]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    dryRun: !apply,
    limit: readNum('--limit', 500),
    retentionDays: readNum('--retention-days', 30),
    staleInProgressGraceMinutes: readNum('--grace-minutes', 15),
  };
}

export async function runExpiredRecordsCleanupJob(options: {
  dryRun?: boolean;
  limit?: number;
  retentionDays?: number;
  staleInProgressGraceMinutes?: number;
  prismaClient?: any;
}) {
  const dryRun = options.dryRun !== false;
  if (!dryRun && process.env.ALLOW_EXPIRED_RECORDS_CLEANUP !== 'true') {
    throw new Error(
      'EXPIRED_CLEANUP_SAFETY_LOCK: --apply yêu cầu biến môi trường ALLOW_EXPIRED_RECORDS_CLEANUP=true.'
    );
  }
  const requestId = `job:expired-records-cleanup:${crypto.randomUUID()}`;
  const auditCtx = {
    actorUserId: null,
    actorRole: null,
    userAgent: 'system-job/expired-records-cleanup',
    requestId,
  };
  const client = options.prismaClient ?? prisma;
  const [idempotency, sessions, reportExportJobs] = await Promise.all([
    cleanupExpiredIdempotencyRecords({
      dryRun,
      limit: options.limit,
      staleInProgressGraceMinutes: options.staleInProgressGraceMinutes,
      prismaClient: client,
      auditCtx,
    }),
    cleanupExpiredUserSessions({
      dryRun,
      limit: options.limit,
      retentionDays: options.retentionDays,
      prismaClient: client,
      auditCtx,
    }),
    cleanupExpiredReportExportJobs({
      dryRun,
      limit: options.limit,
      prismaClient: client,
      auditCtx,
    }),
  ]);
  return { dryRun, idempotency, sessions, reportExportJobs };
}

async function main() {
  const args = parseExpiredCleanupArgs(process.argv.slice(2));
  process.once('SIGINT', () => console.error(JSON.stringify({ job: 'expired-records-cleanup', event: 'SIGINT' })));
  process.once('SIGTERM', () => console.error(JSON.stringify({ job: 'expired-records-cleanup', event: 'SIGTERM' })));

  try {
    const result = await runExpiredRecordsCleanupJob(args);
    console.log(JSON.stringify({ job: 'expired-records-cleanup', status: 'ok', ...result }));
  } catch (err: any) {
    console.error(
      JSON.stringify({ job: 'expired-records-cleanup', status: 'error', message: String(err?.message || err) })
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module) {
  void main();
}
