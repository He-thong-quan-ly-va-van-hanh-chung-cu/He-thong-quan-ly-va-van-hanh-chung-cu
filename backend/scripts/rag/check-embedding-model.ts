// =========================================================================
// CLI: Verify offline RAG embedding model cache (strictly no network access)
// Usage: npm run rag:check-model
// =========================================================================

import {
  LocalTransformersEmbeddingProvider,
  hasLocalModelCache,
  resolveLocalModelDirectory,
} from '../../src/modules/rag/embedding.service';
import {
  getRagEmbeddingCacheDir,
  getRagEmbeddingModel,
} from '../../src/modules/rag/rag.config';

async function main() {
  const modelName = getRagEmbeddingModel();
  const cacheDir = getRagEmbeddingCacheDir();
  const modelDir = resolveLocalModelDirectory(cacheDir, modelName);

  console.log(`[RAG] Checking local embedding model: ${modelName}`);
  console.log(`[RAG] Cache path: ${modelDir}`);

  if (!hasLocalModelCache(cacheDir, modelName)) {
    console.error(
      '[RAG] MISSING: Local model cache not found. Run "npm run rag:download-model" with network access.'
    );
    process.exit(1);
  }

  const provider = new LocalTransformersEmbeddingProvider({ modelName, cacheDir });
  const vec = await provider.embedQuery('phí quản lý chung cư');
  console.log(`[RAG] OK: Offline inference succeeded (dimension=${vec.length}).`);
}

main().catch((err) => {
  console.error('[RAG] CHECK FAILED:', err?.message || err);
  process.exit(1);
});
