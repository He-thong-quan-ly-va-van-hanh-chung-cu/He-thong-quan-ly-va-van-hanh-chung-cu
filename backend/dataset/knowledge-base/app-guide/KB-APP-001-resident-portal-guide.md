---
isTemplate: false
doNotIndex: true
docId: "KB-APP-001"
title: "Hướng dẫn sử dụng Resident Web Portal"
category: "app-guide"
buildingDocumentCategory: "RESIDENT_INFO"
version: 3
effectiveFrom: null
effectiveTo: null
legalCutoffDate: "2026-12-31"
visibility: "RESIDENTS"
status: "DRAFT"
reviewStatus: "PENDING_REVIEW"
sourceAuthority: "Hệ thống Quản lý và Vận hành Chung cư (Product Codebase)"
sourceReference: "Verified codebase at commit 301173aeae51d7a20cca970caec74e33652d1b5a (0 app code changes vs f47e163 in web/ and backend/src/)"
sourceIds: []
excludedSourceIds:
  - "SRC-LAW-HOUSING-56-2026"
  - "SRC-LAW-PCCC-42-2026"
  - "SRC-PERSONAL-DATA-LAW-91-2025"
approvedBy: null
lastReviewedAt: null
reviewFlags:
  - "PORTAL_OWNER_REVIEW_REQUIRED"
sections:
  - sectionId: "SEC-01"
    heading: "Phạm vi tài liệu, mô hình 3 actor và điều kiện truy cập"
    summary: "Tách bạch hướng dẫn ứng dụng với pháp luật, xác nhận mô hình 3 actor hoạt động và 9 tuyến /resident/*."
  - sectionId: "SEC-02"
    heading: "Đăng nhập, tự đăng ký, trung tâm thông báo và bảo mật tài khoản"
    summary: "Đăng nhập/đăng ký, /notifications, /resident/notifications, /account và ResidentSettingsModal."
  - sectionId: "SEC-03"
    heading: "Tổng quan và thông tin căn hộ"
    summary: "Trang /resident/dashboard và /resident/apartment (hộ gia đình, phương tiện)."
  - sectionId: "SEC-04"
    heading: "Hóa đơn, thanh toán VietQR và chỉ số điện/nước"
    summary: "Trang /resident/invoices và /resident/meters (yêu cầu quyền meters.view)."
  - sectionId: "SEC-05"
    heading: "Hỗ trợ sửa chữa, báo giá, nghiệm thu và yêu cầu sửa lại"
    summary: "Trang /resident/tickets: Loại A/B, tối đa 5 ảnh, báo giá, hủy phiếu, chấm sao và reworkReason bắt buộc."
  - sectionId: "SEC-06"
    heading: "Cảnh báo khẩn cấp, góp ý và tài liệu tòa nhà"
    summary: "Các trang /resident/emergency, /resident/feedback và /resident/documents."
  - sectionId: "SEC-07"
    heading: "Xử lý lỗi thường gặp, giới hạn tính năng và ranh giới tri thức (6 nhóm)"
    summary: "Mã lỗi HTTP 401/403/409/429, tính năng chưa có và tách bạch dữ liệu cá nhân."
---

> **CẢNH BÁO BẢN NHÁP (`status: DRAFT`, `reviewStatus: PENDING_REVIEW`, `doNotIndex: true`):**
> Tài liệu này là **hướng dẫn sử dụng ứng dụng**, được đối chiếu trực tiếp với mã nguồn thực tế tại commit **`301173aeae51d7a20cca970caec74e33652d1b5a`** (xác minh `git diff f47e163..301173a -- web/ backend/src/` = **0 thay đổi mã nguồn ứng dụng**, ngày **`2026-12-31`**). Tài liệu **KHÔNG** phải văn bản pháp luật, **CHƯA được phê duyệt** và **KHÔNG được đưa vào resident retrieval**. Cần cập nhật lại mỗi khi tuyến đường, quyền truy cập, giới hạn validation hoặc luồng API của Resident Web Portal thay đổi.

## Lịch sử phiên bản (Revision History)

