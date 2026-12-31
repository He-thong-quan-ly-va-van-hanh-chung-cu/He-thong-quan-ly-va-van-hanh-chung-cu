// =========================================================================
// PHÂN HỆ TÀI LIỆU TÒA NHÀ & QUẢN LÝ TRI THỨC AI (BUILDING DOCUMENTS — /api/documents)
// Prompt 5/10, RAG Wave 1/4 & KM-ADMIN-01:
//   - Lifecycle: DRAFT -> PENDING_REVIEW -> PUBLISHED -> WITHDRAWN / ARCHIVED
//                PENDING_REVIEW -> REJECTED (bắt buộc lý do) | DRAFT (yêu cầu chỉnh sửa)
//   - Maker-Checker chặt chẽ cho review/approve/reject/request-changes (KHÔNG bypass cho ADMIN)
//   - INTERNAL_SOP và STAFF_ONLY tuyệt đối chặn RESIDENT ở list, detail, download & media/access
//   - Không trả trực tiếp URL public Cloudinary; luôn cấp Signed URL qua /download kèm Cache-Control: private, no-store
//   - Chống version fork (parent FOR UPDATE + unique previousVersionId), kế thừa documentCode
//   - Kiểm tra provenance bắt buộc & không chồng lấn cửa sổ hiệu lực UTC khi publish/approve
//   - AI indexing luôn báo trung thực: NOT_IMPLEMENTED (RAG Wave 2 pending)
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  DocumentCategory,
  DocumentIndexingStatus,
  DocumentIngestionStatus,
  DocumentStatus,
  DocumentVisibility,
  NotificationAudienceType,
  NotificationPriority,
  NotificationTargetScope,
  Role,
  StaffDepartment,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAnyPermissions,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { normalizeAudienceEntries } from '../notifications/notification-audience.policy';
import { emitNewNotification, NotificationPayload } from '../notifications/notifications.socket';
import { verifyDocumentMediaOwnership } from '../media/services/media-permission.service';
import { generateSignedAccessUrl } from '../media/services/media-upload.service';
import {
  VALID_DOC_CATEGORIES,
  VALID_DOC_STATUSES,
  VALID_DOC_VISIBILITIES,
  VALID_INGESTION_STATUSES,
  VALID_STAFF_DEPARTMENTS,
  validateCreateDocumentInput,
  validateDocumentForPublish,
  validateManualTranscriptionInput,
  validateReviewDecisionReason,
  validateUpdateDocumentInput,
} from './documents.validator';
import {
  buildAiIndexingStatus,
  buildDocumentScopeWhere,
  buildResidentEffectiveDocumentWhere,
  canUserManageDocumentInScope,
  canUserReadDocument,
  canUserReviewOrWithdrawInScope,
  canUserSeeInternalGovernanceFields,
  classifyDocumentEffectiveState,
  computeAdjustedEffectiveTo,
  doEffectiveWindowsOverlap,
  isMakerStaffDepartment,
  type DocumentScopeActor,
} from './documents.policy';
import {
  buildDocumentValidationChecklist,
  extractDocumentPreviewAndPersist,
  isRagIngestionEnabled,
  runDocumentIngestion,
} from './ingestion/document-ingestion.service';
import { isRagIndexingEnabled } from '../rag/rag.config';
import { indexDocument, triggerPostPublishIndexingIfEnabled } from '../rag/indexing.service';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

const USER_META_SELECT = {
  id: true,
  fullName: true,
  role: true,
  department: true,
};

const DOC_INCLUDE = {
  mediaAsset: {
    select: {
      id: true,
      publicId: true,
      resourceType: true,
      deliveryType: true,
      format: true,
      bytes: true,
      isConfirmed: true,
    },
  },
  previousVersion: {
    select: { id: true, title: true, version: true, status: true, documentCode: true },
  },
  nextVersion: {
    select: { id: true, title: true, version: true, status: true, documentCode: true },
  },
  createdBy: { select: USER_META_SELECT },
  submittedBy: { select: USER_META_SELECT },
  reviewedBy: { select: USER_META_SELECT },
  publishedBy: { select: USER_META_SELECT },
  withdrawnBy: { select: USER_META_SELECT },
  manualTranscriptionBy: { select: USER_META_SELECT },
  archivedBy: { select: USER_META_SELECT },
};

