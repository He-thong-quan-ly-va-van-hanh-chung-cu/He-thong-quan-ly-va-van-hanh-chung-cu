---
isTemplate: false
doNotIndex: true
docId: "KB-APP-001"
title: "Hướng dẫn sử dụng Resident Web Portal"
category: "app-guide"
buildingDocumentCategory: "RESIDENT_INFO"
version: 1
effectiveFrom: null
effectiveTo: null
legalCutoffDate: "2026-12-30"
visibility: "RESIDENTS"
status: "DRAFT"
sourceAuthority: "Nhóm phát triển Hệ thống Quản lý và Vận hành Chung cư"
sourceReference: "Codebase web/src/pages/resident-portal/, web/src/routes/AppRoutes.tsx, web/src/constants/menu.ts, web/src/api/endpoints.ts (commit 6953abc247cb60f26a4a96de018cc72f809967da)"
approvedBy: null
lastReviewedAt: null
reviewFlags:
  - "PORTAL_OWNER_REVIEW_REQUIRED"
sections:
  - sectionId: "SEC-01"
    heading: "Phạm vi tài liệu và điều kiện truy cập"
    summary: "Mô tả các màn hình thực tế của Resident Web Portal tại ngày 2026-12-30."
  - sectionId: "SEC-02"
    heading: "Đăng nhập, tự đăng ký và cài đặt tài khoản"
    summary: "Đăng nhập, đăng ký cư dân mới, cập nhật hồ sơ cá nhân, đổi mật khẩu và đăng xuất."
  - sectionId: "SEC-03"
    heading: "Tổng quan và thông tin căn hộ"
    summary: "Trang /resident/dashboard và /resident/apartment (hộ gia đình, phương tiện)."
  - sectionId: "SEC-04"
    heading: "Hóa đơn, thanh toán VietQR và chỉ số điện/nước"
    summary: "Trang /resident/invoices và /resident/meters (yêu cầu quyền meters.view)."
  - sectionId: "SEC-05"
    heading: "Tạo yêu cầu sửa chữa, báo giá và đánh giá"
    summary: "Trang /resident/tickets với loại miễn phí/có phí, tối đa 5 ảnh, hủy phiếu và đánh giá."
  - sectionId: "SEC-06"
    heading: "Cảnh báo khẩn cấp, góp ý, bảng tin và tài liệu tòa nhà"
    summary: "Các trang /resident/emergency, /resident/feedback, /resident/notifications và /resident/documents."
  - sectionId: "SEC-07"
    heading: "Xử lý lỗi thường gặp và giới hạn chức năng đã xác minh"
    summary: "Mã lỗi HTTP 401/403/409/429 và danh sách tính năng chưa có trên cổng."
---

> **CẢNH BÁO BẢN NHÁP (`status: DRAFT`, `doNotIndex: true`):**
> Tài liệu này được biên soạn trực tiếp từ mã nguồn thực tế tại commit `6953abc247cb60f26a4a96de018cc72f809967da` (ngày `2026-12-30`), **CHƯA được phê duyệt** và **KHÔNG được đưa vào resident retrieval**. Không mô tả các chức năng chưa triển khai như đã hoạt động.

## 1. Phạm vi tài liệu và điều kiện truy cập

Hướng dẫn áp dụng cho người dùng có vai trò **`RESIDENT`** truy cập **Resident Web Portal** (`RequireRole allowedRoles={['RESIDENT']}` trong `web/src/routes/AppRoutes.tsx`). Các đường dẫn chính của cư dân gồm: `/resident/dashboard`, `/resident/apartment`, `/resident/documents`, `/resident/tickets`, `/resident/emergency`, `/resident/invoices`, `/resident/meters`, `/resident/feedback` và `/resident/notifications` (đường dẫn cũ `/resident/profile` tự chuyển hướng về `/resident/dashboard`).

## 2. Đăng nhập, tự đăng ký và cài đặt tài khoản

