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
> Tài liệu này được biên soạn trực tiếp từ mã nguồn thực tế tại commit `6953abc247cb60f26a4a96de018cc72f809967da` và đã đối chiếu cập nhật theo triển khai tại commit `be07125bcba8aed372cf731a047db031ac9e0eb5` (ngày `2026-12-31`), **CHƯA được phê duyệt** và **KHÔNG được đưa vào resident retrieval**. Tài liệu **phải được rà soát và cập nhật lại mỗi khi tuyến đường, quyền truy cập, giới hạn validation hoặc luồng API của Resident Web Portal thay đổi**. Không mô tả các chức năng chưa triển khai như đã hoạt động.

## 1. Phạm vi tài liệu và điều kiện truy cập

Hướng dẫn áp dụng cho người dùng có vai trò **`RESIDENT`** truy cập **Resident Web Portal** (`RequireRole allowedRoles={['RESIDENT']}` trong `web/src/routes/AppRoutes.tsx`). Các đường dẫn chính của cư dân gồm: `/resident/dashboard`, `/resident/apartment`, `/resident/documents`, `/resident/tickets`, `/resident/emergency`, `/resident/invoices`, `/resident/meters`, `/resident/feedback` và `/resident/notifications` (đường dẫn cũ `/resident/profile` tự chuyển hướng về `/resident/dashboard`).

## 2. Đăng nhập, tự đăng ký và cài đặt tài khoản

- **Đăng nhập (`/login`):** Nhập tài khoản/email/SĐT và mật khẩu (`POST /api/auth/login`). Nút `DEMO` chỉ xuất hiện trong môi trường phát triển/kiểm thử; bản production khóa tính năng này.
- **Tự đăng ký tài khoản cư dân (`/login` — chế độ đăng ký):** Gửi biểu mẫu đăng ký qua `POST /api/auth/register` (`auth-access.handlers.ts`). Tài khoản mới được tạo với **`isApproved: false`** (backend từ chối nếu căn hộ chọn đã lưu trữ hoặc đang `MAINTENANCE`). Khi chưa được Ban quản lý phê duyệt (`isApproved === false`), đăng nhập trả về **`403 Forbidden`**; các chức năng theo căn hộ cũng yêu cầu tài khoản đã được gán `roomId`.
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
  - Tạo/xem mã **VietQR** thanh toán cho hóa đơn (`GET /api/invoices/:id/vietqr` — `invoices-read.handlers.ts`, `vietqr.ts`).
  - **Hành vi khi thiếu cấu hình ngân hàng:** Nếu chưa cấu hình tài khoản ngân hàng nhận tiền (`BuildingConfig.bankId`/`bankAccountNo` hoặc `BQL_BANK_ID`/`BQL_ACCOUNT_NO`) và không bật chế độ demo (hoặc trên production), API **fail-closed với mã `HTTP 503`** (`VietQRConfigError`). Hóa đơn đã thanh toán `100%` trả `vietQrUrl: null`; hóa đơn lịch sử có số dư lẻ thập phân VND trả mã lỗi `VIETQR_FRACTIONAL_RECONCILIATION_REQUIRED`; đầu vào không hợp lệ trả `HTTP 400`.
  - **Giới hạn quan trọng:** Cổng web **không** tự động trừ tiền từ tài khoản ngân hàng hoặc ví điện tử. Sau khi chuyển khoản, việc xác nhận thanh toán phụ thuộc vào đối soát/ghi nhận của Ban quản lý.
- **Chỉ số điện / nước (`/resident/meters`):**
  - **Chức năng đang tồn tại ở chế độ chỉ đọc:** `GET /api/meters` và `GET /api/meters/readings` (`backend/src/modules/finance/meters.controller.ts`) yêu cầu chính xác quyền **`meters.view`**, và backend **tự khóa phạm vi theo `req.user.roomId`** (trả danh sách rỗng nếu chưa được gán căn hộ). Cư dân xem lịch sử theo trạng thái `APPROVED` (Đã duyệt), `PENDING_APPROVAL` (Chờ duyệt) hoặc `REJECTED` (Từ chối) và **không** có quyền ghi chỉ số (`meters.read`) hay duyệt chỉ số (`meters.approve`).
  - Nếu tài khoản chưa được cấp `meters.view`, màn hình hiển thị thông báo: *"Tài khoản của bạn chưa được cấp quyền xem chỉ số đồng hồ (meters.view)."*

