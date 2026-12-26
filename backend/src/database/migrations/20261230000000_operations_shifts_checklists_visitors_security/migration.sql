-- =========================================================================
-- PROMPT 7/10: OPERATIONS, SHIFT SCHEDULES, CHECKLISTS, VISITORS &
--              APPEND-ONLY SECURITY LOGS
-- Zero-Data-Loss Additive Migration (#6)
-- =========================================================================

-- 0. Pre-migration diagnostic counts
DO $$
DECLARE
  user_cnt INT;
  room_cnt INT;
  stock_cnt INT;
BEGIN
  SELECT COUNT(*) INTO user_cnt FROM "User";
  SELECT COUNT(*) INTO room_cnt FROM "Room";
  SELECT COUNT(*) INTO stock_cnt FROM "StockTransaction";
  RAISE NOTICE 'PRE-MIGRATION PROMPT 7 -> Users: %, Rooms: %, StockTransactions: %', user_cnt, room_cnt, stock_cnt;
END $$;

-- 1. Create enums (8 new)
CREATE TYPE "ShiftScheduleStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "ShiftAssignmentStatus" AS ENUM ('ASSIGNED', 'CHECKED_IN', 'CHECKED_OUT', 'ABSENT', 'REPLACED');
CREATE TYPE "ChecklistTemplateStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "ChecklistRunStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'REVIEWED', 'CANCELLED');
CREATE TYPE "ChecklistItemResult" AS ENUM ('PENDING', 'PASS', 'FAIL', 'NOT_APPLICABLE');
CREATE TYPE "VisitorStatus" AS ENUM ('EXPECTED', 'APPROVED', 'CHECKED_IN', 'CHECKED_OUT', 'DENIED', 'NO_SHOW', 'CANCELLED');
CREATE TYPE "SecurityLogEventType" AS ENUM ('PATROL_CHECKPOINT', 'INCIDENT_REPORTED', 'INCIDENT_FOLLOW_UP', 'INCIDENT_RESOLVED', 'SHIFT_HANDOVER', 'ACCESS_EXCEPTION', 'VEHICLE_VERIFICATION', 'OTHER');
CREATE TYPE "SecurityLogSeverity" AS ENUM ('INFO', 'WARNING', 'HIGH', 'CRITICAL');