- **Đăng nhập (`/login`):** Nhập tài khoản/email/SĐT và mật khẩu (`POST /api/auth/login`). Nút `DEMO` chỉ xuất hiện trong môi trường phát triển/kiểm thử; bản production khóa tính năng này.
- **Tự đăng ký tài khoản cư dân (`/login` — chế độ đăng ký):** Gửi biểu mẫu đăng ký qua `POST /api/auth/register`. Sau khi đăng ký, tài khoản cần được Ban quản lý phê duyệt và gán căn hộ trước khi sử dụng đầy đủ chức năng theo căn hộ.
- **Cài đặt tài khoản cá nhân (`ResidentSettingsModal.tsx`):**
  - Xem và cập nhật thông tin cá nhân qua `GET/PUT /api/auth/me`.
  - Đổi mật khẩu qua `PUT /api/auth/change-password` (giới hạn nhập tối đa `100` ký tự trên biểu mẫu).
  - Đăng xuất phiên hiện tại qua `POST /api/auth/logout`.

## 3. Tổng quan và thông tin căn hộ

- **Tổng quan cư dân (`/resident/dashboard`):** Hiển thị lời chào, lối tắt dịch vụ nhanh, giao dịch thanh toán gần nhất, thông tin tài liệu và hoạt động mới nhất của tòa nhà (tổng hợp từ các API hóa đơn, ticket, thông báo, tài liệu, hộ gia đình, phương tiện và chỉ số đồng hồ theo quyền được cấp).
- **Căn hộ của tôi (`/resident/apartment`):**
  - Xem thông tin chi tiết căn hộ đang được gán (`GET /api/rooms/:id`).
  - Xem danh sách và gửi yêu cầu đăng ký **thành viên hộ gia đình** (`GET/POST /api/households`).
  - Xem danh sách và gửi yêu cầu đăng ký **phương tiện** (`GET/POST /api/vehicles`); việc phê duyệt, từ chối hoặc thu hồi do Ban quản lý thực hiện.

## 4. Hóa đơn, thanh toán VietQR và chỉ số điện/nước

- **Hóa đơn của tôi (`/resident/invoices`):**
  - Tra cứu danh sách hóa đơn của căn hộ và số tiền còn phải nộp (`GET /api/invoices/my-invoice`).
  - Tạo/xem mã **VietQR** thanh toán cho hóa đơn (`GET /api/invoices/:id/vietqr`).
  - **Giới hạn quan trọng:** Cổng web **không** tự động trừ tiền từ tài khoản ngân hàng hoặc ví điện tử. Sau khi chuyển khoản, việc xác nhận thanh toán phụ thuộc vào đối soát/ghi nhận của Ban quản lý. Nếu tòa nhà chưa cấu hình thông tin ngân hàng nhận tiền, chức năng sinh mã VietQR sẽ báo lỗi theo chính sách fail-closed.
- **Chỉ số điện / nước (`/resident/meters`):**
  - **Chức năng đang tồn tại** ở chế độ chỉ đọc: xem danh sách đồng hồ (`GET /api/meters`) và lịch sử chỉ số theo trạng thái `APPROVED` (Đã duyệt), `PENDING_APPROVAL` (Chờ duyệt) hoặc `REJECTED` (Từ chối) qua `GET /api/meters/readings`.
  - **Điều kiện quyền:** Yêu cầu tài khoản có quyền **`meters.view`**. Nếu chưa được cấp quyền, màn hình sẽ hiển thị thông báo: *"Tài khoản của bạn chưa được cấp quyền xem chỉ số đồng hồ (meters.view)."*

## 5. Tạo yêu cầu sửa chữa, báo giá và đánh giá

Màn hình **Hỗ trợ sửa chữa (`/resident/tickets`)** gồm 3 phần thao tác:

1. **Tạo yêu cầu mới (`CreateTicketTab.tsx` — `POST /api/tickets`):**
   - Chọn loại yêu cầu: **`BUILDING_MAINTENANCE`** *(Bảo trì miễn phí — Loại A)* hoặc **`PAID_REPAIR`** *(Sửa chữa có phí — có quy trình báo giá)*.
   - Chọn mức độ ưu tiên: `LOW`, `MEDIUM`, `HIGH`, `URGENT`.
   - Đính kèm ảnh hiện trường: **tối đa `5` ảnh** (`MAX_RESIDENT_TICKET_IMAGES = 5`), tải trực tiếp lên Cloudinary qua luồng có chữ ký (`POST /api/media/signature` → upload trực tiếp → `POST /api/media/confirm`). Biểu mẫu cư dân hiện **không hỗ trợ upload video**.
