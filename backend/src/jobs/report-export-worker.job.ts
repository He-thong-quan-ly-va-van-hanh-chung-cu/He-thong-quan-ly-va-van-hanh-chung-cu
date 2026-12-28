// =========================================================================
// CLI WORKER: PROCESS PENDING ASYNC REPORT EXPORT JOBS (Prompt 10/10)
//   Usage: npm run job:export-worker -- --max-batch 10 --timeout-ms 30000
// =========================================================================

import prisma from '../database/prisma';
import { runExportWorkerBatch } from '../modules/reports/reports.export.worker';

function readNum(argv: string[], flag: string, fallback: number): number {
  const idx = argv.indexOf(flag);
  if (idx === -1 || !argv[idx + 1]) return fallback;
  const n = Number(argv[idx + 1]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function main() {
  const argv = process.argv.slice(2);
  const maxBatch = readNum(argv, '--max-batch', 5);
  const timeoutMs = readNum(argv, '--timeout-ms', 30_000);
  const leaseMs = readNum(argv, '--lease-ms', 60_000);

  try {
    const summary = await runExportWorkerBatch({
      prismaClient: prisma,
      maxBatch,
      timeoutMs,
      leaseMs,
    });
    console.log(JSON.stringify({ job: 'report-export-worker', status: 'ok', ...summary }));
  } catch (err: any) {
    console.error(
      JSON.stringify({ job: 'report-export-worker', status: 'error', message: String(err?.message || err) })
    );
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module) {
  void main();
}
