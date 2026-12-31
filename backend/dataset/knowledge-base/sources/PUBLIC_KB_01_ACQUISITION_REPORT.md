# Báo Cáo Thu Thập & Kiểm Nhận Nguồn Tri Thức Công Khai (`TASK PUBLIC-KB-01`)

- **Ngày thực hiện:** `2026-12-31` (`Asia/Ho_Chi_Minh`)
- **Branch:** `Hiếu` (baseline: `7fa9a9793b7497734d33d4e9fa028847d4d2ca18`; `origin/main` giữ nguyên `2a643ba36550625a19d3c0f221d36704eab0c7a8`)
- **Mục đích:** Thu thập nguồn chính thống ban đầu cho Knowledge Corpus kiến thức chung (General Knowledge Corpus) của Trợ lý AI Cư dân khi chưa có tài liệu nội bộ được xác minh từ Ban quản lý (BQL) của một tòa nhà cụ thể.
- **Trạng thái tổng thể:** **100% nguồn bắt buộc trong Mục 3 & 4 đã xác minh/tải từ cổng chính thức; 0 tài liệu được phê duyệt (`approvedSourceCount = 0`, `approvedDocumentCount = 0`, toàn bộ `doNotIndex = true`).**
- **Ghi chú về tính đầy đủ trích xuất:** Trong 6 tệp PDF mới tải, 3 tệp có đầy đủ lớp văn bản tiếng Việt (`132/VBHN-VPQH`, `240/2026/VBHN-LQ-VPQH`, `92/2026/VBHN-TT-BXD`) và 3 tệp là PDF ảnh scan 0 ký tự (`54/2026/NĐ-CP`, `HD-QC06-2024-BXD`, `91/2025/QH15`); không áp dụng/không tuyên bố OCR trong đợt intake này.

---

## 1. Bảng Kiểm Nhận Đầy Đủ 18 Trường — Nguồn Chính Thức (Mục 3 & Mục 4)

### 1.1. Tóm tắt định danh, tệp gốc & mã băm SHA-256

