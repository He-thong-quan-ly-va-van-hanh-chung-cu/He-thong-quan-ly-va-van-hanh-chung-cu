# HƯỚNG DẪN VẬN HÀNH SCHEDULED JOBS (PROMPT 6/7/8)

> **Lưu ý trung thực:** Các CLI job dưới đây đã có đầy đủ mã nguồn, cơ chế idempotency / lease claim ở PostgreSQL và kiểm thử tự động. **Hệ thống KHÔNG tự động cài cron/systemd trên máy chủ production** và **KHÔNG dùng `setInterval` trong tiến trình Express** làm scheduler chính. Người vận hành cần cấu hình bộ lập lịch ngoài (external scheduler) khi triển khai thực tế.

---

## 1. Danh mục CLI Jobs

| Job | npm script (trong `backend/`) | Service tái sử dụng | Tần suất khuyến nghị | Destructive Gate | Audit Attribution |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Sinh đợt bảo trì định kỳ (`PM Run` + `WorkOrder`) | `npm run job:maintenance` | `generateDueRunsForPlans()` | Mỗi **15 phút** (`*/15 * * * *`) | Không xóa | `actorUserId = null`, `system-job/maintenance-due-runs` |
| Xử lý hàng đợi xuất báo cáo bất đồng bộ (`ReportExportJob`) | `npm run job:export-worker` | `runExportWorkerBatch()` (`FOR UPDATE SKIP LOCKED`) | Mỗi **1 phút** (`* * * * *`) | Không xóa | `actorUserId = job.requestedById`, `system-job/report-export-worker` |
| Cảnh báo hết hạn hợp đồng (60/30 ngày & `EXPIRED`) | `npm run job:contract-reminders` | `dispatchContractExpiryReminders()` | Hàng ngày **00:00 UTC** (`07:00 Asia/Ho_Chi_Minh`) | Không xóa | `actorUserId = null`, `system-job/contract-expiry-reminders` |
| Đối soát & dọn MediaAsset mồ côi | `npm run job:media-cleanup` | `reconcileOrphanedMediaAssets()` | Hàng ngày **02:30 UTC** (`30 2 * * *`) | **Dry-run mặc định.** Xóa thật bắt buộc `--apply` **VÀ** `ALLOW_MEDIA_CLEANUP_DELETE=true` | `actorUserId = null`, `system-job/media-cleanup` |
| Dọn `IdempotencyRecord`, `UserSession` & `ReportExportJob` hết hạn | `npm run job:expired-records-cleanup` | `cleanupExpiredIdempotencyRecords()`, `cleanupExpiredUserSessions()`, `cleanupExpiredReportExportJobs()` | Hàng ngày **03:00 UTC** (`0 3 * * *`) | **Dry-run mặc định.** Xóa thật bắt buộc `--apply` **VÀ** `ALLOW_EXPIRED_RECORDS_CLEANUP=true` | `actorUserId = null`, `system-job/expired-records-cleanup` |

- Toàn bộ job xuất **JSON 1 dòng** trên `stdout` (exit code `0`) hoặc `stderr` (exit code `1`). Tuyệt đối **không log `DATABASE_URL`, mật khẩu, token hoặc Cloudinary API secret**.
- **Không dùng `test_cleanup_user`** cho bất kỳ job production nào.

---

## 2. Chạy Dry-Run và Apply an toàn (Prompt 8)

### 2.1. Media Orphan Cleanup (`job:media-cleanup`)
- **Dry-run (mặc định — KHÔNG xóa dữ liệu hay file Cloudinary):**
  ```bash
  cd backend && npm run job:media-cleanup -- --ttl-hours 24 --limit 100
  ```
  Báo cáo gồm: `scannedCount`, `eligibleCount`, `protectedCount`, `claimedCount`, `deletedCloudinaryCount`, `deletedDbCount`, `skippedCount`, `failedCount`, `skipReasons`, `purposeDistribution`.
- **Apply thật (bắt buộc cả 2 điều kiện):**
  ```bash
  cd backend && ALLOW_MEDIA_CLEANUP_DELETE=true npm run job:media-cleanup -- --apply --ttl-hours 24 --limit 100
  ```
- **Bảo vệ bắt buộc:** Không bao giờ xóa `purpose = 'announcements'`, asset chưa đủ TTL, asset còn được bất kỳ FK nào (`ticketId`, `assetId`, `UtilityReading.photoMediaAssetId`, `BuildingDocument.mediaAssetId`, `ChecklistRunItem.evidenceMediaAssetId`, `SecurityLog.mediaAssetId`) hoặc chuỗi URL (`Ticket.mediaUrl`, `Ticket.completedMediaUrl`, `BuildingConfig.logoUrl`) tham chiếu.
- **Retry & phục hồi lỗi Cloudinary:** Nếu `cloudinary.uploader.destroy()` lỗi mạng/5xx, job **KHÔNG** đổi `isConfirmed=false` mà chuyển bản ghi sang `cleanupStatus = 'DELETE_FAILED'`, tăng `cleanupAttempts` và đặt `cleanupRetryAfter` (backoff mũ 5m → 24h). Kết quả `'not found'` từ Cloudinary được xem là idempotent success.

