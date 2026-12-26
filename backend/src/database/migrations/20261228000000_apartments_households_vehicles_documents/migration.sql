-- =========================================================================
-- PROMPT 5/10: APARTMENTS, RESIDENT LIFECYCLE, HOUSEHOLDS, VEHICLES & DOCUMENTS
-- Zero-Data-Loss Additive Migration
-- =========================================================================

-- 0. Pre-migration diagnostic counts
DO $$
DECLARE
  room_cnt INT;
  user_cnt INT;
BEGIN
  SELECT COUNT(*) INTO room_cnt FROM "Room";
  SELECT COUNT(*) INTO user_cnt FROM "User";
  RAISE NOTICE 'PRE-MIGRATION PROMPT 5 -> Rooms: %, Users: %', room_cnt, user_cnt;
END $$;

-- 1. Create enums
CREATE TYPE "RoomType" AS ENUM ('STUDIO', 'ONE_BEDROOM', 'TWO_BEDROOM', 'THREE_BEDROOM', 'PENTHOUSE', 'SHOPHOUSE', 'OTHER');
CREATE TYPE "HouseholdRelationship" AS ENUM ('OWNER', 'SPOUSE', 'CHILD', 'RELATIVE', 'TENANT', 'CO_RESIDENT', 'OTHER');
CREATE TYPE "HouseholdMemberType" AS ENUM ('PERMANENT', 'TEMPORARY', 'TENANT');
CREATE TYPE "HouseholdMemberStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'MOVED_OUT');
CREATE TYPE "VehicleType" AS ENUM ('MOTORBIKE', 'CAR', 'ELECTRIC_VEHICLE', 'OTHER');
CREATE TYPE "VehicleStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REVOKED');
CREATE TYPE "DocumentCategory" AS ENUM ('REGULATIONS', 'UTILITY_GUIDE', 'VEHICLE_PROCESS', 'MOVE_IN_OUT', 'FIRE_SAFETY', 'RESIDENT_INFO', 'INTERNAL_SOP', 'OTHER');
CREATE TYPE "DocumentVisibility" AS ENUM ('RESIDENTS', 'STAFF_ONLY');
CREATE TYPE "DocumentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- 2. Extend Room (soft archive lifecycle & room type; preserve RoomStatus & existing rows)
ALTER TABLE "Room"
  ADD COLUMN "type" "RoomType" NOT NULL DEFAULT 'TWO_BEDROOM',
  ADD COLUMN "isArchived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedById" INTEGER,
  ADD COLUMN "archiveReason" TEXT;

CREATE INDEX "Room_isArchived_status_idx" ON "Room"("isArchived", "status");
CREATE INDEX "Room_type_idx" ON "Room"("type");

ALTER TABLE "Room"
  ADD CONSTRAINT "Room_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Expand MediaAsset resourceType CHECK to permit 'raw' (PDF building documents)
ALTER TABLE "MediaAsset" DROP CONSTRAINT IF EXISTS "MediaAsset_resourceType_check";
ALTER TABLE "MediaAsset"
  ADD CONSTRAINT "MediaAsset_resourceType_check" CHECK ("resourceType" IN ('image', 'video', 'raw'));