## 5. Tạo yêu cầu sửa chữa, báo giá và đánh giá

Màn hình **Hỗ trợ sửa chữa (`/resident/tickets`)** gồm 3 phần thao tác:

1. **Tạo yêu cầu mới (`CreateTicketTab.tsx` — `POST /api/tickets`):**
   - Chọn loại yêu cầu: **`BUILDING_MAINTENANCE`** *(Bảo trì miễn phí — Loại A)* hoặc **`PAID_REPAIR`** *(Sửa chữa có phí — có quy trình báo giá)*.
   - Chọn mức độ ưu tiên: `LOW`, `MEDIUM`, `HIGH`, `URGENT`.
   - Đính kèm ảnh hiện trường: giao diện cư dân cho phép **tối đa `5` ảnh** (`MAX_RESIDENT_TICKET_IMAGES = 5`), định dạng **`jpg`, `jpeg`, `png`, `webp`**, tối đa **`5 MB`/ảnh**, `deliveryType = 'authenticated'` (quyền `media.upload_tickets`), tải trực tiếp lên Cloudinary qua luồng có chữ ký (`POST /api/media/signature` → upload trực tiếp → `POST /api/media/confirm`). Biểu mẫu cư dân **không hỗ trợ upload video** *(dù chính sách backend `MEDIA_PURPOSE_POLICIES.tickets` ở tầng API có khai báo video `mp4`/`mov` tối đa `20 MB`)*.
2. **Theo dõi tiến độ & báo giá (`TicketTimelineTab.tsx`):**
   - Xem chi tiết phiếu do chính tài khoản tạo (`GET /api/tickets/my-tickets`, `GET /api/tickets/:id`).
   - Với phiếu `PAID_REPAIR`, xem lịch sử phiên bản báo giá qua `TicketQuotesHistoryPanel` và phản hồi qua `POST /api/tickets/:id/quotes/:quoteId/respond` (`tickets.quotes.handlers.ts`): yêu cầu `Role.RESIDENT`, quyền `quotes.respond` và đúng chủ phiếu (`residentId === currentUser.id`); **chỉ được phản hồi `ACCEPT` hoặc `REJECT` khi phiếu đang `PENDING`, báo giá là phiên bản mới nhất đang ở trạng thái `SENT` và chưa quá hạn `validUntil`** (quá hạn trả `409 QUOTE_EXPIRED`; có thể kèm `cancelTicket: true` khi `REJECT` để hủy phiếu `PENDING`).
   - Hủy phiếu (`POST /api/tickets/:id/cancel`): cư dân **chỉ tự hủy được khi phiếu đang ở trạng thái `PENDING`**.
