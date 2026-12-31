# Báo Cáo Đối Soát Phiên Bản Pháp Lý & Sẵn Sàng Nguồn (`TASK PUBLIC-KB-01A`)

- **Ngày thực hiện:** `2026-12-31` (`Asia/Ho_Chi_Minh`)
- **Branch:** `Hiếu` (baseline: `ff67413d37d631645f115a6ed37d392c41f3ccd9`; `origin/main`: `2a643ba36550625a19d3c0f221d36704eab0c7a8`)
- **Trạng thái tổng thể:** **`PARTIAL`** *(đã đóng hoàn toàn đối soát 7 luật sửa đổi Luật Nhà ở, phân đoạn thời gian 18 chú thích Luật PCCC `240/2026` vs `42/2026`, kiểm chứng hợp nhất `54/2026/NĐ-CP` trong `21/VBHN-BXD`, lập bản đồ phân đoạn cho 2 tệp PDF quá khổ `132/VBHN-VPQH` & `92/2026/VBHN-TT-BXD`, bảo toàn 100% SHA-256 gốc; vẫn báo `PARTIAL` do 3 PDF ảnh scan — gồm `91/2025/QH15`, `MOC_HD_QC_06_PCCC_CNCH.pdf`, `54/2026/NĐ-CP` — và 1 trang đính chính scan 1 trang của `113/2025/QH15` chưa có bản Word Công báo, đồng thời trang tin `moc.gov.vn` cho `SRC-PCCC-TECH-GUIDE-MOC` vẫn timeout / HTTP 500 nên giữ `issuedAt = null`).*
- **Ranh giới an toàn:** `approvedSourceCount = 0`, `approvedDocumentCount = 0`, toàn bộ `doNotIndex = true`, `reviewStatus = "PENDING_REVIEW"`, `RAG_INGESTION_ENABLED = "false"`. Không triển khai `DocumentChunk`, embedding, vector DB, OCR hay parser mới.

---

## A. Đối Soát Phiên Bản Luật Nhà Ở (`SRC-HOUSING-LAW-132-2025` & Chuỗi 7 Luật Sửa Đổi)

### A.1. Ma trận 7 luật sửa đổi Luật Nhà ở `27/2023/QH15` (theo Điều 128 Luật `56/2026/QH16`)

| # | Luật sửa đổi | Ngày ban hành | Ngày hiệu lực | Đã hợp nhất vào `132/VBHN-VPQH`? | Reference ID / Source ID trong sổ đăng ký | Phạm vi sửa đổi Luật Nhà ở `27/2023/QH15` (đã đối chiếu văn bản gốc) | Tác động vận hành chung cư |
|---|---|---|---|---|---|---|---|
| 1 | `43/2024/QH15` | `2024-06-29` | `2024-08-01` | Có | `REF-AMEND-43-2024-QH15` / `SRC-LAW-AMEND-43-2024` | Điều 2: đẩy sớm hiệu lực Luật `27/2023/QH15` từ `01/01/2025` lên `01/08/2024`. | Đổi ngày hiệu lực |
| 2 | `47/2024/QH15` | `2024-11-26` | `2025-07-01` | Có | `REF-AMEND-47-2024-QH15` | Thay thuật ngữ `"quy hoạch xây dựng..."` → `"quy hoạch đô thị và nông thôn"` tại Điều 3, 4, 5, 26, 88. | Không tác động |
| 3 | `84/2025/QH15` | `2025-06-25` | `2025-07-01` | Có | `REF-AMEND-84-2025-QH15` | Điểm p khoản 1 Điều 62: bãi bỏ từ `"thanh tra,"` (khoản 15 Điều 191) và bãi bỏ Điều 192. | Không tác động |
| 4 | `90/2025/QH15` | `2025-06-25` | `2025-07-01` | Có | `REF-AMEND-90-2025-QH15` | Khoản 2 Điều 9: bãi bỏ điểm b khoản 3 Điều 33. | Không tác động |
| 5 | `93/2025/QH15` | `2025-06-27` | `2025-10-01` | Có | `REF-AMEND-93-2025-QH15` | Khoản 8: sửa điểm e khoản 1 Điều 45 (nhân tài quốc gia). | Không tác động |
| 6 | `113/2025/QH15` *(mới tải)* | `2025-12-10` | `2026-07-01` *(đ.c, d k.1 Đ.14: `2027-01-01`)* | **Chưa** | `REF-AMEND-113-2025-QH15` / **`SRC-LAW-AMEND-113-2025`** | **Điều 29 khoản 3 (điểm a–h)** — chi tiết nguyên văn bên dưới (chỉ bổ sung đối tượng nhà ở xã hội). | **Không** tác động vận hành chung cư thông thường |
| 7 | `142/2025/QH15` *(mới tải)* | `2025-12-11` | `2026-03-01` *(k.3 Đ.38: `2026-07-01`)* | **Chưa** | `REF-AMEND-142-2025-QH15` / **`SRC-LAW-AMEND-142-2025`** | **Điều 86 khoản 5** — thay cụm từ pháp luật phá sản (nguyên văn bên dưới). | **Không** tác động vận hành chung cư thông thường |