| # | Source ID | Số hiệu / Tên chính thức | Cơ quan ban hành | Ngày ban hành | Ngày hiệu lực | Trạng thái pháp lý | Dung lượng (bytes) & Loại | SHA-256 tệp gốc | Tệp cục bộ |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `SRC-HOUSING-LAW-132-2025` *(mới)* | `132/VBHN-VPQH` — Văn bản hợp nhất Luật Nhà ở | Văn phòng Quốc hội | `2025-08-29` *(ngày hợp nhất)* | `null` *(xem danh sách hợp nhất; hết hạn nền `2027-06-30`)* | `REVIEW_REQUIRED` (Hiện hành có lưu ý sửa đổi) | `1,832,333` (`PDF`, 139p) | `728fc0be8ec112b5e4b3481221f0375beba71bedcf74499cdf777092b8a0f6df` | `raw/132-vbhn-vpqh.pdf` |
| 2 | `SRC-VBHN-BXD-21-2026` *(đã có — xác minh mirror)* | `21/VBHN-BXD` — Văn bản hợp nhất Nghị định quy định chi tiết Luật Nhà ở | Bộ Xây dựng | `2026-03-30` *(ngày hợp nhất)* | `null` *(gộp `95/2024` + `54/2026`)* | `REVIEW_REQUIRED` | `1,164,209` (`PDF`, 106p) + `398,422` (`PDF`, 64p) | `5966f9e675e0aacb3324dcf02e6c6016a9c9e917bebad4ed943840bc92d18252` *(mirror `moc.gov.vn` khớp tuyệt đối)* | `raw/21-vbhn-bxd-2026.pdf`, `raw/21-vbhn-bxd-2026-kem.pdf` |
| 3 | `SRC-VBHN-BXD-17-2026` *(đã có — bổ sung URL)* | `17/VBHN-BXD` — Văn bản hợp nhất Thông tư chi tiết Luật Nhà ở (kèm Quy chế quản lý, sử dụng nhà chung cư) | Bộ Xây dựng | `2026-03-24` *(ngày hợp nhất)* | `null` *(gộp `05/2024`, `09/2025`, `32/2025`, `08/2026`)* | `REVIEW_REQUIRED` | `1,585,835` (`PDF`, 72p) + `1,183,484` (`PDF`, 74p) | `58aa280aa028addc737f05e9036d4d13252f0bc79f3b311c4ad8c634e0aaf4cc` | `raw/17-vbhn-bxd-2026.pdf`, `raw/17-vbhn-bxd-2026-phuluc.pdf` |
| 4 | `SRC-HOUSING-DECREE-54-2026` *(mới)* | `54/2026/NĐ-CP` — Sửa đổi, bổ sung một số điều các Nghị định nhà ở, kinh doanh BĐS | Chính phủ | `2026-02-09` | `2026-02-09` | `IN_FORCE` | `1,045,065` (`PDF`, 22p) | `e4890cf0d33c8bab894a6ffd19ea286cfe9fef977f3e33087e206184b2b30221` | `raw/54-2026-nd-cp.signed.pdf` |
| 5 | `SRC-PCCC-LAW-240-2026` *(mới)* | `240/2026/VBHN-LQ-VPQH` — Văn bản hợp nhất Luật PCCC và CNCH | Văn phòng Quốc hội | `2026-12-23` *(ngày hợp nhất)* | `null` *(CẢNH BÁO: đã gộp `42/2026/QH16` hiệu lực `2027-03-01`)* | `REVIEW_REQUIRED` (Hiệu lực hỗn hợp) | `1,085,934` (`PDF`, 41p) | `291010927ae67a89a0076aeed50700e93291239b7f30d8aef469daf215a14009` | `raw/240-2026-vbhn-lq-vpqh.signed.pdf` |
| 6 | `SRC-DECREE-PCCC-105-2025` *(đã có)* | `105/2025/NĐ-CP` — Quy định chi tiết Luật PCCC và CNCH | Chính phủ | `2025-05-15` | `2025-07-01` | `REVIEW_REQUIRED` | `6,565,982` (`PDF`, 181p) + 2 `.doc` (`1,130,496` & `2,270,208`) | `21f2c7373b57fdf0c88617a504521e72b31f1948a71279a8d2f52a40b0ae116d` | `raw/nd-105-2025-nd-cp.signed.pdf` + 2 `.doc` |
| 7 | `SRC-PCCC-QCVN06-92-2026` *(mới)* | `92/2026/VBHN-TT-BXD` — Văn bản hợp nhất Thông tư ban hành QCVN 06:2022/BXD | Bộ Xây dựng | `2026-09-28` *(ngày hợp nhất)* | `null` *(gộp `06/2022` + `09/2023`)* | `REVIEW_REQUIRED` | `3,234,731` (`PDF`, 230p) | `254c783b0626140904d4c0737ffe03505d0e0457105f31da9cbc0c10207a1294` | `raw/BXD_92-2026-VBHN-TT-BXD_28092026.pdf` |
| 8 | `SRC-PCCC-TECH-GUIDE-MOC` *(mới)* | `HD-QC06-2024-BXD` — Tài liệu kỹ thuật hướng dẫn giải pháp cấp thiết thoát nạn, ngăn cháy lan, trang bị PCCC/CNCH | Bộ Xây dựng | `null` *(chưa xác minh được ngày đăng chính xác do trang tin SharePoint timeout; URL chứa `/2024/`)* | `null` *(không phải VBQPPL)* | `SUPPLEMENTARY_GUIDANCE` | `8,865,953` (`PDF`, 35p) | `0f500658ed4053da52ab2b2a8b0311d23500b564efb698908dd8dc97832ca8a4` | `raw/MOC_HD_QC_06_PCCC_CNCH.pdf` |
| 9 | `SRC-PERSONAL-DATA-LAW-91-2025` *(mới)* | `91/2025/QH15` — Luật Bảo vệ dữ liệu cá nhân | Quốc hội | `2025-06-26` | `2026-01-01` | `IN_FORCE` | `1,113,153` (`PDF`, 23p) | `c3b87f994cedcedb69d38c590dcca2bb7700aab65e518a2a3a5ffbf22048b9ee` | `raw/luat-91-2025-qh15.signed.pdf` |
| 10 | `SRC-LAW-PCCC-42-2026` *(đã có — FUTURE)* | `42/2026/QH16` — Sửa đổi Luật vũ khí/vật liệu nổ và Luật PCCC & CNCH | Quốc hội | `2026-11-20` | `2027-03-01` | **`FUTURE_EFFECTIVE`** | `4,242,988` (`PDF`, 9p) | `f3cedc6d3a545b84f2bbdafaa611b5b95e8326eaec705526a7a29292b64684c7` | `raw/luat-42-2026-qh16.signed.pdf` |
| 11 | `SRC-LAW-HOUSING-56-2026` *(đã có — FUTURE)* | `56/2026/QH16` — Luật Nhà ở mới | Quốc hội | `2026-11-21` | `2027-07-01` | **`FUTURE_EFFECTIVE`** | `24,324,892` (`PDF`, 91p) + `183,217` (`DOCX`) | `cdb36f595323efb77e3fc51d341fbbfe97dab8963606dd83c3688e992c839c40` | `raw/luat-56-2026-qh16.signed.pdf` + `.docx` |

