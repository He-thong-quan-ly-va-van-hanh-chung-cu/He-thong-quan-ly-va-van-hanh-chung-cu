# TỪ ĐIỂN DỮ LIỆU DATASET (DATA DICTIONARY)
## Hệ thống Quản lý và Vận hành Chung cư

Tài liệu mô tả chi tiết toàn bộ các thực thể nghiệp vụ, trường dữ liệu, ràng buộc kỹ thuật và quy tắc sinh dữ liệu (Data Generation Rules) tương thích 100% với `backend/src/database/schema.prisma` (tổng **53 models** sau Migration #8 Prompt 9/10; tài liệu này tập trung vào 8 models nền được Dataset seed mặc định, cùng bảng runtime `IdempotencyRecord` đã gia cố `leaseOwnerId`/`leaseExpiresAt`/`lastHeartbeatAt`, `ReportExportJob`, `ExpenseVoucherStatus.PENDING_BQT_APPROVAL` và bộ fixture đơn định `reporting-bqt.generator.ts`).

---

## 1. THỰC THỂ: `Room` (Căn hộ / Phòng)
Quản lý danh mục các căn hộ trong tòa nhà chung cư.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng bởi PostgreSQL |
| `roomNumber` | `String` | Không | Không | `@unique` | Số phòng duy nhất trong tòa nhà | Sinh theo định dạng: `{floor * 100 + unit}` (vd: 101, 102, 201.. 1010). Đảm bảo 100 số phòng duy nhất. |
| `floor` | `Int` | Không | Không | Không | Số tầng của căn hộ | Số nguyên từ 1 đến 10. |
| `area` | `Float` | Không | Không | Không | Diện tích căn hộ ($m^2$) | Số thực từ 50.0 đến 120.0, làm tròn 1 chữ số thập phân (vd: 65.5, 72.0, 95.5). |
| `type` | `RoomType` | Không | `TWO_BEDROOM` | `@@index([type])` | Phân loại căn hộ / mặt bằng | Giá trị thuộc Enum `RoomType` (`STUDIO`, `ONE_BEDROOM`, `TWO_BEDROOM`, `THREE_BEDROOM`, `PENTHOUSE`, `SHOPHOUSE`, `OTHER`). Dataset sinh mặc định `TWO_BEDROOM` / phân loại cơ bản. |
| `status` | `RoomStatus` | Không | `VACANT` | `@@index([isArchived, status])` | Tình trạng cư trú của căn hộ | Giá trị thuộc Enum `RoomStatus`. Phân bổ tham khảo: ~70 `OCCUPIED`, ~20 `VACANT`, ~10 `MAINTENANCE`. |
| `isArchived` | `Boolean` | Không | `false` | `@@index([isArchived, status])` | Cờ lưu trữ mềm (soft archive) | Dataset luôn đặt `false`. Khi `true` trên hệ thống, chặn gán cư dân, lập hóa đơn mới, đăng ký hộ gia đình/xe/đồng hồ. |
| `archivedAt` | `DateTime` | Có | `null` | Không | Thời điểm lưu trữ căn hộ | `null` trong dataset. |
| `archivedById` | `Int` | Có | `null` | FK $\rightarrow$ `User.id` | Người thực hiện lưu trữ | `null` trong dataset. |
| `archiveReason` | `String` | Có | `null` | Không | Lý do lưu trữ căn hộ | `null` trong dataset. |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm tạo bản ghi | Mốc đơn định từ `2026-05-01` cộng thêm 0 đến 30 ngày (`room.generator.ts`). |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | $\ge createdAt$, ngẫu nhiên trước thời điểm hiện tại. |

---

## 2. THỰC THỂ: `User` (Tài khoản & Người dùng)
Quản lý toàn bộ người dùng trong hệ thống (Quản trị viên, Ban quản lý, Thợ kỹ thuật, Cư dân).

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `username` | `String` | Không | Không | `@unique` | Tên đăng nhập duy nhất | Định dạng chữ thường không dấu: `ad111` (`ADMIN`), `bql111` (`BQL`), `bkt111`, `technician_02`–`technician_05` (`TECHNICIAN`), `cd111` (cư dân đầu tiên đã duyệt) và `cudan_{roomNumber}_{unitIndex}` (`RESIDENT`). Đảm bảo không trùng lặp. |
| `password` | `String` | Không | Không | Không | Mật khẩu băm Bcrypt | Băm chuỗi mật khẩu mặc định (`111`) bằng `bcryptjs` với salt rounds = 10 (`$2a$` hoặc `$2b$`). |
| `fullName` | `String` | Không | Không | Không | Họ và tên đầy đủ | Sinh họ tên tiếng Việt thực tế từ danh sách họ + đệm + tên (vd: Nguyễn Văn An, Trần Thị Mai). |
| `phone` | `String` | Có | `null` | Không | Số điện thoại liên hệ | Luôn đặt `null` cho toàn bộ synthetic user nhằm tránh rò rỉ/giả lập SĐT (được `privacy.check.ts` kiểm định bắt buộc `null`). |
| `email` | `String` | Có | `null` | `@unique` | Địa chỉ email duy nhất | Chỉ dùng domain synthetic hợp lệ: `@chungcu.internal` cho nhân sự (`admin`, `bql_xx`, `tech_xx`) và `cudan_{roomNumber}_{unitIndex}@example.invalid` cho cư dân. |
| `role` | `Role` | Không | `RESIDENT` | `@@index([role, isApproved])` | Vai trò người dùng | 1 `ADMIN`, 2 `BQL`, 5 `TECHNICIAN`, 100–150 `RESIDENT` (mặc định 120). |
| `roomId` | `Int` | Có | `null` | `@@index([roomId])`, FK $\rightarrow$ `Room.id` | Căn hộ cư dân đang cư trú | `null` cho Admin, BQL, Thợ. Với Cư dân: liên kết với các phòng có `status = OCCUPIED`. |
| `isApproved` | `Boolean` | Không | `false` | `@@index([role, isApproved])` | Đã phê duyệt tài khoản | Admin, BQL, Thợ: luôn `true`. Cư dân: ~95% `true`, ~5% `false` (chờ duyệt). |
| `isActive` | `Boolean` | Không | `true` | `@@index([role, isActive])` | Trạng thái hoạt động tài khoản | Luôn đặt `true` trong dataset ban đầu (`user.generator.ts`). |
| `tokenVersion` | `Int` | Không | `0` | Không | Phiên bản thu hồi JWT (`tv`) | Khởi tạo `0`; tăng khi logout / đổi mật khẩu / vô hiệu hóa tài khoản. |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm tạo tài khoản | Nhân sự (`ADMIN`, `BQL`, `TECHNICIAN`): mốc cố định `2026-05-01T00:00:00.000Z`; Cư dân (`RESIDENT`): sau `Room.createdAt` từ 1 đến 15 ngày. |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | $\ge createdAt$. |

---

## 3. THỰC THỂ: `Ticket` (Phiếu Báo hỏng Sự cố)
Quản lý sự cố kỹ thuật trong căn hộ và khu vực chung của tòa nhà.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `title` | `String` | Có | `null` | Không | Tiêu đề sự cố ngắn gọn | Tiêu đề ngắn tiếng Việt (tối đa 100 ký tự): vd: "Hỏng đèn ban công", "Chập điện ổ cắm". |
| `category` | `String` | Không | Không | `@@index([roomId, category])` | Hạng mục sự cố kỹ thuật | Giá trị chuẩn từ `ticket-categories.json` (Điện, Nước, Thang máy, Khóa cửa, Khác...). |
| `description` | `String` | Không | Không | Không | Mô tả hiện trạng sự cố | Văn bản tiếng Việt chi tiết từ 15 đến 300 ký tự mô tả lỗi. |
| `mediaUrl` | `String` | Có | `null` | Không | Link ảnh hiện trường | Luôn để `null` trong dataset mặc định (tuân thủ chính sách Zero-Asset, không sinh URL Cloudinary giả). |
| `status` | `TicketStatus` | Không | `PENDING` | `@@index([status, createdAt])` | Trạng thái vòng đời xử lý | Đủ 5 trạng thái: `PENDING`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `CLOSED`. |
| `roomId` | `Int` | Có | `null` | `@@index([roomId, category])`, FK $\rightarrow$ `Room.id` | Căn hộ phát sinh sự cố | `null` nếu là sự cố khu vực chung (~15% tổng số ticket); có `roomId` nếu là sự cố phòng riêng (~85%). |
| `residentId` | `Int` | Không | Không | `@@index([residentId])`, FK $\rightarrow$ `User.id` | Người gửi yêu cầu báo hỏng | ID của User có `role = RESIDENT` (hoặc `BQL`/`ADMIN` cho khu vực chung). Nếu là sự cố phòng thì resident phải thuộc phòng đó. |
| `technicianId`| `Int` | Có | `null` | `@@index([technicianId])`, FK $\rightarrow$ `User.id` | Thợ kỹ thuật được gán việc | Bắt buộc có khi `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`. Có thể có hoặc `null` khi `CLOSED` và `PENDING`. |
| `materials` | `String` | Có | `null` | Không | Kê khai danh mục vật tư | Tùy chọn. Mô tả vật tư thay thế cho một phần các phiếu `IN_PROGRESS`, `COMPLETED` và `CLOSED` (vd: "Thay aptomat tổng chống giật RCBO Schneider 32A"). |
| `completedMediaUrl`| `String` | Có | `null` | Không | Link ảnh sau sửa chữa | Luôn để `null` trong dataset mặc định (tuân thủ chính sách Zero-Asset, không sinh media giả). |
| `rating` | `Int` | Có | `null` | Không | Đánh giá sao của cư dân | Số nguyên từ 1 đến 5. Chỉ xuất hiện khi `status = CLOSED` (nghiệm thu đạt). |
| `ratingComment`| `String` | Có | `null` | Không | Nhận xét khi nghiệm thu | Nhận xét tiếng Việt (vd: "Thợ sửa nhiệt tình, cẩn thận") khi có `rating`. |
| `isDuplicate` | `Boolean` | Không | `false` | Không | Cờ cảnh báo trùng 24 giờ | `true` đối với các phiếu gửi sau trong vòng 24h cùng vị trí và category. Phiếu cũ gốc giữ `false`. |
| `createdAt` | `DateTime` | Không | `now()` | `@@index([status, createdAt])` | Thời điểm gửi phiếu | Phân bổ trong 3 tháng gần nhất. |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | $\ge createdAt$. |

---

## 4. THỰC THỂ: `Invoice` (Hóa đơn phí dịch vụ định kỳ)
Quản lý nghĩa vụ tài chính hàng tháng của từng căn hộ.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `roomId` | `Int` | Không | Không | `@@unique([roomId, month])`, FK $\rightarrow$ `Room.id` | Căn hộ chịu hóa đơn | Chỉ lập cho các căn hộ có cư dân (`status = OCCUPIED`). |
| `month` | `String` | Không | Không | `@@unique([roomId, month])`, `@@index([month, status])` | Kỳ thu phí (YYYY-MM) | Chuỗi định dạng chuẩn `YYYY-MM`, mặc định sinh lùi 5 tháng từ `"2026-10"` (`"2026-06"` đến `"2026-10"` cho 500 hóa đơn trên 100 phòng). |
| `managementFee`| `Decimal(12,2)`| Không| `0` | Không | Phí quản lý chung cư | Bằng $\text{area} \times 12,000 \text{ VND/m}^2$, chuyển sang Decimal. |
| `parkingFee` | `Decimal(12,2)`| Không | `0` | Không | Phí trông giữ phương tiện | Bội số của phí xe máy (100,000) và ô tô (1,200,000). |
| `waterFee` | `Decimal(12,2)`| Không | `0` | Không | Tiền nước sinh hoạt | Sinh từ `120,000` đến `550,000` VND (bội số 1,000 theo `DATASET_CONFIG.FINANCIAL`). |
| `otherFee` | `Decimal(12,2)`| Không | `0` | Không | Chi phí dịch vụ khác | Phí rác thải, bảo trì đột xuất (`50,000 – 200,000` VND). |
| `totalAmount` | `Decimal(12,2)`| Không | Không | Không | Tổng số tiền phải nộp | $=\text{managementFee} + \text{parkingFee} + \text{waterFee} + \text{otherFee}$. |
| `paidAmount` | `Decimal(12,2)`| Không | `0` | Không | Tổng tiền đã nộp lũy kế | Bằng tổng các `Payment.amount` thuộc hóa đơn này. |
| `dueDate` | `DateTime` | Có | `null` | Không | Hạn nộp tiền dịch vụ | Ngày 15 của tháng thu phí (`23:59:59 UTC`). |
| `status` | `InvoiceStatus`| Không| `UNPAID`| `@@index([roomId, status])` | Trạng thái thanh toán | Khớp với `paidAmount`: `PAID` nếu đủ 100%, `PARTIALLY_PAID` nếu nộp 1 phần, `UNPAID` nếu = 0. |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm lập hóa đơn | Ngày đầu tiên của tháng thu phí. |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | $\ge createdAt$. |

---

## 5. THỰC THỂ: `Payment` (Giao dịch Thanh toán Hóa đơn)
Lịch sử từng lần cư dân đóng tiền cho một hóa đơn.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `invoiceId` | `Int` | Không | Không | `@@index([invoiceId])`, FK $\rightarrow$ `Invoice.id` | Hóa đơn được thanh toán | Liên kết tới hóa đơn có trạng thái `PARTIALLY_PAID` hoặc `PAID`. |
| `amount` | `Decimal(12,2)`| Không | Không | Không | Số tiền đóng trong giao dịch | Giá trị dương $\le \text{totalAmount} - \text{currentPaid}$. |
| `paymentMethod`| `PaymentMethod`| Không| `VIETQR`| Không | Hình thức nộp tiền | Phân bổ cả 3 loại: `VIETQR` (~70%), `BANK_TRANSFER` (~20%), `CASH` (~10%). |
| `transactionCode`| `String` | Có | `null` | `@@index([transactionCode])` | Mã chuẩn chi ngân hàng | `FT{YY}{MM}{pad5(paymentId)}{random2}` cho `VIETQR`/`BANK_TRANSFER`; `null` cho `CASH`. |
| `note` | `String` | Có | `null` | Không | Ghi chú chuyển tiền | Nội dung: `P{roomId} thanh toan ... thang {month}` (không chứa PII). |
| `paidAt` | `DateTime` | Không | `now()` | Không | Thời điểm giao dịch hoàn tất | $\ge Invoice.createdAt$. |

---

## 6. THỰC THỂ: `Feedback` (Hòm thư Góp ý & Phản ánh)
Góp ý của cư dân về vệ sinh, an ninh, dịch vụ và phản hồi của Ban quản lý.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `residentId` | `Int` | Không | Không | `@@index([residentId])`, FK $\rightarrow$ `User.id` | Cư dân gửi phản ánh | User có `role = RESIDENT`. |
| `roomId` | `Int` | Có | `null` | FK $\rightarrow$ `Room.id` | Căn hộ gửi góp ý | Trùng với `User.roomId` hoặc `null` nếu là góp ý cảnh quan chung. |
| `title` | `String` | Không | Không | Không | Tiêu đề phản ánh | Tiêu đề tiếng Việt thực tế (vd: "Phản ánh tiếng ồn sau 22h", "Mùi rác tầng 7"). |
| `content` | `String` | Không | Không | Không | Nội dung kiến nghị chi tiết | Văn bản phản ánh từ 20 đến 200 ký tự. |
| `reply` | `String` | Có | `null` | Không | Phản hồi của BQL | Câu trả lời lịch sự, rõ phương án xử lý từ BQL khi `isResolved = true`. |
| `repliedById` | `Int` | Có | `null` | `@@index([repliedById])`, FK $\rightarrow$ `User.id` | Cán bộ trả lời góp ý | User `BQL`/`ADMIN` khi `reply != null` (gán đơn định theo `managers[i % managers.length].id`); `null` khi chưa có trả lời. |
| `isResolved` | `Boolean` | Không | `false` | `@@index([isResolved])` | Trạng thái giải quyết | `repliedRate = 75%` (trong đó ~65% `isResolved = true`, ~35% đã trả lời nhưng đang theo dõi); khi chưa trả lời vẫn có ~10% `isResolved = true`. |
| `repliedAt` | `DateTime` | Có | `null` | Không | Thời điểm BQL trả lời | $\ge createdAt$ nếu `reply != null`; `null` nếu `reply == null`. |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm gửi phản ánh | Phân bổ trong 3 tháng qua. |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | $\ge createdAt$. |

---

## 7. THỰC THỂ: `Notification` (Thông báo Tòa nhà)
Bản tin phát hành từ Ban quản lý hoặc Quản trị viên tới cư dân.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `title` | `String` | Không | Không | Không | Tiêu đề thông báo | Tiêu đề tiếng Việt chuẩn mực (vd: "Thông báo bảo trì thang máy tòa nhà", "Lịch phun thuốc muỗi"). |
| `content` | `String` | Không | Không | Không | Nội dung chi tiết thông báo | Văn bản hành chính chung cư từ 30 đến 500 ký tự. |
| `targetRoom` | `String` | Có | `null` | `@@index([targetRoom])` | Số phòng nhận đích danh | `null` (phát toàn khu, ~76%) hoặc chuỗi `roomNumber` (vd: `"101"`, gửi riêng, ~24%). |
| `targetRoomId` | `Int` | Có | `null` | `@@index([targetRoomId])`, FK $\rightarrow$ `Room.id` | ID căn hộ nhận đích danh | Khóa ngoại bất biến trỏ tới `Room.id` tương ứng `targetRoom` (tự đồng bộ khi đổi tên phòng); `null` với thông báo toàn khu. |
| `authorId` | `Int` | Có | `null` | FK $\rightarrow$ `User.id` | Người phát hành thông báo | Bắt buộc là User có `role = ADMIN` hoặc `role = BQL`. |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm phát hành | Phân bổ đều trong 3–6 tháng qua. |

---

## 8. THỰC THỂ: `MediaAsset` (Tài nguyên Đa phương tiện Cloudinary)
Bảng metadata quản lý tệp tin đã xác thực từ Cloudinary Admin API.

| Tên trường (Field) | Kiểu Prisma | Nullable | Giá trị mặc định | Khóa / Chỉ mục / Quan hệ | Ý nghĩa nghiệp vụ | Quy tắc sinh dữ liệu (Generation Rules) |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- |
| `id` | `Int` | Không | `autoincrement()` | `@id` | Khóa chính tự tăng | Tự động tăng |
| `publicId` | `String` | Không | Không | `@unique`, `@@index` | Cloudinary public_id | Định danh duy nhất trên Cloudinary |
| `url` | `String` | Không | Không | `@@index([url])` | HTTPS Secure URL | URL xem tệp |
| `resourceType`| `String` | Không | `"image"` | Không | Loại tài nguyên | `"image"`, `"video"`, hoặc `"raw"` (PDF cho mục đích `documents`) |
| `deliveryType`| `String` | Không | `"authenticated"`| Không | Kiểu phân phối CDN | `"upload"`, `"authenticated"`, `"private"` |
| `purpose` | `String` | Không | Không | `@@index([purpose, ticketId])`| Phân hệ sử dụng | `"tickets"`, `"materials"`, `"announcements"`, `"utility_readings"`, `"documents"` |
| `bytes` | `Int` | Không | Không | Không | Dung lượng tệp thực tế | Số nguyên dương $\le 5,242,880$ (ảnh), $\le 20,971,520$ (video) hoặc $\le 10,485,760$ (PDF `raw`) |
| `format` | `String` | Không | Không | Không | Đuôi định dạng tệp | `jpg`, `jpeg`, `png`, `webp`, `mp4`, `mov`, `pdf` |
| `width` | `Int` | Có | `null` | Không | Chiều rộng ảnh/video | Pixels |
| `height` | `Int` | Có | `null` | Không | Chiều cao ảnh/video | Pixels |
| `duration` | `Float` | Có | `null` | Không | Thời lượng video (giây) | Số thực |
| `uploaderId` | `Int` | Không | Không | `@@index([uploaderId])`, FK $\rightarrow$ `User.id` | Người tải lên | User sở hữu phiên upload |
| `ticketId` | `Int` | Có | `null` | `@@index([purpose, ticketId])`, FK $\rightarrow$ `Ticket.id` | Phiếu sự cố liên kết | Liên kết ticket |
| `isConfirmed` | `Boolean` | Không | `false` | Không | Trạng thái xác thực Admin API | Bắt buộc `true` nếu tồn tại |
| `confirmedAt` | `DateTime` | Có | `null` | Không | Thời điểm xác minh | DateTime |
| `createdAt` | `DateTime` | Không | `now()` | Không | Thời điểm tạo | DateTime |
| `updatedAt` | `DateTime` | Không | `@updatedAt` | Không | Thời điểm cập nhật cuối | DateTime |
| **Quy tắc Dataset:** | | | | | | **Số lượng mặc định = 0** (không tạo dữ liệu giả mạo cho bảng này). |

---

## 9. THỰC THỂ RUNTIME: `IdempotencyRecord` (Bản ghi Chống gửi trùng HTTP)
Bảng kỹ thuật của `schema.prisma` dùng để lưu `Idempotency-Key` cho các request `POST` quan trọng (`POST /api/tickets`, `POST /api/invoices/:id/pay`).

- **Quy tắc Dataset:** Không nằm trong snapshot dữ liệu nghiệp vụ của Dataset (`0` bản ghi được seed sẵn; chỉ phát sinh trong quá trình Backend xử lý request HTTP).

---

## 10. THỰC THỂ NGHIỆP VỤ PROMPT 5 (KHÔNG DO DATASET LEGACY SINH SẴN)
Từ Prompt 5/10, bổ sung 3 model nghiệp vụ phục vụ vòng đời căn hộ được vận hành qua API & kiểm thử tích hợp PostgreSQL 16 (chưa sinh tự động bởi Dataset legacy 8 models):

| Thực thể | Ràng buộc cốt lõi | Quy tắc Dataset |
| :--- | :--- | :--- |
| `HouseholdMember` | `activeLinkedUserKey @unique` (chống 1 tài khoản gắn nhiều hồ sơ đang hoạt động), FK `roomId` $\rightarrow$ `Room.id`, `linkedUserId` $\rightarrow$ `User.id`, không lưu CCCD/ngày sinh thừa. | `0` bản ghi mặc định |
| `Vehicle` | `activeNormalizedPlate @unique` (chỉ khóa biển số khi `PENDING_APPROVAL`/`APPROVED`, cho phép đăng ký lại sau `REJECTED`/`REVOKED`), FK `roomId` $\rightarrow$ `Room.id`. | `0` bản ghi mặc định |
| `BuildingDocument` | Lifecycle `DRAFT` $\rightarrow$ `PUBLISHED` $\rightarrow$ `ARCHIVED`, `visibility` (`RESIDENTS`/`STAFF_ONLY`), `previousVersionId` self-relation versioning, `mediaAssetId` (PDF `raw`/ảnh `authenticated`). | `0` bản ghi mặc định |

---

## 11. THỰC THỂ NGHIỆP VỤ PROMPT 6 (OPERATIONS GENERATOR ĐỘC LẬP)
Từ Prompt 6/10, `schema.prisma` có tổng cộng **42 bảng** (41 sequences, 47 CHECK constraints). Bổ sung 9 model vận hành tòa nhà (8 model có generator & check độc lập tại `seed/generators/operations.generator.ts` và `validation/checks/operations.check.ts`; `ContractExpiryReminder` phát sinh idempotent khi chạy dispatch cảnh báo):

| Thực thể | Ràng buộc cốt lõi / CHECK constraint | Quy tắc Dataset (Operations Generator) |
| :--- | :--- | :--- |
| `Vendor` | `vendorCode @unique`, `normalizedTaxCode @unique`, `Vendor_valid_check` | 3 nhà cung cấp giả lập (`phone = null`, email `@example.invalid`, 1 `INACTIVE`) |
| `Asset` | `assetCode @unique`, `Asset_location_and_price_check` (`APARTMENT` vs `COMMON_AREA`, `RETIRED` bắt buộc có `retiredAt`) | 4 tài sản (`2 COMMON_AREA`, `1 APARTMENT`, `1 RETIRED` không có PM Plan `ACTIVE`) |
| `PreventiveMaintenancePlan` | `PreventiveMaintenancePlan_valid_check` (`intervalValue >= 1`, `endDate >= startDate`) | 3 kế hoạch (`2 ACTIVE`, `1 ARCHIVED` gắn tài sản `RETIRED`) |
| `WorkOrder` | `workOrderNumber @unique`, `WorkOrder_valid_check` (tách biệt khỏi `Ticket`, không tạo `RESIDENT` giả) | 2 WorkOrders (`1 COMPLETED`, `1 IN_PROGRESS`) |
| `PreventiveMaintenanceRun` | `@@unique([planId, scheduledFor])`, `workOrderId @unique`, `PreventiveMaintenanceRun_dates_check` | 2 đợt bảo trì ánh xạ 1:1 với `WorkOrder` |
| `InventoryItem` | `sku @unique`, `InventoryItem_stock_non_negative_check` (`Decimal(12,3)`, `>= 0`) | 2 vật tư (`1` đủ tồn, `1` dưới tồn tối thiểu) |
| `StockTransaction` | `idempotencyKey @unique`, `StockTransaction_valid_check` (sổ cái bất biến; `REVOKE UPDATE, TRUNCATE` trên `test_app_user`) | 5 giao dịch (`RECEIPT`, `ISSUE`, `RETURN`, `ADJUSTMENT`) khớp chính xác `quantityOnHand` |
| `Contract` | `contractNumber @unique`, `Contract_dates_and_value_check`, `Contract_maker_checker_check`, `Contract_termination_check` | 2 hợp đồng (`1 ACTIVE` với `approvedById !== createdById`, `1 PENDING_APPROVAL`) |
| `ContractExpiryReminder` | `@@unique([contractId, reminderType])`, `recipientScope = 'INTERNAL_CONTRACTS'` (cấm `RESIDENT`) | `0` bản ghi mặc định (kiểm chứng qua Suite 13 PG 16) |

---

## 12. THỰC THỂ NGHIỆP VỤ PROMPT 7 (OPERATIONS P7 GENERATOR ĐỘC LẬP)
Từ Prompt 7/10, `schema.prisma` có tổng cộng **50 bảng** (49 sequences, 55 CHECK constraints, 150 mã quyền). Generator `seed/generators/shifts-security.generator.ts` sinh dữ liệu đơn định không PII cho 8 model mới (tuyệt đối không chứa SĐT thật, CCCD/hộ chiếu, ca chồng nhau, nhân viên inactive, phòng archived hay SecurityLog thiếu actor):

| Thực thể | Ràng buộc cốt lõi / CHECK constraint | Quy tắc Dataset (P7 Generator) |
| :--- | :--- | :--- |
| `ShiftSchedule` | `shiftCode @unique`, `ShiftSchedule_valid_check` (`endsAt > startsAt`, hỗ trợ qua đêm UTC) | 2 ca (`1` ngày COMPLETED, `1` đêm qua ngày hôm sau PLANNED) |
| `ShiftAssignment` | `@@unique([shiftScheduleId, userId])`, `ShiftAssignment_attendance_check` | 2 phân công không chồng giờ, nhân viên `active` đúng phòng ban |
| `ChecklistTemplate` | `@@unique([templateCode, version])`, `ChecklistTemplate_valid_check` | 1 mẫu `PUBLISHED` v1 |
| `ChecklistTemplateItem` | `@@unique([templateId, orderIndex])`, `ChecklistTemplateItem_valid_check` | 2 mục bắt buộc |
| `ChecklistRun` | `runNumber @unique`, `@@unique([templateId, scheduleKey])`, `ChecklistRun_valid_check` | 1 lượt `REVIEWED` |
| `ChecklistRunItem` | `@@unique([checklistRunId, orderIndex])`, `ChecklistRunItem_valid_check` | 2 snapshot mục đều `PASS` |
| `VisitorLog` | `visitorCode @unique`, `VisitorLog_valid_check` (không lưu CCCD/ảnh giấy tờ; `phone = null` ở dataset) | 1 lượt `CHECKED_OUT`, phòng chưa archive |
| `SecurityLog` | `logNumber @unique`, `SecurityLog_valid_check` (append-only; `REVOKE UPDATE, DELETE, TRUNCATE`) | 2 bản ghi (`1 PATROL_CHECKPOINT`, `1 SHIFT_HANDOVER`) |

---

## 13. CẬP NHẬT PROMPT 8/10 (NOTIFICATION TARGET SCOPE, READ STATE & MEDIA CLEANUP)
Từ Prompt 8/10, `schema.prisma` có tổng cộng **52 bảng** (51 sequences, 59 CHECK constraints, bổ sung `Feedback_repliedById_idx`, `UtilityReading_photoMediaAssetId_idx`, `SecurityLog_mediaAssetId_idx`, `IdempotencyRecord_state_expiresAt_idx`, `UserSession_revokedAt_idx`):

- **`Notification`**: Bổ sung `targetScope` (`BUILDING`, `ROOM`, `DEPARTMENT`, `ROLE`, `USER`, `MULTI`, `UNRESOLVED_LEGACY`), `targetDepartment`, `targetRole`, `targetUserId`, `priority` (`LOW`, `NORMAL`, `HIGH`, `URGENT`), `entityType`, `entityId`, `targetPath`. Dataset (`notification.generator.ts`) **không còn ghi magic string `'TECHNICIAN'`** vào `targetRoom` (dùng `targetScope = 'DEPARTMENT'`, `targetDepartment = 'TECHNICAL'`, `targetRoom = null`).
- **`NotificationAudience`**: Chuẩn hóa đa đối tượng nhận (`@@unique([notificationId, audienceKey])`, thay thế `'INTERNAL_CONTRACTS'`).
- **`NotificationRead`**: Trạng thái đã đọc bền vững theo user trên PostgreSQL (`NotificationRead_exactly_one_target_check`, `@@unique([userId, notificationId])`, `@@unique([userId, activityKey])`).
- **`MediaAsset`**: Bổ sung `assetId` và 6 trường vòng đời dọn mồ côi (`cleanupStatus`, `cleanupClaimedAt`, `cleanupClaimToken`, `cleanupAttempts`, `cleanupRetryAfter`, `cleanupLastError`); Dataset giữ nguyên **Zero-Asset Policy (`0` record)**.
