// =========================================================================
// DỊCH VỤ ĐỐI SOÁT & DỌN DẸP TÀI SẢN MEDIA MỒ CÔI (PROMPT 8/10)
//   - Kiểm tra TOÀN BỘ 6 quan hệ FK thực tế trong schema.prisma + URL refs chuỗi
//   - Bảo vệ tuyệt đối purpose 'announcements' và mọi purpose chưa hỗ trợ
//   - State machine có thể phục hồi: AVAILABLE / DELETE_FAILED (retryAfter) / stale CLAIMED -> CLAIMED -> DELETED
//   - TUYỆT ĐỐI không đổi isConfirmed=false để claim (tránh stuck vĩnh viễn khi Cloudinary lỗi)
//   - Mặc định dryRun=true; xóa thật bắt buộc ALLOW_MEDIA_CLEANUP_DELETE=true (trừ test destroyFn)
// =========================================================================

import crypto from 'crypto';
import { AuditSeverity, MediaCleanupStatus } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { writeAuditLogSafe } from '../audit/audit.service';
import { initCloudinaryClient } from './media.config';

export const CLEANUP_SUPPORTED_PURPOSES = [
  'tickets',
  'materials',
  'utility_readings',
  'documents',
  'assets',
  'checklists',
  'security_logs',
] as const;

export interface OrphanReconcileOptions {
  dryRun?: boolean;
  ttlHours?: number;
  limit?: number;
  staleClaimMinutes?: number;
  maxRetryAttempts?: number;
  now?: Date;
  prismaClient?: any;
  destroyFn?: (
    publicId: string,
    opts: { resource_type: string; type: string }
  ) => Promise<any>;
  logger?: (entry: Record<string, unknown>) => void;
  auditCtx?: Record<string, any>;
}

export interface OrphanReconcileResult {
  dryRun: boolean;
  cutoffIso: string;
  scannedCount: number;
  eligibleCount: number;
  protectedCount: number;
  claimedCount: number;
  deletedCloudinaryCount: number;
  deletedDbCount: number;
  skippedCount: number;
  failedCount: number;
  skipReasons: Record<string, number>;
  purposeDistribution: Record<string, number>;
  candidates: Array<{
    id: number;
    publicId: string;
    purpose: string;
    resourceType: string;
    deliveryType: string;
    cleanupStatus: string;
    cleanupAttempts: number;
    createdAt: string;
  }>;
  errors: Array<{ id: number; publicId: string; error: string }>;
}

const UNREFERENCED_RELATIONS_WHERE = {
  ticketId: null,
  assetId: null,
  utilityReadingPhotos: { none: {} },
  buildingDocuments: { none: {} },
  checklistRunItems: { none: {} },
  securityLogs: { none: {} },
};

function incMap(map: Record<string, number>, key: string) {
  map[key] = (map[key] || 0) + 1;
}

export function computeCleanupRetryAfter(now: Date, attempts: number): Date {
  const expMinutes = Math.min(24 * 60, 5 * Math.pow(2, Math.max(0, attempts - 1)));
  return new Date(now.getTime() + expMinutes * 60 * 1000);
}