### 1.2. Chi tiết provenance, quan hệ sửa đổi, chất lượng trích xuất, bản quyền & điều kiện index

| Source ID | Source URL | Download URL | Quan hệ sửa đổi / thay thế | Đối tượng (`intendedAudience`) | Phạm vi (`intendedScope`) | Kết quả trích xuất & khả năng đọc | Quyền / tái sử dụng | Phê duyệt | Đủ điều kiện index |
|---|---|---|---|---|---|---|---|---|---|
| `SRC-HOUSING-LAW-132-2025` | `https://vanban.chinhphu.vn/?docid=215257&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2025/9/132-vbhn-vpqh.pdf` | Gộp `27/2023/QH15` + `43/2024`, `47/2024`, `84/2025`, `90/2025`, `93/2025`. Chưa gồm `113/2025/QH15`, `142/2025/QH15`. Bị thay thế từ `2027-07-01` bởi `56/2026/QH16` (trừ Điều 129). | `RESIDENTS` | `GENERAL_VIETNAM` | **139/139 trang có text** (`262,194` ký tự không khoảng trắng). Vượt `MAX_PDF_PAGES=100`. | Điều 15 Luật SHTT (VBQPPL hợp nhất, không bảo hộ quyền tác giả) | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-VBHN-BXD-21-2026` | `https://vanban.chinhphu.vn/?docid=217362&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/3/21-vbhn-bxd.pdf` *(mirror `moc.gov.vn/Images/FileVanBan/BXD_21-VBHN-BXD_30032026%281%29.pdf` khớp SHA-256 100%)* | Gộp `95/2024/NĐ-CP` + `54/2026/NĐ-CP`. | `RESIDENTS` | `GENERAL_VIETNAM` | **106/106 trang có text** (`215,343` ký tự); kèm 62/64 trang có text (`68,831` ký tự). Vượt `MAX_PDF_PAGES=100`. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-VBHN-BXD-17-2026` | `https://moc.gov.vn/vn/pages/ChiTietVanBan.aspx?TypeVB=2&vID=4897` *(+ `vanban.chinhphu.vn/?docid=217338`, `moc.gov.vn/?IDNews=92870`)* | `https://moc.gov.vn/Images/FileVanBan/BXD_17-VBHN-BXD_24032026.pdf` (+ `_Phuluc.pdf`) | Gộp `05/2024/TT-BXD` + `09/2025`, `32/2025`, `08/2026/TT-BXD`. | `RESIDENTS` | `GENERAL_VIETNAM` | **72/72** (`149,340` ký tự) & **74/74** (`108,241` ký tự) trang có text. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-HOUSING-DECREE-54-2026` | `https://vanban.chinhphu.vn/?docid=216924&orggroupid=2&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/02/54-ndcp.signed.pdf` | Sửa đổi `95/2024/NĐ-CP`; đã hợp nhất vào `SRC-VBHN-BXD-21-2026`. | `REFERENCE_ONLY` | `GENERAL_VIETNAM` | **PDF SCAN: 0/22 trang có text** (`0` ký tự). Chưa có DOCX/DOC chính thức; không OCR. Dùng `21/VBHN-BXD` để trích xuất. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-PCCC-LAW-240-2026` | `https://vanban.chinhphu.vn/?docid=220997&orggroupid=1&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/240-vbhn-vpqh.signed.pdf` | Gộp `55/2024/QH15` (`2025-07-01`), `118/2025` & `135/2025` (`2026-07-01`), và **`42/2026/QH16` (`FUTURE_EFFECTIVE` `2027-03-01`)**. | `RESIDENTS` | `GENERAL_VIETNAM_MIXED_EFFECTIVE_DATES` | **41/41 trang có text** (`76,435` ký tự). Bắt buộc tách điều khoản `42/2026/QH16` trước `2027-03-01`. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-DECREE-PCCC-105-2025` | `https://vanban.chinhphu.vn/?classid=1&docid=213702&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2025/5/105-ndcp.signed.pdf` (+ 2 `.doc` Công báo) | Hướng dẫn chi tiết `55/2024/QH15`. | `RESIDENTS` | `GENERAL_VIETNAM` | PDF gốc scan `0/181` trang; **có sẵn 2 tệp OLE2 `.doc` chính thức**. Vượt `MAX_PDF_PAGES=100`. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-PCCC-QCVN06-92-2026` | `https://moc.gov.vn/vn/Pages/chitiettin.aspx?ChuyenmucID=1196&IDNews=97494` | `https://moc.gov.vn/Images/FileVanBan/BXD_92-2026-VBHN-TT-BXD_28092026%281%29.pdf` | Gộp `06/2022/TT-BXD` (`2023-01-16`) + `09/2023/TT-BXD` Sửa đổi 1:2023 (`2023-12-01`). | `REFERENCE_ONLY` | `GENERAL_VIETNAM_TECHNICAL` | **230/230 trang có text** (`367,539` ký tự). Vượt `MAX_PDF_PAGES=100`; cần chuyên gia PCCC rà soát. | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-PCCC-TECH-GUIDE-MOC` | `https://www.moc.gov.vn/vn/tin-tuc/1269/95092/tai-lieu-ky-thuat-huong-dan-giai-phap-cap-thiet-tang-cuong-ve-thoat-nanngan-chan-chay-lan-va-trang-bi-phuong-tien-pccc-va-cnch-doi-voi-nha-o-nhieu--.aspx` | `https://www.moc.gov.vn/Images/editor/files/Congvan2020/2024/HD%20QC%2006.pdf` | Hướng dẫn bổ trợ, **không thay thế** luật, QCVN 06 hoặc phương án PCCC tòa nhà. | `REFERENCE_ONLY` | `GENERAL_VIETNAM_SUPPLEMENTARY_GUIDANCE` | **PDF SCAN: 0/35 trang có text** (`0` ký tự); chưa OCR. | Cần rà soát điều khoản trích dẫn (không phải VBQPPL) | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-PERSONAL-DATA-LAW-91-2025` | `https://vanban.chinhphu.vn/default.aspx?classid=1&docid=214590&pageid=27160&typegroupid=3` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2025/7/91qh.signed.pdf` | Độc lập; quản trị dữ liệu nội bộ, tối thiểu hóa PII, tách dữ liệu cư dân. | **`INTERNAL_GOVERNANCE`** | **`INTERNAL_SYSTEM_GOVERNANCE`** | **PDF SCAN: 0/23 trang có text** (`0` ký tự); chưa OCR. **Không dùng cho FAQ cư dân thông thường.** | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-LAW-PCCC-42-2026` | `https://vanban.chinhphu.vn/?pageid=27160&docid=220655&classid=1&orggroupid=1` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/luat42-2026-qh16_0003.signed.pdf` | Sửa đổi `SRC-VBHN-VPQH-58-2026` / `55/2024/QH15`; đã gộp trong `SRC-PCCC-LAW-240-2026`. | `INTERNAL_GOVERNANCE` | `GENERAL_VIETNAM_FUTURE_EFFECTIVE` | PDF scan `0/9` trang (`0` ký tự). **Chưa có hiệu lực trước `2027-03-01`.** | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |
| `SRC-LAW-HOUSING-56-2026` | `https://vanban.chinhphu.vn/?docid=220670&orggroupid=1&pageid=27160` | `https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/12/luat56nhao.signed.pdf` (+ `.docx` Công báo) | Thay thế `SRC-LAW-HOUSING-27-2023` và `SRC-HOUSING-LAW-132-2025` từ `2027-07-01` (trừ Điều 129). | `INTERNAL_GOVERNANCE` | `GENERAL_VIETNAM_FUTURE_EFFECTIVE` | PDF scan `0/91` trang; **đã có DOCX chính thức** (13 Chương, 129 Điều). **Chưa có hiệu lực trước `2027-07-01`.** | Điều 15 Luật SHTT | `PENDING_REVIEW` | `doNotIndex = true` |

