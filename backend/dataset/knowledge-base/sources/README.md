# Nguồn Tài Liệu Gốc (`backend/dataset/knowledge-base/sources/`)

Thư mục này lưu trữ các tệp PDF gốc tải từ cổng thông tin pháp luật chính thức (`vanban.chinhphu.vn` / `datafiles.chinhphu.vn`, `moc.gov.vn`) và sổ đăng ký nguồn [`source-register.json`](source-register.json).

> **Cảnh báo trạng thái:** Toàn bộ tài liệu trong `raw/` hiện có `reviewStatus = "PENDING_REVIEW"` và **CHƯA được phê duyệt** để trả lời cư dân. `manifest.json` giữ nguyên `approvedDocumentCount = 0` và `documents = []`.

---

## 1. Cấu trúc

```text
sources/
├── README.md
├── source-register.json    # Sổ đăng ký nguồn, SHA-256, tình trạng pháp lý & MISSING_BUILDING_SOURCE
└── raw/                    # 10 tệp PDF gốc cho 7 văn bản pháp luật cấp quốc gia (33.56 MB)
```

## 2. Nguyên tắc quản trị bắt buộc

1. **Không tự động phê duyệt:** Tài liệu tải về mặc định `PENDING_REVIEW`; chỉ được đưa vào `BuildingDocument` (`PUBLISHED`, `RESIDENTS`, khác `INTERNAL_SOP`) sau khi rà soát pháp lý và nội dung.
2. **Văn bản địa phương (`QĐ 33/2025/QĐ-UBND` Hà Nội):** Chưa đưa vào danh mục nguồn áp dụng vì địa bàn tòa nhà chưa được xác minh (`BuildingConfig.address = null`) và liên kết tải trực tiếp trên `vbpl.vn` trả `HTTP 403 Forbidden` (ghi nhận tại `excludedOrUnavailableSources`).
3. **PDF bản scan & vượt ngưỡng 100 trang:**
   - `58-vbhn-vpqh-2026.pdf` (40 trang, 18.2 MB) và `nd-105-2025-nd-cp.signed.pdf` (181 trang, 6.6 MB) trả `0` ký tự ở trang 1 (`LIKELY_SCANNED_IMAGE_PDF`) → cần OCR/rà soát thủ công trước Wave 2.
   - `21-vbhn-bxd-2026.pdf` (106 trang) và `nd-105-2025-nd-cp.signed.pdf` (181 trang) vượt `MAX_PDF_PAGES = 100` mặc định của Wave 1 → cần phân đoạn khi xử lý ở Wave 2.
4. **Không bịa đặt tài liệu nội bộ:** Mọi chính sách, biểu phí, số điện thoại, giờ hoạt động, sơ đồ thoát hiểm riêng của tòa nhà phải do Ban Quản Lý/Ban Quản Trị cung cấp; hiện được đánh dấu `MISSING_BUILDING_SOURCE` trong `source-register.json`.
