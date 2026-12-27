-- =========================================================================
-- MIGRATION #10 — PROMPT 10/10 (ADDITIVE & ZERO-DATA-LOSS):
--   1. Justified indexes for DB-side reporting aggregations:
--      - Payment("paidAt")
--      - PaymentReversal("status", "postedAt")
--      - Invoice("workflowStatus", "issuedAt", "id")
--      - Ticket("status", "slaDueAt", "roomId")
--   2. Real async worker lease, retry & snapshot fields on ReportExportJob
--      + worker queue index + attempts CHECK constraint.
-- =========================================================================

-- 1. Reporting performance indexes
CREATE INDEX "Payment_paidAt_idx" ON "Payment"("paidAt");
CREATE INDEX "PaymentReversal_status_postedAt_idx" ON "PaymentReversal"("status", "postedAt");
CREATE INDEX "Invoice_workflowStatus_issuedAt_id_idx" ON "Invoice"("workflowStatus", "issuedAt", "id");
CREATE INDEX "Ticket_status_slaDueAt_roomId_idx" ON "Ticket"("status", "slaDueAt", "roomId");

-- 2. ReportExportJob async worker lease & retry columns
ALTER TABLE "ReportExportJob"
  ADD COLUMN "leaseOwnerId" TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "nextRetryAt" TIMESTAMP(3),
  ADD COLUMN "snapshotAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "ReportExportJob_status_nextRetryAt_leaseExpiresAt_idx"
  ON "ReportExportJob"("status", "nextRetryAt", "leaseExpiresAt");

ALTER TABLE "ReportExportJob"
  ADD CONSTRAINT "ReportExportJob_attempts_valid_check"
  CHECK ("attemptCount" >= 0 AND "maxAttempts" >= 1 AND "attemptCount" <= "maxAttempts");
