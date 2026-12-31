# KIẾN TRÚC DỮ LIỆU MIỀN & KẾ HOẠCH MIGRATION (DOMAIN MODEL & MIGRATION PLAN)

> **Trạng thái hiện tại (KM-ADMIN-02A / sau KM-ADMIN-01):** **18 migrations** (mới nhất: `20270106000000_km_admin_02a_department_document_rbac` — data-only, idempotent; không đổi schema, không đổi tên các migration `20270101`–`20270105`), **53 bảng** (+ `_prisma_migrations` = 54 base tables), **52 sequences**, **64 CHECK constraints**, **158 mã quyền**. Cấp quyền maker mặc định (`documents.view`, `documents.manage`, `media.upload_documents`) cho cả 5 phòng ban (`RECEPTION`, `TECHNICAL`, `SECURITY`, `ACCOUNTING`, `OPERATIONS`); thu hồi `documents.review`/`documents.publish`/`documents.withdraw` mặc định khỏi `STAFF/RECEPTION` (tập trung quản trị duyệt/phát hành/thu hồi qua `ADMIN` hoặc `UserPermissionOverride` có ràng buộc phạm vi phòng ban & Maker-Checker). *(Lưu ý quy ước timestamp: do các migration `20270101`–`20270105` mang mốc ngày tương lai, mọi migration tạo mới trước `2027-01-06` bắt buộc dùng tiền tố `>= 20270106000000_`.)*
>
> **Ranh giới kiến trúc dữ liệu (KM-ADMIN-01):** Hệ thống tách bạch nghiêm ngặt 3 miền dữ liệu:
> - **(A) Document Knowledge (`BuildingDocument`):** Nguồn tài liệu chính thức, nội quy, hướng dẫn đã được kiểm duyệt Maker-Checker (ứng viên duy nhất cho RAG Wave 2 trong tương lai khi `PUBLISHED` + `RESIDENTS` + còn hiệu lực UTC + khác `INTERNAL_SOP`).
> - **(B) Structured Operational Data:** Bảng nghiệp vụ (`Invoice`, `Ticket`, `Vehicle`, `WorkOrder`, `Contract`, `Asset`, `SecurityLog`...) — không đưa vào kho tài liệu RAG.
> - **(C) Resident Personal Information:** Thông tin định danh, liên hệ, hồ sơ cư dân/hộ gia đình — không lập chỉ mục tri thức công cộng.
>
> **Ảnh chụp lịch sử Prompt 10/10:** Đã hoàn tất **Prompt 2/10–10/10** — Migration #9 `20270102000000_seed_prompt09_report_permissions` và Migration #10 `20270103000000_prompt10_reporting_indexes_async_export_lease`, **53 bảng**, **52 sequences**, **62 CHECK constraints** (`ReportExportJob_attempts_valid_check`), **156 mã quyền**, 4 reporting indexes (`Payment_paidAt_idx`, `PaymentReversal_status_postedAt_idx`, `Invoice_workflowStatus_issuedAt_id_idx`, `Ticket_status_slaDueAt_roomId_idx`), và `ReportExportJob` lease/retry/snapshot columns. Đã kiểm chứng backup/restore drill trên PG 16.16 (xem [BACKUP_RESTORE_RUNBOOK.md](../operations/BACKUP_RESTORE_RUNBOOK.md)).
> **Database:** PostgreSQL 16 + Prisma ORM `5.14.0` (`backend/src/database/schema.prisma`)
> **Mục tiêu:** Thiết kế toàn bộ Domain Model cho 1 tòa chung cư quy mô vừa, đảm bảo toàn vẹn khóa ngoại, precision tài chính `Decimal(12,2)`, khả năng truy vết `AuditLog` và migration không mất dữ liệu.

---

## 1. Hiện Trạng Cơ Sở Dữ Liệu Baseline (`e1a47a4`)

### 1.1. Quy mô hiện tại
- **5 Enums:** `Role` (`ADMIN`, `BQL`, `TECHNICIAN`, `RESIDENT`), `TicketStatus` (`PENDING`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `CLOSED`), `InvoiceStatus` (`UNPAID`, `PARTIALLY_PAID`, `PAID`), `RoomStatus` (`VACANT`, `OCCUPIED`, `MAINTENANCE`), `PaymentMethod` (`VIETQR`, `BANK_TRANSFER`, `CASH`).
- **9 Models:** `Room`, `User`, `Ticket`, `Invoice`, `Payment`, `Feedback`, `Notification`, `MediaAsset`, `IdempotencyRecord`.
- **3 Migrations:**
  1. `0_init/migration.sql` — 5 enums, 7 bảng nền, 9 FKs.
  2. `20261023000000_add_media_asset/migration.sql` — bảng `MediaAsset`, 2 FKs.
  3. `20261209000000_hardening_security_idempotency_constraints/migration.sql` — thêm `User.isActive`, `User.tokenVersion`, `Feedback.repliedById`, `Notification.targetRoomId`, `IdempotencyRecord`, đổi `Payment.transactionCode` sang `@unique`, siết `MediaAsset.ticketId` thành `ON DELETE RESTRICT`, và thêm **10 PostgreSQL `CHECK` constraints**.

### 1.2. 10 SQL `CHECK` Constraints Hiện Có & Ràng Buộc CI
1. `Room_area_positive_check` (`area > 0`)
2. `Ticket_rating_range_check` (`rating IS NULL OR (rating >= 1 AND rating <= 5)`)
3. `Invoice_fees_non_negative_check` (`managementFee >= 0 AND parkingFee >= 0 AND waterFee >= 0 AND otherFee >= 0`)
4. `Invoice_total_matches_fees_check` (`totalAmount = managementFee + parkingFee + waterFee + otherFee`)
5. `Invoice_paid_bounds_check` (`paidAmount >= 0 AND paidAmount <= totalAmount`)
6. `Invoice_month_format_check` (`month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`)
7. `Payment_amount_positive_check` (`amount > 0`)
8. `MediaAsset_bytes_positive_check` (`bytes > 0`)
9. `MediaAsset_resourceType_check` (`resourceType IN ('image', 'video')`)
10. `MediaAsset_deliveryType_check` (`deliveryType IN ('upload', 'authenticated', 'private')`)

