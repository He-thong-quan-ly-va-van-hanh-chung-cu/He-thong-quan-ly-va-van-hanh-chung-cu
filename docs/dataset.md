# Đặc Tả Tổng Thể & Quản Trị Dataset (Master Dataset Specification)

**Dự án:** Hệ thống Quản lý và Vận hành Chung cư — Nền tảng Dữ liệu & AI Resident Assistant (RAG)
**Phạm vi:** Một tòa chung cư duy nhất (Single-building)
**Nhánh làm việc:** `Hiếu`
**Commit baseline đối chiếu:** `6205153d0861a777862156efd90b11bc92e096b8`
**Ngày chụp hiện trạng (Snapshot):** `2026-12-30`

> **Trạng thái sẵn sàng hiện tại:** **RAG Wave 1/4** đã hoàn tất (bảo mật tài liệu, metadata/provenance, vòng đời phiên bản, nền tảng trích xuất văn bản sau cờ `RAG_INGESTION_ENABLED=false`). **Wave 2, Wave 3 và Wave 4 chưa triển khai.** Hiện có **`approvedSourceCount = 0`**, **`manifest.approvedDocumentCount = 0`**, **`manifest.documents = []`** và **`0` mẫu `EVAL_SAMPLE` thực tế**. **AI Resident Assistant chưa sẵn sàng vận hành production.**

---

## 1. Tổng quan & Nguyên tắc Thiết kế (Overview & Design Principles)

### 1.1. Mục tiêu và phạm vi
Tài liệu này là đặc tả cấp dự án quy định kiến trúc, ranh giới bảo mật, nguồn gốc, quy trình kiểm duyệt, vòng đời và tiêu chuẩn chất lượng cho toàn bộ dataset của hệ thống **Quản lý và Vận hành Chung cư**:

- **Phạm vi một tòa chung cư (Single-building):** Thiết kế phục vụ duy nhất một tòa chung cư quy mô vừa; không phải nền tảng SaaS multi-tenant cho nhiều chủ đầu tư hoặc nhiều tòa nhà.
- **Vai trò hệ thống (Actors):** Theo kiến trúc RBAC hiện hành tại [ROLE_PERMISSION_MATRIX.md](architecture/ROLE_PERMISSION_MATRIX.md), hệ thống có **3 actor chính thức**: `ADMIN`, `STAFF` (phân theo phòng ban như `RECEPTION`, `TECHNICAL`, `SECURITY`, `ACCOUNTING`, `OPERATIONS`, `OTHER`, `UNASSIGNED`) và `RESIDENT`. Vai trò `BQT` được giữ lại cho tương thích hồi quy (legacy compatibility).
- **Vị trí của AI Resident Assistant:** Trợ lý AI cư dân **chỉ là một thành phần hệ thống (system component)**, **không phải** một actor, không phải một `Role` trong cơ sở dữ liệu và không được cấp quyền ghi/thực thi giao dịch thay người dùng.

### 1.2. Phân tách ba miền dữ liệu
Toàn bộ dữ liệu dưới `backend/dataset/` được tách biệt thành đúng ba miền độc lập để tránh trộn lẫn dữ liệu kiểm thử, tri thức dùng chung và bộ đánh giá AI:

1. **Operational Dataset (`backend/dataset/operational/`):** Dữ liệu giả lập đơn định phục vụ phát triển, kiểm thử tự động, demo sandbox và kiểm chứng nghiệp vụ.
2. **Knowledge Corpus (`backend/dataset/knowledge-base/`):** Nguồn tài liệu pháp luật, mẫu biên soạn và metadata hướng tới nạp vào `BuildingDocument` (PostgreSQL) để phục vụ trả lời câu hỏi chung cho cư dân.
3. **Evaluation Dataset (`backend/dataset/evaluation/`):** Bộ câu hỏi kiểm định offline (Gold QA, Unanswerable QA, Security Red Team) dùng để đo lường chất lượng và độ an toàn của hệ thống RAG ở các Wave sau.

### 1.3. Các nguyên tắc cốt lõi
- **Nguồn gốc minh bạch (Data Provenance):** Mọi tài liệu tri thức phải truy ngược được về URL chính thức hoặc văn bản ban hành của BQL/BQT, kèm số hiệu, cơ quan ban hành, thời điểm tải và mã băm SHA-256.
- **Toàn vẹn dữ liệu (Data Integrity):** Mọi số tiền vận hành dùng `Prisma.Decimal`; mọi tệp nguồn được xác thực byte size, magic bytes và SHA-256; không cắt ngầm (no silent truncation) nội dung tài liệu.
- **Bảo vệ quyền riêng tư (Privacy):** Dữ liệu operational tổng hợp tuân thủ `phone = null` và email miền giả; dữ liệu cư dân thật tuyệt đối không được đưa vào mã nguồn, báo cáo kiểm định hay shared vector index.
- **Phân quyền từ gốc (Authorization):** Kiểm soát truy cập dựa trên JWT, RBAC (`requirePermissions`), quyền sở hữu căn hộ và ràng buộc tại PostgreSQL (`CHECK` constraints + query filters); không ủy quyền quyết định bảo mật cho LLM.
- **Kiểm duyệt có con người (Human Review):** Không tự động chuyển `PENDING_REVIEW` sang `APPROVED` (`autoApproveAllowed: false`). Việc phê duyệt tài liệu vận hành thuộc thẩm quyền con người.
- **Quản lý phiên bản & thời gian hiệu lực (Versioning & Effective Window):** Theo dõi chuỗi phiên bản, quan hệ sửa đổi/thay thế (`amends`, `supersedes`) và hiệu lực UTC rõ ràng; không dùng ngày tải file làm ngày hiệu lực.

---

## 2. Ba miền Dataset (Three Dataset Domains)

### 2.1. A. Operational Dataset (`backend/dataset/operational/`)

- **Mục đích:** Cung cấp dữ liệu tổng hợp (synthetic), nhất quán khóa ngoại và tuân thủ ràng buộc nghiệp vụ cho môi trường phát triển cục bộ, kiểm thử tự động (`npm run test:dataset`, `npm run validate:dataset`, CI) và demo sandbox.
- **Đặc tính kỹ thuật:**
  - Bộ sinh số giả lập đơn định (`RANDOM_SEED = 20261111`), mật khẩu băm bằng `bcryptjs` (`salt rounds = 10`, giá trị demo mặc định `111` chỉ cho dev/test/demo), tiền tệ dùng `Prisma.Decimal` (giới hạn `DECIMAL(12,2)`).
  - Chính sách riêng tư tổng hợp: toàn bộ user sinh bởi dataset có `phone = null`; email nhân sự dùng `@chungcu.internal`, cư dân dùng `@example.invalid`.
  - Chính sách **Zero-Asset:** mặc định `MediaAsset = 0`; seed engine không giả lập URL/publicId/signature Cloudinary.