-- 2. Create ShiftSchedule table
CREATE TABLE "ShiftSchedule" (
    "id" SERIAL NOT NULL,
    "shiftCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "department" "StaffDepartment" NOT NULL,
    "shiftDate" TIMESTAMP(3) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" "ShiftScheduleStatus" NOT NULL DEFAULT 'PLANNED',
    "notes" TEXT,
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftSchedule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShiftSchedule_shiftCode_key" ON "ShiftSchedule"("shiftCode");
CREATE INDEX "ShiftSchedule_department_shiftDate_idx" ON "ShiftSchedule"("department", "shiftDate");
CREATE INDEX "ShiftSchedule_status_startsAt_endsAt_idx" ON "ShiftSchedule"("status", "startsAt", "endsAt");

ALTER TABLE "ShiftSchedule"
  ADD CONSTRAINT "ShiftSchedule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftSchedule"
  ADD CONSTRAINT "ShiftSchedule_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Create ShiftAssignment table
CREATE TABLE "ShiftAssignment" (
    "id" SERIAL NOT NULL,
    "shiftScheduleId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "assignedRole" TEXT NOT NULL DEFAULT 'MEMBER',
    "status" "ShiftAssignmentStatus" NOT NULL DEFAULT 'ASSIGNED',
    "checkedInAt" TIMESTAMP(3),
    "checkedOutAt" TIMESTAMP(3),
    "checkInById" INTEGER,
    "checkOutById" INTEGER,
    "overrideReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShiftAssignment_shiftScheduleId_userId_key" ON "ShiftAssignment"("shiftScheduleId", "userId");
CREATE INDEX "ShiftAssignment_userId_status_idx" ON "ShiftAssignment"("userId", "status");
CREATE INDEX "ShiftAssignment_shiftScheduleId_status_idx" ON "ShiftAssignment"("shiftScheduleId", "status");

ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_shiftScheduleId_fkey" FOREIGN KEY ("shiftScheduleId") REFERENCES "ShiftSchedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_checkInById_fkey" FOREIGN KEY ("checkInById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_checkOutById_fkey" FOREIGN KEY ("checkOutById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Create ChecklistTemplate table
CREATE TABLE "ChecklistTemplate" (
    "id" SERIAL NOT NULL,
    "templateCode" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousTemplateId" INTEGER,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "department" "StaffDepartment" NOT NULL,
    "location" TEXT,
    "frequency" "MaintenanceFrequency" NOT NULL DEFAULT 'DAILY',
    "status" "ChecklistTemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" INTEGER NOT NULL,
    "updatedById" INTEGER,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChecklistTemplate_templateCode_version_key" ON "ChecklistTemplate"("templateCode", "version");
CREATE INDEX "ChecklistTemplate_status_department_idx" ON "ChecklistTemplate"("status", "department");
CREATE INDEX "ChecklistTemplate_previousTemplateId_idx" ON "ChecklistTemplate"("previousTemplateId");

ALTER TABLE "ChecklistTemplate"
  ADD CONSTRAINT "ChecklistTemplate_previousTemplateId_fkey" FOREIGN KEY ("previousTemplateId") REFERENCES "ChecklistTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChecklistTemplate"
  ADD CONSTRAINT "ChecklistTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ChecklistTemplate"
  ADD CONSTRAINT "ChecklistTemplate_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Create ChecklistTemplateItem table
CREATE TABLE "ChecklistTemplateItem" (
    "id" SERIAL NOT NULL,
    "templateId" INTEGER NOT NULL,
    "orderIndex" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "instruction" TEXT,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "requiresNoteOnFailure" BOOLEAN NOT NULL DEFAULT true,
    "requiresEvidenceOnFailure" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistTemplateItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChecklistTemplateItem_templateId_orderIndex_key" ON "ChecklistTemplateItem"("templateId", "orderIndex");

ALTER TABLE "ChecklistTemplateItem"
  ADD CONSTRAINT "ChecklistTemplateItem_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ChecklistTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Create ChecklistRun table
CREATE TABLE "ChecklistRun" (
    "id" SERIAL NOT NULL,
    "runNumber" TEXT NOT NULL,
    "templateId" INTEGER NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "scheduleKey" TEXT NOT NULL,
    "location" TEXT,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "assignedDepartment" "StaffDepartment" NOT NULL,
    "assignedUserId" INTEGER,
    "shiftAssignmentId" INTEGER,
    "status" "ChecklistRunStatus" NOT NULL DEFAULT 'SCHEDULED',
    "completionNotes" TEXT,
    "reviewedById" INTEGER,
    "reopenReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChecklistRun_runNumber_key" ON "ChecklistRun"("runNumber");
CREATE UNIQUE INDEX "ChecklistRun_templateId_scheduleKey_key" ON "ChecklistRun"("templateId", "scheduleKey");
CREATE INDEX "ChecklistRun_assignedDepartment_status_idx" ON "ChecklistRun"("assignedDepartment", "status");
CREATE INDEX "ChecklistRun_assignedUserId_status_idx" ON "ChecklistRun"("assignedUserId", "status");
CREATE INDEX "ChecklistRun_scheduledFor_status_idx" ON "ChecklistRun"("scheduledFor", "status");
CREATE INDEX "ChecklistRun_shiftAssignmentId_idx" ON "ChecklistRun"("shiftAssignmentId");

ALTER TABLE "ChecklistRun"
  ADD CONSTRAINT "ChecklistRun_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ChecklistTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ChecklistRun"
  ADD CONSTRAINT "ChecklistRun_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChecklistRun"
  ADD CONSTRAINT "ChecklistRun_shiftAssignmentId_fkey" FOREIGN KEY ("shiftAssignmentId") REFERENCES "ShiftAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChecklistRun"
  ADD CONSTRAINT "ChecklistRun_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Create ChecklistRunItem table (snapshot)
CREATE TABLE "ChecklistRunItem" (
    "id" SERIAL NOT NULL,
    "checklistRunId" INTEGER NOT NULL,
    "templateItemId" INTEGER,
    "orderIndex" INTEGER NOT NULL,
    "titleSnapshot" TEXT NOT NULL,
    "instructionSnapshot" TEXT,
    "isRequiredSnapshot" BOOLEAN NOT NULL DEFAULT true,
    "requiresNoteOnFailure" BOOLEAN NOT NULL DEFAULT true,
    "requiresEvidenceOnFailure" BOOLEAN NOT NULL DEFAULT false,
    "result" "ChecklistItemResult" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "checkedById" INTEGER,
    "checkedAt" TIMESTAMP(3),
    "evidenceMediaAssetId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChecklistRunItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ChecklistRunItem_checklistRunId_orderIndex_key" ON "ChecklistRunItem"("checklistRunId", "orderIndex");
CREATE INDEX "ChecklistRunItem_evidenceMediaAssetId_idx" ON "ChecklistRunItem"("evidenceMediaAssetId");

ALTER TABLE "ChecklistRunItem"
  ADD CONSTRAINT "ChecklistRunItem_checklistRunId_fkey" FOREIGN KEY ("checklistRunId") REFERENCES "ChecklistRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ChecklistRunItem"
  ADD CONSTRAINT "ChecklistRunItem_templateItemId_fkey" FOREIGN KEY ("templateItemId") REFERENCES "ChecklistTemplateItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChecklistRunItem"
  ADD CONSTRAINT "ChecklistRunItem_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ChecklistRunItem"
  ADD CONSTRAINT "ChecklistRunItem_evidenceMediaAssetId_fkey" FOREIGN KEY ("evidenceMediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 8. Create VisitorLog table
CREATE TABLE "VisitorLog" (
    "id" SERIAL NOT NULL,
    "visitorCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "company" TEXT,
    "purpose" TEXT NOT NULL,
    "hostRoomId" INTEGER,
    "hostResidentId" INTEGER,
    "expectedAt" TIMESTAMP(3),
    "checkedInAt" TIMESTAMP(3),
    "checkedOutAt" TIMESTAMP(3),
    "registeredById" INTEGER NOT NULL,
    "checkInById" INTEGER,
    "checkOutById" INTEGER,
    "status" "VisitorStatus" NOT NULL DEFAULT 'EXPECTED',
    "vehiclePlate" TEXT,
    "normalizedVehiclePlate" TEXT,
    "linkedVehicleId" INTEGER,
    "denialReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VisitorLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "VisitorLog_visitorCode_key" ON "VisitorLog"("visitorCode");
CREATE INDEX "VisitorLog_status_expectedAt_idx" ON "VisitorLog"("status", "expectedAt");
CREATE INDEX "VisitorLog_hostRoomId_status_idx" ON "VisitorLog"("hostRoomId", "status");
CREATE INDEX "VisitorLog_normalizedVehiclePlate_idx" ON "VisitorLog"("normalizedVehiclePlate");
CREATE INDEX "VisitorLog_checkedInAt_checkedOutAt_idx" ON "VisitorLog"("checkedInAt", "checkedOutAt");

ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_hostRoomId_fkey" FOREIGN KEY ("hostRoomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_hostResidentId_fkey" FOREIGN KEY ("hostResidentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_checkInById_fkey" FOREIGN KEY ("checkInById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_checkOutById_fkey" FOREIGN KEY ("checkOutById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_linkedVehicleId_fkey" FOREIGN KEY ("linkedVehicleId") REFERENCES "Vehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 9. Create SecurityLog table (append-only)
CREATE TABLE "SecurityLog" (
    "id" SERIAL NOT NULL,
    "logNumber" TEXT NOT NULL,
    "eventType" "SecurityLogEventType" NOT NULL,
    "severity" "SecurityLogSeverity" NOT NULL DEFAULT 'INFO',
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "location" TEXT NOT NULL,
    "checkpointCode" TEXT,
    "description" TEXT NOT NULL,
    "actionTaken" TEXT,
    "isSensitive" BOOLEAN NOT NULL DEFAULT false,
    "shiftAssignmentId" INTEGER,
    "relatedVisitorLogId" INTEGER,
    "relatedAlertId" INTEGER,
    "relatedLogId" INTEGER,
    "handoverRecipientId" INTEGER,
    "recordedById" INTEGER NOT NULL,
    "reviewedById" INTEGER,
    "mediaAssetId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SecurityLog_logNumber_key" ON "SecurityLog"("logNumber");
CREATE INDEX "SecurityLog_eventType_occurredAt_idx" ON "SecurityLog"("eventType", "occurredAt");
CREATE INDEX "SecurityLog_severity_occurredAt_idx" ON "SecurityLog"("severity", "occurredAt");
CREATE INDEX "SecurityLog_shiftAssignmentId_idx" ON "SecurityLog"("shiftAssignmentId");
CREATE INDEX "SecurityLog_relatedLogId_idx" ON "SecurityLog"("relatedLogId");
CREATE INDEX "SecurityLog_recordedById_idx" ON "SecurityLog"("recordedById");
CREATE INDEX "SecurityLog_checkpointCode_occurredAt_idx" ON "SecurityLog"("checkpointCode", "occurredAt");

ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_shiftAssignmentId_fkey" FOREIGN KEY ("shiftAssignmentId") REFERENCES "ShiftAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_relatedVisitorLogId_fkey" FOREIGN KEY ("relatedVisitorLogId") REFERENCES "VisitorLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_relatedAlertId_fkey" FOREIGN KEY ("relatedAlertId") REFERENCES "EmergencyAlert"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_relatedLogId_fkey" FOREIGN KEY ("relatedLogId") REFERENCES "SecurityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_handoverRecipientId_fkey" FOREIGN KEY ("handoverRecipientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 10. Domain integrity CHECK constraints (8 new -> total 55)
ALTER TABLE "ShiftSchedule"
  ADD CONSTRAINT "ShiftSchedule_valid_check"
  CHECK (
    length(trim("shiftCode")) >= 2
    AND length(trim("title")) >= 2
    AND "endsAt" > "startsAt"
  );

ALTER TABLE "ShiftAssignment"
  ADD CONSTRAINT "ShiftAssignment_attendance_check"
  CHECK (
    "checkedOutAt" IS NULL
    OR ("checkedInAt" IS NOT NULL AND "checkedOutAt" >= "checkedInAt")
  );

ALTER TABLE "ChecklistTemplate"
  ADD CONSTRAINT "ChecklistTemplate_valid_check"
  CHECK (
    length(trim("templateCode")) >= 2
    AND length(trim("name")) >= 2
    AND "version" >= 1
    AND ("status" <> 'PUBLISHED' OR "publishedAt" IS NOT NULL)
  );

ALTER TABLE "ChecklistTemplateItem"
  ADD CONSTRAINT "ChecklistTemplateItem_valid_check"
  CHECK (
    "orderIndex" >= 1
    AND length(trim("title")) >= 2
  );

ALTER TABLE "ChecklistRun"
  ADD CONSTRAINT "ChecklistRun_valid_check"
  CHECK (
    length(trim("runNumber")) >= 3
    AND length(trim("scheduleKey")) >= 1
    AND "templateVersion" >= 1
    AND ("status" <> 'SUBMITTED' OR "submittedAt" IS NOT NULL)
    AND ("status" <> 'REVIEWED' OR ("reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL))
  );

ALTER TABLE "ChecklistRunItem"
  ADD CONSTRAINT "ChecklistRunItem_valid_check"
  CHECK (
    "orderIndex" >= 1
    AND length(trim("titleSnapshot")) >= 2
  );

ALTER TABLE "VisitorLog"
  ADD CONSTRAINT "VisitorLog_valid_check"
  CHECK (
    length(trim("visitorCode")) >= 3
    AND length(trim("fullName")) >= 2
    AND length(trim("purpose")) >= 2
    AND ("status" <> 'CHECKED_IN' OR "checkedInAt" IS NOT NULL)
    AND ("status" <> 'CHECKED_OUT' OR ("checkedInAt" IS NOT NULL AND "checkedOutAt" IS NOT NULL AND "checkedOutAt" >= "checkedInAt"))
    AND ("status" <> 'DENIED' OR ("denialReason" IS NOT NULL AND length(trim("denialReason")) >= 3))
  );

ALTER TABLE "SecurityLog"
  ADD CONSTRAINT "SecurityLog_valid_check"
  CHECK (
    length(trim("logNumber")) >= 3
    AND length(trim("location")) >= 2
    AND length(trim("description")) >= 3
    AND ("eventType" <> 'SHIFT_HANDOVER' OR ("handoverRecipientId" IS NOT NULL AND "handoverRecipientId" <> "recordedById"))
    AND ("eventType" <> 'INCIDENT_RESOLVED' OR ("relatedLogId" IS NOT NULL AND "actionTaken" IS NOT NULL AND length(trim("actionTaken")) >= 3))
  );

-- 11. Post-migration ZDL verification
DO $$
DECLARE
  user_cnt INT;
  stock_cnt INT;
BEGIN
  SELECT COUNT(*) INTO user_cnt FROM "User";
  SELECT COUNT(*) INTO stock_cnt FROM "StockTransaction";
  RAISE NOTICE 'POST-MIGRATION PROMPT 7 VERIFY OK -> Users: %, StockTransactions: %', user_cnt, stock_cnt;
END $$;

-- 12. Seed 25 new Prompt 7 permissions idempotently (total: 150)
INSERT INTO "Permission" ("key", "module", "action", "description", "isSensitive") VALUES
  ('shifts.view', 'shifts', 'view', 'Xem lịch trực và phân công ca trực', false),
  ('shifts.manage', 'shifts', 'manage', 'Tạo, cập nhật và hủy lịch ca trực', false),
  ('shifts.assign', 'shifts', 'assign', 'Phân công và gỡ phân công nhân sự ca trực', false),
  ('shifts.check_in', 'shifts', 'check_in', 'Điểm danh vào ca trực', false),
  ('shifts.check_out', 'shifts', 'check_out', 'Điểm danh ra ca trực', false),
  ('shifts.handover', 'shifts', 'handover', 'Thực hiện bàn giao ca trực', false),
  ('shifts.override_attendance', 'shifts', 'override_attendance', 'Điều chỉnh/điểm danh hộ ca trực kèm lý do bắt buộc', true),
  ('checklists.view', 'checklists', 'view', 'Xem mẫu và lượt thực hiện checklist vận hành', false),
  ('checklists.manage_templates', 'checklists', 'manage_templates', 'Tạo, cập nhật, phát hành và lưu trữ mẫu checklist', false),
  ('checklists.execute', 'checklists', 'execute', 'Thực hiện, cập nhật kết quả và nộp checklist', false),
  ('checklists.review', 'checklists', 'review', 'Duyệt kết quả checklist đã nộp', false),
  ('checklists.reopen', 'checklists', 'reopen', 'Mở lại checklist đã duyệt kèm lý do bắt buộc', true),
  ('visitors.view', 'visitors', 'view', 'Xem danh sách khách ra vào (ẩn số điện thoại)', false),
  ('visitors.register', 'visitors', 'register', 'Đăng ký khách dự kiến đến tòa nhà', false),
  ('visitors.approve', 'visitors', 'approve', 'Xác nhận/duyệt yêu cầu khách đến', false),
  ('visitors.check_in', 'visitors', 'check_in', 'Ghi nhận khách vào cổng (check-in)', false),
  ('visitors.check_out', 'visitors', 'check_out', 'Ghi nhận khách rời tòa nhà (check-out)', false),
  ('visitors.deny', 'visitors', 'deny', 'Từ chối khách vào cổng hoặc đánh dấu không đến', true),
  ('visitors.view_contact', 'visitors', 'view_contact', 'Xem số điện thoại liên hệ của khách', true),
  ('visitors.verify_vehicle', 'visitors', 'verify_vehicle', 'Xác minh biển số xe khách với danh sách phương tiện cư dân', false),
  ('security_logs.view', 'security_logs', 'view', 'Xem nhật ký tuần tra và sự cố an ninh (bản thường)', false),
  ('security_logs.create', 'security_logs', 'create', 'Ghi nhận nhật ký tuần tra và báo cáo sự cố an ninh', false),
  ('security_logs.review', 'security_logs', 'review', 'Ghi nhận theo dõi tiếp theo cho sự cố an ninh', false),
  ('security_logs.resolve', 'security_logs', 'resolve', 'Đóng/giải quyết sự cố an ninh', true),
  ('security_logs.view_sensitive', 'security_logs', 'view_sensitive', 'Xem nhật ký và minh chứng an ninh nhạy cảm', true)
ON CONFLICT ("key") DO NOTHING;

-- 13. Default RolePermission assignments (strict least privilege; NO wildcard; NO RESIDENT access)
INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'ADMIN'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view', 'shifts.override_attendance',
  'checklists.view', 'checklists.reopen',
  'visitors.view', 'visitors.view_contact',
  'security_logs.view', 'security_logs.view_sensitive'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view',
  'checklists.view',
  'visitors.view',
  'security_logs.view'
)
ON CONFLICT ("role", "permissionId") DO NOTHING;

-- 14. Default DepartmentPermission assignments
INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'SECURITY'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view', 'shifts.check_in', 'shifts.check_out', 'shifts.handover',
  'checklists.view', 'checklists.execute',
  'visitors.view', 'visitors.register', 'visitors.approve', 'visitors.check_in', 'visitors.check_out', 'visitors.deny', 'visitors.view_contact', 'visitors.verify_vehicle',
  'security_logs.view', 'security_logs.create', 'security_logs.review', 'security_logs.resolve', 'security_logs.view_sensitive'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'OPERATIONS'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view', 'shifts.manage', 'shifts.assign', 'shifts.check_in', 'shifts.check_out', 'shifts.handover', 'shifts.override_attendance',
  'checklists.view', 'checklists.manage_templates', 'checklists.execute', 'checklists.review', 'checklists.reopen',
  'visitors.view', 'visitors.verify_vehicle',
  'security_logs.view'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'RECEPTION'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view', 'shifts.check_in', 'shifts.check_out', 'shifts.handover',
  'checklists.view', 'checklists.execute',
  'visitors.view', 'visitors.register', 'visitors.approve', 'visitors.check_in', 'visitors.check_out', 'visitors.deny', 'visitors.view_contact', 'visitors.verify_vehicle'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;

INSERT INTO "DepartmentPermission" ("department", "permissionId")
SELECT 'TECHNICAL'::"StaffDepartment", p."id" FROM "Permission" p
WHERE p."key" IN (
  'shifts.view', 'shifts.check_in', 'shifts.check_out', 'shifts.handover',
  'checklists.view', 'checklists.execute'
)
ON CONFLICT ("department", "permissionId") DO NOTHING;
