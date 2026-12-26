# HƯỚNG DẪN VẬN HÀNH SCHEDULED JOBS (PROMPT 6/7)

> **Lưu ý trung thực:** Các CLI job dưới đây đã có đầy đủ mã nguồn, cơ chế idempotency ở PostgreSQL và kiểm thử tự động. **Hệ thống KHÔNG tự động cài cron/systemd trên máy chủ production** và **KHÔNG dùng `setInterval` trong tiến trình Express** làm scheduler chính. Người vận hành cần cấu hình bộ lập lịch ngoài (external scheduler) khi triển khai thực tế.

---

## 1. Danh mục CLI Jobs

| Job | npm script (trong `backend/`) | Service tái sử dụng | Tần suất khuyến nghị | Audit Attribution |
| :--- | :--- | :--- | :--- | :--- |
| Sinh đợt bảo trì định kỳ (`PM Run` + `WorkOrder`) | `npm run job:maintenance` | `generateDueRunsForPlans()` | Mỗi **15 phút** (`*/15 * * * *`) | `actorUserId = null`, `userAgent = system-job/maintenance-due-runs`, `requestId = job:maintenance-due-runs:<uuid>` |
| Cảnh báo hết hạn hợp đồng (60/30 ngày & `EXPIRED`) | `npm run job:contract-reminders` | `dispatchContractExpiryReminders()` | Hàng ngày lúc **07:00 Asia/Ho_Chi_Minh** (`0 0 * * *` UTC) | `actorUserId = null`, `userAgent = system-job/contract-expiry-reminders`, `requestId = job:contract-expiry-reminders:<uuid>` |

- Cả hai job đều hỗ trợ chạy song song nhiều worker mà **không sinh trùng** nhờ khóa `SELECT ... FOR UPDATE` + ràng buộc duy nhất PostgreSQL (`PreventiveMaintenanceRun(planId, scheduledFor)` và `ContractExpiryReminder(contractId, reminderType)`).
- Có thể chạy thủ công lại bất cứ lúc nào để catch-up hoặc retry.
- Tham số tùy chọn: `--as-of=<ISO-8601>` (cả hai job), `--plan-id=<id>` (riêng `job:maintenance`).
- Output là **JSON 1 dòng** trên `stdout` (khi thành công, exit code `0`) hoặc `stderr` (khi thất bại, exit code `1`). Tuyệt đối **không log `DATABASE_URL`, mật khẩu, token hoặc secret**.
- Các API trigger thủ công (`POST /api/maintenance/runs/generate`, `POST /api/contracts/expiry-alerts/dispatch`) vẫn giữ nguyên dành cho nhân sự có quyền.

---

## 2. Cấu hình External Scheduler

### 2.1. Linux Cron (`crontab -e`)

```cron
# Đường dẫn mẫu — thay bằng thư mục deploy thực tế và nạp env an toàn
*/15 * * * * cd /srv/apartment/backend && /usr/bin/npm run job:maintenance >> /var/log/apartment-job-maintenance.log 2>&1
0 0 * * * cd /srv/apartment/backend && /usr/bin/npm run job:contract-reminders >> /var/log/apartment-job-contracts.log 2>&1
```

### 2.2. Systemd Service & Timer (khuyến nghị trên Linux server)

`/etc/systemd/system/apartment-maintenance-job.service`:
```ini
[Unit]
Description=Apartment Preventive Maintenance Due Runs Job
After=network.target postgresql.service

[Service]
Type=oneshot
User=apartment
WorkingDirectory=/srv/apartment/backend
EnvironmentFile=/etc/apartment/backend.env
ExecStart=/usr/bin/npm run job:maintenance
TimeoutStartSec=120
```

`/etc/systemd/system/apartment-maintenance-job.timer`:
```ini
[Unit]
Description=Run Apartment Maintenance Job every 15 minutes

[Timer]
OnCalendar=*:0/15
Persistent=true

[Install]
WantedBy=timers.target
```

Tương tự tạo `apartment-contract-reminders-job.{service,timer}` với `OnCalendar=*-*-* 00:00:00 UTC` (tức `07:00` sáng `Asia/Ho_Chi_Minh`).

Kích hoạt:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now apartment-maintenance-job.timer apartment-contract-reminders-job.timer
```

### 2.3. Docker / Kubernetes CronJob

- **Kubernetes CronJob:** dùng cùng image backend đã build, `command: ["node", "dist/jobs/maintenance-due-runs.job.js"]` với `concurrencyPolicy: Forbid` (hoặc an toàn cả khi `Allow` nhờ idempotency DB).
- **Docker host / compose sidecar:** chạy định kỳ `docker exec <backend-container> node dist/jobs/contract-expiry-reminders.job.js` qua host cron/systemd timer.

---

## 3. Giám sát, kiểm tra lỗi và Retry

- **Xem log:**
  - Cron: `tail -n 100 /var/log/apartment-job-maintenance.log`
  - Systemd: `journalctl -u apartment-maintenance-job.service -n 50 --no-pager`
- **Phát hiện lỗi:** Kiểm tra dòng JSON có `"status":"FAILED"` hoặc exit code khác `0` (`systemctl --failed` hoặc cảnh báo monitoring từ stdout/stderr).
- **Retry an toàn:** Do mọi thao tác tạo Run/WorkOrder/Reminder đều idempotent trong transaction PostgreSQL, chỉ cần chạy lại lệnh `npm run job:maintenance` hoặc `npm run job:contract-reminders` sau khi khắc phục nguyên nhân gốc (mất kết nối DB, cấu hình sai).
