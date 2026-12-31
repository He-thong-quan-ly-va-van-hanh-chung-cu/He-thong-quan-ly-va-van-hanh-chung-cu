-- =========================================================================
-- ACTOR-3ACTOR-01 (Part 2/2): Decommission BQT & Redesign Finance Approval
--   - Strictly additive & zero-data-loss (preserves legacy Role.BQT enum,
--     historical BQT users, historical PENDING_BQT_APPROVAL audit trails,
--     and BuildingConfig.approvalThresholds values untouched).
--   - Grants ONLY `finance.approve` to Role.ADMIN (never copies BQT's 45 perms).
--   - Removes all RolePermission & UserPermissionOverride rows for Role.BQT.
--   - Revokes active UserSession rows & deactivates active Role.BQT users
--     with immutable system AuditLog entries.
--   - Migrates any pending PENDING_BQT_APPROVAL ExpenseVoucher rows to
--     PENDING_ADMIN_APPROVAL (no auto-approve/reject) with AuditLog entries.
-- =========================================================================

-- 1. Add submitter Maker-Checker columns to ExpenseVoucher
ALTER TABLE "ExpenseVoucher"
  ADD COLUMN IF NOT EXISTS "submittedById" INTEGER,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ExpenseVoucher_submittedById_fkey'
  ) THEN
    ALTER TABLE "ExpenseVoucher"
      ADD CONSTRAINT "ExpenseVoucher_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ExpenseVoucher_submitter_checker_check'
  ) THEN
    ALTER TABLE "ExpenseVoucher"
      ADD CONSTRAINT "ExpenseVoucher_submitter_checker_check"
      CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
  END IF;
END $$;

-- 2. Grant ONLY `finance.approve` to ADMIN (do NOT copy BQT's 45/46 permissions)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id"
FROM "Permission" p
WHERE p."key" = 'finance.approve'
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 3. Remove active permissions & overrides associated with legacy BQT role
DELETE FROM "RolePermission" WHERE "role" = 'BQT'::"Role";
DELETE FROM "UserPermissionOverride"
WHERE "userId" IN (SELECT "id" FROM "User" WHERE "role" = 'BQT'::"Role");

-- 4. Revoke all active sessions belonging to legacy BQT users
UPDATE "UserSession"
SET "revokedAt" = NOW(),
    "revokeReason" = 'BQT_ROLE_DECOMMISSIONED'
WHERE "revokedAt" IS NULL
  AND "userId" IN (SELECT "id" FROM "User" WHERE "role" = 'BQT'::"Role");

-- 5. Deactivate active legacy BQT users WITHOUT deleting rows + write system AuditLog
WITH deactivated AS (
  UPDATE "User"
  SET "isActive" = false,
      "tokenVersion" = "tokenVersion" + 1,
      "updatedAt" = NOW()
  WHERE "role" = 'BQT'::"Role"
    AND "isActive" = true
  RETURNING "id", "username", "fullName"
)
INSERT INTO "AuditLog" (
  "actorRole",
  "action",
  "entityType",
  "entityId",
  "severity",
  "beforeData",
  "afterData",
  "reason",
  "createdAt"
)
SELECT
  NULL,
  'BQT_USER_DECOMMISSIONED',
  'User',
  "id"::text,
  'CRITICAL'::"AuditSeverity",
  jsonb_build_object('role', 'BQT', 'isActive', true, 'username', "username", 'fullName', "fullName"),
  jsonb_build_object('role', 'BQT', 'isActive', false, 'username', "username", 'fullName', "fullName"),
  'ACTOR-3ACTOR-01: Decommissioned legacy BQT role; account deactivated while preserving history.',
  NOW()
FROM deactivated;

-- 6. Transition any pending PENDING_BQT_APPROVAL ExpenseVoucher rows to PENDING_ADMIN_APPROVAL
--    (never auto-approves or auto-rejects) + write system AuditLog
WITH transitioned AS (
  UPDATE "ExpenseVoucher"
  SET "status" = 'PENDING_ADMIN_APPROVAL'::"ExpenseVoucherStatus",
      "updatedAt" = NOW()
  WHERE "status" = 'PENDING_BQT_APPROVAL'::"ExpenseVoucherStatus"
  RETURNING "id", "voucherNumber", "amount", "period", "createdById"
)
INSERT INTO "AuditLog" (
  "actorRole",
  "action",
  "entityType",
  "entityId",
  "severity",
  "beforeData",
  "afterData",
  "reason",
  "createdAt"
)
SELECT
  NULL,
  'EXPENSE_VOUCHER_MIGRATED_TO_ADMIN_APPROVAL',
  'ExpenseVoucher',
  "id"::text,
  'WARNING'::"AuditSeverity",
  jsonb_build_object(
    'status', 'PENDING_BQT_APPROVAL',
    'voucherNumber', "voucherNumber",
    'amount', "amount"::text,
    'period', "period",
    'createdById', "createdById"
  ),
  jsonb_build_object(
    'status', 'PENDING_ADMIN_APPROVAL',
    'voucherNumber', "voucherNumber",
    'amount', "amount"::text,
    'period', "period",
    'createdById', "createdById"
  ),
  'ACTOR-3ACTOR-01: Transitioned pending expense voucher from deprecated BQT queue to independent ADMIN approval.',
  NOW()
FROM transitioned;
