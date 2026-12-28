-- =========================================================================
-- PROMPT 2/10: RBAC, STAFF ORGANIZATION, SESSIONS, AUDIT LOG & BUILDING CONFIG
-- Safe Zero-Data-Loss Migration: Expand -> Backfill -> Verify -> Contract
-- =========================================================================

-- 1. Pre-migration diagnostic counts (safe log only)
DO $$
DECLARE
  v_admin INT;
  v_bql INT;
  v_tech INT;
  v_res INT;
BEGIN
  SELECT COUNT(*) INTO v_admin FROM "User" WHERE "role"::text = 'ADMIN';
  SELECT COUNT(*) INTO v_bql FROM "User" WHERE "role"::text = 'BQL';
  SELECT COUNT(*) INTO v_tech FROM "User" WHERE "role"::text = 'TECHNICIAN';
  SELECT COUNT(*) INTO v_res FROM "User" WHERE "role"::text = 'RESIDENT';
  RAISE NOTICE 'PRE-MIGRATION USER COUNTS -> ADMIN: %, BQL: %, TECHNICIAN: %, RESIDENT: %', v_admin, v_bql, v_tech, v_res;
END $$;

-- 2. Create new enums
CREATE TYPE "Role_new" AS ENUM ('ADMIN', 'STAFF', 'RESIDENT', 'BQT');
CREATE TYPE "StaffDepartment" AS ENUM ('RECEPTION', 'TECHNICAL', 'SECURITY', 'ACCOUNTING', 'OPERATIONS', 'OTHER', 'UNASSIGNED');
CREATE TYPE "PermissionOverrideEffect" AS ENUM ('GRANT', 'REVOKE');
CREATE TYPE "AuditSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- 3. Expand User columns
ALTER TABLE "User"
  ADD COLUMN "department" "StaffDepartment",
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "lastLoginAt" TIMESTAMP(3);

-- 4. Backfill department BEFORE converting role enum (zero guessing for legacy BQL)
UPDATE "User" SET "department" = 'TECHNICAL' WHERE "role"::text = 'TECHNICIAN';
UPDATE "User" SET "department" = 'UNASSIGNED' WHERE "role"::text = 'BQL';

-- Preserve invariant: ADMIN must have roomId = NULL
UPDATE "User" SET "roomId" = NULL WHERE "role"::text = 'ADMIN' AND "roomId" IS NOT NULL;

-- 5. Contract old Role enum -> Role_new
ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
DROP INDEX IF EXISTS "User_role_isApproved_idx";

ALTER TABLE "User"
  ALTER COLUMN "role" TYPE "Role_new"
  USING (
    CASE "role"::text
      WHEN 'BQL' THEN 'STAFF'
      WHEN 'TECHNICIAN' THEN 'STAFF'
      ELSE "role"::text
    END
  )::"Role_new";

ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'RESIDENT'::"Role_new";
DROP TYPE "Role";
ALTER TYPE "Role_new" RENAME TO "Role";

CREATE INDEX "User_role_isApproved_idx" ON "User"("role", "isApproved");
CREATE INDEX "User_role_department_isActive_idx" ON "User"("role", "department", "isActive");

-- 6. Post-migration integrity verification
DO $$
DECLARE
  v_total INT;
  v_invalid_staff INT;
  v_invalid_non_staff INT;
  v_admin_with_room INT;
BEGIN
  SELECT COUNT(*) INTO v_total FROM "User";
  SELECT COUNT(*) INTO v_invalid_staff FROM "User" WHERE "role" = 'STAFF' AND "department" IS NULL;
  SELECT COUNT(*) INTO v_invalid_non_staff FROM "User" WHERE "role" <> 'STAFF' AND "department" IS NOT NULL;
  SELECT COUNT(*) INTO v_admin_with_room FROM "User" WHERE "role" = 'ADMIN' AND "roomId" IS NOT NULL;

  IF v_invalid_staff > 0 OR v_invalid_non_staff > 0 OR v_admin_with_room > 0 THEN
    RAISE EXCEPTION 'MIGRATION VERIFY FAILED: total=%, invalid_staff=%, invalid_non_staff=%, admin_with_room=%',
      v_total, v_invalid_staff, v_invalid_non_staff, v_admin_with_room;
  END IF;
  RAISE NOTICE 'POST-MIGRATION VERIFY OK -> total users preserved: %', v_total;