### A.2. Nguyên văn điều khoản sửa đổi Luật Nhà ở `27/2023/QH15` đã xác minh từ tệp gốc

1. **`113/2025/QH15` (`raw/luat-113-2025-qh15.pdf`, 15/15 trang text, tr. 13–14, SHA-256 `792cc0e350fd37e05e38fed76341bab9479b239313af3e6e57926d18d6b085af`):**
   - **Điều 29 khoản 3:**
     - `a)` Bổ sung khoản `13` vào sau khoản `12` Điều `76`: *“13. Người có từ 02 con đẻ trở lên.”*
     - `b)` Thay thế cụm từ *“các khoản 1, 4, 5, 6, 8, 9 và 10 Điều 76”* → thêm *“và 13”* tại khoản `1` Điều `77`.
     - `c)` Thay thế cụm từ *“các khoản 1, 2, 3, 4, 5, 6, 7 và 8 Điều 76”* → thêm *“và 13”* tại khoản `5` Điều `77`.
     - `d)` Thay thế cụm từ *“các khoản 1, 4, 5, 6, 7, 8, 9 và 10 Điều 76”* → thêm *“và 13”* tại khoản `1` Điều `78`.
     - `đ)` Thay thế cụm từ *“các khoản 1, 4, 5, 6, 7, 8, 9, 10 và 11 Điều 76”* → thêm *“và 13”* tại khoản `2` Điều `78`.
     - `e)` Thay thế cụm từ *“các khoản 1, 2, 3, 4, 5, 6, 7 và 8 Điều 76”* → thêm *“và 13”* tại điểm `a` khoản `3` Điều `78`.
     - `g)` Thay thế cụm từ *“các khoản 1, 2, 3, 4, 5, 6, 8, 9, 10 và 11 Điều 76”* → thêm *“và 13”* tại khoản `9` Điều `78`.
     - `h)` Sửa điểm `đ` khoản `1` Điều `79`: bổ sung *“người có từ 02 con đẻ trở lên”* vào thứ tự ưu tiên hỗ trợ nhà ở xã hội.
   - **Lưu ý tệp đính chính:** Đã tải kèm `raw/kl-ubtvqh16-dinh-chinh-luat-113-2025.signed.pdf` (`1,284,947` bytes, SHA-256 `c1581f930657d58e20763bccacf4689830392858938235e24965ba15525e0767`, **`1/1` trang ảnh scan `0` ký tự**, chưa OCR — cần rà soát thủ công xác nhận có ảnh hưởng Điều 29 khoản 3 không).
