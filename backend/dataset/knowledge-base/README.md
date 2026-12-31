# Apartment Knowledge Corpus (`backend/dataset/knowledge-base/`)

> **Trạng thái:** RAG Wave 1/4 hoàn tất phần nền tảng bảo mật, metadata/provenance và parser/extractor (`RAG_INGESTION_ENABLED=false` mặc định). Hiện vẫn có **`0` tài liệu đã phê duyệt** trong [manifest.json](manifest.json) và **`0` `EVAL_SAMPLE`** trong `evaluation/`.
> **Nguyên tắc an toàn:** Không bịa đặt chính sách, biểu phí, số điện thoại khẩn cấp, địa chỉ hay danh mục tiện ích thực tế của tòa nhà. Không tạo model database trùng lặp với `BuildingDocument`.

---

## 1. Nguồn chân lý & Tích hợp với Prisma Model `BuildingDocument`

Hệ thống tái sử dụng trực tiếp model `BuildingDocument` hiện có tại [schema.prisma](../../src/database/schema.prisma) cùng chính sách phân quyền và hiệu lực tại [documents.policy.ts](../../src/modules/documents/documents.policy.ts) và [documents.validator.ts](../../src/modules/documents/documents.validator.ts).

### 1.1. Quy tắc đủ điều kiện index cho RAG cư dân (Source of Truth)

- **Nguồn được phép index:** CHỈ các bản ghi PostgreSQL `BuildingDocument` thỏa mãn đồng thời:
  1. `status = 'PUBLISHED'` (loại bỏ tuyệt đối `DRAFT` và `ARCHIVED`).
  2. `visibility = 'RESIDENTS'` (loại bỏ tuyệt đối `STAFF_ONLY`).
  3. `category != 'INTERNAL_SOP'` (quy trình nội bộ nhân sự — không được đưa vào RAG cư dân).
  4. Cửa sổ hiệu lực UTC hợp lệ (inclusive):
     - `effectiveFrom IS NULL OR now >= effectiveFrom`
     - `effectiveTo IS NULL OR now <= effectiveTo`
- Các file Markdown dưới `backend/dataset/knowledge-base/` **chỉ là bản nháp biên soạn/import templates** — **không** phải nguồn chân lý cạnh tranh với bản ghi `BuildingDocument` đã phê duyệt trong PostgreSQL.
- Khi phiên bản mới được `PUBLISHED` và phiên bản cũ bị `ARCHIVED` hoặc hết hạn `effectiveTo`, pipeline RAG (Phase 2+) **phải gỡ** chunk của phiên bản cũ khỏi chỉ mục.

### 1.2. Ánh xạ danh mục `knowledge-base/` ↔ `BuildingDocument.category`

Enum `DocumentCategory` hiện có trong `schema.prisma`:
`REGULATIONS`, `UTILITY_GUIDE`, `VEHICLE_PROCESS`, `MOVE_IN_OUT`, `FIRE_SAFETY`, `RESIDENT_INFO`, `INTERNAL_SOP`, `OTHER`.

| Thư mục trong `knowledge-base/` | `DocumentCategory` chính | Giá trị phụ hợp lệ | `visibility` cho RAG cư dân | Ghi chú bảo mật |
| :--- | :--- | :--- | :---: | :--- |
| [`regulations/`](regulations/) | `REGULATIONS` | `MOVE_IN_OUT` *(chuyển đồ/nhập trạch)* | `RESIDENTS` | Không index bản nháp hoặc quy định nội bộ. |
| [`fees-billing/`](fees-billing/) | `UTILITY_GUIDE` | `OTHER` *(phụ lục phí)* | `RESIDENTS` | Chỉ nêu biểu phí & quy trình chung; **không** index `Invoice`/`Payment`. |
| [`parking-visitors/`](parking-visitors/) | `VEHICLE_PROCESS` | `REGULATIONS` *(nội quy bãi xe)* | `RESIDENTS` | Chỉ nêu quy trình chung; **không** index `Vehicle`/`VisitorLog`. |
| [`repairs-maintenance/`](repairs-maintenance/) | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Chỉ nêu quy trình báo hỏng/báo giá/nghiệm thu; **không** index `Ticket`/`WorkOrder`. |
| [`fire-safety-emergency/`](fire-safety-emergency/) | `FIRE_SAFETY` | — | `RESIDENTS` | Ưu tiên an toàn cao nhất; chỉ phát hành sau khi thẩm định chính thức. |
| [`facilities/`](facilities/) | `RESIDENT_INFO` | `REGULATIONS` *(nội quy tiện ích)* | `RESIDENTS` | Không ghi tiện ích không tồn tại tại tòa nhà. |
| [`app-guide/`](app-guide/) | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Hướng dẫn sử dụng các màn hình cư dân trên Web Portal. |
| *(Không có thư mục)* | `INTERNAL_SOP` | — | `STAFF_ONLY` (**BỊ CẤM**) | Quy trình nội bộ nhân sự — **tuyệt đối không** đưa vào RAG cư dân. |