| Phiên bản | Ngày cập nhật | Tóm tắt thay đổi | Trạng thái |
| :---: | :---: | :--- | :---: |
| `v1` | `2026-12-30` | Biên soạn từ commit `6953abc...` và cập nhật bước đầu theo `be07125...`. | `DRAFT` |
| `v2` | `2026-12-31` | Đồng bộ hoàn toàn theo baseline **`f47e163e5a118229bb80b8c334f136f944382782`** (sau `KM-ADMIN-02B` và `ACTOR-3ACTOR-01B`): xác nhận **mô hình 3 actor hoạt động (`ADMIN`, `STAFF`, `RESIDENT` — `BQT` đã ngừng hoạt động)**; bổ sung trang `/account` và `/notifications`; tách bạch rõ với tri thức pháp luật (`sourceIds: []`); thêm `reviewStatus: PENDING_REVIEW`, Ranh giới tri thức 6 nhóm và Bảng truy vết nguồn đầy đủ. | `DRAFT` / `PENDING_REVIEW` |
| `v3` | `2026-12-31` | Xác minh đối chiếu tại commit **`301173aeae51d7a20cca970caec74e33652d1b5a`** (`PUBLIC-KB-02A`, xác nhận `0` thay đổi ứng dụng trong `web/` và `backend/src/` từ `f47e163`); bổ sung ràng buộc mật khẩu mới (`6–100` ký tự, tối đa `72` byte UTF-8) và endpoint danh sách phiên `GET /api/auth/sessions` tại `/account`. | `DRAFT` / `PENDING_REVIEW` |

## 1. Phạm vi tài liệu, mô hình 3 actor và điều kiện truy cập

- **Tách biệt với kiến thức pháp luật:** Tài liệu chỉ mô tả chức năng **đã được triển khai trên mã nguồn** của Resident Web Portal. Không suy diễn tính năng ứng dụng từ Luật Nhà ở hay quy định pháp luật nào.
- **Mô hình 3 vai trò chính thức của hệ thống:** Hệ thống chỉ có **3 actor tài khoản hoạt động**: **`ADMIN`**, **`STAFF`** (7 phòng ban: Lễ tân, Kỹ thuật, An ninh, Kế toán, Vận hành, Khác, Chưa phân bổ) và **`RESIDENT`**. `BQT` (Ban quản trị) là khái niệm trong pháp luật, **không phải** actor tài khoản đang hoạt động trong phần mềm.
- **Điều kiện truy cập:** Các tuyến `/resident/*` dành riêng cho vai trò **`RESIDENT`** (`RequireRole allowedRoles={['RESIDENT']}` trong `web/src/routes/AppRoutes.tsx`): `/resident/dashboard`, `/resident/apartment`, `/resident/documents`, `/resident/tickets`, `/resident/emergency`, `/resident/invoices`, `/resident/meters`, `/resident/feedback` và `/resident/notifications` *(tuyến cũ `/resident/profile` tự chuyển hướng về `/resident/dashboard`)*. Ngoài ra cư dân dùng chung `/notifications` và `/account`.

## 2. Đăng nhập, tự đăng ký, trung tâm thông báo và bảo mật tài khoản

- **Đăng nhập (`/login`):** Nhập tài khoản/email/SĐT và mật khẩu (`POST /api/auth/login`). Nút `DEMO` chỉ phục vụ môi trường phát triển/kiểm thử; bản production khóa tính năng này.
- **Tự đăng ký tài khoản cư dân (`/login`):** Gửi biểu mẫu qua `POST /api/auth/register`. Tài khoản mới tạo ở trạng thái **`isApproved: false`** (từ chối nếu căn hộ đã lưu trữ hoặc đang `MAINTENANCE`). Khi chưa được `ADMIN`/`STAFF` phê duyệt, đăng nhập trả về **`403 Forbidden`**; các màn hình theo căn hộ cũng yêu cầu đã được gán `roomId`.
- **Tài khoản & Bảo mật (`/account` và `ResidentSettingsModal.tsx`):** Xem/cập nhật hồ sơ cá nhân (`GET/PUT /api/auth/me`), đổi mật khẩu (`PUT /api/auth/change-password`; **mật khẩu mới `6–100` ký tự, tối đa `72` byte UTF-8**), xem danh sách phiên đăng nhập đang hoạt động tại `/account` (`GET /api/auth/sessions`) và đăng xuất (`POST /api/auth/logout`).
- **Bảng tin & Trung tâm thông báo (`/resident/notifications` và `/notifications`):** Xem thông báo mới, đánh dấu đã đọc từng mục (`PATCH /api/notifications/:id/read`) hoặc đọc tất cả (`POST /api/notifications/read-all`). Trạng thái đã đọc được lưu bền vững trên PostgreSQL và đồng bộ realtime giữa nhiều trình duyệt.

## 3. Tổng quan và thông tin căn hộ

