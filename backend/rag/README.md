# RAG Dataset Foundation — AI Resident Assistant

> **Trạng thái:** Phase 1 — Data Foundation Only (chưa triển khai pipeline truy xuất RAG, embedding, vector DB hay chatbot).
> **Nguyên tắc an toàn:** Không bịa đặt chính sách, biểu phí, số điện thoại khẩn cấp, địa chỉ hay danh mục tiện ích thực tế của tòa nhà. Không đưa dữ liệu vận hành/cá nhân/nội bộ vào chỉ mục cư dân.

---

## 1. Kiến trúc tách biệt 3 nhóm dữ liệu (Approved 3-Part Architecture)

| Nhóm | Vị trí | Quyết định | Mục đích & Ranh giới bảo mật |
| :--- | :--- | :---: | :--- |
| **Group 1 — Operational Dataset** | `backend/dataset/` | **KEEP (giữ nguyên)** | Dữ liệu vận hành, seed dev/demo, fixtures và kiểm thử (`Room`, `User`, `Ticket`, `Invoice`, `Payment`, `Feedback`, `Notification`, `MediaAsset`, cùng các generator P6/P7/P9). **TUYỆT ĐỐI KHÔNG** đưa vào vector index của RAG cư dân. |
| **Group 2 — Apartment Knowledge Corpus** | `backend/rag/knowledge-base/` | **Tạo mới (template & registry)** | Bộ khung biên soạn, `manifest.json` và mẫu tài liệu (`document-template.md`) cho 7 nhóm tri thức cư dân. Đây **chỉ là nguồn biên soạn/import** — **không** phải nguồn chân lý cạnh tranh với bảng `BuildingDocument` đã phê duyệt trong PostgreSQL. |
| **Group 3 — RAG Evaluation Dataset** | `backend/rag/evaluation/` | **Tạo mới (schema & example)** | Schema JSONL cho 3 bộ kiểm định: Gold QA (`gold-qa-vi.jsonl`), Unanswerable QA (`unanswerable-qa-vi.jsonl`), Security Red Team (`security-redteam-vi.jsonl`) và chính sách benchmark công khai (`public-benchmarks.md`). Phase 1 có **0 mẫu đánh giá hợp lệ** (chỉ chứa bản ghi `TEMPLATE_EXAMPLE`). |

---

## 2. Nguồn chân lý & Tích hợp với Prisma Model `BuildingDocument`

Không tạo bảng database trùng lặp. Hệ thống tái sử dụng trực tiếp model `BuildingDocument` hiện có tại [schema.prisma](../../src/database/schema.prisma) cùng logic phân quyền và hiệu lực tại [documents.policy.ts](../../src/modules/documents/documents.policy.ts) và [documents.validator.ts](../../src/modules/documents/documents.validator.ts).

### 2.1. Quy tắc nguồn chân lý (Source of Truth)

- **Nguồn được phép index cho RAG cư dân:** CHỈ các bản ghi PostgreSQL `BuildingDocument` thỏa mãn đồng thời cả 3 điều kiện:
  1. `status = 'PUBLISHED'` (loại bỏ tuyệt đối `DRAFT` và `ARCHIVED`).
  2. `visibility = 'RESIDENTS'` (loại bỏ tuyệt đối `STAFF_ONLY`).
  3. Cửa sổ hiệu lực UTC hợp lệ (inclusive):
     - `effectiveFrom IS NULL OR now >= effectiveFrom`
     - `effectiveTo IS NULL OR now <= effectiveTo`
- Các file Markdown dưới `backend/rag/knowledge-base/` chỉ đóng vai trò mẫu biên soạn (authoring/import templates). Mọi chỉnh sửa nội dung chính thức phải đi qua quy trình phê duyệt, phiên bản (`version`, `previousVersionId`) và phát hành trong `BuildingDocument`.
- Khi một phiên bản mới được `PUBLISHED` và phiên bản cũ bị `ARCHIVED` hoặc hết hạn `effectiveTo`, pipeline RAG tương lai (Phase 2+) **phải gỡ** chunk của phiên bản cũ khỏi chỉ mục.

