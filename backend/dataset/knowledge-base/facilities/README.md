# Thư mục: `facilities/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho danh mục tiện ích dùng chung thực tế của tòa nhà, khung giờ hoạt động và nội quy sử dụng.
- **Ánh xạ `BuildingDocument.category`:** Chính: `RESIDENT_INFO` | Phụ: `REGULATIONS` (nội quy sử dụng tiện ích).
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Lưu ý phạm vi:** Không liệt kê hoặc bịa đặt tiện ích không tồn tại thực tế tại tòa nhà (ví dụ: không suy diễn từ các mẫu góp ý synthetic trong `backend/dataset/operational/reference-data/vietnamese-content.json`).
- **Quy ước đặt tên file:** `kb-fac-XXX-<slug>.md` (theo `docId` dạng `KB-FAC-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt.