### 1.3. Đối chiếu ràng buộc validator hiện hành (`documents.validator.ts`)

| Trường `BuildingDocument` | Ràng buộc hiện hành | Ghi chú mapping từ Knowledge Corpus |
| :--- | :--- | :--- |
| `title` | Bắt buộc, `2..200` ký tự | Ánh xạ từ `title`. |
| `category` | Enum `DocumentCategory` | Ánh xạ theo bảng 1.2 (không dùng enum ngoài schema như `HOUSE_RULES`). |
| `visibility` | `RESIDENTS` \| `STAFF_ONLY` | Chỉ `RESIDENTS` được phép index cho RAG cư dân. |
| `status` | `DRAFT` \| `PUBLISHED` \| `ARCHIVED` | Chỉ `PUBLISHED` được phép index cho RAG cư dân. |
| `description` | Tùy chọn, tối đa `1.000` ký tự (vượt trả HTTP `400`, không cắt ngầm) | Tóm tắt mục đích tài liệu. |
| `content` | Tối đa `100.000` ký tự UTF-8 NFC (vượt trả HTTP `400`, không cắt ngầm) | Văn bản Markdown/plain text đã loại frontmatter nháp; lưu `contentSha256`. |
| `documentCode` / `sourceAuthority` / `sourceReference` | Tùy chọn khi `DRAFT`, bắt buộc khi `PUBLISHED` | Chặn dấu `[PLACEHOLDER]`; unique `(documentCode, version)`. |
| `ingestionStatus` | `NOT_PROCESSED` \| `EXTRACTED` \| `NEEDS_MANUAL_REVIEW` \| `FAILED` | Cập nhật bởi `RAG_INGESTION_ENABLED=true`; chưa có `DocumentChunk`/embedding. |
| `version` / `previousVersionId` | `Int` (mặc định `1`) / self-relation | Quản lý lịch sử phiên bản bất biến. |
| `effectiveFrom` / `effectiveTo` | `DateTime?` (UTC, `effectiveTo >= effectiveFrom`) | So khớp inclusive theo UTC (`documents.policy.ts`). |
| `mediaAssetId` | FK tùy chọn tới `MediaAsset` (`isConfirmed = true`) | Khi dùng PDF/ảnh đính kèm, văn bản trích xuất phải qua kiểm duyệt trước khi index. |

---

## 2. Bộ 13 trường Metadata chuẩn cho Knowledge Document

Chi tiết kiểu dữ liệu xem tại [manifest.json](manifest.json) và biểu mẫu biên soạn tại [document-template.md](document-template.md):

1. `docId` — Mã định danh ổn định của tài liệu (ví dụ mẫu: `KB-REG-001`).
2. `title` — Tiêu đề tiếng Việt chuẩn (`2..200` ký tự).
3. `category` — Khóa thư mục trong `knowledge-base/` (7 giá trị hợp lệ).
4. `version` — Số phiên bản nguyên dương (đồng bộ 1:1 với `BuildingDocument.version`).
5. `effectiveFrom` — Thời điểm bắt đầu hiệu lực (ISO 8601 UTC hoặc `null`).
6. `effectiveTo` — Thời điểm hết hiệu lực (ISO 8601 UTC hoặc `null`; `>= effectiveFrom`).
7. `visibility` — `RESIDENTS` hoặc `STAFF_ONLY`.
8. `status` — `DRAFT`, `PUBLISHED`, hoặc `ARCHIVED`.
9. `sourceAuthority` — Cơ quan/bộ phận ban hành chính thức.
10. `sourceReference` — Mã số văn bản / nguồn gốc tham chiếu đã xác minh.
11. `approvedBy` — Người/cấp phê duyệt (`null` khi `DRAFT`).
12. `lastReviewedAt` — Thời điểm rà soát nội dung gần nhất (ISO 8601 UTC hoặc `null`).
13. `sections` — Danh sách mục/điều khoản (`sectionId`, `heading`, `summary`) hỗ trợ chunking & citation.

