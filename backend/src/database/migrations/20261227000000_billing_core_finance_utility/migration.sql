-- =========================================================================
-- PROMPT 4/10: BILLING CORE, ACCOUNTING, UTILITY METERS, LINE ITEMS & MAKER-CHECKER
-- Zero-Data-Loss Additive Migration (NEVER moves historical otherFee -> electricFee)
-- =========================================================================

-- 0. Pre-migration diagnostic counts
DO $$
DECLARE
  inv_cnt INT;
  pay_cnt INT;
  sum_total NUMERIC(18,2);
  sum_paid NUMERIC(18,2);
BEGIN
  SELECT COUNT(*), COALESCE(SUM("totalAmount"), 0), COALESCE(SUM("paidAmount"), 0)
  INTO inv_cnt, sum_total, sum_paid
  FROM "Invoice";
  SELECT COUNT(*) INTO pay_cnt FROM "Payment";
  RAISE NOTICE 'PRE-MIGRATION FINANCE -> Invoices: %, Payments: %, SumTotal: %, SumPaid: %',
    inv_cnt, pay_cnt, sum_total, sum_paid;
END $$;

-- 1. Create enums
CREATE TYPE "InvoiceKind" AS ENUM ('MONTHLY', 'REPAIR');
CREATE TYPE "InvoiceWorkflowStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ISSUED', 'VOIDED');
CREATE TYPE "InvoiceLineCategory" AS ENUM ('MANAGEMENT', 'PARKING', 'WATER', 'ELECTRIC', 'REPAIR', 'OTHER', 'ADJUSTMENT');
CREATE TYPE "InvoiceLineSourceType" AS ENUM ('MANUAL', 'TARIFF', 'UTILITY_READING', 'REPAIR_QUOTE', 'ADJUSTMENT', 'LEGACY_MIGRATION');
CREATE TYPE "FeeRateBasis" AS ENUM ('FIXED', 'PER_SQM', 'PER_VEHICLE', 'PER_KWH', 'PER_CUBIC_METER');
CREATE TYPE "FeeTariffStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'INACTIVE');
CREATE TYPE "UtilityMeterType" AS ENUM ('ELECTRIC', 'WATER');
CREATE TYPE "UtilityReadingStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED');
CREATE TYPE "PaymentReversalStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'POSTED');
CREATE TYPE "InvoiceAdjustmentType" AS ENUM ('DEBIT', 'CREDIT');
CREATE TYPE "InvoiceAdjustmentStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'POSTED');
CREATE TYPE "ExpenseVoucherStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED', 'VOIDED');
CREATE TYPE "BudgetStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');
CREATE TYPE "AccountingPeriodStatus" AS ENUM ('OPEN', 'LOCKED', 'CLOSED');

-- 2. Extend BuildingConfig
ALTER TABLE "BuildingConfig"
  ADD COLUMN "allowPartialPayment" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "allowBillingNonOccupiedRooms" BOOLEAN NOT NULL DEFAULT false;

-- 3. Extend Invoice (preserve all existing rows, totals, paidAmounts & otherFee untouched)
ALTER TABLE "Invoice"
  ADD COLUMN "invoiceKind" "InvoiceKind" NOT NULL DEFAULT 'MONTHLY',
  ADD COLUMN "workflowStatus" "InvoiceWorkflowStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "billingCycleKey" TEXT,
  ADD COLUMN "sourceQuoteId" INTEGER,
  ADD COLUMN "electricFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "repairFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "adjustmentTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "createdById" INTEGER,
  ADD COLUMN "approvedById" INTEGER,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "issuedAt" TIMESTAMP(3),
  ADD COLUMN "voidedById" INTEGER,
  ADD COLUMN "voidedAt" TIMESTAMP(3),
  ADD COLUMN "voidReason" TEXT;

-- Backfill existing Invoices as MONTHLY / ISSUED with deterministic billingCycleKey
UPDATE "Invoice"
SET
  "invoiceKind" = 'MONTHLY',
  "workflowStatus" = 'ISSUED',
  "issuedAt" = COALESCE("issuedAt", "createdAt"),
  "billingCycleKey" = 'room_' || "roomId"::text || '_' || "month";