- **Tổng quan cư dân (`/resident/dashboard`):** Hiển thị lối tắt dịch vụ nhanh, giao dịch thanh toán gần nhất, chỉ số điện/nước mới nhất (nếu có quyền `meters.view`), thông báo và tài liệu công khai gần đây.
- **Căn hộ của tôi (`/resident/apartment`):** Xem thông tin căn hộ đang gắn (`GET /api/rooms/:id`); xem và gửi yêu cầu đăng ký **thành viên hộ gia đình** (`GET/POST /api/households`) hoặc **phương tiện** (`GET/POST /api/vehicles`) — việc phê duyệt, từ chối hoặc thu hồi do nhân sự được phân quyền (`STAFF`/`ADMIN`) thực hiện.

## 4. Hóa đơn, thanh toán VietQR và chỉ số điện/nước

- **Hóa đơn của tôi (`/resident/invoices`):** Tra cứu danh sách hóa đơn, số tiền còn phải nộp (`GET /api/invoices/my-invoice`) và xem mã **VietQR** thanh toán (`GET /api/invoices/:id/vietqr`).
  - *Khi chưa cấu hình ngân hàng tòa nhà:* Trên môi trường production (hoặc khi không bật demo), API trả **`HTTP 503`** (`VietQRConfigError`). Hóa đơn đã thanh toán `100%` trả `vietQrUrl: null`; số dư lẻ thập phân VND lịch sử trả `VIETQR_FRACTIONAL_RECONCILIATION_REQUIRED`.
  - *Giới hạn:* Cổng web **không** tự động trừ tiền từ tài khoản ngân hàng/ví điện tử; trạng thái đã thu tiền do bộ phận kế toán đối soát và ghi nhận.
- **Chỉ số điện / nước (`/resident/meters`):** Chế độ **chỉ đọc**, yêu cầu quyền **`meters.view`**; backend tự khóa phạm vi theo `req.user.roomId`. Cư dân xem lịch sử theo trạng thái `APPROVED`, `PENDING_APPROVAL`, `REJECTED` và không có quyền ghi/duyệt chỉ số. Nếu chưa được cấp quyền, màn hình báo: *"Tài khoản của bạn chưa được cấp quyền xem chỉ số đồng hồ (meters.view)."*

## 5. Hỗ trợ sửa chữa, báo giá, nghiệm thu và yêu cầu sửa lại

Màn hình **Hỗ trợ sửa chữa & sự cố (`/resident/tickets`)** gồm đúng **3 tab**:

1. **Báo sự cố mới (`CreateTicketTab.tsx` — `POST /api/tickets`):**
   - Chọn loại yêu cầu: **`BUILDING_MAINTENANCE`** *(Sự cố chung cư — Loại A · Miễn phí)* hoặc **`PAID_REPAIR`** *(Sửa chữa có phí — Loại B · Cần báo giá)*.
   - Chọn mức độ ưu tiên (`LOW`, `MEDIUM`, `HIGH`, `URGENT`), danh mục sự cố, vị trí (căn hộ của tôi hoặc khu vực chung).
   - Đính kèm ảnh hiện trạng: tối đa **`5` ảnh**, định dạng **JPG, PNG, WebP** (tối đa `5 MB`/ảnh, tải trực tiếp có chữ ký qua `/api/media/signature` và `/api/media/confirm`, có xem phóng to). Biểu mẫu cư dân **không hỗ trợ upload video**.
   - Khi gửi phiếu có khóa chống gửi trùng lặp (`Idempotency-Key`).
2. **Nghiệm thu & đánh giá (`TicketRatingTab.tsx` — phiếu ở trạng thái `COMPLETED`):**
   - **Đồng ý nghiệm thu:** Chấm **`1–5` sao**, nhập nhận xét (tùy chọn, tối đa `500` ký tự), tích xác nhận kiểm tra và gửi `POST /api/tickets/:id/rate` để đóng phiếu (`COMPLETED → CLOSED`).
   - **Từ chối nghiệm thu (`Yêu cầu sửa lại`):** Bấm nút **`"Yêu cầu sửa lại"`** để mở hộp thoại **`"Từ Chối Nghiệm Thu & Yêu Cầu Sửa Lại"`**, **bắt buộc nhập Lý do yêu cầu sửa lại (`5–500` ký tự)** (tách biệt với nhận xét đánh giá). Khi xác nhận, ứng dụng gọi **`PUT /api/tickets/:id/status`** với `{ "status": "IN_PROGRESS", "reworkReason": "..." }`:
     - Trả phiếu về **`IN_PROGRESS`** (giữ nguyên kỹ thuật viên đang phụ trách nếu có) và chuyển phiếu sang tab **`Lịch sử`**.
     - Ghi lý do vào `TicketHistory` và `AuditLog` (`TICKET_REWORK_REQUESTED`).
     - Gửi **thông báo bền vững (`Notification`, ưu tiên `HIGH`)** kèm đồng bộ realtime tới kỹ thuật viên đang phụ trách (hoặc phòng Kỹ thuật `DEPT:TECHNICAL` nếu chưa có thợ/thợ ngưng hoạt động) và nhân sự điều phối (`DEPT:RECEPTION`, `DEPT:OPERATIONS`).
     - Lưu trữ bằng chứng hoàn thành lịch sử (`COMPLETION_EVIDENCE_ARCHIVED`, chỉ nhân sự có quyền xem) trước khi xóa trường hoàn thành hiện hành (`completedAt`, `completedMediaUrl`) trên phiếu; không xóa tệp `MediaAsset` gốc; hạn SLA (`slaDueAt`) không tự gia hạn.
