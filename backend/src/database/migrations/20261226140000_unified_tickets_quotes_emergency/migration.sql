-- =========================================================================
-- PROMPT 3/10: UNIFIED TICKET WORKFLOW (A/B), QUOTES, HISTORY & EMERGENCY
-- Zero-Data-Loss Additive Migration (preserves all legacy Ticket rows)
-- =========================================================================

-- 1. Extend TicketStatus with CANCELLED
ALTER TYPE "TicketStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

-- 2. Create new enums
CREATE TYPE "TicketType" AS ENUM ('BUILDING_MAINTENANCE', 'PAID_REPAIR');
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');
CREATE TYPE "TicketQuoteStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED');
CREATE TYPE "EmergencyAlertType" AS ENUM ('SOS', 'FIRE_ALARM');
CREATE TYPE "EmergencyAlertStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'RESPONDING', 'RESOLVED', 'FALSE_ALARM');

-- 3. Extend Ticket table (all columns defaulted/nullable — zero data loss)
ALTER TABLE "Ticket"
  ADD COLUMN "ticketType" "TicketType" NOT NULL DEFAULT 'BUILDING_MAINTENANCE',
  ADD COLUMN "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
  ADD COLUMN "assignedById" INTEGER,
  ADD COLUMN "slaDueAt" TIMESTAMP(3),
  ADD COLUMN "firstResponseAt" TIMESTAMP(3),
  ADD COLUMN "assignedAt" TIMESTAMP(3),
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "completedAt" TIMESTAMP(3),
  ADD COLUMN "closedAt" TIMESTAMP(3),
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancellationReason" TEXT,
  ADD COLUMN "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill lastActivityAt from updatedAt for legacy rows without guessing ticketType/CANCELLED
UPDATE "Ticket" SET "lastActivityAt" = "updatedAt";

ALTER TABLE "Ticket"
  ADD CONSTRAINT "Ticket_assignedById_fkey"
  FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Ticket_ticketType_status_idx" ON "Ticket"("ticketType", "status");
CREATE INDEX "Ticket_priority_slaDueAt_idx" ON "Ticket"("priority", "slaDueAt");
CREATE INDEX "Ticket_technicianId_status_idx" ON "Ticket"("technicianId", "status");