-- Drop old @@unique([roomId, month]) and add new targeted unique indexes
DROP INDEX IF EXISTS "Invoice_roomId_month_key";
CREATE UNIQUE INDEX "Invoice_billingCycleKey_key" ON "Invoice"("billingCycleKey");
CREATE UNIQUE INDEX "Invoice_sourceQuoteId_key" ON "Invoice"("sourceQuoteId");
CREATE INDEX "Invoice_invoiceKind_workflowStatus_idx" ON "Invoice"("invoiceKind", "workflowStatus");
CREATE INDEX "Invoice_roomId_month_idx" ON "Invoice"("roomId", "month");

-- Update Invoice foreign keys
ALTER TABLE "Invoice"
  ADD CONSTRAINT "Invoice_sourceQuoteId_fkey" FOREIGN KEY ("sourceQuoteId") REFERENCES "TicketQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Invoice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Invoice_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Invoice_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Replace legacy fee CHECK constraints (same names preserved) and add new Invoice CHECK constraints
ALTER TABLE "Invoice" DROP CONSTRAINT IF EXISTS "Invoice_fees_non_negative_check";
ALTER TABLE "Invoice" DROP CONSTRAINT IF EXISTS "Invoice_total_matches_fees_check";

ALTER TABLE "Invoice"
  ADD CONSTRAINT "Invoice_fees_non_negative_check"
    CHECK ("managementFee" >= 0 AND "parkingFee" >= 0 AND "waterFee" >= 0 AND "electricFee" >= 0 AND "repairFee" >= 0 AND "otherFee" >= 0),
  ADD CONSTRAINT "Invoice_total_matches_fees_check"
    CHECK ("totalAmount" = "managementFee" + "parkingFee" + "waterFee" + "electricFee" + "repairFee" + "otherFee" + "adjustmentTotal"),
  ADD CONSTRAINT "Invoice_kind_source_key_check"
    CHECK (
      ("invoiceKind" = 'MONTHLY' AND "billingCycleKey" IS NOT NULL AND "sourceQuoteId" IS NULL)
      OR ("invoiceKind" = 'REPAIR' AND "billingCycleKey" IS NULL)
    ),
  ADD CONSTRAINT "Invoice_total_non_negative_check"
    CHECK ("totalAmount" >= 0),
  ADD CONSTRAINT "Invoice_maker_checker_check"
    CHECK ("approvedById" IS NULL OR "createdById" IS NULL OR "approvedById" <> "createdById");

-- 4. Extend Payment
ALTER TABLE "Payment"
  ADD COLUMN "recordedById" INTEGER,
  ADD COLUMN "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "idempotencyKey" TEXT;

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Payment_recordedById_idx" ON "Payment"("recordedById");

