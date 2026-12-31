// =========================================================================
// RAG WAVE 2/4 — CONFIGURATION & FEATURE FLAGS
// All RAG flags default to FALSE (fail-closed) until explicitly enabled.
// =========================================================================

import path from 'path';

export const RAG_EMBEDDING_DIMENSION = 384;
export const RAG_DEFAULT_EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
export const RAG_DEFAULT_CACHE_DIR = './.rag-model-cache';
export const RAG_MODEL_MAX_INPUT_TOKENS = 512;
export const RAG_MAX_HEADING_PREFIX_TOKENS = 96;
export const RAG_DEFAULT_RETRIEVAL_TIMEOUT_MS = 5000;
export const RAG_MIN_RETRIEVAL_TIMEOUT_MS = 500;
export const RAG_MAX_RETRIEVAL_TIMEOUT_MS = 30_000;
export const RAG_DEFAULT_MIN_VECTOR_SIMILARITY = 0.15;
export const RAG_RRF_K = 60;
export const RAG_DEFAULT_TOP_K = 5;
export const RAG_MAX_TOP_K = 10;
export const RAG_MIN_QUERY_LENGTH = 2;
export const RAG_MAX_QUERY_LENGTH = 500;
export const RAG_MAX_CHUNK_TOKENS = 420;
export const RAG_CHUNK_OVERLAP_TOKENS = 60;
export const RAG_MIN_CHUNK_CHARS = 20;
export const RAG_CHUNKING_VERSION = 'v1';
export const RAG_MAX_INDEXING_ERROR_LENGTH = 500;
export const RAG_MAX_EXCERPT_LENGTH = 1200;

export function isRagIndexingEnabled(): boolean {
  return process.env.RAG_INDEXING_ENABLED === 'true';
}

export function isRagRetrievalEnabled(): boolean {
  return process.env.RAG_RETRIEVAL_ENABLED === 'true';
}

export function getRagEmbeddingModel(): string {
  const configured = process.env.RAG_EMBEDDING_MODEL?.trim();
  return configured || RAG_DEFAULT_EMBEDDING_MODEL;
}

export function getRagEmbeddingCacheDir(): string {
  const configured = process.env.RAG_EMBEDDING_CACHE_DIR?.trim() || RAG_DEFAULT_CACHE_DIR;
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

/**
 * Distinct directory for Transformers.js `env.localModelPath` (raw local model folders)
 * so it never collides with `env.cacheDir` (Transformers.js FileCache storage).
 */
export function getRagEmbeddingLocalModelPath(cacheDir: string = getRagEmbeddingCacheDir()): string {
  const configured = process.env.RAG_EMBEDDING_LOCAL_MODEL_PATH?.trim();
  if (configured) {
    const resolved = path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
    if (path.resolve(resolved) !== path.resolve(cacheDir)) {
      return resolved;
    }
  }
  return path.join(cacheDir, '__local_models__');
}

export function getRagRetrievalTimeoutMs(): number {
  const raw = Number(process.env.RAG_RETRIEVAL_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) {
    return RAG_DEFAULT_RETRIEVAL_TIMEOUT_MS;
  }
  return Math.min(RAG_MAX_RETRIEVAL_TIMEOUT_MS, Math.max(RAG_MIN_RETRIEVAL_TIMEOUT_MS, Math.floor(raw)));
}

export function getRagMinVectorSimilarity(): number {
  const rawStr = process.env.RAG_MIN_VECTOR_SIMILARITY?.trim();
  if (!rawStr) {
    return RAG_DEFAULT_MIN_VECTOR_SIMILARITY;
  }
  const raw = Number(rawStr);
  if (!Number.isFinite(raw)) {
    return RAG_DEFAULT_MIN_VECTOR_SIMILARITY;
  }
  return Math.min(1, Math.max(0, raw));
}
