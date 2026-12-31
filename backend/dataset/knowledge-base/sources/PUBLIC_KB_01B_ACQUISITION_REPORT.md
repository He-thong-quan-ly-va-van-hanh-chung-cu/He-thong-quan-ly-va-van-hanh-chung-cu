# Báo Cáo Thu Thập Bản Hợp Nhất Luật Nhà Ở Mới Nhất (`79/VBHN-VPQH` — `TASK PUBLIC-KB-01B`)

- **Ngày thực hiện:** `2026-12-31` (`Asia/Ho_Chi_Minh`)
- **Branch:** `Hiếu` (baseline: `5b08c3ae9207281f281d8f7987df885a67ffab7f`; `origin/main`: `2a643ba36550625a19d3c0f221d36704eab0c7a8`)
- **Đánh giá trạng thái:** **`PASS`** *(đã tải & xác minh đầy đủ cả PDF lẫn DOCX gốc của `79/VBHN-VPQH` từ Công báo điện tử, đối soát đủ 7/7 luật sửa đổi kèm số chú thích gốc, xác minh trực quan phạm vi đính chính `434/KL-UBTVQH16` của Luật `113/2025/QH15`, bảo toàn nguyên vẹn `132/VBHN-VPQH` & mọi tệp raw cũ, giữ nguyên `56/2026/QH16` là `FUTURE_EFFECTIVE` và toàn bộ bản ghi `PENDING_REVIEW` / `doNotIndex = true`).*

---

## 1. Thông Tin Nguồn Mới (`SRC-HOUSING-LAW-79-2026`)

- **Source ID:** `SRC-HOUSING-LAW-79-2026`
- **Số hiệu / Tên:** `79/VBHN-VPQH` — *Văn bản hợp nhất Luật Nhà ở*
- **Cơ quan hợp nhất:** Văn phòng Quốc hội
- **Ngày ban hành / hợp nhất:** `2026-03-26` (`consolidatedAt = "2026-03-26"`, `effectiveFrom = null`)
- **Công báo:** Số `204`, ngày công bố `2026-04-10`
- **URL Công báo chính thức:** `https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-79-vbhn-vpqh-469209.htm`
- **Trạng thái quản trị:** `reviewStatus = "PENDING_REVIEW"`, `doNotIndex = true`, `intendedAudience = "RESIDENTS"`, `intendedScope = "GENERAL_VIETNAM"`

