// =========================================================================
// RAG WAVE 2/4 — DOCUMENT INDEXING SERVICE
// Source of truth: PostgreSQL BuildingDocument ONLY.
// Eligibility: PUBLISHED + RESIDENTS + category != INTERNAL_SOP + active UTC window.
// Content priority: extractedText -> manualTranscriptionText -> content (ONLY when mediaAssetId === null).
// Atomic replacement via transaction + FOR UPDATE lock; graceful PARTIAL fallback if embeddings fail.
// =========================================================================

import { DocumentIndexingStatus } from '@prisma/client';
import prisma from '../../database/prisma';
import { isDocumentAccessibleToResident } from '../documents/documents.policy';
import {
  TokenCountMode,
  chunkDocumentText,
  computeDocumentChunkingHash,
  createEstimatedTokenCounter,
  formatChunkForPassageEmbedding,
} from './chunking.service';
import {
  EmbeddingProvider,
  getDefaultEmbeddingProvider,
  serializeVectorLiteral,
} from './embedding.service';
import {
  RAG_MAX_INDEXING_ERROR_LENGTH,
  isRagIndexingEnabled,
} from './rag.config';

export type IndexableContentSourceType =
  | 'EXTRACTED_TEXT'
  | 'MANUAL_TRANSCRIPTION'
  | 'INLINE_CONTENT';

export interface ResolvedIndexableSource {
  sourceType: IndexableContentSourceType;
  text: string;
  contentHash: string;
}

export interface DocumentForIndexingEligibility {
  id: number;
  category: string;
  visibility: string;
  status: string;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  mediaAssetId: number | null;
  extractedText: string | null;
  manualTranscriptionText: string | null;
  content: string | null;
  indexingStatus: DocumentIndexingStatus;
  indexedContentHash: string | null;
  indexedModel: string | null;
  indexedChunkCount: number;
}

export interface IndexingResult {
  documentId: number;
  status:
    | 'INDEXED'
    | 'PARTIAL'
    | 'FAILED'
    | 'NOT_ELIGIBLE'
    | 'SKIPPED_UNCHANGED'
    | 'STALE_SOURCE';
  retryable?: boolean;
  chunkCount: number;
  embeddedCount: number;
  sourceType?: IndexableContentSourceType;
  contentHash?: string | null;
  latestContentHash?: string | null;
  tokenCountMode?: TokenCountMode;
  modelName?: string | null;
  errorMessage?: string | null;
}

function sanitizeIndexingError(raw: unknown): string {
  const msg = String((raw as any)?.message ?? raw ?? 'UNKNOWN_INDEXING_ERROR')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return msg.slice(0, RAG_MAX_INDEXING_ERROR_LENGTH) || 'UNKNOWN_INDEXING_ERROR';
}

/**
 * Resolves the authoritative indexable text for a BuildingDocument.
 * Strictly enforces:
 *   1. Document must pass resident eligibility (PUBLISHED, RESIDENTS, != INTERNAL_SOP, active UTC window).
 *   2. Priority: extractedText -> manualTranscriptionText -> content (ONLY when mediaAssetId === null).
 */
export function resolveDocumentIndexableSource(
  doc: Pick<
    DocumentForIndexingEligibility,
    | 'category'
    | 'visibility'
    | 'status'
    | 'effectiveFrom'
    | 'effectiveTo'
    | 'mediaAssetId'
    | 'extractedText'
    | 'manualTranscriptionText'
    | 'content'
  >,
  now: Date = new Date()
): ResolvedIndexableSource | null {
  if (!isDocumentAccessibleToResident(doc, now)) {
    return null;
  }

  const extracted = typeof doc.extractedText === 'string' ? doc.extractedText.trim() : '';
  if (extracted) {
    return {
      sourceType: 'EXTRACTED_TEXT',
      text: extracted,
      contentHash: computeDocumentChunkingHash(extracted),
    };
  }

  const manual =
    typeof doc.manualTranscriptionText === 'string'
      ? doc.manualTranscriptionText.trim()
      : '';
  if (manual) {
    return {
      sourceType: 'MANUAL_TRANSCRIPTION',
      text: manual,
      contentHash: computeDocumentChunkingHash(manual),
    };
  }

  if (doc.mediaAssetId === null) {
    const inline = typeof doc.content === 'string' ? doc.content.trim() : '';
    if (inline) {
      return {
        sourceType: 'INLINE_CONTENT',
        text: inline,
        contentHash: computeDocumentChunkingHash(inline),
      };
    }
  }

  return null;
}