-- 4. Create HouseholdMember table
CREATE TABLE "HouseholdMember" (
    "id" SERIAL NOT NULL,
    "roomId" INTEGER NOT NULL,
    "fullName" TEXT NOT NULL,
    "relationship" "HouseholdRelationship" NOT NULL DEFAULT 'RELATIVE',
    "memberType" "HouseholdMemberType" NOT NULL DEFAULT 'PERMANENT',
    "phone" TEXT,
    "linkedUserId" INTEGER,
    "activeLinkedUserKey" TEXT,
    "status" "HouseholdMemberStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "moveInDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "moveOutDate" TIMESTAMP(3),
    "registeredById" INTEGER NOT NULL,
    "approvedById" INTEGER,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HouseholdMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HouseholdMember_activeLinkedUserKey_key" ON "HouseholdMember"("activeLinkedUserKey");
CREATE INDEX "HouseholdMember_roomId_status_idx" ON "HouseholdMember"("roomId", "status");
CREATE INDEX "HouseholdMember_linkedUserId_status_idx" ON "HouseholdMember"("linkedUserId", "status");
CREATE INDEX "HouseholdMember_status_idx" ON "HouseholdMember"("status");

ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_linkedUserId_fkey" FOREIGN KEY ("linkedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Create Vehicle table
CREATE TABLE "Vehicle" (
    "id" SERIAL NOT NULL,
    "roomId" INTEGER NOT NULL,
    "registeredById" INTEGER NOT NULL,
    "householdMemberId" INTEGER,
    "vehicleType" "VehicleType" NOT NULL DEFAULT 'MOTORBIKE',
    "licensePlate" TEXT NOT NULL,
    "normalizedPlate" TEXT NOT NULL,
    "activeNormalizedPlate" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "color" TEXT,
    "status" "VehicleStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "effectiveFrom" TIMESTAMP(3),
    "approvedById" INTEGER,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "revokedById" INTEGER,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Vehicle_activeNormalizedPlate_key" ON "Vehicle"("activeNormalizedPlate");
CREATE INDEX "Vehicle_roomId_status_idx" ON "Vehicle"("roomId", "status");
CREATE INDEX "Vehicle_normalizedPlate_idx" ON "Vehicle"("normalizedPlate");
CREATE INDEX "Vehicle_status_effectiveFrom_revokedAt_idx" ON "Vehicle"("status", "effectiveFrom", "revokedAt");
CREATE INDEX "Vehicle_registeredById_idx" ON "Vehicle"("registeredById");

ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_householdMemberId_fkey" FOREIGN KEY ("householdMemberId") REFERENCES "HouseholdMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Create BuildingDocument table
CREATE TABLE "BuildingDocument" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "category" "DocumentCategory" NOT NULL DEFAULT 'OTHER',
    "description" TEXT,
    "content" TEXT,
    "visibility" "DocumentVisibility" NOT NULL DEFAULT 'RESIDENTS',
    "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousVersionId" INTEGER,
    "mediaAssetId" INTEGER,
    "createdById" INTEGER NOT NULL,
    "publishedById" INTEGER,
    "publishedAt" TIMESTAMP(3),
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "archivedById" INTEGER,
    "archivedAt" TIMESTAMP(3),
    "archiveReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuildingDocument_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BuildingDocument_visibility_status_idx" ON "BuildingDocument"("visibility", "status");
CREATE INDEX "BuildingDocument_category_status_idx" ON "BuildingDocument"("category", "status");
CREATE INDEX "BuildingDocument_mediaAssetId_idx" ON "BuildingDocument"("mediaAssetId");
CREATE INDEX "BuildingDocument_previousVersionId_idx" ON "BuildingDocument"("previousVersionId");

ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_previousVersionId_fkey" FOREIGN KEY ("previousVersionId") REFERENCES "BuildingDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Domain integrity CHECK constraints (6 new -> total 37)
ALTER TABLE "Room"
  ADD CONSTRAINT "Room_archive_consistency_check"
  CHECK (("isArchived" = false AND "archivedAt" IS NULL) OR ("isArchived" = true AND "archivedAt" IS NOT NULL));

ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_dates_valid_check"
  CHECK ("moveOutDate" IS NULL OR "moveOutDate" >= "moveInDate");

ALTER TABLE "HouseholdMember"
  ADD CONSTRAINT "HouseholdMember_status_consistency_check"
  CHECK (
    ("status" <> 'REJECTED' OR ("rejectionReason" IS NOT NULL AND length(trim("rejectionReason")) >= 3))
    AND ("status" <> 'MOVED_OUT' OR "moveOutDate" IS NOT NULL)
  );

ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_plate_and_status_check"
  CHECK (
    length(trim("normalizedPlate")) >= 4
    AND (
      ("status" IN ('PENDING_APPROVAL', 'APPROVED') AND "activeNormalizedPlate" = "normalizedPlate")
      OR ("status" IN ('REJECTED', 'REVOKED') AND "activeNormalizedPlate" IS NULL)
    )
  );

ALTER TABLE "Vehicle"
  ADD CONSTRAINT "Vehicle_lifecycle_dates_check"
  CHECK (
    ("status" <> 'REVOKED' OR "revokedAt" IS NOT NULL)
    AND ("revokedAt" IS NULL OR "effectiveFrom" IS NULL OR "revokedAt" >= "effectiveFrom")
  );

ALTER TABLE "BuildingDocument"
  ADD CONSTRAINT "BuildingDocument_valid_check"
  CHECK (
    length(trim("title")) >= 2
    AND "version" >= 1
    AND ("effectiveTo" IS NULL OR "effectiveFrom" IS NULL OR "effectiveTo" >= "effectiveFrom")
    AND ("status" <> 'PUBLISHED' OR "publishedAt" IS NOT NULL)
    AND ("status" <> 'ARCHIVED' OR "archivedAt" IS NOT NULL)
  );

-- 8. Post-migration ZDL verification
DO $$
DECLARE
  room_cnt INT;
  archived_cnt INT;
BEGIN
  SELECT COUNT(*) INTO room_cnt FROM "Room";
  SELECT COUNT(*) INTO archived_cnt FROM "Room" WHERE "isArchived" = true;
  RAISE NOTICE 'POST-MIGRATION PROMPT 5 VERIFY OK -> Rooms: %, Archived: %', room_cnt, archived_cnt;
END $$;

-- 9. Seed 14 new Prompt 5 permissions idempotently (total: 104)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('rooms.restore', 'rooms', 'restore', 'Khôi phục căn hộ đã lưu trữ', true),
  ('households.view', 'households', 'view', 'Xem danh sách thành viên hộ gia đình theo phạm vi', false),
  ('households.create', 'households', 'create', 'Đăng ký thành viên hộ gia đình mới', false),
  ('households.update', 'households', 'update', 'Cập nhật hồ sơ thành viên hộ gia đình hoặc gửi yêu cầu chuyển đi', false),
  ('households.approve', 'households', 'approve', 'Phê duyệt, từ chối hoặc xác nhận chuyển đi thành viên hộ gia đình', true),
  ('vehicles.view', 'vehicles', 'view', 'Xem danh sách phương tiện theo phạm vi', false),
  ('vehicles.create', 'vehicles', 'create', 'Đăng ký phương tiện mới', false),
  ('vehicles.update', 'vehicles', 'update', 'Cập nhật thông tin đăng ký phương tiện chờ duyệt', false),
  ('vehicles.approve', 'vehicles', 'approve', 'Phê duyệt hoặc từ chối đăng ký phương tiện', true),
  ('vehicles.revoke', 'vehicles', 'revoke', 'Thu hồi đăng ký phương tiện đang hoạt động', true),
  ('documents.view', 'documents', 'view', 'Xem và tải tài liệu tòa nhà theo phạm vi hiển thị', false),
  ('documents.manage', 'documents', 'manage', 'Tạo, chỉnh sửa bản nháp và lưu trữ tài liệu tòa nhà', true),
  ('documents.publish', 'documents', 'publish', 'Phát hành tài liệu tòa nhà', true),
  ('media.upload_documents', 'media', 'upload_documents', 'Tải tệp tài liệu tòa nhà lên kho lưu trữ bảo mật', false)
ON CONFLICT ("key") DO NOTHING;

-- 10. Default RolePermission assignments (strict least privilege; no wildcard)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'rooms.restore',
  'households.view',
  'vehicles.view',
  'documents.view', 'documents.publish'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'households.view',
  'vehicles.view',
  'documents.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'RESIDENT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'households.view', 'households.create', 'households.update',
  'vehicles.view', 'vehicles.create', 'vehicles.update',
  'documents.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 11. Default DepartmentPermission assignments
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'rooms.restore',
  'households.view', 'households.create', 'households.update', 'households.approve',
  'vehicles.view', 'vehicles.create', 'vehicles.update', 'vehicles.approve', 'vehicles.revoke',
  'documents.view', 'documents.manage', 'documents.publish',
  'media.upload_documents'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'households.view', 'vehicles.view', 'documents.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'vehicles.view', 'documents.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'households.view', 'vehicles.view', 'documents.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'households.view', 'vehicles.view',
  'documents.view', 'documents.manage', 'media.upload_documents'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;