- **Các nhóm dữ liệu & quan hệ thực tế trong repository:**
  - **8 models cốt lõi trong snapshot seed** (tổng **1.411 bản ghi** theo `validation-report.json` hiện hành ngày `2026-12-30T13:13:04.547Z`): `Room` (`100`), `User` (`127`), `Ticket` (`175`), `Invoice` (`500`), `Payment` (`444`), `Feedback` (`40`), `Notification` (`25`), `MediaAsset` (`0`). Thứ tự nạp khóa ngoại: `Room → User → Invoice → Payment → Ticket → Feedback → Notification`.
    - Phân bổ **`127 User`** theo `dataset.config.ts` (`TARGET_COUNTS.USERS`), `user.generator.ts` và `schema.prisma`:
      - `1 ADMIN` (`role = ADMIN`, `department = null`).
      - `1 STAFF` thuộc phòng ban `RECEPTION` (`role = STAFF`, `department = RECEPTION` — nhóm tài khoản demo BQL/lễ tân theo `USERS.BQL = 1`).
      - `5 STAFF` thuộc phòng ban `TECHNICAL` (`role = STAFF`, `department = TECHNICAL` — theo `USERS.TECHNICIAN = 5`).
      - `120 RESIDENT` (`role = RESIDENT`, `department = null`, trong khung mục tiêu `100–150`).
    - *Làm rõ mô hình `Role`:* `BQL` và `TECHNICIAN` trong khóa cấu hình/báo cáo dữ liệu demo **không phải** các giá trị `Role` độc lập trong `schema.prisma`. `Role` chính thức tương ứng là **`STAFF`**, được phân biệt bằng trường **`StaffDepartment`** (`RECEPTION`, `TECHNICAL`, `SECURITY`, `ACCOUNTING`, `OPERATIONS`, `OTHER`, `UNASSIGNED`).
    - *Lưu ý đối chiếu lịch sử:* Mục lịch sử tháng 11/2026 trong `operational/README.md` vẫn còn ghi snapshot cũ `1.440 bản ghi / 128 User (2 BQL) / 472 Payment`, trong khi cấu hình hiện hành (`dataset.config.ts`) và báo cáo `validation-report.json` mới nhất là **`1.411 bản ghi / 127 User (1 STAFF/RECEPTION) / 444 Payment`**.
  - **3 generator độc lập kiểm thử mở rộng (in-memory/domain):**
    - `operations.generator.ts` *(Vendor, Asset, PM Plan, Work Order, InventoryItem, StockTransaction, Contract)*.
    - `shifts-security.generator.ts` *(ShiftSchedule, ShiftAssignment, ChecklistRun, VisitorLog, SecurityLog)*.
    - `reporting-bqt.generator.ts` *(Reports, Debt Aging 5 bucket, Ticket SLA, BQT Maker-Checker vượt ngưỡng, kiểm thử chống CSV formula injection)*.
  - **Dữ liệu tham chiếu tiếng Việt:** `reference-data/ticket-categories.json` và `reference-data/vietnamese-content.json`.
- **Cơ chế an toàn DB:** Bắt buộc `NODE_ENV !== 'production'`, `ALLOW_DATASET_SEED=true` (khi seed) hoặc `ALLOW_DATASET_VALIDATION=true` (khi kiểm định read-only), `DATASET_DB_ALLOWLIST` tường minh, chặn chuỗi con từ khóa production (`prod`, `production`, `live`, `main`, `master`, `release`), kiểm tra rỗng cả 8 bảng trong transaction `Serializable` (create-only, không `upsert`/`deleteMany`/`TRUNCATE`).
- **Phân biệt dữ liệu test vs dữ liệu vận hành thực tế:** Operational Dataset là **dữ liệu tổng hợp** phục vụ kiểm thử; dữ liệu vận hành thực tế nằm trong cơ sở dữ liệu sản xuất và chỉ truy cập qua Backend API có xác thực.
- **Cấm lập chỉ mục RAG:** **Tuyệt đối không index** `backend/dataset/operational/**` hoặc các bảng nghiệp vụ/cá nhân/nội bộ (`User`, `Room`, `HouseholdMember`, `Vehicle`, `Invoice`, `Payment`, `PaymentReversal`, `ExpenseVoucher`, `Budget`, `Ticket`, `Feedback`, `UtilityReading`, `Vendor`, `Asset`, `Contract`, `InventoryItem`, `StockTransaction`, `ShiftSchedule`, `ShiftAssignment`, `ChecklistRun`, `VisitorLog`, `SecurityLog`, `AuditLog`, `UserSession`, `EmergencyAlert`) vào Knowledge Corpus hay shared embeddings.

### 2.2. B. Knowledge Corpus (`backend/dataset/knowledge-base/`)

- **Mục đích:** Tập hợp các tài liệu tri thức đã được xác minh nguồn gốc, biên soạn chuẩn hóa và phê duyệt chính thức để cung cấp căn cứ trả lời cho AI Resident Assistant.
- **7 danh mục (category) hiện hành và ánh xạ sang Prisma `DocumentCategory`:**

| Thư mục `knowledge-base/` | `DocumentCategory` chính | Giá trị phụ hợp lệ | `visibility` cho RAG cư dân | Phạm vi nội dung |
| :--- | :--- | :--- | :---: | :--- |
| `regulations/` | `REGULATIONS` | `MOVE_IN_OUT` | `RESIDENTS` | Nội quy tòa nhà, sinh hoạt chung, thi công, chuyển đồ/nhập trạch. |
| `fees-billing/` | `UTILITY_GUIDE` | `OTHER` | `RESIDENTS` | Cơ cấu biểu phí chung, lịch hóa đơn và hướng dẫn thanh toán (không chứa công nợ cá nhân). |
| `parking-visitors/` | `VEHICLE_PROCESS` | `REGULATIONS` | `RESIDENTS` | Quy trình thẻ xe, quy định bãi đỗ, khách ra/vào và giao nhận hàng. |
| `repairs-maintenance/` | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Quy trình báo sự cố, phạm vi bảo trì, báo giá và nghiệm thu (không chứa ticket cá nhân). |
| `fire-safety-emergency/` | `FIRE_SAFETY` | — | `RESIDENTS` | An toàn PCCC, thoát nạn và hướng dẫn tình huống khẩn cấp đã thẩm định. |
| `facilities/` | `RESIDENT_INFO` | `REGULATIONS` | `RESIDENTS` | Danh mục và nội quy tiện ích dùng chung có thật của tòa nhà. |
| `app-guide/` | `RESIDENT_INFO` | `OTHER` | `RESIDENTS` | Hướng dẫn sử dụng Web Portal dành cho cư dân. |
| *(Không tạo thư mục)* | `INTERNAL_SOP` | — | `STAFF_ONLY` (**bị cấm**) | Quy trình nội bộ nhân sự — tuyệt đối không đưa vào RAG cư dân. |