2. **`142/2025/QH15` (`raw/luat-142-2025-qh15.signed.pdf` 60/60 trang text, SHA-256 `fdabaa9bc1bb8cc49f4979f46f75704f2eb607b69e4c8c8072866b8b196e945e` + `raw/luat-142-2025-qh15.docx` Công báo, SHA-256 `88d08295244fb32d74bdf0c4e4b6a4804359359e87ec9cb29563f848c861a0a0`):**
   - **Điều 86 khoản 5:** *“Thay thế cụm từ ‘áp dụng Luật Phá sản’ bằng cụm từ ‘áp dụng Luật Phục hồi, phá sản’; thay thế cụm từ ‘pháp luật về phá sản’ bằng cụm từ ‘pháp luật về phục hồi, phá sản’; thay thế cụm từ ‘Tòa Phá sản’ bằng cụm từ ‘Tòa Phục hồi, phá sản’; thay thế cụm từ ‘vụ việc phá sản’ bằng cụm từ ‘vụ việc phục hồi, phá sản’ tại các luật, nghị quyết của Quốc hội được ban hành trước ngày Luật này có hiệu lực thi hành.”*

### A.3. Kết luận phiên bản
- `SRC-HOUSING-LAW-132-2025` (`132/VBHN-VPQH`) đã được cập nhật `legalStatus = "IN_FORCE_AMENDED"`, `amendedBy = ["SRC-LAW-AMEND-113-2025", "SRC-LAW-AMEND-142-2025"]`. **Không được coi là văn bản hợp nhất hoàn chỉnh chưa sửa đổi tại `2026-12-31`.** Tệp gốc giữ nguyên SHA-256.
- `SRC-LAW-HOUSING-56-2026` (`56/2026/QH16`) giữ nguyên **`FUTURE_EFFECTIVE`**, `effectiveFrom = "2027-07-01"`, `doNotIndex = true`.

---

## B. Phân Đoạn Thời Gian Luật PCCC & CNCH (`240/2026/VBHN-LQ-VPQH` vs `42/2026/QH16`)

- **Hiệu lực hiện hành (`2026-12-31`):** Tham chiếu **`SRC-VBHN-VPQH-58-2026`** (`58/VBHN-VPQH`, đã có `.docx` chính thức: gồm `55/2024/QH15` + `118/2025/QH15` + `135/2025/QH15`).
- **Hiệu lực hỗn hợp trong `SRC-PCCC-LAW-240-2026` (`240/2026/VBHN-LQ-VPQH`, 41 trang):** Giữ nguyên tệp gốc; ghi nhận đầy đủ **18 chú thích sửa đổi/bãi bỏ** dẫn chiếu Luật **`42/2026/QH16`** (`FUTURE_EFFECTIVE` từ **`2027-03-01`**):

