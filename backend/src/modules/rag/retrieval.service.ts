// =========================================================================
// RAG WAVE 2/4 — HYBRID RETRIEVAL SERVICE (FTS + pgvector + RRF)
// Security guarantees:
//   - Mandatory LIVE INNER JOIN "BuildingDocument" on EVERY search branch.
//   - Fail-closed filters: PUBLISHED, RESIDENTS, != INTERNAL_SOP, active UTC window.
//   - Strictly parameterized SQL (Prisma tagged templates only — zero interpolation).
//   - Zero LLM calls, zero internal governance metadata, zero private resident data.
//   - Graceful KEYWORD_FALLBACK when embedding model is unavailable or missing.
// =========================================================================

import { DocumentCategory } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  EmbeddingProvider,
  getDefaultEmbeddingProvider,
  normalizeTextForEmbedding,
  serializeVectorLiteral,
} from './embedding.service';
import {
  RAG_DEFAULT_TOP_K,
  RAG_MAX_EXCERPT_LENGTH,
  RAG_MAX_QUERY_LENGTH,
  RAG_MAX_TOP_K,
  RAG_MIN_QUERY_LENGTH,
  RAG_RRF_K,
  getRagMinVectorSimilarity,
  getRagRetrievalTimeoutMs,
} from './rag.config';

export type RetrievalMode = 'HYBRID' | 'KEYWORD_FALLBACK';

export interface RetrieveRequest {
  query: string;
  topK?: number;
  category?: DocumentCategory | string | null;
  now?: Date;
  provider?: EmbeddingProvider;
  timeoutMs?: number;
  minVectorSimilarity?: number;
}

export interface RetrievalCitation {
  chunkId: number;
  documentId: number;
  documentCode: string | null;
  title: string;
  category: string;
  version: number;
  sectionId: string | null;
  headingPath: string[];
  pageNumber: number | null;
  startLine: number | null;
  endLine: number | null;
  excerpt: string;
  sourceAuthority: string | null;
  sourceReference: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  scores: {
    rrf: number;
    vector: number | null;
    keyword: number | null;
  };
  matchedBy: Array<'VECTOR' | 'KEYWORD'>;
}

export interface RetrievalResponse {
  mode: RetrievalMode;
  fallbackReason: 'EMBEDDING_UNAVAILABLE' | 'NO_EMBEDDED_CHUNKS' | null;
  embeddingModel: string;
  topK: number;
  total: number;
  results: RetrievalCitation[];
}

interface RawSearchRow {
  chunkId: number;
  documentId: number;
  documentCode: string | null;
  title: string;
  category: string;
  version: number;
  sectionId: string | null;
  headingPath: string[] | null;
  pageNumber: number | null;
  startLine: number | null;
  endLine: number | null;
  content: string;
  sourceAuthority: string | null;
  sourceReference: string | null;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  score: number;
}

const RESIDENT_ALLOWED_CATEGORIES = new Set<string>(
  Object.values(DocumentCategory).filter((c) => c !== DocumentCategory.INTERNAL_SOP)
);

export function validateRetrievalQuery(raw: unknown): {
  isValid: boolean;
  query?: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return { isValid: false, error: 'Câu hỏi tìm kiếm (query) phải là chuỗi văn bản.' };
  }
  if (raw.includes('\u0000')) {
    return { isValid: false, error: 'Câu hỏi tìm kiếm chứa ký tự không hợp lệ.' };
  }
  const normalized = normalizeTextForEmbedding(raw).replace(/\s+/g, ' ');
  if (normalized.length < RAG_MIN_QUERY_LENGTH) {
    return {
      isValid: false,
      error: `Câu hỏi tìm kiếm phải có ít nhất ${RAG_MIN_QUERY_LENGTH} ký tự.`,
    };
  }
  if (normalized.length > RAG_MAX_QUERY_LENGTH) {
    return {
      isValid: false,
      error: `Câu hỏi tìm kiếm tối đa ${RAG_MAX_QUERY_LENGTH} ký tự.`,
    };
  }
  return { isValid: true, query: normalized };
}

export function normalizeTopK(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return RAG_DEFAULT_TOP_K;
  return Math.min(RAG_MAX_TOP_K, Math.floor(num));
}