### 1.3. Nguồn không tải được / lỗi tạm thời / lưu ý kỹ thuật
- `https://www.moc.gov.vn/vn/tin-tuc/1269/95092/...` (trang tin bài viết của `SRC-PCCC-TECH-GUIDE-MOC`): truy cập lần 1 trả `HTTP 200` (lấy được liên kết PDF `/Images/editor/files/Congvan2020/2024/HD%20QC%2006.pdf` và đã tải PDF thành công `8,865,953` bytes); truy cập lại lấy ngày đăng gặp lỗi SharePoint `Save Conflict` / timeout. Ngày ban hành ghi nhận `null` cho tới khi xác minh trực tiếp.
- 3 tệp PDF gốc mới tải là ảnh scan 0 ký tự (`54-2026-nd-cp.signed.pdf`, `MOC_HD_QC_06_PCCC_CNCH.pdf`, `luat-91-2025-qh15.signed.pdf`): chưa tìm thấy bản Word Công báo qua các truy vấn tự động không vượt rào; **không claim OCR** và **không thay bằng bản bên thứ ba**. Riêng `54/2026/NĐ-CP` đã được hợp nhất đầy đủ vào bản text `21-vbhn-bxd-2026.pdf`.
- `SRC-LOCAL-HANOI-QD33-2025` (từ đợt trước): giữ nguyên tại `excludedOrUnavailableSources[]` (`HTTP 403` từ `vbpl.vn` + chưa xác minh địa bàn tòa nhà).

