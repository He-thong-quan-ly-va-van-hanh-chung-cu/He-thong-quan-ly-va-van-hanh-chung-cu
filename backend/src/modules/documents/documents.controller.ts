// =========================================================================
// PHÂN HỆ TÀI LIỆU TÒA NHÀ (BUILDING DOCUMENTS — /api/documents)
// Prompt 5/10 & RAG Wave 1/4:
//   - Lifecycle DRAFT -> PUBLISHED -> ARCHIVED (không sửa phá hủy bản đã phát hành; dùng versioning)
//   - INTERNAL_SOP và STAFF_ONLY tuyệt đối chặn RESIDENT ở list, detail, download & media/access
//   - Không trả trực tiếp URL public Cloudinary; luôn cấp Signed URL qua /download kèm Cache-Control: private, no-store
//   - Chống version fork (parent FOR UPDATE + unique previousVersionId), kế thừa documentCode
//   - Kiểm tra provenance bắt buộc & không chồng lấn cửa sổ hiệu lực UTC khi publish
//   - FOR UPDATE lock chống race condition publish vs archive; AuditLog đầy đủ
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  DocumentCategory,
  DocumentIngestionStatus,
  DocumentStatus,
  DocumentVisibility,
  Role,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { verifyDocumentMediaOwnership } from '../media/services/media-permission.service';
import { generateSignedAccessUrl } from '../media/services/media-upload.service';
import {
  VALID_DOC_CATEGORIES,
  VALID_DOC_STATUSES,
  VALID_DOC_VISIBILITIES,
  validateCreateDocumentInput,
  validateDocumentForPublish,
  validateUpdateDocumentInput,
} from './documents.validator';
import {
  buildResidentEffectiveDocumentWhere,
  computeAdjustedEffectiveTo,
  doEffectiveWindowsOverlap,
  isDocumentAccessibleToResident,
} from './documents.policy';
import {
  isRagIngestionEnabled,
  runDocumentIngestion,
} from './ingestion/document-ingestion.service';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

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
  createdBy: { select: { id: true, fullName: true } },
  publishedBy: { select: { id: true, fullName: true } },
  archivedBy: { select: { id: true, fullName: true } },
};

function sanitizeDocument(doc: any) {
  return {
    ...doc,
    hasAttachment: Boolean(doc.mediaAssetId),
  };
}

// GET /api/documents
router.get('/', requirePermissions('documents.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) return res.status(400).json({ success: false, data: null, message: pag.error });

    const where: any = {};
    const andFilters: any[] = [];
    const currentUser = req.user!;

    if (req.query.category !== undefined && req.query.category !== '') {
      const c = String(req.query.category).trim().toUpperCase();
      if (!VALID_DOC_CATEGORIES.includes(c as DocumentCategory)) {
        return res.status(400).json({ success: false, data: null, message: 'Danh mục tài liệu không hợp lệ.' });
      }
      if (currentUser.role === Role.RESIDENT && c === DocumentCategory.INTERNAL_SOP) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: { page: pag.page, limit: pag.limit, total: 0, totalPages: 1 },
          message: 'Lấy danh sách tài liệu tòa nhà thành công.',
        });
      }
      andFilters.push({ category: c });
    }

    if (currentUser.role === Role.RESIDENT) {
      const baseResidentWhere = buildResidentEffectiveDocumentWhere(new Date());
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
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      andFilters.push({
        OR: [
          { title: { contains: term, mode: 'insensitive' } },
          { description: { contains: term, mode: 'insensitive' } },
          { documentCode: { contains: term, mode: 'insensitive' } },
        ],
      });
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
      data: docs.map(sanitizeDocument),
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

    if (req.user!.role === Role.RESIDENT && !isDocumentAccessibleToResident(doc, new Date())) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền truy cập tài liệu nội bộ, chưa phát hành hoặc ngoài thời gian hiệu lực.',
      });
    }

    return res.status(200).json({ success: true, data: sanitizeDocument(doc), message: 'Lấy chi tiết tài liệu thành công.' });
  } catch (error: any) {
    console.error('[Documents Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// GET /api/documents/:id/download — cấp Signed Access URL có thời hạn (chặn INTERNAL_SOP/STAFF_ONLY/DRAFT cho resident)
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
          action: 'DOCUMENT_CREATED',
          entityType: 'BuildingDocument',
          entityId: doc.id,
          severity: AuditSeverity.INFO,
          afterData: {
            title: doc.title,
            documentCode: doc.documentCode,
            category: doc.category,
            visibility: doc.visibility,
            version: doc.version,
            status: doc.status,
          },
        },
        tx
      );
      return doc;
    });

    return res.status(201).json({
      success: true,
      data: sanitizeDocument(created),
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

// PUT /api/documents/:id (chỉ cho sửa bản DRAFT; tài liệu đã PUBLISHED/ARCHIVED phải tạo version mới)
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
      if (existing.status !== DocumentStatus.DRAFT) throw new Error('IMMUTABLE_DOCUMENT');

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
      const contentChanged = Object.prototype.hasOwnProperty.call(input, 'content') && input.content !== existing.content;
      if (contentChanged || (mediaChanged && input.mediaAssetId !== existing.mediaAssetId)) {
        updateData.extractedText = null;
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
          },
          afterData: {
            title: saved.title,
            documentCode: saved.documentCode,
            visibility: saved.visibility,
            category: saved.category,
          },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: sanitizeDocument(updated), message: 'Cập nhật bản nháp tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'IMMUTABLE_DOCUMENT') return res.status(409).json({ success: false, data: null, message: 'Không thể chỉnh sửa tài liệu đã phát hành hoặc đã lưu trữ. Vui lòng tạo phiên bản mới.' });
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

// POST /api/documents/:id/publish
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
      if (existing.status === DocumentStatus.PUBLISHED) return { doc: existing, autoAdjustedVersions: [] as Array<{ id: number; version: number; newEffectiveTo: string }> };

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
        where: { id },
        data: {
          status: DocumentStatus.PUBLISHED,
          publishedById: req.user!.id,
          publishedAt: now,
          lastReviewedAt: existing.lastReviewedAt ?? now,
        },
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_PUBLISHED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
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
    });

    return res.status(200).json({
      success: true,
      data: sanitizeDocument(result.doc),
      meta: { autoAdjustedVersions: result.autoAdjustedVersions },
      message: 'Phát hành tài liệu thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'ALREADY_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Tài liệu đã được lưu trữ, không thể phát hành.' });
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

    return res.status(200).json({ success: true, data: sanitizeDocument(updated), message: 'Lưu trữ tài liệu thành công.' });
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
