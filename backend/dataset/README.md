# Dataset Hệ Thống Quản Lý & Vận Hành Chung Cư

Thư mục `backend/dataset/` là **điểm điều hướng thống nhất** cho toàn bộ 3 nhóm dữ liệu của dự án, được tách biệt rõ ràng về mục đích sử dụng và ranh giới bảo mật cho **AI Resident Assistant (RAG)**.

> **Trạng thái hiện tại:** Đã hoàn tất **Phase A** hợp nhất thư mục và **RAG Wave 1/4** (gia cố bảo mật `INTERNAL_SOP`, metadata/provenance cho `BuildingDocument`, loại bỏ silent truncation 100k ký tự, nền tảng trích xuất Markdown/PDF sau cờ `RAG_INGESTION_ENABLED=false`). Chưa triển khai `DocumentChunk`, embedding, vector DB hay chatbot.

---

## 1. Kiến trúc 3 nhóm dữ liệu

| Nhóm | Thư mục | Hệ thống tiêu thụ | Quy tắc bảo mật đối với RAG cư dân | Tài liệu chi tiết |
| :--- | :--- | :--- | :--- | :--- |
| **1. Operational Dataset** | [`operational/`](operational/) | Dev/Sandbox Seed CLI, `npm run test:dataset`, `npm run validate:dataset`, CI job `dataset`, và `persisted-db.check.ts` | **TUYỆT ĐỐI KHÔNG index vào RAG cư dân.** Chứa dữ liệu giả lập vận hành, tài chính, căn hộ, ticket, feedback, ca trực, an ninh nội bộ và báo cáo. | [operational/README.md](operational/README.md)<br>[operational/DATA_DICTIONARY.md](operational/DATA_DICTIONARY.md) |
| **2. Apartment Knowledge Corpus** | [`knowledge-base/`](knowledge-base/) | Nguồn mẫu biên soạn/import cho `BuildingDocument` (PostgreSQL) — phục vụ AI Resident Assistant trong phase sau | **Chỉ là template/import authoring.** Nguồn chân lý duy nhất khi runtime là bảng `BuildingDocument` (`status = PUBLISHED`, `visibility = RESIDENTS`, `category != INTERNAL_SOP`, cửa sổ hiệu lực UTC hợp lệ). | [knowledge-base/README.md](knowledge-base/README.md)<br>[knowledge-base/manifest.json](knowledge-base/manifest.json) |
| **3. RAG Evaluation Dataset** | [`evaluation/`](evaluation/) | Bộ kiểm định offline cho AI Resident Assistant (Phase 2+) | Không nạp vào vector index. Tách riêng Gold QA, Unanswerable QA và Security Red Team. Phase 1 hiện có **0** mẫu `EVAL_SAMPLE` (chỉ có `TEMPLATE_EXAMPLE`). | [evaluation/README.md](evaluation/README.md)<br>[evaluation/public-benchmarks.md](evaluation/public-benchmarks.md) |

---

## 2. Ranh giới loại trừ bắt buộc (RAG Exclusion Policy)

Trợ lý AI Cư dân **KHÔNG ĐƯỢC** lập chỉ mục hoặc truy xuất trực tiếp từ:
- Toàn bộ `backend/dataset/operational/**` và các bảng PostgreSQL nghiệp vụ (`User`, `Room`, `HouseholdMember`, `Vehicle`, `Invoice`, `Payment`, `PaymentReversal`, `ExpenseVoucher`, `Budget`, `Ticket`, `Feedback`, `UtilityReading`).
- Dữ liệu vận hành nội bộ & an ninh (`Vendor`, `Asset`, `Contract`, `InventoryItem`, `StockTransaction`, `ShiftSchedule`, `ShiftAssignment`, `ChecklistRun`, `VisitorLog`, `SecurityLog`, `AuditLog`, `UserSession`, `EmergencyAlert`).
- Tài liệu `BuildingDocument` có `visibility = STAFF_ONLY`, `category = INTERNAL_SOP`, `status = DRAFT`, `status = ARCHIVED`, hoặc ngoài cửa sổ hiệu lực UTC.
- Public datasets bên ngoài (xem [evaluation/public-benchmarks.md](evaluation/public-benchmarks.md)).

> Nếu các phase sau cần trả lời dữ liệu cá nhân của chính cư dân đang đăng nhập (ví dụ: hóa đơn hoặc phiếu sự cố của căn hộ đó), hệ thống phải gọi **REST API / tool có xác thực JWT và kiểm tra RBAC/phạm vi căn hộ**, tuyệt đối không dùng vector store dùng chung.

---

## 3. Lệnh nhanh (Operational Dataset)

```bash
cd backend
npm run test:dataset       # Chạy 11 bộ kiểm thử (10 bộ operational + source-register.test.ts)
npm run validate:dataset   # Kiểm định snapshot in-memory (không ghi DB)
```

Xem hướng dẫn đầy đủ về seed an toàn (`ALLOW_DATASET_SEED`), kiểm định PostgreSQL read-only (`ALLOW_DATASET_VALIDATION`) và chính sách Zero-Asset tại [operational/README.md](operational/README.md).