### 1.4. Cập nhật sau Migration #7 (`20261231000000_notification_read_media_hardening` — Prompt 8/10)
- **Quy mô thực tế:** **52 bảng**, **51 sequences**, **59 PostgreSQL `CHECK` constraints** (đồng bộ 100% với `.github/workflows/ci.yml` Step 11).
- **4 enum mới:** `NotificationTargetScope` (`BUILDING`, `ROOM`, `DEPARTMENT`, `ROLE`, `USER`, `MULTI`, `UNRESOLVED_LEGACY`), `NotificationAudienceType` (`ROLE`, `DEPARTMENT`, `ROOM`, `USER`), `NotificationPriority` (`LOW`, `NORMAL`, `HIGH`, `URGENT`), `MediaCleanupStatus` (`AVAILABLE`, `CLAIMED`, `DELETE_FAILED`, `PURGED`).
- **2 bảng mới (additive, zero-data-loss):** `NotificationAudience` (`@@unique([notificationId, audienceKey])`), `NotificationRead` (`@@unique([userId, notificationId])`, `@@unique([userId, activityKey])`).
- **Mở rộng `Notification` & `MediaAsset`:** `Notification.{targetScope, targetDepartment, targetRole, targetUserId, priority, entityType, entityId, targetPath}` kèm SQL backfill cho `'TECHNICIAN'` → `DEPARTMENT:TECHNICAL`, `'INTERNAL_CONTRACTS'` → `MULTI` (4 rows `NotificationAudience`), `roomNumber` → `targetRoomId`, và unresolved → `UNRESOLVED_LEGACY` (fail-closed); `MediaAsset.{cleanupStatus, cleanupClaimedAt, cleanupClaimToken, cleanupAttempts, cleanupRetryAfter, cleanupLastError}`.
- **5 index mới:** `Feedback_repliedById_idx`, `UtilityReading_photoMediaAssetId_idx`, `SecurityLog_mediaAssetId_idx`, `IdempotencyRecord_state_expiresAt_idx`, `UserSession_revokedAt_idx`.
- **4 CHECK constraints mới (nâng tổng 55 → 59):** `Notification_targetScope_valid_check`, `NotificationAudience_valid_check`, `NotificationRead_exactly_one_target_check`, `MediaAsset_cleanup_valid_check`.

### 1.3. Cập nhật sau Migration #2 (`20261226140000_unified_tickets_quotes_emergency` — Prompt 3/10)
- **Quy mô thực tế hiện tại:** **21 bảng**, **20 sequences**, **20 PostgreSQL `CHECK` constraints** (đồng bộ 100% với `.github/workflows/ci.yml` Step 11).
- **4 bảng mới (zero-data-loss, additive):** `TicketHistory`, `TicketQuote`, `TicketQuoteLine`, `EmergencyAlert`.
- **6 CHECK constraints mới (nâng tổng 14 → 20):**
  1. `TicketHistory_non_empty_check` (`length(btrim("eventType")) > 0 AND length(btrim("content")) > 0`)
  2. `TicketQuote_version_positive_check` (`version >= 1`)
  3. `TicketQuote_totalAmount_non_negative_check` (`totalAmount >= 0`)
  4. `TicketQuote_maker_checker_check` (`approvedById IS NULL OR approvedById <> createdById`)
  5. `TicketQuoteLine_amounts_valid_check` (`quantity > 0 AND unitPrice >= 0 AND lineTotal = ROUND(quantity * unitPrice, 2)`)
  6. `EmergencyAlert_false_alarm_note_check` (`status <> 'FALSE_ALARM' OR (resolutionNote IS NOT NULL AND length(btrim(resolutionNote)) >= 5)`)
- **Mở rộng `Ticket` không mất dữ liệu:** thêm `ticketType` (default `BUILDING_MAINTENANCE`), `priority` (default `MEDIUM`), `TicketStatus.CANCELLED`, `assignedById`, `slaDueAt`, `firstResponseAt`, `assignedAt`, `startedAt`, `completedAt`, `closedAt`, `cancelledAt`, `cancellationReason`, `lastActivityAt` (backfill từ `updatedAt`). Không tạo model song song `RepairRequest` hay `WorkOrderTask`.
- **Kiểm chứng Zero-Data-Loss trên PG 16:** Phiếu `CLOSED` cũ giữ nguyên trạng thái, tự nhận `BUILDING_MAINTENANCE` + `MEDIUM`, seed idempotent **71 mã quyền**, 6/6 CHECK constraint mới chặn đúng dữ liệu sai, Shadow DB `prisma migrate diff --exit-code` = 0.

### 1.8. Cập nhật sau Migration #8 (`20270101000000_prompt09_idempotency_lease_bqt_exports` — Prompt 9/10)
- **Quy mô thực tế hiện tại:** **53 bảng**, **52 sequences**, **61 PostgreSQL `CHECK` constraints** (đồng bộ 100% với `.github/workflows/ci.yml` Step 11).
- **Enum & giá trị mở rộng:** thêm `ReportExportJobStatus` (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `EXPIRED`) và `ExpenseVoucherStatus.PENDING_BQT_APPROVAL`.
- **1 bảng mới (additive, zero-data-loss):** `ReportExportJob` (lưu metadata + gzipped bytes có TTL `expiresAt`, `requestedById`, `rowCount`).
- **Mở rộng `IdempotencyRecord`:** thêm `leaseOwnerId`, `leaseExpiresAt`, `lastHeartbeatAt` cùng index `IdempotencyRecord_state_leaseExpiresAt_idx`.
- **2 CHECK constraints mới (nâng tổng 59 → 61):** `IdempotencyRecord_state_valid_check`, `ReportExportJob_rowCount_nonneg_check`.
- **Migration #9 (data-only, idempotent):** `20270102000000_seed_prompt09_report_permissions` nạp 6 mã quyền báo cáo/xuất chi tiết (`reports.{financial,operations,security}.{view,export}`) vào `Permission`, `RolePermission` và `DepartmentPermission` (không đổi số bảng/sequence/CHECK).

> **Cảnh báo coupling CI:** `.github/workflows/ci.yml` Step 11 (`Run PL/pgSQL ACL Assertions`) kiểm soát chính xác **53 bảng**, **52 sequences**, **61 CHECK constraints**; `AuditLog`, `StockTransaction` và `SecurityLog` cấm **`UPDATE`/`DELETE`/`TRUNCATE`** trên `test_app_user` (dọn fixture test cô lập bằng `test_cleanup_user`). **Mọi migration tiếp theo thêm bảng, sequence hoặc đổi/thêm CHECK constraint BẮT BUỘC phải cập nhật đồng thời `.github/workflows/ci.yml` Step 11.**

### 1.4. Cập nhật sau Migration #3 (`20261227000000_billing_core_finance_utility` — Prompt 4/10)
- **Quy mô sau Prompt 4:** **30 bảng**, **29 sequences**, **31 PostgreSQL `CHECK` constraints** (14 enum mới, 9 bảng mới additive zero-data-loss).
- **9 bảng mới:** `InvoiceLineItem`, `FeeTariff`, `UtilityMeter`, `UtilityReading`, `PaymentReversal`, `InvoiceAdjustment`, `ExpenseVoucher`, `Budget`, `AccountingPeriod`.
- **Mở rộng `Invoice` / `Payment` / `BuildingConfig`:** thêm `electricFee`, `repairFee`, `adjustmentTotal`, `invoiceKind` (`MONTHLY`/`REPAIR`), `workflowStatus` (`DRAFT`/`PENDING_APPROVAL`/`ISSUED`/`VOIDED`), `billingCycleKey` (`room_<roomId>_<month>` `@unique` cho `MONTHLY`), `sourceQuoteId` (`@unique` cho `REPAIR`); `Payment` thêm `recordedById`, `recordedAt`, `idempotencyKey`; `BuildingConfig` thêm `allowPartialPayment`, `allowBillingNonOccupiedRooms` và các ngưỡng `invoiceBqtAbove`/`adjustmentBqtAbove`/`reversalBqtAbove`.
- **11 CHECK constraints mới (cùng 2 constraint `Invoice_fees_non_negative_check` & `Invoice_total_matches_fees_check` được cập nhật):** `Invoice_kind_source_key_check`, `Invoice_total_non_negative_check`, `Invoice_maker_checker_check`, `InvoiceLineItem_amounts_valid_check`, `FeeTariff_valid_check`, `UtilityReading_valid_check`, `PaymentReversal_valid_check`, `InvoiceAdjustment_valid_check`, `ExpenseVoucher_valid_check`, `Budget_valid_check`, `AccountingPeriod_format_check`.
- **Zero-Data-Loss:** Giữ nguyên `Invoice.otherFee` lịch sử (không tự chuyển thành `electricFee`), backfill `InvoiceLineItem` (`LEGACY_MIGRATION`), kèm CLI read-only đặt trong `backend/scripts/maintenance/`: `backend/scripts/maintenance/reconcile-legacy-other-fee.ts`.