function sanitizeDocumentForViewer(doc: any, user: DocumentScopeActor, now: Date = new Date()) {
  if (user.role === Role.RESIDENT) {
    // Không làm lộ metadata kiểm duyệt/nội bộ/transcription cho cư dân
    return {
      id: doc.id,
      title: doc.title,
      documentCode: doc.documentCode,
      category: doc.category,
      description: doc.description,
      content: doc.content,
      visibility: doc.visibility,
      status: doc.status,
      version: doc.version,
      mediaAssetId: doc.mediaAssetId,
      hasAttachment: Boolean(doc.mediaAssetId),
      sourceAuthority: doc.sourceAuthority,
      sourceReference: doc.sourceReference,
      effectiveFrom: doc.effectiveFrom,
      effectiveTo: doc.effectiveTo,
      publishedAt: doc.publishedAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  if (!canUserSeeInternalGovernanceFields(doc, user)) {
    // Không làm lộ reviewNote, bản chép tay, thông tin người duyệt/thu hồi/nội bộ sang phòng ban khác hoặc BQT
    return {
      id: doc.id,
      title: doc.title,
      documentCode: doc.documentCode,
      category: doc.category,
      description: doc.description,
      content: doc.content,
      visibility: doc.visibility,
      status: doc.status,
      version: doc.version,
      ownerDepartment: doc.ownerDepartment,
      mediaAssetId: doc.mediaAssetId,
      hasAttachment: Boolean(doc.mediaAssetId),
      sourceAuthority: doc.sourceAuthority,
      sourceReference: doc.sourceReference,
      effectiveFrom: doc.effectiveFrom,
      effectiveTo: doc.effectiveTo,
      effectiveState: classifyDocumentEffectiveState(doc, now),
      publishedAt: doc.publishedAt,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  return {
    ...doc,
    hasAttachment: Boolean(doc.mediaAssetId),
    hasManualTranscription: Boolean(doc.manualTranscriptionText && String(doc.manualTranscriptionText).trim().length > 0),
    effectiveState: classifyDocumentEffectiveState(doc, now),
    aiIndexing: buildAiIndexingStatus(doc, now),
  };
}

async function publishDocumentWithLockTx(
  tx: any,
  existing: any,
  actorUserId: number,
  auditCtx: ReturnType<typeof buildAuditContextFromRequest>,
  options: {
    action: 'DOCUMENT_PUBLISHED' | 'DOCUMENT_APPROVED_AND_PUBLISHED';
    setReviewed: boolean;
    reviewNote?: string | null;
  }
) {
  const publishCheck = validateDocumentForPublish(existing);
  if (!publishCheck.isValid) {
    throw new Error(`PUBLISH_INVALID: ${publishCheck.errors.join('; ')}`);
  }

  const documentCode = existing.documentCode!.trim().toUpperCase();
  // Deterministic advisory + ordered row lock across the entire documentCode family
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(20270104, hashtext(${documentCode}))) AS _lock`;
  await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE "documentCode" = ${documentCode} ORDER BY id ASC FOR UPDATE`;

  const siblings = await tx.buildingDocument.findMany({
    where: {
      documentCode,
      status: DocumentStatus.PUBLISHED,
      id: { not: existing.id },
    },
    orderBy: { version: 'asc' },
  });

  const autoAdjustedVersions: Array<{ id: number; version: number; newEffectiveTo: string }> = [];
  for (const sib of siblings) {
    if (!doEffectiveWindowsOverlap(existing, sib)) continue;

    const canAutoTrimOlder =
      sib.version < existing.version &&
      existing.effectiveFrom !== null &&
      (sib.effectiveFrom === null || sib.effectiveFrom.getTime() < existing.effectiveFrom.getTime()) &&
      (sib.effectiveTo === null || sib.effectiveTo.getTime() >= existing.effectiveFrom.getTime());

    if (!canAutoTrimOlder || !existing.effectiveFrom) {
      throw new Error('EFFECTIVE_WINDOW_OVERLAP');
    }

    const adjustedTo = computeAdjustedEffectiveTo(existing.effectiveFrom);
    await tx.buildingDocument.update({
      where: { id: sib.id },
      data: { effectiveTo: adjustedTo },
    });
    autoAdjustedVersions.push({
      id: sib.id,
      version: sib.version,
      newEffectiveTo: adjustedTo.toISOString(),
    });
  }

  const now = new Date();
  const saved = await tx.buildingDocument.update({
    where: { id: existing.id },
    data: {
      status: DocumentStatus.PUBLISHED,
      publishedById: actorUserId,
      publishedAt: now,
      lastReviewedAt: existing.lastReviewedAt ?? now,
      ...(options.setReviewed
        ? {
            reviewedById: actorUserId,
            reviewedAt: now,
            reviewNote: options.reviewNote ?? null,
          }
        : {}),
    },
    include: DOC_INCLUDE,
  });

  await writeAuditLog(
    {
      ...auditCtx,
      action: options.action,
      entityType: 'BuildingDocument',
      entityId: existing.id,
      severity: AuditSeverity.INFO,
      reason: options.reviewNote ?? null,
      beforeData: { status: existing.status },
      afterData: {
        status: saved.status,
        documentCode: saved.documentCode,
        visibility: saved.visibility,
        category: saved.category,
        version: saved.version,
        sourceAuthority: saved.sourceAuthority,
        sourceReference: saved.sourceReference,
        effectiveFrom: saved.effectiveFrom,
        effectiveTo: saved.effectiveTo,
        autoAdjustedVersions,
      },
    },
    tx
  );

  return { doc: saved, autoAdjustedVersions };
}

function isMakerCheckerViolation(doc: { createdById: number; submittedById?: number | null }, actorUserId: number): boolean {
  return doc.createdById === actorUserId || (doc.submittedById !== null && doc.submittedById !== undefined && doc.submittedById === actorUserId);
}

// GET /api/documents/summary — Thống kê quản lý tri thức AI theo phạm vi quyền (P1-05)
router.get(
  '/summary',
  requireAnyPermissions('documents.manage', 'documents.review', 'documents.publish', 'documents.withdraw'),
  async (req: Request, res: Response) => {
    try {
      const currentUser = req.user!;
      if (currentUser.role === Role.RESIDENT) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Cư dân không có quyền xem thống kê quản trị tài liệu.',
        });
      }

      const now = new Date();
      const scopeWhere = buildDocumentScopeWhere(currentUser, now);
      const scopedCount = (extra: Record<string, any> = {}) =>
        prisma.buildingDocument.count({
          where: {
            AND: [scopeWhere, extra],
          },
        });

      const [
        total,
        draft,
        pendingReview,
        published,
        effectiveNow,
        futureEffective,
        expired,
        rejected,
        withdrawn,
        archived,
        needsManualReview,
      ] = await Promise.all([
        scopedCount(),
        scopedCount({ status: DocumentStatus.DRAFT }),
        scopedCount({ status: DocumentStatus.PENDING_REVIEW }),
        scopedCount({ status: DocumentStatus.PUBLISHED }),
        scopedCount({
          status: DocumentStatus.PUBLISHED,
          AND: [
            { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
            { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
          ],
        }),
        scopedCount({
          status: DocumentStatus.PUBLISHED,
          effectiveFrom: { gt: now },
        }),
        scopedCount({
          status: DocumentStatus.PUBLISHED,
          effectiveTo: { lt: now },
        }),
        scopedCount({ status: DocumentStatus.REJECTED }),
        scopedCount({ status: DocumentStatus.WITHDRAWN }),
        scopedCount({ status: DocumentStatus.ARCHIVED }),
        scopedCount({
          ingestionStatus: {
            in: [DocumentIngestionStatus.NEEDS_MANUAL_REVIEW, DocumentIngestionStatus.FAILED],
          },
        }),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          total,
          draft,
          pendingReview,
          published,
          effectiveNow,
          futureEffective,
          expired,
          rejected,
          withdrawn,
          archived,
          needsManualReview,
        },
        message: 'Lấy thống kê quản lý tri thức AI thành công.',
      });
    } catch (error: any) {
      console.error('[Documents Error - GET /summary]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy thống kê tài liệu.' });
    }
  }
);