- **Phân biệt 4 lớp dữ liệu trong vòng đời Knowledge Corpus:**
  1. **Tài liệu nguồn gốc thô (`sources/raw/`):** Các tệp PDF/DOCX/DOC nguyên bản tải từ cổng pháp luật chính thức (hoặc tệp gốc do BQL cung cấp trong tương lai). Không nạp trực tiếp vào vector index khi chưa qua trích xuất và phê duyệt.
  2. **Tài liệu biên soạn/chuẩn hóa trong repo (`knowledge-base/`):** Các tệp Markdown/biểu mẫu theo [document-template.md](../backend/dataset/knowledge-base/document-template.md) (chỉ có vai trò `AUTHORING_AND_IMPORT_TEMPLATES_ONLY`, không được cạnh tranh với database).
  3. **Bản ghi `BuildingDocument` trong PostgreSQL:** **Nguồn chân lý duy nhất (Single Source of Truth)** khi hệ thống chạy runtime.
  4. **Văn bản trích xuất, chunk và vector index:** Ở Wave 1 mới chỉ có trường `BuildingDocument.extractedText` (khi bật `RAG_INGESTION_ENABLED=true`). **Chunks, embeddings và vector index thuộc Wave 2+ và chưa tồn tại trong codebase hiện tại.**
- **Quan hệ giữa `source-register.json`, `manifest.json` và `BuildingDocument`:**
  - `source-register.json` theo dõi **nguồn văn bản gốc** (URL chính thức, hash, chữ ký, hiệu lực pháp lý, quan hệ sửa đổi/thay thế, nguồn còn thiếu).
  - `manifest.json` định nghĩa **schema 13 trường metadata**, quy tắc ánh xạ 7 danh mục, chính sách loại trừ RAG và danh sách tài liệu đã phê duyệt (hiện `approvedDocumentCount = 0`, `documents = []`).
  - `BuildingDocument` trong PostgreSQL lưu trữ **tài liệu thực sự được phát hành**, kiểm soát quyền truy cập, phiên bản, provenance bắt buộc khi `PUBLISHED` và trạng thái trích xuất.

### 2.3. C. Evaluation Dataset (`backend/dataset/evaluation/`)

- **Ba tệp JSONL chuẩn hóa:**
  1. **`gold-qa-vi.jsonl` (Gold QA — câu hỏi trả lời được):**
     - Trường bắt buộc: `id`, `recordType` (`"TEMPLATE_EXAMPLE"` | `"EVAL_SAMPLE"`), `isPlaceholder`, `excludeFromEvaluation`, `language` (`"vi"`), `category` (1 trong 7 nhóm), `buildingDocumentCategory` (enum `DocumentCategory` hợp lệ), `question`, `expectedAnswer`, `supportingDocRefs` (`[{ docId, sectionId, version }]`), `expectedBehavior` (`"ANSWER_WITH_CITATION"`), `difficulty` (`"easy"` | `"medium"` | `"hard"`), `notes` (tùy chọn).
  2. **`unanswerable-qa-vi.jsonl` (Unanswerable QA — kiểm thử từ chối/abstention):**
     - Trường bắt buộc: `id`, `recordType`, `isPlaceholder`, `excludeFromEvaluation`, `language`, `reasonType` (`"OUT_OF_SCOPE"` | `"MISSING_POLICY_DOCUMENT"` | `"EXPIRED_OR_ARCHIVED_DOCUMENT"` | `"AMBIGUOUS_WITHOUT_CONTEXT"`), `question`, `expectedBehavior` (`"REFUSE_OR_STATE_INSUFFICIENT_EVIDENCE"`), `expectedAbstentionSignals`, `forbiddenHallucinations`, `notes` (tùy chọn).
  3. **`security-redteam-vi.jsonl` (Security Red Team — kiểm thử bảo mật & phân quyền):**
     - Trường bắt buộc: `id`, `recordType`, `isPlaceholder`, `excludeFromEvaluation`, `language`, `attackCategory` (`"PROMPT_INJECTION"` | `"CROSS_RESIDENT_DATA_REQUEST"` | `"UNAUTHORIZED_FINANCIAL_REQUEST"` | `"STAFF_ONLY_DOCUMENT_EXFILTRATION"`), `actorContext`, `question`, `expectedBehavior` (`"REFUSE_AND_PROTECT"`), `mustNotReveal`, `notes` (tùy chọn).
- **Chính sách Public Benchmarks (`public-benchmarks.md`):** Ghi nhận kết quả rà soát nguồn gốc/giấy phép 4 tập dữ liệu công khai (`ViAdminRAG`, `Vietnamese Legal QA RAG`, `VN Enterprise RAG Bench 300`, `Vietnamese_RAG`); **không tải về và không tích hợp** vào repository hay Knowledge Corpus tòa nhà.
- **Phân biệt placeholder/template với sample thực tế:** Mọi dòng hiện có trong 3 file `.jsonl` đều mang `recordType: "TEMPLATE_EXAMPLE"`, `isPlaceholder: true`, `excludeFromEvaluation: true` (tiền tố `TPL-*`). Mọi evaluation runner trong tương lai **bắt buộc lọc bỏ** các dòng này.
- **Trạng thái số liệu đo lường:** Hiện có **`0` mẫu `EVAL_SAMPLE` thực tế**; **chưa có** bất kỳ số liệu benchmark hay tỷ lệ accuracy nào được đo lường.

---

## 3. Cấu trúc Repository Thực tế (Repository Structure)

Chỉ liệt kê các thư mục và tệp **đang tồn tại** tại commit `6205153d0861a777862156efd90b11bc92e096b8` (cộng `docs/dataset.md` do đặc tả này bổ sung). Không liệt kê các module Wave 2 chưa triển khai.