3. **Lịch sử (`TicketTimelineTab.tsx`):**
   - Theo dõi tiến độ phiếu (`GET /api/tickets/my-tickets`, `GET /api/tickets/:id`); hủy phiếu khi đang ở trạng thái **`PENDING`** (`POST /api/tickets/:id/cancel`).
   - Với phiếu **`PAID_REPAIR`**: xem lịch sử báo giá (`TicketQuotesHistoryPanel`) và phản hồi **`ACCEPT`** / **`REJECT`** qua `POST /api/tickets/:id/quotes/:quoteId/respond` khi phiếu đang `PENDING`, báo giá là phiên bản mới nhất ở trạng thái `SENT` và chưa quá hạn `validUntil`. Phiếu không được phân công thi công trước khi cư dân chấp nhận báo giá.

## 6. Cảnh báo khẩn cấp, góp ý và tài liệu tòa nhà

- **Khẩn cấp — SOS / Báo cháy (`/resident/emergency`):** Hai nút độc lập **`SOS`** và **`FIRE_ALARM`** kèm hộp thoại xác nhận trước khi gửi (`POST /api/emergency-alerts`, không có API xóa). `FIRE_ALARM` phát tới An ninh, Ban quản lý và Kỹ thuật; `SOS` phát tới An ninh và Ban quản lý.
  - **Cảnh báo an toàn quan trọng:** Tính năng này **CHỈ gửi cảnh báo nội bộ trong tòa nhà**, **KHÔNG tự động gọi `114`, `113`, `115` hay kết nối tủ báo cháy vật lý**. Trong tình huống khẩn cấp thực tế, hãy gọi trực tiếp số khẩn cấp bên ngoài và nhấn nút báo cháy vật lý tại hành lang.
- **Góp ý của tôi (`/resident/feedback`):** Gửi góp ý mới (`POST /api/feedback`, tiêu đề tối đa `200` ký tự, nội dung tối đa `2.000` ký tự) và xem phản hồi (`GET /api/feedback/my-feedback`).
- **Nội Quy & Tài Liệu Tòa Nhà (`/resident/documents`):** Tìm kiếm và lọc theo 7 danh mục công khai (`REGULATIONS`, `UTILITY_GUIDE`, `VEHICLE_PROCESS`, `MOVE_IN_OUT`, `FIRE_SAFETY`, `RESIDENT_INFO`, `OTHER`), đọc nội dung và tải tệp đính kèm có chữ ký (`GET /api/documents/:id/download`). Hệ thống chỉ hiển thị tài liệu **`PUBLISHED`**, **`visibility = RESIDENTS`**, **không bao gồm `INTERNAL_SOP`**, và còn trong cửa sổ hiệu lực UTC.

## 7. Xử lý lỗi thường gặp, giới hạn tính năng và ranh giới tri thức (6 nhóm)

- **Mã lỗi thường gặp:** `401` (phiên hết hạn — đăng nhập lại); `403` (thiếu quyền như `meters.view`, chưa duyệt tài khoản hoặc truy cập ngoài phạm vi căn hộ); `409` (xung đột trạng thái hoặc đang xử lý yêu cầu trùng lặp — tải lại trang); `429` (gửi quá nhiều yêu cầu liên tiếp — chờ một lát rồi thử lại).
- **Tính năng CHƯA có (không mô tả như đang hoạt động):** Cổng thanh toán thẻ/ví tự động; upload video khi cư dân tạo ticket; đặt tiện ích (bể bơi/BBQ/sân tập); diễn đàn/chat cộng đồng; giao diện **AI Resident Assistant / Chatbot** (chưa triển khai trong giai đoạn hiện tại).

### Ranh giới tri thức (6 nhóm tách bạch)

