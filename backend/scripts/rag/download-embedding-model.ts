// =========================================================================
// CLI: Download local RAG embedding model into RAG_EMBEDDING_CACHE_DIR
// Usage: npm run rag:download-model
// NOTE: Runtime API strictly sets allowRemoteModels=false. Run this script
//       explicitly during provisioning/deploy — never in CI unit tests.
// =========================================================================

import fs from 'fs';
import {
  getRagEmbeddingCacheDir,
  getRagEmbeddingModel,
} from '../../src/modules/rag/rag.config';
import {
  hasLocalModelCache,
  resolveLocalModelDirectory,
} from '../../src/modules/rag/embedding.service';

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

async function main() {
  const modelName = getRagEmbeddingModel();
  const cacheDir = getRagEmbeddingCacheDir();
  fs.mkdirSync(cacheDir, { recursive: true });

  console.log(`[RAG] Provisioning embedding model: ${modelName}`);
  console.log(`[RAG] Target cache directory: ${cacheDir}`);

  const transformers = await dynamicImport('@huggingface/transformers');
  transformers.env.allowRemoteModels = true;
  transformers.env.allowLocalModels = true;
  transformers.env.cacheDir = cacheDir;

  const extractor = await transformers.pipeline('feature-extraction', modelName, {
    dtype: 'q8',
  });

  const smoke = await extractor('query: kiểm tra mô hình embedding tiếng Việt', {
    pooling: 'mean',
    normalize: true,
  });

  console.log(
    `[RAG] Downloaded & verified model ${modelName} (dims=${smoke?.data?.length ?? 'unknown'})`
  );
  console.log(`[RAG] Model folder: ${resolveLocalModelDirectory(cacheDir, modelName)}`);
  console.log(`[RAG] Offline cache ready: ${hasLocalModelCache(cacheDir, modelName)}`);
}

main().catch((err) => {
  console.error('[RAG] Failed to download embedding model:', err?.message || err);
  process.exit(1);
});