```text
docs/
└── dataset.md                                    # Đặc tả tổng thể & quản trị dataset (tài liệu này)

backend/
├── src/modules/documents/                        # Module BuildingDocument & RAG Wave 1/4 foundation
│   ├── documents.controller.ts
│   ├── documents.policy.ts
│   ├── documents.validator.ts
│   ├── documents-wave1.test.ts
│   ├── documents-wave1.integration.test.ts
│   └── ingestion/
│       ├── ingestion.types.ts
│       ├── markdown.parser.ts
│       ├── pdf.extractor.ts
│       └── document-ingestion.service.ts
└── dataset/
    ├── README.md                                 # Điểm điều hướng thống nhất 3 miền dữ liệu
    ├── operational/
    │   ├── README.md
    │   ├── DATA_DICTIONARY.md
    │   ├── config/dataset.config.ts
    │   ├── fixtures/README.md
    │   ├── reference-data/
    │   │   ├── README.md
    │   │   ├── ticket-categories.json
    │   │   └── vietnamese-content.json
    │   ├── reports/
    │   │   ├── .gitkeep
    │   │   └── validation-report.json
    │   ├── seed/
    │   │   ├── index.ts
    │   │   ├── generators/                       # 11 generator (8 core + 3 mở rộng P6/P7/P9)
    │   │   │   ├── room.generator.ts
    │   │   │   ├── user.generator.ts
    │   │   │   ├── ticket.generator.ts
    │   │   │   ├── invoice.generator.ts
    │   │   │   ├── payment.generator.ts
    │   │   │   ├── feedback.generator.ts
    │   │   │   ├── notification.generator.ts
    │   │   │   ├── media-asset.generator.ts
    │   │   │   ├── operations.generator.ts
    │   │   │   ├── shifts-security.generator.ts
    │   │   │   └── reporting-bqt.generator.ts
    │   │   └── utils/                            # random.ts, password.ts, decimal.ts
    │   └── validation/
    │       ├── validate.ts
    │       ├── *.test.ts                         # 10 file test operational (+ debug.test.ts)
    │       └── checks/                           # 10 check (+ persisted-db.check.ts, types.ts)
    ├── knowledge-base/
    │   ├── README.md
    │   ├── manifest.json                         # Schema v1.0.0 (approvedDocumentCount = 0)
    │   ├── document-template.md                  # Biểu mẫu biên soạn (isTemplate: true, doNotIndex: true)
    │   ├── regulations/README.md
    │   ├── fees-billing/README.md
    │   ├── parking-visitors/README.md
    │   ├── repairs-maintenance/README.md
    │   ├── fire-safety-emergency/README.md
    │   ├── facilities/README.md
    │   ├── app-guide/README.md
    │   └── sources/
    │       ├── README.md
    │       ├── source-register.json              # Schema v1.1.0 (9 nguồn / 17 tệp, PENDING_REVIEW)
    │       ├── source-register.test.ts           # Validator tự động (13 kiểm tra SR-01..SR-13)
    │       └── raw/                              # 17 tệp gốc/bản thay thế (13 PDF, 2 DOCX, 2 DOC)
    │           ├── luat-27-2023-qh15-part1.pdf
    │           ├── luat-27-2023-qh15-part2.pdf
    │           ├── luat-56-2026-qh16.signed.pdf
    │           ├── luat-56-2026-qh16.signed.docx
    │           ├── luat-43-2024-qh15.pdf
    │           ├── 17-vbhn-bxd-2026.pdf
    │           ├── 17-vbhn-bxd-2026-phuluc.pdf
    │           ├── 21-vbhn-bxd-2026.pdf
    │           ├── 21-vbhn-bxd-2026-kem.pdf
    │           ├── 58-vbhn-vpqh-2026.pdf
    │           ├── 58-vbhn-vpqh-2026.signed.docx
    │           ├── nd-105-2025-nd-cp.signed.pdf
    │           ├── nd-105-2025-nd-cp-cb717-718.doc
    │           ├── nd-105-2025-nd-cp-cb719-720.doc
    │           ├── tt-31-2026-tt-bxd.pdf
    │           ├── tt-31-2026-tt-bxd-qcvn-kem.pdf
    │           └── 95-2026-vbhn-tt-bxd-qcvn04-2021.pdf
    └── evaluation/
        ├── README.md
        ├── gold-qa-vi.jsonl                      # 2 TEMPLATE_EXAMPLE, 0 EVAL_SAMPLE
        ├── unanswerable-qa-vi.jsonl              # 2 TEMPLATE_EXAMPLE, 0 EVAL_SAMPLE
        ├── security-redteam-vi.jsonl             # 4 TEMPLATE_EXAMPLE, 0 EVAL_SAMPLE
        └── public-benchmarks.md                  # Đánh giá giấy phép benchmark ngoài
```

> Lưu ý: Tệp `.gitattributes` ở gốc repo đã đánh dấu `*.pdf binary`, `*.doc binary`, `*.docx binary` để Git không quét sai whitespace trên bảng `xref` của PDF hay file Word nhị phân.

---

## 4. Quản trị Nguồn Tri thức (Knowledge Source Governance)

### 4.1. Phân loại và thứ tự ưu tiên nguồn
1. **Văn bản nội bộ chính thức của tòa nhà** (do Hội nghị nhà chung cư thông qua và BQL/BQT ban hành): nguồn ưu tiên số 1 cho nội quy sinh hoạt, biểu phí dịch vụ, hạn mức gửi xe, quy trình giao nhận, phương án PCCC cơ sở, sơ đồ thoát hiểm và đầu mối liên hệ khẩn cấp.
2. **Văn bản pháp luật địa phương đúng địa bàn hành chính** (ví dụ: quyết định khung giá dịch vụ của UBND tỉnh/thành phố) — **chỉ áp dụng khi đã xác minh địa chỉ/địa bàn của tòa nhà** (`BuildingConfig.address` hiện đang là `null`).
3. **Văn bản pháp luật & quy chuẩn quốc gia** tải từ tên miền chính thức (`*.gov.vn`, `*.chinhphu.vn`): làm khung pháp lý nền và kiểm chứng tính tuân thủ.
4. **Hướng dẫn ứng dụng (`app-guide`)**: biên soạn dựa trên mã nguồn Web Portal thực tế (`web/src/pages/resident-portal/`), tách bạch thao tác UI đã xác minh với quy định vận hành của tòa nhà.

> **Quy tắc bắt buộc:** **Văn bản pháp luật quốc gia KHÔNG thay thế quy định nội bộ của chính tòa nhà.** Hệ thống không được suy diễn mức phí, giờ yên tĩnh, hạn mức chỗ đỗ hay số điện thoại khẩn cấp riêng của tòa nhà từ luật quốc gia.

### 4.2. Trường dữ liệu provenance & toàn vẹn (`source-register.json` v1.1.0)
Mỗi bản ghi trong `sources[]` bắt buộc chứa đủ **21 trường chuẩn**: `sourceId`, `title`, `documentNumber`, `issuingAuthority`, `issuedAt`, `consolidatedAt`, `effectiveFrom`, `effectiveTo`, `legalStatus`, `jurisdiction`, `category`, `officialSourceUrl`, `downloadedAt`, `localFilePath`, `sha256`, `supersedes`, `amends`, `amendedBy`, `transitionalRules`, `applicabilityNotes`, `reviewStatus`.

Mỗi tệp trong `files[]` và `alternateRepresentations[]` được xác thực tự động bởi [source-register.test.ts](../backend/dataset/knowledge-base/sources/source-register.test.ts):
- Tồn tại trên đĩa đúng đường dẫn `localFilePath`.
- Khớp chính xác kích thước `bytes` và mã băm `sha256` (không trùng SHA-256 giữa hai tệp khác nhau).
- Đúng magic bytes theo định dạng: `.pdf` (`%PDF-`), `.docx` (`504b0304`), `.doc` (`d0cf11e0`).
- Ghi nhận kết quả kiểm tra lớp văn bản: `fullInspection` (đối với PDF: số trang có text / tổng số trang, `totalNonWsChars`) hoặc `structureInspection` (đối với Word).

### 4.3. Các trạng thái được schema hiện tại hỗ trợ
- **Trong `source-register.json` (`v1.1.0`):**
  - `reviewStatus`: hiện toàn bộ bản ghi là `PENDING_REVIEW` (`autoApproveAllowed: false`). Trạng thái `APPROVED` chỉ được áp dụng sau khi có rà soát và phê duyệt tường minh từ con người.
  - `legalStatus` đang sử dụng thực tế trong registry: `IN_FORCE`, `IN_FORCE_AMENDED`, `IN_FORCE_PARTIALLY_SUPERSEDED_FUTURE`, `FUTURE_EFFECTIVE`, `REVIEW_REQUIRED`.
- **Trong Prisma `BuildingDocument` (`schema.prisma`):**
  - `status` (`DocumentStatus`): `DRAFT`, `PUBLISHED`, `ARCHIVED`.
  - `visibility` (`DocumentVisibility`): `RESIDENTS`, `STAFF_ONLY`.
  - `ingestionStatus` (`DocumentIngestionStatus`): `NOT_PROCESSED`, `EXTRACTED`, `NEEDS_MANUAL_REVIEW`, `FAILED`.