| Nhóm tri thức | Phạm vi áp dụng trong tài liệu này |
| :--- | :--- |
| **1. Quy định pháp luật quốc gia (`TRỰC_TIẾP_PHÁP_LUẬT`)** | Không trích dẫn luật trong tài liệu này — xem `KB-REG-001`, `KB-REG-002`, `KB-REP-001`, `KB-FIRE-001`. |
| **2. Hướng dẫn sử dụng ứng dụng (`HƯỚNG_DẪN_ỨNG_DỤNG`)** | Toàn bộ chức năng, tuyến đường, giới hạn validation và thông báo đã xác minh trực tiếp từ mã nguồn commit `301173a` (`0` diff ứng dụng từ `f47e163`). |
| **3. Thực hành khuyến nghị (`KHUYẾN_NGHỊ`)** | Nên đính kèm ảnh chụp rõ nét hiện trạng sự cố và mô tả cụ thể vị trí hỏng để rút ngắn thời gian khảo sát. |
| **4. Chính sách / nội quy riêng tòa nhà (`CHÍNH_SÁCH_TÒA_NHÀ`)** | **Chưa có dữ liệu (`MISSING_BUILDING_SOURCE`):** số tài khoản ngân hàng thu phí thực tế, biểu phí, hotline trực tòa nhà. |
| **5. Quy trình nội bộ nhân sự (`INTERNAL_SOP` / `STAFF_ONLY`)** | Màn hình quản trị nhân sự, phân quyền, kho, kế toán, kiểm duyệt tri thức AI của `ADMIN`/`STAFF` — không đưa vào tài liệu cư dân. |
| **6. Dữ liệu vận hành cá nhân của cư dân** | Hóa đơn, chỉ số đồng hồ, phiếu sửa chữa, hộ gia đình, phương tiện, cảnh báo khẩn cấp — **chỉ phục vụ qua API đã xác thực**, chịu quản trị dữ liệu nội bộ theo Luật `91/2025/QH15` (`SRC-PERSONAL-DATA-LAW-91-2025`, `INTERNAL_GOVERNANCE`), **tuyệt đối không đưa vào tri thức RAG dùng chung**. |

## Bảng truy vết nguồn (Source Traceability Table)

| Mục / Đoạn | Phân loại nguồn | `Source ID` / Tham chiếu mã nguồn | Tệp / Tuyến / Endpoint đã xác minh | Trạng thái tại `2026-12-31` | Ghi chú kiểm duyệt |
| :--- | :--- | :--- | :--- | :--- | :--- |
| S1 (Mục 1) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff vs `f47e163`; không dùng `SRC-*` pháp luật)* | `web/src/routes/AppRoutes.tsx`, `web/src/constants/menu.ts` | Hiện hành trên phần mềm | Xác nhận 3 actor (`ADMIN`/`STAFF`/`RESIDENT`) |
| S2 (Mục 2) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` | `/login`, `/account` (`GET /api/auth/sessions`), `/notifications`, `/resident/notifications`, `ResidentSettingsModal.tsx` | Hiện hành trên phần mềm | Mật khẩu `6–100` ký tự, max `72` byte UTF-8 |
| S3 (Mục 3) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff ứng dụng từ `f47e163`)* | `ResidentDashboardPage.tsx`, `ResidentApartmentPage.tsx` | Hiện hành trên phần mềm | Khóa phạm vi theo `roomId` |
| S4 (Mục 4) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff ứng dụng từ `f47e163`)* | `ResidentInvoicesPage.tsx`, `ResidentMetersPage.tsx`, `meters.controller.ts` | Hiện hành trên phần mềm | VietQR fail-closed `HTTP 503`; yêu cầu `meters.view` |
| S5 (Mục 5) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff ứng dụng từ `f47e163`)* | `ResidentTicketsPage.tsx`, `CreateTicketTab.tsx`, `TicketRatingTab.tsx`, `TicketTimelineTab.tsx`, `TicketQuotesHistoryPanel.tsx` | Hiện hành trên phần mềm | Đã cập nhật luồng `Yêu cầu sửa lại` (`reworkReason` + thông báo bền vững) |
| S6 (Mục 6) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff ứng dụng từ `f47e163`)* | `ResidentEmergencyPage.tsx`, `ResidentFeedbackPage.tsx`, `ResidentDocumentsPage.tsx` | Hiện hành trên phần mềm | `FIRE_ALARM` không tự gọi `114`; chặn `INTERNAL_SOP` |
| S7 (Mục 7) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn commit `301173a` *(0 diff ứng dụng từ `f47e163`)* | Tổng hợp mã lỗi HTTP, giới hạn tính năng & ranh giới 6 nhóm | Hiện hành trên phần mềm | Dữ liệu cá nhân không vào RAG dùng chung |