---

## 2. Sổ Tay Cư Dân Công Khai & Mẫu Nội Quy — Chỉ Nghiên Cứu (`RESEARCH_ONLY`, 0 tệp tải về)

Kiểm tra `HEAD` ngày `2026-12-31` (tuyệt đối **không tải, không sao chép, không đưa vào repository, không trích xuất dữ liệu riêng của tòa nhà khác**):

| Reference ID | Nguồn | Kết quả `HEAD` | Đánh giá bản quyền / tái sử dụng | Sử dụng cho phép | Trạng thái / Index |
|---|---|---|---|---|---|
| `REF-APT-TEMPLATE-UNITIFY-2026` | `https://unitify.com/vi/templates/ban-noi-quy-nha-chung-cu-mau` | `HTTP 200` | Bảo lưu mọi quyền (`© 2026 Unitify Limited`) | Tham khảo cấu trúc mục lục nội quy | `REFERENCE_ONLY` / `doNotIndex = true` |
| `REF-APT-BOTANICA-HANDBOOK` | `https://fliphtml5.com/cvkon/tsan/S%E1%BB%94_TAY_C%C6%AF_D%C3%82N/` | `HTTP 403` | Upload bên thứ ba trên FlipHTML5, không rõ quyền | Không truy cập vượt rào; chỉ xem mô tả chủ đề | `REFERENCE_ONLY` / `doNotIndex = true` |
| `REF-APT-CT18-HANDBOOK-2010` | `https://ct18viethung.wordpress.com/2024/09/10/so-tay-cu-dan-ct18-nam-2010/` | `HTTP 200` | Blog cộng đồng, tài liệu năm 2010 đã lỗi thời | Tham khảo lịch sử cấu trúc giao tiếp cư dân | `REFERENCE_ONLY` / `doNotIndex = true` |
| `REF-APT-NOVALAND-SCRIBD` | `https://www.scribd.com/document/1093081991/SAV-Apartment-So-tay-Cu-da-n-pdf` | `HTTP 200` | `© All Rights Reserved` trên Scribd | Không tải/không tái đăng; chỉ phân tích chủ đề | `REFERENCE_ONLY` / `doNotIndex = true` |
| `REF-APT-RESIDENT-PORTAL-QLVHTN` | `https://www.qlvhtn.vn/TRANG-DANH-CHO-CU-DAN` | `HTTP 200` | Trang mẫu bên thứ ba, chưa rõ quyền tái sử dụng | Tham khảo UX các mục cổng cư dân | `REFERENCE_ONLY` / `doNotIndex = true` |

**Nghiêm cấm chuyển dữ liệu đặc thù từ chung cư khác sang dự án này:** phí gửi xe, phí quản lý, đơn giá điện/nước, hotline/điện thoại khẩn cấp, quy trình ra vào/thẻ từ, quy định cải tạo riêng, tiện ích/giờ mở cửa, sơ đồ thoát hiểm.

---

## 3. Phân Biệt Pháp Lý & Kiến Trúc Sản Phẩm (Mục 8)

1. **`BQT` trong pháp luật vs trong ứng dụng:**
   - Ứng dụng có đúng **3 actor tài khoản**: `ADMIN`, `STAFF` (7 phòng ban), `RESIDENT`. `BQT` đã ngừng hoạt động làm role tài khoản trong hệ thống.
   - Tuy nhiên, văn bản pháp luật Việt Nam (`132/VBHN-VPQH`, `21/VBHN-BXD`, `17/VBHN-BXD`, `56/2026/QH16`) vẫn quy định hợp pháp về **Ban quản trị nhà chung cư (BQT)** — tuyệt đối không xóa, sửa hoặc bóp méo các điều khoản này.
