# Thư mục: `repairs-maintenance/`

- **Mục đích:** Lưu bản nháp biên soạn/import cho quy trình báo hỏng sự cố, phân biệt hạng mục sửa chữa miễn phí/có phí, quy trình báo giá, nghiệm thu và đánh giá chất lượng.
- **Ánh xạ `BuildingDocument.category`:** Chính: `RESIDENT_INFO` | Phụ: `OTHER`.
- **Quyền hiển thị hợp lệ cho RAG cư dân:** `visibility = RESIDENTS`, `status = PUBLISHED`, còn hiệu lực UTC.
- **Ghi chú tái sử dụng:** Có thể tham khảo taxonomy phân loại từ `backend/dataset/operational/reference-data/ticket-categories.json` (read-only) khi xây dựng hướng dẫn chọn hạng mục sự cố, nhưng **không** copy hoặc index các bản ghi `Ticket`/`WorkOrder`.
- **Quy ước đặt tên file:** `kb-rep-XXX-<slug>.md` (theo `docId` dạng `KB-REP-001`), khởi tạo từ [document-template.md](../document-template.md).
- **Trạng thái Phase 1:** `0` tài liệu đã phê duyệt.
