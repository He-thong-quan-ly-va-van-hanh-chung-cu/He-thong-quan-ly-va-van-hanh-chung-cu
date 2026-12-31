// =========================================================================
// RAG WAVE 1/4 — DOCUMENT INGESTION SERVICE (FEATURE-FLAGGED)
// Default OFF: RAG_INGESTION_ENABLED !== 'true'
// Extracts & normalizes Markdown/Text/PDF content ONLY.
// NO embeddings, NO DocumentChunk, NO vector DB, NO LLM calls.
// =========================================================================

import { DocumentIndexingStatus, DocumentIngestionStatus, DocumentStatus } from '@prisma/client';
import prisma from '../../../database/prisma';
import {
  DocumentIngestionOutcome,
  MAX_INGESTION_ERROR_LENGTH,
  MAX_PDF_BYTES,
  PDF_EXTRACT_TIMEOUT_MS,
} from './ingestion.types';
import { generateSignedAccessUrl } from '../../media/services/media-upload.service';
import { canUserManageDocumentInScope, type DocumentScopeActor } from '../documents.policy';
import { validateDocumentForPublish } from '../documents.validator';
import { parseMarkdownDocument } from './markdown.parser';
import { extractPdfTextSafe, PdfExtractOptions } from './pdf.extractor';

export function isRagIngestionEnabled(): boolean {
  return String(process.env.RAG_INGESTION_ENABLED || '').trim().toLowerCase() === 'true';
}

export function sanitizeIngestionError(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/(api[_-]?secret|api[_-]?key|password|token|authorization)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/postgresql:\/\/[^\s]+/gi, 'postgresql://[REDACTED]')
    .replace(/[A-Za-z]:\\[^\s]+/g, '[PATH]')
    .replace(/\/(?:Users|home|var|etc|app|usr)\/[^\s]+/g, '[PATH]')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > MAX_INGESTION_ERROR_LENGTH
    ? `${cleaned.slice(0, MAX_INGESTION_ERROR_LENGTH - 3)}...`
    : cleaned;
}

export async function ingestDocumentSource(input: {
  content?: string | null;
  pdfBuffer?: Buffer | null;
  pdfOptions?: PdfExtractOptions;
}): Promise<DocumentIngestionOutcome> {
  if (input.pdfBuffer) {
    const pdfRes = await extractPdfTextSafe(input.pdfBuffer, input.pdfOptions);
    if (pdfRes.status === 'EXTRACTED' && pdfRes.extractedText) {
      const parsed = parseMarkdownDocument(pdfRes.extractedText);
      return {
        status: DocumentIngestionStatus.EXTRACTED,
        extractedText: parsed.normalizedText,
        contentSha256: pdfRes.contentSha256,
        sections: parsed.sections,
        pageCount: pdfRes.pageCount,
        errorMessage: null,
      };
    }
    return {
      status:
        pdfRes.status === 'NEEDS_MANUAL_REVIEW'
          ? DocumentIngestionStatus.NEEDS_MANUAL_REVIEW
          : DocumentIngestionStatus.FAILED,
      extractedText: null,
      contentSha256: null,
      sections: [],
      pageCount: pdfRes.pageCount,
      errorCode: pdfRes.errorCode,
      errorMessage: sanitizeIngestionError(pdfRes.errorMessage),
    };
  }

  if (typeof input.content === 'string' && input.content.trim().length > 0) {
    const parsed = parseMarkdownDocument(input.content);
    return {
      status: DocumentIngestionStatus.EXTRACTED,
      extractedText: parsed.normalizedText,
      contentSha256: parsed.contentSha256,
      sections: parsed.sections,
      errorMessage: null,
    };
  }

  return {
    status: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
    extractedText: null,
    contentSha256: null,
    sections: [],
    errorCode: 'NO_LOCAL_EXTRACTABLE_SOURCE',
    errorMessage: sanitizeIngestionError(
      'Tài liệu không có nội dung văn bản trực tiếp hoặc tệp PDF khả dụng để trích xuất.'
    ),
  };
}

