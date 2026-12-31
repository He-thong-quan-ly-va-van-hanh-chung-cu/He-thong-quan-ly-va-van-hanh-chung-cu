-- =========================================================================
-- ACTOR-3ACTOR-01B (AUD-F04): Submitter Identity Tracking & Maker-Checker
--   - Strictly additive & zero-data-loss (no backfill; historical rows stay NULL).
--   - Adds nullable submittedById / submittedAt, FK (ON DELETE SET NULL),
--     index, and submitter != approver CHECK constraint to:
--       Invoice, Budget, Contract, FeeTariff
--   - Does NOT modify 20270107000000_* or 20270107010000_*.
-- =========================================================================

-- 1. Invoice
ALTER TABLE "Invoice"
  ADD COLUMN IF NOT EXISTS "submittedById" INTEGER,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Invoice_submittedById_fkey'
  ) THEN
    ALTER TABLE "Invoice"
      ADD CONSTRAINT "Invoice_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Invoice_submittedById_idx" ON "Invoice"("submittedById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Invoice_submitter_checker_check'
  ) THEN
    ALTER TABLE "Invoice"
      ADD CONSTRAINT "Invoice_submitter_checker_check"
      CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
  END IF;
END $$;

-- 2. Budget
ALTER TABLE "Budget"
  ADD COLUMN IF NOT EXISTS "submittedById" INTEGER,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Budget_submittedById_fkey'
  ) THEN
    ALTER TABLE "Budget"
      ADD CONSTRAINT "Budget_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Budget_submittedById_idx" ON "Budget"("submittedById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Budget_submitter_checker_check'
  ) THEN
    ALTER TABLE "Budget"
      ADD CONSTRAINT "Budget_submitter_checker_check"
      CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
  END IF;
END $$;

-- 3. Contract
ALTER TABLE "Contract"
  ADD COLUMN IF NOT EXISTS "submittedById" INTEGER,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Contract_submittedById_fkey'
  ) THEN
    ALTER TABLE "Contract"
      ADD CONSTRAINT "Contract_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Contract_submittedById_idx" ON "Contract"("submittedById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Contract_submitter_checker_check'
  ) THEN
    ALTER TABLE "Contract"
      ADD CONSTRAINT "Contract_submitter_checker_check"
      CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
  END IF;
END $$;

-- 4. FeeTariff
ALTER TABLE "FeeTariff"
  ADD COLUMN IF NOT EXISTS "submittedById" INTEGER,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'FeeTariff_submittedById_fkey'
  ) THEN
    ALTER TABLE "FeeTariff"
      ADD CONSTRAINT "FeeTariff_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "FeeTariff_submittedById_idx" ON "FeeTariff"("submittedById");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'FeeTariff_submitter_checker_check'
  ) THEN
    ALTER TABLE "FeeTariff"
      ADD CONSTRAINT "FeeTariff_submitter_checker_check"
      CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
  END IF;
END $$;
