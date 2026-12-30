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
  buildResidentEffectiveDocumentWhere,
  classifyDocumentEffectiveState,
  computeAdjustedEffectiveTo,
  doEffectiveWindowsOverlap,
  isDocumentAccessibleToResident,
} from './documents.policy';
import {
  buildDocumentValidationChecklist,
  extractDocumentPreviewAndPersist,
  isRagIngestionEnabled,
  runDocumentIngestion,
} from './ingestion/document-ingestion.service';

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

function sanitizeDocumentForViewer(doc: any, isResident: boolean, now: Date = new Date()) {
  if (isResident) {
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

// GET /api/documents/summary — Thống kê cho bảng điều khiển Quản lý tri thức AI (chặn RESIDENT)
router.get('/summary', requirePermissions('documents.view'), async (req: Request, res: Response) => {
  try {
    if (req.user!.role === Role.RESIDENT) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Cư dân không có quyền xem thống kê quản trị tài liệu.',
      });
    }

    const now = new Date();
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
      prisma.buildingDocument.count(),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.DRAFT } }),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.PENDING_REVIEW } }),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.PUBLISHED } }),
      prisma.buildingDocument.count({
        where: {
          status: DocumentStatus.PUBLISHED,
          AND: [
            { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: now } }] },
            { OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }] },
          ],
        },
      }),
      prisma.buildingDocument.count({
        where: {
          status: DocumentStatus.PUBLISHED,
          effectiveFrom: { gt: now },
        },
      }),
      prisma.buildingDocument.count({
        where: {
          status: DocumentStatus.PUBLISHED,
          effectiveTo: { lt: now },
        },
      }),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.REJECTED } }),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.WITHDRAWN } }),
      prisma.buildingDocument.count({ where: { status: DocumentStatus.ARCHIVED } }),
      prisma.buildingDocument.count({
        where: {
          ingestionStatus: {
            in: [DocumentIngestionStatus.NEEDS_MANUAL_REVIEW, DocumentIngestionStatus.FAILED],
          },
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
});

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
      data: docs.map((d) => sanitizeDocumentForViewer(d, isResident, now)),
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

    const isResident = req.user!.role === Role.RESIDENT;
    const now = new Date();

    if (isResident && !isDocumentAccessibleToResident(doc, now)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền truy cập tài liệu nội bộ, chưa phát hành hoặc ngoài thời gian hiệu lực.',
      });
    }

    if (isResident) {
      return res.status(200).json({
        success: true,
        data: sanitizeDocumentForViewer(doc, true, now),
        message: 'Lấy chi tiết tài liệu thành công.',
      });
    }

    // Staff/Admin/BQT: tải thêm lịch sử phiên bản, AuditLog và checklist xác thực
    const versionWhere: any = doc.documentCode
      ? { documentCode: doc.documentCode }
      : {
          OR: [
            { id: doc.id },
            ...(doc.previousVersionId ? [{ id: doc.previousVersionId }] : []),
            { previousVersionId: doc.id },
          ],
        };

    const [versions, auditHistory] = await Promise.all([
      prisma.buildingDocument.findMany({
        where: versionWhere,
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
          createdBy: { select: USER_META_SELECT },
          reviewedBy: { select: USER_META_SELECT },
        },
      }),
      prisma.auditLog.findMany({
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
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        ...sanitizeDocumentForViewer(doc, false, now),
        versions: versions.map((v) => ({
          ...v,
          effectiveState: classifyDocumentEffectiveState(v, now),
        })),
        auditHistory,
        validationChecklist: buildDocumentValidationChecklist(doc),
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

    if (req.user!.role === Role.RESIDENT && !isDocumentAccessibleToResident(doc, new Date())) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền tải tài liệu nội bộ, chưa phát hành hoặc ngoài thời gian hiệu lực.',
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

// POST /api/documents (tạo bản nháp DRAFT; hỗ trợ previousVersionId chống fork & kế thừa documentCode)
router.post('/', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateDocumentInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const created = await prisma.$transaction(async (tx) => {
      let version = 1;
      let resolvedDocumentCode = input.documentCode;

      if (input.previousVersionId) {
        // Lock parent row to prevent concurrent version forks
        await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${input.previousVersionId} FOR UPDATE`;
        const prev = await tx.buildingDocument.findUnique({ where: { id: input.previousVersionId } });
        if (!prev) throw new Error('PREV_DOC_NOT_FOUND');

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
        version = prev.version + 1;
      }

      if (input.mediaAssetId) {
        const allowReuse = hasRequestPermission(req.user, 'media.view_all');
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: input.mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: allowReuse && Boolean(input.previousVersionId),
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
          ownerDepartment: input.ownerDepartment ?? req.user!.department ?? null,
          lastReviewedAt: input.lastReviewedAt,
          visibility: input.visibility,
          status: DocumentStatus.DRAFT,
          version,
          previousVersionId: input.previousVersionId,
          mediaAssetId: input.mediaAssetId,
          ingestionStatus: DocumentIngestionStatus.NOT_PROCESSED,
          createdById: req.user!.id,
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
      data: sanitizeDocumentForViewer(created, false),
      message: 'Tạo bản nháp tài liệu thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'PREV_DOC_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phiên bản tài liệu trước đó.' });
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
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        throw new Error('IMMUTABLE_DOCUMENT');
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
        const allowReuse = hasRequestPermission(req.user, 'media.view_all') && !mediaChanged;
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: nextMediaId,
          userId: req.user!.id,
          allowExistingSharedByPermission: allowReuse,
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

    return res.status(200).json({ success: true, data: sanitizeDocumentForViewer(updated, false), message: 'Cập nhật bản nháp tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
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

// POST /api/documents/:id/extract-preview — Trích xuất xem trước nội dung (không ghi đè nguồn gốc)
router.post(
  '/:id/extract-preview',
  requireAnyPermissions('documents.manage', 'documents.review'),
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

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

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== DocumentStatus.DRAFT && existing.status !== DocumentStatus.REJECTED) {
        throw new Error('IMMUTABLE_DOCUMENT');
      }

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          manualTranscriptionText: check.sanitized!,
          manualTranscriptionById: req.user!.id,
          manualTranscriptionAt: now,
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
      data: sanitizeDocumentForViewer(updated, false),
      message: 'Đã lưu bản chép tay (tách biệt với tệp gốc bất biến).',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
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

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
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
          submittedById: req.user!.id,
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
            version: saved.version,
          },
        },
        tx
      );

      const audiences = normalizeAudienceEntries([
        { targetType: NotificationAudienceType.ROLE, targetRole: Role.ADMIN },
        { targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: StaffDepartment.RECEPTION },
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
          authorId: req.user!.id,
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
      data: sanitizeDocumentForViewer(result.doc, false),
      message: 'Đã gửi tài liệu vào hàng đợi phê duyệt.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể gửi duyệt tài liệu ở trạng thái DRAFT hoặc REJECTED.' });
    if (error?.message?.startsWith('SUBMIT_INVALID:')) return res.status(400).json({ success: false, data: null, message: error.message.replace('SUBMIT_INVALID: ', '') });
    console.error('[Documents Error - POST /:id/submit-review]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/approve — Phê duyệt & phát hành (PENDING_REVIEW -> PUBLISHED; Maker-Checker chặt chẽ, KHÔNG bypass ADMIN)
router.post(
  '/:id/approve',
  requirePermissions('documents.review', 'documents.publish'),
  async (req: Request, res: Response) => {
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

      const auditCtx = buildAuditContextFromRequest(req);
      const result = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
        const existing = await tx.buildingDocument.findUnique({ where: { id } });
        if (!existing) throw new Error('NOT_FOUND');
        if (existing.status !== DocumentStatus.PENDING_REVIEW) {
          throw new Error('NOT_PENDING_REVIEW');
        }
        if (isMakerCheckerViolation(existing, req.user!.id)) {
          throw new Error('MAKER_CHECKER_VIOLATION');
        }
        return publishDocumentWithLockTx(tx, existing, req.user!.id, auditCtx, {
          action: 'DOCUMENT_APPROVED_AND_PUBLISHED',
          setReviewed: true,
          reviewNote: optionalNote,
        });
      });

      return res.status(200).json({
        success: true,
        data: sanitizeDocumentForViewer(result.doc, false),
        meta: { autoAdjustedVersions: result.autoAdjustedVersions },
        message: 'Phê duyệt và phát hành tài liệu thành công.',
      });
    } catch (error: any) {
      if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
      if (error?.message === 'NOT_PENDING_REVIEW') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể phê duyệt tài liệu đang ở trạng thái PENDING_REVIEW.' });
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
        return res.status(400).json({ success: false, data: null, message: error.message.replace('PUBLISH_INVALID: ', '') });
      }
      console.error('[Documents Error - POST /:id/approve]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
    }
  }
);

// POST /api/documents/:id/reject — Từ chối tài liệu chờ duyệt (bắt buộc lý do, Maker-Checker)
router.post('/:id/reject', requirePermissions('documents.review'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Lý do từ chối');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_REVIEW_REASON', data: null, message: reasonCheck.error });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== DocumentStatus.PENDING_REVIEW) throw new Error('NOT_PENDING_REVIEW');
      if (isMakerCheckerViolation(existing, req.user!.id)) throw new Error('MAKER_CHECKER_VIOLATION');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.REJECTED,
          reviewedById: req.user!.id,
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
      data: sanitizeDocumentForViewer(updated, false),
      message: 'Đã từ chối tài liệu.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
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

// POST /api/documents/:id/request-changes — Yêu cầu chỉnh sửa (PENDING_REVIEW -> DRAFT, bắt buộc lý do, Maker-Checker)
router.post('/:id/request-changes', requirePermissions('documents.review'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Nội dung yêu cầu chỉnh sửa');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_REVIEW_REASON', data: null, message: reasonCheck.error });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== DocumentStatus.PENDING_REVIEW) throw new Error('NOT_PENDING_REVIEW');
      if (isMakerCheckerViolation(existing, req.user!.id)) throw new Error('MAKER_CHECKER_VIOLATION');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.DRAFT,
          reviewedById: req.user!.id,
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
      data: sanitizeDocumentForViewer(updated, false),
      message: 'Đã chuyển tài liệu về bản nháp kèm yêu cầu chỉnh sửa.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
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

// POST /api/documents/:id/withdraw — Thu hồi tài liệu đang phát hành (PUBLISHED -> WITHDRAWN, bắt buộc lý do)
router.post('/:id/withdraw', requirePermissions('documents.withdraw'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });

    const reasonCheck = validateReviewDecisionReason(req.body?.reason, 'Lý do thu hồi');
    if (!reasonCheck.isValid || !reasonCheck.sanitized) {
      return res.status(400).json({ success: false, code: 'INVALID_WITHDRAW_REASON', data: null, message: reasonCheck.error });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== DocumentStatus.PUBLISHED) throw new Error('NOT_PUBLISHED');

      const now = new Date();
      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.WITHDRAWN,
          withdrawnById: req.user!.id,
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
      data: sanitizeDocumentForViewer(updated, false),
      message: 'Đã thu hồi tài liệu đang phát hành.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'NOT_PUBLISHED') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể thu hồi tài liệu đang ở trạng thái PUBLISHED.' });
    console.error('[Documents Error - POST /:id/withdraw]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/publish (tương thích ngược cho DRAFT -> PUBLISHED; PENDING_REVIEW bắt buộc documents.review + Maker-Checker)
router.post('/:id/publish', requirePermissions('documents.publish'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === DocumentStatus.ARCHIVED) throw new Error('ALREADY_ARCHIVED');
      if (existing.status === DocumentStatus.WITHDRAWN) throw new Error('ALREADY_WITHDRAWN');
      if (existing.status === DocumentStatus.REJECTED) throw new Error('ALREADY_REJECTED');
      if (existing.status === DocumentStatus.PUBLISHED) {
        return { doc: existing, autoAdjustedVersions: [] as Array<{ id: number; version: number; newEffectiveTo: string }> };
      }

      if (existing.status === DocumentStatus.PENDING_REVIEW) {
        if (!hasRequestPermission(req.user, 'documents.review')) {
          throw new Error('REVIEW_PERMISSION_REQUIRED');
        }
        if (isMakerCheckerViolation(existing, req.user!.id)) {
          throw new Error('MAKER_CHECKER_VIOLATION');
        }
      }

      return publishDocumentWithLockTx(tx, existing, req.user!.id, auditCtx, {
        action: existing.status === DocumentStatus.PENDING_REVIEW ? 'DOCUMENT_APPROVED_AND_PUBLISHED' : 'DOCUMENT_PUBLISHED',
        setReviewed: existing.status === DocumentStatus.PENDING_REVIEW,
      });
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocumentForViewer(result.doc, false),
      meta: { autoAdjustedVersions: result.autoAdjustedVersions },
      message: 'Phát hành tài liệu thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'ALREADY_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Tài liệu đã được lưu trữ, không thể phát hành.' });
    if (error?.message === 'ALREADY_WITHDRAWN') return res.status(409).json({ success: false, data: null, message: 'Tài liệu đã bị thu hồi, không thể phát hành lại. Vui lòng tạo phiên bản mới.' });
    if (error?.message === 'ALREADY_REJECTED') return res.status(409).json({ success: false, data: null, message: 'Tài liệu đã bị từ chối. Vui lòng chỉnh sửa và gửi duyệt lại.' });
    if (error?.message === 'REVIEW_PERMISSION_REQUIRED') return res.status(403).json({ success: false, data: null, message: 'Tài liệu đang chờ duyệt bắt buộc quyền documents.review.' });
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
    console.error('[Documents Error - POST /:id/publish]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/documents/:id/archive
router.post('/:id/archive', requirePermissions('documents.manage'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID tài liệu không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : null;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === DocumentStatus.ARCHIVED) return existing;

      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.ARCHIVED,
          archivedById: req.user!.id,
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

    return res.status(200).json({ success: true, data: sanitizeDocumentForViewer(updated, false), message: 'Lưu trữ tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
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

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await runDocumentIngestion(id);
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
    console.error('[Documents Error - POST /:id/ingest]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trích xuất nội dung tài liệu.' });
  }
});

export default router;
