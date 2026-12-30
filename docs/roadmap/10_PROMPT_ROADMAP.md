# LỘ TRÌNH TRIỂN KHAI 10 PROMPT (10-PROMPT ROADMAP)

> **Trạng thái hiện tại:** Đã hoàn tất **10/10 prompt + gói bảo trì One-Pass Final Hardening** trên branch `Hiếu` (14 migrations incl. additive `WorkOrderStatus.FAILED`; xem [`RELEASE_READINESS.md`](../quality/RELEASE_READINESS.md), [`SECURITY_AUDIT.md`](../security/SECURITY_AUDIT.md), [`BACKUP_RESTORE_RUNBOOK.md`](../operations/BACKUP_RESTORE_RUNBOOK.md), [`DEPLOYMENT_RUNBOOK.md`](../operations/DEPLOYMENT_RUNBOOK.md)). **Live SMTP:** `BLOCKED`/`CONFIGURED` do chưa cấp credentials thật. Không tạo Prompt 11.
> **Tổng số giai đoạn:** **10 prompt** tuần tự, phạm vi không trùng lặp, mỗi prompt có migration DB, API, UI, tests và kiểm tra GitHub Actions CI độc lập.

---

## 1. Sơ Đồ Phụ Thuộc Giữa 10 Prompt

```mermaid
flowchart LR
    P1["Prompt 1: Audit, Spec & Architecture"] --> P2["Prompt 2: Security, RBAC, Staff Org, AuditLog & BuildingConfig"]
    P2 --> P3["Prompt 3: Unified Ticket (A/B + Quotes) & Emergency (SOS/Fire)"]
    P2 --> P4["Prompt 4: Billing Core (electricFee fix), Tariffs, Meters & Maker-Checker"]
    P3 --> P4
    P2 --> P5["Prompt 5: Apartments, Residents, Households, Vehicles & Documents"]
    P3 --> P6["Prompt 6: Assets, PM Maintenance, Inventory, Vendors & Contracts"]
    P4 --> P6
    P5 --> P7["Prompt 7: Operations, Shifts, Checklists, Security Logs & Visitors"]
    P6 --> P7
    P2 --> P8["Prompt 8: Notification Server Read State, Media Hardening & Realtime Provider"]
    P3 --> P8
    P4 --> P9["Prompt 9: Reporting, Export, BQT Oversight, Unified UX/DS & PWA"]
    P7 --> P9
    P8 --> P9
    P9 --> P10["Prompt 10: Security Hardening, E2E QA, Backup/Restore, Docs Sync & Release"]
```

---

## 2. Chi Tiết Từng Giai Đoạn (Chính Xác 10 Prompt)

### Prompt 1 — Master Audit, Product Specification & Architecture *(HOÀN TẤT Ở PROMPT NÀY)*
- **Phụ thuộc:** Baseline `e1a47a4`.
- **Phạm vi:** Kiểm toán source code thực tế; đồng bộ `Hiếu` fast-forward theo `main`; chạy baseline tests; tạo bộ 6 tài liệu đặc tả, phân quyền, domain model, UX/IA, roadmap và ma trận test. **Không sửa production code.**
- **Deliverables:** 6 file tài liệu trong `docs/{product,architecture,ux,roadmap,quality}/`.
- **Definition of Done:** 6 tài liệu nhất quán tuyệt đối, không chứa tính năng ngoài phạm vi, `git diff --check` PASS, CI xanh trên branch `Hiếu`.