// GET /api/documents
router.get('/', requirePermissions('documents.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    const andFilters: any[] = [];
    const currentUser = req.user!;
    const now = new Date();
    const isResident = currentUser.role === Role.RESIDENT;

    if (req.query.category !== undefined && req.query.category !== '') {
      const c = String(req.query.category).trim().toUpperCase();
      if (!VALID_DOC_CATEGORIES.includes(c as DocumentCategory)) {
        return res.status(400).json({ success: false, data: null, message: 'Danh mục tài liệu không hợp lệ.' });
      }
      if (isResident && c === DocumentCategory.INTERNAL_SOP) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: { page: pag.page, limit: pag.limit, total: 0, totalPages: 1 },
          message: 'Lấy danh sách tài liệu tòa nhà thành công.',
        });
      }
      andFilters.push({ category: c });
    }

    if (isResident) {
      const baseResidentWhere = buildResidentEffectiveDocumentWhere(now);
      Object.assign(where, {
        visibility: baseResidentWhere.visibility,
        status: baseResidentWhere.status,
        category: baseResidentWhere.category,
      });
      andFilters.push(...baseResidentWhere.AND);
    } else {
      // P0-03: Luôn áp dụng phạm vi phòng ban cho mọi non-RESIDENT
      const scopeWhere = buildDocumentScopeWhere(currentUser, now);
      if (Object.keys(scopeWhere).length > 0) {
        andFilters.push(scopeWhere);
      }
      if (req.query.visibility !== undefined && req.query.visibility !== '') {
        const v = String(req.query.visibility).trim().toUpperCase();
        if (!VALID_DOC_VISIBILITIES.includes(v as DocumentVisibility)) {
          return res.status(400).json({ success: false, data: null, message: 'Phạm vi hiển thị không hợp lệ.' });
        }
        where.visibility = v;
      }
      if (req.query.status !== undefined && req.query.status !== '') {
        const s = String(req.query.status).trim().toUpperCase();
        if (!VALID_DOC_STATUSES.includes(s as DocumentStatus)) {
          return res.status(400).json({ success: false, data: null, message: 'Trạng thái tài liệu không hợp lệ.' });
        }
        where.status = s;
      }
      if (req.query.ownerDepartment !== undefined && req.query.ownerDepartment !== '') {
        const dept = String(req.query.ownerDepartment).trim().toUpperCase();
        if (!VALID_STAFF_DEPARTMENTS.includes(dept as StaffDepartment)) {
          return res.status(400).json({ success: false, data: null, message: 'Phòng ban phụ trách không hợp lệ.' });
        }
        andFilters.push({ ownerDepartment: dept });
      }
      if (req.query.ingestionStatus !== undefined && req.query.ingestionStatus !== '') {
        const ing = String(req.query.ingestionStatus).trim().toUpperCase();
        if (!VALID_INGESTION_STATUSES.includes(ing as DocumentIngestionStatus)) {
          return res.status(400).json({ success: false, data: null, message: 'Trạng thái trích xuất không hợp lệ.' });
        }
        andFilters.push({ ingestionStatus: ing });
      }
      if (req.query.effectiveState !== undefined && req.query.effectiveState !== '') {
        const eff = String(req.query.effectiveState).trim().toUpperCase();
        if (eff === 'ACTIVE') {
          andFilters.push({
            status: DocumentStatus.PUBLISHED,
            AND: [
              { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
              { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
            ],
          });
        } else if (eff === 'FUTURE') {
          andFilters.push({
            status: DocumentStatus.PUBLISHED,
            effectiveFrom: { gt: now },
          });
        } else if (eff === 'EXPIRED') {
          andFilters.push({
            status: DocumentStatus.PUBLISHED,
            effectiveTo: { lt: now },
          });
        } else {
          return res.status(400).json({ success: false, data: null, message: 'effectiveState không hợp lệ (ACTIVE, FUTURE, EXPIRED).' });
        }
      }
      if (req.query.fileType !== undefined && req.query.fileType !== '') {
        const ft = String(req.query.fileType).trim().toUpperCase();
        if (ft === 'PDF') {
          andFilters.push({ mediaAsset: { is: { format: 'pdf' } } });
        } else if (ft === 'IMAGE') {
          andFilters.push({ mediaAsset: { is: { format: { in: ['jpg', 'jpeg', 'png', 'webp'] } } } });
        } else if (ft === 'TEXT_ONLY') {
          andFilters.push({ mediaAssetId: null });
        } else {
          return res.status(400).json({ success: false, data: null, message: 'fileType không hợp lệ (PDF, IMAGE, TEXT_ONLY).' });
        }
      }
      if (typeof req.query.documentCode === 'string' && req.query.documentCode.trim()) {
        andFilters.push({
          documentCode: { equals: req.query.documentCode.trim().toUpperCase() },
        });
      }
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      const idMatch = /^\d+$/.test(term) ? parsePositiveInt(term) : null;
      const searchOr: any[] = [
        { title: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
        { documentCode: { contains: term, mode: 'insensitive' } },
      ];
      if (idMatch) searchOr.push({ id: idMatch });
      andFilters.push({ OR: searchOr });
    }

    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    const [total, docs] = await Promise.all([
      prisma.buildingDocument.count({ where }),
      prisma.buildingDocument.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ publishedAt: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }],
        include: DOC_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: docs.map((d) => sanitizeDocumentForViewer(d, currentUser, now)),
      pagination: {
        page: pag.page,
        limit: pag.limit,
        total,
        totalPages: Math.ceil(total / pag.limit) || 1,
      },
      message: 'Lấy danh sách tài liệu tòa nhà thành công.',
    });
  } catch (error: any) {
    console.error('[Documents Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy danh sách tài liệu.' });
  }
});

// GET /api/documents/:id
router.get('/:id', requirePermissions('documents.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const doc = await prisma.buildingDocument.findUnique({ where: { id }, include: DOC_INCLUDE });
    if (!doc) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });

    const currentUser = req.user!;
    const isResident = currentUser.role === Role.RESIDENT;
    const now = new Date();

    if (!canUserReadDocument(doc, currentUser, now)) {
      return res.status(403).json({
        success: false,
        code: isResident ? undefined : 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: isResident
          ? 'Bạn không có quyền truy cập tài liệu nội bộ, chưa phát hành hoặc ngoài thời gian hiệu lực.'
          : 'Bạn không có quyền truy cập tài liệu nội bộ thuộc phòng ban khác hoặc chưa phát hành.',
      });
    }

    if (isResident) {
      return res.status(200).json({
        success: true,
        data: sanitizeDocumentForViewer(doc, currentUser, now),
        message: 'Lấy chi tiết tài liệu thành công.',
      });
    }

    const canSeeInternal = canUserSeeInternalGovernanceFields(doc, currentUser);
    // P0-04: Chỉ trả raw auditHistory khi có quyền audit_logs.view VÀ đúng phạm vi nội bộ
    const canSeeRawAudit = canSeeInternal && hasRequestPermission(currentUser, 'audit_logs.view');

    const versionFamilyWhere: any = doc.documentCode
      ? { documentCode: doc.documentCode }
      : {
          OR: [
            { id: doc.id },
            ...(doc.previousVersionId ? [{ id: doc.previousVersionId }] : []),
            { previousVersionId: doc.id },
          ],
        };
    const scopeWhere = buildDocumentScopeWhere(currentUser, now);

    const [versions, auditHistory] = await Promise.all([
      prisma.buildingDocument.findMany({
        where: Object.keys(scopeWhere).length > 0 ? { AND: [versionFamilyWhere, scopeWhere] } : versionFamilyWhere,
        orderBy: [{ version: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          title: true,
          documentCode: true,
          version: true,
          status: true,
          effectiveFrom: true,
          effectiveTo: true,
          publishedAt: true,
          withdrawnAt: true,
          archivedAt: true,
          ...(canSeeInternal
            ? {
                createdBy: { select: USER_META_SELECT },
                reviewedBy: { select: USER_META_SELECT },
              }
            : {}),
        },
      }),
      canSeeRawAudit
        ? prisma.auditLog.findMany({
            where: {
              entityType: 'BuildingDocument',
              entityId: String(doc.id),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 50,
            select: {
              id: true,
              action: true,
              severity: true,
              reason: true,
              beforeData: true,
              afterData: true,
              createdAt: true,
              actorRole: true,
              actorDepartment: true,
              actorUser: { select: USER_META_SELECT },
            },
          })
        : Promise.resolve(undefined),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        ...sanitizeDocumentForViewer(doc, currentUser, now),
        versions: versions.map((v) => ({
          ...v,
          effectiveState: classifyDocumentEffectiveState(v, now),
        })),
        ...(canSeeRawAudit ? { auditHistory } : {}),
        ...(canSeeInternal ? { validationChecklist: buildDocumentValidationChecklist(doc) } : {}),
      },
      message: 'Lấy chi tiết tài liệu thành công.',
    });
  } catch (error: any) {
    console.error('[Documents Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/documents/:id/download — cấp Signed Access URL có thời hạn (chặn INTERNAL_SOP/STAFF_ONLY/DRAFT/PENDING_REVIEW/REJECTED/WITHDRAWN/EXPIRED/FUTURE cho resident)
router.get('/:id/download', requirePermissions('documents.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const doc = await prisma.buildingDocument.findUnique({
      where: { id },
      include: { mediaAsset: true },
    });
    if (!doc) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });

    if (!canUserReadDocument(doc, req.user!, new Date())) {
      return res.status(403).json({
        success: false,
        code: req.user!.role === Role.RESIDENT ? undefined : 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền tải tài liệu nội bộ, thuộc phòng ban khác, chưa phát hành hoặc ngoài thời gian hiệu lực.',
      });
    }

    if (!doc.mediaAsset || !doc.mediaAsset.isConfirmed) {
      return res.status(404).json({ success: false, data: null, message: 'Tài liệu này chưa có tệp đính kèm hợp lệ.' });
    }

    const rType: 'image' | 'video' | 'raw' =
      doc.mediaAsset.resourceType === 'raw'
        ? 'raw'
        : doc.mediaAsset.resourceType === 'video'
          ? 'video'
          : 'image';
    const dType =
      doc.mediaAsset.deliveryType === 'authenticated' || doc.mediaAsset.deliveryType === 'private'
        ? doc.mediaAsset.deliveryType
        : 'upload';

    const accessUrl = generateSignedAccessUrl(
      doc.mediaAsset.publicId,
      rType,
      900, // 15 phút
      doc.mediaAsset.format,
      dType
    );

    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');

    return res.status(200).json({
      success: true,
      data: {
        documentId: doc.id,
        title: doc.title,
        version: doc.version,
        format: doc.mediaAsset.format,
        bytes: doc.mediaAsset.bytes,
        accessUrl,
        expiresInSeconds: 900,
      },
      message: 'Cấp đường dẫn tải tài liệu an toàn thành công.',
    });
  } catch (error: any) {
    if (String(error?.message || '').startsWith('CLOUDINARY_NOT_CONFIGURED')) {
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Dịch vụ lưu trữ tệp Cloudinary chưa được cấu hình trên máy chủ.',
      });
    }
    console.error('[Documents Error - GET /:id/download]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cấp đường dẫn tải tài liệu.' });
  }
});