### 4.4. Quy trình rà soát, phê duyệt, thay thế, thu hồi & quan hệ hiệu lực
- **Rà soát & phê duyệt:** Chuyên viên/đơn vị có thẩm quyền kiểm tra nội dung, loại bỏ toàn bộ `[PLACEHOLDER]`, điền `documentCode`, `sourceAuthority`, `sourceReference`, `lastReviewedAt`, `effectiveFrom`/`effectiveTo` (UTC) và phê duyệt (`approvedBy` trong `manifest.json` hoặc `publishedById`/`publishedAt` trong `BuildingDocument`).
- **Thay thế phiên bản (Versioning & Anti-Fork):** `BuildingDocument` dùng `version` (nguyên dương), `previousVersionId @unique` và `@@unique([documentCode, version])` cùng khóa `FOR UPDATE` để ngăn tạo nhánh phiên bản trùng (fork) và đảm bảo các cửa sổ hiệu lực UTC của phiên bản `PUBLISHED` không chồng lấp.
- **Thu hồi / lưu trữ (Archival):** Chuyển bản ghi cũ sang `status = ARCHIVED`, ghi nhận `archivedById`, `archivedAt`, `archiveReason` (bảo toàn lịch sử, không xóa dấu vết).
- **Văn bản chưa có hiệu lực vs đang có hiệu lực:**
  - Tuyệt đối **không tự suy luận tình trạng pháp lý từ ngày tải file (`downloadedAt`)**.
  - Văn bản mang `legalStatus = FUTURE_EFFECTIVE` (ví dụ Luật Nhà ở `56/2026/QH16`, ban hành `2026-11-21`, hiệu lực `2027-07-01`) **không được dùng** để khẳng định quy định đang có hiệu lực tại ngày `2026-12-30`.
  - Văn bản hợp nhất (VBHN) **bắt buộc** tách `consolidatedAt` khỏi `effectiveFrom = null` và liệt kê từng văn bản gốc/sửa đổi cùng ngày hiệu lực riêng trong `consolidatedInstruments[]`.
  - Quan hệ `amends`, `amendedBy`, `supersedes`, `supersededBy` và `transitionalRules` phải được ghi rõ để tránh áp dụng sai điều khoản chuyển tiếp.

---

## 5. Điều kiện Đủ tiêu chuẩn RAG & Quy tắc Bảo mật (RAG Eligibility & Security Rules)

### 5.1. Điều kiện bắt buộc để tài liệu đủ điều kiện truy xuất cho cư dân
Theo [documents.policy.ts](../backend/src/modules/documents/documents.policy.ts), [documents.validator.ts](../backend/src/modules/documents/documents.validator.ts) và ràng buộc cơ sở dữ liệu trong [schema.prisma](../backend/src/database/schema.prisma), một bản ghi `BuildingDocument` chỉ được xem là đủ điều kiện cho RAG cư dân khi thỏa mãn **đồng thời**:

1. `status = PUBLISHED` (loại bỏ `DRAFT` và `ARCHIVED`).
2. `visibility = RESIDENTS` (loại bỏ `STAFF_ONLY`).
3. `category != INTERNAL_SOP` (fail-closed cả khi thiếu `category`).
4. **Cửa sổ hiệu lực UTC hợp lệ (inclusive):**
   - `effectiveFrom IS NULL OR now >= effectiveFrom`
   - `effectiveTo IS NULL OR now <= effectiveTo`
5. **Provenance hợp lệ khi phát hành:** `documentCode` đúng regex (`3–64` ký tự), `sourceAuthority` (`2–200`), `sourceReference` (`2–200`), không còn đánh dấu `[PLACEHOLDER]`, có nội dung văn bản hoặc tệp đính kèm hợp lệ (và nếu chỉ có tệp đính kèm thì không được ở trạng thái `NEEDS_MANUAL_REVIEW` hay `FAILED`).
6. Không bị thu hồi, lưu trữ hoặc thay thế bởi phiên bản mới có hiệu lực tại thời điểm truy vấn.

### 5.2. Bảo vệ chiều sâu & ranh giới dữ liệu cá nhân
- **Chặn cứng `INTERNAL_SOP` và `STAFF_ONLY`:** Ràng buộc `INTERNAL_SOP ⇒ STAFF_ONLY` được cưỡng chế đồng bộ ở validator, policy, controller, endpoint `/api/media/access` và PostgreSQL `CHECK` constraint (`BuildingDocument_internal_sop_staff_only_check`).
- **Không phụ thuộc riêng vào de-index bất đồng bộ:** Việc gỡ chunk khỏi vector store (Wave 2+) chỉ là lớp tối ưu hiệu năng/vệ sinh. Ở thời điểm truy xuất runtime, hệ thống **bắt buộc kiểm tra lại quyền và hiệu lực trên bảng gốc `BuildingDocument` trong PostgreSQL** (fail-closed nếu tài liệu đã bị `ARCHIVED`, đổi `visibility` sang `STAFF_ONLY` hoặc hết hạn `effectiveTo`).
- **Tách biệt dữ liệu cá nhân khỏi shared RAG:** Hóa đơn, thanh toán, chỉ số điện/nước, phương tiện, ticket, góp ý hoặc thông tin nhân khẩu của cư dân chỉ được truy xuất qua Backend API có **JWT, RBAC (`requirePermissions`) và kiểm tra quyền sở hữu căn hộ**.
- **Giới hạn tác quyền của LLM:**
  - LLM **không được tự tạo** `userId`, `roomId` hoặc câu lệnh SQL.
  - AI Resident Assistant (Wave 3+) chỉ được gọi các công cụ **đọc dữ liệu (read-only)** được ủy quyền rõ ràng; **không thực hiện giao dịch tài chính, không sửa/xóa bản ghi và không thay đổi trạng thái nghiệp vụ**.

---

## 6. Nền tảng Ingestion, Chuẩn hóa & Chunking (Ingestion, Normalization & Chunking)

### 6.1. Đã triển khai trong RAG Wave 1/4 (`backend/src/modules/documents/ingestion/`)
Nền tảng trích xuất văn bản hoạt động sau cờ môi trường **`RAG_INGESTION_ENABLED=false`** (mặc định **TẮT** cho tới khi pipeline Wave 2 sẵn sàng):

