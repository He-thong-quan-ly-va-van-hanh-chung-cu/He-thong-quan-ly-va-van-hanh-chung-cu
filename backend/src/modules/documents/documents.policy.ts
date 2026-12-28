// =========================================================================
// CHÍNH SÁCH HIỆU LỰC & QUYỀN TRUY CẬP TÀI LIỆU TÒA NHÀ (UTC)
// Prompt 6/10 Phase 0B — áp dụng thống nhất cho /api/documents và /api/media/access
// Biên thời gian (UTC inclusive):
//   - effectiveFrom === null => không giới hạn thời điểm bắt đầu
//   - effectiveFrom !== null => có hiệu lực khi now.getTime() >= effectiveFrom.getTime()
//   - effectiveTo === null   => không giới hạn thời điểm kết thúc
//   - effectiveTo !== null   => còn hiệu lực khi now.getTime() <= effectiveTo.getTime()
// =========================================================================

import { DocumentStatus, DocumentVisibility } from '@prisma/client';

export interface DocumentPolicyTarget {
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
  if (doc.visibility !== DocumentVisibility.RESIDENTS) return false;
  if (doc.status !== DocumentStatus.PUBLISHED) return false;
  return isDocumentEffectiveAt(doc, now);
}

export function buildResidentEffectiveDocumentWhere(now: Date = new Date()) {
  return {
    visibility: DocumentVisibility.RESIDENTS,
    status: DocumentStatus.PUBLISHED,
    AND: [
      { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
      { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
    ],
  };
}
