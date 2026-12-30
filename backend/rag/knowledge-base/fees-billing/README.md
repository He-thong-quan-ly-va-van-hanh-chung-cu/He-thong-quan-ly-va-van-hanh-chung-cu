# Thư mục: `fees-billing/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho biểu phí chung, quy tắc chốt chỉ số tiện ích, lịch phát hành hóa đơn và hướng dẫn thanh toán/đối soát chung.
- **Ánh xạ `BuildingDocument.category`:** Chính: `UTILITY_GUIDE` | Phụ: `OTHER` (khi có phụ lục phí).
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Ranh giới bảo mật:** Tuyệt đối **không** lưu dữ liệu hóa đơn cá nhân (`Invoice`), giao dịch (`Payment`), thông tin ngân hàng giả hoặc số liệu tài chính nội bộ.
- **Quy ước đặt tên file:** `kb-fee-XXX-<slug>.md` (theo `docId` dạng `KB-FEE-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Phê duyệt bắt buộc trước khi import/publish:** Phải khớp cấu hình `FeeTariff` / `BuildingConfig` đã phê duyệt, có ghi `sourceAuthority`, `sourceReference`, `approvedBy`.
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt (chưa điền mức phí giả lập).
