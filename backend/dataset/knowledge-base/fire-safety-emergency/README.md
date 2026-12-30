# Thư mục: `fire-safety-emergency/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho quy trình phòng cháy chữa cháy (PCCC), thoát nạn, sử dụng phương tiện chữa cháy và hướng dẫn tình huống khẩn cấp.
- **Ánh xạ `BuildingDocument.category`:** Chính: `FIRE_SAFETY` (không dùng danh mục nội bộ `INTERNAL_SOP`).
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Cảnh báo an toàn:** Đây là nhóm nội dung rủi ro cao liên quan trực tiếp đến an toàn tính mạng. **Tuyệt đối không** để tài liệu chưa thẩm định hoặc nội dung tự sinh bởi AI đi vào chỉ mục RAG. Không điền số điện thoại trực ban giả.
- **Quy ước đặt tên file:** `kb-emg-XXX-<slug>.md` (theo `docId` dạng `KB-EMG-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt.