const DOC_INDEXING_SELECT = {
  id: true,
  category: true,
  visibility: true,
  status: true,
  effectiveFrom: true,
  effectiveTo: true,
  mediaAssetId: true,
  extractedText: true,
  manualTranscriptionText: true,
  content: true,
  indexingStatus: true,
  indexedContentHash: true,
  indexedModel: true,
  indexedChunkCount: true,
} as const;

export async function indexDocument(
  documentId: number,
  options?: {
    force?: boolean;
    now?: Date;
    provider?: EmbeddingProvider;
  }
): Promise<IndexingResult> {
  const now = options?.now ?? new Date();
  const force = options?.force ?? false;
  const provider = options?.provider ?? getDefaultEmbeddingProvider();

  // Phase 1: inspect eligibility & mark PROCESSING under short row lock
  const initial = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "BuildingDocument" WHERE "id" = ${documentId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new Error('DOCUMENT_NOT_FOUND');
    }

    const doc = await tx.buildingDocument.findUnique({
      where: { id: documentId },
      select: DOC_INDEXING_SELECT,
    });
    if (!doc) {
      throw new Error('DOCUMENT_NOT_FOUND');
    }

    const source = resolveDocumentIndexableSource(doc, now);
    if (!source) {
      await tx.$executeRaw`DELETE FROM "DocumentChunk" WHERE "documentId" = ${documentId}`;
      await tx.buildingDocument.update({
        where: { id: documentId },
        data: {
          indexingStatus: DocumentIndexingStatus.NOT_INDEXED,
          indexingError: null,
          indexedAt: null,
          indexedContentHash: null,
          indexedModel: null,
          indexedChunkCount: 0,
        },
      });
      return { action: 'NOT_ELIGIBLE' as const };
    }

    if (
      !force &&
      doc.indexingStatus === DocumentIndexingStatus.INDEXED &&
      doc.indexedContentHash === source.contentHash &&
      doc.indexedModel === provider.modelName &&
      doc.indexedChunkCount > 0
    ) {
      return {
        action: 'SKIPPED_UNCHANGED' as const,
        source,
        chunkCount: doc.indexedChunkCount,
      };
    }

    await tx.buildingDocument.update({
      where: { id: documentId },
      data: {
        indexingStatus: DocumentIndexingStatus.PROCESSING,
        indexingError: null,
      },
    });

    return { action: 'INDEX' as const, source };
  });

  if (initial.action === 'NOT_ELIGIBLE') {
    return {
      documentId,
      status: 'NOT_ELIGIBLE',
      chunkCount: 0,
      embeddedCount: 0,
    };
  }

  if (initial.action === 'SKIPPED_UNCHANGED') {
    return {
      documentId,
      status: 'SKIPPED_UNCHANGED',
      chunkCount: initial.chunkCount,
      embeddedCount: initial.chunkCount,
      sourceType: initial.source.sourceType,
      contentHash: initial.source.contentHash,
      modelName: provider.modelName,
    };
  }

  // Phase 2: chunking (using model tokenizer when available) + CPU embedding OUTSIDE database lock
  const tokenCounter =
    (await provider.getTokenCounter?.()) ?? createEstimatedTokenCounter();
  const { chunks, documentHash, tokenCountMode } = chunkDocumentText(
    initial.source.text,
    { tokenCounter }
  );
  if (chunks.length === 0) {
    await prisma.buildingDocument.update({
      where: { id: documentId },
      data: {
        indexingStatus: DocumentIndexingStatus.FAILED,
        indexingError: 'EMPTY_CHUNK_RESULT: không tạo được đoạn văn bản hợp lệ để lập chỉ mục.',
        indexedAt: null,
        indexedChunkCount: 0,
      },
    });
    return {
      documentId,
      status: 'FAILED',
      chunkCount: 0,
      embeddedCount: 0,
      sourceType: initial.source.sourceType,
      contentHash: documentHash,
      tokenCountMode,
      errorMessage: 'EMPTY_CHUNK_RESULT',
    };
  }

  let vectorLiterals: Array<string | null> = new Array(chunks.length).fill(null);
  let embeddedCount = 0;
  let embeddingError: string | null = null;

  try {
    const embeddingInputs = chunks.map((c) =>
      formatChunkForPassageEmbedding(c.headingPath, c.content)
    );
    const vectors = await provider.embedPassages(embeddingInputs);
    if (vectors.length !== chunks.length) {
      throw new Error(`EMBEDDING_COUNT_MISMATCH: expected ${chunks.length}, got ${vectors.length}`);
    }
    vectorLiterals = vectors.map((vec) => serializeVectorLiteral(vec, provider.dimension));
    embeddedCount = vectorLiterals.length;
  } catch (err) {
    embeddingError = sanitizeIndexingError(err);
    vectorLiterals = new Array(chunks.length).fill(null);
    embeddedCount = 0;
  }

  // Phase 3: atomic replace inside transaction with live eligibility AND stale-source hash re-check
  const staleMessage =
    'STALE_SOURCE_CHANGED: nguồn tài liệu đã thay đổi trong lúc lập chỉ mục; cần lập chỉ mục lại.';

  const committed = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "BuildingDocument" WHERE "id" = ${documentId} FOR UPDATE
    `;
    if (locked.length === 0) {
      return { status: 'NOT_ELIGIBLE' as const };
    }

    const latest = await tx.buildingDocument.findUnique({
      where: { id: documentId },
      select: DOC_INDEXING_SELECT,
    });
    const latestSource = latest ? resolveDocumentIndexableSource(latest, now) : null;
    if (!latest || !latestSource) {
      await tx.$executeRaw`DELETE FROM "DocumentChunk" WHERE "documentId" = ${documentId}`;
      await tx.buildingDocument.update({
        where: { id: documentId },
        data: {
          indexingStatus: DocumentIndexingStatus.NOT_INDEXED,
          indexingError: null,
          indexedAt: null,
          indexedContentHash: null,
          indexedModel: null,
          indexedChunkCount: 0,
        },
      });
      return { status: 'NOT_ELIGIBLE' as const };
    }

    if (
      latestSource.contentHash !== initial.source.contentHash ||
      latestSource.sourceType !== initial.source.sourceType
    ) {
      // Source mutated while chunking/embedding ran: never commit stale chunks or mark INDEXED.
      if (latest.indexingStatus === DocumentIndexingStatus.PROCESSING) {
        await tx.buildingDocument.update({
          where: { id: documentId },
          data: {
            indexingStatus: DocumentIndexingStatus.PENDING,
            indexingError: staleMessage,
          },
        });
      }
      return {
        status: 'STALE_SOURCE' as const,
        latestContentHash: latestSource.contentHash,
      };
    }

    await tx.$executeRaw`DELETE FROM "DocumentChunk" WHERE "documentId" = ${documentId}`;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const vecLit = vectorLiterals[i];
      const modelCol = vecLit ? provider.modelName : null;

      if (vecLit) {
        await tx.$executeRaw`
          INSERT INTO "DocumentChunk" (
            "documentId", "chunkIndex", "sectionId", "headingPath",
            "pageNumber", "startLine", "endLine", "content", "contentHash",
            "tokenCount", "embedding", "embeddingModel", "searchVector",
            "createdAt", "updatedAt"
          )
          VALUES (
            ${documentId},
            ${chunk.chunkIndex},
            ${chunk.sectionId},
            ${chunk.headingPath}::text[],
            ${chunk.pageNumber},
            ${chunk.startLine},
            ${chunk.endLine},
            ${chunk.content},
            ${chunk.contentHash},
            ${chunk.tokenCount},
            ${vecLit}::vector,
            ${modelCol},
            to_tsvector('simple', coalesce(array_to_string(${chunk.headingPath}::text[], ' '), '') || ' ' || ${chunk.content}),
            NOW(),
            NOW()
          )
        `;
      } else {
        await tx.$executeRaw`
          INSERT INTO "DocumentChunk" (
            "documentId", "chunkIndex", "sectionId", "headingPath",
            "pageNumber", "startLine", "endLine", "content", "contentHash",
            "tokenCount", "embedding", "embeddingModel", "searchVector",
            "createdAt", "updatedAt"
          )
          VALUES (
            ${documentId},
            ${chunk.chunkIndex},
            ${chunk.sectionId},
            ${chunk.headingPath}::text[],
            ${chunk.pageNumber},
            ${chunk.startLine},
            ${chunk.endLine},
            ${chunk.content},
            ${chunk.contentHash},
            ${chunk.tokenCount},
            NULL,
            NULL,
            to_tsvector('simple', coalesce(array_to_string(${chunk.headingPath}::text[], ' '), '') || ' ' || ${chunk.content}),
            NOW(),
            NOW()
          )
        `;
      }
    }

    const nextStatus =
      embeddedCount === chunks.length
        ? DocumentIndexingStatus.INDEXED
        : DocumentIndexingStatus.PARTIAL;

    await tx.buildingDocument.update({
      where: { id: documentId },
      data: {
        indexingStatus: nextStatus,
        indexingError: nextStatus === DocumentIndexingStatus.INDEXED ? null : embeddingError,
        indexedAt: nextStatus === DocumentIndexingStatus.INDEXED ? new Date() : null,
        indexedContentHash: documentHash,
        indexedModel: nextStatus === DocumentIndexingStatus.INDEXED ? provider.modelName : null,
        indexedChunkCount: chunks.length,
      },
    });

    return {
      status: nextStatus === DocumentIndexingStatus.INDEXED ? ('INDEXED' as const) : ('PARTIAL' as const),
    };
  });

  if (committed.status === 'NOT_ELIGIBLE') {
    return {
      documentId,
      status: 'NOT_ELIGIBLE',
      chunkCount: 0,
      embeddedCount: 0,
      tokenCountMode,
    };
  }

  if (committed.status === 'STALE_SOURCE') {
    return {
      documentId,
      status: 'STALE_SOURCE',
      retryable: true,
      chunkCount: 0,
      embeddedCount: 0,
      sourceType: initial.source.sourceType,
      contentHash: initial.source.contentHash,
      latestContentHash: committed.latestContentHash,
      tokenCountMode,
      errorMessage: staleMessage,
    };
  }

  return {
    documentId,
    status: committed.status,
    chunkCount: chunks.length,
    embeddedCount,
    sourceType: initial.source.sourceType,
    contentHash: documentHash,
    tokenCountMode,
    modelName: committed.status === 'INDEXED' ? provider.modelName : null,
    errorMessage: committed.status === 'PARTIAL' ? embeddingError : null,
  };
}

/**
 * Non-blocking post-publish hook. Never throws and never rolls back document publishing.
 */
export function triggerPostPublishIndexingIfEnabled(
  documentId: number,
  options?: { provider?: EmbeddingProvider }
): void {
  if (!isRagIndexingEnabled()) {
    return;
  }

  setImmediate(() => {
    indexDocument(documentId, { provider: options?.provider }).catch((err) => {
      console.error(
        `[RAG Indexing Hook] Failed to index published document #${documentId}:`,
        sanitizeIndexingError(err)
      );
    });
  });
}
