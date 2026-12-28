// =========================================================================
// CLI SCHEDULED JOB: CONTRACT EXPIRY REMINDERS (PROMPT 6/7)
// Gọi trực tiếp dispatchContractExpiryReminders() hiện có, không nhân bản logic.
// Audit attribution rõ ràng cho SYSTEM JOB (actorUserId = null, userAgent = system-job/...).
// KHÔNG log DATABASE_URL, password, token hoặc secret.
// =========================================================================

import crypto from 'crypto';
import prisma from '../database/prisma';
import { sanitizeForLog } from '../common/middleware/error-handler';
import { dispatchContractExpiryReminders } from '../modules/contracts/contracts.reminders.service';

export interface ContractRemindersJobCliOptions {
  asOf?: Date;
}

export function parseContractRemindersJobArgs(argv: string[]): ContractRemindersJobCliOptions {
  const opts: ContractRemindersJobCliOptions = {};
  for (const arg of argv) {
    if (arg.startsWith('--as-of=')) {
      const raw = arg.slice('--as-of='.length).trim();
      const dt = new Date(raw);
      if (Number.isNaN(dt.getTime())) {
        throw new Error(`Invalid --as-of timestamp: ${sanitizeForLog(raw)}`);
      }
      opts.asOf = dt;
    }
  }
  return opts;
}

export function buildContractJobAuditContext() {
  return {
    actorUserId: null,
    actorRole: null,
    actorDepartment: null,
    requestId: `job:contract-expiry-reminders:${crypto.randomUUID()}`,
    ipAddress: null,
    userAgent: 'system-job/contract-expiry-reminders',
  };
}

export async function runContractExpiryRemindersJob(
  prismaClient: any = prisma,
  options: ContractRemindersJobCliOptions = {}
) {
  const auditCtx = buildContractJobAuditContext();
  return dispatchContractExpiryReminders(prismaClient, {
    now: options.asOf ?? new Date(),
    actorUserId: null,
    auditCtx,
  });
}

async function runCli(): Promise<void> {
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[job:contract-reminders] Received ${signal}, disconnecting Prisma cleanly...`);
    try {
      await prisma.$disconnect();
    } catch {
      // ignore
    }
    process.exit(130);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    const options = parseContractRemindersJobArgs(process.argv.slice(2));
    const startedAt = Date.now();
    const result = await runContractExpiryRemindersJob(prisma, options);
    const durationMs = Date.now() - startedAt;
    console.log(
      JSON.stringify({
        job: 'contract-expiry-reminders',
        status: 'SUCCESS',
        durationMs,
        scanned: result.scanned,
        dispatched: result.dispatched,
        skippedDuplicates: result.skippedDuplicates,
        markedExpired: result.markedExpired,
      })
    );
    await prisma.$disconnect();
    process.exit(0);
  } catch (err: any) {
    console.error(
      JSON.stringify({
        job: 'contract-expiry-reminders',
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
