// =========================================================================
// RAG WAVE 1/4 — DOCUMENT INGESTION SERVICE (FEATURE-FLAGGED)
// Default OFF: RAG_INGESTION_ENABLED !== 'true'
// Extracts & normalizes Markdown/Text/PDF content ONLY.
// NO embeddings, NO DocumentChunk, NO vector DB, NO LLM calls.
// =========================================================================

import { DocumentIngestionStatus } from '@prisma/client';
import prisma from '../../../database/prisma';
import {
  DocumentIngestionOutcome,
  MAX_INGESTION_ERROR_LENGTH,
} from './ingestion.types';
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

export async function runDocumentIngestion(
  documentId: number,
  options: { pdfBuffer?: Buffer | null; pdfOptions?: PdfExtractOptions; dbClient?: any } = {}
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
      content: true,
      mediaAssetId: true,
    },
  });

  if (!doc) {
    throw new Error('DOCUMENT_NOT_FOUND');
  }

  const outcome = await ingestDocumentSource({
    content: doc.content,
    pdfBuffer: options.pdfBuffer ?? null,
    pdfOptions: options.pdfOptions,
  });

  await db.buildingDocument.update({
    where: { id: documentId },
    data: {
      extractedText: outcome.status === DocumentIngestionStatus.EXTRACTED ? outcome.extractedText : null,
      extractedAt: outcome.status === DocumentIngestionStatus.EXTRACTED ? new Date() : null,
      contentSha256: outcome.contentSha256 ?? undefined,
      ingestionStatus: outcome.status as DocumentIngestionStatus,
      ingestionError: outcome.status === DocumentIngestionStatus.EXTRACTED ? null : outcome.errorMessage ?? null,
    },
  });

  return { disabled: false, outcome };
}