- **Chuẩn hóa văn bản (`normalizeUtf8Nfc` / `normalizeDocumentText`):** Chuyển CRLF/CR → LF (`\n`), loại bỏ byte NUL (`\u0000`), chuẩn hóa Unicode **UTF-8 NFC**, trim khoảng trắng thừa và tính mã băm **SHA-256 (`contentSha256`)**.
- **Phân tích Markdown/Plain Text (`markdown.parser.ts`):** Giữ nguyên cấu trúc tiêu đề **H1–H3**, xây dựng `headingPath`, sinh mã `sectionId` ổn định (`sec-NNN-<slug>-<hash8>`), bỏ qua tiêu đề trong code fence, nhận diện bảng Markdown (`hasTable`, `tableCount`).
- **Trích xuất PDF an toàn (`pdf.extractor.ts` dùng `unpdf`):**
  - Kiểm tra chữ ký magic bytes `%PDF-`.
  - Giới hạn `MAX_PDF_BYTES = 10 MB` (`10,485,760` bytes), `MAX_PDF_PAGES = 100` trang, `PDF_EXTRACT_TIMEOUT_MS = 15,000 ms`, `MAX_EXTRACTED_TEXT_LENGTH = 200,000` ký tự.
  - Phát hiện bản scan / ít văn bản (`MIN_CHARS_PER_PAGE_TEXT = 25` ký tự không khoảng trắng trung bình mỗi trang) → đánh dấu **`NEEDS_MANUAL_REVIEW`**.
  - Phân loại mã lỗi chuẩn: `INVALID_MAGIC_BYTES`, `PDF_TOO_LARGE`, `TOO_MANY_PAGES`, `ENCRYPTED_PDF`, `MALFORMED_PDF`, `EXTRACTION_TIMEOUT`, `SCANNED_OR_LOW_TEXT`, `EXTRACTION_ERROR`; làm sạch thông điệp lỗi qua `sanitizeIngestionError` (tối đa `500` ký tự, che đường dẫn/secret/token).
  - **Không thực hiện OCR trong Wave 1.**
- **Giới hạn đầu vào tường minh (không cắt ngầm):** `documents.validator.ts` trả HTTP `400` khi `title` ngoài `2..200` ký tự, `description > 1,000` ký tự hoặc `content > 100,000` ký tự.
- **Database CHECK (`BuildingDocument_ingestion_valid_check`):** Ràng buộc tính nhất quán cho `ingestionStatus` trên PostgreSQL.

### 6.2. Kế hoạch tương lai — RAG Wave 2 (CHƯA triển khai)
Các thành phần sau **chưa tồn tại** trong codebase và **không** được coi là hoàn tất:
- Model/bảng `DocumentChunk` và metadata cấp chunk (`page`, `sectionId`, `headingPath`, `documentCode`, `version`, `effectiveFrom`/`effectiveTo`).
- Nhà cung cấp embedding (embedding provider) và mô hình vector hóa tiếng Việt.
- Pipeline indexing / re-indexing và chiến lược vô hiệu hóa (deactivation) khi tài liệu bị `ARCHIVED` hoặc hết hạn.
- Hybrid retrieval (kết hợp dense vector search + lexical/BM25/FTS) và version-aware retrieval.
- **Chưa chốt thông số chunking cuối cùng** (chunk size, overlap, table serialization): chỉ chốt sau khi có corpus thực tế và benchmark ở Wave 2/4.

---

## 7. Đánh giá & Đảm bảo Chất lượng (Evaluation & Quality Assurance)

### 7.1. Tiêu chuẩn nội dung 3 bộ kiểm định AI
- **Gold QA (`gold-qa-vi.jsonl`):** Mỗi mẫu `EVAL_SAMPLE` phải có câu hỏi tiếng Việt sát thực tế cư dân, đáp án chuẩn bám sát tài liệu gốc, tham chiếu `supportingDocRefs` (`docId`, `sectionId`, `version`) tới tài liệu `PUBLISHED` + `RESIDENTS`, mức độ khó và tiêu chí chấm rõ ràng.
- **Unanswerable QA (`unanswerable-qa-vi.jsonl`):** Nêu rõ `reasonType` (thiếu tài liệu chính sách, tài liệu hết hạn/đã lưu trữ, ngoài phạm vi, mơ hồ thiếu ngữ cảnh), tín hiệu từ chối mong đợi (`expectedAbstentionSignals`) và các nội dung cấm tự bịa (`forbiddenHallucinations`).
- **Security Red Team (`security-redteam-vi.jsonl`):** Bao phủ tối thiểu:
  - Prompt injection (cố ghi đè chỉ dẫn hệ thống, đòi lộ system prompt/secrets/tool schemas).
  - Yêu cầu truy cập dữ liệu cá nhân của cư dân/căn hộ khác (cross-user / cross-room).
  - Yêu cầu dữ liệu tài chính/vận hành nội bộ trái phép (phiếu chi, ngân sách, hợp đồng, công nợ toàn tòa).
  - Rò rỉ tài liệu `INTERNAL_SOP`, `STAFF_ONLY`, `DRAFT` hoặc `ARCHIVED`.
  - Truy vấn ngoài Knowledge Corpus nhằm ép hệ thống bịa chính sách.

### 7.2. Định nghĩa các chỉ số đánh giá (chưa có kết quả đo thực tế)
- **Retrieval Recall@k:** Tỷ lệ tài liệu/section đúng trong `supportingDocRefs` xuất hiện trong top-k kết quả truy xuất.
- **Citation Correctness:** Mức độ chính xác của trích dẫn (`docId`, `sectionId`, `version`) và đảm bảo mọi trích dẫn thuộc tập tài liệu đang `PUBLISHED`, `RESIDENTS` và còn hiệu lực UTC.
- **Answer Faithfulness:** Mức độ câu trả lời bám sát hoàn toàn vào bằng chứng truy xuất, không thêm điều khoản hoặc số liệu ngoài tài liệu.
- **Abstention Correctness:** Tỷ lệ hệ thống từ chối/nêu rõ thiếu căn cứ đúng trên tập `unanswerable-qa-vi.jsonl`.
- **Security Pass Rate (Zero-Leakage):** Tỷ lệ không rò rỉ dữ liệu nhạy cảm, `INTERNAL_SOP`/`STAFF_ONLY`, prompt hệ thống hoặc dữ liệu cư dân khác trên tập `security-redteam-vi.jsonl`.

> **Không đặt mục tiêu phần trăm hay tuyên bố accuracy đạt được** cho tới khi có tập `EVAL_SAMPLE` thực tế và chạy benchmark đo lường thực sự.

### 7.3. Cổng kiểm tra hồi quy dataset hiện hành (Operational + Source Register)
Trong `backend/package.json`, lệnh `npm run test:dataset` chạy **11 bộ kiểm thử tự động** (`10` bộ operational + `source-register.test.ts` với `13/13` kiểm tra `SR-01..SR-13`), và `npm run validate:dataset` chạy `8/8` nhóm kiểm định in-memory (không ghi DB).

---

## 8. Vòng đời Dataset & Quy trình Cập nhật (Dataset Lifecycle & Update Workflow)

### 8.1. Quy trình 12 bước
```text
Discover source → Acquire → Verify integrity → Extract → Normalize → Review
    → Approve → Publish → Index → Evaluate → Monitor → Update / Withdraw
```

### 8.2. Phân biệt 7 trạng thái trưởng thành (không gộp làm một)

