// =========================================================================
// APPEND-ONLY AUDIT LOG SERVICE
// Không cung cấp hàm update hoặc delete — chỉ hỗ trợ ghi mới (INSERT) và đọc (SELECT)
// =========================================================================

import { AuditSeverity, Prisma, Role, StaffDepartment } from '@prisma/client';
import prisma from '../../database/prisma';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { getClientIp } from '../../common/middleware/rate-limit';
import { redactAuditPayload } from './audit.redaction';

export interface AuditLogInput {
  actorUserId?: number | null;
  actorRole?: Role | null;
  actorDepartment?: StaffDepartment | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  severity?: AuditSeverity;
  beforeData?: unknown;
  afterData?: unknown;
  reason?: string | null;
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

type PrismaLike = Prisma.TransactionClient | typeof prisma;

export async function writeAuditLog(
  input: AuditLogInput,
  dbClient: PrismaLike = prisma
): Promise<void> {
  const action = String(input.action || '').trim();
  const entityType = String(input.entityType || '').trim();
  if (!action || !entityType) return;

  const auditModel = (dbClient as any)?.auditLog;
  if (!auditModel || typeof auditModel.create !== 'function') {
    return;
  }

  const redactedBefore = redactAuditPayload(input.beforeData);
  const redactedAfter = redactAuditPayload(input.afterData);

  await auditModel.create({
    data: {
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      actorDepartment: input.actorDepartment ?? null,
      action,
      entityType,
      entityId: input.entityId !== undefined && input.entityId !== null ? String(input.entityId) : null,
      severity: input.severity ?? AuditSeverity.INFO,
      beforeData: redactedBefore === null ? Prisma.DbNull : (redactedBefore as Prisma.InputJsonValue),
      afterData: redactedAfter === null ? Prisma.DbNull : (redactedAfter as Prisma.InputJsonValue),
      reason: input.reason ? String(input.reason).trim().slice(0, 500) : null,
      requestId: input.requestId ? String(input.requestId).trim().slice(0, 128) : null,
      ipAddress: input.ipAddress ? String(input.ipAddress).trim().slice(0, 128) : null,
      userAgent: input.userAgent ? String(input.userAgent).trim().slice(0, 300) : null,
    },
  });
}

/**
 * Helper ghi AuditLog không làm fail các luồng đọc/phụ trợ, nhưng vẫn log lỗi đã sanitize.
 * Đối với thao tác quản trị nhạy cảm & tài chính quan trọng, hãy gọi writeAuditLog(input, tx) trực tiếp trong transaction.
 */
export async function writeAuditLogSafe(input: AuditLogInput): Promise<void> {
  try {
    await writeAuditLog(input, prisma);
  } catch (err: any) {
    console.error('[AuditLog Write Error]:', sanitizeForLog(String(err?.message || err)));
  }
}

export function buildAuditContextFromRequest(req: any): {
  actorUserId: number | null;
  actorRole: Role | null;
  actorDepartment: StaffDepartment | null;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
} {
  return {
    actorUserId: req?.user?.id ?? null,
    actorRole: req?.user?.role ?? null,
    actorDepartment: req?.user?.department ?? null,
    requestId: req?.requestId ? String(req.requestId) : null,
    ipAddress: (() => {
      try {
        const ip = getClientIp(req);
        return ip && ip !== 'unknown' ? ip : null;
      } catch {
        return null;
      }
    })(),
    userAgent: typeof req?.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}
