-- =========================================================================
-- MIGRATION #7: SERVER-SIDE NOTIFICATION CENTER, AUDIENCE, READ STATE,
-- MEDIA CLEANUP LIFECYCLE & PERFORMANCE INDEXES (Prompt 8/10)
-- Additive & Zero-Data-Loss. Preserves all Prompt 2-7 data and IDs.
-- =========================================================================

-- 1. Create enums
CREATE TYPE "NotificationTargetScope" AS ENUM (
  'BUILDING',
  'ROOM',
  'DEPARTMENT',
  'ROLE',
  'USER',
  'MULTI',
  'UNRESOLVED_LEGACY'
);

CREATE TYPE "NotificationAudienceType" AS ENUM (
  'ROLE',
  'DEPARTMENT',
  'ROOM',
  'USER'
);

CREATE TYPE "NotificationPriority" AS ENUM (
  'LOW',
  'NORMAL',
  'HIGH',
  'URGENT'
);

CREATE TYPE "MediaCleanupStatus" AS ENUM (
  'AVAILABLE',
  'CLAIMED',
  'DELETE_FAILED',
  'PURGED'
);

-- 2. Alter Notification table (additive)
ALTER TABLE "Notification"
  ADD COLUMN "targetScope" "NotificationTargetScope" NOT NULL DEFAULT 'BUILDING',
  ADD COLUMN "targetDepartment" "StaffDepartment",
  ADD COLUMN "targetRole" "Role",
  ADD COLUMN "targetUserId" INTEGER,
  ADD COLUMN "priority" "NotificationPriority" NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN "entityType" TEXT,
  ADD COLUMN "entityId" TEXT,
  ADD COLUMN "targetPath" TEXT;

-- 3. Alter MediaAsset table (recoverable orphan cleanup state)
ALTER TABLE "MediaAsset"
  ADD COLUMN "cleanupStatus" "MediaCleanupStatus" NOT NULL DEFAULT 'AVAILABLE',
  ADD COLUMN "cleanupClaimedAt" TIMESTAMP(3),
  ADD COLUMN "cleanupClaimToken" TEXT,
  ADD COLUMN "cleanupAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "cleanupRetryAfter" TIMESTAMP(3),
  ADD COLUMN "cleanupLastError" TEXT;

-- 4. Create NotificationAudience table
CREATE TABLE "NotificationAudience" (
    "id" SERIAL NOT NULL,
    "notificationId" INTEGER NOT NULL,
    "audienceKey" TEXT NOT NULL,
    "targetType" "NotificationAudienceType" NOT NULL,
    "targetRole" "Role",
    "targetDepartment" "StaffDepartment",
    "targetRoomId" INTEGER,
    "targetUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationAudience_pkey" PRIMARY KEY ("id")
);

-- 5. Create NotificationRead table
CREATE TABLE "NotificationRead" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "notificationId" INTEGER,
    "activityKey" TEXT,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationRead_pkey" PRIMARY KEY ("id")
);

-- 6. Create indexes & unique constraints
CREATE INDEX "Notification_targetScope_targetDepartment_createdAt_idx"
  ON "Notification"("targetScope", "targetDepartment", "createdAt");
CREATE INDEX "Notification_targetScope_targetRole_createdAt_idx"
  ON "Notification"("targetScope", "targetRole", "createdAt");
CREATE INDEX "Notification_targetUserId_createdAt_idx"
  ON "Notification"("targetUserId", "createdAt");
CREATE INDEX "Notification_priority_createdAt_idx"
  ON "Notification"("priority", "createdAt");

CREATE UNIQUE INDEX "NotificationAudience_notificationId_audienceKey_key"
  ON "NotificationAudience"("notificationId", "audienceKey");
CREATE INDEX "NotificationAudience_notificationId_idx"
  ON "NotificationAudience"("notificationId");
