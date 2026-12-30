-- =========================================================================
-- RAG WAVE 1/4 MIGRATION (ADDITIVE & ZERO-DATA-LOSS):
--   1. Create enum DocumentIngestionStatus
--   2. Add nullable metadata/provenance & ingestion columns to BuildingDocument
--   3. Remediate any legacy INTERNAL_SOP rows with visibility <> 'STAFF_ONLY'
--      without deleting or modifying content/version/creator history
--   4. Pre-check & create anti-fork / documentCode unique indexes
--   5. Add CHECK constraints:
--      - BuildingDocument_internal_sop_staff_only_check
--      - BuildingDocument_ingestion_valid_check
--   (Tables: 53 unchanged, Sequences: 52 unchanged, CHECKs: 62 -> 64)
-- =========================================================================

-- 1. Create enum DocumentIngestionStatus
CREATE TYPE "DocumentIngestionStatus" AS ENUM (
  'NOT_PROCESSED',
  'EXTRACTED',
  'NEEDS_MANUAL_REVIEW',
  'FAILED'
);

-- 2. Add additive metadata, provenance, and ingestion columns
ALTER TABLE "BuildingDocument"
  ADD COLUMN "documentCode" TEXT,
  ADD COLUMN "sourceAuthority" TEXT,
  ADD COLUMN "sourceReference" TEXT,
  ADD COLUMN "lastReviewedAt" TIMESTAMP(3),
  ADD COLUMN "contentSha256" TEXT,
  ADD COLUMN "extractedText" TEXT,
  ADD COLUMN "extractedAt" TIMESTAMP(3),
  ADD COLUMN "ingestionStatus" "DocumentIngestionStatus" NOT NULL DEFAULT 'NOT_PROCESSED',
  ADD COLUMN "ingestionError" TEXT;

-- 3. Zero-data-loss security remediation for legacy INTERNAL_SOP rows
DO $$
DECLARE
  remediated_count INT;
BEGIN
  UPDATE "BuildingDocument"
  SET "visibility" = 'STAFF_ONLY',
      "updatedAt" = NOW()
  WHERE "category" = 'INTERNAL_SOP'
    AND "visibility" <> 'STAFF_ONLY';
  GET DIAGNOSTICS remediated_count = ROW_COUNT;
  RAISE NOTICE 'RAG WAVE 1 REMEDIATION: updated % legacy INTERNAL_SOP document(s) to STAFF_ONLY (zero data loss)', remediated_count;
END $$;

-- 4. Safe pre-checks before enforcing anti-fork / documentCode uniqueness
DO $$
DECLARE
  fork_count INT;
  dup_code_count INT;
BEGIN
  SELECT COUNT(*) INTO fork_count
  FROM (
    SELECT "previousVersionId"
    FROM "BuildingDocument"
    WHERE "previousVersionId" IS NOT NULL
    GROUP BY "previousVersionId"
    HAVING COUNT(*) > 1
  ) f;
  IF fork_count > 0 THEN
    RAISE EXCEPTION 'RAG_WAVE1_VERSION_FORK_CONFLICT: found % previousVersionId value(s) with multiple child versions; resolve forks manually before applying migration.', fork_count;
  END IF;

  SELECT COUNT(*) INTO dup_code_count
  FROM (
    SELECT "documentCode", "version"
    FROM "BuildingDocument"
    WHERE "documentCode" IS NOT NULL
    GROUP BY "documentCode", "version"
    HAVING COUNT(*) > 1
  ) d;
  IF dup_code_count > 0 THEN
    RAISE EXCEPTION 'RAG_WAVE1_DOCUMENT_CODE_CONFLICT: found % duplicate (documentCode, version) group(s); resolve manually before applying migration.', dup_code_count;
  END IF;
END $$;

-- 5. Replace redundant previousVersionId index with unique anti-fork index & add metadata/ingestion indexes
DROP INDEX IF EXISTS "BuildingDocument_previousVersionId_idx";
CREATE UNIQUE INDEX "BuildingDocument_previousVersionId_key" ON "BuildingDocument"("previousVersionId");
CREATE UNIQUE INDEX "BuildingDocument_documentCode_version_key" ON "BuildingDocument"("documentCode", "version");
CREATE INDEX "BuildingDocument_documentCode_idx" ON "BuildingDocument"("documentCode");
CREATE INDEX "BuildingDocument_ingestionStatus_idx" ON "BuildingDocument"("ingestionStatus");

-- 6. Domain integrity CHECK constraints (total CHECKs: 62 -> 64)
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_internal_sop_staff_only_check"
  CHECK ("category" <> 'INTERNAL_SOP' OR "visibility" = 'STAFF_ONLY');

ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_ingestion_valid_check"
  CHECK (
    ("documentCode" IS NULL OR length(btrim("documentCode")) >= 3)
    AND ("contentSha256" IS NULL OR "contentSha256" ~ '^[a-f0-9]{64}$')
    AND ("ingestionStatus" <> 'EXTRACTED' OR "extractedAt" IS NOT NULL)
  );