| # | Trang | Điều / Khoản / Điểm bị tác động | Chú thích | Điều khoản Luật `42/2026/QH16` | Trạng thái thời hiệu | Nội dung / Lưu ý |
|---|---|---|---|---|---|---|
| 1 | p.4 | Điều 2 khoản 19 | fn.2 | k.11 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Bãi bỏ khoản 19 Điều 2 |
| 2 | p.5 | Điều 4 khoản 3 | fn.3 | k.1 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi, bổ sung chính sách đào tạo nhân lực PCCC |
| 3 | p.6 | **Điều 6 khoản 2** | **fn.4** | điểm a k.9 Đ.2 | **`FUTURE_EFFECTIVE` (`2027-03-01`)** | **Thay cụm từ *“quy định thống nhất trong cả nước là 114”* → *“thiết lập thống nhất trong cả nước”*.** |
| 4 | p.8 | Điều 8 khoản 5 | fn.6 | k.10 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Bổ sung cụm từ *“trước khi bàn giao, đưa vào sử dụng”* |
| 5 | p.11 | Điều 11 khoản 2 điểm a | fn.9 | k.2 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi nội dung kiểm tra PCCC |
| 6 | p.12 | Điều 14 khoản 5 | fn.10 | k.3 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi hành vi bị nghiêm cấm về hồ sơ thẩm định/nghiệm thu |
| 7 | p.16 | Điều 18 | fn.16 | k.4 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi toàn Điều 18 (Nghiệm thu về PCCC) |
| 8 | p.19 | Điều 22 khoản 2 điểm c | fn.17 | k.5 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi điều kiện phương tiện giao thông thủy/đường sắt |
| 9 | p.19 | Điều 22 khoản 3 | fn.18 | k.11 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Bãi bỏ khoản 3 Điều 22 |
| 10 | p.30 | Điều 41 khoản 5 | fn.22 | k.6 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi nhiệm vụ thẩm định thiết kế của Cảnh sát PCCC |
| 11 | p.31 | Điều 41 khoản 10 | fn.23 | k.11 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Bãi bỏ khoản 10 Điều 41 |
| 12 | p.32 | Điều 44 | fn.24 | k.7 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi toàn Điều 44 (lưu thông phương tiện PCCC) |
| 13 | p.37 | Chương VIII (điều khoản thi hành) | fn.25 | k.1, 2 Đ.3 & k.1 Đ.4 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Quy định điều khoản thi hành & chuyển tiếp của `42/2026/QH16` |
| 14 | p.39 | Điều 55 khoản 2 | fn.26 | điểm a k.8 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi chuyển tiếp thẩm duyệt thiết kế |
| 15 | p.39 | Điều 55 khoản 4 | fn.27 | k.11 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Bãi bỏ khoản 4 Điều 55 |
| 16 | p.39 | Điều 55 khoản 5 | fn.28 | điểm b k.8 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi chuyển tiếp cơ sở trước Luật 27/2001/QH10 |
| 17 | p.40 | Điều 55 khoản 6 điểm b | fn.29 | điểm b k.9 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Thay *“quy định về phương tiện”* → *“hướng dẫn về phương tiện”* |
| 18 | p.40 | Điều 55 khoản 7 | fn.30 | điểm c k.8 Đ.2 | `FUTURE_EFFECTIVE` (`2027-03-01`) | Sửa đổi chuyển tiếp cơ sở tạm đình chỉ/đình chỉ trước `01/07/2025` |

> **Cảnh báo bắt buộc về số điện thoại khẩn cấp `114`:** Chú thích `fn.4` (Điều 6 khoản 2) của `240/2026/VBHN-LQ-VPQH` **KHÔNG bãi bỏ số điện thoại `114`** — điều khoản chỉ đổi diễn đạt từ *“quy định thống nhất trong cả nước là 114”* thành *“thiết lập thống nhất trong cả nước”* kể từ **`2027-03-01`**. Tuyệt đối không được tuyên bố số `114` đã bị bãi bỏ khi chưa có văn bản có hiệu lực quy định rõ điều đó.

---

## C. Kiểm Tra Bản Văn Bản Chính Thức Thay Thế Cho 3 PDF Ảnh Scan

| Source ID | Tình trạng PDF gốc | Các URL chính thức đã kiểm tra (không vượt WAF/anti-bot) | Kết quả bản Word / HTML thay thế | Hướng xử lý |
|---|---|---|---|---|
| `SRC-HOUSING-DECREE-54-2026` (`54/2026/NĐ-CP`) | `SCAN_ONLY` (22/22 trang, 0 ký tự) | `https://vanban.chinhphu.vn/?docid=216924&orggroupid=2&pageid=27160` (`hasArticle1InHtml=False`), `congbao.chinhphu.vn/tim-kiem?keyword=54/2026/NĐ-CP` (0 khớp trực tiếp) | Không có bản `.doc`/`.docx` standalone. **ĐÃ xác minh hợp nhất đầy đủ trong `21-vbhn-bxd-2026.pdf` (`26` lần dẫn chiếu `54/2026/NĐ-CP` trên `20` trang)** — 106/106 trang có text layer. | Giữ tệp gốc làm bằng chứng provenance; **không index trùng lặp** bản gốc và `21/VBHN-BXD`. |
| `SRC-PCCC-TECH-GUIDE-MOC` (`HD-QC06-2024-BXD`) | `SCAN_ONLY` (35/35 trang, 0 ký tự) | `https://www.moc.gov.vn/vn/tin-tuc/1269/95092/...` → **`HTTP 500 Internal Server Error` / timeout** (SharePoint `Save Conflict`) | Không lấy lại được HTML/ngày đăng. Không có `.doc`/`.docx` thay thế. | Giữ `issuedAt = null`, `legalStatus = "SUPPLEMENTARY_GUIDANCE"`, không đoán ngày từ đường dẫn `/2024/`. |
| `SRC-PERSONAL-DATA-LAW-91-2025` (`91/2025/QH15`) | `SCAN_ONLY` (23/23 trang, 0 ký tự) | `https://vanban.chinhphu.vn/default.aspx?classid=1&docid=214590&pageid=27160&typegroupid=3` (`hasArticle1InHtml=False`), `congbao.chinhphu.vn/tim-kiem?keyword=91/2025/QH15` (0 khớp trực tiếp), `congbao.chinhphu.vn/cong-bao-so-971-972-nam-2025` (`HTTP 404`) | Chưa tìm được bản Word/HTML Công báo trực tiếp qua URL không vượt rào. | Giữ **`INTERNAL_GOVERNANCE`** (`doNotIndex = true`), không dùng cho FAQ cư dân, không claim OCR. |