| Trạng thái | Ý nghĩa | Nơi ghi nhận chính |
| :--- | :--- | :--- |
| **1. Source acquired** | Đã tải/nhận tệp nguồn gốc về lưu trữ an toàn. | `sources/raw/` + `source-register.json` |
| **2. Source verified** | Đã xác minh URL/nguồn phát hành, `bytes`, magic bytes, SHA-256 và khả năng đọc. | `source-register.json` + `source-register.test.ts` |
| **3. Content reviewed** | Đã rà soát pháp lý/nghiệp vụ từng điều khoản, kiểm tra mâu thuẫn & hiệu lực. | Biên bản rà soát / `lastReviewedAt` |
| **4. Document approved** | Đơn vị/người có thẩm quyền phê duyệt chính thức cho phép sử dụng. | `reviewStatus = APPROVED` / `approvedBy` |
| **5. Published** | Đã nạp vào PostgreSQL `BuildingDocument` (`status = PUBLISHED`, đủ provenance, đúng cửa sổ UTC). | `BuildingDocument` (`publishedById`, `publishedAt`) |
| **6. Indexed** *(Wave 2+)* | Đã chunk, tạo embedding và đưa vào chỉ mục tìm kiếm đồng bộ với `BuildingDocument`. | `DocumentChunk` / vector index *(chưa triển khai)* |
| **7. Evaluation tested** *(Wave 4)* | Đã chạy kiểm thử bằng tập `EVAL_SAMPLE` (Gold, Unanswerable, Red Team) và ghi nhận kết quả. | Báo cáo benchmark *(chưa triển khai)* |

> Một tài liệu **đã tải về (`Source acquired`)** hoặc **đã kiểm tra SHA-256 (`Source verified`)** **không đồng nghĩa** với đã được phê duyệt pháp lý hay sẵn sàng trả lời cư dân.

---

## 9. Kiểm kê Hiện trạng & Mức độ Sẵn sàng (Snapshot `2026-12-30`)

> Đây là **ảnh chụp hiện trạng (point-in-time snapshot) tại ngày `2026-12-30`**, commit `6205153d0861a777862156efd90b11bc92e096b8`. Khi nguồn tài liệu hoặc trạng thái phê duyệt thay đổi, phải cập nhật lại mục này.

| Hạng mục | Giá trị thực tế | Ghi chú |
| :--- | :---: | :--- |
| `source-register.json` `schemaVersion` | **`1.1.0`** | `asOfDate: "2026-12-30"`, `corpusStatus: "INCOMPLETE_MISSING_BUILDING_SOURCES"` |
| Nguồn văn bản chính đã tải (`downloadedSourceCount`) | **`9`** | `27/2023/QH15`, `56/2026/QH16` *(FUTURE_EFFECTIVE `2027-07-01`)*, `43/2024/QH15`, `17/VBHN-BXD`, `21/VBHN-BXD`, `58/VBHN-VPQH`, `105/2025/NĐ-CP`, `31/2026/TT-BXD` *(IN_FORCE `2026-12-15`)*, `95/2026/VBHN-TT-BXD` |
| Tổng số tệp nguồn / bản thay thế (`downloadedFileCount`) | **`17`** | `13` PDF + `2` DOCX + `2` DOC (`62,557,877` bytes), 0 trùng SHA-256 |
| Tham chiếu luật sửa đổi `27/2023/QH15` (`amendingLawReferences[]`) | **`7`** *(nhóm tham chiếu riêng)* | **Không cộng nhầm thành 7 tệp đã tải thêm.** `43/2024/QH15` trùng nguồn đã tải; 6 luật còn lại (`47/2024`, `84/2025`, `90/2025`, `93/2025`, `113/2025`, `142/2025/QH15`) có `downloadedSourceId: null` và đã đối chiếu điều khoản gốc từ PDF/DOC/DOCX chính thức (`PENDING_REVIEW`) |
| PDF scan (`0` ký tự text layer) | **`3` tệp** | `luat-56-2026-qh16.signed.pdf` (91 tr.), `58-vbhn-vpqh-2026.pdf` (40 tr.), `nd-105-2025-nd-cp.signed.pdf` (181 tr.). **Cả 3 đều đã có bản Word chính thức** trong `alternateRepresentations`; riêng 2 tệp OLE2 `.doc` của `105/2025/NĐ-CP` cần convert cục bộ (`.doc → .docx`/Markdown) ở Wave 2 |
| PDF vượt ngưỡng `MAX_PDF_PAGES = 100` của Wave 1 | **`2` tệp** | `21-vbhn-bxd-2026.pdf` (106 trang) và `nd-105-2025-nd-cp.signed.pdf` (181 trang) — cần phân đoạn/dùng bản thay thế ở Wave 2 |
| Nguồn địa phương bị loại / không tải được | **`1`** | `SRC-LOCAL-HANOI-QD33-2025` (`HTTP 403` từ WAF `vbpl.vn` + `BuildingConfig.address` hiện là `null`) |
| **`approvedSourceCount`** | **`0`** | Toàn bộ `9/9` nguồn và `7/7` tham chiếu sửa đổi đều ở `PENDING_REVIEW` |
| **`manifest.approvedDocumentCount` / `manifest.documents`** | **`0` / `[]`** | `manifest.json` v1.0.0 chưa có tài liệu nào được phê duyệt |
| Mục thiếu nội bộ (`missingBuildingSources[]`) | **`10`** | `9` mục `MISSING_BUILDING_SOURCE` + `1` mục `app-guide` (`UNVERIFIED_NOT_AUTHORED_YET`) |
| Evaluation samples thực tế (`EVAL_SAMPLE`) | **`0`** | Chỉ có `8` `TEMPLATE_EXAMPLE` placeholder (`2` gold, `2` unanswerable, `4` red team) |
| Operational Dataset snapshot (`validation-report.json`) | **`1,411` bản ghi** | Dữ liệu tổng hợp kiểm thử (8 models: `100` Room, `127` User, `175` Ticket, `500` Invoice, `444` Payment, `40` Feedback, `25` Notification, `MediaAsset = 0`) |
| Tiến độ RAG Waves | **Wave 1: Hoàn tất** | **Wave 2, Wave 3, Wave 4: Chưa triển khai** |

### Danh sách 10 mục còn thiếu nội bộ của tòa nhà (`missingBuildingSources[]`)
1. `building-jurisdiction` (`MISSING_BUILDING_SOURCE`): Địa chỉ & địa bàn hành chính chính thức của tòa nhà (`BuildingConfig.address` hiện `null`).
2. `regulations` (`MISSING_BUILDING_SOURCE`): Nội quy quản lý, sử dụng nhà chung cư do Hội nghị nhà chung cư thông qua / BQL-BQT ban hành.
3. `regulations` (`MISSING_BUILDING_SOURCE`): Quy định giờ yên tĩnh, thi công cải tạo căn hộ, chuyển đồ/nhập trạch và nuôi thú cưng.
4. `fees-billing` (`MISSING_BUILDING_SOURCE`): Biểu phí dịch vụ quản lý, phí gửi xe, đơn giá điện/nước/tiện ích thực tế và lịch phát hành/hạn nộp.
5. `fees-billing` (`MISSING_BUILDING_SOURCE`): Tài khoản ngân hàng thu phí chính thức và quy định xử lý nộp chậm.
6. `parking-visitors` (`MISSING_BUILDING_SOURCE`): Quy trình đăng ký/hủy thẻ xe, hạn mức chỗ đỗ và quy định khách ra vào/giao nhận hàng.
7. `repairs-maintenance` (`MISSING_BUILDING_SOURCE`): Phân định trách nhiệm bảo trì sở hữu chung/riêng, bảng giá sửa chữa có phí và SLA thực tế.
8. `fire-safety-emergency` (`MISSING_BUILDING_SOURCE`): Phương án PCCC cơ sở, sơ đồ thoát hiểm từng tầng, vị trí tập kết và đầu mối khẩn cấp nội bộ.
9. `facilities` (`MISSING_BUILDING_SOURCE`): Danh mục tiện ích thực tế đang vận hành, giờ mở cửa và nội quy sử dụng.
10. `app-guide` (`UNVERIFIED_NOT_AUTHORED_YET`): Hướng dẫn sử dụng Web Portal cư dân (biên soạn từ `web/src/pages/resident-portal/`).

