# PUBLIC-KB-02B — Bộ hồ sơ chuẩn bị thẩm định chuyên môn (Human Review Readiness Package)

> **Mục đích:** Cung cấp đầy đủ căn cứ đối chiếu, số trang PDF đã xác minh, biểu mẫu thẩm định để trống và lịch theo dõi thay đổi pháp luật để người có chuyên môn thẩm định **5 tài liệu Knowledge Base `v3`** trước khi phê duyệt.
> **Trạng thái phê duyệt:** **`0` tài liệu được phê duyệt** trong [manifest.json](manifest.json) (`approvedDocumentCount: 0`, `documents: []`). Toàn bộ 5 tài liệu giữ nguyên **`status: "DRAFT"`**, **`reviewStatus: "PENDING_REVIEW"`**, **`doNotIndex: true`**, **`approvedBy: null`**, **`lastReviewedAt: null`**.
> **Baseline:** Branch `Hiếu` · HEAD `1c21eb4e4e0793f7d7aa3dc328f3afb8fc30c8ea` · `origin/main` `2a643ba36550625a19d3c0f221d36704eab0c7a8`.
> **Mốc đối chiếu pháp lý (`legalCutoffDate`):** **`2026-12-31`**.
> **Evaluation & RAG:** `evaluation/` giữ nguyên `TEMPLATE_EXAMPLE` (`0` `EVAL_SAMPLE`); `RAG_INGESTION_ENABLED="false"` (chưa triển khai `DocumentChunk`, embedding, vector DB, hybrid retrieval hay chatbot AI).

---

## A. Tổng quan 5 tài liệu Knowledge Base `v3`

| Document ID | Tệp | Phiên bản | `sourceIds` (đang áp dụng) | `reviewOnlyReferenceSourceIds` / `excludedSourceIds` | Phạm vi sử dụng | Nhóm chuyên môn thẩm định | Giới hạn chưa giải quyết |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **`KB-REG-001`** | [`regulations/KB-REG-001-resident-rights-obligations.md`](regulations/KB-REG-001-resident-rights-obligations.md) | `v3` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-BXD-21-2026` | Excluded: `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | Giáo dục quyền/nghĩa vụ chung theo pháp luật Việt Nam (phân biệt chủ sở hữu vs người sử dụng) | Pháp chế / chuyên gia pháp luật nhà ở | Thiếu nội quy riêng tòa nhà & địa bàn hành chính (`BuildingConfig.address = null`); chưa có rà soát Thông tư sửa đổi trong `17/VBHN-BXD` |
| **`KB-REG-002`** | [`regulations/KB-REG-002-common-area-and-maintenance.md`](regulations/KB-REG-002-common-area-and-maintenance.md) | `v3` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-BXD-21-2026` | Excluded: `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | Sở hữu riêng/chung, chỗ để xe, hồ sơ tòa nhà, bảo hành/bảo trì & kinh phí bảo trì | Pháp chế / chuyên gia pháp luật nhà ở | Chưa xác định mô hình sở hữu tòa nhà mục tiêu (1 hay nhiều CSH, hỗn hợp hay để ở); thiếu hồ sơ/số dư quỹ thực tế (`MISSING_BUILDING_RECORDS`) |
| **`KB-REP-001`** | [`repairs-maintenance/KB-REP-001-apartment-repair-renovation.md`](repairs-maintenance/KB-REP-001-apartment-repair-renovation.md) | `v3` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-VPQH-58-2026`, `SRC-PCCC-LAW-240-2026` *(phân đoạn hiện hành)* | Excluded: `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | Nguyên tắc sửa chữa/cải tạo căn hộ, tách bạch 4 tình huống nhà thầu | Pháp chế / chuyên gia pháp luật nhà ở *(+ đối chiếu PCCC mục `4.2–4.3`)* | **Thiếu bộ văn bản Luật Xây dựng** trong `sources/raw/` (`LEGAL_REVIEW_REQUIRED`); thiếu quy trình đăng ký thi công & khung giờ thi công riêng của tòa nhà |
| **`KB-FIRE-001`** | [`fire-safety-emergency/KB-FIRE-001-resident-fire-safety-basics.md`](fire-safety-emergency/KB-FIRE-001-resident-fire-safety-basics.md) | `v3` | `SRC-VBHN-VPQH-58-2026`, `SRC-PCCC-LAW-240-2026` *(phân đoạn hiện hành)*, `SRC-DECREE-PCCC-105-2025`, `SRC-PCCC-QCVN06-92-2026`, `SRC-CIRCULAR-QCVN04-31-2026`, `SRC-VBHN-QCVN04-95-2026`, `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026` | Review-only (`SCAN_ONLY`): `SRC-PCCC-TECH-GUIDE-MOC` · Excluded: `SRC-LAW-PCCC-42-2026`, `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | Kiến thức PCCC & thoát nạn chung tách 5 tầng; số báo cháy `114` | Chuyên gia PCCC | **Chưa có phương án PCCC cơ sở, sơ đồ thoát hiểm, vị trí thiết bị & điểm tập kết** (`MISSING_BUILDING_FIRE_PLAN`); bảng biểu `.doc` của `105/2025/NĐ-CP` chờ convert; `HD-QC06-2024-BXD` là `SCAN_ONLY` chưa OCR |
| **`KB-APP-001`** | [`app-guide/KB-APP-001-resident-portal-guide.md`](app-guide/KB-APP-001-resident-portal-guide.md) | `v3` | `[]` *(chỉ đối chiếu mã nguồn ứng dụng, không dùng `SRC-*` pháp luật)* | Excluded: `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | Hướng dẫn sử dụng 9 tuyến `/resident/*`, `/notifications`, `/account` | Product Owner / người nghiệm thu sản phẩm | Cần kiểm thử lại giao diện mỗi khi thay đổi route, quyền truy cập, giới hạn validation hoặc luồng API |

