// =========================================================================
// CLI SCHEDULED JOB: PREVENTIVE MAINTENANCE DUE RUNS (PROMPT 6/7)
// Gọi trực tiếp generateDueRunsForPlans() hiện có, không nhân bản logic.
// Audit attribution rõ ràng cho SYSTEM JOB (actorUserId = null, userAgent = system-job/...).
// KHÔNG log DATABASE_URL, password, token hoặc secret.
// =========================================================================

import crypto from 'crypto';
import prisma from '../database/prisma';
import { sanitizeForLog } from '../common/middleware/error-handler';
import { generateDueRunsForPlans, type GenerateDueRunsResult } from '../modules/maintenance/maintenance.scheduler';

export interface MaintenanceJobCliOptions {
  asOf?: Date;
  planId?: number;
}

export function parseMaintenanceJobArgs(argv: string[]): MaintenanceJobCliOptions {
  const opts: MaintenanceJobCliOptions = {};
  for (const arg of argv) {
    if (arg.startsWith('--as-of=')) {
      const raw = arg.slice('--as-of='.length).trim();
      const dt = new Date(raw);
      if (Number.isNaN(dt.getTime())) {
        throw new Error(`Invalid --as-of timestamp: ${sanitizeForLog(raw)}`);
      }
      opts.asOf = dt;
    } else if (arg.startsWith('--plan-id=')) {
      const raw = arg.slice('--plan-id='.length).trim();
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) {
        throw new Error(`Invalid --plan-id value: ${sanitizeForLog(raw)}`);
      }
      opts.planId = id;
    }
  }
  return opts;
}

export function buildSystemJobAuditContext(jobName: string) {
  return {
    actorUserId: null,
    actorRole: null,
    actorDepartment: null,
    requestId: `job:${jobName}:${crypto.randomUUID()}`,
    ipAddress: null,
    userAgent: `system-job/${jobName}`,
  };
}

export async function runMaintenanceDueRunsJob(
  prismaClient: any = prisma,
  options: MaintenanceJobCliOptions = {}
): Promise<GenerateDueRunsResult> {
  const auditCtx = buildSystemJobAuditContext('maintenance-due-runs');
  return generateDueRunsForPlans(prismaClient, {
    now: options.asOf ?? new Date(),
    planId: options.planId,
    actorUserId: null,
    auditCtx,
  });
}

async function runCli(): Promise<void> {
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[job:maintenance] Received ${signal}, disconnecting Prisma cleanly...`);
    try {
      await prisma.$disconnect();
    } catch {
      // ignore disconnect error during shutdown
    }
    process.exit(130);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    const options = parseMaintenanceJobArgs(process.argv.slice(2));
    const startedAt = Date.now();
    const result = await runMaintenanceDueRunsJob(prisma, options);
    const durationMs = Date.now() - startedAt;
    console.log(
      JSON.stringify({
        job: 'maintenance-due-runs',
        status: 'SUCCESS',
        durationMs,
        scannedPlans: result.scannedPlans,
        createdRuns: result.createdRuns,
        createdWorkOrders: result.createdWorkOrders,
        skippedDuplicates: result.skippedDuplicates,
      })
    );
    await prisma.$disconnect();
    process.exit(0);
  } catch (err: any) {
    console.error(
      JSON.stringify({
        job: 'maintenance-due-runs',
        status: 'FAILED',
        error: sanitizeForLog(String(err?.message || 'Unexpected job error')),
      })
    );
    try {
      await prisma.$disconnect();
    } catch {
      // ignore
    }
    process.exit(1);
  }
}

if (require.main === module) {
  void runCli();
}