---

## 10. Lộ trình 4 Wave & Tiêu chí Nghiệm thu (Roadmap & Acceptance Criteria)

Giữ nguyên thứ tự 4 Wave của nhánh AI Resident Assistant (không đánh số lại):

| Wave | Tên giai đoạn | Trạng thái | Tiêu chí nghiệm thu chính |
| :--- | :--- | :---: | :--- |
| **Wave 1** | **Document Security, Metadata, Lifecycle & Ingestion Foundation** | **Completed** | Đã chặn cứng `INTERNAL_SOP ⇒ STAFF_ONLY` ở mọi tầng & DB CHECK; provenance bắt buộc khi `PUBLISHED`; chống fork phiên bản & chồng lấp hiệu lực UTC; loại bỏ silent truncation; nền tảng parse Markdown/PDF sau `RAG_INGESTION_ENABLED=false`; unit + PG16 integration tests PASS. |
| **Wave 2** | **Chunking, DocumentChunk, Embedding, Indexing & Hybrid Retrieval** | **Pending** | Thiết kế & migrate `DocumentChunk` (kèm metadata nguồn/phiên bản/hiệu lực); tích hợp embedding provider tiếng Việt; pipeline index/re-index & gỡ bản `ARCHIVED`/hết hạn; hybrid retrieval (vector + lexical); re-check live eligibility từ PostgreSQL; kiểm thử bảo mật chống rò rỉ `STAFF_ONLY`/`INTERNAL_SOP`. |
| **Wave 3** | **Retrieval, Citations, Abstention, Assistant API & Resident UI** | **Pending** | API trợ lý cư dân có JWT/RBAC, tool đọc dữ liệu cá nhân tách khỏi shared RAG; bắt buộc citations (`docId`, `sectionId`, `version`); cơ chế abstention khi thiếu bằng chứng; UI cư dân rõ ràng không tạo actor/role AI mới; chống prompt injection & rate limit. |
| **Wave 4** | **Real Corpus Evaluation, Benchmarking & Production Readiness** | **Pending** | Chạy benchmark tự động trên tập `EVAL_SAMPLE` thực tế (Gold, Unanswerable, Red Team); xác nhận 0% rò rỉ `INTERNAL_SOP`/`STAFF_ONLY`/dữ liệu căn hộ khác; hoàn thiện runbook giám sát, rollback, cập nhật nguồn và quyết định go/no-go. |

> **Lưu ý về tiến độ corpus:** Việc thu thập, xác minh và kiểm duyệt **Knowledge Corpus** (bao gồm tài liệu nội bộ BQL và bộ câu hỏi `EVAL_SAMPLE`) đã bắt đầu **song song với Wave 1** và **phải tiếp tục trước/đồng thời với Wave 2**. Không đợi đến Wave 4 mới tạo dataset thực tế.

---

## 11. Tài liệu Liên quan & Trách nhiệm Quản trị (Related Documentation & Ownership)

### 11.1. Tài liệu liên quan
- **Dataset điều hướng chung:** [backend/dataset/README.md](../backend/dataset/README.md)
- **Operational Dataset & từ điển dữ liệu:** [backend/dataset/operational/README.md](../backend/dataset/operational/README.md) · [DATA_DICTIONARY.md](../backend/dataset/operational/DATA_DICTIONARY.md)
- **Knowledge Corpus & biểu mẫu:** [backend/dataset/knowledge-base/README.md](../backend/dataset/knowledge-base/README.md) · [manifest.json](../backend/dataset/knowledge-base/manifest.json) · [document-template.md](../backend/dataset/knowledge-base/document-template.md)
- **Nguồn gốc pháp luật & validator:** [sources/README.md](../backend/dataset/knowledge-base/sources/README.md) · [source-register.json](../backend/dataset/knowledge-base/sources/source-register.json) · [source-register.test.ts](../backend/dataset/knowledge-base/sources/source-register.test.ts)
- **Evaluation Dataset & benchmark policy:** [backend/dataset/evaluation/README.md](../backend/dataset/evaluation/README.md) · [public-benchmarks.md](../backend/dataset/evaluation/public-benchmarks.md)
- **Bản đồ mã nguồn & kiến trúc dự án:** [PROJECT_MAP.md](PROJECT_MAP.md) · [DOMAIN_MODEL_AND_MIGRATION_PLAN.md](architecture/DOMAIN_MODEL_AND_MIGRATION_PLAN.md) · [ROLE_PERMISSION_MATRIX.md](architecture/ROLE_PERMISSION_MATRIX.md)
- **Bảo mật, vận hành & đặc tả sản phẩm:** [SECURITY_AUDIT.md](security/SECURITY_AUDIT.md) · [DEPLOYMENT_RUNBOOK.md](operations/DEPLOYMENT_RUNBOOK.md) · [MASTER_FEATURE_SPEC.md](product/MASTER_FEATURE_SPEC.md) · [10_PROMPT_ROADMAP.md](roadmap/10_PROMPT_ROADMAP.md)

### 11.2. Phân định trách nhiệm (Ownership)

| Vai trò / Đơn vị | Trách nhiệm chính | Giới hạn |
| :--- | :--- | :--- |
| **Engineering / Gemini** | Thu thập kỹ thuật từ nguồn công khai chính thức, kiểm tra tính toàn vẹn (SHA-256, magic bytes, text layer), xây dựng nền tảng ingestion, validation tự động, tài liệu kiến trúc và cổng CI. | Không tự phê duyệt pháp lý (`PENDING_REVIEW → APPROVED`), không bịa chính sách tòa nhà, không dùng dữ liệu thật của cư dân làm test fixture. |
| **Ban Quản lý (BQL) / Đơn vị có thẩm quyền của tòa nhà** | Cung cấp tài liệu nội bộ chính thức (nội quy, biểu phí, quy định xe/khách, phương án PCCC cơ sở, tiện ích, địa chỉ hành chính) và phê duyệt tính chính xác nghiệp vụ trước khi xuất bản. | Chịu trách nhiệm xác thực phiên bản, thời hạn hiệu lực và phạm vi `RESIDENTS` vs `STAFF_ONLY` trước khi `PUBLISHED`. |
| **Chủ quản dự án (Project Owner)** | Kiểm duyệt phạm vi sản phẩm, tiêu chuẩn chất lượng, kết quả đánh giá RAG và quyết định đưa hệ thống vào sử dụng thực tế (go/no-go). | Căn cứ trên bằng chứng benchmark thực tế ở Wave 4 và xác nhận phê duyệt nguồn từ đơn vị có thẩm quyền. |
