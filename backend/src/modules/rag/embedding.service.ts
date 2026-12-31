// =========================================================================
// RAG WAVE 2/4 — LOCAL EMBEDDING PROVIDER (OFFLINE-FIRST)
// Runtime strictly enforces allowRemoteModels = false and local_files_only = true.
// Default model: Xenova/multilingual-e5-small (384-dim, quantized q8).
// Tests use MockEmbeddingProvider (deterministic, zero network / 118MB download).
// =========================================================================

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  RAG_EMBEDDING_DIMENSION,
  getRagEmbeddingCacheDir,
  getRagEmbeddingModel,
} from './rag.config';

export interface EmbeddingProvider {
  readonly modelName: string;
  readonly dimension: number;
  embedPassage(text: string): Promise<number[]>;
  embedPassages(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
  isAvailable(): Promise<boolean>;
}

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

export function normalizeTextForEmbedding(raw: string): string {
  return String(raw ?? '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .normalize('NFC')
    .trim();
}

export function l2NormalizeVector(values: ArrayLike<number>, expectedDim = RAG_EMBEDDING_DIMENSION): number[] {
  if (!values || values.length !== expectedDim) {
    throw new Error(
      `EMBEDDING_DIMENSION_MISMATCH: expected ${expectedDim} dimensions, received ${values?.length ?? 0}.`
    );
  }
  const out = new Array<number>(expectedDim);
  let sumSq = 0;
  for (let i = 0; i < expectedDim; i++) {
    const v = Number(values[i]);
    if (!Number.isFinite(v)) {
      throw new Error(`EMBEDDING_INVALID_VALUE: non-finite float at index ${i}.`);
    }
    out[i] = v;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= 0) {
    throw new Error('EMBEDDING_ZERO_NORM: cannot normalize a zero-length vector.');
  }
  for (let i = 0; i < expectedDim; i++) {
    out[i] = out[i] / norm;
  }
  return out;
}

export function serializeVectorLiteral(values: number[], expectedDim = RAG_EMBEDDING_DIMENSION): string {
  const normalized = l2NormalizeVector(values, expectedDim);
  const parts = normalized.map((v) => {
    if (!Number.isFinite(v)) {
      throw new Error('EMBEDDING_INVALID_VALUE: non-finite vector component.');
    }
    return Number(v.toFixed(7)).toString();
  });
  return `[${parts.join(',')}]`;
}

export function resolveLocalModelDirectory(cacheDir: string, modelName: string): string {
  return path.join(cacheDir, ...modelName.split('/'));
}

export function hasLocalModelCache(cacheDir: string, modelName: string): boolean {
  const modelDir = resolveLocalModelDirectory(cacheDir, modelName);
  const configPath = path.join(modelDir, 'config.json');
  const onnxDir = path.join(modelDir, 'onnx');
  return fs.existsSync(configPath) && fs.existsSync(onnxDir);
}

export class LocalTransformersEmbeddingProvider implements EmbeddingProvider {
  readonly modelName: string;
  readonly cacheDir: string;
  readonly dimension = RAG_EMBEDDING_DIMENSION;

  private extractorPromise: Promise<any> | null = null;

  constructor(options?: { modelName?: string; cacheDir?: string }) {
    this.modelName = options?.modelName?.trim() || getRagEmbeddingModel();
    this.cacheDir = options?.cacheDir?.trim() || getRagEmbeddingCacheDir();
  }

  async isAvailable(): Promise<boolean> {
    return hasLocalModelCache(this.cacheDir, this.modelName);
  }

  private async getExtractor(): Promise<any> {
    if (!hasLocalModelCache(this.cacheDir, this.modelName)) {
      throw new Error(
        `EMBEDDING_MODEL_NOT_CACHED: local model cache missing for ${this.modelName} at ${this.cacheDir}. Run "npm run rag:download-model" during deployment provisioning.`
      );
    }

    if (!this.extractorPromise) {
      this.extractorPromise = (async () => {
        const transformers = await dynamicImport('@huggingface/transformers');
        if (transformers?.env) {
          transformers.env.allowRemoteModels = false;
          transformers.env.allowLocalModels = true;
          transformers.env.localModelPath = this.cacheDir;
          transformers.env.cacheDir = this.cacheDir;
        }
        return transformers.pipeline('feature-extraction', this.modelName, {
          dtype: 'q8',
          local_files_only: true,
        });
      })().catch((err) => {
        this.extractorPromise = null;
        throw err;
      });
    }

    return this.extractorPromise;
  }

  private async embedWithPrefix(prefix: 'passage: ' | 'query: ', text: string): Promise<number[]> {
    const normalized = normalizeTextForEmbedding(text);
    if (!normalized) {
      throw new Error('EMBEDDING_EMPTY_TEXT: cannot embed empty text.');
    }
    const extractor = await this.getExtractor();
    const output = await extractor(`${prefix}${normalized}`, {
      pooling: 'mean',
      normalize: true,
    });
    const rawData: ArrayLike<number> | undefined = output?.data;
    if (!rawData || rawData.length !== this.dimension) {
      throw new Error(
        `EMBEDDING_DIMENSION_MISMATCH: model ${this.modelName} returned ${rawData?.length ?? 0} dims, expected ${this.dimension}.`
      );
    }
    return l2NormalizeVector(rawData, this.dimension);
  }

  async embedPassage(text: string): Promise<number[]> {
    return this.embedWithPrefix('passage: ', text);
  }

  async embedPassages(texts: string[]): Promise<number[][]> {
    const results: number[][] = [];
    for (const text of texts) {
      results.push(await this.embedPassage(text));
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.embedWithPrefix('query: ', text);
  }
}

/**
 * Deterministic offline embedding provider for unit & PostgreSQL integration tests.
 * Uses hashed token-projection + L2 normalization so matching terms yield higher cosine similarity
 * without downloading any model weights.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly modelName: string;
  readonly dimension = RAG_EMBEDDING_DIMENSION;
  private readonly shouldFail: boolean;
  private readonly failMessage: string;
  private readonly available: boolean;

  constructor(options?: {
    modelName?: string;
    shouldFail?: boolean;
    failMessage?: string;
    available?: boolean;
  }) {
    this.modelName = options?.modelName || 'mock/multilingual-e5-small-test';
    this.shouldFail = options?.shouldFail ?? false;
    this.failMessage = options?.failMessage || 'MOCK_EMBEDDING_FAILURE';
    this.available = options?.available ?? !this.shouldFail;
  }

  async isAvailable(): Promise<boolean> {
    return this.available;
  }

  private hashTokenToVector(text: string): number[] {
    const vec = new Array<number>(this.dimension).fill(0);
    const cleaned = normalizeTextForEmbedding(text)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ');
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      vec[0] = 1;
      return vec;
    }

    for (const token of tokens) {
      // Token unigram feature
      const digest = crypto.createHash('sha256').update(token, 'utf8').digest();
      for (let slot = 0; slot < 4; slot++) {
        const idx = digest.readUInt16BE(slot * 2) % this.dimension;
        const sign = digest[8 + slot] % 2 === 0 ? 1 : -1;
        vec[idx] += sign * (1 + token.length * 0.05);
      }
      // Diacritic-folded fallback feature for Vietnamese matching resilience
      const folded = token
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd');
      if (folded !== token) {
        const fDigest = crypto.createHash('sha256').update(`fold:${folded}`, 'utf8').digest();
        const idx = fDigest.readUInt16BE(0) % this.dimension;
        const sign = fDigest[2] % 2 === 0 ? 1 : -1;
        vec[idx] += sign * 0.5;
      }
    }

    return l2NormalizeVector(vec, this.dimension);
  }

  async embedPassage(text: string): Promise<number[]> {
    if (this.shouldFail) throw new Error(this.failMessage);
    const normalized = normalizeTextForEmbedding(text);
    if (!normalized) throw new Error('EMBEDDING_EMPTY_TEXT: cannot embed empty text.');
    return this.hashTokenToVector(normalized);
  }

  async embedPassages(texts: string[]): Promise<number[][]> {
    if (this.shouldFail) throw new Error(this.failMessage);
    const results: number[][] = [];
    for (const text of texts) {
      results.push(await this.embedPassage(text));
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    if (this.shouldFail) throw new Error(this.failMessage);
    const normalized = normalizeTextForEmbedding(text);
    if (!normalized) throw new Error('EMBEDDING_EMPTY_TEXT: cannot embed empty text.');
    return this.hashTokenToVector(normalized);
  }
}

let customProviderOverride: EmbeddingProvider | null = null;
let defaultProviderSingleton: LocalTransformersEmbeddingProvider | null = null;

export function getDefaultEmbeddingProvider(): EmbeddingProvider {
  if (customProviderOverride) {
    return customProviderOverride;
  }
  const modelName = getRagEmbeddingModel();
  const cacheDir = getRagEmbeddingCacheDir();
  if (
    !defaultProviderSingleton ||
    defaultProviderSingleton.modelName !== modelName ||
    defaultProviderSingleton.cacheDir !== cacheDir
  ) {
    defaultProviderSingleton = new LocalTransformersEmbeddingProvider({ modelName, cacheDir });
  }
  return defaultProviderSingleton;
}

export function setEmbeddingProviderForTests(provider: EmbeddingProvider | null): void {
  customProviderOverride = provider;
}
