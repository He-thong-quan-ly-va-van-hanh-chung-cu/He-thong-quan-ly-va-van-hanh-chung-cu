-- =========================================================================
-- KM-ADMIN-02A MIGRATION (DATA-ONLY, IDEMPOTENT, ZERO-DATA-LOSS):
--   1. Align default DepartmentPermission for department-scoped document makers:
--      - Grant documents.manage + media.upload_documents to TECHNICAL, SECURITY,
--        ACCOUNTING (and idempotently ensure RECEPTION, OPERATIONS).
--      - Remove default documents.review, documents.publish, documents.withdraw
--        from STAFF/RECEPTION (centralized governance via ADMIN or explicit
--        UserPermissionOverride, still subject to department scope & Maker-Checker).
--   2. Preserve ADMIN RolePermission unchanged (no documents.manage).
--   3. Preserve OTHER / UNASSIGNED without document permissions.
--   4. Preserve all existing UserPermissionOverride rows.
--   (Tables: 53 unchanged, Sequences: 52 unchanged, CHECKs: 64 unchanged,
--    Permissions: 158 unchanged)
-- =========================================================================

-- 1. Grant maker permissions to all 5 maker departments (idempotent)
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT d.dept::"StaffDepartment", p."id"
FROM (VALUES
  ('RECEPTION'),
  ('TECHNICAL'),
  ('SECURITY'),
  ('ACCOUNTING'),
  ('OPERATIONS')
) AS d(dept)
CROSS JOIN "Permission" p
WHERE p."key" IN ('documents.view', 'documents.manage', 'media.upload_documents')
ON CONFLICT ("department", "permissionId") DO NOTHING;

-- 2. Revoke default global review/publish/withdraw from STAFF/RECEPTION
DELETE FROM "DepartmentPermission" dp
USING "Permission" p
WHERE dp."permissionId" = p."id"
  AND dp."department" = 'RECEPTION'::"StaffDepartment"
  AND p."key" IN ('documents.review', 'documents.publish', 'documents.withdraw');