### Prompt 2 — Security Lockdown, Permission RBAC, Staff Org, AuditLog & BuildingConfig *(HOÀN TẤT)*
- **Phụ thuộc:** Prompt 1.
- **Trạng thái:** Đã triển khai migration `20261226000000_rbac_staff_org_sessions_audit_config` (**17 bảng**, **16 sequences**, **14 CHECK constraints**), khóa fail-closed Demo Mode (`DEF-01`/`DEF-02`), Permission-based RBAC (58 mã quyền, `ADMIN` ít đặc quyền, không wildcard, `REVOKE` thắng `GRANT`), `UserSession` (JWT `sid` + SHA-256 `tokenHash`), `AuditLog` append-only (`REVOKE UPDATE, DELETE, TRUNCATE` trên `test_app_user`), `BuildingConfig` singleton (`id = 1`), 4 trang Admin (`/admin/staff`, `/admin/staff/permissions`, `/admin/audit-logs`, `/admin/settings`), quản lý phiên trên `/account`, nút Đăng xuất ở chân Sidebar và banner cảnh báo `UNASSIGNED`.
- **Phạm vi (DB Migration #1):**
  - Khóa cứng `DEF-01` & `DEF-02`: `POST /api/auth/demo-sessions` fail-closed ở mọi env trừ `dev`/`test`; sửa `portalMode.ts` không cho `sessionStorage` vượt qua production lock; ẩn nút `DEMO` trên build production.
  - Migration không mất dữ liệu `Role` (`ADMIN`, `STAFF`, `RESIDENT`, `BQT`) + `StaffDepartment` (`RECEPTION`, `TECHNICAL`, `SECURITY`, `ACCOUNTING`, `OPERATIONS`, `OTHER`, `UNASSIGNED`) + `StaffProfile` + `Permission` + `RolePermission` + `DepartmentPermission` + `UserPermissionOverride` + `UserSession` + `AuditLog` + `BuildingConfig` + `User.mustChangePassword`.
  - Áp dụng middleware `requirePermissions(...)` trên toàn bộ endpoint hiện có (xóa dứt điểm `DEF-03`, `DEF-08`, `DEF-14`).
  - Sửa `DEF-13`: tách rate-limit/lockout an toàn (tránh lockout DoS theo username), reset MK xóa lockout và bật `mustChangePassword`, thêm rate limit cho các route còn thiếu.
  - Xây dựng UI `/admin/staff`, `/admin/staff/permissions`, `/admin/audit-logs`, `/admin/settings` và nút Đăng xuất trực quan + màn hình cảnh báo `UNASSIGNED`.
- **Không bao gồm:** Ticket báo giá, SOS/Báo cháy, hóa đơn `electricFee`.
- **Definition of Done:** Migration bảo toàn 100% `User.id`/hash/FKs; `ci.yml` Step 11 cập nhật & PASS; negative RBAC tests PASS cho mọi role/department; AuditLog append-only kiểm chứng ở DB (`test_app_user` không UPDATE/DELETE được).

### Prompt 3 — Unified Ticket Workflow (Type A & B + Quote Approval) & Emergency Alerts (SOS / Fire) *(HOÀN TẤT)*
- **Phụ thuộc:** Prompt 2.
- **Trạng thái:** Đã triển khai migration `20261226140000_unified_tickets_quotes_emergency` (**21 bảng**, **20 sequences**, **20 CHECK constraints**, **71 mã quyền**), gia cố carry-over bảo mật Prompt 2 (bắt buộc `sid` + `UserSession` + `tokenHash` trên HTTP & Socket.IO, chặn legacy fallback, chỉ `ADMIN` mới quản lý override/department, chặn wildcard & `users.manage_permissions` override, gate `phone`/`email` & search OR sau `residents.view_contact`), mở rộng `Ticket` thống nhất (Type A `BUILDING_MAINTENANCE`, Type B `PAID_REPAIR`, `priority`, SLA, `CANCELLED`, `TicketHistory`, `TicketQuote` + `TicketQuoteLine` với Maker-Checker & `FOR UPDATE` gate), module `EmergencyAlert` độc lập (`SOS`/`FIRE_ALARM`, routing theo bộ phận, không xóa cứng, disclaimer bắt buộc không tự gọi 114/113/115), **1 Socket.IO client dùng chung mỗi tab** (`web/src/utils/realtimeClient.ts` + `RealtimeContext.tsx`), UI `/emergency`, `/resident/emergency`, `/tickets` và panel báo giá/nhật ký dùng chung.
- **Phạm vi (DB Migration #2):**
  - Mở rộng `Ticket` (`ticketType`, `priority`, `SLA` timestamps, `CANCELLED`, `assignedById`, `cancellationReason`), thêm `TicketHistory` và `TicketQuote` (Loại B sửa chữa có phí).
  - Bắt buộc gate: **chỉ cư dân** duyệt báo giá (`APPROVED`) trước khi bắt đầu việc hoặc sinh khoản phải thu.
  - Tạo module độc lập `EmergencyAlert` (`SOS` & `FIRE_ALARM`) — API, Socket.IO `emergency:alert`, UI Cư dân (`/resident/emergency` kèm disclaimer không tích hợp 114/tủ báo cháy + hotline `tel:`) và màn hình `/emergency` cho An ninh/Admin/Lễ tân/Kỹ thuật.
  - Sửa `DEF-15` (phần Ticket no-op), `DEF-17` (`TechnicianTaskBadges.tsx` sao rỗng, `TicketDispatchTable.tsx` attachment đa ảnh), `DEF-18` (advisory lock key collision).
  - Hiển thị rõ menu `/tickets` và `/quotes` (không còn giấu trong modal dashboard).
- **Definition of Done:** Integration tests chứng minh không thể `IN_PROGRESS` Ticket Loại B khi chưa duyệt báo giá; SOS/Báo cháy đẩy đúng bộ phận; lịch sử `TicketHistory` ghi đủ.

### Prompt 4 — Billing Core (`electricFee` Fix), Tariffs, Utility Meters, Internal Finance & Maker-Checker *(HOÀN TẤT)*
- **Phụ thuộc:** Prompt 2, Prompt 3.
- **Trạng thái:** Đã triển khai migration `20261227000000_billing_core_finance_utility` (**30 bảng**, **29 sequences**, **31 CHECK constraints**, **90 mã quyền**), xử lý dứt điểm 3 rủi ro review Prompt 3 (`quotes.estimate` scope, khóa `PAID_REPAIR -> BUILDING_MAINTENANCE` khi đã `IN_PROGRESS`/`COMPLETED`/`CLOSED`/`CANCELLED` hoặc có báo giá `SENT`/`ACCEPTED`, bắt buộc `revisionReason >= 5` khi sửa báo giá `SENT`), tách bạch `Invoice.electricFee` / `repairFee` / `otherFee` / `adjustmentTotal` (bảo toàn 100% `otherFee` lịch sử dưới `LEGACY_UNCLASSIFIED`, kèm script `legacy-other-fee-reconcile.dry-run.ts`), chuẩn hóa `InvoiceLineItem` (nguồn chi tiết có thẩm quyền), tách `Invoice.workflowStatus` (`DRAFT`/`PENDING_APPROVAL`/`ISSUED`/`VOIDED`) khỏi `status` thanh toán (`UNPAID`/`PARTIALLY_PAID`/`PAID`), tự động sinh hóa đơn `REPAIR` (`PENDING_APPROVAL`, idempotent qua `sourceQuoteId @unique`) khi `PAID_REPAIR` có `TicketQuote.status = ACCEPTED` chuyển `COMPLETED -> CLOSED`, thêm `FeeTariff`, `UtilityMeter`, `UtilityReading` (kèm ảnh Cloudinary `purpose: utility_readings`, cho phép gửi lại chỉ số `REJECTED`), `PaymentReversal` (không xóa cứng `Payment`), `InvoiceAdjustment`, `ExpenseVoucher`, `Budget`, `AccountingPeriod`, VietQR động từ `BuildingConfig` (chặn làm tròn lẻ VND), `allowPartialPayment` động, lập hóa đơn định kỳ hàng loạt (`preview` + `execute`), UI `/finance`, `/finance/{tariffs,invoices,debt,expenses,budgets,periods}`, `/meters`, nâng cấp `/billing`, `/resident/invoices` (gỡ hardcode `/vietqr-bql.png`, tên ngân hàng và tên chủ tài khoản), và `/admin/settings`.
- **Phạm vi (DB Migration #3):**
  - Sửa triệt để **`DEF-04`**: thêm `Invoice.electricFee` và `Invoice.repairFee`, cập nhật 2 SQL CHECK constraints, backend validators/handlers, 4 file UI và dataset (**không** tự động suy đoán chuyển `otherFee` lịch sử; kèm script dry-run đối soát).
  - Thêm `FeeTariff`, `UtilityMeter`, `UtilityReading` (Kỹ thuật ghi kèm ảnh, Kế toán duyệt), `InvoiceLineItem` (liên kết Ticket Loại B hoàn thành), `Invoice.workflowStatus` (`DRAFT`/`ISSUED`/`VOIDED`), `createdById`/`approvedById`, `Payment.recordedById`, `PaymentReversal`, `ExpenseVoucher`, `Budget`, `AccountingPeriod`.
  - Xử lý dứt điểm `DEF-09` & `DEF-10`: VietQR động từ `BuildingConfig` + `qrData.vietQrUrl` + `accountNo` + `transferContent` (bỏ hardcode `/vietqr-bql.png` và tên cá nhân), nhất quán làm tròn VND (không gây lỗi `OVERPAYMENT`), đồng bộ chế độ thu 1 lần vs `allowPartialPayment`, bổ sung `VIETQR` vào `PaymentReconciliationModal`.
  - Xử lý `DEF-15` (phần Invoice no-op & chặn lập hóa đơn cho phòng không hợp lệ ngoài cấu hình).
  - Xây dựng UI `/finance/{tariffs,debt,expenses,budgets,periods}`, `/meters` và nâng cấp `/billing` + `/resident/invoices`.
- **Definition of Done:** Kiểm thử Decimal precision, Maker-Checker (tự duyệt bị 403), khóa kỳ kế toán, không xóa cứng giao dịch, liên kết `TicketQuote APPROVED → InvoiceLineItem` PASS trên PG 16.

### Prompt 5 — Apartments, Residents Lifecycle, Households, Vehicles & Documents *(HOÀN TẤT — CI RUN `52008523713` 4/4 GREEN)*
- **Phụ thuộc:** Prompt 2.
- **Trạng thái:** Đã hoàn tất và xác minh xanh 4/4 jobs trên GitHub Actions CI run `52008523713` (`49ece46324796ca4d7e73164bfa92ad78c2e60ce`, **578 PASS | 0 FAIL**): migration #4 `20261228000000_apartments_households_vehicles_documents` (**33 bảng**, **32 sequences**, **37 CHECK constraints**, **104 mã quyền**), `rooms.occupancy.service.ts` (sửa `DEF-12`), soft archive `Room` với 6 blockers + restore, UI tạo/sửa/archive/restore căn hộ & duyệt/thu hồi cư dân (`DEF-07`), `HouseholdMember`, `Vehicle` (unique `activeNormalizedPlate` + `PER_VEHICLE` batch billing), `BuildingDocument` (`DRAFT`/`PUBLISHED`/`ARCHIVED`, versioning, Signed URL PDF `raw`), cổng cư dân `/resident/apartment` & `/resident/documents`.
- **Phạm vi (DB Migration #4):**
  - Mở rộng `Room` (loại phòng, archive mềm) và hoàn thiện UI bị thiếu (`DEF-07`): **tạo căn hộ mới**, **duyệt/thu hồi cư dân tự đăng ký**.
  - Sửa `DEF-12`: vô hiệu hóa cư dân cuối cùng đồng bộ lại `Room.status`; đếm `residentCount` lọc đủ `isActive: true`.
  - Thêm `HouseholdMember` (thành viên hộ, khách thuê, chuyển đến/đi), `Vehicle` (đăng ký/duyệt phương tiện gắn phí gửi xe), `BuildingDocument` (nội quy/tài liệu công khai).
  - Cập nhật UI `/rooms`, `/residents`, `/households`, `/vehicles`, `/documents`, `/resident/apartment`, `/resident/documents`.
- **Definition of Done:** Vòng đời cư dân tự đăng ký → duyệt → gán phòng → thêm thành viên/xe → chuyển đi/khóa đồng bộ trạng thái phòng hoàn chỉnh và có tests.

### Prompt 6 — Assets, Preventive Maintenance, Inventory, Vendors & Contracts *(HOÀN TẤT — CI RUN `52012603161` 4/4 GREEN)*
- **Phụ thuộc:** Prompt 3, Prompt 4, Prompt 5.
- **Trạng thái:** Đã hoàn tất và xác minh xanh 4/4 jobs trên GitHub Actions CI run `52012603161` (`b5f785cd5d8c4497ce8eb08b9005c9c9f7f5183a`, **609 PASS | 0 FAIL**). Hardening append-only `DELETE` trên `StockTransaction` và CLI scheduled job runners hoàn tất tại **Prompt 7 Phase 0A/0B** ([docs/operations/SCHEDULED_JOBS.md](../operations/SCHEDULED_JOBS.md)).
- **Phạm vi (DB Migration #5):**
  - Thêm `Asset`, `PreventiveMaintenancePlan`, `PreventiveMaintenanceRun` (phát hiện lỗi tự sinh `Ticket` Work Order nội bộ), `InventoryItem`, `StockTransaction` (nhập/xuất gắn Work Order, CHECK chống âm kho), `Vendor`, `Contract` (cảnh báo hết hạn 30/60 ngày, gắn với `ExpenseVoucher`).
  - UI `/assets`, `/maintenance`, `/inventory`, `/vendors`, `/contracts`.
- **Definition of Done:** Xuất kho nguyên tử trong transaction (chặn concurrent âm kho bằng `FOR UPDATE`), bảo trì định kỳ sinh đúng Work Order, liên kết hợp đồng → phiếu chi.

### Prompt 7 — Operations Checklists, Shift Schedules, Visitors & Security Logs *(HOÀN TẤT — CI RUN `52015879124` 4/4 GREEN)*
- **Phụ thuộc:** Prompt 5, Prompt 6.
- **Trạng thái:** Đã hoàn tất và xác minh xanh 4/4 jobs trên GitHub Actions CI run `52015879124` (`93364613eaebb6b8f84c7e98b77e98d8`, **632 PASS | 0 FAIL**): **Phase 0A** (`REVOKE UPDATE, DELETE, TRUNCATE` trên `StockTransaction` + isolated `test_cleanup_user` trong test harness), **Phase 0B** (CLI `job:maintenance` & `job:contract-reminders` với audit `SYSTEM JOB`, xem [SCHEDULED_JOBS.md](../operations/SCHEDULED_JOBS.md)), Migration #6 `20261230000000_operations_shifts_checklists_visitors_security` (**50 bảng**, **49 sequences**, **55 CHECK constraints**, **150 mã quyền**), 4 module backend (`shifts`, `checklists`, `visitors`, `security-logs` append-only), **40 mục menu** (`33` nhân sự + `7` cư dân), 4 trang Web + `OperationalDashboardPanels`, `operations-p7.generator.ts`, **23** backend unit suites, **14** PG 16 integration suites, **16** web suites, **9** dataset suites.
- **Phạm vi (DB Migration #6):**
  - Thêm `ShiftSchedule`, `ChecklistTemplate`, `ChecklistRun`, `VisitorLog`, `SecurityLog` (nhật ký tuần tra/sự cố/bàn giao ca).
  - UI `/operations/checklists`, `/operations/shifts`, `/security/visitors`, `/security/patrols` và nâng cấp Dashboard `SECURITY` / `OPERATIONS` / `RECEPTION`.
- **Definition of Done:** Check-in/out khách, xác minh biển số xe, tuần tra & bàn giao ca, checklist khu vực chung chạy end-to-end theo đúng RBAC.

### Prompt 8 — Server-Side Notification Center, Single Realtime Provider & Media Hardening *(HOÀN TẤT — CI RUN `52060403532` 4/4 GREEN)*
- **Phụ thuộc:** Prompt 2, Prompt 3.
- **Trạng thái:** Đã hoàn tất và xác minh xanh 4/4 jobs trên GitHub Actions CI run `52060403532` (`3b9aa1b3f36ad658c058b70e8cc5a881e03319a6`): Migration #7 `20261231000000_notification_read_media_hardening` (**52 bảng**, **51 sequences**, **59 CHECK constraints**, index `Feedback_repliedById_idx`), unified `notification-audience.policy.ts` (xóa magic string `TECHNICIAN`/`INTERNAL_CONTRACTS` trên REST, Activity, Socket.IO & Contract Reminders), `NotificationAudience`, `NotificationRead` (PostgreSQL read state, cross-browser sync qua singleton `RealtimeClient`, one-time legacy `localStorage` import), `activity.service.ts` dùng `targetRoomId` FK bất biến, gia cố Cloudinary (`MEDIA_PURPOSE_POLICIES`, `allowed_formats`, xác minh `cloudName`/`public_id`/`resource_type`/`type`/raw PDF, `Cache-Control: private, no-store`, chặn `media.view_all` bypass sensitive `SecurityLog`, chặn checklist cross-dept IDOR), recoverable orphan `media-cleanup.service.ts` (6 FK + string URL checks, `AVAILABLE`/`DELETE_FAILED`/stale `CLAIMED`, không flip `isConfirmed=false`, bảo vệ `announcements`, dry-run mặc định + safety gate), `expired-records-cleanup.service.ts` (`IdempotencyRecord` grace + `UserSession` 30d retention), CLI jobs `job:media-cleanup` & `job:expired-records-cleanup`, Suite 15/15 PG16, 17 web suites, 25 backend unit suites, 9 dataset suites.

### Prompt 9 — Reporting, Export, BQT Oversight, Unified Design System & PWA *(ĐÃ TRIỂN KHAI — XÁC MINH CI PG 16)*
- **Phụ thuộc:** Prompt 4, Prompt 7, Prompt 8.
- **Trạng thái:** Đã triển khai Migration #8 `20270101000000_prompt09_idempotency_lease_bqt_exports` (**53 bảng**, **52 sequences**, **61 CHECK constraints**, **156 mã quyền**, **42 mục menu** = 35 nhân sự/admin/BQT + 7 cư dân):
  - **Phase 0:** Unbounded cursor-batched `markNotificationsReadInBatches` (xử lý >5.000 thông báo theo batch 1.000, bảo vệ post-cutoff) và gia cố `IdempotencyRecord` với active lease (`leaseOwnerId`, `leaseExpiresAt`, `lastHeartbeatAt`), background heartbeat, CAS completion và lease-aware cleanup + `cleanupExpiredReportExportJobs`.
  - **Phase 1–2:** Reporting Center (`/api/reports/{financial,debt-aging,tickets,operations,assets,inventory,security}`, dùng `Prisma.Decimal`, loại `DRAFT`/`PENDING_APPROVAL`/`VOIDED`, trừ `POSTED` `PaymentReversal`, debt aging theo `cutoffDate`, SLA chỉ từ `slaDueAt != null`, tồn kho không âm và trung thực `valuation.available = false`); xuất **CSV** (RFC-4180 + UTF-8 BOM + trung hòa Formula Injection) & **zero-dependency OOXML `.xlsx`** (`inlineStr`, zero `<f>` tags) kèm `AuditLog` bắt buộc và async `ReportExportJob` (kiểm tra lại quyền/owner/expiry khi tải).
  - **Phase 3:** BQT Oversight Dashboard (`/api/bqt/*`, `/bqt`), shared `expense-approval.service.ts` (`SELECT FOR UPDATE`, `PENDING_BQT_APPROVAL`, ngưỡng từ `BuildingConfig.approvalThresholds` phía server, Maker-Checker, AuditLog, realtime notification tới `ROLE=BQT` / maker), UI `/reports`, định tuyến `BQT` sang `BqtOversightPage` (không dùng `AdminDashboardView`).
  - **Phase 4:** Hợp nhất Design System (tokens + 12 shared components), refactor 5 trang (`AnnouncementsPage`, `FeedbackManagementPage`, `TechnicianTasksPage`, `BillingManagerPage` incl. Void modal thay `window.prompt()` & filter `PARTIALLY_PAID`, `TicketDispatchPage`), xóa 5 dead files (`DEF-19`), responsive sticky Resident bottom nav.
  - **Phase 5:** Safe static-shell PWA (`manifest.json`, real PNG icons, `offline.html`, fail-closed `sw.js` cấm cache `/api`, `/socket.io`, cross-origin/Cloudinary, `Authorization`, tokens/signatures, `.pdf`, `no-store`/`private`), `OfflineBanner`, chặn mutation khi offline (`ERR_OFFLINE`).
  - **Phase 6:** PG16 Integration Suite 16/16 (`prompt09.integration.test.ts`), dataset fixtures `reporting-bqt` (**10** dataset suites), CI Web Step 7 guard (PWA denylist + no-DEMO-bypass), **28** backend unit suites, **18** web suites.
- **Phạm vi:**
  - Xây dựng `/reports` (vận hành, kỹ thuật, an ninh, tài chính, tuổi nợ, SLA Ticket) và xuất CSV/XLSX có kiểm soát quyền `*.export` + ghi `AuditLog`.
  - Hoàn thiện dashboard riêng & quyền giám sát/phê duyệt ngưỡng lớn cho actor **`BQT`**.
  - Hợp nhất CSS/layout (`AnnouncementsPage`, `FeedbackManagementPage`, `TechnicianTasksPage`, `BillingManagerPage`, `TicketDispatchPage`) về Design System chung, xóa dead code (`DEF-19`).
  - Triển khai PWA cơ bản (`manifest.json`, service worker chỉ cache static shell, không cache API chứa PII/JWT) + tối ưu mobile-first cho cư dân.
- **Definition of Done:** Không còn file CSS riêng phân mảnh hoặc dead component; export CSV an toàn chống formula injection; Responsive mobile & desktop đạt chuẩn; 4/4 CI jobs PASS.

### Prompt 10 — Security Hardening, E2E QA, Backup/Restore, Docs Sync & Release Readiness
- **Phụ thuộc:** Prompt 9.
- **Phạm vi:**
  - Audit bảo mật cuối cùng (OWASP Top 10, IDOR, SoD, Rate Limit, CSP/Helmet, dependency vulnerabilities, secret scan).
  - Chạy bộ E2E Playwright cho các luồng quan trọng cả 8 actor (xem `ACCEPTANCE_TEST_MATRIX.md`).
  - Viết & kiểm thử thực tế script sao lưu/khôi phục PostgreSQL (`pg_dump` / `pg_restore` sang DB thử nghiệm).
  - Đồng bộ toàn bộ tài liệu bị lỗi thời (`README.md`, `backend/README.md`, `docs/PROJECT_MAP.md`, `docs/api-notifications.md`, `docs/api-media.md`, `backend/dataset/operational/README.md`, `DATA_DICTIONARY.md`, `reference-data/README.md`).
  - Chạy full CI Gate trên GitHub Actions.
- **Definition of Done:** Toàn bộ unit, integration PG 16, dataset, web, E2E và CI PASS; báo cáo Release Readiness trung thực (phân rõ phần đã verify và phần cần môi trường production thật như SMTP/Cloudinary live/Redis).

---

## 3. Bảng Truy Vết Lỗi Kiểm Toán (`DEF-01`..`DEF-19`) → Prompt Xử Lý

| Mã lỗi | Mô tả ngắn | Prompt xử lý |
| :--- | :--- | :---: |
| `DEF-01` | `POST /api/auth/demo-sessions` không chặn `staging`/unset `NODE_ENV` | **Prompt 2** |
| `DEF-02` | `portalMode.ts` override production lock + nút `DEMO` hiện ở prod | **Prompt 2** |
| `DEF-03` | Thiếu Permission-based RBAC & `ADMIN` vẫn full quyền vận hành ở backend | **Prompt 2** |
| `DEF-04` | `otherFee` bị bind nhầm làm "Tiền điện" (thiếu `electricFee`) | **Prompt 4** |
| `DEF-05` | Thiếu `AuditLog` bất biến & thiếu `createdById`/`approvedById`/`recordedById` | **Prompt 2** (AuditLog) & **Prompt 4** (Finance) |
| `DEF-06` | Media signature thiếu limit phía Cloudinary & cleanup chưa chạy | **Prompt 8** |
| `DEF-07` | Thiếu UI tạo phòng & duyệt/thu hồi cư dân tự đăng ký | **Prompt 5** |
| `DEF-08` | `/api/technician/tickets/:id` không chặn `RESIDENT` | **Prompt 2** |
| `DEF-09` | Hardcode `/vietqr-bql.png` + `'DAO TRUNG HIEU'`, thiếu `VIETQR` option, lệch `PARTIALLY_PAID` | **Prompt 4** |
| `DEF-10` | VietQR `ceil()` lệch `OVERPAYMENT` rejection | **Prompt 4** |
| `DEF-11` | Mâu thuẫn 3 chiều `TECHNICIAN` notifications, magic string, `localStorage`, 2 socket | **Prompt 8** |
| `DEF-12` | Khóa cư dân không đồng bộ `Room.status`, đếm thiếu `isActive: true` | **Prompt 5** |
| `DEF-13` | Rate limit/lockout in-memory, lockout DoS, reset MK chưa clear lock, thiếu limit | **Prompt 2** (lockout/limits) & **Prompt 10** (Redis shared store `ioredis` verified) |
| `DEF-14` | Đổi MK ở `DEMO` đá về `/login`, sửa `/me` không sync `AuthContext` | **Prompt 2** |
| `DEF-15` | No-op `TICKET_UPDATED`, no-op `PAYMENT_RECORDED`, bill phòng `VACANT` | **Prompt 3** (Ticket) & **Prompt 4** (Invoice) |
| `DEF-16` | `activity.service.ts` lọc cư dân bỏ qua `targetRoomId` | **Prompt 8** |
| `DEF-17` | `TechnicianTaskBadges.tsx` sao rỗng, attachment icon đa ảnh, `LoginPage` 100 chars | **Prompt 2** (Login) & **Prompt 3** (Ticket UI) |
| `DEF-18` | `IdempotencyRecord` cleanup, advisory lock key collision, query validation | **Prompt 3** (Lock) & **Prompt 8** (Cleanup) |
| `DEF-19` | Dead code, CSS phân mảnh 3 trang, stale `api-endpoints.ts`, doc drift | **Prompt 9** (UI/CSS) & **Prompt 10** (Docs) |