CREATE INDEX "NotificationAudience_targetType_targetRole_idx"
  ON "NotificationAudience"("targetType", "targetRole");
CREATE INDEX "NotificationAudience_targetType_targetDepartment_idx"
  ON "NotificationAudience"("targetType", "targetDepartment");
CREATE INDEX "NotificationAudience_targetType_targetRoomId_idx"
  ON "NotificationAudience"("targetType", "targetRoomId");
CREATE INDEX "NotificationAudience_targetType_targetUserId_idx"
  ON "NotificationAudience"("targetType", "targetUserId");

CREATE UNIQUE INDEX "NotificationRead_userId_notificationId_key"
  ON "NotificationRead"("userId", "notificationId");
CREATE UNIQUE INDEX "NotificationRead_userId_activityKey_key"
  ON "NotificationRead"("userId", "activityKey");
CREATE INDEX "NotificationRead_userId_readAt_idx"
  ON "NotificationRead"("userId", "readAt");
CREATE INDEX "NotificationRead_notificationId_idx"
  ON "NotificationRead"("notificationId");

CREATE INDEX "MediaAsset_cleanupStatus_createdAt_idx"
  ON "MediaAsset"("cleanupStatus", "createdAt");
CREATE INDEX "MediaAsset_cleanupStatus_cleanupRetryAfter_idx"
  ON "MediaAsset"("cleanupStatus", "cleanupRetryAfter");

-- Performance & FK indexes
CREATE INDEX "Feedback_repliedById_idx" ON "Feedback"("repliedById");
CREATE INDEX "UtilityReading_photoMediaAssetId_idx" ON "UtilityReading"("photoMediaAssetId");
CREATE INDEX "SecurityLog_mediaAssetId_idx" ON "SecurityLog"("mediaAssetId");
CREATE INDEX "IdempotencyRecord_state_expiresAt_idx" ON "IdempotencyRecord"("state", "expiresAt");
CREATE INDEX "UserSession_revokedAt_idx" ON "UserSession"("revokedAt");

