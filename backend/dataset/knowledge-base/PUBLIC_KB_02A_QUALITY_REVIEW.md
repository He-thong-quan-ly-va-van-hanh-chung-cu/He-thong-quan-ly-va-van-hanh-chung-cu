# PUBLIC-KB-02A — Báo cáo kiểm định chất lượng nội dung & trích dẫn pháp lý (v2 → v3)

> **Trạng thái:** **`DRAFT` / `PENDING_REVIEW`** — **`0` tài liệu được phê duyệt** trong [manifest.json](manifest.json).
> **Baseline:** `301173aeae51d7a20cca970caec74e33652d1b5a` (nhánh `Hiếu`, `origin/main = 2a643ba36550625a19d3c0f221d36704eab0c7a8`).
> **Mốc đối chiếu pháp lý (`legalCutoffDate`):** **`2026-12-31`**.
> **RAG Wave 2:** Chưa triển khai (`RAG_INGESTION_ENABLED=false`).

---

## 1. Ma trận rà soát cấp đoạn / mục (Paragraph-Level Review Matrix)

Phân loại sử dụng đúng 6 nhãn chuẩn: `VERIFIED_LEGAL`, `NEEDS_SCOPE_CLARIFICATION`, `GENERAL_EDUCATION`, `RECOMMENDATION`, `UNSUPPORTED_REMOVE`, `EXPERT_REVIEW_REQUIRED`.