async function resolveAttachmentOrContentOutcome(
  doc: {
    content?: string | null;
    mediaAsset?: {
      id: number;
      publicId: string;
      resourceType: string;
      deliveryType: string;
      format: string | null;
      bytes: number;
      isConfirmed: boolean;
    } | null;
  },
  options: {
    pdfBuffer?: Buffer | null;
    pdfOptions?: PdfExtractOptions;
    fetchPdfBytes?: (mediaAsset: any) => Promise<{ buffer: Buffer | null; error?: string }>;
  } = {}
): Promise<{ outcome: DocumentIngestionOutcome; pageCount: number | null }> {
  if (options.pdfBuffer) {
    const outcome = await ingestDocumentSource({
      pdfBuffer: options.pdfBuffer,
      pdfOptions: options.pdfOptions,
    });
    return { outcome, pageCount: outcome.pageCount ?? null };
  }

  // P1-01: Khi có tệp đính kèm, LUÔN ưu tiên xử lý tệp đính kèm (PDF/ảnh),
  // KHÔNG cho phép trường `content` tự do bỏ qua bước trích xuất PDF/kiểm tra ảnh.
  if (doc.mediaAsset && doc.mediaAsset.isConfirmed) {
    const fmt = String(doc.mediaAsset.format || '').toLowerCase();
    const rType = String(doc.mediaAsset.resourceType || '').toLowerCase();
    if (fmt === 'pdf' || rType === 'raw') {
      const fetcher = options.fetchPdfBytes ?? defaultFetchPdfFromSignedMedia;
      const fetched = await fetcher(doc.mediaAsset);
      if (!fetched.buffer) {
        return {
          outcome: {
            status: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
            extractedText: null,
            contentSha256: null,
            sections: [],
            pageCount: undefined,
            errorCode: 'PDF_FETCH_UNAVAILABLE',
            errorMessage: sanitizeIngestionError(
              fetched.error || 'Không thể tải tệp PDF để trích xuất; cần rà soát thủ công.'
            ),
          },
          pageCount: null,
        };
      }
      const outcome = await ingestDocumentSource({
        pdfBuffer: fetched.buffer,
        pdfOptions: options.pdfOptions,
      });
      return { outcome, pageCount: outcome.pageCount ?? null };
    }
    if (['jpg', 'jpeg', 'png', 'webp'].includes(fmt) || rType === 'image') {
      return {
        outcome: {
          status: DocumentIngestionStatus.NEEDS_MANUAL_REVIEW,
          extractedText: null,
          contentSha256: null,
          sections: [],
          errorCode: 'IMAGE_MANUAL_REVIEW_REQUIRED',
          errorMessage: sanitizeIngestionError(
            'Tệp đính kèm dạng hình ảnh không hỗ trợ OCR tự động; vui lòng nhập bản chép tay và rà soát thủ công.'
          ),
        },
        pageCount: null,
      };
    }
    return {
      outcome: {
        status: DocumentIngestionStatus.FAILED,
        extractedText: null,
        contentSha256: null,
        sections: [],
        errorCode: 'UNSUPPORTED_ATTACHMENT_FORMAT',
        errorMessage: sanitizeIngestionError(`Định dạng tệp .${fmt || 'unknown'} không được hỗ trợ trích xuất tự động.`),
      },
      pageCount: null,
    };
  }

  if (typeof doc.content === 'string' && doc.content.trim().length > 0) {
    return { outcome: await ingestDocumentSource({ content: doc.content }), pageCount: null };
  }

  return { outcome: await ingestDocumentSource({ content: null, pdfBuffer: null }), pageCount: null };
}