-- 7. Add foreign keys
ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_targetUserId_fkey"
  FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "NotificationAudience"
  ADD CONSTRAINT "NotificationAudience_notificationId_fkey"
  FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationAudience"
  ADD CONSTRAINT "NotificationAudience_targetRoomId_fkey"
  FOREIGN KEY ("targetRoomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationAudience"
  ADD CONSTRAINT "NotificationAudience_targetUserId_fkey"
  FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NotificationRead"
  ADD CONSTRAINT "NotificationRead_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationRead"
  ADD CONSTRAINT "NotificationRead_notificationId_fkey"
  FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. Legacy Notification backfill (zero data loss, fail-closed on unresolved)
-- 8a. Existing room-linked rows -> ROOM
UPDATE "Notification"
SET "targetScope" = 'ROOM'
WHERE "targetRoomId" IS NOT NULL;

-- 8b. Legacy 'TECHNICIAN' magic string -> DEPARTMENT + TECHNICAL
UPDATE "Notification"
SET "targetScope" = 'DEPARTMENT',
    "targetDepartment" = 'TECHNICAL'
WHERE "targetRoomId" IS NULL
  AND UPPER(TRIM(COALESCE("targetRoom", ''))) = 'TECHNICIAN';

-- 8c. Legacy 'INTERNAL_CONTRACTS' magic string -> MULTI (ADMIN, BQT, ACCOUNTING, OPERATIONS)
UPDATE "Notification"
SET "targetScope" = 'MULTI',
    "priority" = 'HIGH',
    "entityType" = COALESCE("entityType", 'Contract'),
    "targetPath" = COALESCE("targetPath", '/contracts')
WHERE "targetRoomId" IS NULL
  AND UPPER(TRIM(COALESCE("targetRoom", ''))) = 'INTERNAL_CONTRACTS';

INSERT INTO "NotificationAudience" ("notificationId", "audienceKey", "targetType", "targetRole", "targetDepartment")
SELECT n."id", 'ROLE:ADMIN', 'ROLE'::"NotificationAudienceType", 'ADMIN'::"Role", NULL::"StaffDepartment"
FROM "Notification" n
WHERE n."targetScope" = 'MULTI'
  AND UPPER(TRIM(COALESCE(n."targetRoom", ''))) = 'INTERNAL_CONTRACTS'
ON CONFLICT ("notificationId", "audienceKey") DO NOTHING;

INSERT INTO "NotificationAudience" ("notificationId", "audienceKey", "targetType", "targetRole", "targetDepartment")
SELECT n."id", 'ROLE:BQT', 'ROLE'::"NotificationAudienceType", 'BQT'::"Role", NULL::"StaffDepartment"
FROM "Notification" n
WHERE n."targetScope" = 'MULTI'
  AND UPPER(TRIM(COALESCE(n."targetRoom", ''))) = 'INTERNAL_CONTRACTS'
ON CONFLICT ("notificationId", "audienceKey") DO NOTHING;

INSERT INTO "NotificationAudience" ("notificationId", "audienceKey", "targetType", "targetRole", "targetDepartment")
SELECT n."id", 'DEPT:ACCOUNTING', 'DEPARTMENT'::"NotificationAudienceType", NULL::"Role", 'ACCOUNTING'::"StaffDepartment"
FROM "Notification" n
WHERE n."targetScope" = 'MULTI'
  AND UPPER(TRIM(COALESCE(n."targetRoom", ''))) = 'INTERNAL_CONTRACTS'
ON CONFLICT ("notificationId", "audienceKey") DO NOTHING;

INSERT INTO "NotificationAudience" ("notificationId", "audienceKey", "targetType", "targetRole", "targetDepartment")
SELECT n."id", 'DEPT:OPERATIONS', 'DEPARTMENT'::"NotificationAudienceType", NULL::"Role", 'OPERATIONS'::"StaffDepartment"
FROM "Notification" n
WHERE n."targetScope" = 'MULTI'
  AND UPPER(TRIM(COALESCE(n."targetRoom", ''))) = 'INTERNAL_CONTRACTS'
ON CONFLICT ("notificationId", "audienceKey") DO NOTHING;

-- 8d. Legacy roomNumber string without targetRoomId -> backfill Room.id & ROOM
UPDATE "Notification" n
SET "targetRoomId" = r."id",
    "targetScope" = 'ROOM'
FROM "Room" r
WHERE n."targetRoomId" IS NULL
  AND n."targetRoom" IS NOT NULL
  AND TRIM(n."targetRoom") <> ''
  AND n."targetScope" = 'BUILDING'
  AND UPPER(TRIM(n."targetRoom")) NOT IN ('TECHNICIAN', 'INTERNAL_CONTRACTS')
  AND LOWER(TRIM(n."targetRoom")) = LOWER(TRIM(r."roomNumber"));

-- 8e. Remaining non-null unresolved targetRoom strings -> UNRESOLVED_LEGACY (fail-closed)
UPDATE "Notification"
SET "targetScope" = 'UNRESOLVED_LEGACY'
WHERE "targetRoomId" IS NULL
  AND "targetRoom" IS NOT NULL
  AND TRIM("targetRoom") <> ''
  AND "targetScope" = 'BUILDING';

-- 9. Domain integrity CHECK constraints (4 new -> total 59)
ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_targetScope_valid_check"
  CHECK (
    ("targetScope" = 'BUILDING' AND "targetRoomId" IS NULL AND "targetDepartment" IS NULL AND "targetRole" IS NULL AND "targetUserId" IS NULL)
    OR ("targetScope" = 'ROOM' AND "targetRoomId" IS NOT NULL AND "targetDepartment" IS NULL AND "targetRole" IS NULL AND "targetUserId" IS NULL)
    OR ("targetScope" = 'DEPARTMENT' AND "targetDepartment" IS NOT NULL AND "targetRoomId" IS NULL AND "targetRole" IS NULL AND "targetUserId" IS NULL)
    OR ("targetScope" = 'ROLE' AND "targetRole" IS NOT NULL AND "targetRoomId" IS NULL AND "targetDepartment" IS NULL AND "targetUserId" IS NULL)
    OR ("targetScope" = 'USER' AND "targetUserId" IS NOT NULL AND "targetRoomId" IS NULL AND "targetDepartment" IS NULL AND "targetRole" IS NULL)
    OR ("targetScope" = 'MULTI' AND "targetRoomId" IS NULL AND "targetDepartment" IS NULL AND "targetRole" IS NULL AND "targetUserId" IS NULL)
    OR ("targetScope" = 'UNRESOLVED_LEGACY' AND "targetRoomId" IS NULL AND "targetDepartment" IS NULL AND "targetRole" IS NULL AND "targetUserId" IS NULL)
  );

ALTER TABLE "NotificationAudience"
  ADD CONSTRAINT "NotificationAudience_valid_check"
  CHECK (
    length(trim("audienceKey")) >= 3
    AND (
      ("targetType" = 'ROLE' AND "targetRole" IS NOT NULL AND "targetDepartment" IS NULL AND "targetRoomId" IS NULL AND "targetUserId" IS NULL)
      OR ("targetType" = 'DEPARTMENT' AND "targetDepartment" IS NOT NULL AND "targetRole" IS NULL AND "targetRoomId" IS NULL AND "targetUserId" IS NULL)
      OR ("targetType" = 'ROOM' AND "targetRoomId" IS NOT NULL AND "targetRole" IS NULL AND "targetDepartment" IS NULL AND "targetUserId" IS NULL)
      OR ("targetType" = 'USER' AND "targetUserId" IS NOT NULL AND "targetRole" IS NULL AND "targetDepartment" IS NULL AND "targetRoomId" IS NULL)
    )
  );

ALTER TABLE "NotificationRead"
  ADD CONSTRAINT "NotificationRead_exactly_one_target_check"
  CHECK (
    ("notificationId" IS NOT NULL AND "activityKey" IS NULL)
    OR (
      "notificationId" IS NULL
      AND "activityKey" IS NOT NULL
      AND length(trim("activityKey")) >= 3
      AND length(trim("activityKey")) <= 120
    )
  );

ALTER TABLE "MediaAsset"
  ADD CONSTRAINT "MediaAsset_cleanup_valid_check"
  CHECK (
    "cleanupAttempts" >= 0
    AND (
      "cleanupStatus" <> 'CLAIMED'
      OR ("cleanupClaimedAt" IS NOT NULL AND "cleanupClaimToken" IS NOT NULL)
    )
  );

-- 10. Post-migration verification notice
DO $$
DECLARE
  notif_total INT;
  notif_unresolved INT;
  notif_tech INT;
  notif_contracts INT;
  media_total INT;
BEGIN
  SELECT COUNT(*) INTO notif_total FROM "Notification";
  SELECT COUNT(*) INTO notif_unresolved FROM "Notification" WHERE "targetScope" = 'UNRESOLVED_LEGACY';
  SELECT COUNT(*) INTO notif_tech FROM "Notification" WHERE "targetScope" = 'DEPARTMENT' AND "targetDepartment" = 'TECHNICAL';
  SELECT COUNT(*) INTO notif_contracts FROM "Notification" WHERE "targetScope" = 'MULTI';
  SELECT COUNT(*) INTO media_total FROM "MediaAsset";
  RAISE NOTICE 'POST-MIGRATION PROMPT 8 OK -> Notifications: % (TECH dept: %, MULTI/contracts: %, UNRESOLVED_LEGACY: %), MediaAssets: %',
    notif_total, notif_tech, notif_contracts, notif_unresolved, media_total;
END $$;
