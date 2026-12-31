// =========================================================================
// CLI: Download local RAG embedding model into RAG_EMBEDDING_CACHE_DIR
// Usage: npm run rag:download-model
// NOTE: Runtime API strictly sets allowRemoteModels=false and local_files_only=true.
//       Run this script explicitly during provisioning/deploy — never in CI unit tests.
//       Exits non-zero if offline cache or strict offline inference is not ready.
// =========================================================================

import fs from 'fs';
import {
  RAG_EMBEDDING_DIMENSION,
  getRagEmbeddingCacheDir,
  getRagEmbeddingLocalModelPath,
  getRagEmbeddingModel,
} from '../../src/modules/rag/rag.config';
import {
  LocalTransformersEmbeddingProvider,
  inspectLocalModelCache,
} from '../../src/modules/rag/embedding.service';

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

function assertValidVector(vec: number[], label: string): void {
  if (!Array.isArray(vec) || vec.length !== RAG_EMBEDDING_DIMENSION) {
    throw new Error(
      `${label}: expected ${RAG_EMBEDDING_DIMENSION} dims, got ${vec?.length ?? 0}.`
    );
  }
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    if (!Number.isFinite(vec[i])) {
      throw new Error(`${label}: non-finite value at index ${i}.`);
    }
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (Math.abs(norm - 1) > 1e-4) {
    throw new Error(`${label}: expected L2 unit norm (~1.0), got ${norm}.`);
  }
}

async function main() {
  const modelName = getRagEmbeddingModel();
  const cacheDir = getRagEmbeddingCacheDir();
  const localModelPath = getRagEmbeddingLocalModelPath(cacheDir);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(localModelPath, { recursive: true });

  console.log(`[RAG] Provisioning embedding model: ${modelName}`);
  console.log(`[RAG] Transformers.js cacheDir (FileCache): ${cacheDir}`);
  console.log(`[RAG] Transformers.js localModelPath (raw local models): ${localModelPath}`);

  const transformers = await dynamicImport('@huggingface/transformers');
  transformers.env.allowRemoteModels = true;
  transformers.env.allowLocalModels = true;
  transformers.env.cacheDir = cacheDir;
  transformers.env.localModelPath = localModelPath;

  const extractor = await transformers.pipeline('feature-extraction', modelName, {
    dtype: 'q8',
    cache_dir: cacheDir,
  });

  // Dispose downloader handle before running strict offline verification pass
  if (typeof extractor?.dispose === 'function') {
    await extractor.dispose();
  }

  const inspection = inspectLocalModelCache(cacheDir, modelName, localModelPath);
  if (!inspection.ready) {
    console.error(
      `[RAG] OFFLINE CACHE NOT READY for ${modelName}. Missing files: ${inspection.missingFiles.join(', ')}`
    );
    process.exit(1);
  }

  console.log(`[RAG] Cache layout verified (source=${inspection.source}, dir=${inspection.modelDir}).`);

  // Strict offline verification pass (allowRemoteModels=false, local_files_only=true)
  const offlineProvider = new LocalTransformersEmbeddingProvider({
    modelName,
    cacheDir,
    localModelPath,
  });

  const queryVec = await offlineProvider.embedQuery('phí quản lý và gửi xe chung cư');
  const passageVec = await offlineProvider.embedPassage('Nội quy chung cư: cư dân đăng ký thẻ gửi xe tại lễ tân tầng 1.');
  assertValidVector(queryVec, 'Offline query embedding');
  assertValidVector(passageVec, 'Offline passage embedding');

  const counter = await offlineProvider.getTokenCounter();
  if (!counter || counter.mode !== 'EXACT_MODEL_TOKENIZER') {
    console.error('[RAG] OFFLINE TOKENIZER CHECK FAILED: exact model tokenizer could not be loaded offline.');
    process.exit(1);
  }

  const sampleTokens = counter.countTokens('query: kiểm tra bộ đếm token tiếng Việt');
  console.log(
    `[RAG] Offline verification PASSED (model=${modelName}, dims=${queryVec.length}, tokenizerMode=${counter.mode}, sampleTokens=${sampleTokens}).`
  );
}

main().catch((err) => {
  console.error('[RAG] Failed to download/verify embedding model:', err?.message || err);
  process.exit(1);
});