---

## 3. Các bản nháp tri thức v3 (`PUBLIC-KB-02A`, `PENDING_REVIEW`)

Toàn bộ 5 bản nháp bên dưới đều giữ **`status: "DRAFT"`**, **`reviewStatus: "PENDING_REVIEW"`**, **`doNotIndex: true`**, **`approvedBy: null`**, **`lastReviewedAt: null`**, **`legalCutoffDate: "2026-12-31"`** và **chưa** được đưa vào `manifest.json` (`0` tài liệu đã phê duyệt):

- [`regulations/KB-REG-001-resident-rights-obligations.md`](regulations/KB-REG-001-resident-rights-obligations.md) (`v3`) — Quyền và nghĩa vụ người sử dụng nhà chung cư (`79/VBHN-VPQH`, đã sửa dẫn chiếu `Điều 10 khoản 3` & bổ sung `Điều 11 khoản 3`).
- [`regulations/KB-REG-002-common-area-and-maintenance.md`](regulations/KB-REG-002-common-area-and-maintenance.md) (`v3`) — Quản lý phần sở hữu chung và kinh phí bảo trì (`Điều 144.2` chỗ để xe, `Điều 10.3` `02 bộ sao y / 20 ngày`, `Điều 155.4–6`).
- [`repairs-maintenance/KB-REP-001-apartment-repair-renovation.md`](repairs-maintenance/KB-REP-001-apartment-repair-renovation.md) (`v3`) — Sửa chữa và cải tạo căn hộ (tách bạch 4 tình huống nhà thầu; làm rõ phạm vi `Điều 35` và `Điều 19`).
- [`fire-safety-emergency/KB-FIRE-001-resident-fire-safety-basics.md`](fire-safety-emergency/KB-FIRE-001-resident-fire-safety-basics.md) (`v3`) — Kiến thức PCCC chung (5 tầng; `SRC-PCCC-TECH-GUIDE-MOC` chuyển sang `reviewOnlyReferenceSourceIds`; `Điều 14.10–11`; giới hạn khăn ẩm & lối thoát bị chặn; giữ nguyên **`114`**).
- [`app-guide/KB-APP-001-resident-portal-guide.md`](app-guide/KB-APP-001-resident-portal-guide.md) (`v3`) — Hướng dẫn sử dụng Resident Web Portal đối chiếu commit `301173a` (`sourceIds: []`, mật khẩu `6–100` ký tự / `72` byte UTF-8, `GET /api/auth/sessions`).

Báo cáo tổng hợp & hồ sơ thẩm định: [PUBLIC_KB_02_CORPUS_REPORT.md](PUBLIC_KB_02_CORPUS_REPORT.md) · [PUBLIC_KB_02A_QUALITY_REVIEW.md](PUBLIC_KB_02A_QUALITY_REVIEW.md) · [PUBLIC_KB_02B_REVIEW_PACKAGE.md](PUBLIC_KB_02B_REVIEW_PACKAGE.md).
Kiểm định tự động cấu trúc/metadata/guardrails (`KB-01..KB-11`, không thay thế thẩm định ngữ nghĩa pháp lý): [kb-drafts.test.ts](kb-drafts.test.ts) (tích hợp trong `npm run test:dataset`).

---

## 4. Liên kết liên quan

- Sổ đăng ký nguồn pháp luật gốc (`v1.1.0`, **19 nguồn / 30 tệp**, `PENDING_REVIEW`) & danh mục `MISSING_BUILDING_SOURCE`: [sources/README.md](sources/README.md) · [sources/source-register.json](sources/source-register.json)
- Tổng quan 3 nhóm dữ liệu & chính sách loại trừ RAG: [../README.md](../README.md)
- Dữ liệu operational (tuyệt đối không index): [../operational/README.md](../operational/README.md)
- Bộ kiểm định RAG (Gold QA, Unanswerable, Red Team): [../evaluation/README.md](../evaluation/README.md)