### 1.5. Cập nhật sau Migration #4 (`20261228000000_apartments_households_vehicles_documents` — Prompt 5/10)
- **Quy mô sau Prompt 5:** **33 bảng**, **32 sequences**, **37 PostgreSQL `CHECK` constraints** (9 enum mới, 3 bảng mới additive zero-data-loss, 14 permissions mới → **104**).
- **3 bảng mới:** `HouseholdMember` (`activeLinkedUserKey @unique`), `Vehicle` (`activeNormalizedPlate @unique` cho phép đăng ký lại sau `REJECTED`/`REVOKED`), `BuildingDocument` (`previousVersionId` self-relation versioning, `mediaAssetId` PDF `raw`/ảnh `authenticated`).
- **Mở rộng `Room` & `MediaAsset`:** `Room` thêm `type` (`RoomType`), `isArchived`, `archivedAt`, `archivedById`, `archiveReason`; mở rộng `MediaAsset_resourceType_check` thành `IN ('image', 'video', 'raw')`.
- **6 CHECK constraints mới (tổng 31 → 37):** đảm bảo ràng buộc lưu trữ mềm, khóa biển số/liên kết tài khoản active và tính hợp lệ dữ liệu tài liệu tòa nhà.

### 1.6. Cập nhật sau Migration #5 (`20261229000000_assets_maintenance_inventory_vendors_contracts` — Prompt 6/10)
- **Quy mô sau Prompt 6:** **42 bảng**, **41 sequences**, **47 PostgreSQL `CHECK` constraints** (14 enum mới, 9 bảng mới additive zero-data-loss, 21 permissions mới → **125**).
- **9 bảng mới:** `Vendor`, `Asset`, `PreventiveMaintenancePlan`, `WorkOrder` (Option B — mô hình riêng tách khỏi `Ticket`, không tạo `RESIDENT` giả), `PreventiveMaintenanceRun` (`@@unique([planId, scheduledFor])`, `workOrderId @unique`), `InventoryItem` (`Decimal(12,3)`), `StockTransaction` (sổ cái bất biến, `idempotencyKey @unique`, **hardened ở Prompt 7 Phase 0A**: `REVOKE UPDATE, DELETE, TRUNCATE` trên `test_app_user`), `Contract` (Maker-Checker), `ContractExpiryReminder` (`@@unique([contractId, reminderType])`, `recipientScope = 'INTERNAL_CONTRACTS'`).

### 1.7. Cập nhật sau Migration #6 (`20261230000000_operations_shifts_checklists_visitors_security` — Prompt 7/10)
- **Quy mô thực tế hiện tại:** **50 bảng**, **49 sequences**, **55 PostgreSQL `CHECK` constraints** (8 enum mới, 8 bảng mới additive zero-data-loss, 25 permissions mới → **150**).
- **8 bảng mới:** `ShiftSchedule`, `ShiftAssignment`, `ChecklistTemplate` (versioning `@@unique([templateCode, version])`), `ChecklistTemplateItem`, `ChecklistRun` (`@@unique([templateId, scheduleKey])`), `ChecklistRunItem` (snapshot mục kiểm tra), `VisitorLog` (không lưu CCCD/ảnh giấy tờ; đối chiếu `Vehicle` qua `normalizeLicensePlate()`), `SecurityLog` (append-only, `REVOKE UPDATE, DELETE, TRUNCATE` trên `test_app_user`, chuỗi `INCIDENT_REPORTED → INCIDENT_FOLLOW_UP → INCIDENT_RESOLVED`).
- **8 CHECK constraints mới (tổng 47 → 55):** `ShiftSchedule_valid_check`, `ShiftAssignment_attendance_check`, `ChecklistTemplate_valid_check`, `ChecklistTemplateItem_valid_check`, `ChecklistRun_valid_check`, `ChecklistRunItem_valid_check`, `VisitorLog_valid_check`, `SecurityLog_valid_check`.
- **Chính sách quyền riêng tư & lưu trữ VisitorLog:** Không lưu số CCCD/hộ chiếu hay ảnh giấy tờ tùy thân; `phone` bị che khi thiếu `visitors.view_contact`; không hard-delete lịch sử check-in/check-out.

---

## 2. Sơ Đồ Quan Hệ Thực Thể Mục Tiêu (Tổng Quan)

```mermaid
erDiagram
    BuildingConfig ||--o{ FeeTariff : configures
    Room ||--o{ User : houses
    Room ||--o{ HouseholdMember : has
    Room ||--o{ Vehicle : registers
    Room ||--o{ VisitorLog : welcomes
    Room ||--o{ UtilityMeter : installs
    Room ||--o{ Ticket : reports
    Room ||--o{ EmergencyAlert : locates
    Room ||--o{ Invoice : billed

    User ||--o| StaffProfile : extends
    User ||--o{ UserSession : authenticates
    User ||--o{ UserPermissionOverride : overrides
    Permission ||--o{ UserPermissionOverride : grants_or_revokes
    Permission ||--o{ RolePermission : assigned_to_role
    Permission ||--o{ DepartmentPermission : assigned_to_dept

    Ticket ||--o{ TicketHistory : logs
    Ticket ||--o{ TicketQuote : quotes
    Ticket ||--o{ MediaAsset : attaches
    Ticket ||--o{ StockTransaction : consumes
    Ticket ||--o| InvoiceLineItem : billed_as

    Asset ||--o{ Ticket : linked_workorder
    Asset ||--o{ PreventiveMaintenancePlan : schedules
    PreventiveMaintenancePlan ||--o{ PreventiveMaintenanceRun : executes
    InventoryItem ||--o{ StockTransaction : tracks

    Vendor ||--o{ Contract : signs
    Vendor ||--o{ ExpenseVoucher : paid_via
    Contract ||--o{ ExpenseVoucher : references
    Budget ||--o{ ExpenseVoucher : allocates

    UtilityMeter ||--o{ UtilityReading : records
    Invoice ||--o{ InvoiceLineItem : contains
    Invoice ||--o{ Payment : settles
    Payment ||--o{ PaymentReversal : reverses

    Notification ||--o{ NotificationRead : read_by
    User ||--o{ NotificationRead : reads
    User ||--o{ AuditLog : performs
```

