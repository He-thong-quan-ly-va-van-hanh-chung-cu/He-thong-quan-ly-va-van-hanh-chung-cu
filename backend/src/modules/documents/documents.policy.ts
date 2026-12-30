// =========================================================================
// CHÍNH SÁCH HIỆU LỰC & QUYỀN TRUY CẬP TÀI LIỆU TÒA NHÀ (UTC)
// RAG Wave 1/4 — áp dụng thống nhất cho /api/documents và /api/media/access
//   - INTERNAL_SOP tuyệt đối bị chặn khỏi cư dân (fail-closed)
// Biên thời gian (UTC inclusive):
//   - effectiveFrom === null => không giới hạn thời điểm bắt đầu
//   - effectiveFrom !== null => có hiệu lực khi now.getTime() >= effectiveFrom.getTime()
//   - effectiveTo === null   => không giới hạn thời điểm kết thúc
//   - effectiveTo !== null   => còn hiệu lực khi now.getTime() <= effectiveTo.getTime()
// =========================================================================

import { DocumentCategory, DocumentStatus, DocumentVisibility } from '@prisma/client';

export interface DocumentPolicyTarget {
  category?: DocumentCategory | string | null;
  visibility: DocumentVisibility | string;
  status: DocumentStatus | string;
  effectiveFrom?: Date | string | null;
  effectiveTo?: Date | string | null;
}

function toUtcMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function isDocumentEffectiveAt(
  doc: Pick<DocumentPolicyTarget, 'effectiveFrom' | 'effectiveTo'>,
  now: Date = new Date()
): boolean {
  const nowMs = now.getTime();
  const fromMs = toUtcMs(doc.effectiveFrom);
  const toMs = toUtcMs(doc.effectiveTo);

  if (fromMs !== null && nowMs < fromMs) return false;
  if (toMs !== null && nowMs > toMs) return false;
  return true;
}

export function isDocumentAccessibleToResident(
  doc: DocumentPolicyTarget,
  now: Date = new Date()
): boolean {
  // Fail-closed: thiếu category hoặc INTERNAL_SOP luôn bị chặn khỏi cư dân
  if (!doc.category || doc.category === DocumentCategory.INTERNAL_SOP) return false;
  if (doc.visibility !== DocumentVisibility.RESIDENTS) return false;
  if (doc.status !== DocumentStatus.PUBLISHED) return false;
  return isDocumentEffectiveAt(doc, now);
}

export function buildResidentEffectiveDocumentWhere(now: Date = new Date()) {
  return {
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.PUBLISHED,
    category: { not: DocumentCategory.INTERNAL_SOP },
    AND: [
      { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
      { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
    ],
  };
}

export function doEffectiveWindowsOverlap(
  a: Pick<DocumentPolicyTarget, 'effectiveFrom' | 'effectiveTo'>,
  b: Pick<DocumentPolicyTarget, 'effectiveFrom' | 'effectiveTo'>
): boolean {
  const aStart = toUtcMs(a.effectiveFrom) ?? Number.NEGATIVE_INFINITY;
  const aEnd = toUtcMs(a.effectiveTo) ?? Number.POSITIVE_INFINITY;
  const bStart = toUtcMs(b.effectiveFrom) ?? Number.NEGATIVE_INFINITY;
  const bEnd = toUtcMs(b.effectiveTo) ?? Number.POSITIVE_INFINITY;
  return aStart <= bEnd && bStart <= aEnd;
}

export function computeAdjustedEffectiveTo(newEffectiveFrom: Date): Date {
  return new Date(newEffectiveFrom.getTime() - 1);
}

export type DocumentEffectiveState = 'NOT_PUBLISHED' | 'ACTIVE' | 'FUTURE' | 'EXPIRED';

/**
 * Phân loại trạng thái hiệu lực UTC của tài liệu cho giao diện quản trị & bộ lọc server-side.
 * Chỉ tài liệu PUBLISHED mới mang ACTIVE / FUTURE / EXPIRED.
 */
export function classifyDocumentEffectiveState(
  doc: Pick<DocumentPolicyTarget, 'status' | 'effectiveFrom' | 'effectiveTo'>,
  now: Date = new Date()
): DocumentEffectiveState {
  if (doc.status !== DocumentStatus.PUBLISHED) return 'NOT_PUBLISHED';
  const nowMs = now.getTime();
  const fromMs = toUtcMs(doc.effectiveFrom);
  const toMs = toUtcMs(doc.effectiveTo);
  if (fromMs !== null && nowMs < fromMs) return 'FUTURE';
  if (toMs !== null && nowMs > toMs) return 'EXPIRED';
  return 'ACTIVE';
}

export const AI_INDEXING_HONEST_LABEL = 'AI indexing: Not implemented yet (RAG Wave 2 pending)';

export function buildAiIndexingStatus(doc: DocumentPolicyTarget, now: Date = new Date()) {
  return {
    state: 'NOT_IMPLEMENTED' as const,
    label: AI_INDEXING_HONEST_LABEL,
    eligibleForFutureWave2: isDocumentAccessibleToResident(doc, now),
  };
}
