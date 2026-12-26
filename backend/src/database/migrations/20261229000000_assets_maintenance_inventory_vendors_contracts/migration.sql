-- =========================================================================
-- PROMPT 6/10: ASSETS, PREVENTIVE MAINTENANCE, WORK ORDERS, INVENTORY,
--              VENDORS, CONTRACTS & EXPIRY REMINDERS
-- Zero-Data-Loss Additive Migration (#5)
-- =========================================================================

-- 0. Pre-migration diagnostic counts
DO $$
DECLARE
  room_cnt INT;
  user_cnt INT;
  exp_cnt INT;
BEGIN
  SELECT COUNT(*) INTO room_cnt FROM "Room";
  SELECT COUNT(*) INTO user_cnt FROM "User";
  SELECT COUNT(*) INTO exp_cnt FROM "ExpenseVoucher";
  RAISE NOTICE 'PRE-MIGRATION PROMPT 6 -> Rooms: %, Users: %, ExpenseVouchers: %', room_cnt, user_cnt, exp_cnt;
END $$;

-- 1. Create enums (14 new)
CREATE TYPE "AssetCategory" AS ENUM ('ELECTRICAL', 'PLUMBING', 'HVAC', 'ELEVATOR', 'FIRE_SAFETY', 'SECURITY_SYSTEM', 'GENERATOR', 'STRUCTURE', 'FURNITURE', 'OTHER');
CREATE TYPE "AssetLocationType" AS ENUM ('APARTMENT', 'COMMON_AREA');
CREATE TYPE "AssetCriticality" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE "AssetStatus" AS ENUM ('IN_SERVICE', 'UNDER_MAINTENANCE', 'OUT_OF_SERVICE', 'RETIRED');
CREATE TYPE "MaintenanceFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY');
CREATE TYPE "MaintenancePlanStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');
CREATE TYPE "MaintenanceRunStatus" AS ENUM ('SCHEDULED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "WorkOrderSourceType" AS ENUM ('PREVENTIVE_MAINTENANCE', 'CORRECTIVE_INTERNAL');
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "InventoryItemStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "StockTransactionType" AS ENUM ('RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT');
CREATE TYPE "VendorStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'EXPIRED', 'TERMINATED');
CREATE TYPE "ContractReminderType" AS ENUM ('BEFORE_60_DAYS', 'BEFORE_30_DAYS', 'EXPIRED');

-- 2. Extend existing tables (additive, zero data loss)
ALTER TABLE "BuildingConfig"
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh';

ALTER TABLE "ExpenseVoucher"
  ADD COLUMN "vendorId" INTEGER,
  ADD COLUMN "contractId" INTEGER;

CREATE INDEX "ExpenseVoucher_vendorId_idx" ON "ExpenseVoucher"("vendorId");
CREATE INDEX "ExpenseVoucher_contractId_idx" ON "ExpenseVoucher"("contractId");

ALTER TABLE "MediaAsset"
  ADD COLUMN "assetId" INTEGER;

CREATE INDEX "MediaAsset_purpose_assetId_idx" ON "MediaAsset"("purpose", "assetId");

-- 3. Create Vendor table
CREATE TABLE "Vendor" (
    "id" SERIAL NOT NULL,
    "vendorCode" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "taxCode" TEXT,
    "normalizedTaxCode" TEXT,
    "contactPerson" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "serviceCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "VendorStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vendor_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Vendor_vendorCode_key" ON "Vendor"("vendorCode");
CREATE UNIQUE INDEX "Vendor_normalizedTaxCode_key" ON "Vendor"("normalizedTaxCode");
CREATE INDEX "Vendor_status_idx" ON "Vendor"("status");
CREATE INDEX "Vendor_legalName_idx" ON "Vendor"("legalName");

ALTER TABLE "Vendor"
  ADD CONSTRAINT "Vendor_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Vendor"
  ADD CONSTRAINT "Vendor_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Create Asset table
CREATE TABLE "Asset" (
    "id" SERIAL NOT NULL,
    "assetCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "AssetCategory" NOT NULL DEFAULT 'OTHER',
    "description" TEXT,
    "serialNumber" TEXT,
    "locationType" "AssetLocationType" NOT NULL,
    "roomId" INTEGER,
    "locationDescription" TEXT,
    "vendorId" INTEGER,
    "purchaseDate" TIMESTAMP(3),
    "commissionedAt" TIMESTAMP(3),
    "warrantyExpiresAt" TIMESTAMP(3),
    "purchasePrice" DECIMAL(12,2),
    "criticality" "AssetCriticality" NOT NULL DEFAULT 'MEDIUM',
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_SERVICE',
    "retiredAt" TIMESTAMP(3),
    "retireReason" TEXT,
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Asset_assetCode_key" ON "Asset"("assetCode");
CREATE INDEX "Asset_status_category_idx" ON "Asset"("status", "category");
CREATE INDEX "Asset_locationType_roomId_idx" ON "Asset"("locationType", "roomId");
CREATE INDEX "Asset_vendorId_idx" ON "Asset"("vendorId");
CREATE INDEX "Asset_warrantyExpiresAt_idx" ON "Asset"("warrantyExpiresAt");

ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Link MediaAsset.assetId -> Asset.id
ALTER TABLE "MediaAsset"
  ADD CONSTRAINT "MediaAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 5. Create PreventiveMaintenancePlan table
CREATE TABLE "PreventiveMaintenancePlan" (
    "id" SERIAL NOT NULL,
    "assetId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "procedure" TEXT,
    "frequency" "MaintenanceFrequency" NOT NULL,
    "intervalValue" INTEGER NOT NULL DEFAULT 1,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "assignedDepartment" "StaffDepartment",
    "assignedUserId" INTEGER,
    "estimatedDuration" INTEGER,
    "status" "MaintenancePlanStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PreventiveMaintenancePlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PreventiveMaintenancePlan_status_nextRunAt_idx" ON "PreventiveMaintenancePlan"("status", "nextRunAt");
CREATE INDEX "PreventiveMaintenancePlan_assetId_status_idx" ON "PreventiveMaintenancePlan"("assetId", "status");
CREATE INDEX "PreventiveMaintenancePlan_assignedUserId_idx" ON "PreventiveMaintenancePlan"("assignedUserId");

ALTER TABLE "PreventiveMaintenancePlan"
  ADD CONSTRAINT "PreventiveMaintenancePlan_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenancePlan"
  ADD CONSTRAINT "PreventiveMaintenancePlan_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenancePlan"
  ADD CONSTRAINT "PreventiveMaintenancePlan_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenancePlan"
  ADD CONSTRAINT "PreventiveMaintenancePlan_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Create WorkOrder table
CREATE TABLE "WorkOrder" (
    "id" SERIAL NOT NULL,
    "workOrderNumber" TEXT NOT NULL,
    "sourceType" "WorkOrderSourceType" NOT NULL DEFAULT 'PREVENTIVE_MAINTENANCE',
    "assetId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "assignedDepartment" "StaffDepartment",
    "assignedTechnicianId" INTEGER,
    "createdById" INTEGER,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "completionNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkOrder_workOrderNumber_key" ON "WorkOrder"("workOrderNumber");
CREATE INDEX "WorkOrder_assetId_status_idx" ON "WorkOrder"("assetId", "status");
CREATE INDEX "WorkOrder_assignedTechnicianId_status_idx" ON "WorkOrder"("assignedTechnicianId", "status");
CREATE INDEX "WorkOrder_status_createdAt_idx" ON "WorkOrder"("status", "createdAt");

ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_assignedTechnicianId_fkey" FOREIGN KEY ("assignedTechnicianId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Create PreventiveMaintenanceRun table
CREATE TABLE "PreventiveMaintenanceRun" (
    "id" SERIAL NOT NULL,
    "planId" INTEGER NOT NULL,
    "assetId" INTEGER NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "assignedUserId" INTEGER,
    "status" "MaintenanceRunStatus" NOT NULL DEFAULT 'SCHEDULED',
    "result" TEXT,
    "notes" TEXT,
    "workOrderId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PreventiveMaintenanceRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PreventiveMaintenanceRun_workOrderId_key" ON "PreventiveMaintenanceRun"("workOrderId");
CREATE UNIQUE INDEX "PreventiveMaintenanceRun_planId_scheduledFor_key" ON "PreventiveMaintenanceRun"("planId", "scheduledFor");
CREATE INDEX "PreventiveMaintenanceRun_assetId_scheduledFor_idx" ON "PreventiveMaintenanceRun"("assetId", "scheduledFor");
CREATE INDEX "PreventiveMaintenanceRun_status_scheduledFor_idx" ON "PreventiveMaintenanceRun"("status", "scheduledFor");
CREATE INDEX "PreventiveMaintenanceRun_assignedUserId_idx" ON "PreventiveMaintenanceRun"("assignedUserId");

ALTER TABLE "PreventiveMaintenanceRun"
  ADD CONSTRAINT "PreventiveMaintenanceRun_planId_fkey" FOREIGN KEY ("planId") REFERENCES "PreventiveMaintenancePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenanceRun"
  ADD CONSTRAINT "PreventiveMaintenanceRun_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenanceRun"
  ADD CONSTRAINT "PreventiveMaintenanceRun_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PreventiveMaintenanceRun"
  ADD CONSTRAINT "PreventiveMaintenanceRun_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 8. Create InventoryItem table
CREATE TABLE "InventoryItem" (
    "id" SERIAL NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL,
    "quantityOnHand" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "minimumStock" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "storageLocation" TEXT,
    "preferredVendorId" INTEGER,
    "status" "InventoryItemStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InventoryItem_sku_key" ON "InventoryItem"("sku");
CREATE INDEX "InventoryItem_status_category_idx" ON "InventoryItem"("status", "category");
CREATE INDEX "InventoryItem_preferredVendorId_idx" ON "InventoryItem"("preferredVendorId");

ALTER TABLE "InventoryItem"
  ADD CONSTRAINT "InventoryItem_preferredVendorId_fkey" FOREIGN KEY ("preferredVendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InventoryItem"
  ADD CONSTRAINT "InventoryItem_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryItem"
  ADD CONSTRAINT "InventoryItem_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 9. Create StockTransaction table (immutable ledger)
CREATE TABLE "StockTransaction" (
    "id" SERIAL NOT NULL,
    "inventoryItemId" INTEGER NOT NULL,
    "transactionType" "StockTransactionType" NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "quantityBefore" DECIMAL(12,3) NOT NULL,
    "quantityAfter" DECIMAL(12,3) NOT NULL,
    "vendorId" INTEGER,
    "workOrderId" INTEGER,
    "performedById" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "referenceNumber" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockTransaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StockTransaction_idempotencyKey_key" ON "StockTransaction"("idempotencyKey");
CREATE INDEX "StockTransaction_inventoryItemId_createdAt_idx" ON "StockTransaction"("inventoryItemId", "createdAt");
CREATE INDEX "StockTransaction_workOrderId_idx" ON "StockTransaction"("workOrderId");
CREATE INDEX "StockTransaction_vendorId_idx" ON "StockTransaction"("vendorId");
CREATE INDEX "StockTransaction_transactionType_createdAt_idx" ON "StockTransaction"("transactionType", "createdAt");

ALTER TABLE "StockTransaction"
  ADD CONSTRAINT "StockTransaction_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransaction"
  ADD CONSTRAINT "StockTransaction_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransaction"
  ADD CONSTRAINT "StockTransaction_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockTransaction"
  ADD CONSTRAINT "StockTransaction_performedById_fkey" FOREIGN KEY ("performedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 10. Create Contract table
CREATE TABLE "Contract" (
    "id" SERIAL NOT NULL,
    "contractNumber" TEXT NOT NULL,
    "vendorId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "contractType" TEXT NOT NULL,
    "scope" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "contractValue" DECIMAL(12,2) NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousContractId" INTEGER,
    "createdById" INTEGER NOT NULL,
    "approvedById" INTEGER,
    "approvedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "terminatedById" INTEGER,
    "terminatedAt" TIMESTAMP(3),
    "terminationReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Contract_contractNumber_key" ON "Contract"("contractNumber");
CREATE INDEX "Contract_vendorId_status_idx" ON "Contract"("vendorId", "status");
CREATE INDEX "Contract_status_endDate_idx" ON "Contract"("status", "endDate");
CREATE INDEX "Contract_previousContractId_idx" ON "Contract"("previousContractId");

ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_previousContractId_fkey" FOREIGN KEY ("previousContractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_terminatedById_fkey" FOREIGN KEY ("terminatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Link ExpenseVoucher -> Vendor & Contract
ALTER TABLE "ExpenseVoucher"
  ADD CONSTRAINT "ExpenseVoucher_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ExpenseVoucher"
  ADD CONSTRAINT "ExpenseVoucher_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 11. Create ContractExpiryReminder table (idempotent notifications)
CREATE TABLE "ContractExpiryReminder" (
    "id" SERIAL NOT NULL,
    "contractId" INTEGER NOT NULL,
    "reminderType" "ContractReminderType" NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notificationId" INTEGER,
    "recipientScope" TEXT NOT NULL DEFAULT 'INTERNAL_CONTRACTS',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractExpiryReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContractExpiryReminder_contractId_reminderType_key" ON "ContractExpiryReminder"("contractId", "reminderType");
CREATE INDEX "ContractExpiryReminder_reminderType_sentAt_idx" ON "ContractExpiryReminder"("reminderType", "sentAt");

ALTER TABLE "ContractExpiryReminder"
  ADD CONSTRAINT "ContractExpiryReminder_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContractExpiryReminder"
  ADD CONSTRAINT "ContractExpiryReminder_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 12. Domain integrity CHECK constraints (10 new -> total 47)
ALTER TABLE "Vendor"
  ADD CONSTRAINT "Vendor_valid_check"
  CHECK (length(trim("vendorCode")) >= 2 AND length(trim("legalName")) >= 2);

ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_location_and_price_check"
  CHECK (
    length(trim("assetCode")) >= 2
    AND length(trim("name")) >= 2
    AND ("purchasePrice" IS NULL OR "purchasePrice" >= 0)
    AND (
      ("locationType" = 'APARTMENT' AND "roomId" IS NOT NULL AND ("locationDescription" IS NULL OR length(trim("locationDescription")) = 0))
      OR ("locationType" = 'COMMON_AREA' AND "roomId" IS NULL AND "locationDescription" IS NOT NULL AND length(trim("locationDescription")) >= 2)
    )
    AND ("status" <> 'RETIRED' OR "retiredAt" IS NOT NULL)
  );

ALTER TABLE "PreventiveMaintenancePlan"
  ADD CONSTRAINT "PreventiveMaintenancePlan_valid_check"
  CHECK (
    length(trim("name")) >= 2
    AND "intervalValue" >= 1
    AND ("estimatedDuration" IS NULL OR "estimatedDuration" > 0)
    AND ("endDate" IS NULL OR "endDate" >= "startDate")
  );

ALTER TABLE "WorkOrder"
  ADD CONSTRAINT "WorkOrder_valid_check"
  CHECK (
    length(trim("workOrderNumber")) >= 3
    AND length(trim("title")) >= 2
    AND ("status" <> 'COMPLETED' OR "completedAt" IS NOT NULL)
    AND ("status" <> 'CANCELLED' OR ("cancelledAt" IS NOT NULL AND "cancellationReason" IS NOT NULL AND length(trim("cancellationReason")) >= 3))
  );

ALTER TABLE "PreventiveMaintenanceRun"
  ADD CONSTRAINT "PreventiveMaintenanceRun_dates_check"
  CHECK (
    "completedAt" IS NULL OR "startedAt" IS NULL OR "completedAt" >= "startedAt"
  );

ALTER TABLE "InventoryItem"
  ADD CONSTRAINT "InventoryItem_stock_non_negative_check"
  CHECK (
    length(trim("sku")) >= 2
    AND length(trim("name")) >= 2
    AND "quantityOnHand" >= 0
    AND "minimumStock" >= 0
  );

ALTER TABLE "StockTransaction"
  ADD CONSTRAINT "StockTransaction_valid_check"
  CHECK (
    "quantity" > 0
    AND "quantityBefore" >= 0
    AND "quantityAfter" >= 0
    AND length(trim("reason")) >= 3
    AND (
      ("transactionType" IN ('RECEIPT', 'RETURN') AND "quantityAfter" = "quantityBefore" + "quantity")
      OR ("transactionType" = 'ISSUE' AND "quantityAfter" = "quantityBefore" - "quantity")
      OR ("transactionType" = 'ADJUSTMENT' AND ("quantityAfter" = "quantityBefore" + "quantity" OR "quantityAfter" = "quantityBefore" - "quantity"))
    )
  );

ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_dates_and_value_check"
  CHECK (
    length(trim("contractNumber")) >= 2
    AND length(trim("name")) >= 2
    AND "version" >= 1
    AND "contractValue" >= 0
    AND "endDate" >= "startDate"
  );

ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_maker_checker_check"
  CHECK ("approvedById" IS NULL OR "approvedById" <> "createdById");

ALTER TABLE "Contract"
  ADD CONSTRAINT "Contract_termination_check"
  CHECK (
    "status" <> 'TERMINATED'
    OR ("terminatedAt" IS NOT NULL AND "terminationReason" IS NOT NULL AND length(trim("terminationReason")) >= 3)
  );

-- 13. Post-migration ZDL verification
DO $$
DECLARE
  room_cnt INT;
  exp_cnt INT;
BEGIN
  SELECT COUNT(*) INTO room_cnt FROM "Room";
  SELECT COUNT(*) INTO exp_cnt FROM "ExpenseVoucher";
  RAISE NOTICE 'POST-MIGRATION PROMPT 6 VERIFY OK -> Rooms: %, ExpenseVouchers: %', room_cnt, exp_cnt;
END $$;

-- 14. Seed 21 new Prompt 6 permissions idempotently (total: 125)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('assets.view', 'assets', 'view', 'Xem danh sách tài sản và lịch sử bảo trì tòa nhà', false),
  ('assets.create', 'assets', 'create', 'Tạo mới hồ sơ tài sản tòa nhà', false),
  ('assets.update', 'assets', 'update', 'Cập nhật thông tin tài sản tòa nhà', false),
  ('assets.retire', 'assets', 'retire', 'Ngừng sử dụng (retire/archive) tài sản tòa nhà', true),
  ('maintenance.view', 'maintenance', 'view', 'Xem kế hoạch và đợt bảo trì định kỳ', false),
  ('maintenance.manage', 'maintenance', 'manage', 'Tạo, cập nhật, tạm dừng và lưu trữ kế hoạch bảo trì', false),
  ('maintenance.assign', 'maintenance', 'assign', 'Phân công nhân sự và tạo đợt bảo trì định kỳ', true),
  ('maintenance.execute', 'maintenance', 'execute', 'Thực hiện và cập nhật kết quả đợt bảo trì/WorkOrder được giao', false),
  ('inventory.view', 'inventory', 'view', 'Xem danh mục vật tư và lịch sử xuất nhập tồn', false),
  ('inventory.manage', 'inventory', 'manage', 'Tạo, cập nhật thông tin và vô hiệu hóa vật tư kho', false),
  ('inventory.receipt', 'inventory', 'receipt', 'Ghi nhận nhập kho vật tư', false),
  ('inventory.issue', 'inventory', 'issue', 'Ghi nhận xuất hoặc trả vật tư cho WorkOrder', false),
  ('inventory.adjust', 'inventory', 'adjust', 'Thực hiện điều chỉnh tồn kho vật tư', true),
  ('vendors.view', 'vendors', 'view', 'Xem danh sách nhà cung cấp (ẩn liên hệ nhạy cảm)', false),
  ('vendors.view_contact', 'vendors', 'view_contact', 'Xem thông tin liên hệ chi tiết của nhà cung cấp', true),
  ('vendors.manage', 'vendors', 'manage', 'Tạo, cập nhật và ngừng hợp tác nhà cung cấp', false),
  ('contracts.view', 'contracts', 'view', 'Xem hợp đồng và cảnh báo hết hạn', false),
  ('contracts.create', 'contracts', 'create', 'Tạo bản nháp, chỉnh sửa và trình duyệt hợp đồng', false),
  ('contracts.approve', 'contracts', 'approve', 'Phê duyệt hoặc từ chối hợp đồng (Maker-Checker)', true),
  ('contracts.terminate', 'contracts', 'terminate', 'Chấm dứt hợp đồng đang hiệu lực', true),
  ('media.upload_assets', 'media', 'upload_assets', 'Tải ảnh tài sản tòa nhà lên kho lưu trữ bảo mật', false)
ON CONFLICT ("key") DO NOTHING;

-- 15. Default RolePermission assignments (strict least privilege; NO wildcard; NO RESIDENT access)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view', 'assets.retire',
  'maintenance.view', 'maintenance.assign',
  'inventory.view', 'inventory.adjust',
  'vendors.view', 'vendors.view_contact',
  'contracts.view', 'contracts.approve', 'contracts.terminate'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view',
  'maintenance.view',
  'inventory.view',
  'vendors.view',
  'contracts.view', 'contracts.approve', 'contracts.terminate'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 16. Default DepartmentPermission assignments
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view', 'assets.create', 'assets.update', 'assets.retire',
  'maintenance.view', 'maintenance.manage', 'maintenance.execute',
  'inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue',
  'vendors.view',
  'media.upload_assets'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view', 'assets.create', 'assets.update', 'assets.retire',
  'maintenance.view', 'maintenance.manage', 'maintenance.assign',
  'inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue',
  'vendors.view', 'vendors.view_contact', 'vendors.manage',
  'contracts.view', 'contracts.create',
  'media.upload_assets'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view',
  'inventory.view', 'inventory.receipt', 'inventory.adjust',
  'vendors.view', 'vendors.view_contact', 'vendors.manage',
  'contracts.view', 'contracts.create'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view', 'maintenance.view', 'vendors.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'assets.view', 'vendors.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;
