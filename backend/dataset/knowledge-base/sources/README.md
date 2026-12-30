# Nguồn Tài Liệu Gốc (`backend/dataset/knowledge-base/sources/`)

Thư mục này lưu trữ các tệp gốc tải từ cổng thông tin pháp luật chính thức (`vanban.chinhphu.vn` / `datafiles.chinhphu.vn`, `congbao.chinhphu.vn` / `congbaocdn.chinhphu.vn`, `moc.gov.vn`) cùng sổ đăng ký nguồn [`source-register.json`](source-register.json) (`schemaVersion: "1.1.0"`).

> **Cảnh báo trạng thái:** Toàn bộ tài liệu trong `raw/` hiện có `reviewStatus = "PENDING_REVIEW"` và **CHƯA được phê duyệt** để trả lời cư dân. `manifest.json` giữ nguyên `approvedDocumentCount = 0` và `documents = []`.

---

## 1. Quy mô hiện tại (tính đến `2026-12-30`)

- **9 nguồn văn bản gốc** (**17 tệp**: 13 PDF + 2 DOCX + 2 DOC, `62,557,877` bytes).
- **7 văn bản sửa đổi Luật Nhà ở `27/2023/QH15`** được theo dõi trong `amendingLawReferences[]` (theo Điều 128 khoản 2 Luật `56/2026/QH16`). Toàn bộ 7/7 văn bản đã được đối chiếu điều khoản gốc từ bản PDF/DOC/DOCX chính thức (`43/2024/QH15` đổi ngày hiệu lực; 6 văn bản còn lại được xác nhận nằm ngoài phạm vi vận hành nhà chung cư của cư dân, tất cả vẫn giữ `reviewStatus = "PENDING_REVIEW"`).
- **1 văn bản địa phương** (`QĐ 33/2025/QĐ-UBND` Hà Nội) giữ tại `excludedOrUnavailableSources` (`HTTP 403` từ `vbpl.vn` + chưa xác minh địa bàn tòa nhà).
- **10 mục thiếu nội bộ** (`9` `MISSING_BUILDING_SOURCE` + `1` `app-guide` `UNVERIFIED_NOT_AUTHORED_YET`).

## 2. Phân tách thời điểm hiệu lực & bản thay thế Word

1. **Phân biệt `consolidatedAt` và `effectiveFrom`:** 4 văn bản hợp nhất (`17/VBHN-BXD`, `21/VBHN-BXD`, `58/VBHN-VPQH`, `95/2026/VBHN-TT-BXD`) đặt `effectiveFrom = null` và liệt kê từng văn bản gốc/sửa đổi trong `consolidatedInstruments[]`.
2. **Văn bản chưa có hiệu lực (`FUTURE_EFFECTIVE`):** Luật Nhà ở `56/2026/QH16` ban hành `21/11/2026`, hiệu lực từ `01/07/2027` (thay thế `27/2023/QH15`, trừ chuyển tiếp Điều 129). Tuyệt đối không dùng để khẳng định quy định đang có hiệu lực ngày `30/12/2026`.
3. **Thông tư `31/2026/TT-BXD` (Sửa đổi `01:2026 QCVN 04:2021/BXD`):** Đã có hiệu lực từ **`15/12/2026`** (lộ trình rà soát 6 tháng đến `15/06/2027` đối với nhà chung cư hiện hữu về chỗ để xe điện/sạc/đổi pin).
4. **PDF scan đã xác nhận toàn bộ trang & bản Word chính thức (`alternateRepresentations`):**
   - `luat-56-2026-qh16.signed.pdf` (91/91 trang 0 ký tự) → đã có `luat-56-2026-qh16.signed.docx` (`13` Chương, `129` Điều).
   - `58-vbhn-vpqh-2026.pdf` (40/40 trang 0 ký tự) → đã có `58-vbhn-vpqh-2026.signed.docx` (`8` Chương, `55` Điều).
   - `nd-105-2025-nd-cp.signed.pdf` (181/181 trang 0 ký tự) → đã có 2 tệp OLE2 `.doc` chính thức (`cb717-718.doc` & `cb719-720.doc`).

## 3. Kiểm tra tự động

Chạy trong `backend/` (được gắn vào `npm run test:dataset` và job CI `Dataset Validation & Generator Tests`):

```bash
npm run test:dataset
```