---

## B. Ma trận đối chiếu nguồn cấp điều khoản (Clause-Level Verification Matrix)

> **Quy tắc số trang PDF:** Chỉ ghi số trang đã trích xuất và đối chiếu trực tiếp từ tệp PDF có text layer trong `backend/dataset/knowledge-base/sources/raw/`. Với PDF ảnh scan (`58-vbhn-vpqh-2026.pdf`, `nd-105-2025-nd-cp.signed.pdf`, `MOC_HD_QC_06_PCCC_CNCH.pdf`), ghi bắt buộc **`PAGE_NOT_VERIFIED`**.

| Document ID | Section ID | Claim | Source ID | Original document | Exact provision | PDF page | Text evidence | Review question | Review status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- | :---: |
| `KB-REG-001` | `SEC-02` | Quyền bất khả xâm phạm, sử dụng, giao dịch, tiện ích chung của chủ sở hữu trong nước/VN định cư nước ngoài | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` (Công báo `204`, `2026-04-10`) | Điều 10 khoản 1 điểm a–đ | p. `10` | *"Điều 10. Quyền của chủ sở hữu nhà ở và người sử dụng nhà ở. 1. Chủ sở hữu nhà ở là tổ chức, cá nhân trong nước..."* | Tóm tắt điểm a–đ đã đầy đủ và dễ hiểu cho cư dân chưa? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-02` | Quyền người sử dụng không phải chủ sở hữu (đã sửa từ `khoản 2` → `khoản 3`) | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 10 khoản 3 | p. `11` | *"3. Người sử dụng nhà ở không phải là chủ sở hữu nhà ở được thực hiện quyền trong việc quản lý, sử dụng nhà ở theo thỏa thuận..."* | Xác nhận cách phân biệt `khoản 2` (CSH nước ngoài) và `khoản 3` (người sử dụng) chính xác? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-02` | Quyền tham dự/biểu quyết Hội nghị nhà chung cư của CSH và người thuê/ở nhờ | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026` | `79/VBHN-VPQH`; `17/VBHN-BXD` (Quy chế) | Điều 145; QC Điều 41.1.b, 41.2, 42.3 | `79`: p. `103` · `17`: p. `66–68` | *"Điều 145. Hội nghị nhà chung cư..."*; *"Điều 42. Quyền và trách nhiệm của người sử dụng..."* | Diễn đạt trường hợp nhiều người cùng sử dụng 1 căn hộ đã rõ chưa? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-03` | Nghĩa vụ chủ sở hữu (PCCC, vệ sinh, bảo trì, bảo hiểm cháy nổ, cho phép kiểm tra phần chung) & người sử dụng | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026` | `79/VBHN-VPQH`; `17/VBHN-BXD` (Quy chế) | Điều 11.1 (a, b, d, đ, g), 11.2–3; QC Điều 41.1 (a, d, i), 42.4 | `79`: p. `11–12` · `17`: p. `66–68` | *"Điều 11. Nghĩa vụ của chủ sở hữu nhà ở và người sử dụng nhà ở..."*; điểm `a, i` QC Điều 41 | Cần nhấn mạnh thêm phạm vi điểm `i` (bảo hiểm cháy nổ bắt buộc) đối với chủ sở hữu không? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-03` | Các hành vi bị nghiêm cấm trong quản lý, sử dụng nhà chung cư | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 3 khoản 1, 2, 4, 5, 8 (a–e) | p. `5–7` | *"8. Các hành vi trong quản lý, sử dụng nhà chung cư bao gồm: a) Không đóng kinh phí bảo trì..."* | Có cần dẫn thêm điểm `e` (vũ trường, karaoke, sửa chữa xe cơ giới...) khi đưa vào FAQ? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-04` | Kinh phí QLVH tính theo m² và danh mục khoản tách riêng ngoài giá dịch vụ QLVH | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026` | `79/VBHN-VPQH`; `17/VBHN-BXD` (Quy chế) | Điều 151 khoản 2–4; QC Điều 30 khoản 1–3 | `79`: p. `108–109` · `17`: p. `57` | *"Điều 151. Giá dịch vụ quản lý vận hành..."*; *"Điều 30. Kinh phí quản lý vận hành nhà chung cư"* | Cách phân biệt nhà 1 CSH vs nhiều CSH và tài sản công đã đủ chặt chẽ chưa? | `PENDING_REVIEW` |
| `KB-REG-001` | `SEC-04` | Kinh phí bảo trì 2% ban đầu (người mua/thuê mua & CĐT) và đóng bổ sung | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 152 khoản 1–4; Điều 155 khoản 3 | `79`: p. `110`, p. `113–114` | *"Điều 152. Kinh phí bảo trì của nhà chung cư có nhiều chủ sở hữu..."* | Có cần nêu rõ hơn trường hợp chuyển tiếp trước `01/07/2006` (Điều 152.3–4)? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-01` | Phạm vi quyền BQT hẹp hơn tại nhà chung cư 1 chủ sở hữu (tài sản công: `d, g`; khác: `d, đ, g`) | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 147 khoản 2 | p. `106` | *"2. Đối với trường hợp nhà chung cư thuộc tài sản công thì Ban quản trị nhà chung cư thực hiện quyền quy định tại điểm d và điểm g..."* | Nội dung tóm tắt đúng phạm vi khoản 2 Điều 147 chưa? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-02` | Phân định phần sở hữu riêng vs chung và diện tích thông thủy | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026` | `79/VBHN-VPQH`; `17/VBHN-BXD` (Quy chế) | Điều 142 khoản 1–2; QC Điều 5 khoản 1 | `79`: p. `101` · `17`: p. `25` | *"Điều 142. Phần sở hữu riêng và phần sở hữu chung trong nhà chung cư..."*; *"Điều 5. Nguyên tắc xác định diện tích..."* | Đã tách rõ tường bao hộp kỹ thuật & ban công/lô gia theo nguyên văn chưa? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-02` | Sở hữu/sử dụng chỗ để xe đạp, xe 2–3 bánh (chung) vs ô tô (mua/thuê, ưu tiên CSH, cấm tính vào giá căn hộ), bản vẽ mặt bằng | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 144 khoản 2 (a–c), khoản 3–4 | p. `102–103` | *"2. Việc xác định quyền sở hữu, quyền sử dụng đối với chỗ để xe..."*; *"a) Đối với chỗ để xe đạp, xe động cơ hai bánh..."* | Có cần làm rõ tiêu chí "chỗ để xe ô tô dành cho các chủ sở hữu" khi chưa có hợp đồng tòa nhà? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-03` | Thời hạn bàn giao **`02 bộ hồ sơ sao y từ bản chính`** trong **`20 ngày`** từ văn bản yêu cầu | `SRC-VBHN-BXD-17-2026` | `17/VBHN-BXD` (Quy chế) | QC Điều 10 khoản 2–3 | p. `29` | *"Trong thời hạn 20 ngày, kể từ ngày Ban quản trị hoặc người đại diện quản lý nhà chung cư... bàn giao 02 bộ hồ sơ sao y từ bản chính"* | Đã liệt kê đủ 6 nhóm hồ sơ chính (`a–e`) trong tóm tắt chưa? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-04` | Bảo hành vs bảo trì; tài khoản riêng (`05 ngày làm việc`); cưỡng chế bàn giao; sử dụng quỹ, nhà hỗn hợp & không bắt buộc BQT | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-21-2026` | `79/VBHN-VPQH`; `21/VBHN-BXD` | Điều 129–130, 153.1.a, 154, 155.1–6; `21/VBHN`: Điều 87–91 | `79`: p. `95–96`, `110–114` · `21`: p. `94–96` | *"Điều 153. Quản lý, bàn giao..."*; *"Điều 155. Sử dụng kinh phí bảo trì..."*; *"Điều 87. Các trường hợp cưỡng chế..."* | Xác nhận `54/2026/NĐ-CP` đã hợp nhất đầy đủ vào `21/VBHN-BXD` (không sót sửa đổi Điều 87–91)? | `PENDING_REVIEW` |
| `KB-REG-002` | `SEC-05` | Đơn vị QLVH bắt buộc (nhà có thang máy) vs không bắt buộc; cấm thuê lẻ từng dịch vụ | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 149 khoản 1–2 | p. `107–108` | *"Điều 149. Đơn vị quản lý vận hành nhà chung cư. 1. Đối với nhà chung cư có thang máy..."* | Diễn đạt ngoại lệ nhà không có thang máy đã rõ ràng chưa? | `PENDING_REVIEW` |
| `KB-REP-001` | `SEC-03` | Cấm lấn chiếm, cải tạo căn hộ thuê không có đồng ý CSH, hư hại kết cấu, tiếng ồn/độ rung quá mức, sơn mặt ngoài trái thiết kế | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` | Điều 3 khoản 4, 5, 8 (b–d) | p. `5–7` | *"b) Cố ý gây thấm dột; gây tiếng ồn, độ rung quá mức quy định..."* | Cần bổ sung đối chiếu **Luật Xây dựng** (chưa có trong kho nguồn) cho thủ tục xin phép cải tạo? | `PENDING_REVIEW` |
| `KB-REP-001` | `SEC-04.1` | Ký hợp đồng, an toàn thi công & nghiệm thu **bảo trì phần sở hữu chung** (CHỈ áp dụng sở hữu chung) | `SRC-VBHN-BXD-17-2026` | `17/VBHN-BXD` (Quy chế) | QC Điều 31 (3–7), 32 (1, 3–6), 35 (1–4) | p. `57–61` | *"Điều 35. Ký kết hợp đồng bảo trì và thực hiện bảo trì phần sở hữu chung của nhà chung cư"* | Xác nhận cách thu hẹp Điều 35 khỏi sửa chữa nhỏ căn hộ riêng đã chính xác chưa? | `PENDING_REVIEW` |
| `KB-REP-001` | `SEC-04.2` | Trách nhiệm lựa chọn cá nhân/đơn vị đủ năng lực khi chủ sở hữu thuê bảo trì | `SRC-VBHN-BXD-17-2026` | `17/VBHN-BXD` (Quy chế) | QC Điều 31 khoản 6 | p. `58` | *"6. Chủ sở hữu, Ban quản trị chỉ được thuê cá nhân, đơn vị có đủ điều kiện, năng lực tương ứng với công việc cần bảo trì..."* | Kiểm tra cách diễn giải Điều 31.6 đối với thợ sửa chữa nhỏ trong căn hộ (có cần chú thích thêm thực tế thi công)? | `PENDING_REVIEW` |
| `KB-REP-001` | `SEC-04.3` | An toàn PCCC đối với **công trình xây dựng trong quá trình thi công** | `SRC-VBHN-VPQH-58-2026`; `SRC-PCCC-LAW-240-2026` | `58/VBHN-VPQH` (DOCX); `240/2026/VBHN-LQ-VPQH` | Điều 19 khoản 1–2 | `58` PDF: `PAGE_NOT_VERIFIED` · `240` PDF: p. `17` | *"Điều 19. Phòng cháy đối với công trình xây dựng trong quá trình thi công..."* | Quy mô cải tạo căn hộ mức nào được coi là "công trình xây dựng đang thi công"? (Cần pháp chế/PCCC xác nhận) | `PENDING_REVIEW` |
| `KB-REP-001` | `SEC-04.4` | Tạm ngừng/đề nghị tạm ngừng cấp điện, nước sinh hoạt đối với phần sở hữu riêng có hư hỏng ảnh hưởng hộ khác mà không sửa | `SRC-VBHN-BXD-17-2026` | `17/VBHN-BXD` (Quy chế) | QC Điều 32 khoản 2 | p. `58–59` | *"nếu chủ sở hữu không thực hiện sửa chữa thì đơn vị quản lý vận hành... được tạm ngừng hoặc đề nghị đơn vị cung cấp dịch vụ tạm ngừng cung cấp dịch vụ điện, nước sinh hoạt"* | Nên bổ sung khuyến nghị lập biên bản/thông báo trước khi áp dụng biện pháp tạm ngừng? | `PENDING_REVIEW` |
| `KB-FIRE-001` | `SEC-02.1` | Phân tách Điều 8, 20, 23 & Phụ lục I–II (`105/2025/NĐ-CP`) | `SRC-VBHN-VPQH-58-2026`; `SRC-DECREE-PCCC-105-2025` | `58/VBHN-VPQH` (DOCX); `105/2025/NĐ-CP` (`.doc`) | Điều 8, 20.4, 23.1; Phụ lục I Mục 1, Phụ lục II Mục 1 | `58`/`105` PDF: `PAGE_NOT_VERIFIED` · `240` PDF: p. `6`, `17`, `19` | *"Điều 8. Trách nhiệm..."*; *"Điều 20. Phòng cháy đối với nhà ở..."*; *"Điều 23. Phòng cháy đối với cơ sở..."* | Chuyên gia PCCC cần đối chiếu bảng Phụ lục I–II sau khi convert sạch 2 tệp `.doc` của `105/2025/NĐ-CP` | `PENDING_REVIEW` |
| `KB-FIRE-001` | `SEC-02.2` | Báo cháy thống nhất toàn quốc **`114`** & cấm hủy hoại/cản trở lối thoát nạn, xe chữa cháy | `SRC-VBHN-VPQH-58-2026`; `SRC-PCCC-LAW-240-2026` | `58/VBHN-VPQH` (DOCX); `240/2026/VBHN-LQ-VPQH` | Điều 6.1–2; Điều 14.10–11; Điều 25.1 | `58` PDF: `PAGE_NOT_VERIFIED` · `240` PDF: p. `6`, `13`, `21` | *"Số điện thoại báo cháy, báo tình huống cứu nạn, cứu hộ được quy định thống nhất trong cả nước là 114"*; *"10. Chiếm đoạt, hủy hoại... cản trở lối thoát nạn..."* | Xác nhận cách giữ nguyên `114` & loại trừ chú thích `fn.4` (`42/2026/QH16`, hiệu lực `2027-03-01`) | `PENDING_REVIEW` |
| `KB-FIRE-001` | `SEC-02.3` | An toàn điện sinh hoạt, sạc xe điện & lộ trình 06 tháng (`2027-06-15`) | `SRC-VBHN-VPQH-58-2026`; `SRC-CIRCULAR-QCVN04-31-2026` | `58/VBHN-VPQH` (DOCX); `31/2026/TT-BXD` | Điều 24.1 (a, c, d); TT `31/2026` Điều 2.2 | `240` PDF: p. `20` · `TT31` PDF: p. `1–2` | *"Điều 24. Phòng cháy trong lắp đặt, sử dụng điện..."*; *"Sửa đổi 01:2026 QCVN 04:2021/BXD"* | Xác nhận text layer p.1–2 của `tt-31-2026-tt-bxd.pdf` khớp bản `95/2026/VBHN-TT-BXD` (hạn `2027-06-15`) | `PENDING_REVIEW` |
| `KB-FIRE-001` | `SEC-03` | Yêu cầu kỹ thuật `QCVN 06:2022/BXD` Phần 3 (báo cháy, chống khói, chỉ dẫn, không dùng thang máy, cấm cản buồng thang) | `SRC-PCCC-QCVN06-92-2026` | `92/2026/VBHN-TT-BXD` | `3.1.8`, `3.1.9`, `3.3.1`, `3.3.3`, `3.4.5` | p. `46`, `57`, `58`, `63` | *"3.1.8 Để bảo đảm thoát nạn an toàn..."*; *"Đường thoát nạn không bao gồm các thang máy..."*; *"3.4.5 Trong các buồng thang bộ..."* | Chuyên gia PCCC xác nhận cách diễn giải khái quát cho cư dân có vượt phạm vi không? | `PENDING_REVIEW` |
| `KB-FIRE-001` | `SEC-04` | Tài liệu bổ trợ `HD-QC06-2024-BXD` (`SCAN_ONLY`) | `SRC-PCCC-TECH-GUIDE-MOC` | `HD-QC06-2024-BXD` | Không trích dẫn chi tiết *(review-only)* | `PAGE_NOT_VERIFIED` | *(PDF scan 35/35 trang 0 ký tự text layer, `issuedAt: null`)* | Có cần OCR chính thức hay tiếp tục giữ ở `reviewOnlyReferenceSourceIds`? | `PENDING_REVIEW` |

---

## C. Danh sách thẩm định chuyên môn (để trống thông tin phê duyệt)

> **Lưu ý:** Tuyệt đối **không** tự điền tên, chức danh, chữ ký, ngày thẩm định hoặc kết quả phê duyệt. Chỉ người có thẩm quyền thực tế mới điền các biểu mẫu dưới đây.

### C.1. Nhóm 1 — Pháp chế / chuyên gia pháp luật nhà ở
- **Phạm vi thẩm định:** `KB-REG-001` (`v3`), `KB-REG-002` (`v3`), các phần pháp lý trong `KB-REP-001` (`v3`).
- **Trọng tâm:** Phân biệt CSH vs người thuê (`Điều 10.3`, `11.3`), nhà 1 CSH vs nhiều CSH (`Điều 147.2`), kinh phí QLVH vs quỹ 2% vs đóng bổ sung, chỗ để xe (`Điều 144.2`), bàn giao `02 bộ hồ sơ sao y / 20 ngày`, phạm vi nhà thầu (`Điều 31.6`, `32.2`, `35`), tạm ngừng điện/nước (`Điều 32.2`), và khoảng trống Luật Xây dựng.

| Trường | Thông tin thẩm định |
| :--- | :--- |
| Người thẩm định | |
| Chức danh / chuyên môn | |
| Ngày thẩm định | |
| Phạm vi thẩm định | `KB-REG-001`, `KB-REG-002`, các phần pháp lý `KB-REP-001` |
| Kết quả | `[ ] APPROVED` &nbsp; `[ ] APPROVED_WITH_CHANGES` &nbsp; `[ ] REJECTED` |
| Nhận xét & các mục yêu cầu chỉnh sửa | |

### C.2. Nhóm 2 — Chuyên gia PCCC
- **Phạm vi thẩm định:** `KB-FIRE-001` (`v3`) *(và đối chiếu mục `4.3` về `Điều 19` trong `KB-REP-001`)*.
- **Trọng tâm:**
  - Hướng dẫn thoát nạn, di chuyển trong khói loãng, cảnh báo **khăn ẩm không phải mặt nạ phòng độc (`respirator`)**, không chỉ dẫn vô điều kiện đi vào cầu thang nhiễm khói đặc, xử lý khi lối thoát bị chặn.
  - Tính chính xác của cách phân đoạn `240/2026/VBHN-LQ-VPQH` (loại trừ 18 chú thích `42/2026/QH16`) và bảo lưu số `114`.
  - Xác nhận xử lý `SRC-PCCC-TECH-GUIDE-MOC` (`SCAN_ONLY`) và phụ lục bảng `.doc` của `105/2025/NĐ-CP`.
  - **Lưu ý bắt buộc:** **Hiện CHƯA có phương án PCCC cơ sở, sơ đồ thoát hiểm từng tầng, vị trí thiết bị chữa cháy và điểm tập kết của tòa nhà mục tiêu (`MISSING_BUILDING_FIRE_PLAN`).**

| Trường | Thông tin thẩm định |
| :--- | :--- |
| Người thẩm định | |
| Chức danh / chuyên môn | |
| Ngày thẩm định | |
| Phạm vi thẩm định | `KB-FIRE-001` (v3) và nội dung PCCC tại `KB-REP-001` mục `4.2–4.3` |
| Kết quả | `[ ] APPROVED` &nbsp; `[ ] APPROVED_WITH_CHANGES` &nbsp; `[ ] REJECTED` |
| Nhận xét & các mục yêu cầu chỉnh sửa | |

### C.3. Nhóm 3 — Product Owner / người nghiệm thu sản phẩm
- **Phạm vi thẩm định:** `KB-APP-001` (`v3`) *(và ghi chú ứng dụng `ADMIN`/`STAFF`/`RESIDENT`, `/resident/emergency` trong `KB-REG-001`, `KB-REG-002`, `KB-FIRE-001`)*.
- **Trọng tâm:** Tên route (`/resident/*`, `/notifications`, `/account`), phân quyền (`meters.view`, 3 actor hoạt động — `BQT` ngừng hoạt động), VietQR fail-closed `HTTP 503`, ticket 5 ảnh / không video, báo giá `PAID_REPAIR`, luồng `Yêu cầu sửa lại` (`reworkReason` 5–500 ký tự + thông báo bền vững), mật khẩu `6–100` ký tự / `72` byte UTF-8, `GET /api/auth/sessions`, và cảnh báo `FIRE_ALARM` không tự gọi `114` / không kết nối tủ báo cháy vật lý.

| Trường | Thông tin thẩm định |
| :--- | :--- |
| Người thẩm định | |
| Chức danh / chuyên môn | |
| Ngày thẩm định | |
| Phạm vi thẩm định | `KB-APP-001` (v3) & ghi chú ứng dụng liên quan |
| Kết quả | `[ ] APPROVED` &nbsp; `[ ] APPROVED_WITH_CHANGES` &nbsp; `[ ] REJECTED` |
| Nhận xét & các mục yêu cầu chỉnh sửa | |

---

## D. Bảng theo dõi thay đổi pháp luật tương lai (Legal Watchlist)

> **Quy tắc bắt buộc:** Tại ngày đối chiếu **`2026-12-31`**, **tuyệt đối không** dùng các văn bản có hiệu lực trong tương lai dưới đây để mô tả quy định đang có hiệu lực. Không tự đặt ngày hiệu lực mới.

| Mốc hiệu lực | Văn bản / `Source ID` | Trạng thái trong `source-register.json` | Tài liệu KB bị ảnh hưởng | Nội dung cần rà soát trước mốc hiệu lực |
| :---: | :--- | :--- | :--- | :--- |
| **`2027-03-01`** | **Luật `42/2026/QH16`** (`SRC-LAW-PCCC-42-2026`, ban hành `2026-11-20`) — sửa đổi Luật PCCC & CNCH | `FUTURE_EFFECTIVE`, `doNotIndex: true` *(PDF scan 9/9 trang 0 text; 18 chú thích đã đánh dấu trong `240/2026/VBHN-LQ-VPQH`)* | `KB-FIRE-001`, `KB-REP-001` | Rà soát toàn bộ 18 chú thích (gồm Điều `2.19`, `4.3`, `6.2` — **`114` không bị khẳng định bãi bỏ**, `8.5`, `11.2.a`, `14.5`, `18`, `22.2.c`, `22.3`, `41.5`, `41.10`, `44`, Chương VIII fn.25, `55.2/4/5/6.b/7`). Cần thu thập bản Word/OCR chính thức của `42/2026/QH16` trước `2027-03-01`. |
| **`2027-06-15`** | **Thông tư `31/2026/TT-BXD`** (`SRC-CIRCULAR-QCVN04-31-2026`, hiệu lực `2026-12-15`) — Điều 2 khoản 2 | `IN_FORCE` *(hạn hoàn thành rà soát/cải tạo 06 tháng)* | `KB-FIRE-001` | Xác nhận kết quả rà soát và cải tạo (nếu có) khu vực để xe điện, sạc xe điện và đổi pin tại nhà chung cư hiện hữu theo điểm `3.3` Sửa đổi `01:2026 QCVN 04:2021/BXD`. |
| **`2027-07-01`** | **Luật Nhà ở `56/2026/QH16`** (`SRC-LAW-HOUSING-56-2026`, ban hành `2026-11-21`) | `FUTURE_EFFECTIVE`, `doNotIndex: true` *(PDF scan 91 trang + DOCX Công báo)* | `KB-REG-001`, `KB-REG-002`, `KB-REP-001`, `KB-FIRE-001` | Thay thế Luật Nhà ở `27/2023/QH15` / `79/VBHN-VPQH` (Điều 128), **trừ các điều khoản chuyển tiếp tại Điều 129** *(đặc biệt khoản 11 về chỗ để xe ô tô, kinh phí bảo trì, BQT, nguồn thu sở hữu chung)*. Cần rà soát và soạn phiên bản mới cùng nghị định/thông tư hướng dẫn mới trước `2027-07-01`. |

---

## E. Kiểm tra nhất quán tài liệu & trạng thái an toàn

1. **Nhất quán baseline mã nguồn (`KB-APP-001` và các dòng `S5-App`/`S6-App`):**
   - `git diff --name-only f47e163e5a118229bb80b8c334f136f944382782..1c21eb4e4e0793f7d7aa3dc328f3afb8fc30c8ea -- web/ backend/src/` = **rỗng (`0 application-code diff`)**.
   - Đã đồng nhất toàn bộ bảng truy vết trong `KB-APP-001` (`S1–S7`), `KB-REG-001` (`S5-App`), `KB-REG-002` (`S5-App`), và `KB-FIRE-001` (`S6-App`) về **`commit 301173a (0 diff ứng dụng từ f47e163)`** để tránh hiểu nhầm hai baseline là hai phiên bản chức năng khác nhau.
2. **Nhất quán `sourceId` & `SCAN_ONLY`:**
   - Mọi `SRC-*` trong frontmatter (`sourceIds`, `excludedSourceIds`, `reviewOnlyReferenceSourceIds`) và nội dung đều khớp với `source-register.json` (`KB-04`).
   - `SRC-PCCC-TECH-GUIDE-MOC` (`SCAN_ONLY`, `issuedAt: null`, chưa OCR) **không** nằm trong `sourceIds` hoạt động của bất kỳ tài liệu nào (`KB-09`).
3. **Kiểm soát trạng thái phê duyệt & RAG:**
   - Cả 5 tài liệu giữ nguyên `status: "DRAFT"`, `reviewStatus: "PENDING_REVIEW"`, `doNotIndex: true`, `approvedBy: null`, `lastReviewedAt: null` (`KB-03`).
   - `manifest.json`: `approvedDocumentCount: 0`, `documents: []` (`SR-03`, `KB-08`).
   - `evaluation/`: giữ nguyên `TEMPLATE_EXAMPLE`, **`0` `EVAL_SAMPLE`** (không tạo `EVAL_SAMPLE` khi chưa có tài liệu `PUBLISHED` hợp lệ).
   - `RAG_INGESTION_ENABLED="false"`; chưa có `DocumentChunk`, embedding, vector DB, hybrid retrieval hay API AI.