---

## 3. Đặc Tả Chi Tiết Từng Domain Model Mục Tiêu

> Quy ước chung:
> - Toàn bộ số tiền dùng `Decimal(12, 2)` (tuyệt đối không dùng `Float`).
> - Mọi bảng nghiệp vụ có `createdAt`, `updatedAt`; các bảng chứng từ/giao dịch tài chính, `AuditLog`, `EmergencyAlert`, `TicketHistory` là **bất biến / không xóa cứng (archive hoặc reversal)**.

### 3.1. Nhóm Identity, RBAC, Session & Audit

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa | Tương thích ngược |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`User`** *(mở rộng)* | Tài khoản cá nhân duy nhất | `id`, `username`, `password`, `fullName`, `phone`, `email`, `role` (`ADMIN/STAFF/RESIDENT/BQT`), `department` (`StaffDepartment?`), `roomId?`, `isApproved`, `isActive`, `mustChangePassword`, `tokenVersion`, `lastLoginAt?` | `room?`, `staffProfile?`, `sessions[]`, `permissionOverrides[]` | Unique: `username`, `email`; Index: `[role, department, isActive]`, `[role, isApproved]`, `[roomId]`, `[phone]` | Không xóa cứng nếu có lịch sử; chỉ vô hiệu hóa (`isActive=false`, `tokenVersion++`). Ghi `AuditLog` mọi thay đổi role/dept/status/MK | Bảo toàn 100% `id`, `password`, `roomId`, 6 FKs cũ |
| **`StaffProfile`** *(Prompt 2)* | Hồ sơ nhân sự Ban quản lý | `id`, `userId`, `employeeCode?`, `jobTitle?`, `internalPhone?`, `joinedAt?`, `note?` | `user` (1-1, `RESTRICT` — giữ nguyên hồ sơ khi vô hiệu hóa tài khoản) | Unique: `userId`, `employeeCode` | Archive theo `User.isActive` (không tự động xóa khi khóa tài khoản) | Tạo mới cho nhân sự |
| **`Permission`** *(Prompt 2)* | Danh mục quyền chuẩn | `id`, `key`, `module`, `action`, `description`, `isSensitive` | `rolePerms[]`, `deptPerms[]`, `userOverrides[]` | Unique: `key`; Index: `[module]` | Seeded bằng migration/script idempotent; không xóa khi đang tham chiếu | Mới |
| **`RolePermission`** *(Prompt 2)* | Quyền mặc định theo `Role` | `id`, `role`, `permissionId` | `permission` (`CASCADE`) | Unique: `[role, permissionId]`; Index: `[role]` | Ghi `AuditLog` nếu chỉnh sửa | Mới |
| **`DepartmentPermission`** *(Prompt 2)* | Quyền mặc định theo `StaffDepartment` | `id`, `department`, `permissionId` | `permission` (`CASCADE`) | Unique: `[department, permissionId]`; Index: `[department]` | Ghi `AuditLog` nếu chỉnh sửa | Mới |
| **`UserPermissionOverride`** *(Prompt 2)* | Cấp/thu hồi quyền cá nhân | `id`, `userId`, `permissionId`, `effect` (`GRANT`/`REVOKE`), `reason`, `grantedById?`, `expiresAt?` | `user`, `permission`, `grantedBy?` | Unique: `[userId, permissionId, effect]`; Index: `[userId, expiresAt]` | Ghi `AuditLog` bắt buộc; `REVOKE` luôn thắng `GRANT`; hết hạn tự bỏ qua | Mới |
| **`UserSession`** *(Prompt 2)* | Phiên đăng nhập theo thiết bị | `id`, `sessionId` (UUID `sid` trong JWT), `userId`, `tokenHash` (SHA-256, không lưu JWT thô), `userAgent?`, `ipAddress?`, `lastActiveAt`, `expiresAt`, `revokedAt?`, `revokeReason?`, `createdAt` | `user` (`CASCADE`) | Unique: `sessionId`, `tokenHash`; Index: `[userId, revokedAt]`, `[expiresAt]` | Liên kết chặt JWT `sid` ↔ `UserSession`; cho phép thu hồi từng thiết bị | Song song `tokenVersion` |
| **`AuditLog`** *(Prompt 2)* | Nhật ký kiểm toán bất biến | `id`, `actorUserId?`, `actorRole?`, `actorDepartment?`, `action`, `entityType`, `entityId?`, `severity` (`INFO`/`WARNING`/`CRITICAL`), `beforeData?` (Json), `afterData?` (Json), `reason?`, `requestId?`, `ipAddress?`, `userAgent?`, `createdAt` | `actorUser?` (`SET NULL`) | Index: `[entityType, entityId]`, `[actorUserId, createdAt]`, `[action, createdAt]`, `[createdAt]` | **Append-only + Redaction** (lọc password, hash, JWT, secret, OTP trước khi ghi). Cấm `UPDATE`/`DELETE`/`TRUNCATE` trên app DB role | Mới |

