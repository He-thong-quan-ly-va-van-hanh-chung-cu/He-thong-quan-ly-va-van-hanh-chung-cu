# Thư mục: `parking-visitors/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho quy trình đăng ký/hủy thẻ gửi xe, quy định đỗ xe chung, tiếp đón khách ra/vào và giao nhận hàng hóa.
- **Ánh xạ `BuildingDocument.category`:** Chính: `VEHICLE_PROCESS` | Phụ: `REGULATIONS` (nếu là nội quy bãi xe).
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Ranh giới bảo mật:** Tuyệt đối **không** đưa dữ liệu đăng ký xe thực tế (`Vehicle`), biển số, hoặc nhật ký khách (`VisitorLog`) vào thư mục này.
- **Quy ước đặt tên file:** `kb-prk-XXX-<slug>.md` (theo `docId` dạng `KB-PRK-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Phê duyệt bắt buộc trước khi import/publish:** Phải được xác nhận thẩm quyền qua `sourceAuthority`, `sourceReference`, `approvedBy`.
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt.
