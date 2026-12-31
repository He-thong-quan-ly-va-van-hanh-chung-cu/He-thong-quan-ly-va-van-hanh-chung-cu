# Nguồn Tài Liệu Gốc (`backend/dataset/knowledge-base/sources/`)

Thư mục này lưu trữ các tệp gốc tải từ cổng thông tin pháp luật chính thức (`vanban.chinhphu.vn` / `datafiles.chinhphu.vn`, `congbao.chinhphu.vn` / `congbaocdn.chinhphu.vn`, `moc.gov.vn`) cùng sổ đăng ký nguồn [`source-register.json`](source-register.json) (`schemaVersion: "1.1.0"`).

> **Cảnh báo trạng thái:** Toàn bộ tài liệu trong `raw/` hiện có `reviewStatus = "PENDING_REVIEW"` (và `doNotIndex = true` đối với mọi bản ghi `PUBLIC-KB-01` và `FUTURE_EFFECTIVE`), **CHƯA được phê duyệt** để trả lời cư dân. `manifest.json` giữ nguyên `approvedDocumentCount = 0` và `documents = []`.

---

## 1. Quy mô hiện tại (tính đến `2026-12-31`, sau `PUBLIC-KB-01`)

- **16 nguồn văn bản gốc** (**24 tệp**: 20 PDF + 2 DOCX + 2 DOC, `83,978,034` bytes).
  - Trong đó `PUBLIC-KB-01` bổ sung **6 nguồn/tệp mới** (`17,177,169` bytes): `132/VBHN-VPQH`, `54/2026/NĐ-CP`, `240/2026/VBHN-LQ-VPQH`, `92/2026/VBHN-TT-BXD`, hướng dẫn kỹ thuật PCCC Bộ Xây dựng (`HD-QC06-2024-BXD`), và `91/2025/QH15` (`INTERNAL_GOVERNANCE`).
  - Đối chiếu SHA-256 tệp mirror `21/VBHN-BXD` trên `moc.gov.vn` khớp tuyệt đối `5966f9e675e0aacb3324dcf02e6c6016a9c9e917bebad4ed943840bc92d18252` với `21-vbhn-bxd-2026.pdf` đã có (không lưu trùng).
- **7 văn bản sửa đổi Luật Nhà ở `27/2023/QH15`** được theo dõi trong `amendingLawReferences[]` (theo Điều 128 khoản 2 Luật `56/2026/QH16`).
- **1 văn bản địa phương** (`QĐ 33/2025/QĐ-UBND` Hà Nội) giữ tại `excludedOrUnavailableSources` (`HTTP 403` từ `vbpl.vn` + chưa xác minh địa bàn tòa nhà).
- **10 mục thiếu nội bộ** (`9` `MISSING_BUILDING_SOURCE` + `1` `app-guide` `UNVERIFIED_NOT_AUTHORED_YET`).
- Chi tiết đánh giá 18 trường metadata cho từng nguồn và bảng phân loại chủ đề ưu tiên xem tại [`PUBLIC_KB_01_ACQUISITION_REPORT.md`](PUBLIC_KB_01_ACQUISITION_REPORT.md).

## 2. Phân tách thời điểm hiệu lực & bản thay thế Word

1. **Phân biệt `consolidatedAt` và `effectiveFrom`:** 7 văn bản hợp nhất (`17/VBHN-BXD`, `21/VBHN-BXD`, `58/VBHN-VPQH`, `95/2026/VBHN-TT-BXD`, `132/VBHN-VPQH`, `240/2026/VBHN-LQ-VPQH`, `92/2026/VBHN-TT-BXD`) đặt `effectiveFrom = null` và liệt kê từng văn bản gốc/sửa đổi trong `consolidatedInstruments[]`.
2. **Cảnh báo hiệu lực hỗn hợp trong `240/2026/VBHN-LQ-VPQH`:** Bản hợp nhất ngày `23/12/2026` đã gộp cả sửa đổi của **Luật `42/2026/QH16` (`FUTURE_EFFECTIVE`, hiệu lực `01/03/2027`)** — bắt buộc tách phân đoạn trước/sau `01/03/2027` trước khi xuất bản cho cư dân.
3. **Văn bản chưa có hiệu lực (`FUTURE_EFFECTIVE`):**
   - `SRC-LAW-HOUSING-56-2026` (`56/2026/QH16`, hiệu lực `01/07/2027`, thay thế `27/2023/QH15` và `132/VBHN-VPQH` trừ chuyển tiếp Điều 129).
   - `SRC-LAW-PCCC-42-2026` (`42/2026/QH16`, hiệu lực `01/03/2027`, sửa đổi `55/2024/QH15` / `58/VBHN-VPQH`, đã được hợp nhất vào `240/2026/VBHN-LQ-VPQH`).
4. **7 PDF scan (0 ký tự, chưa OCR):** `luat-56-2026-qh16.signed.pdf` *(đã có DOCX)*, `58-vbhn-vpqh-2026.pdf` *(đã có DOCX)*, `nd-105-2025-nd-cp.signed.pdf` *(đã có 2 DOC)*, `luat-42-2026-qh16.signed.pdf`, `54-2026-nd-cp.signed.pdf` *(đã hợp nhất trong `21-vbhn-bxd-2026.pdf` trích xuất tốt)*, `MOC_HD_QC_06_PCCC_CNCH.pdf`, và `luat-91-2025-qh15.signed.pdf`.
5. **4 PDF vượt ngưỡng `MAX_PDF_PAGES=100` mặc định của Wave 1:** `132-vbhn-vpqh.pdf` (`139` trang), `21-vbhn-bxd-2026.pdf` (`106` trang), `nd-105-2025-nd-cp.signed.pdf` (`181` trang), `BXD_92-2026-VBHN-TT-BXD_28092026.pdf` (`230` trang).

## 3. Kiểm tra tự động

Chạy trong `backend/` (được gắn vào `npm run test:dataset` và job CI `Dataset Validation & Generator Tests`):

```bash
npm run test:dataset
```
