// =========================================================================
// PHÂN HỆ TÀI LIỆU TÒA NHÀ (BUILDING DOCUMENTS — /api/documents)
// Prompt 5/10:
//   - Lifecycle DRAFT -> PUBLISHED -> ARCHIVED (không sửa phá hủy bản đã phát hành; dùng versioning)
//   - STAFF_ONLY tuyệt đối chặn RESIDENT ở cả list, detail và download signed URL
//   - Không trả trực tiếp URL public Cloudinary; luôn cấp Signed URL qua /download hoặc /api/media/access
//   - FOR UPDATE lock chống race condition publish vs archive; AuditLog đầy đủ
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  DocumentCategory,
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
  validateUpdateDocumentInput,
} from './documents.validator';
import {
  buildResidentEffectiveDocumentWhere,
  isDocumentAccessibleToResident,
} from './documents.policy';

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
    const currentUser = req.user!;

    if (currentUser.role === Role.RESIDENT) {
      Object.assign(where, buildResidentEffectiveDocumentWhere(new Date()));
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

    if (req.query.category !== undefined && req.query.category !== '') {
      const c = String(req.query.category).trim().toUpperCase();
      if (!VALID_DOC_CATEGORIES.includes(c as DocumentCategory)) {
        return res.status(400).json({ success: false, data: null, message: 'Danh mục tài liệu không hợp lệ.' });
      }
      where.category = c;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { title: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
      ];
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

// GET /api/documents/:id/download — cấp Signed Access URL có thời hạn (chặn STAFF_ONLY/DRAFT cho resident)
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

// POST /api/documents (tạo bản nháp DRAFT; hỗ trợ previousVersionId để tạo phiên bản mới)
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
      if (input.previousVersionId) {
        const prev = await tx.buildingDocument.findUnique({ where: { id: input.previousVersionId } });
        if (!prev) throw new Error('PREV_DOC_NOT_FOUND');
        version = prev.version + 1;
      }

      if (input.mediaAssetId) {
        const allowReuse = hasRequestPermission(req.user, 'media.view_all');
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: input.mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: allowReuse && Boolean(input.previousVersionId),
          dbClient: tx,
        });
        if (!check.isValid) {
          throw new Error(`INVALID_MEDIA: ${check.error}`);
        }
      }

      const doc = await tx.buildingDocument.create({
        data: {
          title: input.title,
          category: input.category,
          description: input.description,
          content: input.content,
          visibility: input.visibility,
          status: DocumentStatus.DRAFT,
          version,
          previousVersionId: input.previousVersionId,
          mediaAssetId: input.mediaAssetId,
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

      const nextFrom = Object.prototype.hasOwnProperty.call(input, 'effectiveFrom') ? input.effectiveFrom : existing.effectiveFrom;
      const nextTo = Object.prototype.hasOwnProperty.call(input, 'effectiveTo') ? input.effectiveTo : existing.effectiveTo;
      if (nextFrom && nextTo && nextTo < nextFrom) throw new Error('INVALID_DATES');

      const nextMediaId = Object.prototype.hasOwnProperty.call(input, 'mediaAssetId') ? input.mediaAssetId : existing.mediaAssetId;
      const nextContent = Object.prototype.hasOwnProperty.call(input, 'content') ? input.content : existing.content;
      if (!nextContent && !nextMediaId) throw new Error('EMPTY_CONTENT');

      if (Object.prototype.hasOwnProperty.call(input, 'mediaAssetId') && input.mediaAssetId) {
        const check = await verifyDocumentMediaOwnership({
          mediaAssetId: input.mediaAssetId,
          userId: req.user!.id,
          dbClient: tx,
        });
        if (!check.isValid) throw new Error(`INVALID_MEDIA: ${check.error}`);
      }

      const saved = await tx.buildingDocument.update({
        where: { id },
        data: input,
        include: DOC_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'DOCUMENT_UPDATED',
          entityType: 'BuildingDocument',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { title: existing.title, visibility: existing.visibility, category: existing.category },
          afterData: { title: saved.title, visibility: saved.visibility, category: saved.category },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: sanitizeDocument(updated), message: 'Cập nhật bản nháp tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'IMMUTABLE_DOCUMENT') return res.status(409).json({ success: false, data: null, message: 'Không thể chỉnh sửa tài liệu đã phát hành hoặc đã lưu trữ. Vui lòng tạo phiên bản mới.' });
    if (error?.message === 'INVALID_DATES') return res.status(400).json({ success: false, data: null, message: 'effectiveTo phải lớn hơn hoặc bằng effectiveFrom.' });
    if (error?.message === 'EMPTY_CONTENT') return res.status(400).json({ success: false, data: null, message: 'Tài liệu phải có nội dung văn bản hoặc tệp đính kèm.' });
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

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.buildingDocument.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === DocumentStatus.ARCHIVED) throw new Error('ALREADY_ARCHIVED');
      if (existing.status === DocumentStatus.PUBLISHED) return existing;

      const saved = await tx.buildingDocument.update({
        where: { id },
        data: {
          status: DocumentStatus.PUBLISHED,
          publishedById: req.user!.id,
          publishedAt: new Date(),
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
          afterData: { status: saved.status, visibility: saved.visibility, version: saved.version },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: sanitizeDocument(updated), message: 'Phát hành tài liệu thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài liệu.' });
    if (error?.message === 'ALREADY_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Tài liệu đã được lưu trữ, không thể phát hành.' });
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

export default router;
