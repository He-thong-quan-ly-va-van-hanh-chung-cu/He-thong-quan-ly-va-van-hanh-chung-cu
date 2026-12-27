-- =========================================================================
-- MIGRATION #8 — PROMPT 9/10:
--   1. ExpenseVoucherStatus: add PENDING_BQT_APPROVAL
--   2. IdempotencyRecord: leaseOwnerId, leaseExpiresAt, lastHeartbeatAt + index + state CHECK
--   3. ReportExportJobStatus enum + ReportExportJob table (async controlled CSV/XLSX export)
-- Strictly additive & zero-data-loss.
-- =========================================================================

-- 1. Add PENDING_BQT_APPROVAL to ExpenseVoucherStatus
ALTER TYPE "ExpenseVoucherStatus" ADD VALUE IF NOT EXISTS 'PENDING_BQT_APPROVAL';

-- 2. Add lease/heartbeat columns to IdempotencyRecord
ALTER TABLE "IdempotencyRecord"
  ADD COLUMN "leaseOwnerId" TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "lastHeartbeatAt" TIMESTAMP(3);

-- Backfill existing IN_PROGRESS rows so cleanup uses leaseExpiresAt cleanly
UPDATE "IdempotencyRecord"
SET
  "leaseExpiresAt" = "expiresAt",
  "lastHeartbeatAt" = "updatedAt"
WHERE "state" = 'IN_PROGRESS'
  AND "leaseExpiresAt" IS NULL;

CREATE INDEX "IdempotencyRecord_state_leaseExpiresAt_idx"
  ON "IdempotencyRecord"("state", "leaseExpiresAt");

ALTER TABLE "IdempotencyRecord"
  ADD CONSTRAINT "IdempotencyRecord_state_valid_check"
  CHECK ("state" IN ('IN_PROGRESS', 'COMPLETED', 'FAILED'));

-- 3. Create ReportExportJobStatus & ReportExportJob
CREATE TYPE "ReportExportJobStatus" AS ENUM (
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'EXPIRED'
);

CREATE TABLE "ReportExportJob" (
  "id" SERIAL NOT NULL,
  "jobCode" TEXT NOT NULL,
  "reportType" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "filters" JSONB NOT NULL,
  "status" "ReportExportJobStatus" NOT NULL DEFAULT 'PENDING',
  "rowCount" INTEGER NOT NULL DEFAULT 0,
  "fileName" TEXT,
  "contentType" TEXT,
  "payloadBytes" BYTEA,
  "errorMessage" TEXT,
  "requestedById" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ReportExportJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReportExportJob_rowCount_nonneg_check" CHECK ("rowCount" >= 0)
);

CREATE UNIQUE INDEX "ReportExportJob_jobCode_key"
  ON "ReportExportJob"("jobCode");

CREATE INDEX "ReportExportJob_requestedById_createdAt_idx"
  ON "ReportExportJob"("requestedById", "createdAt");

CREATE INDEX "ReportExportJob_status_expiresAt_idx"
  ON "ReportExportJob"("status", "expiresAt");

ALTER TABLE "ReportExportJob"
  ADD CONSTRAINT "ReportExportJob_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