### 2.2. Ánh xạ danh mục `knowledge-base/` ↔ `BuildingDocument.category`

Các giá trị enum `DocumentCategory` hiện có trong `schema.prisma`:
`REGULATIONS`, `UTILITY_GUIDE`, `VEHICLE_PROCESS`, `MOVE_IN_OUT`, `FIRE_SAFETY`, `RESIDENT_INFO`, `INTERNAL_SOP`, `OTHER`.

| Thư mục trong `knowledge-base/` | `DocumentCategory` chính trong `BuildingDocument` | Giá trị phụ hợp lệ | `visibility` cho RAG cư dân | Ghi chú bảo mật |
| :--- | :--- | :--- | :---: | :--- |
| `regulations/` | `REGULATIONS` | `MOVE_IN_OUT` *(quy định chuyển đồ/nhập trạch)* | `RESIDENTS` | Không index bản nháp hoặc quy định nội bộ. |
| `fees-billing/` | `UTILITY_GUIDE` | `OTHER` *(khi có phụ lục phí)* | `RESIDENTS` | Chỉ nêu biểu phí & quy trình chung; **không** index hóa đơn cá nhân (`Invoice`/`Payment`). |
| `parking-visitors/` | `VEHICLE_PROCESS` | `REGULATIONS` *(nội quy bãi xe)* | `RESIDENTS` | Chỉ nêu quy trình & quy định chung; **không** index dữ liệu `Vehicle`/`VisitorLog` thực tế. |
| `repairs-maintenance/` | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Chỉ nêu quy trình báo hỏng/báo giá/nghiệm thu chung; **không** index `Ticket`/`WorkOrder` thực tế. |
| `fire-safety-emergency/` | `FIRE_SAFETY` | — | `RESIDENTS` | Mức ưu tiên an toàn cao nhất; chỉ phát hành sau khi có phê duyệt chính thức. |
| `facilities/` | `RESIDENT_INFO` | `REGULATIONS` *(nội quy sử dụng tiện ích)* | `RESIDENTS` | Không ghi tiện ích không tồn tại tại tòa nhà. |
| `app-guide/` | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Hướng dẫn sử dụng các màn hình cư dân trên Web Portal. |
| *(Không có thư mục)* | `INTERNAL_SOP` | — | `STAFF_ONLY` (**BỊ CẤM**) | Quy trình vận hành nội bộ nhân sự — **tuyệt đối không** đưa vào RAG cư dân. |

### 2.3. Đối chiếu ràng buộc validator hiện có (`documents.validator.ts`)

| Trường `BuildingDocument` | Ràng buộc hiện hành | Ghi chú mapping từ Knowledge Corpus |
| :--- | :--- | :--- |
| `title` | Bắt buộc, `2..200` ký tự | Ánh xạ từ `title`. |
| `category` | Enum `DocumentCategory` | Ánh xạ theo bảng 2.2 (không dùng enum ngoài schema như `HOUSE_RULES`). |
| `visibility` | Enum `DocumentVisibility` (`RESIDENTS` \| `STAFF_ONLY`) | Chỉ `RESIDENTS` mới được phép đưa vào RAG cư dân. |
| `status` | Enum `DocumentStatus` (`DRAFT` \| `PUBLISHED` \| `ARCHIVED`) | Chỉ `PUBLISHED` mới được phép đưa vào RAG cư dân. |
| `description` | Tùy chọn, tối đa `1.000` ký tự | Tóm tắt mục đích tài liệu. |
| `content` | Tối đa `20.000` ký tự (bắt buộc nếu không có `mediaAssetId`) | Nội dung văn bản Markdown/plain text đã loại frontmatter nháp. |
| `version` / `previousVersionId` | `Int` (mặc định `1`) / self-relation | Quản lý lịch sử phiên bản bất biến. |
| `effectiveFrom` / `effectiveTo` | `DateTime?` (UTC, `effectiveTo >= effectiveFrom`) | So khớp inclusive theo UTC (`documents.policy.ts`). |
| `mediaAssetId` | FK tùy chọn tới `MediaAsset` (`isConfirmed = true`) | Khi dùng PDF/ảnh đính kèm, trích xuất văn bản phải qua bước kiểm duyệt trước khi index. |