| Document | Paragraph/section | Citation | Original provision verified? | Scope accurate? | Classification | Action |
| :--- | :--- | :--- | :---: | :---: | :--- | :--- |
| `KB-REG-001` | Mục 1 — Phạm vi & hiệu lực nguồn | `79/VBHN-VPQH`, `17/VBHN-BXD`, `21/VBHN-BXD` | Có | Có | `VERIFIED_LEGAL` | Giữ nguyên, ghi rõ VBHN không tự tạo ngày hiệu lực chung |
| `KB-REG-001` | Mục 2 — Quyền chủ sở hữu trong nước/VN định cư nước ngoài | `79/VBHN-VPQH` Điều 10 khoản 1 (a–đ) | Có | Có | `VERIFIED_LEGAL` | Bổ sung phân biệt rõ chủ sở hữu nước ngoài (`khoản 2` → Điều 20) |
| `KB-REG-001` | Mục 2 — Quyền người sử dụng không phải chủ sở hữu | **Cũ:** `Điều 10 khoản 2` → **Mới:** `Điều 10 khoản 3` | Có (nguyên văn PDF) | **Không ở v2** (nhầm khoản 2) | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ SỬA** sang **`Điều 10 khoản 3`** ở `v3` |
| `KB-REG-001` | Mục 2 — Hội nghị nhà chung cư | `79/VBHN-VPQH` Điều 145; `17/VBHN-BXD` Điều 41.1.b, 41.2, 42.3 | Có | Có | `VERIFIED_LEGAL` | Giữ nguyên, phân biệt nhà 1 vs nhiều chủ sở hữu |
| `KB-REG-001` | Mục 3 — Nghĩa vụ chủ sở hữu & bảo hiểm cháy nổ | `79/VBHN-VPQH` Điều 11.1 (a, b, d, đ, g), 11.2; `17/VBHN-BXD` Điều 41.1 (a, d, i) | Có | Có | `VERIFIED_LEGAL` | Bổ sung điểm d, đ, g, i và ghi chú điểm a, i không thuộc `42.4` |
| `KB-REG-001` | Mục 3 — Nghĩa vụ người sử dụng không phải chủ sở hữu | `79/VBHN-VPQH` Điều 11 khoản 3; `17/VBHN-BXD` Điều 42.2 & 42.4 | Có | Có | `VERIFIED_LEGAL` | **Bổ sung** dẫn chiếu `Điều 11 khoản 3` ở `v3` |
| `KB-REG-001` | Mục 3 — Hành vi bị nghiêm cấm | `79/VBHN-VPQH` Điều 3 khoản 1, 2, 4, 5, 8 (a–e) | Có | Có | `VERIFIED_LEGAL` | Giữ nguyên |
| `KB-REG-001` | Mục 4.1–4.4 — Kinh phí QLVH, 2% bảo trì, đóng bổ sung, thù lao BQT | `79/VBHN-VPQH` Điều 147.1.d, 151.2–4, 152.1–4, 155.1 & 3; `17/VBHN-BXD` Điều 24, 30.1–3, 41.1.đ, 42.2 & 4 | Có | Có | `VERIFIED_LEGAL` | Giữ nguyên; không bịa đơn giá hay mức phạt |
| `KB-REG-001` | Mục 5 — Quan hệ quản lý & lưu ý 3 actor phần mềm | `79/VBHN-VPQH` Điều 145–150; `17/VBHN-BXD` Điều 41.1.c, 42.4, 43.3 & 5; codebase `301173a` | Có | Có | `VERIFIED_LEGAL` | Tách rõ BQT pháp lý vs 3 actor `ADMIN`/`STAFF`/`RESIDENT` |
| `KB-REG-001` | Mục 6 — Khuyến nghị đọc hợp đồng thuê & ranh giới 6 nhóm | Không áp dụng (tổng hợp khuyến nghị) | N/A | Có | `RECOMMENDATION` | Giữ nguyên cờ `MISSING_BUILDING_INTERNAL_RULES` |
| `KB-REG-002` | Mục 1 — Nhà 1 chủ sở hữu vs nhiều chủ sở hữu | `79/VBHN-VPQH` Điều 147 khoản 2; `17/VBHN-BXD` Điều 41.2, 42.3 | Có | Cần làm rõ phạm vi | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ BỔ SUNG** rõ `d, g` (tài sản công) vs `d, đ, g` (1 CSH khác) |
| `KB-REG-002` | Mục 2 — Sở hữu riêng/chung & diện tích thông thủy | `79/VBHN-VPQH` Điều 142.1–2; `17/VBHN-BXD` Điều 5.1 | Có | Có | `VERIFIED_LEGAL` | Giữ nguyên |
| `KB-REG-002` | Mục 2 — Chỗ để xe | `79/VBHN-VPQH` Điều 144 khoản 2 (a–c), khoản 3–4 | Có | Quá khái quát ở v2 | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ LÀM RÕ** xe 2 bánh (sở hữu chung) vs ô tô (mua/thuê, cấm tính vào giá căn hộ, ưu tiên cư dân) |
| `KB-REG-002` | Mục 3 — Bàn giao hồ sơ nhà chung cư | `17/VBHN-BXD` Quy chế Điều 10 khoản 2–3 | Có | Thiếu số lượng bộ hồ sơ | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ BỔ SUNG** **`02 bộ hồ sơ sao y từ bản chính`** trong `20 ngày` |
| `KB-REG-002` | Mục 4 — Bảo hành, bảo trì, quỹ 2%, cưỡng chế, sử dụng | `79/VBHN-VPQH` Điều 129–130, 152, 153.1.a, 154, 155.1–6; `17/VBHN-BXD` Điều 31.6, 32–39; `21/VBHN-BXD` Điều 87–91 | Có | Thiếu đặc thù hỗn hợp/không BQT | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ BỔ SUNG** `Điều 155 khoản 4–6` |
| `KB-REG-002` | Mục 5–6 — Phân định trách nhiệm & ranh giới 6 nhóm | `79/VBHN-VPQH` Điều 146–150; `17/VBHN-BXD` Điều 7, 10, 35–40, 43 | Có | Có | `VERIFIED_LEGAL` | Giữ tách rõ BQT pháp lý vs 3 actor phần mềm |
| `KB-REP-001` | Mục 2–3 — Sở hữu riêng/chung & hành vi cấm | `79/VBHN-VPQH` Điều 3 (4, 5, 8.b–d), 10–11, 129–130, 142 | Có | Có | `VERIFIED_LEGAL` | Giữ cờ `LEGAL_REVIEW_REQUIRED` (thiếu Luật Xây dựng) |
| `KB-REP-001` | Mục 4.1 — Nhà thầu bảo trì phần sở hữu chung | `17/VBHN-BXD` Quy chế Điều 31 (3–7), 32 (1, 3–6), **Điều 35 (1–4)** | Có | **Quá rộng ở v2** | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ TÁCH RIÊNG**: ghi rõ Điều 35 CHỈ áp dụng phần sở hữu chung |
| `KB-REP-001` | Mục 4.2 — Sửa chữa/bảo trì phần sở hữu riêng | `79/VBHN-VPQH` Điều 11.1.d; `17/VBHN-BXD` Điều 8.2, 31.1–2 & 6, 41.1.a; `58/VBHN-VPQH` Điều 24.1.c | Có | **Quá rộng ở v2** | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ TÁCH RIÊNG** khỏi Điều 35 |
| `KB-REP-001` | Mục 4.3 — Cải tạo kết cấu, đổi công năng & thi công xây dựng | `79/VBHN-VPQH` Điều 3 (4, 5, 8.b–d); `58/VBHN-VPQH` Điều 14.8, **Điều 19** | Có | **Quá rộng ở v2** | `EXPERT_REVIEW_REQUIRED` | Ghi rõ Điều 19 chỉ áp dụng công trình đang thi công; chờ Luật Xây dựng |
| `KB-REP-001` | Mục 4.4 — Hư hỏng riêng ảnh hưởng hộ khác / hệ thống chung | `79/VBHN-VPQH` Điều 11.1.d & g; `17/VBHN-BXD` **Điều 32.2**, 41.1.g–h, 43.3 | Có | Thiếu chi tiết tạm ngừng điện/nước | `NEEDS_SCOPE_CLARIFICATION` | **ĐÃ BỔ SUNG** quyền tạm ngừng cấp điện/nước phần riêng gây hại |
| `KB-REP-001` | Mục 5 — Khuyến nghị phối hợp BQL & ranh giới 6 nhóm | Không áp dụng (khuyến nghị thực hành) | N/A | Có | `RECOMMENDATION` | Giữ `MISSING_BUILDING_RENOVATION_PROCEDURE` |
| `KB-FIRE-001` | Mục 1 — Phân đoạn `240/2026` vs `42/2026` & giữ `114` | `58/VBHN-VPQH`, `240/2026/VBHN-LQ-VPQH` (loại trừ 18 chú thích `42/2026/QH16`) | Có | Có | `VERIFIED_LEGAL` | Giữ khẳng định `114` không bị bãi bỏ |
| `KB-FIRE-001` | Mục 2.1 — Điều 8, 20, 23 & `105/2025/NĐ-CP` | `58/VBHN-VPQH` Điều 5, 8 (1–3, 6–8), 10, 20.4, 23.1, 37–38; `105/2025/NĐ-CP` Phụ lục I–II | Có (Luật); **`.doc` chờ convert** | Có | `EXPERT_REVIEW_REQUIRED` | Giữ `LEGAL_REVIEW_REQUIRED` & `REQUIRES_PCCC_EXPERT_REVIEW` |
| `KB-FIRE-001` | Mục 2.2 — Báo cháy `114` & hành vi cấm | `58/VBHN-VPQH` Điều 6.1–2, **Điều 14 (1, 2, 6, 7, 8, 10, 11)**, Điều 25.1 | Có | Thiếu khoản 10–11 ở v2 | `VERIFIED_LEGAL` | **ĐÃ BỔ SUNG** cấm cản trở lối thoát nạn/xe chữa cháy (`14.10–11`) |
| `KB-FIRE-001` | Mục 2.3 — Điện sinh hoạt & sạc xe điện | `58/VBHN-VPQH` Điều 20.1.a, 24.1 (a, c, d); `31/2026/TT-BXD` Điều 2.2 | Có | Có | `VERIFIED_LEGAL` | Giữ lộ trình 6 tháng đến `2027-06-15` |
| `KB-FIRE-001` | Mục 3 — `QCVN 06:2022/BXD` Phần 3 | `92/2026/VBHN-TT-BXD` (`3.1.2`, `3.1.8`, `3.1.9`, `3.3.1`, `3.3.3`, `3.4.5`) | Có | Có | `EXPERT_REVIEW_REQUIRED` | Quy chuẩn thiết kế, không thay phương án PCCC cơ sở |
| `KB-FIRE-001` | Mục 4 — `HD-QC06-2024-BXD` (`SCAN_ONLY`) | `SRC-PCCC-TECH-GUIDE-MOC` | **Không** (0 ký tự text) | **Không nên ở `sourceIds` v2** | `EXPERT_REVIEW_REQUIRED` | **ĐÃ CHUYỂN** sang `reviewOnlyReferenceSourceIds` |
| `KB-FIRE-001` | Mục 5 — Hướng dẫn thoát nạn, khói, khăn ẩm & lối thoát bị chặn | Hướng dẫn an toàn chung (không phải điều khoản luật) | N/A | **Cần siết an toàn ở v2** | `GENERAL_EDUCATION` | **ĐÃ SỬA**: cấm chỉ dẫn vô điều kiện vào cầu thang khói đặc, thêm cảnh báo khăn ẩm không phải `respirator`, thêm xử lý khi bị chặn |
| `KB-FIRE-001` | Mục 6 — Lưu ý `FIRE_ALARM` nội bộ & dữ liệu tòa nhà thiếu | Mã nguồn `301173a` (`/resident/emergency`) | Có | Có | `EXPERT_REVIEW_REQUIRED` | Giữ `MISSING_BUILDING_FIRE_PLAN`; không bịa sơ đồ/điểm tập kết |
| `KB-APP-001` | Mục 1–7 — Toàn bộ route, VietQR, `meters.view`, ticket 5 ảnh, rework, emergency, account, notifications | Mã nguồn commit `301173a` (`0` diff `web/` & `backend/src/` từ `f47e163`) | Có | Thiếu chi tiết `/account` & mật khẩu `72 byte` | `VERIFIED_LEGAL` *(tương đương verified từ mã nguồn)* | **ĐÃ CẬP NHẬT** baseline `301173a`, `GET /api/auth/sessions`, `6–100` ký tự / max `72` byte UTF-8; giữ `sourceIds: []` |