### 3.2. Nhóm Cấu hình Tòa nhà, Căn hộ, Cư dân, Phương tiện, Khách & Tài liệu

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa | Tương thích ngược |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`BuildingConfig`** *(mới)* | Cấu hình duy nhất 1 tòa nhà | `id` (singleton `=1`), `name`, `address`, `logoUrl?`, `workingHours?`, `contactPhone?`, `contactEmail?`, `emergencyHotlines` (Json), `bankId?`, `bankAccountNo?`, `bankAccountName?`, `allowPartialPayment` (`false`), `expenseApprovalThreshold` (`Decimal`), `requireBqtApprovalThreshold?` (`Decimal?`), `defaultSlaHours` (Json), `updatedById?` | `updatedBy?` | CHECK `id = 1` | Cập nhật ghi `AuditLog` (`CRITICAL` nếu đổi ngân hàng/ngưỡng duyệt) | Thay fallback `vietqr` hardcode |
| **`Room`** *(mở rộng nhẹ)* | Căn hộ tòa nhà | Giữ `id`, `roomNumber`, `floor`, `area`, `status`; thêm `roomType?`, `bedrooms?`, `archivedAt?`, `note?` | Giữ nguyên + `householdMembers[]`, `vehicles[]`, `visitorLogs[]`, `utilityMeters[]`, `emergencyAlerts[]` | Unique: `roomNumber`; Index: `[floor, status]`; CHECK `area > 0` | Không xóa cứng nếu có hóa đơn/ticket; archive mềm | Giữ nguyên 100% dữ liệu cũ |
| **`HouseholdMember`** *(mới)* | Thành viên hộ / khách thuê | `id`, `roomId`, `userId?`, `fullName`, `relationship` (`OWNER`/`FAMILY`/`TENANT`), `phone?`, `idCardLast4?`, `moveInDate`, `moveOutDate?`, `isActive`, `createdById`, `updatedById?` | `room` (`RESTRICT`), `user?` (`SET NULL`) | Index: `[roomId, isActive]` | Theo dõi chuyển đến/đi; không lưu số CCCD thô toàn phần nếu không mã hóa | Bổ sung không phá `User.roomId` |
| **`Vehicle`** *(mới)* | Phương tiện & gửi xe | `id`, `roomId`, `ownerUserId?`, `plateNumber`, `vehicleType` (`CAR`/`MOTORBIKE`/`BICYCLE`/`EV_BIKE`), `brandModel?`, `cardCode?`, `status` (`PENDING`/`APPROVED`/`REJECTED`/`ARCHIVED`), `approvedById?`, `approvedAt?`, `archivedAt?` | `room`, `owner?`, `approvedBy?` | Unique: `plateNumber` (active partial unique index); Index: `[roomId, status]`, `[cardCode]` | Archive thay vì xóa cứng; gắn tính phí gửi xe định kỳ | Mới |
| **`VisitorLog`** *(mới)* | Khách ra vào | `id`, `roomId?`, `hostUserId?`, `visitorName`, `phone?`, `idDocMasked?`, `purpose`, `checkInAt`, `checkOutAt?`, `verifiedById`, `note?` | `room?`, `host?`, `verifiedBy` | Index: `[checkInAt]`, `[roomId, checkInAt]` | Lưu lịch sử an ninh; không xóa cứng | Mới |
| **`BuildingDocument`** *(mới)* | Tài liệu / nội quy tòa nhà | `id`, `title`, `category` (`RULES`/`TARIFF`/`FORM`/`REPORT`/`OTHER`), `fileUrl`, `isPublicToResidents`, `version`, `uploadedById`, `archivedAt?` | `uploadedBy` | Index: `[category, isPublicToResidents]` | Archive phiên bản cũ | Mới |

### 3.3. Nhóm Ticket Thống Nhất, Sửa Chữa Có Phí & Work Order

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa | Tương thích ngược |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`Ticket`** *(mở rộng)* | Module thống nhất Loại A (`BUILDING_MAINTENANCE`), Loại B (`PAID_REPAIR`) & Work Order nội bộ (`INTERNAL_WORK_ORDER`) | Giữ toàn bộ cột cũ; thêm: `ticketType` (default `BUILDING_MAINTENANCE`), `priority` (`LOW`/`MEDIUM`/`HIGH`/`URGENT`, default `MEDIUM`), `assignedById?`, `assetId?`, `slaDueAt?`, `firstResponseAt?`, `assignedAt?`, `startedAt?`, `completedAt?`, `closedAt?`, `cancelledAt?`, `cancellationReason?`, `pmRunId?` | Giữ nguyên + `history[]`, `quotes[]`, `asset?`, `stockTransactions[]`, `invoiceLineItems[]` | Index cũ + `[ticketType, status]`, `[priority, slaDueAt]`, `[assetId]` | Bổ sung `PENDING_QUOTE`, `QUOTED`, `QUOTE_APPROVED`, `QUOTE_REJECTED`, `CANCELLED` vào `TicketStatus`; không xóa cứng | Ticket cũ mặc định `BUILDING_MAINTENANCE` + `MEDIUM` |
| **`TicketHistory`** *(mới)* | Timeline chuyển trạng thái & ghi chú | `id`, `ticketId`, `actorUserId?`, `eventType` (`STATUS_CHANGE`/`ASSIGN`/`NOTE`/`QUOTE`/`MEDIA`/`MATERIAL`/`RATING`), `fromStatus?`, `toStatus?`, `content`, `isInternal`, `createdAt` | `ticket` (`CASCADE`), `actor?` (`SET NULL`) | Index: `[ticketId, createdAt]` | Append-only | Backfill 1 bản ghi `CREATED` cho ticket cũ |
| **`TicketQuote`** *(mới)* | Báo giá sửa chữa có phí (Loại B) | `id`, `ticketId`, `version`, `items` (Json: mô tả, sl, đơn giá), `laborFee` (`Decimal`), `materialCost` (`Decimal`), `totalAmount` (`Decimal`), `validUntil`, `status` (`DRAFT`/`PENDING_APPROVAL`/`QUOTED`/`APPROVED`/`REJECTED`/`EXPIRED`), `createdById`, `approvedById?`, `residentRespondedById?`, `residentRespondedAt?`, `residentNote?` | `ticket` (`RESTRICT`), `createdBy`, `approvedBy?`, `respondedBy?` | Unique: `[ticketId, version]`; Index: `[status, validUntil]`; CHECK `totalAmount = laborFee + materialCost AND totalAmount >= 0` | **Bắt buộc `APPROVED` từ cư dân mới cho bắt đầu sửa & tạo `InvoiceLineItem`!** | Mới |

### 3.4. Nhóm Cảnh Báo Khẩn Cấp (Độc Lập Với Ticket)

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa | Tương thích ngược |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`EmergencyAlert`** *(mới)* | Nút **SOS** & **Báo cháy** | `id`, `type` (`SOS`/`FIRE_ALARM`), `status` (`ACTIVE`/`ACKNOWLEDGED`/`RESPONDING`/`RESOLVED`/`FALSE_ALARM`), `triggeredById`, `roomId?`, `locationNote?`, `message?`, `acknowledgedById?`, `acknowledgedAt?`, `respondingAt?`, `resolvedById?`, `resolvedAt?`, `resolutionNote?`, `createdAt`, `updatedAt` | `triggeredBy`, `room?`, `acknowledgedBy?`, `resolvedBy?` | Index: `[status, type, createdAt]`, `[roomId]`, `[triggeredById]` | **Không bao giờ xóa.** Mọi chuyển trạng thái ghi `AuditLog` mức `CRITICAL`. **Disclaimer:** không tích hợp phần cứng PCCC/114 | Mới (tách khỏi Ticket) |