2. **Tách biệt 5 nhóm tri thức bắt buộc:**
   - **Nghĩa vụ pháp luật quốc gia** (`IN_FORCE`, trích nguồn điều/khoản).
   - **Hướng dẫn thực hành chung / khuyến nghị** (`SUPPLEMENTARY_GUIDANCE`, như `HD-QC06-2024-BXD`).
   - **Chính sách riêng của tòa nhà** (`MISSING_BUILDING_SOURCE` — chưa có, AI phải từ chối/abstain khi được hỏi).
   - **Quy trình nội bộ nhân sự** (`INTERNAL_SOP` / `STAFF_ONLY` — cấm đưa vào RAG cư dân).
   - **Dữ liệu cá nhân cư dân** (chịu điều chỉnh của `91/2025/QH15` — truy xuất qua REST API có JWT/RBAC, cấm index vào vector store dùng chung).

---

## 4. Phân Loại Chủ Đề Ưu Tiên (Prioritized Topic Taxonomy) cho General Knowledge Corpus

| Ưu tiên | Nhóm chủ đề (`knowledge-base/` category) | Nguồn pháp lý chính | Nội dung kiến thức chung (không chứa thông số riêng tòa nhà) |
|---|---|---|---|
| **P0** | `regulations` — Quyền, nghĩa vụ & nội quy nhà chung cư | `17/VBHN-BXD`, `132/VBHN-VPQH`, `21/VBHN-BXD` | Sở hữu chung/riêng, hành vi bị cấm, sinh hoạt cộng đồng, vai trò pháp lý của BQT/BQL/Hội nghị nhà chung cư, chuyển nhượng/cho thuê. |
| **P0** | `fire-safety-emergency` — An toàn PCCC, thoát nạn & CNCH | `240/2026/VBHN-LQ-VPQH` *(tách `42/2026`)*, `105/2025/NĐ-CP`, `58/VBHN-VPQH` | Nghĩa vụ PCCC cơ bản của cư dân, cấm chắn lối thoát nạn, an toàn điện/pin xe điện (`31/2026/TT-BXD`), cách xử lý chung khi có cháy (luôn kèm cảnh báo sơ đồ thoát hiểm thực tế do BQL cung cấp). |
| **P1** | `repairs-maintenance` — Bảo trì, sửa chữa & cải tạo căn hộ | `17/VBHN-BXD`, `132/VBHN-VPQH` | Trách nhiệm bảo trì phần chung vs riêng, nguyên tắc kinh phí bảo trì 2%, thủ tục xin phép cải tạo không ảnh hưởng kết cấu. |
| **P1** | `parking-visitors` — Chỗ để xe, xe điện & kiểm soát ra vào | `132/VBHN-VPQH`, `31/2026/TT-BXD` / `95/2026/VBHN-TT-BXD`, `17/VBHN-BXD` | Nguyên tắc chỗ để xe ô tô/xe máy/xe đạp, yêu cầu an toàn khu sạc/đổi pin xe điện (`15/12/2026` + lộ trình 6 tháng). |
| **P2** | `fees-billing` — Khung pháp lý về phí quản lý & thanh toán | `17/VBHN-BXD`, `132/VBHN-VPQH` | Nguyên tắc xác định giá dịch vụ quản lý vận hành, công khai minh bạch tài chính (không chứa mức phí giả định). |
| **P2** | `app-guide` — Hướng dẫn dùng Cổng cư dân Web Portal | Mã nguồn `web/src/pages/resident-portal/` | Cách gửi ticket sửa chữa, theo dõi hóa đơn, duyệt báo giá, báo SOS/PCCC (phân biệt rõ UI đã xác minh với SLA/phí của tòa nhà). |
| **P3** | `facilities` — Nguyên tắc sử dụng tiện ích chung | `17/VBHN-BXD` | Khung nguyên tắc chung; chỉ bổ sung chi tiết khi BQL cung cấp danh mục tiện ích và giờ mở cửa thực tế. |
| **Internal** | Quản trị dữ liệu & tuân thủ bảo vệ dữ liệu cá nhân | `91/2025/QH15` | Chỉ dành cho `ADMIN`/`STAFF` (`INTERNAL_GOVERNANCE`), kiểm soát upload, giảm thiểu PII, tách dữ liệu riêng khỏi RAG chung. |