-- 5. Create FeeTariff
CREATE TABLE "FeeTariff" (
  "id" SERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "category" "InvoiceLineCategory" NOT NULL,
  "unit" TEXT NOT NULL,
  "rateBasis" "FeeRateBasis" NOT NULL,
  "unitPrice" DECIMAL(12,2) NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "effectiveTo" TIMESTAMP(3),
  "status" "FeeTariffStatus" NOT NULL DEFAULT 'DRAFT',
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "note" TEXT,
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeeTariff_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FeeTariff_category_rateBasis_status_idx" ON "FeeTariff"("category", "rateBasis", "status");
CREATE INDEX "FeeTariff_isActive_effectiveFrom_effectiveTo_idx" ON "FeeTariff"("isActive", "effectiveFrom", "effectiveTo");
ALTER TABLE "FeeTariff"
  ADD CONSTRAINT "FeeTariff_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "FeeTariff_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "FeeTariff_valid_check"
    CHECK (
      "unitPrice" >= 0
      AND ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom")
      AND ("approvedById" IS NULL OR "approvedById" <> "createdById")
    );

-- 6. Create UtilityMeter
CREATE TABLE "UtilityMeter" (
  "id" SERIAL NOT NULL,
  "meterSerial" TEXT NOT NULL,
  "type" "UtilityMeterType" NOT NULL,
  "roomId" INTEGER,
  "areaLabel" TEXT,
  "unit" TEXT NOT NULL,
  "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UtilityMeter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UtilityMeter_meterSerial_key" ON "UtilityMeter"("meterSerial");
CREATE INDEX "UtilityMeter_roomId_type_idx" ON "UtilityMeter"("roomId", "type");
CREATE INDEX "UtilityMeter_type_isActive_idx" ON "UtilityMeter"("type", "isActive");
ALTER TABLE "UtilityMeter"
  ADD CONSTRAINT "UtilityMeter_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Create UtilityReading
CREATE TABLE "UtilityReading" (
  "id" SERIAL NOT NULL,
  "meterId" INTEGER NOT NULL,
  "period" TEXT NOT NULL,
  "previousReading" DECIMAL(12,2) NOT NULL,
  "currentReading" DECIMAL(12,2) NOT NULL,
  "consumption" DECIMAL(12,2) NOT NULL,
  "photoMediaAssetId" INTEGER,
  "recordedById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "status" "UtilityReadingStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approvedAt" TIMESTAMP(3),
  "note" TEXT,
  "rejectionReason" TEXT,
  CONSTRAINT "UtilityReading_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UtilityReading_meterId_period_key" ON "UtilityReading"("meterId", "period");
CREATE INDEX "UtilityReading_period_status_idx" ON "UtilityReading"("period", "status");
CREATE INDEX "UtilityReading_recordedById_idx" ON "UtilityReading"("recordedById");
ALTER TABLE "UtilityReading"
  ADD CONSTRAINT "UtilityReading_meterId_fkey" FOREIGN KEY ("meterId") REFERENCES "UtilityMeter"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "UtilityReading_photoMediaAssetId_fkey" FOREIGN KEY ("photoMediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "UtilityReading_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "UtilityReading_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "UtilityReading_valid_check"
    CHECK (
      "period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      AND "previousReading" >= 0
      AND "currentReading" >= "previousReading"
      AND "consumption" = "currentReading" - "previousReading"
      AND ("approvedById" IS NULL OR "approvedById" <> "recordedById")
    );

-- 8. Create PaymentReversal
CREATE TABLE "PaymentReversal" (
  "id" SERIAL NOT NULL,
  "paymentId" INTEGER NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "rejectionReason" TEXT,
  "status" "PaymentReversalStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "postedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentReversal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentReversal_paymentId_status_idx" ON "PaymentReversal"("paymentId", "status");
CREATE INDEX "PaymentReversal_status_createdAt_idx" ON "PaymentReversal"("status", "createdAt");
ALTER TABLE "PaymentReversal"
  ADD CONSTRAINT "PaymentReversal_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentReversal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentReversal_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PaymentReversal_valid_check"
    CHECK (
      "amount" > 0
      AND length(btrim("reason")) >= 5
      AND ("approvedById" IS NULL OR "approvedById" <> "createdById")
    );

-- 9. Create InvoiceAdjustment
CREATE TABLE "InvoiceAdjustment" (
  "id" SERIAL NOT NULL,
  "invoiceId" INTEGER NOT NULL,
  "adjustmentType" "InvoiceAdjustmentType" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "rejectionReason" TEXT,
  "status" "InvoiceAdjustmentStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "postedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InvoiceAdjustment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InvoiceAdjustment_invoiceId_status_idx" ON "InvoiceAdjustment"("invoiceId", "status");
CREATE INDEX "InvoiceAdjustment_status_createdAt_idx" ON "InvoiceAdjustment"("status", "createdAt");
ALTER TABLE "InvoiceAdjustment"
  ADD CONSTRAINT "InvoiceAdjustment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceAdjustment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceAdjustment_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceAdjustment_valid_check"
    CHECK (
      "amount" > 0
      AND length(btrim("reason")) >= 5
      AND ("approvedById" IS NULL OR "approvedById" <> "createdById")
    );

-- 10. Create InvoiceLineItem
CREATE TABLE "InvoiceLineItem" (
  "id" SERIAL NOT NULL,
  "invoiceId" INTEGER NOT NULL,
  "category" "InvoiceLineCategory" NOT NULL,
  "description" TEXT NOT NULL,
  "quantity" DECIMAL(10,2) NOT NULL,
  "unit" TEXT NOT NULL,
  "unitPrice" DECIMAL(12,2) NOT NULL,
  "lineTotal" DECIMAL(12,2) NOT NULL,
  "sourceType" "InvoiceLineSourceType" NOT NULL DEFAULT 'MANUAL',
  "sourceQuoteLineId" INTEGER,
  "sourceTariffId" INTEGER,
  "sourceUtilityReadingId" INTEGER,
  "sourceAdjustmentId" INTEGER,
  "snapshotMeta" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InvoiceLineItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InvoiceLineItem_sourceQuoteLineId_key" ON "InvoiceLineItem"("sourceQuoteLineId");
CREATE UNIQUE INDEX "InvoiceLineItem_sourceUtilityReadingId_key" ON "InvoiceLineItem"("sourceUtilityReadingId");
CREATE UNIQUE INDEX "InvoiceLineItem_sourceAdjustmentId_key" ON "InvoiceLineItem"("sourceAdjustmentId");
CREATE INDEX "InvoiceLineItem_invoiceId_category_idx" ON "InvoiceLineItem"("invoiceId", "category");
ALTER TABLE "InvoiceLineItem"
  ADD CONSTRAINT "InvoiceLineItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceLineItem_sourceQuoteLineId_fkey" FOREIGN KEY ("sourceQuoteLineId") REFERENCES "TicketQuoteLine"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceLineItem_sourceTariffId_fkey" FOREIGN KEY ("sourceTariffId") REFERENCES "FeeTariff"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceLineItem_sourceUtilityReadingId_fkey" FOREIGN KEY ("sourceUtilityReadingId") REFERENCES "UtilityReading"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceLineItem_sourceAdjustmentId_fkey" FOREIGN KEY ("sourceAdjustmentId") REFERENCES "InvoiceAdjustment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InvoiceLineItem_amounts_valid_check"
    CHECK (
      "quantity" > 0
      AND (
        ("category" = 'ADJUSTMENT' AND "sourceType" = 'ADJUSTMENT')
        OR "unitPrice" >= 0
      )
      AND "lineTotal" = ROUND("quantity" * "unitPrice", 2)
    );

-- 11. Create ExpenseVoucher
CREATE TABLE "ExpenseVoucher" (
  "id" SERIAL NOT NULL,
  "voucherNumber" TEXT NOT NULL,
  "expenseDate" TIMESTAMP(3) NOT NULL,
  "period" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "payeeName" TEXT,
  "description" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
  "referenceNumber" TEXT,
  "note" TEXT,
  "rejectionReason" TEXT,
  "status" "ExpenseVoucherStatus" NOT NULL DEFAULT 'DRAFT',
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "paidById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExpenseVoucher_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExpenseVoucher_voucherNumber_key" ON "ExpenseVoucher"("voucherNumber");
CREATE INDEX "ExpenseVoucher_period_status_idx" ON "ExpenseVoucher"("period", "status");
CREATE INDEX "ExpenseVoucher_category_period_idx" ON "ExpenseVoucher"("category", "period");
CREATE INDEX "ExpenseVoucher_status_createdAt_idx" ON "ExpenseVoucher"("status", "createdAt");
ALTER TABLE "ExpenseVoucher"
  ADD CONSTRAINT "ExpenseVoucher_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ExpenseVoucher_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ExpenseVoucher_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ExpenseVoucher_valid_check"
    CHECK (
      "amount" > 0
      AND "period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      AND ("approvedById" IS NULL OR "approvedById" <> "createdById")
    );

-- 12. Create Budget
CREATE TABLE "Budget" (
  "id" SERIAL NOT NULL,
  "fiscalYear" INTEGER NOT NULL,
  "period" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "allocatedAmount" DECIMAL(12,2) NOT NULL,
  "approvedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "note" TEXT,
  "rejectionReason" TEXT,
  "status" "BudgetStatus" NOT NULL DEFAULT 'DRAFT',
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Budget_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Budget_fiscalYear_period_category_key" ON "Budget"("fiscalYear", "period", "category");
CREATE INDEX "Budget_fiscalYear_status_idx" ON "Budget"("fiscalYear", "status");
ALTER TABLE "Budget"
  ADD CONSTRAINT "Budget_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Budget_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Budget_valid_check"
    CHECK (
      "allocatedAmount" >= 0
      AND "approvedAmount" >= 0
      AND ("period" = 'ANNUAL' OR "period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
      AND ("approvedById" IS NULL OR "approvedById" <> "createdById")
    );

-- 13. Create AccountingPeriod
CREATE TABLE "AccountingPeriod" (
  "id" SERIAL NOT NULL,
  "period" TEXT NOT NULL,
  "status" "AccountingPeriodStatus" NOT NULL DEFAULT 'OPEN',
  "lockedById" INTEGER,
  "lockedAt" TIMESTAMP(3),
  "unlockedById" INTEGER,
  "unlockedAt" TIMESTAMP(3),
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccountingPeriod_period_key" ON "AccountingPeriod"("period");
CREATE INDEX "AccountingPeriod_status_idx" ON "AccountingPeriod"("status");
ALTER TABLE "AccountingPeriod"
  ADD CONSTRAINT "AccountingPeriod_lockedById_fkey" FOREIGN KEY ("lockedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "AccountingPeriod_unlockedById_fkey" FOREIGN KEY ("unlockedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "AccountingPeriod_format_check"
    CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

-- 14. Backfill InvoiceLineItem for all existing legacy Invoices (NEVER reclassifies otherFee -> electricFee!)
INSERT INTO "InvoiceLineItem" ("invoiceId", "category", "description", "quantity", "unit", "unitPrice", "lineTotal", "sourceType", "snapshotMeta", "createdAt")
SELECT "id", 'MANAGEMENT'::"InvoiceLineCategory", 'Phí quản lý (dữ liệu lịch sử)', 1, 'kỳ', "managementFee", "managementFee", 'LEGACY_MIGRATION'::"InvoiceLineSourceType", '{"legacyField":"managementFee"}'::jsonb, "createdAt"
FROM "Invoice" WHERE "managementFee" > 0;

INSERT INTO "InvoiceLineItem" ("invoiceId", "category", "description", "quantity", "unit", "unitPrice", "lineTotal", "sourceType", "snapshotMeta", "createdAt")
SELECT "id", 'PARKING'::"InvoiceLineCategory", 'Phí gửi xe (dữ liệu lịch sử)', 1, 'kỳ', "parkingFee", "parkingFee", 'LEGACY_MIGRATION'::"InvoiceLineSourceType", '{"legacyField":"parkingFee"}'::jsonb, "createdAt"
FROM "Invoice" WHERE "parkingFee" > 0;

INSERT INTO "InvoiceLineItem" ("invoiceId", "category", "description", "quantity", "unit", "unitPrice", "lineTotal", "sourceType", "snapshotMeta", "createdAt")
SELECT "id", 'WATER'::"InvoiceLineCategory", 'Tiền nước (dữ liệu lịch sử)', 1, 'kỳ', "waterFee", "waterFee", 'LEGACY_MIGRATION'::"InvoiceLineSourceType", '{"legacyField":"waterFee"}'::jsonb, "createdAt"
FROM "Invoice" WHERE "waterFee" > 0;

INSERT INTO "InvoiceLineItem" ("invoiceId", "category", "description", "quantity", "unit", "unitPrice", "lineTotal", "sourceType", "snapshotMeta", "createdAt")
SELECT "id", 'OTHER'::"InvoiceLineCategory", 'Phí khác lịch sử (chưa phân loại lại — LEGACY_UNCLASSIFIED)', 1, 'kỳ', "otherFee", "otherFee", 'LEGACY_MIGRATION'::"InvoiceLineSourceType", '{"legacyField":"otherFee","legacyClassification":"LEGACY_UNCLASSIFIED"}'::jsonb, "createdAt"
FROM "Invoice" WHERE "otherFee" > 0;

-- 15. Post-migration Zero-Data-Loss verification
DO $$
DECLARE
  inv_cnt INT;
  sum_inv_total NUMERIC(18,2);
  sum_line_total NUMERIC(18,2);
  mismatched_cnt INT;
BEGIN
  SELECT COUNT(*), COALESCE(SUM("totalAmount"), 0) INTO inv_cnt, sum_inv_total FROM "Invoice";
  SELECT COALESCE(SUM("lineTotal"), 0) INTO sum_line_total FROM "InvoiceLineItem";

  IF sum_inv_total <> sum_line_total THEN
    RAISE EXCEPTION 'ZDL CHECK FAILED: SUM(Invoice.totalAmount)=% <> SUM(InvoiceLineItem.lineTotal)=%',
      sum_inv_total, sum_line_total;
  END IF;

  SELECT COUNT(*) INTO mismatched_cnt
  FROM "Invoice" i
  LEFT JOIN (
    SELECT "invoiceId", COALESCE(SUM("lineTotal"), 0) AS lines_sum
    FROM "InvoiceLineItem"
    GROUP BY "invoiceId"
  ) l ON l."invoiceId" = i."id"
  WHERE i."totalAmount" <> COALESCE(l.lines_sum, 0);

  IF mismatched_cnt > 0 THEN
    RAISE EXCEPTION 'ZDL CHECK FAILED: % invoice(s) have totalAmount mismatch with backfilled InvoiceLineItem sum', mismatched_cnt;
  END IF;

  RAISE NOTICE 'POST-MIGRATION FINANCE VERIFY OK -> Invoices: %, SumTotal: %, LineItemsSum: %',
    inv_cnt, sum_inv_total, sum_line_total;
END $$;

-- 16. Seed 19 new Prompt 4 permissions idempotently (total: 90)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('tariffs.view', 'tariffs', 'view', 'Xem danh mục biểu phí tòa nhà', false),
  ('tariffs.create', 'tariffs', 'create', 'Lập bản nháp biểu phí mới', true),
  ('tariffs.update', 'tariffs', 'update', 'Chỉnh sửa bản nháp hoặc ngừng hiệu lực biểu phí', true),
  ('tariffs.approve', 'tariffs', 'approve', 'Phê duyệt biểu phí (Maker-Checker)', true),
  ('meters.view', 'meters', 'view', 'Xem danh sách đồng hồ và chỉ số điện/nước', false),
  ('meters.read', 'meters', 'read', 'Ghi nhận chỉ số điện/nước hàng tháng', false),
  ('meters.approve', 'meters', 'approve', 'Phê duyệt hoặc từ chối chỉ số điện/nước', true),
  ('invoices.void', 'invoices', 'void', 'Hủy bỏ (VOID) hóa đơn chưa thu tiền', true),
  ('invoices.adjust_approve', 'invoices', 'adjust_approve', 'Phê duyệt phiếu điều chỉnh hóa đơn (Maker-Checker)', true),
  ('payment_reversals.approve', 'payments', 'reverse_approve', 'Phê duyệt đảo giao dịch thanh toán (Maker-Checker)', true),
  ('expenses.pay', 'expenses', 'pay', 'Xác nhận chi tiền cho phiếu chi đã duyệt', true),
  ('budgets.view', 'budgets', 'view', 'Xem ngân sách và thực chi tòa nhà', true),
  ('budgets.manage', 'budgets', 'manage', 'Lập và cập nhật bản nháp ngân sách', true),
  ('budgets.approve', 'budgets', 'approve', 'Phê duyệt ngân sách (Maker-Checker)', true),
  ('accounting_periods.view', 'accounting_periods', 'view', 'Xem trạng thái kỳ kế toán', false),
  ('accounting_periods.manage', 'accounting_periods', 'manage', 'Khóa hoặc chốt kỳ kế toán', true),
  ('accounting_periods.reopen', 'accounting_periods', 'reopen', 'Mở lại kỳ kế toán đã khóa/chốt', true),
  ('finance.approve', 'finance', 'approve', 'Phê duyệt tài chính vượt ngưỡng cấu hình', true),
  ('media.upload_utility_readings', 'media', 'upload_utility_readings', 'Tải ảnh minh chứng chỉ số điện/nước', false)
ON CONFLICT ("key") DO NOTHING;

-- 17. Default RolePermission assignments (ADMIN keeps least privilege; BQT supervises & approves above threshold)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'tariffs.view', 'tariffs.approve',
  'meters.view', 'meters.approve',
  'invoices.void', 'invoices.adjust_approve',
  'payment_reversals.approve',
  'budgets.view', 'budgets.approve',
  'accounting_periods.view', 'accounting_periods.reopen'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'tariffs.view',
  'meters.view',
  'expenses.approve',
  'budgets.view', 'budgets.approve',
  'accounting_periods.view',
  'finance.approve',
  'invoices.adjust_approve',
  'payment_reversals.approve'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'RESIDENT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'meters.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 18. Default DepartmentPermission assignments
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'tariffs.view', 'tariffs.create', 'tariffs.update',
  'meters.view', 'meters.approve',
  'expenses.pay',
  'budgets.view', 'budgets.manage',
  'accounting_periods.view', 'accounting_periods.manage'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'meters.view', 'meters.read', 'media.upload_utility_readings'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'tariffs.view', 'budgets.view', 'accounting_periods.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;