-- 4. Create TicketHistory table (append-only at app layer)
CREATE TABLE "TicketHistory" (
  "id" SERIAL NOT NULL,
  "ticketId" INTEGER NOT NULL,
  "actorUserId" INTEGER,
  "eventType" TEXT NOT NULL,
  "fromStatus" "TicketStatus",
  "toStatus" "TicketStatus",
  "content" TEXT NOT NULL,
  "metadata" JSONB,
  "isInternal" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TicketHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TicketHistory_ticketId_createdAt_idx" ON "TicketHistory"("ticketId", "createdAt");
CREATE INDEX "TicketHistory_actorUserId_idx" ON "TicketHistory"("actorUserId");
ALTER TABLE "TicketHistory"
  ADD CONSTRAINT "TicketHistory_ticketId_fkey"
  FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketHistory"
  ADD CONSTRAINT "TicketHistory_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketHistory"
  ADD CONSTRAINT "TicketHistory_non_empty_check"
  CHECK (length(btrim("eventType")) > 0 AND length(btrim("content")) > 0);

-- 5. Create TicketQuote table (versioned quotes for PAID_REPAIR)
CREATE TABLE "TicketQuote" (
  "id" SERIAL NOT NULL,
  "ticketId" INTEGER NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "TicketQuoteStatus" NOT NULL DEFAULT 'DRAFT',
  "totalAmount" DECIMAL(12,2) NOT NULL,
  "note" TEXT,
  "validUntil" TIMESTAMP(3),
  "createdById" INTEGER NOT NULL,
  "approvedById" INTEGER,
  "approvedAt" TIMESTAMP(3),
  "sentById" INTEGER,
  "sentAt" TIMESTAMP(3),
  "respondedById" INTEGER,
  "respondedAt" TIMESTAMP(3),
  "responseNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TicketQuote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TicketQuote_ticketId_version_key" ON "TicketQuote"("ticketId", "version");
CREATE INDEX "TicketQuote_ticketId_status_idx" ON "TicketQuote"("ticketId", "status");
CREATE INDEX "TicketQuote_status_validUntil_idx" ON "TicketQuote"("status", "validUntil");
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_ticketId_fkey"
  FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_approvedById_fkey"
  FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_sentById_fkey"
  FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_respondedById_fkey"
  FOREIGN KEY ("respondedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_version_positive_check"
  CHECK ("version" >= 1);
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_totalAmount_non_negative_check"
  CHECK ("totalAmount" >= 0);
ALTER TABLE "TicketQuote"
  ADD CONSTRAINT "TicketQuote_maker_checker_check"
  CHECK ("approvedById" IS NULL OR "approvedById" <> "createdById");

-- 6. Create TicketQuoteLine table
CREATE TABLE "TicketQuoteLine" (
  "id" SERIAL NOT NULL,
  "quoteId" INTEGER NOT NULL,
  "description" TEXT NOT NULL,
  "category" TEXT,
  "quantity" DECIMAL(10,2) NOT NULL,
  "unit" TEXT NOT NULL,
  "unitPrice" DECIMAL(12,2) NOT NULL,
  "lineTotal" DECIMAL(12,2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TicketQuoteLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TicketQuoteLine_quoteId_idx" ON "TicketQuoteLine"("quoteId");
ALTER TABLE "TicketQuoteLine"
  ADD CONSTRAINT "TicketQuoteLine_quoteId_fkey"
  FOREIGN KEY ("quoteId") REFERENCES "TicketQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketQuoteLine"
  ADD CONSTRAINT "TicketQuoteLine_amounts_valid_check"
  CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "lineTotal" = ROUND("quantity" * "unitPrice", 2));

-- 7. Create EmergencyAlert table (independent from Ticket)
CREATE TABLE "EmergencyAlert" (
  "id" SERIAL NOT NULL,
  "type" "EmergencyAlertType" NOT NULL,
  "status" "EmergencyAlertStatus" NOT NULL DEFAULT 'ACTIVE',
  "triggeredById" INTEGER NOT NULL,
  "roomId" INTEGER,
  "locationNote" TEXT,
  "message" TEXT,
  "acknowledgedById" INTEGER,
  "acknowledgedAt" TIMESTAMP(3),
  "respondingAt" TIMESTAMP(3),
  "resolvedById" INTEGER,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmergencyAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmergencyAlert_status_createdAt_idx" ON "EmergencyAlert"("status", "createdAt");
CREATE INDEX "EmergencyAlert_type_status_idx" ON "EmergencyAlert"("type", "status");
CREATE INDEX "EmergencyAlert_triggeredById_createdAt_idx" ON "EmergencyAlert"("triggeredById", "createdAt");
CREATE INDEX "EmergencyAlert_roomId_idx" ON "EmergencyAlert"("roomId");
ALTER TABLE "EmergencyAlert"
  ADD CONSTRAINT "EmergencyAlert_triggeredById_fkey"
  FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmergencyAlert"
  ADD CONSTRAINT "EmergencyAlert_roomId_fkey"
  FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmergencyAlert"
  ADD CONSTRAINT "EmergencyAlert_acknowledgedById_fkey"
  FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmergencyAlert"
  ADD CONSTRAINT "EmergencyAlert_resolvedById_fkey"
  FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmergencyAlert"
  ADD CONSTRAINT "EmergencyAlert_false_alarm_note_check"
  CHECK ("status" <> 'FALSE_ALARM' OR ("resolutionNote" IS NOT NULL AND length(btrim("resolutionNote")) >= 5));

-- 8. Seed 13 new Prompt 3 permissions idempotently (total: 71)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('residents.view_contact', 'residents', 'view_contact', 'Xem số điện thoại và email cá nhân của cư dân', true),
  ('quotes.view', 'quotes', 'view', 'Xem báo giá sửa chữa có phí theo phạm vi', false),
  ('quotes.estimate', 'quotes', 'estimate', 'Lập ước tính kỹ thuật và vật tư cho sửa chữa có phí', false),
  ('quotes.create', 'quotes', 'create', 'Lập báo giá sửa chữa có phí chính thức', true),
  ('quotes.update', 'quotes', 'update', 'Chỉnh sửa bản nháp báo giá sửa chữa', true),
  ('quotes.approve', 'quotes', 'approve', 'Phê duyệt nội bộ báo giá sửa chữa (Maker-Checker)', true),
  ('quotes.send', 'quotes', 'send', 'Gửi báo giá đã duyệt cho cư dân xác nhận', true),
  ('quotes.respond', 'quotes', 'respond', 'Cư dân chấp nhận hoặc từ chối báo giá sửa chữa', false),
  ('emergency.trigger', 'emergency', 'trigger', 'Cư dân kích hoạt cảnh báo SOS hoặc Báo cháy', false),
  ('emergency.view', 'emergency', 'view', 'Xem danh sách cảnh báo khẩn cấp theo phạm vi', true),
  ('emergency.acknowledge', 'emergency', 'acknowledge', 'Xác nhận tiếp nhận cảnh báo khẩn cấp', true),
  ('emergency.respond', 'emergency', 'respond', 'Cập nhật đang xử lý cảnh báo khẩn cấp', true),
  ('emergency.resolve', 'emergency', 'resolve', 'Hoàn tất hoặc đánh dấu báo nhầm cảnh báo khẩn cấp', true)
ON CONFLICT ("key") DO NOTHING;

-- 9. Default RolePermission assignments
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'residents.view_contact',
  'quotes.view', 'quotes.approve',
  'emergency.view', 'emergency.acknowledge', 'emergency.respond', 'emergency.resolve'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'RESIDENT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'quotes.view', 'quotes.respond',
  'emergency.trigger', 'emergency.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'quotes.view',
  'emergency.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 10. Default DepartmentPermission assignments
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'residents.view_contact',
  'quotes.view', 'quotes.send',
  'emergency.view', 'emergency.acknowledge', 'emergency.respond'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'quotes.view', 'quotes.estimate',
  'emergency.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'emergency.view', 'emergency.acknowledge', 'emergency.respond', 'emergency.resolve'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'ACCOUNTING'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'quotes.view', 'quotes.create', 'quotes.update', 'quotes.send'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;