---

## D. Bản Đồ Phân Đoạn & Sẵn Sàng Cho 2 PDF Quá Khổ (Không Cắt Tệp Gốc)

Giới hạn thực tế của codebase Wave 1 ([ingestion.types.ts](file:///c:/Users/daohi/OneDrive/M%C3%A1y%20t%C3%ADnh/He-thong-quan-ly-va-van-hanh-chung-cu/backend/src/modules/documents/ingestion/ingestion.types.ts) & [documents.validator.ts](file:///c:/Users/daohi/OneDrive/M%C3%A1y%20t%C3%ADnh/He-thong-quan-ly-va-van-hanh-chung-cu/backend/src/modules/documents/documents.validator.ts)):
- `MAX_PDF_BYTES = 10 MB` (`10,485,760` bytes)
- `MAX_PDF_PAGES = 100` trang
- `MAX_EXTRACTED_TEXT_LENGTH = 200,000` ký tự (tầng trích xuất PDF)
- `MAX_DOCUMENT_CONTENT_LENGTH = 100,000` ký tự (khi lưu vào `BuildingDocument.content`)

> Mọi phân đoạn đề xuất dưới đây đều tuân thủ: **≤ 100 trang, ≤ 100,000 ký tự raw (an toàn cả giới hạn `BuildingDocument.content` lẫn `MAX_EXTRACTED_TEXT_LENGTH`), cắt đúng ranh giới Chương/Phần/Phụ lục (không cắt giữa Điều).**

### D.1. `SRC-HOUSING-LAW-132-2025` — `132-vbhn-vpqh.pdf`
- **Gốc:** `139` trang | `340,629` ký tự raw (`262,194` non-ws) | SHA-256: `728fc0be8ec112b5e4b3481221f0375beba71bedcf74499cdf777092b8a0f6df`

| Mã đoạn dự kiến | Ranh giới Chương / Điều | Trang gốc | Số trang | Raw chars | Non-ws chars | Đạt chuẩn `≤100p` & `≤100k`? |
|---|---|---|---:|---:|---:|:---:|
| `SEG-132-01` | Lời nói đầu + Chương I–IV (Điều 1–57) | p.1–42 | 42 | ~103,400 *(nếu chỉ tách riêng Chương I–III p.1–22 + Chương IV p.23–42 đều < 50k)* | ~79,900 | Nên tách `SEG-132-01A` (p.1–22) & `SEG-132-01B` (p.23–42) |
| `SEG-132-02` | Chương V (Điều 58–75) + Chương VI (Điều 76–110) | p.43–81 | 39 | 97,580 | 74,977 | **ĐẠT** (`39p`, `<100k`) |
| `SEG-132-03` | Chương VII (Điều 111–117) + Chương VIII (Điều 118–141) + Chương IX (Điều 142–158) | p.82–113 | 32 | 77,903 | 59,870 | **ĐẠT** (`32p`, `<100k`) — **Ưu tiên P0 cho cư dân** |
| `SEG-132-04` | Chương X (Điều 159–187) + Chương XI–XIII (Điều 188–198) | p.114–139 | 26 | 61,414 | 47,410 | **ĐẠT** (`26p`, `<100k`) |

### D.2. `SRC-PCCC-QCVN06-92-2026` — `BXD_92-2026-VBHN-TT-BXD_28092026.pdf`
- **Gốc:** `230` trang | `473,488` ký tự raw (`367,539` non-ws) | SHA-256: `254c783b0626140904d4c0737ffe03505d0e0457105f31da9cbc0c10207a1294`

| Mã đoạn dự kiến | Ranh giới Phần / Phụ lục | Trang gốc | Số trang | Raw chars | Non-ws chars | Đạt chuẩn `≤100p` & `≤100k`? |
|---|---|---|---:|---:|---:|:---:|
| `SEG-92-01` | Thông tư/Mục lục + Phần 1 (Quy định chung) + Phần 2 (Phân loại kỹ thuật) | p.1–44 | 44 | 84,448 | 66,193 | **ĐẠT** |
| `SEG-92-02` | Phần 3 (Bảo đảm an toàn cho người) + Phần 4 (Ngăn chặn cháy lan) | p.45–80 | 36 | 92,059 | 71,615 | **ĐẠT** |
| `SEG-92-03` | Phần 5 (Cấp nước chữa cháy) + Phần 6 (Chữa cháy và cứu nạn) + Phần 7 (Tổ chức thực hiện) | p.81–114 | 34 | 75,168 | 58,019 | **ĐẠT** |
| `SEG-92-04` | Phụ lục A (Nhóm nhà riêng biệt) + Phụ lục B (Vật liệu) + Phụ lục C (Phân hạng nhà/phòng) | p.115–147 | 33 | 70,328 | 54,705 | **ĐẠT** |
| `SEG-92-05` | Phụ lục D (Chống khói) + Phụ lục E (Khoảng cách) + Phụ lục F (Giới hạn chịu lửa) + Phụ lục G (Lối ra thoát nạn) | p.148–192 | 45 | 87,594 | 67,389 | **ĐẠT** |
| `SEG-92-06` | Phụ lục H (Bậc chịu lửa/khoang cháy/chiều cao) + Phụ lục I & Thư mục tham khảo | p.193–230 | 38 | 63,891 | 49,618 | **ĐẠT** |

---

## E. Ghi Chú Mapping Schema (`source-register.json v1.1.0`)

Các nhãn sẵn sàng (`TEXT_READY`, `TEXT_READY_BUT_OVERSIZED`, `OFFICIAL_TEXT_ALTERNATIVE_AVAILABLE`, `SCAN_ONLY`, `METADATA_INCOMPLETE`, `FUTURE_EFFECTIVE`, `INTERNAL_GOVERNANCE`, `RESEARCH_ONLY`) được giữ trong **báo cáo này** (report-only) thay vì tự ý thêm giá trị enum không tương thích vào `source-register.json` `schemaVersion: "1.1.0"`.

---

## F. Ma Trận Phân Loại Sẵn Sàng Toàn Bộ Nguồn (18 Nguồn Đã Đăng Ký + 5 Tham Khảo)

| Source ID / Ref ID | Phân loại Readiness | (1) Trích xuất công cụ (`unpdf`/Word) | (2) Tương thích Upload/Ingest Wave 1 | (3) Duyệt pháp lý | (4) Đủ điều kiện Index RAG |
|---|---|---|---|---|---|
| `SRC-LAW-HOUSING-27-2023` | `TEXT_READY` *(cần lưu ý thay thế `2027-07-01`)* | 2 PDF text (`155p`, `256,236` non-ws) | Đạt từng phần (`94p` & `61p`) | `PENDING_REVIEW` | `false` |
| `SRC-LAW-HOUSING-56-2026` | `FUTURE_EFFECTIVE` + `OFFICIAL_TEXT_ALTERNATIVE_AVAILABLE` | PDF scan `91p` + **DOCX** (`13` Ch, `129` Đ) | Dùng DOCX (PDF `24.3MB > 10MB`) | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-LAW-AMEND-43-2024` | `TEXT_READY` | PDF text (`2p`, `2,841` non-ws) | Đạt | `PENDING_REVIEW` | `false` |
| `SRC-LAW-AMEND-113-2025` | `TEXT_READY` *(phần đính chính 1p `SCAN_ONLY`)* | PDF `15p` text + corrigendum `1p` scan | Đạt cho luật gốc; scan cho đính chính | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-LAW-AMEND-142-2025` | `TEXT_READY` + `OFFICIAL_TEXT_ALTERNATIVE_AVAILABLE` | PDF `60p` text + **DOCX** | Đạt | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-HOUSING-LAW-132-2025` | `TEXT_READY_BUT_OVERSIZED` | PDF text (`139p`, `262,194` non-ws) | **Vượt** `100p` & `200k` (xem `SEG-132-*`) | `PENDING_REVIEW` (`IN_FORCE_AMENDED`) | **`doNotIndex = true`** |
| `SRC-HOUSING-DECREE-54-2026` | `SCAN_ONLY` *(đã gộp `21/VBHN-BXD`)* | PDF scan (`22p`, `0` chars) | Không trích xuất được (dùng `21/VBHN`) | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-VBHN-BXD-21-2026` | `TEXT_READY_BUT_OVERSIZED` | PDF `106p` + `64p` text | Part 1 vượt `100p` (`106p`, `215,343` non-ws) | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-VBHN-BXD-17-2026` | `TEXT_READY` | PDF `72p` + `74p` text | Đạt từng tệp (`<100p`, `<10MB`) | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-CIRCULAR-QCVN04-31-2026` | `TEXT_READY` | PDF `2p` + `12p` text | Đạt | `PENDING_REVIEW` | `false` |
| `SRC-VBHN-QCVN04-95-2026` | `TEXT_READY` | PDF `29p` text | Đạt | `PENDING_REVIEW` | `false` |
| `SRC-VBHN-VPQH-58-2026` | `OFFICIAL_TEXT_ALTERNATIVE_AVAILABLE` | PDF scan `40p` + **DOCX** (`8` Ch, `55` Đ) | Dùng DOCX (PDF `18.2MB > 10MB`) | `PENDING_REVIEW` | `false` |
| `SRC-PCCC-LAW-240-2026` | `TEXT_READY` *(hiệu lực hỗn hợp `42/2026`)* | PDF `41p` text (`76,435` non-ws) | Đạt kích thước; **cấm trộn điều khoản `2027-03-01`** | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-LAW-PCCC-42-2026` | `FUTURE_EFFECTIVE` + `SCAN_ONLY` | PDF scan (`9p`, `0` chars) | Chưa trích xuất được; chưa hiệu lực | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-DECREE-PCCC-105-2025` | `OFFICIAL_TEXT_ALTERNATIVE_AVAILABLE` | PDF scan `181p` + **2 `.doc` Công báo** | Cần chuyển `.doc -> .docx` ở Wave 2 | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-PCCC-QCVN06-92-2026` | `TEXT_READY_BUT_OVERSIZED` | PDF `230p` text (`367,539` non-ws) | **Vượt** `100p` & `200k` (xem `SEG-92-01..06`) | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-PCCC-TECH-GUIDE-MOC` | `SCAN_ONLY` + `METADATA_INCOMPLETE` | PDF scan (`35p`, `0` chars) | Không trích xuất được; `issuedAt=null` | `PENDING_REVIEW` | **`doNotIndex = true`** |
| `SRC-PERSONAL-DATA-LAW-91-2025` | `SCAN_ONLY` + `INTERNAL_GOVERNANCE` | PDF scan (`23p`, `0` chars) | Không trích xuất được; không cho FAQ cư dân | `PENDING_REVIEW` | **`doNotIndex = true`** |
| 5 ref sổ tay công khai (Unitify, Botanica, CT18, Novaland, QLVHTN) | `RESEARCH_ONLY` | Không tải tệp | Không nạp ứng dụng | Không phê duyệt | **`doNotIndex = true`** |
