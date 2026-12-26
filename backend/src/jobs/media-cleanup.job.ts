// =========================================================================
// CLI SCHEDULED JOB: MEDIA ORPHAN CLEANUP (Prompt 8/10)
//   - Dry-run là MẶC ĐỊNH.
//   - --apply bắt buộc có ALLOW_MEDIA_CLEANUP_DELETE=true (fail-closed exit 1).
//   - Không log secrets / credentials.
// =========================================================================

import crypto from 'crypto';
import prisma from '../database/prisma';
import { reconcileOrphanedMediaAssets } from '../modules/media/media-cleanup.service';

export function parseMediaCleanupArgs(argv: string[]) {
  const apply = argv.includes('--apply');
  const readNum = (flag: string, fallback: number) => {
    const idx = argv.indexOf(flag);
    if (idx === -1 || !argv[idx + 1]) return fallback;
    const n = Number(argv[idx + 1]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    dryRun: !apply,
    ttlHours: readNum('--ttl-hours', 24),
    limit: readNum('--limit', 100),
  };
}

export async function runMediaCleanupJob(options: {
  dryRun?: boolean;
  ttlHours?: number;
  limit?: number;
  prismaClient?: any;
  destroyFn?: any;
}) {
  const dryRun = options.dryRun !== false;
  if (!dryRun && !options.destroyFn && process.env.ALLOW_MEDIA_CLEANUP_DELETE !== 'true') {
    throw new Error('MEDIA_CLEANUP_SAFETY_LOCK: --apply yêu cầu biến môi trường ALLOW_MEDIA_CLEANUP_DELETE=true.');
  }
  const requestId = `job:media-cleanup:${crypto.randomUUID()}`;
  const auditCtx = {
    actorUserId: null,
    actorRole: null,
    userAgent: 'system-job/media-cleanup',
    requestId,
  };
  return reconcileOrphanedMediaAssets({
    dryRun,
    ttlHours: options.ttlHours,
    limit: options.limit,
    prismaClient: options.prismaClient ?? prisma,
    destroyFn: options.destroyFn,
    auditCtx,
  });
}

async function main() {
  const args = parseMediaCleanupArgs(process.argv.slice(2));
  let shuttingDown = false;
  const onSignal = (sig: string) => {
    if (!shuttingDown) {
      shuttingDown = true;
      console.error(JSON.stringify({ job: 'media-cleanup', event: 'signal', sig }));
    }
  };
  process.once('SIGINT', () => onSignal('SIGINT'));
  process.once('SIGTERM', () => onSignal('SIGTERM'));

  try {
    const result = await runMediaCleanupJob(args);
    console.log(JSON.stringify({ job: 'media-cleanup', status: 'ok', ...result }));
  } catch (err: any) {
    console.error(JSON.stringify({ job: 'media-cleanup', status: 'error', message: String(err?.message || err) }));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module) {
  void main();
}
