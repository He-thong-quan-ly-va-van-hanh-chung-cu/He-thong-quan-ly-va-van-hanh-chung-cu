-- =========================================================================
-- KM-ADMIN-01 MIGRATION (ADDITIVE & ZERO-DATA-LOSS):
--   1. Extend enum DocumentStatus with PENDING_REVIEW, REJECTED, WITHDRAWN
--   2. Add nullable governance, transcription, review, and withdrawal columns
--      to BuildingDocument (preserving all existing rows and CHECK constraints)
--   3. Add indexes for effective window & ownerDepartment filtering
--   4. Idempotently seed documents.review & documents.withdraw permissions
--      into Permission, RolePermission, and DepartmentPermission (total: 158)
--   (Tables: 53 unchanged, Sequences: 52 unchanged, CHECKs: 64 unchanged)
-- =========================================================================

-- 1. Extend enum DocumentStatus additively
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'PENDING_REVIEW';
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "DocumentStatus" ADD VALUE IF NOT EXISTS 'WITHDRAWN';

-- 2. Add nullable KM-ADMIN-01 columns to BuildingDocument
ALTER TABLE "BuildingDocument"
  ADD COLUMN "ownerDepartment" "StaffDepartment",
  ADD COLUMN "extractedPageCount" INTEGER,
  ADD COLUMN "manualTranscriptionText" TEXT,
  ADD COLUMN "manualTranscriptionById" INTEGER,
  ADD COLUMN "manualTranscriptionAt" TIMESTAMP(3),
  ADD COLUMN "submittedById" INTEGER,
  ADD COLUMN "submittedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" INTEGER,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewNote" TEXT,
  ADD COLUMN "withdrawnById" INTEGER,
  ADD COLUMN "withdrawnAt" TIMESTAMP(3),
  ADD COLUMN "withdrawalReason" TEXT;

-- 3. Add nullable foreign keys (ON DELETE SET NULL to preserve audit trail)
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_manualTranscriptionById_fkey"
    FOREIGN KEY ("manualTranscriptionById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BuildingDocument_submittedById_fkey"
    FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BuildingDocument_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BuildingDocument_withdrawnById_fkey"
    FOREIGN KEY ("withdrawnById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Add indexes for server-side filtering & effective-window queries
CREATE INDEX "BuildingDocument_status_effectiveFrom_effectiveTo_idx"
  ON "BuildingDocument"("status", "effectiveFrom", "effectiveTo");
CREATE INDEX "BuildingDocument_ownerDepartment_idx"
  ON "BuildingDocument"("ownerDepartment");

-- 5. Idempotent RBAC permission seeding (matches rbac.catalog.ts; total: 158)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('documents.review', 'documents', 'review', 'Rà soát, phê duyệt, từ chối và yêu cầu chỉnh sửa tài liệu chờ duyệt', true),
  ('documents.withdraw', 'documents', 'withdraw', 'Thu hồi tài liệu tòa nhà đang phát hành', true)
ON CONFLICT ("key") DO NOTHING;

-- ADMIN & STAFF/RECEPTION defaults (Maker-Checker still enforced at runtime; NO ADMIN self-approval bypass)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN ('documents.review', 'documents.withdraw')
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN ('documents.review', 'documents.withdraw')
ON CONFLICT ("department", "permissionId") DO NOTHING;
