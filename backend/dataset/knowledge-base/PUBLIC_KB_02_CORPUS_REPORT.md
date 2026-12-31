# PUBLIC-KB-02 — Báo cáo nâng cấp General Knowledge Corpus (v1 → v2)

> **Trạng thái:** **`DRAFT` / `PENDING_REVIEW`** — **`0` tài liệu được phê duyệt** trong [manifest.json](manifest.json).
> **Baseline:** `f47e163e5a118229bb80b8c334f136f944382782` (nhánh `Hiếu`, `origin/main = 2a643ba36550625a19d3c0f221d36704eab0c7a8`).
> **Mốc đối chiếu pháp lý (`legalCutoffDate`):** **`2026-12-31`**.
> **RAG Wave 2:** Chưa triển khai (`RAG_INGESTION_ENABLED="false"`, chưa tạo `DocumentChunk`, embedding, vector index, OCR hay chatbot API).

---

## 1. Ma trận khoảng trống (Gap Matrix) của 5 bản nháp v1 hiện có

| Tài liệu | Nội dung v1 hiện có | Nguồn chính thức áp dụng | Điều / Khoản / Điểm hỗ trợ chính xác | Trạng thái chính xác v1 | Thông tin còn thiếu | Khẳng định lỗi thời / chưa đủ căn cứ | Hành động thực hiện ở v2 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`KB-REG-001`** *(Quyền & nghĩa vụ người sử dụng nhà chung cư)* | Quyền/nghĩa vụ cơ bản, hành vi bị cấm, phân biệt chi phí QLVH/2% bảo trì/người thuê/thù lao BQT, quyền yêu cầu thông tin. | `SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`); `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`); `SRC-VBHN-BXD-21-2026` (`21/VBHN-BXD`). | `79/VBHN-VPQH`: Điều 3 (1, 2, 4, 5, 8.a–e), 10 (1–2), 11 (1.a–b), 145–152, 155; `17/VBHN-BXD` Quy chế: Điều 4 (1, 3), 24, 30 (1–3), 40–43. | **Đúng cốt lõi**, nhưng **lỗi thời nguồn hợp nhất** (`legalCutoffDate: 2026-12-30`). | Thiếu `reviewStatus: PENDING_REVIEW`, Ranh giới tri thức 6 nhóm, Bảng truy vết nguồn, Lịch sử phiên bản, lưu ý 3 actor phần mềm vs BQT pháp lý, nội quy riêng tòa nhà (`MISSING_BUILDING_SOURCE`). | Vẫn lấy `27/2023/QH15` (`SRC-LAW-HOUSING-27-2023`) làm nguồn Luật Nhà ở ưu tiên thay vì **`79/VBHN-VPQH`** (`2026-03-26`, Công báo số `204`). | Nâng nguồn ưu tiên lên `79/VBHN-VPQH`, thêm tham chiếu `21/VBHN-BXD`, cập nhật `legalCutoffDate: 2026-12-31`, bổ sung `reviewStatus`, Revision History, Ranh giới 6 nhóm, lưu ý 3 actor và Bảng truy vết nguồn. |
| **`KB-REG-002`** *(Sở hữu chung & kinh phí bảo trì)* | Ranh giới sở hữu riêng/chung, diện tích thông thủy, bàn giao hồ sơ, quỹ bảo trì 2%, cưỡng chế bàn giao, vai trò CĐT/BQT/QLVH. | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026`; `SRC-VBHN-BXD-21-2026`. | `79/VBHN-VPQH`: Điều 129–130, 142 (1–2), 144, 146–150, 152 (1–4), 153 (1.a), 154, 155 (1–3); `17/VBHN-BXD` Quy chế: Điều 5 (1), 7–10, 31–43; `21/VBHN-BXD`: Điều 87–91. | **Đúng cốt lõi**, **lỗi thời nguồn hợp nhất** (`27/2023/QH15`). | Thiếu dẫn chiếu rõ Điều 129–130 (bảo hành vs bảo trì), Điều 31 (6), 35 (hợp đồng/nghiệm thu bảo trì), `reviewStatus`, Ranh giới 6 nhóm, Bảng truy vết nguồn và hồ sơ quỹ thực tế tòa nhà. | Chưa chuyển sang `79/VBHN-VPQH`; thiếu lưu ý BQT là thiết chế pháp lý (không phải actor phần mềm). | Nâng nguồn ưu tiên lên `79/VBHN-VPQH`, bổ sung Điều 129–130 và Quy chế Điều 31–39, thêm đầy đủ Ranh giới 6 nhóm, lưu ý 3 actor, Revision History và Bảng truy vết nguồn. |
| **`KB-REP-001`** *(Sửa chữa & cải tạo căn hộ)* | Phân biệt sửa chữa riêng/chung, hành vi bị cấm, an toàn điện/PCCC, tách nghĩa vụ luật định vs khuyến nghị vs nội quy thiếu. | `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026`; `SRC-VBHN-VPQH-58-2026`; `SRC-PCCC-LAW-240-2026` *(phần hiện hành)*. | `79/VBHN-VPQH`: Điều 3 (4, 5, 8.b–d), 10–11, 129–130, 142 (1, 2.b); `17/VBHN-BXD` Quy chế: Điều 4 (1), 8, 31 (1, 2, 6), 32 (2, 3), 35 (2, 4), 41 (1.a, g, h), 43 (3); `58/VBHN-VPQH`: Điều 14 (8), 19, 24 (1.c). | **Khá chính xác**, nhưng **thiếu trách nhiệm nhà thầu** & phân đoạn `240/2026`. | Thiếu quy định về điều kiện năng lực & trách nhiệm an toàn của đơn vị bảo trì/nhà thầu (`17/VBHN-BXD` Điều 31.6, 32.3, 35.2 & 4), thiếu Điều 19 PCCC khi thi công, thiếu dẫn chiếu `240/2026/VBHN-LQ-VPQH`, thiếu Luật Xây dựng (ngoài kho nguồn). | Vẫn lấy `27/2023/QH15` làm nguồn ưu tiên; chưa nêu rõ giới hạn pháp luật về tiếng ồn (`Điều 3.8.b`) so với khung giờ thi công riêng của tòa nhà. | Nâng lên `79/VBHN-VPQH`, bổ sung phần trách nhiệm nhà thầu & Điều 19 PCCC, thêm cảnh báo phân đoạn `240/2026` (loại trừ `42/2026`), thêm Ranh giới 6 nhóm, Revision History và Bảng truy vết nguồn. |
| **`KB-FIRE-001`** *(Kiến thức PCCC chung cho cư dân)* | Phân tách Điều 8/20/23 & Phụ lục I–II, an toàn điện/sạc xe điện, `QCVN 04` (`31/2026/TT-BXD`), số `114`, lưu ý `FIRE_ALARM` không gọi `114`. | `SRC-VBHN-VPQH-58-2026`; `SRC-PCCC-LAW-240-2026` *(phân đoạn)*; `SRC-DECREE-PCCC-105-2025`; `SRC-PCCC-QCVN06-92-2026`; `SRC-PCCC-TECH-GUIDE-MOC`; `SRC-CIRCULAR-QCVN04-31-2026`; `SRC-VBHN-QCVN04-95-2026`; `SRC-HOUSING-LAW-79-2026`; `SRC-VBHN-BXD-17-2026`. | `58/VBHN-VPQH`: Điều 5, 6 (1–2), 8 (1–3, 6–8), 10, 14 (1, 2, 6–8), 20, 23 (1), 24 (1.a, c, d), 25 (1), 37–38; `105/2025/NĐ-CP`: Phụ lục I–II, Điều 3, 15–16, 20, 27; `31/2026/TT-BXD`: Điều 2.2; `QCVN 06`: Phần 3 (`3.1.2`, `3.1.8`, `3.1.9`, `3.3.1`, `3.3.3`, `3.4.5`). | **Tốt ở v1**, nhưng **thiếu 3 nguồn mới thu thập** ở `PUBLIC-KB-01`. | Thiếu phân đoạn thời gian 18 chú thích `42/2026/QH16` trong `240/2026/VBHN-LQ-VPQH`, thiếu khẳng định **`114` không bị bãi bỏ**, thiếu `QCVN 06:2022/BXD` Phần 3 và `HD-QC06-2024-BXD` (bổ trợ, không bắt buộc), thiếu tách 4 tầng tri thức PCCC. | Vẫn dẫn `27/2023/QH15` thay vì `79/VBHN-VPQH`; chưa ghi rõ phạm vi loại trừ từng chú thích tương lai của `42/2026/QH16` (`8.5`, `14.5`, `6.2`...). | Tái cấu trúc thành **4 tầng tách bạch** (Luật bắt buộc / QCVN kỹ thuật / Hướng dẫn bổ trợ / Giáo dục chung), bổ sung `240/2026`, `92/2026`, `HD-QC06`, nhấn mạnh `114` còn hiệu lực và loại trừ 18 chú thích `42/2026/QH16`; thêm Ranh giới 6 nhóm và Bảng truy vết nguồn. |
| **`KB-APP-001`** *(Hướng dẫn sử dụng Resident Web Portal)* | 9 màn hình `/resident/*`, đăng ký/đăng nhập, VietQR, `meters.view`, tạo ticket 5 ảnh, báo giá, `Yêu cầu sửa lại` (`reworkReason`), `SOS`/`FIRE_ALARM`, góp ý, tài liệu. | **Mã nguồn sản phẩm tại commit `f47e163`** *(không dùng `SRC-*` pháp luật)*. | `web/src/routes/AppRoutes.tsx`, `web/src/constants/menu.ts`, `web/src/pages/resident-portal/*`, `backend/src/modules/*`. | **Đúng về nghiệp vụ ticket rework**, nhưng **cũ mốc commit**. | Thiếu ghi nhận mô hình **3 actor (`ADMIN`, `STAFF`, `RESIDENT` — `BQT` đã ngừng hoạt động)**, thiếu liệt kê tuyến `/account` và `/notifications`, thiếu `reviewStatus`, Ranh giới 6 nhóm và Bảng truy vết nguồn. | Header dẫn commit cũ `6953abc...` / `be07125...` (trước `KM-ADMIN-02B` và `ACTOR-3ACTOR-01B`). | Cập nhật baseline **`f47e163e5a118229bb80b8c334f136f944382782`**, xác nhận 3 actor hoạt động, bổ sung `/account` và `/notifications`, giữ `sourceIds: []` (tách khỏi nguồn pháp luật), thêm Ranh giới 6 nhóm và Bảng truy vết nguồn. |

---

## 2. Phân loại hiệu lực pháp lý theo thời gian (mốc `2026-12-31`)

| Nhóm thời gian / vai trò | `sourceId` | Văn bản | Trạng thái tại `2026-12-31` & cách xử lý trong `PUBLIC-KB-02` |
| :--- | :--- | :--- | :--- |
| **Đang có hiệu lực — Nguồn ưu tiên** | `SRC-HOUSING-LAW-79-2026` | `79/VBHN-VPQH` (Luật Nhà ở hợp nhất `2026-03-26`, Công báo `204`) | **Nguồn Luật Nhà ở ưu tiên** (hợp nhất `27/2023/QH15` + đủ 7 luật sửa đổi; hết hiệu lực `2027-06-30`). |
| **Đang có hiệu lực — Chuẩn PCCC hiện hành** | `SRC-VBHN-VPQH-58-2026` | `58/VBHN-VPQH` (`55/2024`, `118/2025`, `135/2025`) | **Chuẩn tham chiếu hiện hành** cho toàn bộ quy định PCCC cư dân. |
| **Đang có hiệu lực — Quy chuẩn / Thông tư / Nghị định** | `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-BXD-21-2026`, `SRC-DECREE-PCCC-105-2025`, `SRC-CIRCULAR-QCVN04-31-2026`, `SRC-VBHN-QCVN04-95-2026`, `SRC-PCCC-QCVN06-92-2026` | `17/VBHN-BXD`, `21/VBHN-BXD`, `105/2025/NĐ-CP`, `31/2026/TT-BXD`, `95/2026/VBHN-TT-BXD`, `92/2026/VBHN-TT-BXD` | Dùng kèm ghi chú ngày hiệu lực từng văn bản gốc (`05/2024`, `95/2024`, `54/2026`, `31/2026` hiệu lực `2026-12-15` với lộ trình `2027-06-15`, `QCVN 06` thiết kế/xây dựng). |
| **Hợp nhất hỗn hợp — Bắt buộc phân đoạn** | `SRC-PCCC-LAW-240-2026` | `240/2026/VBHN-LQ-VPQH` (lập `2026-12-23`) | Chỉ sử dụng điều khoản hiện hành trước `2027-03-01`; **loại trừ toàn bộ 18 chú thích sửa đổi tương lai của `42/2026/QH16`**. |
| **Hướng dẫn kỹ thuật bổ trợ (không bắt buộc)** | `SRC-PCCC-TECH-GUIDE-MOC` | `HD-QC06-2024-BXD` (`SCAN_ONLY`, `issuedAt: null`) | Chỉ ghi nhận mức tham khảo bổ trợ cho chuyên gia PCCC; không trích dẫn chi tiết chưa OCR. |
| **Nguồn lịch sử / lineage (không dùng trùng lặp)** | `SRC-LAW-HOUSING-27-2023`, `SRC-HOUSING-LAW-132-2025`, `SRC-HOUSING-DECREE-54-2026`, `SRC-LAW-AMEND-43-2024`, `SRC-LAW-AMEND-113-2025`, `SRC-LAW-AMEND-142-2025` | Các bản gốc / hợp nhất cũ / luật sửa đổi đã hợp nhất | Giữ nguyên trong `source-register.json` làm provenance; không tạo bản sao nội dung trong drafts v2. |
| **Chưa có hiệu lực (`FUTURE_EFFECTIVE` — BỊ LOẠI TRỪ)** | `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026` | `56/2026/QH16` (`2027-07-01`), `42/2026/QH16` (`2027-03-01`) | **KHÔNG nằm trong `sourceIds`**, chỉ ghi trong `excludedSourceIds` và cảnh báo chuyển tiếp. |
| **Quản trị dữ liệu nội bộ (`INTERNAL_GOVERNANCE` — BỊ LOẠI TRỪ)** | `SRC-PERSONAL-DATA-LAW-91-2025` | `91/2025/QH15` (`2026-01-01`) | **KHÔNG đưa vào FAQ cư dân thông thường**; chỉ dẫn chiếu như căn cứ bảo vệ dữ liệu cá nhân nội bộ của hệ thống. |
| **Sổ tay chung cư khác (`RESEARCH_ONLY` — BỊ LOẠI TRỪ)** | *(5 sổ tay tham khảo bên thứ ba)* | Không nằm trong `source-register.json` | **Tuyệt đối không sao chép** biểu phí, phí gửi xe, hotline, giờ mở cửa, sơ đồ thoát hiểm hay biểu mẫu thi công. |

---

## 3. Tổng hợp Bảng truy vết nguồn (Consolidated Source Traceability Summary)

| `docId` | Phiên bản | `sourceIds` (hiệu lực hiện hành) | `excludedSourceIds` | Loại nội dung chính | Số mục truy vết |
| :--- | :---: | :--- | :--- | :--- | :---: |
| **`KB-REG-001`** | `v2` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-BXD-21-2026` | `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | `TRỰC_TIẾP_PHÁP_LUẬT`, `HƯỚNG_DẪN_ỨNG_DỤNG`, `GIÁO_DỤC_CHUNG` | 10 dòng |
| **`KB-REG-002`** | `v2` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-BXD-21-2026` | `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | `TRỰC_TIẾP_PHÁP_LUẬT`, `HƯỚNG_DẪN_ỨNG_DỤNG`, `GIÁO_DỤC_CHUNG` | 7 dòng |
| **`KB-REP-001`** | `v2` | `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026`, `SRC-VBHN-VPQH-58-2026`, `SRC-PCCC-LAW-240-2026` | `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | `TRỰC_TIẾP_PHÁP_LUẬT`, `GIÁO_DỤC_CHUNG` | 6 dòng |
| **`KB-FIRE-001`** | `v2` | `SRC-VBHN-VPQH-58-2026`, `SRC-PCCC-LAW-240-2026`, `SRC-DECREE-PCCC-105-2025`, `SRC-PCCC-QCVN06-92-2026`, `SRC-PCCC-TECH-GUIDE-MOC`, `SRC-CIRCULAR-QCVN04-31-2026`, `SRC-VBHN-QCVN04-95-2026`, `SRC-HOUSING-LAW-79-2026`, `SRC-VBHN-BXD-17-2026` | `SRC-LAW-PCCC-42-2026`, `SRC-LAW-HOUSING-56-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | `TRỰC_TIẾP_PHÁP_LUẬT`, `HƯỚNG_DẪN_KỸ_THUẬT_CHÍNH_THỨC`, `GIÁO_DỤC_CHUNG`, `HƯỚNG_DẪN_ỨNG_DỤNG` | 8 dòng |
| **`KB-APP-001`** | `v2` | `[]` *(chỉ mã nguồn commit `f47e163`)* | `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026`, `SRC-PERSONAL-DATA-LAW-91-2025` | `HƯỚNG_DẪN_ỨNG_DỤNG` | 7 dòng |

---

## 4. Phân loại Resident-Facing vs Internal-Only

| Nhóm | Tài liệu / Dữ liệu | Được phép vào kho tri thức cư dân (sau khi phê duyệt)? | Ghi chú |
| :--- | :--- | :---: | :--- |
| **Resident-Facing Candidates (đang là `DRAFT`)** | `KB-REG-001`, `KB-REG-002`, `KB-REP-001`, `KB-FIRE-001`, `KB-APP-001` | **Chưa** *(chỉ sau khi người có thẩm quyền duyệt, nạp vào `BuildingDocument` `PUBLISHED` / `RESIDENTS`)* | Hiện tại `doNotIndex: true`, `reviewStatus: PENDING_REVIEW`. |
| **Internal Governance (`INTERNAL_GOVERNANCE`)** | `SRC-PERSONAL-DATA-LAW-91-2025` (`91/2025/QH15`) | **Không** | Chỉ phục vụ thiết kế/chính sách bảo mật dữ liệu nội bộ. |
| **Future-Effective (`FUTURE_EFFECTIVE`)** | `SRC-LAW-HOUSING-56-2026`, `SRC-LAW-PCCC-42-2026`, 18 chú thích `42/2026` trong `240/2026` | **Không** *(trước mốc hiệu lực)* | Chờ rà soát trước `2027-03-01` và `2027-07-01`. |
| **Internal SOP (`INTERNAL_SOP` / `STAFF_ONLY`)** | Quy trình trực ca, phê duyệt tài chính, kiểm toán, quản lý tri thức AI | **Không** | Chặn cứng ở tầng `BuildingDocument` policy. |
| **Personal Resident Operational Data** | `Invoice`, `Payment`, `UtilityMeterReading`, `Ticket`, `Household`, `Vehicle`, `EmergencyAlert` | **Không** | Chỉ truy xuất qua API đã xác thực theo `roomId` / `residentId`. |

---

## 5. Các nội dung đã gỡ bỏ / hiệu chỉnh từ v1

1. **Chuyển nguồn Luật Nhà ở ưu tiên:** Loại bỏ việc đặt `SRC-LAW-HOUSING-27-2023` làm nguồn chính trong `KB-REG-001`, `KB-REG-002`, `KB-REP-001`, `KB-FIRE-001`; nâng lên **`SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`)**.
2. **Mốc thời gian pháp lý:** Cập nhật `legalCutoffDate` từ `2026-12-30` lên **`2026-12-31`** trên cả 5 tài liệu.
3. **Làm rõ phân đoạn `240/2026/VBHN-LQ-VPQH` và số `114`:** Loại trừ tường minh 18 chú thích `42/2026/QH16` (`2027-03-01`) khỏi nội dung hiện hành; xác nhận **`114` không bị bãi bỏ** và không bịa số thay thế.
4. **Cập nhật baseline `KB-APP-001`:** Thay thế tham chiếu commit cũ (`6953abc...` / `be07125...`) bằng **`f47e163e5a118229bb80b8c334f136f944382782`**; ghi nhận mô hình **3 actor (`ADMIN`, `STAFF`, `RESIDENT` — `BQT` không còn hoạt động)** và hai tuyến dùng chung `/account`, `/notifications`.
5. **Bổ sung trách nhiệm nhà thầu trong `KB-REP-001`:** Dẫn trực tiếp `17/VBHN-BXD` Quy chế Điều 31 khoản 6, Điều 32 khoản 2–3, Điều 35 khoản 2 & 4 và `58/VBHN-VPQH` Điều 19.
6. **Bổ sung `QCVN 06:2022/BXD` Phần 3 và `HD-QC06-2024-BXD` (bổ trợ)** vào `KB-FIRE-001` với nhãn tách biệt rõ giữa quy định bắt buộc, quy chuẩn kỹ thuật, hướng dẫn bổ trợ và giáo dục an toàn chung.

---

## 6. Yêu cầu rà soát con người còn tồn đọng (Human Review Requirements)

1. **Rà soát pháp lý (`LEGAL_REVIEW_REQUIRED`):** Đối chiếu chính thức các điều khoản sửa đổi thuộc `09/2025`, `32/2025`, `08/2026/TT-BXD` trong `17/VBHN-BXD`, `54/2026/NĐ-CP` trong `21/VBHN-BXD`, và bổ sung Luật Xây dựng cho phần cấp phép cải tạo căn hộ trong `KB-REP-001`.
2. **Rà soát chuyên gia PCCC (`REQUIRES_PCCC_EXPERT_REVIEW`):** Kiểm duyệt toàn bộ `KB-FIRE-001`, hoàn tất convert/trích xuất sạch 2 tệp `.doc` của `105/2025/NĐ-CP` và kiểm tra nhu cầu OCR đối với `HD-QC06-2024-BXD`.
3. **Thu thập tài liệu riêng của tòa nhà (`MISSING_BUILDING_SOURCE`):** Địa chỉ/địa bàn hành chính (`BuildingConfig.address`), nội quy chung cư, biểu phí quản lý/gửi xe/tiện ích, giờ yên tĩnh & thi công, quy trình đăng ký cải tạo, phương án PCCC cơ sở & sơ đồ thoát hiểm từng tầng, danh mục tiện ích và đầu mối trực tòa nhà.
4. **Rà soát chủ sản phẩm (`PORTAL_OWNER_REVIEW_REQUIRED`):** Phê duyệt `KB-APP-001` trước khi nạp vào `BuildingDocument` và lặp lại kiểm tra mỗi khi thay đổi luồng Resident Web Portal.
5. **Lập lịch rà soát pháp lý trước mốc tương lai:** Rà soát cập nhật `KB-FIRE-001` trước **`2027-03-01`** (`42/2026/QH16`) và rà soát `KB-REG-001`, `KB-REG-002`, `KB-REP-001`, `KB-FIRE-001` trước **`2027-07-01`** (`56/2026/QH16`).