> **Lưu ý:** Không phát hiện đoạn nào phải xóa hoàn toàn (`UNSUPPORTED_REMOVE = 0`); các vấn đề tìm thấy thuộc nhóm **nhầm khoản trích dẫn (`Điều 10.2 → 10.3`)**, **phạm vi quá rộng (`Điều 35`, `Điều 19`)**, **chưa đủ chi tiết (`Điều 144.2`, `Điều 10.3`, `Điều 14.10–11`)**, **xử lý nguồn `SCAN_ONLY`**, và **siết an toàn thực hành PCCC**.

---

## 2. Xử lý nguồn `SCAN_ONLY` (`SRC-PCCC-TECH-GUIDE-MOC`)

- **`SRC-PCCC-TECH-GUIDE-MOC`** (`HD-QC06-2024-BXD`) giữ nguyên trạng thái trong `source-register.json`: `SCAN_ONLY` (35/35 trang 0 text layer), `issuedAt: null`, `legalStatus: "SUPPLEMENTARY_GUIDANCE"`, chưa OCR.
- **Hạn chế schema:** `source-register.json` v1.1.0 chưa có trường enum riêng tách `active supporting source` với `review-only reference` *(không tự thêm enum mới trong task này)*.
- **Giải pháp áp dụng:** Đã **gỡ `SRC-PCCC-TECH-GUIDE-MOC` khỏi `sourceIds` hoạt động** của `KB-FIRE-001` và đặt vào trường **`reviewOnlyReferenceSourceIds`** ở frontmatter; kiểm định tự động **`KB-09`** chặn mọi nguồn `SCAN_ONLY` chưa có bản Word xác minh xuất hiện trong `sourceIds`.