### 3.5. Nhóm Tài Sản, Bảo Trì Định Kỳ, Kho Vật Tư, Nhà Cung Cấp & Hợp Đồng

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`Asset`** *(mới)* | Thiết bị & tài sản tòa nhà | `id`, `assetCode`, `name`, `category`, `location`, `manufacturer?`, `model?`, `serialNo?`, `purchaseDate?`, `warrantyUntil?`, `status` (`ACTIVE`/`MAINTENANCE`/`OUT_OF_SERVICE`/`RETIRED`), `vendorId?`, `note?`, `archivedAt?` | `vendor?`, `tickets[]`, `pmPlans[]` | Unique: `assetCode`; Index: `[category, status]` | Archive (`RETIRED`) |
| **`PreventiveMaintenancePlan`** *(mới)* | Lịch bảo trì định kỳ | `id`, `assetId`, `title`, `frequencyDays`, `checklistItems` (Json), `nextDueAt`, `assignedDept`, `defaultTechId?`, `isActive`, `createdById` | `asset`, `runs[]` | Index: `[isActive, nextDueAt]` | Tạm dừng (`isActive=false`) |
| **`PreventiveMaintenanceRun`** *(mới)* | Nhật ký lần thực hiện bảo trì | `id`, `planId`, `executedById`, `scheduledFor`, `completedAt?`, `status` (`SCHEDULED`/`IN_PROGRESS`/`PASSED`/`ISSUE_FOUND`/`SKIPPED`), `checklistResults` (Json), `note?`, `generatedTicketId?` | `plan`, `executedBy` | Index: `[planId, scheduledFor]`, `[status]` | Không xóa cứng |
| **`InventoryItem`** *(mới)* | Danh mục vật tư & tồn kho | `id`, `sku`, `name`, `unit`, `quantityOnHand` (`Decimal(12,2)`), `minThreshold` (`Decimal(12,2)`), `unitCost` (`Decimal(12,2)`), `location?`, `isActive` | `transactions[]` | Unique: `sku`; CHECK `quantityOnHand >= 0 AND minThreshold >= 0` | Archive (`isActive=false`) |
| **`StockTransaction`** *(mới)* | Phiếu nhập / xuất / điều chỉnh kho | `id`, `itemId`, `type` (`IN`/`OUT`/`ADJUST`), `quantity` (`Decimal(12,2)`), `unitCost?`, `ticketId?`, `vendorId?`, `reason?`, `performedById`, `approvedById?`, `createdAt` | `item`, `ticket?`, `vendor?`, `performedBy` | Index: `[itemId, createdAt]`, `[ticketId]`; CHECK `quantity > 0` | Append-only (điều chỉnh bằng giao dịch bù) |
| **`Vendor`** *(mới)* | Nhà cung cấp dịch vụ | `id`, `name`, `taxCode?`, `contactName?`, `phone?`, `email?`, `serviceCategory`, `bankInfo?`, `rating?`, `isActive` | `contracts[]`, `expenses[]`, `assets[]` | Index: `[serviceCategory, isActive]` | Archive (`isActive=false`) |
| **`Contract`** *(mới)* | Hợp đồng dịch vụ & bảo trì | `id`, `vendorId`, `contractCode`, `title`, `startDate`, `endDate`, `value` (`Decimal(12,2)`), `paymentCycle?`, `status` (`DRAFT`/`ACTIVE`/`EXPIRING`/`EXPIRED`/`TERMINATED`), `documentUrl?`, `managedById`, `approvedById?` | `vendor`, `expenses[]` | Unique: `contractCode`; Index: `[status, endDate]` | Không xóa cứng |