END $$;

-- 7. Add CHECK constraints on User
ALTER TABLE "User"
  ADD CONSTRAINT "User_role_department_consistency_check"
  CHECK (("role" = 'STAFF' AND "department" IS NOT NULL) OR ("role" <> 'STAFF' AND "department" IS NULL));

ALTER TABLE "User"
  ADD CONSTRAINT "User_admin_room_null_check"
  CHECK ("role" <> 'ADMIN' OR "roomId" IS NULL);

-- 8. Create StaffProfile table
CREATE TABLE "StaffProfile" (
  "id" SERIAL NOT NULL,
  "userId" INTEGER NOT NULL,
  "employeeCode" TEXT,
  "jobTitle" TEXT,
  "internalPhone" TEXT,
  "joinedAt" TIMESTAMP(3),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StaffProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffProfile_userId_key" ON "StaffProfile"("userId");
CREATE UNIQUE INDEX "StaffProfile_employeeCode_key" ON "StaffProfile"("employeeCode");
ALTER TABLE "StaffProfile"
  ADD CONSTRAINT "StaffProfile_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 9. Create Permission table
CREATE TABLE "Permission" (
  "id" SERIAL NOT NULL,
  "key" TEXT NOT NULL,
  "module" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "isSensitive" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Permission_key_key" ON "Permission"("key");
CREATE INDEX "Permission_module_idx" ON "Permission"("module");

-- 10. Create RolePermission table
CREATE TABLE "RolePermission" (
  "id" SERIAL NOT NULL,
  "role" "Role" NOT NULL,
  "permissionId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RolePermission_role_permissionId_key" ON "RolePermission"("role", "permissionId");
CREATE INDEX "RolePermission_role_idx" ON "RolePermission"("role");
ALTER TABLE "RolePermission"
  ADD CONSTRAINT "RolePermission_permissionId_fkey"
  FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 11. Create DepartmentPermission table
CREATE TABLE "DepartmentPermission" (
  "id" SERIAL NOT NULL,
  "department" "StaffDepartment" NOT NULL,
  "permissionId" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DepartmentPermission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DepartmentPermission_department_permissionId_key" ON "DepartmentPermission"("department", "permissionId");
CREATE INDEX "DepartmentPermission_department_idx" ON "DepartmentPermission"("department");
ALTER TABLE "DepartmentPermission"
  ADD CONSTRAINT "DepartmentPermission_permissionId_fkey"
  FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 12. Create UserPermissionOverride table
CREATE TABLE "UserPermissionOverride" (
  "id" SERIAL NOT NULL,
  "userId" INTEGER NOT NULL,
  "permissionId" INTEGER NOT NULL,
  "effect" "PermissionOverrideEffect" NOT NULL,
  "reason" TEXT NOT NULL,
  "grantedById" INTEGER,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserPermissionOverride_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserPermissionOverride_userId_permissionId_effect_key" ON "UserPermissionOverride"("userId", "permissionId", "effect");
CREATE INDEX "UserPermissionOverride_userId_expiresAt_idx" ON "UserPermissionOverride"("userId", "expiresAt");
ALTER TABLE "UserPermissionOverride"
  ADD CONSTRAINT "UserPermissionOverride_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserPermissionOverride"
  ADD CONSTRAINT "UserPermissionOverride_permissionId_fkey"
  FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserPermissionOverride"
  ADD CONSTRAINT "UserPermissionOverride_grantedById_fkey"
  FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 13. Create UserSession table
CREATE TABLE "UserSession" (
  "id" SERIAL NOT NULL,
  "sessionId" TEXT NOT NULL,
  "userId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "userAgent" TEXT,
  "ipAddress" TEXT,
  "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserSession_sessionId_key" ON "UserSession"("sessionId");
CREATE UNIQUE INDEX "UserSession_tokenHash_key" ON "UserSession"("tokenHash");
CREATE INDEX "UserSession_userId_revokedAt_idx" ON "UserSession"("userId", "revokedAt");
CREATE INDEX "UserSession_expiresAt_idx" ON "UserSession"("expiresAt");
ALTER TABLE "UserSession"
  ADD CONSTRAINT "UserSession_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 14. Create AuditLog table (Append-only)
CREATE TABLE "AuditLog" (
  "id" SERIAL NOT NULL,
  "actorUserId" INTEGER,
  "actorRole" "Role",
  "actorDepartment" "StaffDepartment",
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT,
  "severity" "AuditSeverity" NOT NULL DEFAULT 'INFO',
  "beforeData" JSONB,
  "afterData" JSONB,
  "reason" TEXT,
  "requestId" TEXT,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditLog_actorUserId_createdAt_idx" ON "AuditLog"("actorUserId", "createdAt");
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_non_empty_meta_check"
  CHECK (length(btrim("action")) > 0 AND length(btrim("entityType")) > 0);

-- 15. Create BuildingConfig singleton table
CREATE TABLE "BuildingConfig" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "buildingName" TEXT NOT NULL DEFAULT 'Tòa nhà chung cư',
  "address" TEXT,
  "logoUrl" TEXT,
  "workingHours" TEXT,
  "contactPhone" TEXT,
  "contactEmail" TEXT,
  "hotlines" JSONB,
  "bankId" TEXT,
  "bankAccountNo" TEXT,
  "bankAccountName" TEXT,
  "defaultSlaHours" JSONB,
  "approvalThresholds" JSONB,
  "updatedById" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BuildingConfig_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "BuildingConfig"
  ADD CONSTRAINT "BuildingConfig_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BuildingConfig"
  ADD CONSTRAINT "BuildingConfig_singleton_id_check"
  CHECK ("id" = 1);

-- 16. Idempotent Permission Catalog Seed
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('users.view', 'users', 'view', 'Xem danh sách tài khoản hệ thống', true),
  ('users.create', 'users', 'create', 'Tạo tài khoản nhân viên mới', true),
  ('users.update', 'users', 'update', 'Cập nhật thông tin tài khoản nhân sự', true),
  ('users.archive', 'users', 'archive', 'Khóa hoặc kích hoạt lại tài khoản', true),
  ('users.reset_password', 'users', 'reset_password', 'Đặt lại mật khẩu tạm cho tài khoản khác', true),
  ('users.manage_permissions', 'users', 'manage_permissions', 'Cấp và thu hồi ghi đè quyền cá nhân', true),
  ('staff.view', 'staff', 'view', 'Xem thông tin nhân sự phòng ban', false),
  ('staff.manage_departments', 'staff', 'manage_departments', 'Phân loại và chuyển phòng ban nhân viên', true),
  ('rooms.view', 'rooms', 'view', 'Xem danh sách căn hộ', false),
  ('rooms.create', 'rooms', 'create', 'Tạo căn hộ mới', false),
  ('rooms.update', 'rooms', 'update', 'Cập nhật thông tin căn hộ', false),
  ('rooms.archive', 'rooms', 'archive', 'Lưu trữ căn hộ', true),
  ('residents.view', 'residents', 'view', 'Xem thông tin cư dân', true),
  ('residents.create', 'residents', 'create', 'Tạo tài khoản cư dân mới', false),
  ('residents.update', 'residents', 'update', 'Cập nhật hồ sơ cư dân', false),
  ('residents.approve', 'residents', 'approve', 'Phê duyệt cư dân tự đăng ký', true),
  ('residents.revoke', 'residents', 'revoke', 'Thu hồi phê duyệt cư dân', true),
  ('residents.assign_room', 'residents', 'assign_room', 'Gán hoặc chuyển căn hộ cho cư dân', false),
  ('residents.move_in_out', 'residents', 'move_in_out', 'Xử lý thủ tục chuyển đến/chuyển đi', false),
  ('tickets.view', 'tickets', 'view', 'Xem danh sách phiếu sự cố theo phạm vi', false),
  ('tickets.view_all', 'tickets', 'view_all', 'Xem toàn bộ phiếu sự cố tòa nhà', false),
  ('tickets.create', 'tickets', 'create', 'Tạo phiếu báo sự cố', false),
  ('tickets.update', 'tickets', 'update', 'Cập nhật trạng thái phiếu sự cố', false),
  ('tickets.assign', 'tickets', 'assign', 'Phân công kỹ thuật viên xử lý sự cố', false),
  ('tickets.reopen', 'tickets', 'reopen', 'Mở lại phiếu sự cố đã đóng', true),
  ('tickets.archive', 'tickets', 'archive', 'Lưu trữ phiếu sự cố', true),
  ('workorders.view', 'workorders', 'view', 'Xem công việc kỹ thuật được giao', false),
  ('workorders.view_all', 'workorders', 'view_all', 'Xem toàn bộ công việc kỹ thuật tòa nhà', false),
  ('workorders.update', 'workorders', 'update', 'Cập nhật tiến độ công việc kỹ thuật', false),
  ('workorders.materials', 'workorders', 'materials', 'Kê khai vật tư thay thế cho công việc', false),
  ('invoices.view', 'invoices', 'view', 'Xem hóa đơn theo phạm vi', true),
  ('invoices.view_all', 'invoices', 'view_all', 'Xem toàn bộ hóa đơn tòa nhà', true),
  ('invoices.create', 'invoices', 'create', 'Lập hóa đơn mới', true),
  ('invoices.update', 'invoices', 'update', 'Cập nhật hóa đơn nháp', true),
  ('invoices.approve', 'invoices', 'approve', 'Phê duyệt phát hành hóa đơn', true),
  ('invoices.reconcile', 'invoices', 'reconcile', 'Ghi nhận thanh toán và đối soát', true),
  ('invoices.adjust', 'invoices', 'adjust', 'Lập đề xuất điều chỉnh hóa đơn', true),
  ('payments.reverse', 'payments', 'reverse', 'Lập đề xuất đảo giao dịch thanh toán', true),
  ('expenses.view', 'expenses', 'view', 'Xem phiếu chi nội bộ', true),
  ('expenses.create', 'expenses', 'create', 'Lập phiếu chi nội bộ', true),
  ('expenses.approve', 'expenses', 'approve', 'Phê duyệt phiếu chi nội bộ', true),
  ('feedback.view', 'feedback', 'view', 'Xem góp ý cư dân', false),
  ('feedback.create', 'feedback', 'create', 'Gửi góp ý phản ánh', false),
  ('feedback.reply', 'feedback', 'reply', 'Phản hồi và cập nhật trạng thái góp ý', false),
  ('notifications.view', 'notifications', 'view', 'Xem thông báo hệ thống', false),
  ('notifications.create', 'notifications', 'create', 'Đăng thông báo tòa nhà', false),
  ('media.upload_tickets', 'media', 'upload_tickets', 'Tải ảnh sự cố lên hệ thống', false),
  ('media.upload_materials', 'media', 'upload_materials', 'Tải ảnh/video nghiệm thu kỹ thuật', false),
  ('media.upload_announcements', 'media', 'upload_announcements', 'Tải tệp đính kèm thông báo', false),
  ('media.view_all', 'media', 'view_all', 'Xem toàn bộ tệp đính kèm tòa nhà', true),
  ('reports.view', 'reports', 'view', 'Xem báo cáo tổng hợp', false),
  ('reports.export', 'reports', 'export', 'Xuất báo cáo vận hành', true),
  ('finance.export', 'finance', 'export', 'Xuất báo cáo tài chính', true),
  ('audit_logs.view', 'audit_logs', 'view', 'Tra cứu nhật ký kiểm toán bất biến', true),
  ('audit_logs.export', 'audit_logs', 'export', 'Xuất nhật ký kiểm toán', true),
  ('settings.view', 'settings', 'view', 'Xem cấu hình tòa nhà', false),
  ('settings.manage_settings', 'settings', 'manage_settings', 'Cập nhật cấu hình tòa nhà', true),
  ('sessions.manage_own', 'sessions', 'manage_own', 'Xem và thu hồi phiên đăng nhập cá nhân', false)
ON CONFLICT ("key") DO NOTHING;

-- 17. Seed RolePermission defaults (ADMIN strictly least-privilege, NO wildcard)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'users.view', 'users.create', 'users.update', 'users.archive',
  'users.reset_password', 'users.manage_permissions',
  'staff.view', 'staff.manage_departments',
  'rooms.view', 'residents.view',
  'tickets.view', 'tickets.view_all', 'tickets.reopen',
  'workorders.view', 'workorders.view_all',
  'invoices.view', 'invoices.view_all', 'invoices.approve',
  'expenses.view', 'expenses.approve',
  'feedback.view',
  'notifications.view', 'notifications.create',
  'media.upload_announcements', 'media.view_all',
  'reports.view', 'reports.export', 'finance.export',
  'audit_logs.view', 'audit_logs.export',
  'settings.view', 'settings.manage_settings',
  'sessions.manage_own'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'RESIDENT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'rooms.view',
  'tickets.view', 'tickets.create', 'tickets.update',
  'invoices.view',
  'feedback.view', 'feedback.create',
  'notifications.view',
  'media.upload_tickets',
  'sessions.manage_own'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view', 'rooms.view',
  'tickets.view', 'tickets.view_all',
  'invoices.view', 'invoices.view_all',
  'expenses.view', 'feedback.view',
  'notifications.view',
  'reports.view', 'reports.export', 'finance.export',
  'audit_logs.view', 'settings.view',
  'sessions.manage_own'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 18. Seed DepartmentPermission defaults
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view',
  'rooms.view', 'rooms.create', 'rooms.update', 'rooms.archive',
  'residents.view', 'residents.create', 'residents.update', 'residents.approve',
  'residents.revoke', 'residents.assign_room', 'residents.move_in_out',
  'tickets.view', 'tickets.view_all', 'tickets.create', 'tickets.update', 'tickets.assign',
  'workorders.view',
  'feedback.view', 'feedback.reply',
  'notifications.view', 'notifications.create',
  'media.upload_tickets', 'media.upload_announcements', 'media.view_all',
  'reports.view',
  'sessions.manage_own'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view', 'rooms.view',
  'workorders.view', 'workorders.update', 'workorders.materials',
  'tickets.view',
  'notifications.view',
  'media.upload_materials',
  'reports.view',
  'sessions.manage_own'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view', 'rooms.view', 'residents.view',
  'notifications.view', 'reports.view', 'sessions.manage_own'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view', 'rooms.view', 'residents.view',
  'invoices.view', 'invoices.view_all', 'invoices.create', 'invoices.update',
  'invoices.reconcile', 'invoices.adjust', 'payments.reverse',
  'expenses.view', 'expenses.create',
  'notifications.view',
  'reports.view', 'reports.export', 'finance.export',
  'sessions.manage_own'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'staff.view', 'rooms.view',
  'tickets.view', 'tickets.view_all', 'tickets.create',
  'workorders.view', 'workorders.view_all',
  'expenses.view',
  'notifications.view', 'notifications.create',
  'media.upload_announcements',
  'reports.view', 'reports.export',
  'sessions.manage_own'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OTHER'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN ('staff.view', 'notifications.view', 'sessions.manage_own')
ON CONFLICT ("department", "permissionId") DO NOTHING;

-- UNASSIGNED receives strictly minimal personal permissions only (no business ops!)
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'UNASSIGNED'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN ('notifications.view', 'sessions.manage_own')
ON CONFLICT ("department", "permissionId") DO NOTHING;

-- 19. Enforce append-only AuditLog for least-privilege test_app_user (if present)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'test_app_user') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."AuditLog" FROM test_app_user;
  END IF;
END $$;