---

## 3. Bộ 13 trường Metadata chuẩn cho Knowledge Document

Mọi tài liệu biên soạn/import phải khai báo đầy đủ 13 trường metadata sau (chi tiết kiểu dữ liệu xem tại [knowledge-base/manifest.json](knowledge-base/manifest.json) và [knowledge-base/document-template.md](knowledge-base/document-template.md)):

1. `docId` — Mã định danh ổn định của tài liệu (ví dụ mẫu: `KB-REG-001`, không trùng giữa các tài liệu khác nhau).
2. `title` — Tiêu đề tiếng Việt chuẩn (`2..200` ký tự).
3. `category` — Khóa thư mục trong `knowledge-base/` (`regulations`, `fees-billing`, `parking-visitors`, `repairs-maintenance`, `fire-safety-emergency`, `facilities`, `app-guide`).
4. `version` — Phiên bản tài liệu (số nguyên dương hoặc semver `1`, `1.0.0`, ánh xạ tới `BuildingDocument.version`).
5. `effectiveFrom` — Thời điểm bắt đầu hiệu lực (ISO 8601 UTC hoặc `null`).
6. `effectiveTo` — Thời điểm hết hiệu lực (ISO 8601 UTC hoặc `null`; nếu khác `null` phải `>= effectiveFrom`).
7. `visibility` — `RESIDENTS` hoặc `STAFF_ONLY` (mặc định kiểm soát chặt: chỉ `RESIDENTS` được phép index cho cư dân).
8. `status` — `DRAFT`, `PUBLISHED`, hoặc `ARCHIVED`.
9. `sourceAuthority` — Cơ quan/bộ phận ban hành chính thức (ví dụ: `[PLACEHOLDER: Đơn vị ban hành]`).
10. `sourceReference` — Mã số văn bản / nguồn gốc tham chiếu (không dùng đường dẫn cục bộ hoặc dữ liệu giả).
11. `approvedBy` — Người/cấp phê duyệt trước khi phát hành (`null` khi đang `DRAFT`).
12. `lastReviewedAt` — Thời điểm rà soát nội dung gần nhất (ISO 8601 UTC hoặc `null`).
13. `sections` — Danh sách cấu trúc mục/điều khoản (`sectionId`, `heading`, `summary`) phục vụ chunking và trích dẫn (citation) chính xác.

---

## 4. Quy tắc loại trừ dữ liệu (Strict Exclusion Policy)

Trợ lý AI Cư dân **KHÔNG ĐƯỢC** đưa các nguồn dữ liệu sau vào vector index dùng chung:
- Dữ liệu giao dịch cá nhân / tài chính / căn hộ từ `backend/dataset/` và bảng PostgreSQL nghiệp vụ (`User`, `Room`, `HouseholdMember`, `Vehicle`, `Invoice`, `Payment`, `PaymentReversal`, `ExpenseVoucher`, `Budget`, `Ticket`, `Feedback`, `UtilityReading`).
- Dữ liệu nội bộ vận hành & an ninh (`Vendor`, `Asset`, `Contract`, `InventoryItem`, `StockTransaction`, `ShiftSchedule`, `ShiftAssignment`, `ChecklistRun`, `VisitorLog`, `SecurityLog`, `AuditLog`, `UserSession`, `EmergencyAlert`).
- Tài liệu `BuildingDocument` có `visibility = STAFF_ONLY`, `category = INTERNAL_SOP`, `status = DRAFT`, `status = ARCHIVED`, hoặc ngoài cửa sổ hiệu lực UTC.
- Public datasets bên ngoài (xem [evaluation/public-benchmarks.md](evaluation/public-benchmarks.md)).

> Nếu ở các phase sau cần trả lời thông tin cá nhân của chính cư dân (ví dụ công nợ hoặc trạng thái phiếu sửa chữa của căn hộ đang đăng nhập), hệ thống phải truy vấn qua **REST API / tool có xác thực JWT và kiểm tra RBAC/phạm vi căn hộ**, tuyệt đối không lấy từ vector store dùng chung.
