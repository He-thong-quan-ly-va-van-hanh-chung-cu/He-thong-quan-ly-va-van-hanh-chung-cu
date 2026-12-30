# Thư mục: `regulations/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho các tài liệu nội quy chung cư, quy định sinh hoạt chung, cải tạo/sửa chữa và chuyển đồ/nhập trạch.
- **Ánh xạ `BuildingDocument.category`:** Chính: `REGULATIONS` | Phụ: `MOVE_IN_OUT` (khi liên quan quy trình chuyển vào/ra).
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Quy ước đặt tên file:** `kb-reg-XXX-<slug>.md` (theo `docId` dạng `KB-REG-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Phê duyệt bắt buộc trước khi import/publish:** Đơn vị ban hành nội quy chính thức ghi rõ tại `sourceAuthority`, `sourceReference`, `approvedBy`.
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt (chưa biên soạn nội dung thực tế để tránh bịa đặt quy định).
