-- =========================================================================
-- RAG WAVE 2/4 MIGRATION (ADDITIVE & ZERO-DATA-LOSS):
--   1. Enable PostgreSQL pgvector extension
--   2. Create enum DocumentIndexingStatus
--   3. Add additive indexing columns & index to BuildingDocument
--   4. Create DocumentChunk table with vector(384) & tsvector columns
--   5. Create unique, lookup, GIN FTS, and HNSW cosine similarity indexes
--   6. Add CHECK constraints:
--      - BuildingDocument_indexing_valid_check
--      - DocumentChunk_valid_check
--   (Tables: 53 -> 54, Sequences: 52 -> 53, CHECKs: 69 -> 71)
-- =========================================================================

-- 1. Enable pgvector extension (requires pgvector/pgvector:pg16 or pgvector installed)
CREATE EXTENSION IF NOT EXISTS "vector";

-- 2. Create enum DocumentIndexingStatus
CREATE TYPE "DocumentIndexingStatus" AS ENUM (
  'NOT_INDEXED',
  'PENDING',
  'PROCESSING',
  'INDEXED',
  'PARTIAL',
  'FAILED'
);

-- 3. Add additive indexing status columns to BuildingDocument
ALTER TABLE "BuildingDocument"
  ADD COLUMN "indexingStatus" "DocumentIndexingStatus" NOT NULL DEFAULT 'NOT_INDEXED',
  ADD COLUMN "indexingError" TEXT,
  ADD COLUMN "indexedAt" TIMESTAMP(3),
  ADD COLUMN "indexedContentHash" TEXT,
  ADD COLUMN "indexedModel" TEXT,
  ADD COLUMN "indexedChunkCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "BuildingDocument_indexingStatus_idx" ON "BuildingDocument"("indexingStatus");

-- 4. Create DocumentChunk table
CREATE TABLE "DocumentChunk" (
  "id" SERIAL NOT NULL,
  "documentId" INTEGER NOT NULL,
  "chunkIndex" INTEGER NOT NULL,
  "sectionId" TEXT,
  "headingPath" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "pageNumber" INTEGER,
  "startLine" INTEGER,
  "endLine" INTEGER,
  "content" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "tokenCount" INTEGER NOT NULL,
  "embedding" vector(384),
  "embeddingModel" TEXT,
  "searchVector" tsvector,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id")
);

-- 5. Indexes and Foreign Key
CREATE UNIQUE INDEX "DocumentChunk_documentId_chunkIndex_key" ON "DocumentChunk"("documentId", "chunkIndex");
CREATE INDEX "DocumentChunk_documentId_idx" ON "DocumentChunk"("documentId");
CREATE INDEX "DocumentChunk_contentHash_idx" ON "DocumentChunk"("contentHash");
CREATE INDEX "DocumentChunk_searchVector_idx" ON "DocumentChunk" USING GIN ("searchVector");
CREATE INDEX "DocumentChunk_embedding_hnsw_idx" ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops);

ALTER TABLE "DocumentChunk"
  ADD CONSTRAINT "DocumentChunk_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "BuildingDocument"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- 6. Domain Integrity CHECK Constraints (total CHECKs: 69 -> 71)
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_indexing_valid_check"
  CHECK (
    "indexedChunkCount" >= 0
    AND ("indexedContentHash" IS NULL OR "indexedContentHash" ~ '^[a-f0-9]{64}$')
    AND ("indexingStatus" <> 'INDEXED' OR "indexedAt" IS NOT NULL)
  );

ALTER TABLE "DocumentChunk"
  ADD CONSTRAINT "DocumentChunk_valid_check"
  CHECK (
    "chunkIndex" >= 0
    AND "tokenCount" >= 0
    AND length(btrim("content")) > 0
    AND "contentHash" ~ '^[a-f0-9]{64}$'
    AND ("pageNumber" IS NULL OR "pageNumber" >= 1)
    AND ("startLine" IS NULL OR "startLine" >= 1)
    AND ("endLine" IS NULL OR "endLine" >= 1)
    AND ("startLine" IS NULL OR "endLine" IS NULL OR "endLine" >= "startLine")
  );