export async function runDocumentIngestion(
  documentId: number,
  options: {
    actor?: DocumentScopeActor;
    pdfBuffer?: Buffer | null;
    pdfOptions?: PdfExtractOptions;
    dbClient?: any;
    fetchPdfBytes?: (mediaAsset: any) => Promise<{ buffer: Buffer | null; error?: string }>;
  } = {}
): Promise<{
  disabled: boolean;
  outcome?: DocumentIngestionOutcome;
}> {
  if (!isRagIngestionEnabled()) {
    return { disabled: true };
  }

  const db = options.dbClient ?? prisma;
  const doc = await db.buildingDocument.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      status: true,
      ownerDepartment: true,
      content: true,
      contentSha256: true,
      mediaAssetId: true,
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
    },
  });

  if (!doc) {
    throw new Error('DOCUMENT_NOT_FOUND');
  }

  if (options.actor && !canUserManageDocumentInScope(doc, options.actor)) {
    throw new Error('DEPARTMENT_SCOPE_VIOLATION');
  }

  if (doc.status !== DocumentStatus.DRAFT && doc.status !== DocumentStatus.REJECTED) {
    throw new Error('IMMUTABLE_DOCUMENT');
  }

  const { outcome, pageCount } = await resolveAttachmentOrContentOutcome(doc, {
    pdfBuffer: options.pdfBuffer ?? null,
    pdfOptions: options.pdfOptions,
    fetchPdfBytes: options.fetchPdfBytes,
  });

  const persistTx = async (tx: any) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${documentId} FOR UPDATE`;
    }
    const current = await tx.buildingDocument.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        status: true,
        ownerDepartment: true,
        mediaAssetId: true,
        content: true,
        indexingStatus: true,
      },
    });
    if (!current) {
      throw new Error('DOCUMENT_NOT_FOUND');
    }
    if (options.actor && !canUserManageDocumentInScope(current, options.actor)) {
      throw new Error('DEPARTMENT_SCOPE_VIOLATION');
    }
    if (current.status !== DocumentStatus.DRAFT && current.status !== DocumentStatus.REJECTED) {
      throw new Error('IMMUTABLE_DOCUMENT');
    }
    if (current.mediaAssetId !== doc.mediaAssetId || current.content !== doc.content) {
      throw new Error('IMMUTABLE_DOCUMENT');
    }

    const resetIndexing =
      current.indexingStatus === DocumentIndexingStatus.INDEXED ||
      current.indexingStatus === DocumentIndexingStatus.PARTIAL;

    return tx.buildingDocument.update({
      where: { id: documentId },
      data: {
        extractedText: outcome.status === DocumentIngestionStatus.EXTRACTED ? outcome.extractedText : null,
        extractedPageCount: pageCount,
        extractedAt: outcome.status === DocumentIngestionStatus.EXTRACTED ? new Date() : null,
        contentSha256: outcome.contentSha256 ?? doc.contentSha256 ?? undefined,
        ingestionStatus: outcome.status as DocumentIngestionStatus,
        ingestionError: outcome.status === DocumentIngestionStatus.EXTRACTED ? null : outcome.errorMessage ?? null,
        ...(resetIndexing
          ? {
              indexingStatus: DocumentIndexingStatus.PENDING,
              indexingError: null,
            }
          : {}),
      },
    });
  };

  if (typeof db.$transaction === 'function') {
    await db.$transaction(persistTx);
  } else {
    await persistTx(db);
  }

  return { disabled: false, outcome };
}

async function defaultFetchPdfFromSignedMedia(mediaAsset: {
  publicId: string;
  resourceType: string;
  deliveryType: string;
  format: string | null;
  bytes: number;
}): Promise<{ buffer: Buffer | null; error?: string }> {
  if (mediaAsset.bytes > MAX_PDF_BYTES) {
    return {
      buffer: null,
      error: `Tệp PDF vượt quá giới hạn trích xuất ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB.`,
    };
  }
  const rType: 'image' | 'video' | 'raw' =
    mediaAsset.resourceType === 'raw'
      ? 'raw'
      : mediaAsset.resourceType === 'video'
        ? 'video'
        : 'image';
  const dType =
    mediaAsset.deliveryType === 'authenticated' || mediaAsset.deliveryType === 'private'
      ? mediaAsset.deliveryType
      : 'upload';

  let signedUrl: string;
  try {
    signedUrl = generateSignedAccessUrl(mediaAsset.publicId, rType, 180, mediaAsset.format, dType);
  } catch (err: any) {
    if (String(err?.message || '').startsWith('CLOUDINARY_NOT_CONFIGURED')) {
      return {
        buffer: null,
        error: 'Máy chủ chưa cấu hình Cloudinary để tải tệp PDF trích xuất tự động; cần rà soát hoặc nhập bản chép tay thủ công.',
      };
    }
    return {
      buffer: null,
      error: 'Không thể tạo đường dẫn bảo mật để trích xuất tệp PDF; cần rà soát thủ công.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(signedUrl);
  } catch {
    return { buffer: null, error: 'Đường dẫn tệp PDF không hợp lệ.' };
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'res.cloudinary.com') {
    return { buffer: null, error: 'Nguồn lưu trữ PDF không thuộc tên miền được phép (res.cloudinary.com).' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PDF_EXTRACT_TIMEOUT_MS);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const resp = await fetch(signedUrl, { signal: controller.signal });
    if (!resp.ok) {
      return {
        buffer: null,
        error: `Không tải được tệp PDF để trích xuất (HTTP ${resp.status}); cần rà soát thủ công.`,
      };
    }
    const contentLen = Number(resp.headers.get('content-length') || 0);
    if (Number.isFinite(contentLen) && contentLen > MAX_PDF_BYTES) {
      return { buffer: null, error: 'Tệp PDF vượt quá giới hạn dung lượng 10 MB.' };
    }
    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength > MAX_PDF_BYTES) {
      return { buffer: null, error: 'Tệp PDF vượt quá giới hạn dung lượng 10 MB.' };
    }
    return { buffer: Buffer.from(arrayBuf) };
  } catch {
    return {
      buffer: null,
      error: 'Không thể tải hoặc quá thời gian trích xuất tệp PDF; cần rà soát thủ công.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildDocumentValidationChecklist(doc: any): {
  missingMetadata: string[];
  warnings: string[];
  requiresManualReview: boolean;
  readyForReview: boolean;
} {
  const publishCheck = validateDocumentForPublish(doc);
  const missingMetadata: string[] = [];
  if (!doc.documentCode) missingMetadata.push('documentCode');
  if (!doc.sourceAuthority) missingMetadata.push('sourceAuthority');
  if (!doc.sourceReference) missingMetadata.push('sourceReference');
  if (!doc.ownerDepartment) missingMetadata.push('ownerDepartment');
  if (!doc.effectiveFrom) missingMetadata.push('effectiveFrom');

  const warnings: string[] = [];
  if (doc.mediaAssetId && (!doc.ingestionStatus || doc.ingestionStatus === DocumentIngestionStatus.NOT_PROCESSED)) {
    warnings.push(
      'Tệp đính kèm chưa được trích xuất (NOT_PROCESSED). Bắt buộc chạy trích xuất xem trước trước khi gửi duyệt hoặc phát hành.'
    );
  } else if (doc.ingestionStatus === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW) {
    warnings.push(
      doc.ingestionError || 'Nội dung cần rà soát thủ công hoặc bổ sung bản chép tay trước khi duyệt.'
    );
  } else if (doc.ingestionStatus === DocumentIngestionStatus.FAILED) {
    warnings.push(doc.ingestionError || 'Trích xuất tự động thất bại; vui lòng kiểm tra lại tệp gốc.');
  }
  if (!doc.ownerDepartment) {
    warnings.push('Chưa gán phòng ban phụ trách (ownerDepartment).');
  }
  if (!doc.effectiveFrom) {
    warnings.push('Chưa đặt ngày bắt đầu hiệu lực UTC (effectiveFrom) — tài liệu sẽ có hiệu lực ngay khi phát hành.');
  }
  if (doc.manualTranscriptionText) {
    warnings.push('Tài liệu có bản chép tay riêng (manualTranscriptionText), được tách biệt khỏi tệp gốc bất biến.');
  }

  const requiresManualReview =
    doc.ingestionStatus === DocumentIngestionStatus.NEEDS_MANUAL_REVIEW ||
    doc.ingestionStatus === DocumentIngestionStatus.FAILED;

  return {
    missingMetadata,
    warnings,
    requiresManualReview,
    readyForReview: publishCheck.isValid,
  };
}

/**
 * Trích xuất xem trước phục vụ giao diện Quản lý tri thức AI (KM-ADMIN-01).
 * KHÔNG ghi đè `content` gốc hoặc `mediaAssetId`, chỉ cập nhật `extractedText`, `extractedPageCount`,
 * `extractedAt`, `contentSha256`, `ingestionStatus`, `ingestionError`.
 */
export async function extractDocumentPreviewAndPersist(
  documentId: number,
  options: {
    dbClient?: any;
    pdfOptions?: PdfExtractOptions;
    fetchPdfBytes?: (mediaAsset: any) => Promise<{ buffer: Buffer | null; error?: string }>;
  } = {}
): Promise<{
  outcome: DocumentIngestionOutcome;
  pageCount: number | null;
  warnings: string[];
  missingMetadata: string[];
  requiresManualReview: boolean;
  readyForReview: boolean;
}> {
  const db = options.dbClient ?? prisma;
  const doc = await db.buildingDocument.findUnique({
    where: { id: documentId },
    include: {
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
    },
  });

  if (!doc) {
    throw new Error('DOCUMENT_NOT_FOUND');
  }

  // P1-02: Chỉ cho phép chạy trích xuất xem trước trên bản DRAFT hoặc REJECTED
  if (doc.status !== DocumentStatus.DRAFT && doc.status !== DocumentStatus.REJECTED) {
    throw new Error('IMMUTABLE_DOCUMENT_EXTRACTION');
  }

  const { outcome, pageCount } = await resolveAttachmentOrContentOutcome(doc, {
    pdfOptions: options.pdfOptions,
    fetchPdfBytes: options.fetchPdfBytes,
  });

  // P1-02: Khóa dòng và kiểm tra lại trạng thái + nguồn trước khi ghi kết quả trích xuất
  const persistTx = async (tx: any) => {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM "BuildingDocument" WHERE id = ${documentId} FOR UPDATE`;
    }
    const current = await tx.buildingDocument.findUnique({
      where: { id: documentId },
      select: { id: true, status: true, mediaAssetId: true, content: true, indexingStatus: true },
    });
    if (!current) {
      throw new Error('DOCUMENT_NOT_FOUND');
    }
    if (current.status !== DocumentStatus.DRAFT && current.status !== DocumentStatus.REJECTED) {
      throw new Error('IMMUTABLE_DOCUMENT_EXTRACTION');
    }
    if (current.mediaAssetId !== doc.mediaAssetId || current.content !== doc.content) {
      throw new Error('IMMUTABLE_DOCUMENT_EXTRACTION');
    }

    const resetIndexing =
      current.indexingStatus === DocumentIndexingStatus.INDEXED ||
      current.indexingStatus === DocumentIndexingStatus.PARTIAL;

    return tx.buildingDocument.update({
      where: { id: documentId },
      data: {
        extractedText: outcome.status === DocumentIngestionStatus.EXTRACTED ? outcome.extractedText : null,
        extractedPageCount: pageCount,
        extractedAt: outcome.status === DocumentIngestionStatus.EXTRACTED ? new Date() : null,
        contentSha256: outcome.contentSha256 ?? doc.contentSha256 ?? null,
        ingestionStatus: outcome.status as DocumentIngestionStatus,
        ingestionError: outcome.status === DocumentIngestionStatus.EXTRACTED ? null : outcome.errorMessage ?? null,
        ...(resetIndexing
          ? {
              indexingStatus: DocumentIndexingStatus.PENDING,
              indexingError: null,
            }
          : {}),
      },
      include: {
        mediaAsset: {
          select: { id: true, resourceType: true, format: true },
        },
      },
    });
  };

  const saved = typeof db.$transaction === 'function' ? await db.$transaction(persistTx) : await persistTx(db);

  const checklist = buildDocumentValidationChecklist(saved);
  return {
    outcome,
    pageCount,
    warnings: checklist.warnings,
    missingMetadata: checklist.missingMetadata,
    requiresManualReview: checklist.requiresManualReview,
    readyForReview: checklist.readyForReview,
  };
}
