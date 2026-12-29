// =========================================================================
// SHARED REPORT SNAPSHOT TRANSACTION HELPER (P1-04)
//   - Chạy toàn bộ truy vấn của 1 báo cáo/export trên CÙNG 1 PostgreSQL
//     transaction với isolation level REPEATABLE READ
//   - Tránh nested transaction khi đã ở bên trong interactive tx
//   - Ghi nhận chính xác snapshotAt TẠI THỜI ĐIỂM PostgreSQL đóng băng MVCC snapshot
// =========================================================================

import { Prisma } from '@prisma/client';

export interface ReportSnapshotContext<TClient = any> {
  tx: TClient;
  snapshotAt: Date;
}

export interface WithReportSnapshotOptions {
  /** Reuse caller-provided snapshotAt when already inside a REPEATABLE READ transaction. */
  existingSnapshotAt?: Date;
  /** Optional test hook invoked immediately after snapshot is frozen (inside REPEATABLE READ tx). */
  onSnapshotEstablished?: (ctx: ReportSnapshotContext) => Promise<void>;
}

async function capturePgSnapshotTimestamp(tx: any): Promise<Date> {
  if (typeof tx?.$queryRaw === 'function') {
    const rows = await tx.$queryRaw<Array<{ xidSnap?: string; snapshotAt?: Date | string }>>`
      SELECT pg_current_snapshot()::text AS "xidSnap", clock_timestamp() AS "snapshotAt"
    `;
    const raw = Array.isArray(rows) ? rows[0]?.snapshotAt : undefined;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return raw;
    }
    if (typeof raw === 'string') {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return new Date();
}

/**
 * Thực thi hàm tạo báo cáo/export trong một snapshot transaction REPEATABLE READ thống nhất.
 * - Nếu `db` là root PrismaClient (có `$transaction`): mở 1 transaction REPEATABLE READ mới,
 *   gọi `pg_current_snapshot()` + `clock_timestamp()` làm câu lệnh đầu tiên để đóng băng MVCC snapshot
 *   và lấy timestamp thực sự.
 * - Nếu `db` đã là interactive `tx` (hoặc unit-test mock không có `$transaction`): tái sử dụng `db`,
 *   không tạo nested transaction.
 */
export async function withReportSnapshotTx<T>(
  db: any,
  fn: (ctx: ReportSnapshotContext) => Promise<T>,
  options?: WithReportSnapshotOptions
): Promise<T> {
  if (typeof db?.$transaction === 'function') {
    return db.$transaction(
      async (tx: any) => {
        const snapshotAt = await capturePgSnapshotTimestamp(tx);
        const ctx: ReportSnapshotContext = { tx, snapshotAt };
        if (options?.onSnapshotEstablished) {
          await options.onSnapshotEstablished(ctx);
        }
        return fn(ctx);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 10_000,
        timeout: 30_000,
      }
    );
  }

  const snapshotAt = options?.existingSnapshotAt ?? (await capturePgSnapshotTimestamp(db));
  const ctx: ReportSnapshotContext = { tx: db, snapshotAt };
  if (options?.onSnapshotEstablished) {
    await options.onSnapshotEstablished(ctx);
  }
  return fn(ctx);
}
