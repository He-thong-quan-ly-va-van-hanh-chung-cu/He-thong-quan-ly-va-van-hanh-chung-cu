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

import { DocumentCategory, DocumentStatus, DocumentVisibility, Role, StaffDepartment } from '@prisma/client';

export const MAKER_STAFF_DEPARTMENTS: readonly StaffDepartment[] = [
  StaffDepartment.RECEPTION,
  StaffDepartment.TECHNICAL,
  StaffDepartment.SECURITY,
  StaffDepartment.ACCOUNTING,
  StaffDepartment.OPERATIONS,
];

export interface DocumentScopeActor {
  id: number;
  role: Role;
  department?: StaffDepartment | null;
  permissions?: string[];
}

export interface DocumentPolicyTarget {
  category?: DocumentCategory | string | null;
  visibility: DocumentVisibility | string;
  status: DocumentStatus | string;
  ownerDepartment?: StaffDepartment | string | null;
  effectiveFrom?: Date | string | null;
  effectiveTo?: Date | string | null;
  indexingStatus?: string | null;
  indexedChunkCount?: number | null;
  indexedAt?: Date | string | null;
  indexedModel?: string | null;
  indexingError?: string | null;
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

export function isMakerStaffDepartment(
  department: StaffDepartment | string | null | undefined
): department is StaffDepartment {
  return Boolean(
    department && MAKER_STAFF_DEPARTMENTS.includes(department as StaffDepartment)
  );
}

/**
 * Kiểm tra quyền đọc tài liệu theo Role + Department scope (KM-ADMIN-02A).
 * - RESIDENT: chỉ PUBLISHED + RESIDENTS + != INTERNAL_SOP + còn hiệu lực UTC.
 * - ADMIN: phạm vi toàn tòa (subject to route permissions).
 * - BQT (legacy): bị từ chối fail-closed (đã ngừng hoạt động theo ACTOR-3ACTOR-01).
 * - STAFF: tài liệu có ownerDepartment trùng phòng ban của mình HOẶC tài liệu công khai cư dân đang hiệu lực.
 *   Tài liệu STAFF_ONLY / INTERNAL_SOP / chưa phát hành thiếu ownerDepartment luôn fail-closed với STAFF.
 */
export function canUserReadDocument(
  doc: DocumentPolicyTarget,
  user: DocumentScopeActor,
  now: Date = new Date()
): boolean {
  if (user.role === Role.RESIDENT) {
    return isDocumentAccessibleToResident(doc, now);
  }
  if (user.role === Role.ADMIN) {
    return true;
  }
  if (user.role === Role.BQT) {
    return false;
  }
  if (user.role === Role.STAFF) {
    if (isDocumentAccessibleToResident(doc, now)) {
      return true;
    }
    if (!isMakerStaffDepartment(user.department)) {
      return false;
    }
    return Boolean(doc.ownerDepartment && doc.ownerDepartment === user.department);
  }
  return false;
}

/**
 * Biểu thức Prisma `where` phản chiếu chính xác `canUserReadDocument`.
 */
export function buildDocumentScopeWhere(user: DocumentScopeActor, now: Date = new Date()): Record<string, any> {
  if (user.role === Role.RESIDENT) {
    return buildResidentEffectiveDocumentWhere(now);
  }
  if (user.role === Role.ADMIN) {
    return {};
  }
  if (user.role === Role.BQT) {
    // Fail-closed: legacy BQT role is decommissioned (ACTOR-3ACTOR-01)
    return { id: -1 };
  }
  if (user.role === Role.STAFF && isMakerStaffDepartment(user.department)) {
    return {
      OR: [
        { ownerDepartment: user.department },
        buildResidentEffectiveDocumentWhere(now),
      ],
    };
  }
  return buildResidentEffectiveDocumentWhere(now);
}

/**
 * Quyền sửa/nộp/tạo phiên bản/lưu trữ bản nháp trong phạm vi phòng ban.
 */
export function canUserManageDocumentInScope(
  doc: Pick<DocumentPolicyTarget, 'ownerDepartment'>,
  user: DocumentScopeActor
): boolean {
  if (user.role === Role.ADMIN) {
    return true;
  }
  if (user.role === Role.STAFF && isMakerStaffDepartment(user.department)) {
    return Boolean(doc.ownerDepartment && doc.ownerDepartment === user.department);
  }
  return false;
}

/**
 * Quyền phê duyệt/từ chối/yêu cầu chỉnh sửa/thu hồi theo phạm vi.
 * ADMIN được quản trị toàn tòa; STAFF (nếu có override) vẫn bị giới hạn trong phòng ban của mình.
 */
export function canUserReviewOrWithdrawInScope(
  doc: Pick<DocumentPolicyTarget, 'ownerDepartment'>,
  user: DocumentScopeActor
): boolean {
  if (user.role === Role.ADMIN) {
    return true;
  }
  if (user.role === Role.STAFF && isMakerStaffDepartment(user.department)) {
    return Boolean(doc.ownerDepartment && doc.ownerDepartment === user.department);
  }
  return false;
}

/**
 * Chỉ ADMIN hoặc STAFF cùng ownerDepartment mới được xem metadata quản trị nội bộ
 * (reviewNote, manualTranscriptionText, submittedBy, reviewedBy, withdrawalReason, validationChecklist, aiIndexing).
 */
export function canUserSeeInternalGovernanceFields(
  doc: Pick<DocumentPolicyTarget, 'ownerDepartment'>,
  user: DocumentScopeActor
): boolean {
  if (user.role === Role.ADMIN) {
    return true;
  }
  if (user.role === Role.STAFF && isMakerStaffDepartment(user.department)) {
    return Boolean(doc.ownerDepartment && doc.ownerDepartment === user.department);
  }
  return false;
}

export const AI_INDEXING_HONEST_LABEL = 'Chưa lập chỉ mục (RAG Wave 2 mặc định TẮT hoặc tài liệu chưa đủ điều kiện)';

export type DocumentIndexingStateValue =
  | 'NOT_INDEXED'
  | 'PENDING'
  | 'PROCESSING'
  | 'INDEXED'
  | 'PARTIAL'
  | 'FAILED';

const INDEXING_STATE_LABELS: Record<DocumentIndexingStateValue, string> = {
  NOT_INDEXED: 'Chưa lập chỉ mục',
  PENDING: 'Đang chờ lập chỉ mục',
  PROCESSING: 'Đang lập chỉ mục',
  INDEXED: 'Đã lập chỉ mục đầy đủ (FTS + Vector)',
  PARTIAL: 'Lập chỉ mục một phần (chỉ FTS — embedding tạm thời lỗi)',
  FAILED: 'Lập chỉ mục thất bại',
};

export function buildAiIndexingStatus(doc: DocumentPolicyTarget, now: Date = new Date()) {
  const rawState = String(doc.indexingStatus || 'NOT_INDEXED').toUpperCase();
  const state: DocumentIndexingStateValue = (
    rawState in INDEXING_STATE_LABELS ? rawState : 'NOT_INDEXED'
  ) as DocumentIndexingStateValue;
  const indexingEnabled = process.env.RAG_INDEXING_ENABLED === 'true';
  const eligible = isDocumentAccessibleToResident(doc, now);
  const chunkCount =
    typeof doc.indexedChunkCount === 'number' && Number.isFinite(doc.indexedChunkCount)
      ? Math.max(0, Math.floor(doc.indexedChunkCount))
      : 0;
  const indexedAtIso = doc.indexedAt
    ? doc.indexedAt instanceof Date
      ? doc.indexedAt.toISOString()
      : String(doc.indexedAt)
    : null;

  let label = INDEXING_STATE_LABELS[state];
  if (state === 'NOT_INDEXED' && !indexingEnabled) {
    label = AI_INDEXING_HONEST_LABEL;
  } else if (state === 'INDEXED') {
    label = `${INDEXING_STATE_LABELS.INDEXED} (${chunkCount} đoạn)`;
  } else if (state === 'PARTIAL') {
    label = `${INDEXING_STATE_LABELS.PARTIAL} (${chunkCount} đoạn)`;
  }

  return {
    state,
    label,
    indexingEnabled,
    chunkCount,
    indexedAt: indexedAtIso,
    modelName: doc.indexedModel ?? null,
    indexingError: doc.indexingError ?? null,
    eligibleForWave2: eligible,
    eligibleForFutureWave2: eligible,
  };
}