### 2.2. Expired `IdempotencyRecord` & `UserSession` Cleanup (`job:expired-records-cleanup`)
- **Dry-run (mặc định):**
  ```bash
  cd backend && npm run job:expired-records-cleanup -- --retention-days 30 --grace-minutes 15 --limit 500
  ```
- **Apply thật (bắt buộc cả 2 điều kiện):**
  ```bash
  cd backend && ALLOW_EXPIRED_RECORDS_CLEANUP=true npm run job:expired-records-cleanup -- --apply --retention-days 30 --grace-minutes 15 --limit 500
  ```
- **Bảo vệ bắt buộc:** Không bao giờ xóa `AuditLog`, `User`, `IdempotencyRecord` chưa hết hạn hoặc `IN_PROGRESS` còn trong grace period (mặc định 15 phút), hay `UserSession` còn hiệu lực / vừa revoked chưa đủ retention (mặc định 30 ngày).

### 2.3. Async Report Export Worker (`job:export-worker`)
- Đã xác minh CLI thực tế trong [`backend/package.json`](../../backend/package.json) và [`backend/src/jobs/report-export-worker.job.ts`](../../backend/src/jobs/report-export-worker.job.ts).
- **Tham số hỗ trợ:**
  - `--max-batch <n>` (mặc định `5`, giới hạn `1..50` trong `runExportWorkerBatch`): số lượng job tối đa mỗi lần chạy.
  - `--timeout-ms <ms>` (mặc định `30000`): thời gian tối đa xử lý mỗi job trước khi abort & schedule retry.
  - `--lease-ms <ms>` (mặc định `60000`): thời hạn lease cho mỗi worker claim.
- **Chạy thủ công:**
  ```bash
  cd backend && npm run job:export-worker -- --max-batch 10 --timeout-ms 30000 --lease-ms 60000
  ```
- **Giám sát hàng đợi (`ReportExportJob`):** Kiểm tra phân bổ trạng thái `PENDING` / `RUNNING` / `COMPLETED` / `FAILED` qua truy vấn read-only:
  ```sql
  SELECT status, COUNT(*), MIN("createdAt") AS oldest_at
  FROM "ReportExportJob"
  GROUP BY status
  ORDER BY status;
  ```
- **Retry & Stale Lease:** Job `PENDING` đến hạn (`nextRetryAt <= NOW()`) hoặc job `RUNNING` hết hạn lease (`leaseExpiresAt <= NOW()`) được worker thu hồi an toàn bằng `SELECT ... FOR UPDATE SKIP LOCKED` kèm backoff mũ và `attemptCount < maxAttempts`. Khi chạy hết `maxAttempts`, job chuyển `FAILED` kèm `errorMessage` đã sanitize và ghi `AuditLog` (`REPORT_EXPORT_JOB_FAILED`).
- **Đa máy chủ / tránh chạy thừa:** Worker claim bằng `SKIP LOCKED` nên an toàn khi nhiều tiến trình chạy song song; tuy nhiên nếu triển khai đơn máy chủ thì chỉ cấu hình **1 cron entry** để tránh tải DB dư thừa.

---

## 3. Cấu hình External Scheduler (Linux Cron / Systemd)

```cron
*/15 * * * * cd /srv/apartment/backend && /usr/bin/npm run job:maintenance >> /var/log/apartment-job-maintenance.log 2>&1
* * * * * cd /srv/apartment/backend && /usr/bin/npm run job:export-worker -- --max-batch 10 --timeout-ms 30000 >> /var/log/apartment-job-export-worker.log 2>&1
0 0 * * * cd /srv/apartment/backend && /usr/bin/npm run job:contract-reminders >> /var/log/apartment-job-contracts.log 2>&1
30 2 * * * cd /srv/apartment/backend && /usr/bin/npm run job:media-cleanup >> /var/log/apartment-job-media-cleanup.log 2>&1
0 3 * * * cd /srv/apartment/backend && /usr/bin/npm run job:expired-records-cleanup >> /var/log/apartment-job-expired-cleanup.log 2>&1
```

*(Đổi sang `--apply` kèm biến môi trường destructive gate trong `EnvironmentFile=/etc/apartment/backend.env` sau khi đã kiểm tra log dry-run đạt chuẩn.)*

---

## 4. Giám sát, Retry và Xử lý sự cố

- Xem log: `tail -n 100 /var/log/apartment-job-*.log` hoặc `journalctl -u apartment-*-job.service -n 50 --no-pager`.
- Nếu `job:media-cleanup` có `failedCount > 0`, kiểm tra `MediaAsset.cleanupLastError` và trạng thái kết nối Cloudinary; chạy lại job sau khi `cleanupRetryAfter` đến hạn (an toàn khi chạy song song nhiều worker nhờ claim token).
- Nếu cần xác minh số file mồ côi trước khi bật `--apply`, chạy dry-run và đối chiếu `purposeDistribution` + `protectedCount` + `candidates`.
