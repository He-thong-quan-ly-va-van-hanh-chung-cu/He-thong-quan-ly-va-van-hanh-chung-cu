// =========================================================================
// KIỂU DỮ LIỆU CHO PHÂN HỆ QUẢN LÝ TRI THỨC AI (KM-ADMIN-01)
// =========================================================================

export interface KmUserRef {
  id: number;
  fullName: string;
  role?: string;
  department?: string | null;
}

export interface KmMediaAssetRef {
  id: number;
  publicId: string;
  resourceType: string;
  deliveryType: string;
  format: string | null;
  bytes: number;
  isConfirmed: boolean;
}

export interface KmDocumentSummary {
  total: number;
  draft: number;
  pendingReview: number;
  published: number;
  effectiveNow: number;
  futureEffective: number;
  expired: number;
  rejected: number;
  withdrawn: number;
  archived: number;
  needsManualReview: number;
}

export interface KmVersionEntry {
  id: number;
  title: string;
  documentCode?: string | null;
  version: number;
  status: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  effectiveState?: string;
  publishedAt?: string | null;
  withdrawnAt?: string | null;
  archivedAt?: string | null;
  createdBy?: KmUserRef | null;
  reviewedBy?: KmUserRef | null;
}

export interface KmAuditEntry {
  id: number;
  action: string;
  severity: string;
  reason?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  createdAt: string;
  actorRole?: string | null;
  actorDepartment?: string | null;
  actorUser?: KmUserRef | null;
}

export interface KmValidationChecklist {
  missingMetadata: string[];
  warnings: string[];
  requiresManualReview: boolean;
  readyForReview: boolean;
}

export interface KmDocumentRecord {
  id: number;
  title: string;
  documentCode?: string | null;
  category: string;
  description?: string | null;
  content?: string | null;
  visibility: 'RESIDENTS' | 'STAFF_ONLY';
  status: 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'WITHDRAWN' | 'ARCHIVED';
  effectiveState?: 'NOT_PUBLISHED' | 'ACTIVE' | 'FUTURE' | 'EXPIRED';
  version: number;
  previousVersionId?: number | null;
  previousVersion?: { id: number; title: string; version: number; status: string; documentCode?: string | null } | null;
  nextVersion?: { id: number; title: string; version: number; status: string; documentCode?: string | null } | null;
  mediaAssetId?: number | null;
  mediaAsset?: KmMediaAssetRef | null;
  hasAttachment?: boolean;
  hasManualTranscription?: boolean;
  sourceAuthority?: string | null;
  sourceReference?: string | null;
  ownerDepartment?: string | null;
  lastReviewedAt?: string | null;
  contentSha256?: string | null;
  extractedText?: string | null;
  extractedPageCount?: number | null;
  extractedAt?: string | null;
  manualTranscriptionText?: string | null;
  manualTranscriptionAt?: string | null;
  manualTranscriptionBy?: KmUserRef | null;
  ingestionStatus?: 'NOT_PROCESSED' | 'EXTRACTED' | 'NEEDS_MANUAL_REVIEW' | 'FAILED';
  ingestionError?: string | null;
  createdById: number;
  createdBy?: KmUserRef | null;
  submittedById?: number | null;
  submittedBy?: KmUserRef | null;
  submittedAt?: string | null;
  reviewedById?: number | null;
  reviewedBy?: KmUserRef | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  publishedById?: number | null;
  publishedBy?: KmUserRef | null;
  publishedAt?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  withdrawnById?: number | null;
  withdrawnBy?: KmUserRef | null;
  withdrawnAt?: string | null;
  withdrawalReason?: string | null;
  archivedBy?: KmUserRef | null;
  archivedAt?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
  versions?: KmVersionEntry[];
  auditHistory?: KmAuditEntry[];
  validationChecklist?: KmValidationChecklist;
  aiIndexing?: {
    state: 'NOT_INDEXED' | 'PENDING' | 'PROCESSING' | 'INDEXED' | 'PARTIAL' | 'FAILED' | 'NOT_IMPLEMENTED';
    label: string;
    indexingEnabled?: boolean;
    chunkCount?: number;
    indexedAt?: string | null;
    modelName?: string | null;
    indexingError?: string | null;
    eligibleForWave2?: boolean;
    eligibleForFutureWave2: boolean;
  };
}

export interface KmUploadFormState {
  id?: number;
  previousVersionId?: number;
  title: string;
  documentCode: string;
  category: string;
  visibility: 'RESIDENTS' | 'STAFF_ONLY';
  ownerDepartment: string;
  sourceAuthority: string;
  sourceReference: string;
  effectiveFrom: string;
  effectiveTo: string;
  lastReviewedAt: string;
  description: string;
  content: string;
  existingMediaAssetId?: number | null;
}

export const EMPTY_KM_FORM: KmUploadFormState = {
  title: '',
  documentCode: '',
  category: 'REGULATIONS',
  visibility: 'RESIDENTS',
  ownerDepartment: '',
  sourceAuthority: '',
  sourceReference: '',
  effectiveFrom: '',
  effectiveTo: '',
  lastReviewedAt: '',
  description: '',
  content: '',
};
