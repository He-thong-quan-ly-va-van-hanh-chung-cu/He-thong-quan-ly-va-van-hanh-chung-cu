# Thư mục: `app-guide/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho hướng dẫn sử dụng các chức năng dành cho cư dân trên Web Portal (đăng ký, hóa đơn, báo sự cố, phản ánh, thông báo, tài liệu, hộ gia đình, phương tiện, cảnh báo khẩn cấp).
- **Ánh xạ `BuildingDocument.category`:** Chính: `RESIDENT_INFO` | Phụ: `OTHER`.
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Ranh giới bảo mật:** Chỉ mô tả thao tác phía cư dân; không chép tài liệu kỹ thuật nội bộ từ `docs/` (như ma trận RBAC nhân sự, runbook DB, secret/env hay endpoint quản trị).
- **Quy ước đặt tên file:** `kb-app-XXX-<slug>.md` (theo `docId` dạng `KB-APP-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt.