---

## 3. Xác minh mã nguồn ứng dụng cho `KB-APP-001` tại `301173a`

- Chạy `git diff --name-only f47e163e5a118229bb80b8c334f136f944382782..301173aeae51d7a20cca970caec74e33652d1b5a -- web/ backend/src/` → **rỗng (`0` file ứng dụng thay đổi)**.
- Xác minh trực tiếp `ResidentSettingsModal.tsx` (`maxLength=100`, mật khẩu mới `6–100` ký tự, tối đa `72` byte UTF-8) và `AccountSecurityPage.tsx` (`GET /api/auth/sessions`).
- Giữ nguyên `sourceIds: []`, mô hình 3 actor (`ADMIN`, `STAFF`, `RESIDENT`), cảnh báo `FIRE_ALARM` không tự gọi `114` / không kết nối tủ báo cháy vật lý.

---

## 4. Giới hạn của kiểm định tự động (`kb-drafts.test.ts`)

Các kiểm định `KB-01..KB-10` chỉ kiểm tra **cấu trúc, metadata, cờ rà soát con người, loại trừ nguồn tương lai/nội bộ/`SCAN_ONLY`, mô hình actor và không có placeholder/thương hiệu bên thứ ba**. Chúng **KHÔNG** thay thế việc thẩm định ngữ nghĩa pháp lý bởi chuyên gia pháp chế và chuyên gia PCCC.