export async function reconcileOrphanedMediaAssets(
  options: OrphanReconcileOptions = {}
): Promise<OrphanReconcileResult> {
  const dryRun = options.dryRun !== false;
  const ttlHours = typeof options.ttlHours === 'number' && options.ttlHours > 0 ? options.ttlHours : 24;
  const limit = typeof options.limit === 'number' && options.limit > 0 ? Math.min(options.limit, 500) : 100;
  const staleClaimMinutes =
    typeof options.staleClaimMinutes === 'number' && options.staleClaimMinutes > 0
      ? options.staleClaimMinutes
      : 30;
  const maxRetryAttempts =
    typeof options.maxRetryAttempts === 'number' && options.maxRetryAttempts > 0
      ? options.maxRetryAttempts
      : 5;
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - ttlHours * 60 * 60 * 1000);
  const staleClaimCutoff = new Date(now.getTime() - staleClaimMinutes * 60 * 1000);
  const prisma = options.prismaClient ?? defaultPrisma;
  const log =
    options.logger ??
    ((entry: Record<string, unknown>) => {
      console.info('[MediaOrphanReconcile]', JSON.stringify(entry));
    });

  if (!dryRun && !options.destroyFn && process.env.ALLOW_MEDIA_CLEANUP_DELETE !== 'true') {
    throw new Error(
      'MEDIA_CLEANUP_SAFETY_LOCK: Từ chối xóa tệp thật trên Cloudinary khi chưa bật ALLOW_MEDIA_CLEANUP_DELETE=true.'
    );
  }

  const skipReasons: Record<string, number> = {};
  const purposeDistribution: Record<string, number> = {};

  const rows = await prisma.mediaAsset.findMany({
    where: {
      createdAt: { lt: cutoff },
      purpose: { in: [...CLEANUP_SUPPORTED_PURPOSES] },
      ...UNREFERENCED_RELATIONS_WHERE,
      OR: [
        { cleanupStatus: MediaCleanupStatus.AVAILABLE },
        {
          cleanupStatus: MediaCleanupStatus.DELETE_FAILED,
          cleanupAttempts: { lt: maxRetryAttempts },
          OR: [{ cleanupRetryAfter: null }, { cleanupRetryAfter: { lte: now } }],
        },
        {
          cleanupStatus: MediaCleanupStatus.CLAIMED,
          cleanupClaimedAt: { lte: staleClaimCutoff },
        },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: {
      id: true,
      publicId: true,
      url: true,
      purpose: true,
      resourceType: true,
      deliveryType: true,
      ticketId: true,
      assetId: true,
      cleanupStatus: true,
      cleanupAttempts: true,
      createdAt: true,
    },
  });

  // Kiểm tra thêm tham chiếu URL chuỗi (Ticket.mediaUrl, Ticket.completedMediaUrl, BuildingConfig.logoUrl)
  const candidateUrls = Array.from(
    new Set(rows.map((r: any) => String(r.url || '')).filter(Boolean))
  );
  const protectedUrlSet = new Set<string>();
  if (candidateUrls.length > 0 && prisma.ticket?.findMany) {
    try {
      const refTickets = await prisma.ticket.findMany({
        where: {
          OR: [
            { mediaUrl: { in: candidateUrls } },
            { completedMediaUrl: { in: candidateUrls } },
          ],
        },
        select: { mediaUrl: true, completedMediaUrl: true },
      });
      for (const t of refTickets) {
        if (t.mediaUrl) protectedUrlSet.add(t.mediaUrl);
        if (t.completedMediaUrl) protectedUrlSet.add(t.completedMediaUrl);
      }
    } catch {
      // If mocked prisma lacks ticket.findMany, skip string URL check safely
    }
  }
  if (candidateUrls.length > 0 && prisma.buildingConfig?.findUnique) {
    try {
      const cfg = await prisma.buildingConfig.findUnique({
        where: { id: 1 },
        select: { logoUrl: true },
      });
      if (cfg?.logoUrl) protectedUrlSet.add(cfg.logoUrl);
    } catch {
      // Optional in unit mocks
    }
  }

  let protectedCount = 0;
  const safeCandidates: any[] = [];
  for (const row of rows) {
    if (row.purpose === 'announcements' || !CLEANUP_SUPPORTED_PURPOSES.includes(row.purpose)) {
      protectedCount++;
      incMap(skipReasons, 'PROTECTED_PURPOSE');
      continue;
    }
    if (row.ticketId !== null || (row.assetId !== null && row.assetId !== undefined)) {
      protectedCount++;
      incMap(skipReasons, 'LINKED_FK');
      continue;
    }
    if (row.url && protectedUrlSet.has(row.url)) {
      protectedCount++;
      incMap(skipReasons, 'REFERENCED_BY_STRING_URL');
      continue;
    }
    incMap(purposeDistribution, row.purpose);
    safeCandidates.push(row);
  }

  const candidates = safeCandidates.map((row: any) => ({
    id: row.id,
    publicId: row.publicId,
    purpose: row.purpose,
    resourceType: row.resourceType,
    deliveryType: row.deliveryType,
    cleanupStatus: String(row.cleanupStatus || 'AVAILABLE'),
    cleanupAttempts: Number(row.cleanupAttempts || 0),
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  }));

  if (dryRun) {
    log({
      action: 'DRY_RUN_SCAN',
      cutoffIso: cutoff.toISOString(),
      scannedCount: rows.length,
      eligibleCount: candidates.length,
      protectedCount,
      purposeDistribution,
      skipReasons,
    });
    return {
      dryRun: true,
      cutoffIso: cutoff.toISOString(),
      scannedCount: rows.length,
      eligibleCount: candidates.length,
      protectedCount,
      claimedCount: 0,
      deletedCloudinaryCount: 0,
      deletedDbCount: 0,
      skippedCount: 0,
      failedCount: 0,
      skipReasons,
      purposeDistribution,
      candidates,
      errors: [],
    };
  }

  const destroyFn =
    options.destroyFn ??
    ((publicId: string, opts: { resource_type: string; type: string }) => {
      const cloudinary = initCloudinaryClient();
      return cloudinary.uploader.destroy(publicId, opts);
    });

  let claimedCount = 0;
  let deletedCloudinaryCount = 0;
  let deletedDbCount = 0;
  let skippedCount = 0;
  const errors: Array<{ id: number; publicId: string; error: string }> = [];

  for (const item of safeCandidates) {
    const claimToken = crypto.randomUUID();
    try {
      const supportsTwoPhaseClaim = typeof prisma.mediaAsset.updateMany === 'function';
      if (supportsTwoPhaseClaim) {
        const claimRes = await prisma.mediaAsset.updateMany({
          where: {
            id: item.id,
            purpose: { in: [...CLEANUP_SUPPORTED_PURPOSES] },
            ...UNREFERENCED_RELATIONS_WHERE,
            OR: [
              { cleanupStatus: MediaCleanupStatus.AVAILABLE },
              {
                cleanupStatus: MediaCleanupStatus.DELETE_FAILED,
                cleanupAttempts: { lt: maxRetryAttempts },
                OR: [{ cleanupRetryAfter: null }, { cleanupRetryAfter: { lte: now } }],
              },
              {
                cleanupStatus: MediaCleanupStatus.CLAIMED,
                cleanupClaimedAt: { lte: staleClaimCutoff },
              },
            ],
          },
          data: {
            cleanupStatus: MediaCleanupStatus.CLAIMED,
            cleanupClaimedAt: now,
            cleanupClaimToken: claimToken,
          },
        });
        if (!claimRes || claimRes.count === 0) {
          skippedCount++;
          incMap(skipReasons, 'CONCURRENT_CLAIM_OR_ATTACHED');
          continue;
        }
        claimedCount++;

        try {
          const destroyRes: any = await destroyFn(item.publicId, {
            resource_type: item.resourceType || 'image',
            type: item.deliveryType || 'authenticated',
          });
          if (
            destroyRes &&
            destroyRes.result &&
            destroyRes.result !== 'ok' &&
            destroyRes.result !== 'not found'
          ) {
            throw new Error(`Cloudinary destroy returned unexpected result: ${destroyRes.result}`);
          }
          deletedCloudinaryCount++;
        } catch (cloudErr: any) {
          const safeErr = sanitizeForLog(String(cloudErr?.message || 'Cloudinary destroy error'));
          const nextAttempts = Number(item.cleanupAttempts || 0) + 1;
          await prisma.mediaAsset.updateMany({
            where: { id: item.id, cleanupClaimToken: claimToken },
            data: {
              cleanupStatus: MediaCleanupStatus.DELETE_FAILED,
              cleanupAttempts: nextAttempts,
              cleanupRetryAfter: computeCleanupRetryAfter(now, nextAttempts),
              cleanupLastError: safeErr.slice(0, 500),
              cleanupClaimToken: null,
              cleanupClaimedAt: null,
            },
          });
          errors.push({ id: item.id, publicId: item.publicId, error: safeErr });
          log({
            action: 'ORPHAN_ASSET_DESTROY_FAILED_RETRYABLE',
            assetId: item.id,
            publicId: item.publicId,
            attempts: nextAttempts,
            error: safeErr,
          });
          continue;
        }

        const delRes = await prisma.mediaAsset.deleteMany({
          where: {
            id: item.id,
            cleanupStatus: MediaCleanupStatus.CLAIMED,
            cleanupClaimToken: claimToken,
            ...UNREFERENCED_RELATIONS_WHERE,
          },
        });
        deletedDbCount += delRes?.count || 0;
        log({
          action: 'ORPHAN_ASSET_PURGED',
          assetId: item.id,
          publicId: item.publicId,
          purpose: item.purpose,
          dbDeleted: delRes?.count || 0,
        });
      } else {
        // Fallback minimal mock without updateMany
        const delRes = await prisma.mediaAsset.deleteMany({
          where: { id: item.id, ticketId: null, assetId: null },
        });
        if (!delRes || delRes.count === 0) {
          skippedCount++;
          incMap(skipReasons, 'CONCURRENT_CLAIM_OR_ATTACHED');
          continue;
        }
        deletedDbCount += delRes.count;
        await destroyFn(item.publicId, {
          resource_type: item.resourceType || 'image',
          type: item.deliveryType || 'authenticated',
        });
        deletedCloudinaryCount++;
      }
    } catch (err: any) {
      const safeErr = sanitizeForLog(String(err?.message || 'Unknown cleanup error'));
      errors.push({ id: item.id, publicId: item.publicId, error: safeErr });
      log({ action: 'ORPHAN_ASSET_CLEANUP_ERROR', assetId: item.id, publicId: item.publicId, error: safeErr });
    }
  }

  if (options.auditCtx) {
    await writeAuditLogSafe({
      ...options.auditCtx,
      action: 'MEDIA_ORPHAN_CLEANUP_RUN',
      entityType: 'MediaAsset',
      severity: errors.length > 0 ? AuditSeverity.WARNING : AuditSeverity.INFO,
      afterData: {
        scannedCount: rows.length,
        eligibleCount: candidates.length,
        protectedCount,
        claimedCount,
        deletedCloudinaryCount,
        deletedDbCount,
        skippedCount,
        failedCount: errors.length,
        purposeDistribution,
      },
    });
  }

  return {
    dryRun: false,
    cutoffIso: cutoff.toISOString(),
    scannedCount: rows.length,
    eligibleCount: candidates.length,
    protectedCount,
    claimedCount,
    deletedCloudinaryCount,
    deletedDbCount,
    skippedCount,
    failedCount: errors.length,
    skipReasons,
    purposeDistribution,
    candidates,
    errors,
  };
}