| Tệp | Download URL chính thức | Bytes | Magic / Format | SHA-256 | Kết quả kiểm tra nội dung |
|---|---|---:|---|---|---|
| [79-vbhn-vpqh-2026.signed.pdf](file:///c:/Users/daohi/OneDrive/M%C3%A1y%20t%C3%ADnh/He-thong-quan-ly-va-van-hanh-chung-cu/backend/dataset/knowledge-base/sources/raw/79-vbhn-vpqh-2026.signed.pdf) | `https://congbaocdn.chinhphu.vn/180507251028987904/2026/4/10/469209-1775794482_v1_1775811756_signed.pdf` | `2,129,191` | `%PDF-` (`PDF`) | `3d1d5f070accd0646983c9733bd87043f601785547469130d04420eba2a76964` | **`140/140` trang có text** (`348,839` raw / `268,968` non-ws chars, `13` Chương, `198` Điều). *Vượt `MAX_PDF_PAGES=100` & `MAX_EXTRACTED_TEXT_LENGTH=200,000` của Wave 1.* |
| [79-vbhn-vpqh-2026.signed.docx](file:///c:/Users/daohi/OneDrive/M%C3%A1y%20t%C3%ADnh/He-thong-quan-ly-va-van-hanh-chung-cu/backend/dataset/knowledge-base/sources/raw/79-vbhn-vpqh-2026.signed.docx) | `https://congbaocdn.chinhphu.vn/180507251028987904/2026/4/10/469209-1775794482_1775811735_signed.docx?download=1` | `206,094` | `504b0304` (`DOCX`) | `57889200d36ccd995b62bac71b0195984b66d85a73036561e249b946bda841b9` | **`1,904` đoạn văn** (`344,528` raw / `264,745` non-ws chars, gồm `word/document.xml` + `word/footnotes.xml`). *DOCX chưa được pipeline trích xuất Wave 1 hỗ trợ trực tiếp.* |

---

## 2. Xác Minh Đồng Nhất Nội Dung PDF ↔ DOCX & Đủ 7 Luật Sửa Đổi

Số lượt xuất hiện từng luật sửa đổi trùng khớp **100%** giữa bản PDF và bản DOCX chính thức:

| # | Luật sửa đổi | Ngày ban hành | Ngày hiệu lực | Lượt dẫn chiếu (PDF / DOCX) | Vị trí & chú thích gốc đã xác minh trong `79/VBHN-VPQH` |
|---|---|---|---|---:|---|
| 1 | `43/2024/QH15` | `2024-06-29` | `2024-08-01` | `7 / 7` | p.1 (lời nói đầu, fn.1–2), p.134 (fn.40), p.136 (fn.41) — đẩy sớm hiệu lực `27/2023/QH15` lên `01/08/2024`. |
| 2 | `47/2024/QH15` | `2024-11-26` | `2025-07-01` | `25 / 25` | p.1–2, p.5–7, p.20, p.25, p.31, p.39, p.41... — thay thuật ngữ quy hoạch đô thị và nông thôn. |
| 3 | `84/2025/QH15` | `2025-06-25` | `2025-07-01` | `5 / 5` | p.1–2, p.133 (`Điều 192 (được bãi bỏ)`), p.134 — tổ chức thanh tra chuyên ngành. |
| 4 | `90/2025/QH15` | `2025-06-25` | `2025-07-01` | `4 / 4` | p.1–2, p.27 (fn.9 bãi bỏ điểm b khoản 3 Điều 33), p.134. |
| 5 | `93/2025/QH15` | `2025-06-27` | `2025-10-01` | `4 / 4` | p.1–2, p.35 (điểm e khoản 1 Điều 45), p.135. |
| 6 | **`113/2025/QH15`** | `2025-12-10` | `2026-07-01` | **`11 / 11`** | p.1–2, p.135 (`Điều 30`), và **8 chú thích** sửa Điều 76–79: **`fn.20`** (p.62, k.13 Đ.76 *“Người có từ 02 con đẻ trở lên”*), **`fn.21`** (p.62, k.1 Đ.77), **`fn.22`** (p.62, k.5 Đ.77), **`fn.23`** (p.63, k.1 Đ.78), **`fn.24`** (p.63, k.2 Đ.78), **`fn.25`** (p.64, đ.a k.3 Đ.78), **`fn.26`** (p.65, k.9 Đ.78), **`fn.27`** (p.65, đ.đ k.1 Đ.79). |
| 7 | **`142/2025/QH15`** | `2025-12-11` | `2026-03-01` | **`6 / 6`** | p.1–2, p.135 (`Điều 87`), và **3 chú thích** thay thuật ngữ *“pháp luật về phá sản”* → *“pháp luật về phục hồi, phá sản”*: **`fn.35`** (p.119), **`fn.36`** (p.120), **`fn.37`** (p.120). Tổng `10` cụm *“phục hồi, phá sản”* trong PDF (`13` trong DOCX gồm cả XML chú thích); `0` *“Tòa Phá sản”* / `0` *“vụ việc phá sản”* còn sót. |

---

## 3. Xác Minh Phạm Vi Kết Luận Đính Chính Luật `113/2025/QH15`

Đã kiểm tra trực quan trang 1 bản gốc ký số [kl-ubtvqh16-dinh-chinh-luat-113-2025.signed.pdf](file:///c:/Users/daohi/OneDrive/M%C3%A1y%20t%C3%ADnh/He-thong-quan-ly-va-van-hanh-chung-cu/backend/dataset/knowledge-base/sources/raw/kl-ubtvqh16-dinh-chinh-luat-113-2025.signed.pdf):
- **Số hiệu / Ngày / Cơ quan:** Kết luận số **`434/KL-UBTVQH16`**, ngày **`17/12/2026`**, Ủy ban Thường vụ Quốc hội (ký bởi Ủy viên UBTVQH Lê Quang Mạnh).
- **Phạm vi duy nhất:**
  1. **Khoản 1 Điều 29:** đính chính *“49/2019/QH14”* → ***“45/2019/QH14”*** đối với Bộ luật Lao động.
  2. **Khoản 2 Điều 29:** đính chính *“41/2024/QH14”* → ***“41/2024/QH15”*** đối với Luật Bảo hiểm xã hội.
- **Tác động tới Luật Nhà ở:** **KHÔNG.** Khoản `3` Điều `29` (các sửa đổi Luật Nhà ở `27/2023/QH15`) **không** nằm trong phạm vi đính chính và vẫn có đầy đủ hiệu lực pháp lý từ `01/07/2026`.

---

## 4. Quan Hệ `132/VBHN-VPQH` ↔ `79/VBHN-VPQH` ↔ `56/2026/QH16`

- **`SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`, `2026-03-26`):** Bản hợp nhất mới nhất và **ưu tiên tham chiếu** (`preferredCurrentConsolidation = true`) cho Luật Nhà ở tại `2026-12-31`. **KHÔNG bãi bỏ** `132/VBHN-VPQH` về mặt pháp lý (`supersedes = []`).
- **`SRC-HOUSING-LAW-132-2025` (`132/VBHN-VPQH`, `2025-08-29`):** Giữ nguyên vẹn tệp gốc & SHA-256 làm bản hợp nhất trước đó phục vụ đối chiếu lịch sử (`preferredCurrentConsolidation = false`, `newerConsolidationSourceId = "SRC-HOUSING-LAW-79-2026"`).
- **`SRC-LAW-HOUSING-56-2026` (`56/2026/QH16`):** Giữ nguyên **`FUTURE_EFFECTIVE` (`2027-07-01`)**, `doNotIndex = true`. `supersedes` gồm `SRC-LAW-HOUSING-27-2023`, `SRC-HOUSING-LAW-132-2025`, và `SRC-HOUSING-LAW-79-2026`. Tuyệt đối không gộp quy định của `56/2026/QH16` vào luật hiện hành trước `2027-07-01`.

---

## 5. Bản Đồ Phân Đoạn Logic Cho `79/VBHN-VPQH` (Không Cắt Tệp Gốc)

- **Gốc:** `140` trang | `348,839` raw chars (`268,968` non-ws) | SHA-256 PDF: `3d1d5f070accd0646983c9733bd87043f601785547469130d04420eba2a76964`

| Mã đoạn dự kiến | Ranh giới Chương / Điều | Trang gốc | Số trang | Raw chars | Non-ws chars | Đạt `≤100p`, `≤200k` & `≤100k`? |
|---|---|---|---:|---:|---:|:---:|
| `SEG-79-01` | Lời nói đầu + Chương I–III (Điều 1–29) | p.1–23 | 23 | 57,588 | 44,615 | **ĐẠT** |
| `SEG-79-02` | Chương IV (Điều 30–57) | p.24–43 | 20 | 49,680 | 38,200 | **ĐẠT** |
| `SEG-79-03` | Chương V–VI (Điều 58–110) | p.44–82 | 39 | 99,298 | 76,401 | **ĐẠT** |
| `SEG-79-04` | Chương VII–IX (Điều 111–158) — **Ưu tiên P0 cư dân** | p.83–114 | 32 | 78,929 | 60,768 | **ĐẠT** |
| `SEG-79-05` | Chương X–XIII (Điều 159–198) | p.115–140 | 26 | 63,344 | 48,984 | **ĐẠT** |

*(Tổng: `23+20+39+32+26 = 140` trang; `348,839` raw chars; `268,968` non-ws chars. Mọi phân đoạn đều là tài liệu dẫn xuất dự kiến — giữ nguyên `sourceId` và SHA-256 gốc, không cắt giữa Điều, không tạo `DocumentChunk` hoặc thay đổi parser Wave 1.)*