3. **Nghiệm thu, yêu cầu sửa lại & đánh giá (`TicketRatingTab.tsx`):**
   - Endpoint cập nhật trạng thái thực tế là **`PUT /api/tickets/:id/status`** *(không phải `PATCH`)* — cư dân tạo phiếu **không được đổi trạng thái tùy ý**. Theo state machine trong `tickets.validator.ts`, cư dân chỉ được phép thực hiện đúng **3 bước chuyển**:
     1. **`PENDING → CANCELLED`** (tự hủy phiếu chưa xử lý).
     2. **`COMPLETED → CLOSED`** (xác nhận nghiệm thu/đóng phiếu — hoặc dùng `POST /api/tickets/:id/rate` kèm điểm `1–5` và nhận xét tối đa `500` ký tự).
     3. **`COMPLETED → IN_PROGRESS`** (từ chối nghiệm thu, yêu cầu sửa lại qua giao diện).
   - **Thao tác “Yêu cầu sửa lại” trên giao diện:** Trong tab **`"Nghiệm thu & đánh giá"`** (`TicketRatingTab.tsx`), khi mở chi tiết phiếu đang ở trạng thái **`COMPLETED` (Chờ nghiệm thu)**, cư dân bấm nút **`"Yêu cầu sửa lại"`** để mở hộp thoại **`"Từ Chối Nghiệm Thu & Yêu Cầu Sửa Lại"`**, **bắt buộc nhập `"Lý do yêu cầu sửa lại"`** (`5–500` ký tự sau khi loại bỏ khoảng trắng đầu/cuối, chặn dữ liệu Base64/ký tự điều khiển; tách biệt hoàn toàn với ô nhận xét đánh giá sao). Khi xác nhận, hệ thống gửi **`PUT /api/tickets/:id/status`** với payload `{ "status": "IN_PROGRESS", "reworkReason": "..." }`:
     - Trả phiếu về trạng thái **`Đang xử lý` (`IN_PROGRESS`)** với kỹ thuật viên đang được phân công (`technicianId`, `assignedAt`, `startedAt` giữ nguyên) và đưa phiếu từ tab **`"Nghiệm thu & đánh giá"`** về tab **`"Lịch sử"`**.
     - Ghi lý do vào **`TicketHistory`** (`TICKET_REWORK_REQUESTED`, hiển thị cho cư dân chủ phiếu và nhân sự có quyền) và **`AuditLog`** (`TICKET_REWORK_REQUESTED`).
     - Gửi **thông báo bền vững trong ứng dụng (`Notification`, phạm vi `MULTI`, ưu tiên `HIGH`)** tới kỹ thuật viên đang phụ trách (hoặc hàng đợi phòng Kỹ thuật `DEPT:TECHNICAL` nếu chưa có thợ/thợ ngưng hoạt động) cùng điều phối viên/vận hành được phân quyền (`DEPT:RECEPTION`, `DEPT:OPERATIONS`), kèm đồng bộ realtime; không phát tán cho cư dân hay nhân sự không liên quan.
     - **Lưu trữ bằng chứng hoàn thành cũ:** Trước khi xóa trắng `completedAt` và `completedMediaUrl` hiện hành trên phiếu, hệ thống lưu lại hai giá trị này vào bản ghi lịch sử nội bộ (`COMPLETION_EVIDENCE_ARCHIVED`, chỉ nhân sự có quyền xem) và `AuditLog.beforeData`. Tệp media gốc (`MediaAsset`) không bị xóa.
     - **SLA giữ nguyên:** Hạn SLA hiện tại (`slaDueAt`) **không** tự động gia hạn hay đặt lại khi phiếu quay về `IN_PROGRESS`.
   - Cư dân **không** được gán thợ, bắt đầu thi công (`ASSIGNED → IN_PROGRESS`), tự báo `COMPLETED` hoặc mở lại phiếu `CLOSED`.

## 6. Cảnh báo khẩn cấp, góp ý, bảng tin và tài liệu tòa nhà

- **Khẩn cấp — SOS / Báo cháy (`/resident/emergency`):**
  - Hai nút độc lập: **SOS — Cần hỗ trợ khẩn** (`SOS`) và **Báo cháy nội bộ** (`FIRE_ALARM`), có hộp thoại xác nhận trước khi gửi (`POST /api/emergency-alerts`, yêu cầu `Role.RESIDENT`, `emergency.trigger`, tài khoản `isApproved` và `isActive`), kèm mô tả tùy chọn (tối đa `500` ký tự) và lịch sử trạng thái tiếp nhận (`GET /api/emergency-alerts`). Không có API xóa cảnh báo.
  - **Định tuyến nội bộ (`emergency.controller.ts` & `emergency.service.ts`):** `FIRE_ALARM` phát tới **An ninh, Ban quản lý và Kỹ thuật**; `SOS` phát tới **An ninh và Ban quản lý** (nhân sự kỹ thuật không có `emergency.acknowledge` chỉ xem `FIRE_ALARM`).
  - **Cảnh báo an toàn bắt buộc:** Tính năng này **chỉ gửi cảnh báo nội bộ trong tòa nhà**; **KHÔNG tự động gọi `114`, `113`, `115` hay kết nối tủ báo cháy vật lý**.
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