2. **Theo dõi tiến độ & báo giá (`TicketTimelineTab.tsx`):**
   - Xem chi tiết phiếu (`GET /api/tickets/my-tickets`, `GET /api/tickets/:id`).
   - Với phiếu `PAID_REPAIR`, xem lịch sử phiên bản báo giá qua `TicketQuotesHistoryPanel` và phản hồi báo giá (`POST /api/tickets/:id/quotes/:quoteId/respond`) khi ở trạng thái chờ cư dân.
   - Hủy phiếu (`POST /api/tickets/:id/cancel`) khi trạng thái phiếu còn cho phép hủy.
3. **Nghiệm thu & đánh giá (`TicketRatingTab.tsx`):**
   - Cập nhật xác nhận nghiệm thu theo luồng trạng thái (`PATCH /api/tickets/:id/status`) và gửi đánh giá kèm nhận xét (tối đa `500` ký tự) qua `POST /api/tickets/:id/rate` khi phiếu đủ điều kiện.

## 6. Cảnh báo khẩn cấp, góp ý, bảng tin và tài liệu tòa nhà

- **Khẩn cấp — SOS / Báo cháy (`/resident/emergency`):**
  - Hai nút độc lập: **SOS — Cần hỗ trợ khẩn** (`SOS`) và **Báo cháy nội bộ** (`FIRE_ALARM`), có hộp thoại xác nhận trước khi gửi (`POST /api/emergency-alerts`), kèm mô tả tùy chọn (tối đa `500` ký tự) và lịch sử trạng thái tiếp nhận (`GET /api/emergency-alerts`).
  - **Cảnh báo an toàn bắt buộc:** Tính năng này **chỉ gửi cảnh báo nội bộ trong tòa nhà** tới nhân sự trực; **KHÔNG tự động gọi `114`, `113` hoặc `115`**.
- **Góp ý của tôi (`/resident/feedback`):** Gửi góp ý mới (`POST /api/feedback`, tiêu đề tối đa `200` ký tự, nội dung tối đa `2.000` ký tự) và theo dõi phản hồi từ BQL (`GET /api/feedback/my-feedback`).
- **Bảng tin tòa nhà (`/resident/notifications`):** Xem thông báo (`GET /api/notifications`), đánh dấu đã đọc từng thông báo (`PATCH /api/notifications/:id/read`) hoặc đọc tất cả (`POST /api/notifications/read-all`). Trạng thái đã đọc lưu trên máy chủ PostgreSQL và đồng bộ realtime.
- **Tài liệu tòa nhà (`/resident/documents`):** Xem các tài liệu đã xuất bản dành cho cư dân (`GET /api/documents`: chỉ trả về `PUBLISHED`, `visibility = RESIDENTS`, `category != INTERNAL_SOP`, còn hiệu lực UTC) và tải tệp đính kèm có chữ ký qua `GET /api/documents/:id/download`.

## 7. Xử lý lỗi thường gặp và giới hạn chức năng đã xác minh

### 7.1. Các tình huống lỗi thường gặp
- **`401 Unauthorized`:** Phiên đăng nhập hết hạn hoặc đã bị thu hồi; hãy đăng nhập lại tại `/login`.
- **`403 Forbidden`:** Tài khoản thiếu quyền cụ thể (ví dụ `meters.view`), chưa được BQL phê duyệt/gán căn hộ, hoặc truy cập dữ liệu không thuộc căn hộ của mình.
- **`409 Conflict`:** Thao tác trùng lặp/đang được xử lý (idempotency lock) hoặc chuyển trạng thái không hợp lệ; tải lại dữ liệu trước khi thử lại.
- **`429 Too Many Requests`:** Vượt giới hạn tần suất gửi yêu cầu; chờ một lát rồi thao tác lại.

### 7.2. Chức năng CHƯA có trên Resident Web Portal (không mô tả như đã hoạt động)
- Không có cổng thanh toán thẻ/ví điện tử tự động trừ tiền trực tiếp trên trình duyệt.
- Không có chức năng upload video khi cư dân tạo ticket.
- Không có mô-đun đặt tiện ích (bể bơi/BBQ/sân tennis) hoặc diễn đàn/chat cộng đồng cư dân.
- Chưa có giao diện **AI Resident Assistant / Chatbot** (thuộc lộ trình RAG Wave 3).
