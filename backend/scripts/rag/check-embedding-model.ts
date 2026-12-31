// =========================================================================
// CLI: Verify offline RAG embedding model cache & exact tokenizer (NO network)
// Usage: npm run rag:check-model
// =========================================================================

import {
  RAG_EMBEDDING_DIMENSION,
  RAG_MODEL_MAX_INPUT_TOKENS,
  getRagEmbeddingCacheDir,
  getRagEmbeddingLocalModelPath,
  getRagEmbeddingModel,
} from '../../src/modules/rag/rag.config';
import {
  LocalTransformersEmbeddingProvider,
  inspectLocalModelCache,
} from '../../src/modules/rag/embedding.service';
import {
  buildFullPassageInput,
  chunkDocumentText,
} from '../../src/modules/rag/chunking.service';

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

  console.log(`[RAG] Checking local embedding model (strict offline): ${modelName}`);
  console.log(`[RAG] cacheDir (FileCache): ${cacheDir}`);
  console.log(`[RAG] localModelPath (raw local models): ${localModelPath}`);

  const inspection = inspectLocalModelCache(cacheDir, modelName, localModelPath);
  if (!inspection.ready) {
    console.error(
      `[RAG] MISSING: Local model cache incomplete (missing: ${inspection.missingFiles.join(', ')}). Run "npm run rag:download-model" with network access.`
    );
    process.exit(1);
  }
  console.log(`[RAG] Cache ready (source=${inspection.source}, dir=${inspection.modelDir}).`);

  const provider = new LocalTransformersEmbeddingProvider({
    modelName,
    cacheDir,
    localModelPath,
  });

  const qVec = await provider.embedQuery('phí quản lý chung cư và quy định phòng cháy chữa cháy');
  const pVec = await provider.embedPassage('Nội quy tòa nhà: không để đồ cản trở lối thoát hiểm tầng hầm.');
  assertValidVector(qVec, 'Offline Vietnamese query embedding');
  assertValidVector(pVec, 'Offline Vietnamese passage embedding');

  const counter = await provider.getTokenCounter();
  if (!counter || counter.mode !== 'EXACT_MODEL_TOKENIZER') {
    throw new Error('Exact model tokenizer failed to load offline.');
  }

  // Verify real SentencePiece tokenizer chunk budget on Vietnamese, English, headings, tables & unbroken strings
  const longVi = Array.from(
    { length: 180 },
    (_, i) => `Điều khoản số ${i + 1}: cư dân tuân thủ nội quy sử dụng thang máy, hành lang thoát hiểm và phòng rác.`
  ).join(' ');
  const longEn = Array.from(
    { length: 180 },
    (_, i) => `Clause ${i + 1}: residents must comply with common area maintenance and elevator safety guidelines.`
  ).join(' ');
  const unbroken = `https://example.invalid/doc/${'a1b2c3d4'.repeat(280)}`;
  const rows = Array.from(
    { length: 30 },
    (_, i) => `| Hạng mục ${i + 1} | Mô tả chi tiết quy định và mức phí dịch vụ thứ ${i + 1} trong tòa nhà |`
  ).join('\n');

  const smokeDoc = [
    '# Nội quy tòa nhà tổng hợp',
    '## Tiếng Việt dài',
    longVi,
    '## English Long Section',
    longEn,
    '## Chuỗi dài không khoảng trắng',
    unbroken,
    '## Bảng biểu phí',
    '| Khoản mục | Nội dung chi tiết |',
    '| --- | --- |',
    rows,
  ].join('\n\n');

  const chunkResult = chunkDocumentText(smokeDoc, { tokenCounter: counter });
  if (chunkResult.tokenCountMode !== 'EXACT_MODEL_TOKENIZER') {
    throw new Error(`Expected EXACT_MODEL_TOKENIZER, got ${chunkResult.tokenCountMode}`);
  }
  for (const ch of chunkResult.chunks) {
    const exactFull = counter.countTokens(buildFullPassageInput(ch.headingPath, ch.content));
    if (exactFull > RAG_MODEL_MAX_INPUT_TOKENS || ch.tokenCount !== exactFull) {
      throw new Error(
        `Chunk #${ch.chunkIndex} exceeded or mismatched exact token limit (stored=${ch.tokenCount}, exact=${exactFull}, max=${RAG_MODEL_MAX_INPUT_TOKENS}).`
      );
    }
  }

  const maxChunkTokens = Math.max(...chunkResult.chunks.map((c) => c.tokenCount));
  console.log(
    `[RAG] OK: Offline inference succeeded (dims=${qVec.length}, allFinite=true, unitNorm=true).`
  );
  console.log(
    `[RAG] OK: Exact tokenizer verified (mode=${counter.mode}, chunks=${chunkResult.chunks.length}, maxFullInputTokens=${maxChunkTokens}/${RAG_MODEL_MAX_INPUT_TOKENS}).`
  );
}

main().catch((err) => {
  console.error('[RAG] CHECK FAILED:', err?.message || err);
  process.exit(1);
});