### 3.6. Nhóm Vận Hành, Ca Trực & Nhật Ký An Ninh

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ShiftSchedule`** *(mới)* | Ca trực các bộ phận | `id`, `userId`, `department`, `shiftDate`, `shiftType` (`MORNING`/`AFTERNOON`/`NIGHT`/`FULL_DAY`), `status` (`SCHEDULED`/`CHECKED_IN`/`COMPLETED`/`ABSENT`), `handoverNote?`, `createdById` | `user` | Unique: `[userId, shiftDate, shiftType]`; Index: `[department, shiftDate]` | Ghi `AuditLog` khi đổi ca |
| **`ChecklistTemplate`** *(mới)* | Mẫu checklist vệ sinh / vận hành / tuần tra | `id`, `name`, `department`, `items` (Json), `frequency`, `isActive`, `createdById` | `runs[]` | Index: `[department, isActive]` | Archive |
| **`ChecklistRun`** *(mới)* | Kết quả thực hiện checklist | `id`, `templateId`, `areaName?`, `executedById`, `startedAt`, `completedAt?`, `results` (Json), `status` (`IN_PROGRESS`/`COMPLETED`/`ISSUE_REPORTED`), `note?` | `template`, `executedBy` | Index: `[templateId, completedAt]` | Không xóa cứng |
| **`SecurityLog`** *(mới)* | Nhật ký an ninh & tuần tra | `id`, `logType` (`PATROL`/`INCIDENT`/`HANDOVER`), `location`, `severity` (`INFO`/`LOW`/`MEDIUM`/`HIGH`), `description`, `mediaUrl?`, `recordedById`, `relatedAlertId?`, `createdAt` | `recordedBy`, `relatedAlert?` | Index: `[logType, createdAt]`, `[severity]` | Append-only |

### 3.7. Nhóm Chỉ Số Điện Nước, Biểu Phí & Tài Chính Nội Bộ

| Model | Mục đích | Thuộc tính chính | Quan hệ | Unique / Index | Lifecycle / Audit / Xóa |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`FeeTariff`** *(mới)* | Biểu phí có hiệu lực theo thời gian | `id`, `feeType` (`MANAGEMENT`/`PARKING_CAR`/`PARKING_BIKE`/`PARKING_EV`/`ELECTRIC`/`WATER`/`OTHER`), `name`, `unitPrice` (`Decimal(12,2)`), `tierConfig?` (Json), `unit`, `effectiveFrom`, `effectiveTo?`, `isActive`, `createdById`, `approvedById?` | — | Index: `[feeType, effectiveFrom]` | Không sửa biểu phí đã chốt hóa đơn; tạo version mới |
| **`UtilityMeter`** *(mới)* | Công tơ điện / đồng hồ nước | `id`, `roomId?`, `areaCode?`, `type` (`ELECTRIC`/`WATER`), `meterSerial`, `isActive` | `room?`, `readings[]` | Unique: `meterSerial`; Index: `[roomId, type]` | Archive |
| **`UtilityReading`** *(mới)* | Chỉ số điện/nước hàng tháng | `id`, `meterId`, `month` (`YYYY-MM`), `previousValue` (`Decimal(12,2)`), `currentValue` (`Decimal(12,2)`), `consumption` (`Decimal(12,2)`), `photoUrl?`, `status` (`RECORDED`/`APPROVED`/`BILLED`), `recordedById`, `approvedById?`, `approvedAt?` | `meter` | Unique: `[meterId, month]`; CHECK `currentValue >= previousValue AND consumption = currentValue - previousValue` | Không sửa sau khi `BILLED` |
| **`Invoice`** *(mở rộng)* | Hóa đơn hàng tháng | Giữ `roomId`, `month`, `managementFee`, `parkingFee`, `waterFee`, `otherFee`, `totalAmount`, `paidAmount`, `dueDate`, `status`; **thêm:** `electricFee` (`Decimal(12,2)`), `repairFee` (`Decimal(12,2)`), `workflowStatus` (`DRAFT`/`ISSUED`/`VOIDED`), `createdById?`, `approvedById?`, `approvedAt?`, `issuedAt?`, `voidReason?` | `room`, `payments[]`, `lineItems[]`, `adjustments[]` | Unique `[roomId, month]`; CHECK tất cả fee `>= 0` và `totalAmount = managementFee + parkingFee + electricFee + waterFee + repairFee + otherFee`; CHECK `paidAmount` bounds | Không xóa cứng; sau `ISSUED` chỉ sửa qua `InvoiceAdjustment`/`VOIDED` |
| **`InvoiceAdjustment`** *(Prompt 4 — thống nhất thay `CreditNote`)* | Phiếu điều chỉnh / giảm trừ hóa đơn (gồm cả hoàn/credit) | `id`, `invoiceId`, `type` (`CREDIT`/`DEBIT`/`DISCOUNT`), `amount` (`Decimal(12,2)`), `reason`, `status` (`PENDING_APPROVAL`/`APPROVED`/`REJECTED`), `requestedById`, `approvedById?`, `approvedAt?` | `invoice`, `requestedBy`, `approvedBy?` | Index: `[invoiceId, status]`; CHECK `amount > 0` | Maker-Checker bắt buộc; không tạo bảng `CreditNote` riêng | Mới (Prompt 4) |
| **`InvoiceLineItem`** *(Prompt 4)* | Chi tiết từng dòng hóa đơn | `id`, `invoiceId`, `feeType`, `description`, `quantity`, `unitPrice`, `amount` (`Decimal(12,2)`), `ticketId?`, `utilityReadingId?` | `invoice` (`CASCADE`), `ticket?`, `utilityReading?` | Index: `[invoiceId]`, `[ticketId]` | **Bất biến chống tính trùng:** tổng `InvoiceLineItem.amount` theo `feeType` PHẢI khớp đúng cột tổng hợp tương ứng trên `Invoice` (`totalAmount` chỉ được chốt 1 lần từ dòng chi tiết trong transaction) | Khóa cùng `Invoice` |
| **`Payment`** *(mở rộng)* | Giao dịch thu tiền | Giữ `invoiceId`, `amount`, `paymentMethod`, `transactionCode`, `note`, `paidAt`; **thêm:** `recordedById?`, `isReversed` (`false`), `idempotencyKey?` | `invoice`, `recordedBy?`, `reversals[]` | Unique `transactionCode`; CHECK `amount > 0` | **Không xóa cứng;** chỉ đảo bằng `PaymentReversal` |
| **`PaymentReversal`** *(mới)* | Đảo giao dịch thu tiền nhầm | `id`, `paymentId`, `amount` (`Decimal(12,2)`), `reason`, `status` (`PENDING_APPROVAL`/`APPROVED`/`REJECTED`), `requestedById`, `approvedById?`, `approvedAt?` | `payment`, `requestedBy`, `approvedBy?` | Index: `[paymentId, status]` | Maker-Checker bắt buộc |
| **`ExpenseVoucher`** *(mới + `ACTOR-3ACTOR-01`)* | Phiếu chi nội bộ | `id`, `voucherNumber`, `vendorId?`, `contractId?`, `category`, `description`, `amount` (`Decimal(12,2)`), `status` (`DRAFT`/`PENDING_APPROVAL`/`PENDING_ADMIN_APPROVAL`/`PENDING_BQT_APPROVAL` *(legacy)* /`APPROVED`/`PAID`/`REJECTED`/`VOIDED`), `createdById`, `submittedById?`, `submittedAt?`, `approvedById?`, `paidAt?` | `vendor?`, `contract?`, `submittedBy?` | Unique: `voucherNumber`; CHECK `amount > 0`, `ExpenseVoucher_submitter_checker_check`; Index: `[status, createdAt]` | Maker-Checker bắt buộc trên cả `createdById` và `submittedById` |
| **`Budget`** *(mới)* | Ngân sách theo năm/tháng/hạng mục | `id`, `year`, `month?`, `category`, `plannedAmount` (`Decimal(12,2)`), `createdById`, `approvedById?`, `note?` | — | Unique: `[year, month, category]`; CHECK `plannedAmount >= 0` | Ghi `AuditLog` |
| **`AccountingPeriod`** *(mới)* | Khóa kỳ kế toán tháng | `id`, `month` (`YYYY-MM`), `status` (`OPEN`/`CLOSED`), `closedById?`, `closedAt?` | — | Unique: `month` | Ngăn tạo/đảo giao dịch lùi vào kỳ `CLOSED` |

### 3.8. Nhóm Thông Báo, Media & Hạ Tầng Kỹ Thuật

| Model | Mục đích | Thuộc tính chính / Nâng cấp | Unique / Index | Lưu ý |
| :--- | :--- | :--- | :--- | :--- |
| **`Notification`** *(mở rộng)* | Thông báo tòa nhà / phòng / bộ phận / khẩn | Giữ cột cũ; thêm `targetScope` (`ALL`/`ROOM`/`DEPARTMENT`/`USER`/`ROLE`), `targetDepartment?`, `priority` (`NORMAL`/`HIGH`/`URGENT`), `entityType?`, `entityId?`, `targetPath?` | Index: `[targetScope, targetDepartment, createdAt]`, `[targetRoomId, createdAt]` | Loại bỏ dần magic string `'TECHNICIAN'` |
| **`NotificationRead`** *(mới)* | Trạng thái đã đọc trên **server** | `notificationId`, `userId`, `readAt` | PK ghép `[notificationId, userId]`; Index: `[userId, readAt]` | Thay thế `localStorage` (`DEF-11`) |
| **`MediaAsset`** *(giữ + job cleanup)* | Tài sản Cloudinary có kiểm duyệt | Giữ nguyên schema; gắn `reconcileOrphanedMediaAssets()` vào scheduler định kỳ + cấu hình upload constraints ở Cloudinary | Giữ nguyên | Không đổi provider |
| **`IdempotencyRecord`** *(giữ + cleanup)* | Chống gửi trùng HTTP mutation | Giữ nguyên; bổ sung job dọn bản ghi `expiresAt < now()` | Giữ nguyên | Cân nhắc thêm index `[userId, expiresAt]` |
| **`Feedback`** *(giữ + mở rộng nhẹ)* | Góp ý / phản ánh cư dân | Giữ nguyên; thêm index `@@index([repliedById])`, `category?`, `linkedTicketId?` | Bổ sung index cho `repliedById` | Có thể nâng cấp góp ý → Ticket khi cần |

---

## 4. Kế Hoạch Migration Chuyên Sâu: `otherFee` → `electricFee` + `otherFee` (`DEF-04`)

### 4.1. Phân tích tác động toàn hệ thống
Hiện trạng tại `e1a47a4`:
- **Database (`schema.prisma`, `20261209000000`):** Chỉ có 4 cột phí `managementFee`, `parkingFee`, `waterFee`, `otherFee`. Không có `electricFee`.
- **DB Constraints:**
  - `Invoice_fees_non_negative_check` tham chiếu trực tiếp 4 cột cũ.
  - `Invoice_total_matches_fees_check` ép `totalAmount = managementFee + parkingFee + waterFee + otherFee`.
- **Backend:** `invoices.validator.ts:154` gọi `otherFee` là "Phí khác", `invoices-write.handlers.ts` không có `electricFee`, `invoice.generator.ts:245` ghi comment `"Tiền điện (lưu cột otherFee)"`.
- **Frontend:** `BillingManagerPage.tsx:434-436`, `CreateInvoiceModal.tsx:152,157-158`, `BillingInvoiceTable.tsx:151`, `ResidentInvoicesPage.tsx:389-390` bind `"Tiền điện"` trực tiếp vào `otherFee` và **không có ô nhập `"Phí khác"`**.
- **Báo cáo / Dữ liệu lịch sử:** Dữ liệu đã lưu ở DB có thể trộn lẫn: dữ liệu seed từ dataset đặt tiền điện vào `otherFee`, còn dữ liệu do người dùng nhập qua `API` có thể đặt phí phát sinh khác vào `otherFee`.

### 4.2. Quy trình Migration an toàn (Không mất dữ liệu, Không đoán mò)
1. **Bước 1 — Schema & SQL CHECK constraints (Prompt 4):**
   - Thêm cột `"electricFee" DECIMAL(12,2) NOT NULL DEFAULT 0` và `"repairFee" DECIMAL(12,2) NOT NULL DEFAULT 0` vào `"Invoice"`.
   - `DROP CONSTRAINT "Invoice_fees_non_negative_check"` → `ADD CONSTRAINT` bao gồm đủ 6 cột phí (`>= 0`).
   - `DROP CONSTRAINT "Invoice_total_matches_fees_check"` → `ADD CONSTRAINT` kiểm tra `totalAmount = managementFee + parkingFee + electricFee + waterFee + repairFee + otherFee`.
   - Cập nhật đồng thời `.github/workflows/ci.yml` Step 11 (giữ đúng tên hoặc cập nhật mảng `expected_checks`).
   - **QUY TẮC BẢO TOÀN:** Trong migration tự động, **tuyệt đối KHÔNG tự động `SET electricFee = otherFee, otherFee = 0`**, vì các môi trường có thể chứa hóa đơn "phí khác" thật. Mọi dữ liệu lịch sử giữ nguyên `totalAmount`, `paidAmount`, `otherFee` và `electricFee = 0`.
2. **Bước 2 — Script đối soát dữ liệu lịch sử có kiểm duyệt (tùy chọn khi deploy thật):**
   - Viết script dry-run xuất danh sách hóa đơn cũ có `otherFee > 0` để Kế toán/BQL xác nhận dòng nào thực chất là Tiền điện, rồi mới chạy script chuyển đổi có ghi `AuditLog` (`INVOICE_LEGACY_FEE_RECLASSIFIED`).
3. **Bước 3 — Backend & Frontend & Dataset:**
   - Backend `invoices.validator.ts`, `invoices-write.handlers.ts`, `invoices-read.handlers.ts` chấp nhận đầy đủ 6 cột phí.
   - Frontend hiển thị đủ `Phí quản lý`, `Phí gửi xe`, `Tiền điện` (bind `electricFee`), `Tiền nước` (bind `waterFee`), `Phí sửa chữa` (bind `repairFee`, read-only từ Ticket Loại B), `Phí khác` (bind `otherFee`).
   - Cập nhật `backend/dataset/operational/seed/generators/invoice.generator.ts`, `financial.check.ts`, `DATA_DICTIONARY.md` sinh tiền điện vào `electricFee` và phí khác vào `otherFee`.

---

## 5. Chiến Lược Migration Theo Giai Đoạn & An Toàn Rollback

| Giai đoạn | Prompt | Migration / Thay đổi DB chính | Cập nhật CI Step 11? |
| :--- | :---: | :--- | :---: |
| Nền tảng bảo mật & RBAC | **Prompt 2** | `Role` (`ADMIN/STAFF/RESIDENT/BQT` — `BQT` deprecated read-only ở `ACTOR-3ACTOR-01`), `StaffDepartment`, `StaffProfile`, `Permission`, `RolePermission`, `DepartmentPermission`, `UserPermissionOverride`, `UserSession`, `AuditLog`, `BuildingConfig`, `User.mustChangePassword` | **Có** |
| Decommission BQT & ADMIN Finance Approval | **`ACTOR-3ACTOR-01`** | Migrations `20270107000000` (`PENDING_ADMIN_APPROVAL`) & `20270107010000` (`submittedById`/`submittedAt` + CHECK, grant `finance.approve` to `ADMIN`, xóa `RolePermission`/`UserPermissionOverride` của `BQT`, thu hồi phiên + deactivate user `BQT` kèm `AuditLog`, chuyển phiếu chờ `PENDING_BQT_APPROVAL` → `PENDING_ADMIN_APPROVAL`, giữ nguyên `BuildingConfig.approvalThresholds`) | **Có** |
| Ticket thống nhất & Khẩn cấp | **Prompt 3** | Mở rộng `Ticket` (`ticketType`, `priority`, `SLA`, `CANCELLED`...), `TicketHistory`, `TicketQuote`, `EmergencyAlert` *(không tạo `WorkOrderTask` riêng)* | **Có** |
| Tài chính & Sửa lỗi `electricFee` | **Prompt 4** | `Invoice.electricFee`, `Invoice.repairFee`, `InvoiceLineItem`, `InvoiceAdjustment` *(thay `CreditNote`)*, `workflowStatus`, `Payment.recordedById`, `PaymentReversal`, `FeeTariff`, `UtilityMeter`, `UtilityReading`, `ExpenseVoucher`, `Budget`, `AccountingPeriod` | **Có** |
| Cư dân, Khách, Xe & Tài liệu | **Prompt 5** | Mở rộng `Room`, `HouseholdMember`, `Vehicle`, `BuildingDocument` | **Có** |
| Tài sản, Bảo trì, Kho, NCC, Hợp đồng | **Prompt 6** | `Asset`, `PreventiveMaintenancePlan/Run`, `InventoryItem`, `StockTransaction`, `Vendor`, `Contract` | **Có** |
| Vận hành, Ca trực, Checklist, Khách & An ninh | **Prompt 7** | `ShiftSchedule`, `ChecklistTemplate/Run`, `VisitorLog`, `SecurityLog` | **Có** |
| Thông báo server, Realtime & Dọn Media | **Prompt 8** | `Notification` (`targetScope`, `targetDepartment`), `NotificationRead`, index `Feedback.repliedById` | **Có** |

### Nguyên tắc an toàn bắt buộc khi chạy mọi Migration
1. **Expand → Backfill → Verify → Contract:** Thêm cột/bảng mới nullable hoặc có default trước; backfill dữ liệu; chạy verification assertions; chỉ drop cột cũ ở prompt sau khi toàn bộ code đã chuyển sang cột mới.
2. **Backup trước migration:** `pg_dump --format=custom` trước khi deploy trên môi trường có dữ liệu.
3. **Kiểm tra drift bằng Shadow DB:** Giữ nguyên Step 9b của `.github/workflows/ci.yml` (`prisma migrate diff --exit-code`).
4. **Quyền tối thiểu `test_app_user`:** `AuditLog` chỉ cấp `SELECT, INSERT` (cấm `UPDATE, DELETE, TRUNCATE`) cho application role trong môi trường production/test hardening.
5. **Không sửa migration cũ đã apply:** Mọi thay đổi đều tạo thư mục migration mới theo thứ tự timestamp.