export function validateResidentCategoryFilter(raw: unknown): {
  isValid: boolean;
  category: DocumentCategory | null;
  error?: string;
} {
  if (raw === undefined || raw === null || raw === '') {
    return { isValid: true, category: null };
  }
  if (typeof raw !== 'string') {
    return { isValid: false, category: null, error: 'Danh mục lọc (category) không hợp lệ.' };
  }
  const upper = raw.trim().toUpperCase();
  if (upper === DocumentCategory.INTERNAL_SOP) {
    return {
      isValid: false,
      category: null,
      error: 'Không được phép truy xuất danh mục nội bộ (INTERNAL_SOP).',
    };
  }
  if (!RESIDENT_ALLOWED_CATEGORIES.has(upper)) {
    return { isValid: false, category: null, error: 'Danh mục lọc (category) không tồn tại.' };
  }
  return { isValid: true, category: upper as DocumentCategory };
}

export function truncateExcerpt(content: string, maxLen = RAG_MAX_EXCERPT_LENGTH): string {
  const trimmed = String(content ?? '').trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen).trimEnd()}…`;
}

/**
 * Combines ranked keyword & vector candidates using Reciprocal Rank Fusion (k = 60).
 */
export function fuseResultsWithRrf(
  keywordRows: RawSearchRow[],
  vectorRows: RawSearchRow[],
  topK: number,
  rrfK = RAG_RRF_K
): RetrievalCitation[] {
  const merged = new Map<
    number,
    {
      row: RawSearchRow;
      rrf: number;
      vector: number | null;
      keyword: number | null;
      matchedBy: Set<'VECTOR' | 'KEYWORD'>;
    }
  >();

  keywordRows.forEach((row, index) => {
    const rankScore = 1 / (rrfK + index + 1);
    const existing = merged.get(row.chunkId);
    if (existing) {
      existing.rrf += rankScore;
      existing.keyword = Number(row.score);
      existing.matchedBy.add('KEYWORD');
    } else {
      merged.set(row.chunkId, {
        row,
        rrf: rankScore,
        vector: null,
        keyword: Number(row.score),
        matchedBy: new Set(['KEYWORD']),
      });
    }
  });

  vectorRows.forEach((row, index) => {
    const rankScore = 1 / (rrfK + index + 1);
    const existing = merged.get(row.chunkId);
    if (existing) {
      existing.rrf += rankScore;
      existing.vector = Number(row.score);
      existing.matchedBy.add('VECTOR');
    } else {
      merged.set(row.chunkId, {
        row,
        rrf: rankScore,
        vector: Number(row.score),
        keyword: null,
        matchedBy: new Set(['VECTOR']),
      });
    }
  });

  return Array.from(merged.values())
    .sort((a, b) => {
      if (b.rrf !== a.rrf) return b.rrf - a.rrf;
      const vecDiff = (b.vector ?? -1) - (a.vector ?? -1);
      if (vecDiff !== 0) return vecDiff;
      const kwDiff = (b.keyword ?? -1) - (a.keyword ?? -1);
      if (kwDiff !== 0) return kwDiff;
      return a.row.chunkId - b.row.chunkId;
    })
    .slice(0, topK)
    .map((entry) => ({
      chunkId: Number(entry.row.chunkId),
      documentId: Number(entry.row.documentId),
      documentCode: entry.row.documentCode ?? null,
      title: entry.row.title,
      category: String(entry.row.category),
      version: Number(entry.row.version),
      sectionId: entry.row.sectionId ?? null,
      headingPath: Array.isArray(entry.row.headingPath) ? entry.row.headingPath : [],
      pageNumber: entry.row.pageNumber ?? null,
      startLine: entry.row.startLine ?? null,
      endLine: entry.row.endLine ?? null,
      excerpt: truncateExcerpt(entry.row.content),
      sourceAuthority: entry.row.sourceAuthority ?? null,
      sourceReference: entry.row.sourceReference ?? null,
      effectiveFrom: entry.row.effectiveFrom ? new Date(entry.row.effectiveFrom).toISOString() : null,
      effectiveTo: entry.row.effectiveTo ? new Date(entry.row.effectiveTo).toISOString() : null,
      scores: {
        rrf: Number(entry.rrf.toFixed(6)),
        vector: entry.vector !== null ? Number(entry.vector.toFixed(6)) : null,
        keyword: entry.keyword !== null ? Number(entry.keyword.toFixed(6)) : null,
      },
      matchedBy: Array.from(entry.matchedBy),
    }));
}

export async function retrieveResidentKnowledge(
  req: RetrieveRequest
): Promise<RetrievalResponse> {
  const queryCheck = validateRetrievalQuery(req.query);
  if (!queryCheck.isValid || !queryCheck.query) {
    throw new Error(`INVALID_QUERY:${queryCheck.error || 'Câu hỏi tìm kiếm không hợp lệ.'}`);
  }
  const catCheck = validateResidentCategoryFilter(req.category);
  if (!catCheck.isValid) {
    throw new Error(`INVALID_CATEGORY:${catCheck.error || 'Danh mục không hợp lệ.'}`);
  }

  const normalizedQuery = queryCheck.query;
  const topK = normalizeTopK(req.topK);
  const candidateLimit = Math.min(40, Math.max(topK * 4, 20));
  const now = req.now ?? new Date();
  const timeoutMs = req.timeoutMs ?? getRagRetrievalTimeoutMs();
  const minVectorSimilarity =
    req.minVectorSimilarity !== undefined && Number.isFinite(req.minVectorSimilarity)
      ? Math.min(1, Math.max(0, req.minVectorSimilarity))
      : getRagMinVectorSimilarity();
  const categoryFilter = catCheck.category;
  const provider = req.provider ?? getDefaultEmbeddingProvider();

  let vectorLiteral: string | null = null;
  let embeddingUnavailable = false;
  try {
    const queryVec = await provider.embedQuery(normalizedQuery);
    vectorLiteral = serializeVectorLiteral(queryVec, provider.dimension);
  } catch {
    embeddingUnavailable = true;
    vectorLiteral = null;
  }

  const { keywordRows, vectorRows } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(Math.max(100, Math.floor(timeoutMs)))}, true)`;

    const kwRows = categoryFilter
      ? await tx.$queryRaw<RawSearchRow[]>`
          SELECT
            c."id" AS "chunkId",
            c."documentId",
            d."documentCode",
            d."title",
            d."category"::text AS "category",
            d."version",
            c."sectionId",
            c."headingPath",
            c."pageNumber",
            c."startLine",
            c."endLine",
            c."content",
            d."sourceAuthority",
            d."sourceReference",
            d."effectiveFrom",
            d."effectiveTo",
            ts_rank_cd(c."searchVector", plainto_tsquery('simple', ${normalizedQuery}))::double precision AS "score"
          FROM "DocumentChunk" c
          INNER JOIN "BuildingDocument" d ON d."id" = c."documentId"
          WHERE d."status" = 'PUBLISHED'
            AND d."visibility" = 'RESIDENTS'
            AND d."category" <> 'INTERNAL_SOP'
            AND d."category"::text = ${categoryFilter}
            AND d."indexingStatus" IN ('INDEXED', 'PARTIAL')
            AND (d."effectiveFrom" IS NULL OR d."effectiveFrom" <= ${now})
            AND (d."effectiveTo" IS NULL OR d."effectiveTo" >= ${now})
            AND c."searchVector" IS NOT NULL
            AND c."searchVector" @@ plainto_tsquery('simple', ${normalizedQuery})
          ORDER BY "score" DESC, c."id" ASC
          LIMIT ${candidateLimit}
        `
      : await tx.$queryRaw<RawSearchRow[]>`
          SELECT
            c."id" AS "chunkId",
            c."documentId",
            d."documentCode",
            d."title",
            d."category"::text AS "category",
            d."version",
            c."sectionId",
            c."headingPath",
            c."pageNumber",
            c."startLine",
            c."endLine",
            c."content",
            d."sourceAuthority",
            d."sourceReference",
            d."effectiveFrom",
            d."effectiveTo",
            ts_rank_cd(c."searchVector", plainto_tsquery('simple', ${normalizedQuery}))::double precision AS "score"
          FROM "DocumentChunk" c
          INNER JOIN "BuildingDocument" d ON d."id" = c."documentId"
          WHERE d."status" = 'PUBLISHED'
            AND d."visibility" = 'RESIDENTS'
            AND d."category" <> 'INTERNAL_SOP'
            AND d."indexingStatus" IN ('INDEXED', 'PARTIAL')
            AND (d."effectiveFrom" IS NULL OR d."effectiveFrom" <= ${now})
            AND (d."effectiveTo" IS NULL OR d."effectiveTo" >= ${now})
            AND c."searchVector" IS NOT NULL
            AND c."searchVector" @@ plainto_tsquery('simple', ${normalizedQuery})
          ORDER BY "score" DESC, c."id" ASC
          LIMIT ${candidateLimit}
        `;

    if (!vectorLiteral) {
      return { keywordRows: kwRows, vectorRows: [] as RawSearchRow[] };
    }

    const vecRows = categoryFilter
      ? await tx.$queryRaw<RawSearchRow[]>`
          SELECT
            c."id" AS "chunkId",
            c."documentId",
            d."documentCode",
            d."title",
            d."category"::text AS "category",
            d."version",
            c."sectionId",
            c."headingPath",
            c."pageNumber",
            c."startLine",
            c."endLine",
            c."content",
            d."sourceAuthority",
            d."sourceReference",
            d."effectiveFrom",
            d."effectiveTo",
            (1 - (c."embedding" <=> ${vectorLiteral}::vector))::double precision AS "score"
          FROM "DocumentChunk" c
          INNER JOIN "BuildingDocument" d ON d."id" = c."documentId"
          WHERE d."status" = 'PUBLISHED'
            AND d."visibility" = 'RESIDENTS'
            AND d."category" <> 'INTERNAL_SOP'
            AND d."category"::text = ${categoryFilter}
            AND d."indexingStatus" IN ('INDEXED', 'PARTIAL')
            AND (d."effectiveFrom" IS NULL OR d."effectiveFrom" <= ${now})
            AND (d."effectiveTo" IS NULL OR d."effectiveTo" >= ${now})
            AND c."embedding" IS NOT NULL
            AND c."embeddingModel" = ${provider.modelName}
          ORDER BY c."embedding" <=> ${vectorLiteral}::vector ASC, c."id" ASC
          LIMIT ${candidateLimit}
        `
      : await tx.$queryRaw<RawSearchRow[]>`
          SELECT
            c."id" AS "chunkId",
            c."documentId",
            d."documentCode",
            d."title",
            d."category"::text AS "category",
            d."version",
            c."sectionId",
            c."headingPath",
            c."pageNumber",
            c."startLine",
            c."endLine",
            c."content",
            d."sourceAuthority",
            d."sourceReference",
            d."effectiveFrom",
            d."effectiveTo",
            (1 - (c."embedding" <=> ${vectorLiteral}::vector))::double precision AS "score"
          FROM "DocumentChunk" c
          INNER JOIN "BuildingDocument" d ON d."id" = c."documentId"
          WHERE d."status" = 'PUBLISHED'
            AND d."visibility" = 'RESIDENTS'
            AND d."category" <> 'INTERNAL_SOP'
            AND d."indexingStatus" IN ('INDEXED', 'PARTIAL')
            AND (d."effectiveFrom" IS NULL OR d."effectiveFrom" <= ${now})
            AND (d."effectiveTo" IS NULL OR d."effectiveTo" >= ${now})
            AND c."embedding" IS NOT NULL
            AND c."embeddingModel" = ${provider.modelName}
          ORDER BY c."embedding" <=> ${vectorLiteral}::vector ASC, c."id" ASC
          LIMIT ${candidateLimit}
        `;

    return { keywordRows: kwRows, vectorRows: vecRows };
  });

  // Post-HNSW-scan cosine similarity floor keeps index scan intact while dropping noise matches
  const filteredVectorRows = vectorRows.filter(
    (row) => Number.isFinite(Number(row.score)) && Number(row.score) >= minVectorSimilarity
  );

  const results = fuseResultsWithRrf(keywordRows, filteredVectorRows, topK);

  let mode: RetrievalMode = 'HYBRID';
  let fallbackReason: RetrievalResponse['fallbackReason'] = null;
  if (embeddingUnavailable) {
    mode = 'KEYWORD_FALLBACK';
    fallbackReason = 'EMBEDDING_UNAVAILABLE';
  } else if (vectorRows.length === 0 || (filteredVectorRows.length === 0 && keywordRows.length > 0)) {
    mode = 'KEYWORD_FALLBACK';
    fallbackReason = 'NO_EMBEDDED_CHUNKS';
  }

  return {
    mode,
    fallbackReason,
    embeddingModel: provider.modelName,
    topK,
    total: results.length,
    results,
  };
}
