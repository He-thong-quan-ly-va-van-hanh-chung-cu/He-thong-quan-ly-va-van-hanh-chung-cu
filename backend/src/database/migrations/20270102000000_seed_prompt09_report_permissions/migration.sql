-- =========================================================================
-- MIGRATION #9 — PROMPT 9/10 (DATA-ONLY, IDEMPOTENT):
-- Seed 6 granular Prompt 9 reporting/export permissions into Permission,
-- RolePermission, and DepartmentPermission (total: 156 permissions).
-- Matches backend/src/modules/rbac/rbac.catalog.ts 100%.
-- No table, sequence, or CHECK constraint changes.
-- =========================================================================

INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('reports.financial.view', 'reports', 'financial_view', 'Xem báo cáo tài chính và công nợ theo tuổi nợ', true),
  ('reports.operations.view', 'reports', 'operations_view', 'Xem báo cáo vận hành, Ticket SLA, tài sản và kho', false),
  ('reports.security.view', 'reports', 'security_view', 'Xem báo cáo an ninh, khách ra vào và cảnh báo khẩn cấp', true),
  ('reports.financial.export', 'reports', 'financial_export', 'Xuất CSV/XLSX báo cáo tài chính và công nợ', true),
  ('reports.operations.export', 'reports', 'operations_export', 'Xuất CSV/XLSX báo cáo vận hành, Ticket SLA, tài sản và kho', true),
  ('reports.security.export', 'reports', 'security_export', 'Xuất CSV/XLSX báo cáo an ninh và tổng hợp sự cố', true)
ON CONFLICT ("key") DO NOTHING;

-- RolePermission defaults (strict least privilege; NO RESIDENT access)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'reports.financial.view',
  'reports.operations.view',
  'reports.security.view',
  'reports.financial.export',
  'reports.operations.export',
  'reports.security.export'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'reports.financial.view',
  'reports.operations.view',
  'reports.security.view',
  'reports.financial.export',
  'reports.operations.export',
  'reports.security.export'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- DepartmentPermission defaults
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'reports.financial.view',
  'reports.financial.export'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'reports.operations.view',
  'reports.operations.export'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'reports.security.view',
  'reports.security.export'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN ('reports.operations.view')
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN ('reports.operations.view')
ON CONFLICT ("department", "permissionId") DO NOTHING;