// POST /api/documents (tạo bản nháp DRAFT; khóa ownerDepartment theo phòng ban STAFF; kế thừa media hợp lệ qua lineage)
router.post('/', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateDocumentInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);

    // P0-03: Nhân viên STAFF chỉ được tạo tài liệu trong đúng phòng ban của mình
    if (currentUser.role === Role.STAFF) {
      if (!isMakerStaffDepartment(currentUser.department)) {
        return res.status(403).json({
          success: false,
          code: 'DEPARTMENT_SCOPE_VIOLATION',
          data: null,
          message: 'Phòng ban hiện tại của bạn không được phép tạo tài liệu tòa nhà.',
        });
      }
      if (input.ownerDepartment && input.ownerDepartment !== currentUser.department) {
        return res.status(403).json({
          success: false,
          code: 'DEPARTMENT_SCOPE_VIOLATION',
          data: null,
          message: 'Bạn chỉ được tạo tài liệu thuộc phòng ban của chính mình.',
        });
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      let version = 1;
      let resolvedDocumentCode = input.documentCode;
      let resolvedOwnerDepartment =
        currentUser.role === Role.STAFF ? currentUser.department! : input.ownerDepartment;
      let inheritedMediaAssetId: number | null = null;

      if (input.previousVersionId) {
        // Lock parent row to prevent concurrent version forks
        await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${input.previousVersionId} FOR UPDATE`;
        const prev = await tx.buildingDocument.findUnique({ where: { id: input.previousVersionId } });
        if (!prev) throw new Error('PREV_DOC_NOT_FOUND');

        if (!canUserManageDocumentInScope(prev, currentUser)) {
          throw new Error('DEPARTMENT_SCOPE_VIOLATION');
        }

        const existingChild = await tx.buildingDocument.findFirst({
          where: { previousVersionId: input.previousVersionId },
          select: { id: true },
        });
        if (existingChild) throw new Error('VERSION_FORK_CONFLICT');

        if (prev.documentCode) {
          if (resolvedDocumentCode && resolvedDocumentCode !== prev.documentCode) {
            throw new Error('DOCUMENT_CODE_MISMATCH');
          }
          resolvedDocumentCode = prev.documentCode;
        }
        resolvedOwnerDepartment =
          prev.ownerDepartment ??
          (currentUser.role === Role.STAFF ? currentUser.department! : input.ownerDepartment);
        if (currentUser.role === Role.STAFF && resolvedOwnerDepartment !== currentUser.department) {
          throw new Error('DEPARTMENT_SCOPE_VIOLATION');
        }
        inheritedMediaAssetId = prev.mediaAssetId ?? null;
        version = prev.version + 1;
      }

      if (input.mediaAssetId) {
        // P1-04: Cho phép kế thừa mediaAssetId từ chính phiên bản cha được phép mà không cần media.view_all toàn hệ thống
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: input.mediaAssetId,
          userId: currentUser.id,
          authorizedInheritedMediaAssetId: inheritedMediaAssetId,
          targetVisibility: input.visibility,
          targetCategory: input.category,
          dbClient: tx,
        });
        if (!check.isValid) {
          throw new Error(`INVALID_MEDIA: ${check.error}`);
        }
      }

      const doc = await tx.buildingDocument.create({
        data: {
          title: input.title,
          documentCode: resolvedDocumentCode,
          category: input.category,
          description: input.description,
          content: input.content,
          contentSha256: input.contentSha256,
          sourceAuthority: input.sourceAuthority,
          sourceReference: input.sourceReference,
          ownerDepartment: resolvedOwnerDepartment ?? null,
          lastReviewedAt: input.lastReviewedAt,
          visibility: input.visibility,
          status: DocumentStatus.DRAFT,
          version,
          previousVersionId: input.previousVersionId,
          mediaAssetId: input.mediaAssetId,
          ingestionStatus: DocumentIngestionStatus.NOT_PROCESSED,
          createdById: currentUser.id,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: input.previousVersionId ? 'DOCUMENT_REPLACED' : 'DOCUMENT_CREATED',
          entityType: 'BuildingDocument',
          entityId: doc.id,
          severity: AuditSeverity.INFO,
          afterData: {
            title: doc.title,
            documentCode: doc.documentCode,
            category: doc.category,
            visibility: doc.visibility,
            ownerDepartment: doc.ownerDepartment,
            version: doc.version,
            previousVersionId: doc.previousVersionId,
            status: doc.status,
          },
        },
        tx
      );
      return doc;
    });

    return res.status(201).json({
      success: true,
      data: sanitizeDocumentForViewer(created, currentUser),
      message: 'Tạo bản nháp tài liệu thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'PREV_DOC_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phiên bản tài liệu trước đó.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền tạo phiên bản cho tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'VERSION_FORK_CONFLICT' || error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Phiên bản kế tiếp đã tồn tại hoặc trùng lặp cặp (documentCode, version).',
      });
    }
    if (error?.message === 'DOCUMENT_CODE_MISMATCH') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Phiên bản mới phải giữ nguyên mã tài liệu (documentCode) của phiên bản trước.',
      });
    }
    if (error?.message?.startsWith('INVALID_MEDIA:')) return res.status(400).json({ success: false, data: null, message: error.message.replace('INVALID_MEDIA: ', '') });
    console.error('[Documents Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// PUT /api/documents/:id (cho sửa DRAFT hoặc REJECTED; chỉnh sửa REJECTED tự đưa về DRAFT)
router.put('/:id', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });
    const val = validateUpdateDocumentInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserManageDocumentInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        throw new Error('IMMUTABLE_DOCUMENT');
      }
      if (
        currentUser.role === Role.STAFF &&
        Object.prototype.hasOwnProperty.call(input, 'ownerDepartment') &&
        input.ownerDepartment !== existing.ownerDepartment
      ) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }

      const nextCategory = Object.prototype.hasOwnProperty.call(input, 'category') ? input.category : existing.category;
      const nextVisibility = Object.prototype.hasOwnProperty.call(input, 'visibility') ? input.visibility : existing.visibility;
      if (nextCategory === DocumentCategory.INTERNAL_SOP && nextVisibility !== DocumentVisibility.STAFF_ONLY) {
        throw new Error('INTERNAL_SOP_VISIBILITY');
      }

      if (existing.previousVersionId && Object.prototype.hasOwnProperty.call(input, 'documentCode')) {
        const parent = await tx.buildingDocument.findUnique({
          where: { id: existing.previousVersionId },
          select: { documentCode: true },
        });
        if (parent?.documentCode && input.documentCode !== parent.documentCode) {
          throw new Error('DOCUMENT_CODE_MISMATCH');
        }
      }

      const nextFrom = Object.prototype.hasOwnProperty.call(input, 'effectiveFrom') ? input.effectiveFrom : existing.effectiveFrom;
      const nextTo = Object.prototype.hasOwnProperty.call(input, 'effectiveTo') ? input.effectiveTo : existing.effectiveTo;
      if (nextFrom && nextTo && nextTo < nextFrom) throw new Error('INVALID_DATES');

      const nextMediaId = Object.prototype.hasOwnProperty.call(input, 'mediaAssetId') ? input.mediaAssetId : existing.mediaAssetId;
      const nextContent = Object.prototype.hasOwnProperty.call(input, 'content') ? input.content : existing.content;
      if (!nextContent && !nextMediaId) throw new Error('EMPTY_CONTENT');

      const mediaChanged = Object.prototype.hasOwnProperty.call(input, 'mediaAssetId');
      const scopeChanged = nextCategory !== existing.category || nextVisibility !== existing.visibility;
      if (nextMediaId && (mediaChanged || scopeChanged)) {
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: nextMediaId,
          userId: currentUser.id,
          authorizedInheritedMediaAssetId: existing.mediaAssetId ?? null,
          targetVisibility: nextVisibility,
          targetCategory: nextCategory,
          excludeDocumentId: id,
          dbClient: tx,
        });
        if (!check.isValid) throw new Error(`INVALID_MEDIA: ${check.error}`);
      }

      const updateData: any = { ...input };
      if (existing.status === DocumentStatus.REJECTED) {
        updateData.status = DocumentStatus.DRAFT;
      }
      const contentChanged = Object.prototype.hasOwnProperty.call(input, 'content') && input.content !== existing.content;
      if (contentChanged || (mediaChanged && input.mediaAssetId !== existing.mediaAssetId)) {
        updateData.extractedText = null;
        updateData.extractedPageCount = null;
        updateData.extractedAt = null;
        updateData.ingestionStatus = DocumentIngestionStatus.NOT_PROCESSED;
        updateData.ingestionError = null;
        if (
          existing.indexingStatus === DocumentIndexingStatus.INDEXED ||
          existing.indexingStatus === DocumentIndexingStatus.PARTIAL
        ) {
          updateData.indexingStatus = DocumentIndexingStatus.PENDING;
          updateData.indexingError = null;
        }
      }

      const saved = await tx.buildingDocument.update({
        where: { id },
        data: updateData,
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_UPDATED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: {
            title: existing.title,
            documentCode: existing.documentCode,
            visibility: existing.visibility,
            category: existing.category,
            ownerDepartment: existing.ownerDepartment,
            status: existing.status,
          },
          afterData: {
            title: saved.title,
            documentCode: saved.documentCode,
            visibility: saved.visibility,
            category: saved.category,
            ownerDepartment: saved.ownerDepartment,
            status: saved.status,
          },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: sanitizeDocumentForViewer(updated, currentUser), message: 'Cập nhật bản nháp tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền chỉnh sửa tài liệu thuộc phòng ban khác hoặc đổi phòng ban sở hữu.',
      });
    }
    if (error?.message === 'IMMUTABLE_DOCUMENT') return res.status(409).json({ success: false, data: null, message: 'Không thể chỉnh sửa tài liệu đang chờ duyệt, đã phát hành, đã thu hồi hoặc đã lưu trữ. Vui lòng tạo phiên bản mới.' });
    if (error?.message === 'INTERNAL_SOP_VISIBILITY') return res.status(400).json({ success: false, data: null, message: 'Tài liệu danh mục INTERNAL_SOP bắt buộc có phạm vi hiển thị STAFF_ONLY.' });
    if (error?.message === 'DOCUMENT_CODE_MISMATCH') return res.status(400).json({ success: false, data: null, message: 'Phiên bản mới phải giữ nguyên mã tài liệu (documentCode) của phiên bản trước.' });
    if (error?.message === 'INVALID_DATES') return res.status(400).json({ success: false, data: null, message: 'effectiveTo phải lớn hơn hoặc bằng effectiveFrom.' });
    if (error?.message === 'EMPTY_CONTENT') return res.status(400).json({ success: false, data: null, message: 'Tài liệu phải có nội dung văn bản hoặc tệp đính kèm.' });
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Trùng lặp cặp (documentCode, version).' });
    if (error?.message?.startsWith('INVALID_MEDIA:')) return res.status(400).json({ success: false, data: null, message: error.message.replace('INVALID_MEDIA: ', '') });
    console.error('[Documents Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/extract-preview — Trích xuất xem trước nội dung (chỉ DRAFT/REJECTED, trong đúng scope)
router.post(
  '/:id/extract-preview',
  requireAnyPermissions('documents.manage', 'documents.review'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

      const currentUser = req.user!;
      const existing = await prisma.buildingDocument.findUnique({
        where: { id },
        select: { id: true, status: true, ownerDepartment: true },
      });
      if (!existing) {
        return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
      }
      const inManageScope = hasRequestPermission(currentUser, 'documents.manage') && canUserManageDocumentInScope(existing, currentUser);
      const inReviewScope = hasRequestPermission(currentUser, 'documents.review') && canUserReviewOrWithdrawInScope(existing, currentUser);
      if (!inManageScope && !inReviewScope) {
        return res.status(403).json({
          success: false,
          code: 'DEPARTMENT_SCOPE_VIOLATION',
          data: null,
          message: 'Bạn không có quyền trích xuất tài liệu thuộc phòng ban khác.',
        });
      }
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        return res.status(409).json({
          success: false,
          code: 'IMMUTABLE_DOCUMENT',
          data: null,
          message: 'Chỉ được chạy trích xuất xem trước cho tài liệu ở trạng thái DRAFT hoặc REJECTED.',
        });
      }

      const auditCtx = buildAuditContextFromRequest(req);
      const preview = await extractDocumentPreviewAndPersist(id);

      await writeAuditLog({
        ...auditCtx,
        action: 'DOCUMENT_EXTRACTION_PREVIEWED',
        entityType: 'BuildingDocument',
        entityId: id,
        severity: preview.outcome.status === DocumentIngestionStatus.FAILED ? AuditSeverity.WARNING : AuditSeverity.INFO,
        afterData: {
          ingestionStatus: preview.outcome.status,
          sectionCount: preview.outcome.sections.length,
          pageCount: preview.pageCount,
          contentSha256: preview.outcome.contentSha256,
          errorCode: preview.outcome.errorCode ?? null,
          requiresManualReview: preview.requiresManualReview,
        },
      });

      return res.status(200).json({
        success: true,
        data: {
          documentId: id,
          ingestionStatus: preview.outcome.status,
          extractedText: preview.outcome.extractedText,
          pageCount: preview.pageCount,
          sectionCount: preview.outcome.sections.length,
          sections: preview.outcome.sections.map((s) => ({
            sectionId: s.sectionId,
            level: s.level,
            heading: s.heading,
            headingPath: s.headingPath,
            hasTable: s.hasTable,
            startLine: s.startLine,
            endLine: s.endLine,
          })),
          contentSha256: preview.outcome.contentSha256,
          errorCode: preview.outcome.errorCode ?? null,
          errorMessage: preview.outcome.errorMessage ?? null,
          warnings: preview.warnings,
          missingMetadata: preview.missingMetadata,
          requiresManualReview: preview.requiresManualReview,
          readyForReview: preview.readyForReview,
        },
        message: 'Hoàn tất trích xuất xem trước tài liệu.',
      });
    } catch (error: any) {
      if (error?.message === 'DOCUMENT_NOT_FOUND') {
        return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
      }
      if (error?.message === 'IMMUTABLE_DOCUMENT_EXTRACTION') {
        return res.status(409).json({
          success: false,
          code: 'IMMUTABLE_DOCUMENT',
          data: null,
          message: 'Chỉ được chạy trích xuất xem trước cho tài liệu ở trạng thái DRAFT hoặc REJECTED.',
        });
      }
      console.error('[Documents Error - POST /:id/extract-preview]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trích xuất xem trước.' });
    }
  }
);

// PUT /api/documents/:id/transcription — Lưu bản chép tay tách biệt với tệp gốc bất biến
router.put('/:id/transcription', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const check = validateManualTranscriptionInput(req.body?.manualTranscriptionText);
    if (!check.isValid || !check.sanitized) {
      return res.status(400).json({ success: false, data: null, message: check.error });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserManageDocumentInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        throw new Error('IMMUTABLE_DOCUMENT');
      }

      const now = new Date();
      const resetIndexing =
        existing.indexingStatus === DocumentIndexingStatus.INDEXED ||
        existing.indexingStatus === DocumentIndexingStatus.PARTIAL;
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          manualTranscriptionText: check.sanitized!,
          manualTranscriptionById: currentUser.id,
          manualTranscriptionAt: now,
          ...(resetIndexing
            ? {
                indexingStatus: DocumentIndexingStatus.PENDING,
                indexingError: null,
              }
            : {}),
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_TRANSCRIPTION_UPDATED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { hasManualTranscription: Boolean(existing.manualTranscriptionText) },
          afterData: {
            hasManualTranscription: true,
            transcriptionLength: check.sanitized!.length,
          },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(updated, currentUser),
      message: 'Đã lưu bản chép tay (tách biệt với tệp gốc bất biến).',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền cập nhật bản chép tay cho tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'IMMUTABLE_DOCUMENT') return res.status(409).json({ success: false, data: null, message: 'Chỉ được cập nhật bản chép tay khi tài liệu ở trạng thái DRAFT hoặc REJECTED.' });
    console.error('[Documents Error - PUT /:id/transcription]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/submit-review — Gửi tài liệu vào hàng đợi phê duyệt (DRAFT/REJECTED -> PENDING_REVIEW)
router.post('/:id/submit-review', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({
        where: { id },
        include: { mediaAsset: { select: { id: true, resourceType: true, format: true } } },
      });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserManageDocumentInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        throw new Error('INVALID_STATUS');
      }

      const publishCheck = validateDocumentForPublish(existing);
      if (!publishCheck.isValid) {
        throw new Error(`SUBMIT_INVALID: ${publishCheck.errors.join('; ')}`);
      }

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.PENDING_REVIEW,
          submittedById: currentUser.id,
          submittedAt: now,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_SUBMITTED_FOR_REVIEW',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: {
            status: saved.status,
            documentCode: saved.documentCode,
            ownerDepartment: saved.ownerDepartment,
            version: saved.version,
          },
        },
        tx
      );

      // KM-ADMIN-02A: Người duyệt mặc định tập trung ở ROLE:ADMIN (không còn gửi mặc định tới RECEPTION)
      const audiences = normalizeAudienceEntries([
        { targetType: NotificationAudienceType.ROLE, targetRole: Role.ADMIN },
      ]);

      const notification = await tx.notification.create({
        data: {
          title: `Tài liệu chờ duyệt: ${saved.documentCode || `#${saved.id}`}`,
          content: `Tài liệu "${saved.title}" (v${saved.version}) đã được gửi phê duyệt. Vui lòng rà soát trên Quản lý tri thức AI.`,
          targetScope: NotificationTargetScope.MULTI,
          priority: NotificationPriority.NORMAL,
          entityType: 'BuildingDocument',
          entityId: String(saved.id),
          targetPath: '/admin/knowledge-base',
          authorId: currentUser.id,
          audiences: { create: audiences },
        },
        include: {
          author: { select: { id: true, fullName: true, role: true, department: true, username: true } },
          room: { select: { id: true, roomNumber: true } },
          audiences: true,
        },
      });

      return { doc: saved, notification };
    });

    try {
      const n = result.notification;
      const payload: NotificationPayload = {
        id: n.id,
        title: n.title,
        content: n.content,
        targetScope: n.targetScope,
        targetRoom: n.targetRoom,
        targetRoomId: n.targetRoomId,
        targetDepartment: n.targetDepartment,
        targetRole: n.targetRole,
        targetUserId: n.targetUserId,
        priority: n.priority,
        entityType: n.entityType,
        entityId: n.entityId,
        targetPath: n.targetPath,
        audiences: n.audiences,
        authorId: n.authorId,
        author: n.author,
        createdAt: n.createdAt,
      };
      emitNewNotification(payload);
    } catch {
      // Non-blocking notification emission
    }

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(result.doc, currentUser),
      message: 'Đã gửi tài liệu vào hàng đợi phê duyệt.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền gửi duyệt tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể gửi duyệt tài liệu ở trạng thái DRAFT hoặc REJECTED.' });
    if (error?.message?.startsWith('SUBMIT_INVALID:')) return res.status(400).json({ success: false, data: null, message: error.message.replace('SUBMIT_INVALID: ', '') });
    console.error('[Documents Error - POST /:id/submit-review]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// Hàm dùng chung cho luồng chuẩn POST /:id/approve và bí danh tương thích POST /:id/publish (P0-01)
async function handleApproveAndPublishDocument(req: Request, res: Response, routeLabel: 'approve' | 'publish') {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    let optionalNote: string | null = null;
    if (req.body?.note !== undefined && req.body?.note !== null && String(req.body.note).trim() !== '') {
      const noteCheck = validateReviewDecisionReason(req.body.note, 'Ghi chú phê duyệt');
      if (!noteCheck.isValid) {
        return res.status(400).json({ success: false, data: null, message: noteCheck.error });
      }
      optionalNote = noteCheck.sanitized!;
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({
        where: { id },
        include: { mediaAsset: { select: { id: true, resourceType: true, format: true } } },
      });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === DocumentStatus.DRAFT) {
        throw new Error('REVIEW_REQUIRED');
      }
      if (existing.status === DocumentStatus.ARCHIVED) throw new Error('ALREADY_ARCHIVED');
      if (existing.status === DocumentStatus.WITHDRAWN) throw new Error('ALREADY_WITHDRAWN');
      if (existing.status === DocumentStatus.REJECTED) throw new Error('ALREADY_REJECTED');
      if (existing.status !== DocumentStatus.PENDING_REVIEW) {
        throw new Error('NOT_PENDING_REVIEW');
      }
      if (!canUserReviewOrWithdrawInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (isMakerCheckerViolation(existing, currentUser.id)) {
        throw new Error('MAKER_CHECKER_VIOLATION');
      }
      return publishDocumentWithLockTx(tx, existing, currentUser.id, auditCtx, {
        action: 'DOCUMENT_APPROVED_AND_PUBLISHED',
        setReviewed: true,
        reviewNote: optionalNote,
      });
    });

    // Non-blocking post-publish indexing hook (no-op when RAG_INDEXING_ENABLED !== 'true')
    triggerPostPublishIndexingIfEnabled(result.doc.id);

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(result.doc, currentUser),
      meta: { autoAdjustedVersions: result.autoAdjustedVersions },
      message: 'Phê duyệt và phát hành tài liệu thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'REVIEW_REQUIRED') {
      return res.status(409).json({
        success: false,
        code: 'REVIEW_REQUIRED',
        data: null,
        message: 'Không thể phát hành trực tiếp bản nháp (DRAFT). Vui lòng gửi duyệt (submit-review) trước khi người duyệt độc lập phê duyệt.',
      });
    }
    if (error?.message === 'ALREADY_ARCHIVED') return res.status(409).json({ success: false, code: 'ALREADY_ARCHIVED', data: null, message: 'Tài liệu đã được lưu trữ, không thể phát hành.' });
    if (error?.message === 'ALREADY_WITHDRAWN') return res.status(409).json({ success: false, code: 'ALREADY_WITHDRAWN', data: null, message: 'Tài liệu đã bị thu hồi, không thể phát hành lại. Vui lòng tạo phiên bản mới.' });
    if (error?.message === 'ALREADY_REJECTED') return res.status(409).json({ success: false, code: 'ALREADY_REJECTED', data: null, message: 'Tài liệu đã bị từ chối. Vui lòng chỉnh sửa và gửi duyệt lại.' });
    if (error?.message === 'NOT_PENDING_REVIEW') return res.status(409).json({ success: false, code: 'NOT_PENDING_REVIEW', data: null, message: 'Chỉ có thể phê duyệt và phát hành tài liệu đang ở trạng thái PENDING_REVIEW.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền phê duyệt tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'MAKER_CHECKER_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'MAKER_CHECKER_VIOLATION',
        data: null,
        message: 'Nguyên tắc Maker-Checker: Người tạo hoặc người gửi duyệt không được tự phê duyệt tài liệu của chính mình.',
      });
    }
    if (error?.message === 'EFFECTIVE_WINDOW_OVERLAP') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Cửa sổ hiệu lực UTC bị chồng lấn với phiên bản PUBLISHED khác của cùng documentCode.',
      });
    }
    if (error?.message?.startsWith('PUBLISH_INVALID:')) {
      return res.status(400).json({
        success: false,
        data: null,
        message: error.message.replace('PUBLISH_INVALID: ', ''),
      });
    }
    console.error(`[Documents Error - POST /:${routeLabel}]:`, sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
}

// POST /api/documents/:id/approve — Luồng chuẩn: PENDING_REVIEW -> PUBLISHED (Maker-Checker chặt chẽ, KHÔNG bypass ADMIN)
router.post(
  '/:id/approve',
  requirePermissions('documents.review', 'documents.publish'),
  async (req: Request, res: Response) => handleApproveAndPublishDocument(req, res, 'approve')
);

// POST /api/documents/:id/reject — Từ chối tài liệu chờ duyệt (bắt buộc lý do, Maker-Checker, đúng scope)
router.post('/:id/reject', requirePermissions('documents.review'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Lý do từ chối');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_REVIEW_REASON', data: null, message: reasonCheck.error });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserReviewOrWithdrawInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.PENDING_REVIEW) throw new Error('NOT_PENDING_REVIEW');
      if (isMakerCheckerViolation(existing, currentUser.id)) throw new Error('MAKER_CHECKER_VIOLATION');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.REJECTED,
          reviewedById: currentUser.id,
          reviewedAt: now,
          reviewNote: reasonCheck.sanitized!,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_REJECTED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason: reasonCheck.sanitized!,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(updated, currentUser),
      message: 'Đã từ chối tài liệu.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền từ chối tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'NOT_PENDING_REVIEW') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể từ chối tài liệu đang ở trạng thái PENDING_REVIEW.' });
    if (error?.message === 'MAKER_CHECKER_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'MAKER_CHECKER_VIOLATION',
        data: null,
        message: 'Nguyên tắc Maker-Checker: Người tạo hoặc người gửi duyệt không được tự từ chối tài liệu của chính mình.',
      });
    }
    console.error('[Documents Error - POST /:id/reject]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/request-changes — Yêu cầu chỉnh sửa (PENDING_REVIEW -> DRAFT, bắt buộc lý do, Maker-Checker, đúng scope)
router.post('/:id/request-changes', requirePermissions('documents.review'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Nội dung yêu cầu chỉnh sửa');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_REVIEW_REASON', data: null, message: reasonCheck.error });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserReviewOrWithdrawInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.PENDING_REVIEW) throw new Error('NOT_PENDING_REVIEW');
      if (isMakerCheckerViolation(existing, currentUser.id)) throw new Error('MAKER_CHECKER_VIOLATION');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.DRAFT,
          reviewedById: currentUser.id,
          reviewedAt: now,
          reviewNote: reasonCheck.sanitized!,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_CHANGES_REQUESTED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason: reasonCheck.sanitized!,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(updated, currentUser),
      message: 'Đã chuyển tài liệu về bản nháp kèm yêu cầu chỉnh sửa.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền yêu cầu chỉnh sửa tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'NOT_PENDING_REVIEW') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể yêu cầu chỉnh sửa tài liệu đang ở trạng thái PENDING_REVIEW.' });
    if (error?.message === 'MAKER_CHECKER_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'MAKER_CHECKER_VIOLATION',
        data: null,
        message: 'Nguyên tắc Maker-Checker: Người tạo hoặc người gửi duyệt không được tự xử lý duyệt tài liệu của chính mình.',
      });
    }
    console.error('[Documents Error - POST /:id/request-changes]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/withdraw — Thu hồi tài liệu đang phát hành (PUBLISHED -> WITHDRAWN, bắt buộc lý do, đúng scope)
router.post('/:id/withdraw', requirePermissions('documents.withdraw'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Lý do thu hồi');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_WITHDRAW_REASON', data: null, message: reasonCheck.error });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserReviewOrWithdrawInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status !== DocumentStatus.PUBLISHED) throw new Error('NOT_PUBLISHED');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.WITHDRAWN,
          withdrawnById: currentUser.id,
          withdrawnAt: now,
          withdrawalReason: reasonCheck.sanitized!,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_WITHDRAWN',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason: reasonCheck.sanitized!,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(updated, currentUser),
      message: 'Đã thu hồi tài liệu đang phát hành.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền thu hồi tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'NOT_PUBLISHED') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể thu hồi tài liệu đang ở trạng thái PUBLISHED.' });
    console.error('[Documents Error - POST /:id/withdraw]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/publish — Bí danh tương thích ngược nhưng dùng CHÍNH XÁC quy tắc bảo mật của /approve (P0-01)
router.post(
  '/:id/publish',
  requirePermissions('documents.review', 'documents.publish'),
  async (req: Request, res: Response) => handleApproveAndPublishDocument(req, res, 'publish')
);

// POST /api/documents/:id/archive — CHỈ cho phép lưu trữ DRAFT, REJECTED, WITHDRAWN; CẤM gỡ PUBLISHED (P0-02)
router.post('/:id/archive', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : null;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (!canUserManageDocumentInScope(existing, currentUser)) {
        throw new Error('DEPARTMENT_SCOPE_VIOLATION');
      }
      if (existing.status === DocumentStatus.ARCHIVED) return existing;
      if (existing.status === DocumentStatus.PUBLISHED) {
        throw new Error('USE_WITHDRAW_FOR_PUBLISHED');
      }
      if (existing.status === DocumentStatus.PENDING_REVIEW) {
        throw new Error('CANNOT_ARCHIVE_PENDING_REVIEW');
      }

      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.ARCHIVED,
          archivedById: currentUser.id,
          archivedAt: new Date(),
          archiveReason: reason,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_ARCHIVED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: sanitizeDocumentForViewer(updated, currentUser), message: 'Lưu trữ tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền lưu trữ tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'USE_WITHDRAW_FOR_PUBLISHED') {
      return res.status(409).json({
        success: false,
        code: 'USE_WITHDRAW_FOR_PUBLISHED',
        data: null,
        message: 'Không thể lưu trữ trực tiếp tài liệu đang phát hành (PUBLISHED). Vui lòng dùng quy trình thu hồi (POST /api/documents/:id/withdraw) kèm quyền documents.withdraw và lý do bắt buộc.',
      });
    }
    if (error?.message === 'CANNOT_ARCHIVE_PENDING_REVIEW') {
      return res.status(409).json({
        success: false,
        code: 'CANNOT_ARCHIVE_PENDING_REVIEW',
        data: null,
        message: 'Không thể lưu trữ tài liệu đang chờ phê duyệt (PENDING_REVIEW).',
      });
    }
    console.error('[Documents Error - POST /:id/archive]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/ingest (feature-flagged: RAG_INGESTION_ENABLED=true; default OFF)
router.post('/:id/ingest', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    if (!isRagIngestionEnabled()) {
      return res.status(503).json({
        success: false,
        code: 'RAG_INGESTION_DISABLED',
        data: null,
        message: 'Tính năng trích xuất nội dung tài liệu (RAG_INGESTION_ENABLED) đang tắt.',
      });
    }

    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const result = await runDocumentIngestion(id, { actor: currentUser });
    if (result.disabled || !result.outcome) {
      return res.status(503).json({
        success: false,
        code: 'RAG_INGESTION_DISABLED',
        data: null,
        message: 'Tính năng trích xuất nội dung tài liệu (RAG_INGESTION_ENABLED) đang tắt.',
      });
    }

    await writeAuditLog({
      ...auditCtx,
      action: 'DOCUMENT_INGESTED',
      entityType: 'BuildingDocument',
      entityId: id,
      severity: result.outcome.status === DocumentIngestionStatus.FAILED ? AuditSeverity.WARNING : AuditSeverity.INFO,
      afterData: {
        ingestionStatus: result.outcome.status,
        sectionCount: result.outcome.sections.length,
        pageCount: result.outcome.pageCount ?? null,
        contentSha256: result.outcome.contentSha256,
        errorCode: result.outcome.errorCode ?? null,
      },
    });

    return res.status(200).json({
      success: true,
      data: {
        documentId: id,
        ingestionStatus: result.outcome.status,
        sectionCount: result.outcome.sections.length,
        sections: result.outcome.sections.map((s) => ({
          sectionId: s.sectionId,
          level: s.level,
          heading: s.heading,
          headingPath: s.headingPath,
          hasTable: s.hasTable,
          startLine: s.startLine,
          endLine: s.endLine,
        })),
        contentSha256: result.outcome.contentSha256,
        errorMessage: result.outcome.errorMessage ?? null,
      },
      message: 'Hoàn tất bước trích xuất nội dung tài liệu (Wave 1).',
    });
  } catch (error: any) {
    if (error?.message === 'DOCUMENT_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    }
    if (error?.message === 'DEPARTMENT_SCOPE_VIOLATION') {
      return res.status(403).json({
        success: false,
        code: 'DEPARTMENT_SCOPE_VIOLATION',
        data: null,
        message: 'Bạn không có quyền trích xuất tài liệu thuộc phòng ban khác.',
      });
    }
    if (error?.message === 'IMMUTABLE_DOCUMENT') {
      return res.status(409).json({
        success: false,
        code: 'IMMUTABLE_DOCUMENT',
        data: null,
        message: 'Chỉ được chạy trích xuất tài liệu ở trạng thái DRAFT hoặc REJECTED.',
      });
    }
    console.error('[Documents Error - POST /:id/ingest]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trích xuất nội dung tài liệu.' });
  }
});

// POST /api/documents/:id/reindex — ADMIN-only manual indexing trigger (feature-flagged: RAG_INDEXING_ENABLED=true; default OFF)
router.post('/:id/reindex', async (req: Request, res: Response) => {
  try {
    const currentUser = req.user;
    if (!currentUser || currentUser.role !== Role.ADMIN) {
      return res.status(403).json({
        success: false,
        code: 'ADMIN_ONLY_ENDPOINT',
        data: null,
        message: 'Chỉ Quản trị viên (ADMIN) mới có quyền lập lại chỉ mục tìm kiếm/vector cho tài liệu.',
      });
    }

    if (!isRagIndexingEnabled()) {
      return res.status(503).json({
        success: false,
        code: 'RAG_INDEXING_DISABLED',
        data: null,
        message: 'Tính năng lập chỉ mục tài liệu (RAG_INDEXING_ENABLED) đang tạm tắt.',
      });
    }

    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });
    }

    const force = Boolean(req.body?.force);
    const result = await indexDocument(id, { force });

    const auditCtx = buildAuditContextFromRequest(req);
    await writeAuditLog({
      ...auditCtx,
      action: 'DOCUMENT_REINDEXED',
      entityType: 'BuildingDocument',
      entityId: id,
      severity:
        result.status === 'FAILED' || result.status === 'STALE_SOURCE'
          ? AuditSeverity.WARNING
          : AuditSeverity.INFO,
      afterData: {
        status: result.status,
        retryable: result.retryable ?? false,
        chunkCount: result.chunkCount,
        embeddedCount: result.embeddedCount,
        sourceType: result.sourceType ?? null,
        tokenCountMode: result.tokenCountMode ?? null,
        modelName: result.modelName ?? null,
        contentHash: result.contentHash ?? null,
        latestContentHash: result.latestContentHash ?? null,
        force,
        errorMessage: result.errorMessage ?? null,
      },
    });

    if (result.status === 'STALE_SOURCE') {
      return res.status(409).json({
        success: false,
        code: 'STALE_SOURCE_RETRYABLE',
        data: result,
        message: 'Nguồn tài liệu đã thay đổi trong lúc lập chỉ mục. Không ghi dữ liệu cũ; vui lòng thử lập chỉ mục lại.',
      });
    }

    return res.status(200).json({
      success: true,
      data: result,
      message:
        result.status === 'INDEXED'
          ? 'Đã lập chỉ mục đầy đủ (FTS + Vector) cho tài liệu.'
          : result.status === 'SKIPPED_UNCHANGED'
            ? 'Tài liệu đã được lập chỉ mục với cùng nội dung và mô hình, bỏ qua xử lý lại.'
            : result.status === 'PARTIAL'
              ? 'Đã lập chỉ mục một phần (FTS sẵn sàng; embedding tạm thời lỗi).'
              : result.status === 'NOT_ELIGIBLE'
                ? 'Tài liệu hiện không đủ điều kiện lập chỉ mục cư dân (đã xóa các đoạn cũ nếu có).'
                : 'Không thể lập chỉ mục tài liệu.',
    });
  } catch (error: any) {
    if (error?.message === 'DOCUMENT_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    }
    console.error('[Documents Error - POST /:id/reindex]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lập chỉ mục tài liệu.' });
  }
});

export default router;
