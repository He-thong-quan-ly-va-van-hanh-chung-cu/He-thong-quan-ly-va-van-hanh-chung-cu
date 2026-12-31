---
isTemplate: false
doNotIndex: true
docId: "KB-REG-002"
title: "Quản lý phần sở hữu chung và kinh phí bảo trì nhà chung cư"
category: "regulations"
buildingDocumentCategory: "REGULATIONS"
version: 3
effectiveFrom: null
effectiveTo: null
legalCutoffDate: "2026-12-31"
visibility: "RESIDENTS"
status: "DRAFT"
reviewStatus: "PENDING_REVIEW"
sourceAuthority: "Quốc hội; Chính phủ; Bộ Xây dựng"
sourceReference: "79/VBHN-VPQH (SRC-HOUSING-LAW-79-2026); 17/VBHN-BXD (SRC-VBHN-BXD-17-2026); 21/VBHN-BXD (SRC-VBHN-BXD-21-2026)"
sourceIds:
  - "SRC-HOUSING-LAW-79-2026"
  - "SRC-VBHN-BXD-17-2026"
  - "SRC-VBHN-BXD-21-2026"
excludedSourceIds:
  - "SRC-LAW-HOUSING-56-2026"
  - "SRC-PERSONAL-DATA-LAW-91-2025"
approvedBy: null
lastReviewedAt: null
reviewFlags:
  - "LEGAL_REVIEW_REQUIRED"
  - "MISSING_BUILDING_RECORDS"
sections:
  - sectionId: "SEC-01"
    heading: "Mục đích, phạm vi và căn cứ pháp lý"
    summary: "Phạm vi quy định chung về sở hữu riêng/chung, chỗ để xe và quỹ bảo trì tính đến 2026-12-31."
  - sectionId: "SEC-02"
    heading: "Nguyên tắc phân định sở hữu riêng, sở hữu chung và chỗ để xe"
    summary: "Phân loại diện tích căn hộ, kết cấu chịu lực, hệ thống kỹ thuật dùng chung, diện tích thông thủy và Điều 144."
  - sectionId: "SEC-03"
    heading: "Nguyên tắc quản lý, sử dụng phần sở hữu chung và hồ sơ tòa nhà"
    summary: "Quản lý theo mô hình nhà để ở/hỗn hợp và bàn giao hồ sơ nhà chung cư."
  - sectionId: "SEC-04"
    heading: "Bảo trì và kinh phí bảo trì: lập, bàn giao, sử dụng và giám sát"
    summary: "Nguyên tắc bảo trì, hợp đồng/nghiệm thu, tài khoản riêng, mục đích sử dụng và cưỡng chế bàn giao."
  - sectionId: "SEC-05"
    heading: "Trách nhiệm của Chủ đầu tư, BQT và Đơn vị QLVH (phân biệt 3 actor phần mềm)"
    summary: "Vai trò pháp lý của từng chủ thể và ghi chú BQT không phải actor tài khoản trong phần mềm."
  - sectionId: "SEC-06"
    heading: "Ranh giới tri thức (6 nhóm tách bạch) và lưu ý chuyển tiếp"
    summary: "Không suy đoán số dư quỹ/tài chính riêng của tòa nhà và ghi chú Luật 56/2026/QH16."
---

> **CẢNH BÁO BẢN NHÁP (`status: DRAFT`, `reviewStatus: PENDING_REVIEW`, `doNotIndex: true`):**
> Tài liệu này được biên soạn để **kiểm duyệt pháp lý nội bộ**, **CHƯA được phê duyệt** và **KHÔNG được đưa vào resident retrieval**. Ngày chốt đối chiếu pháp lý: **`2026-12-31`**. Mọi mốc hiệu lực được ghi riêng theo từng văn bản gốc.

## Lịch sử phiên bản (Revision History)

| Phiên bản | Ngày cập nhật | Tóm tắt thay đổi | Trạng thái |
| :---: | :---: | :--- | :---: |
| `v1` | `2026-12-30` | Biên soạn nháp đầu tiên dựa trên `27/2023/QH15`, `17/VBHN-BXD`, `21/VBHN-BXD`. | `DRAFT` |
| `v2` | `2026-12-31` | Chuyển nguồn Luật Nhà ở ưu tiên sang **`79/VBHN-VPQH` (`SRC-HOUSING-LAW-79-2026`)**; bổ sung Điều 129–130 (bảo hành, bảo trì) và Quy chế Điều 31–39 (hợp đồng, nghiệm thu và giám sát bảo trì); thêm `reviewStatus: PENDING_REVIEW`, lưu ý mô hình 3 actor phần mềm vs BQT pháp lý, Ranh giới tri thức 6 nhóm và Bảng truy vết nguồn đầy đủ. | `DRAFT` / `PENDING_REVIEW` |
| `v3` | `2026-12-31` | Rà soát đối chiếu nguyên văn (`PUBLIC-KB-02A`): làm rõ chi tiết sở hữu/quản lý **chỗ để xe (`79/VBHN-VPQH` Điều 144 khoản 2 điểm a–c, khoản 3–4)**, chi tiết **`02 bộ hồ sơ sao y từ bản chính` trong `20 ngày` (`17/VBHN-BXD` Quy chế Điều 10 khoản 3)**, quỹ bảo trì nhà hỗn hợp/không bắt buộc BQT (`79/VBHN-VPQH` Điều 155 khoản 4–6) và phạm vi quyền BQT nhà một chủ sở hữu (`Điều 147 khoản 2`). | `DRAFT` / `PENDING_REVIEW` |

## 1. Mục đích, phạm vi và căn cứ pháp lý

Tài liệu giải thích nguyên tắc pháp luật về ranh giới sở hữu riêng – sở hữu chung, trách nhiệm bảo trì và quản lý kinh phí bảo trì nhà chung cư (đối chiếu [source-register.json](../sources/source-register.json)).

- **Phân biệt mô hình sở hữu:** Các quy định trọng tâm áp dụng trực tiếp cho **nhà chung cư có nhiều chủ sở hữu** *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 142, 146–148, 152–155)*. Đối với **nhà chung cư có một chủ sở hữu**, phạm vi quyền Ban quản trị hẹp hơn (*tài sản công*: thực hiện điểm d và điểm g khoản 1 Điều 147; *một chủ sở hữu khác*: thực hiện các điểm d, đ và g khoản 1 Điều 147) *(`79/VBHN-VPQH`, Điều 147 khoản 2; `SRC-VBHN-BXD-17-2026`, Quy chế Điều 41 khoản 2, Điều 42 khoản 3 vế 1)*. Tài liệu **không giả định** mô hình của tòa nhà mục tiêu (`MISSING_BUILDING_SOURCE`).

| Văn bản pháp luật | `sourceId` | Ngày hợp nhất | Hiệu lực pháp lý & trạng thái tại `2026-12-31` |
| :--- | :--- | :--- | :--- |
| **Văn bản hợp nhất `79/VBHN-VPQH`** *(Luật Nhà ở `27/2023/QH15` và đủ 7 luật sửa đổi)* | `SRC-HOUSING-LAW-79-2026` | `2026-03-26` (Công báo số `204`, `2026-04-10`) | **Nguồn hợp nhất ưu tiên hiện hành** *(gốc `27/2023/QH15` hiệu lực `2024-08-01` theo `43/2024/QH15`; hết hiệu lực `2027-06-30`)*. |
| **Văn bản hợp nhất `17/VBHN-BXD`** *(hợp nhất `05/2024`, `09/2025`, `32/2025`, `08/2026/TT-BXD`)* | `SRC-VBHN-BXD-17-2026` | `2026-03-24` | `REVIEW_REQUIRED` *(gốc `05/2024/TT-BXD` hiệu lực `2024-08-01`)*. |
| **Văn bản hợp nhất `21/VBHN-BXD`** *(hợp nhất `95/2024/NĐ-CP` và `54/2026/NĐ-CP`)* | `SRC-VBHN-BXD-21-2026` | `2026-03-30` | `REVIEW_REQUIRED` *(gốc `95/2024/NĐ-CP`: `2024-08-01`; `54/2026/NĐ-CP`: `2026-02-09`)*. Áp dụng cưỡng chế bàn giao kinh phí bảo trì (`Điều 87–91`). |

> **Ghi chú:** `54/2026/NĐ-CP` (`SRC-HOUSING-DECREE-54-2026`) đã được hợp nhất trong `21/VBHN-BXD` nên không trích dẫn trùng lặp. `132/VBHN-VPQH` (`SRC-HOUSING-LAW-132-2025`) và `27/2023/QH15` (`SRC-LAW-HOUSING-27-2023`) chỉ phục vụ đối chiếu lịch sử. Luật Nhà ở `56/2026/QH16` (`SRC-LAW-HOUSING-56-2026`, `FUTURE_EFFECTIVE` từ `2027-07-01`) và Luật `91/2025/QH15` (`SRC-PERSONAL-DATA-LAW-91-2025`, `INTERNAL_GOVERNANCE`) bị loại trừ khỏi nội dung hiện hành.

## 2. Nguyên tắc phân định sở hữu riêng, sở hữu chung và chỗ để xe

- **Phần sở hữu riêng** *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 142 khoản 1 điểm a–c)*: diện tích bên trong căn hộ (kể cả ban công, lô gia gắn liền); phần diện tích khác được công nhận sở hữu riêng; và hệ thống trang thiết bị sử dụng riêng gắn với căn hộ/phần sở hữu riêng.
- **Phần sở hữu chung** *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 142 khoản 2 điểm a–c)*: phần diện tích còn lại ngoài sở hữu riêng và nhà sinh hoạt cộng đồng; khung, cột, tường chịu lực, tường bao, tường ngăn giữa các căn hộ, sàn, mái, sân thượng, hành lang, cầu thang bộ, thang máy, đường thoát hiểm, lồng xả rác, hộp kỹ thuật và tường bao hộp kỹ thuật (nếu có); hệ thống cấp điện, cấp nước, cấp ga, thông tin liên lạc, thoát nước, bể phốt, thu lôi, PCCC dùng chung; và hạ tầng kỹ thuật bên ngoài kết nối với tòa nhà theo quy định.
- **Diện tích sử dụng căn hộ:** Tính theo **kích thước thông thủy** (gồm tường ngăn bên trong căn hộ và ban công/lô gia; trừ tường bao, tường phân chia căn hộ, sàn có cột, hộp kỹ thuật và tường bao hộp kỹ thuật bên trong căn hộ) *(`SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 5 khoản 1)*.
- **Chỗ để xe** *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 144 khoản 2 điểm a–c, khoản 3–4)*:
  - *Xe đạp, xe động cơ hai bánh, xe động cơ ba bánh, xe cho người khuyết tật:* thuộc **quyền sở hữu chung, quyền sử dụng chung** của các chủ sở hữu nhà chung cư *(điểm a)*.
  - *Chỗ để xe ô tô dành cho các chủ sở hữu:* người mua, thuê mua quyết định mua hoặc thuê (ghi trong hợp đồng mua bán/thuê mua hoặc hợp đồng riêng). Nếu không mua hoặc không thuê thì chỗ để xe ô tô thuộc quyền quản lý của chủ đầu tư; chủ đầu tư không được tính chi phí đầu tư xây dựng chỗ để xe ô tô vào giá bán/thuê mua căn hộ, phải công khai chi phí đầu tư và phải **ưu tiên cho chủ sở hữu nhà chung cư trước**, sau đó mới dành chỗ để xe công cộng *(điểm b)*.
  - *Bản vẽ mặt bằng để xe & giá trông giữ xe:* chủ đầu tư phải bàn giao bản vẽ mặt bằng khu vực để xe theo hồ sơ thiết kế được phê duyệt, phân định rõ chỗ để xe sở hữu chung, chỗ để xe ô tô và khu vực để xe công cộng *(điểm c)*. Giá dịch vụ trông giữ xe thực hiện theo pháp luật về giá *(khoản 3)*; quản lý vận hành chỗ để xe theo Quy chế *(khoản 4)*. Tài liệu **không** tự quy định phí gửi xe hay hạn mức chỗ đỗ của tòa nhà mục tiêu (`MISSING_BUILDING_SOURCE`).

## 3. Nguyên tắc quản lý, sử dụng phần sở hữu chung và hồ sơ tòa nhà

- **Quản lý phần sở hữu riêng và chung:** Chủ sở hữu tự quản lý phần sở hữu riêng theo đúng công năng thiết kế *(`SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 8)*. Đối với phần sở hữu chung của nhà để ở, các chủ sở hữu/người sử dụng cùng quản lý hoặc giao đơn vị quản lý vận hành thực hiện theo hợp đồng; đối với nhà hỗn hợp, cơ chế quản lý tùy thuộc việc phần sở hữu chung khu căn hộ và khu dịch vụ có phân chia riêng biệt được hay không *(`SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 9 khoản 1–3)*.
- **Hồ sơ nhà chung cư:** Chủ đầu tư phải lập hồ sơ nhà chung cư theo pháp luật xây dựng và bàn giao **`02 bộ hồ sơ sao y từ bản chính`** cho Ban quản trị (hoặc người đại diện quản lý đối với trường hợp không phải thành lập Ban quản trị) trong thời hạn **`20 ngày`** kể từ ngày có văn bản yêu cầu bàn giao *(gồm bản vẽ hoàn công, hồ sơ thiết bị, nghiệm thu xử lý nước thải, quy trình vận hành/bảo trì, chấp thuận nghiệm thu hoàn thành công trình và bản vẽ mặt bằng khu vực để xe)* *(`SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 10 khoản 2–3)*.

## 4. Bảo trì và kinh phí bảo trì: lập, bàn giao, sử dụng và giám sát

- **Phân biệt bảo hành và bảo trì:** Nghĩa vụ bảo hành nhà ở thuộc trách nhiệm bên bán/xây dựng trong thời hạn luật định *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 129)*; bảo trì nhà ở là việc duy tu, bảo dưỡng, sửa chữa định kỳ và đột xuất để giữ chất lượng và an toàn *(`79/VBHN-VPQH`, Điều 130; `SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 31–33)*.
- **Ký kết hợp đồng, thực hiện và giám sát bảo trì:** Ban quản trị/chủ sở hữu chỉ được thuê đơn vị, cá nhân có đủ điều kiện năng lực tương ứng; đơn vị bảo trì phải tuân thủ kế hoạch/quy trình bảo trì, bảo đảm an toàn cho cư dân và tổ chức nghiệm thu, thanh quyết toán có đủ hóa đơn, chứng từ *(`SRC-VBHN-BXD-17-2026`, `17/VBHN-BXD`, Quy chế Điều 31 khoản 6, Điều 35 khoản 1–4, Điều 38)*.
- **Nguồn lập kinh phí bảo trì (2% ban đầu):** Trong nhà chung cư có nhiều chủ sở hữu, **người mua, thuê mua** đóng **2%** giá trị căn hộ/phần diện tích (tính riêng với tiền mua/thuê mua) và **chủ đầu tư** đóng **2%** cho phần giữ lại/chưa bán tại thời điểm bàn giao *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 152 khoản 1–2; chuyển tiếp theo khoản 3–4)*. **Người thuê nhà không mặc định chịu khoản 2% này** nếu không có thỏa thuận dân sự hợp pháp *(`SRC-VBHN-BXD-17-2026`, Quy chế Điều 42 khoản 2)*.
- **Tài khoản quản lý tách biệt & bàn giao:** Chủ đầu tư phải mở tài khoản thanh toán riêng để thu kinh phí bảo trì, thông báo cho cơ quan quản lý nhà ở cấp tỉnh trong `05 ngày làm việc`, và không được trích dùng cho mục đích khác khi chưa bàn giao cho Ban quản trị *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 153 khoản 1 điểm a; `SRC-VBHN-BXD-17-2026`, Quy chế Điều 36, Điều 39)*.
- **Cưỡng chế bàn giao khi chậm/không bàn giao:** Cơ quan có thẩm quyền thực hiện trình tự cưỡng chế theo Điều 154 `79/VBHN-VPQH` (`SRC-HOUSING-LAW-79-2026`) và Điều 87–91 Nghị định hợp nhất tại `21/VBHN-BXD` (`SRC-VBHN-BXD-21-2026`).
- **Mục đích sử dụng bắt buộc, đóng bổ sung và trường hợp đặc thù:** Kinh phí bảo trì **chỉ được dùng để bảo trì, thay thế hạng mục, trang thiết bị thuộc phần sở hữu chung** (gồm xử lý nước thải ứ nghẹt, hút bể phốt định kỳ, cấy vi sinh hệ thống nước thải và hạng mục hợp pháp theo kế hoạch được Hội nghị thông qua). **Không được dùng kinh phí bảo trì cho chi phí quản lý vận hành hay mục đích khác.** Mọi khoản chi phải có hóa đơn, chứng từ và báo cáo Hội nghị nhà chung cư; khi hết quỹ, các chủ sở hữu đóng bổ sung theo kế hoạch hoặc phát sinh đột xuất *(`SRC-HOUSING-LAW-79-2026`, `79/VBHN-VPQH`, Điều 155 khoản 1–3; `SRC-VBHN-BXD-17-2026`, Quy chế Điều 34 khoản 1–4, Điều 37)*. Đối với *nhà chung cư hỗn hợp* tách biệt được khu căn hộ và khu kinh doanh dịch vụ, các bên thỏa thuận phân chia tỷ lệ quỹ bảo trì theo tỷ lệ diện tích sàn xây dựng để quản lý riêng *(Điều 155 khoản 4–5)*; đối với *nhà chung cư không bắt buộc thành lập BQT*, chủ sở hữu và người sử dụng thống nhất cử người đại diện quản lý tài khoản và sử dụng kinh phí bảo trì *(Điều 155 khoản 6)*.

## 5. Trách nhiệm của Chủ đầu tư, BQT và Đơn vị QLVH (phân biệt 3 actor phần mềm)

| Chủ thể theo pháp luật | Trách nhiệm pháp lý chính | Căn cứ (`79/VBHN-VPQH` & `17/VBHN-BXD`) |
| :--- | :--- | :--- |
| **Chủ đầu tư** | Thực hiện QLVH giai đoạn đầu (hoặc giới thiệu đơn vị đủ điều kiện); thu, giữ tài khoản riêng và bàn giao kinh phí bảo trì; chủ trì Hội nghị lần đầu; lập và bàn giao hồ sơ tòa nhà; bảo trì hạng mục sở hữu chung đã hết bảo hành khi chưa bàn giao quỹ. | `79/VBHN-VPQH`: Điều 152–153; `17/VBHN-BXD` Quy chế: Điều 10, Điều 40 |
| **Ban quản trị (BQT)** | Đăng ký con dấu, tài khoản hoạt động/tài khoản kinh phí bảo trì; tiếp nhận hồ sơ từ chủ đầu tư; yêu cầu hoặc kiến nghị cưỡng chế bàn giao quỹ; quản lý, ký hợp đồng bảo trì và giám sát chi tiêu quỹ đúng mục đích theo quyết định Hội nghị. | `79/VBHN-VPQH`: Điều 146–148; `17/VBHN-BXD` Quy chế: Điều 35–39 |
| **Đơn vị quản lý vận hành** | Thực hiện vận hành thang máy, bơm nước, máy phát, PCCC, bảo vệ, vệ sinh, thu gom rác, cây xanh... theo hợp đồng; thông báo thu nộp và tình huống khẩn cấp; báo cáo công khai hằng năm. Nhà chung cư thuộc diện phải có đơn vị QLVH theo Điều 149 khoản 1 (như có thang máy) thì không được thuê riêng lẻ từng dịch vụ. | `79/VBHN-VPQH`: Điều 149 khoản 1–2, Điều 150; `17/VBHN-BXD` Quy chế: Điều 7, Điều 43 |

> **Lưu ý về mô hình 3 actor của phần mềm:** Trong phần mềm Quản lý & Vận hành Chung cư này, chỉ có **3 actor tài khoản hoạt động** là **`ADMIN`**, **`STAFF`** (7 phòng ban) và **`RESIDENT`**. **Ban quản trị (`BQT`)** nêu trên là khái niệm **pháp lý quốc gia**, không phải vai trò tài khoản đang hoạt động trong phần mềm.

## 6. Ranh giới tri thức (6 nhóm tách bạch) và lưu ý chuyển tiếp

| Nhóm tri thức | Phạm vi áp dụng trong tài liệu này |
| :--- | :--- |
| **1. Quy định pháp luật quốc gia (`TRỰC_TIẾP_PHÁP_LUẬT`)** | Ranh giới sở hữu riêng/chung, chỗ để xe, bảo hành/bảo trì, kinh phí bảo trì 2%, cưỡng chế bàn giao và trách nhiệm các chủ thể theo `79/VBHN-VPQH`, `17/VBHN-BXD`, `21/VBHN-BXD`. |
| **2. Kiến thức giáo dục chung (`GIÁO_DỤC_CHUNG`)** | Giải thích ngắn gọn sự khác biệt giữa quỹ bảo trì (tài sản chung) và phí quản lý vận hành hàng tháng, cũng như giữa bảo hành và bảo trì. |
| **3. Thực hành khuyến nghị (`KHUYẾN_NGHỊ`)** | Cư dân nên lưu giữ hợp đồng mua bán/thuê và biên bản bàn giao căn hộ để đối chiếu diện tích thông thủy và danh mục sở hữu riêng khi cần. |
| **4. Chính sách / hồ sơ riêng tòa nhà (`CHÍNH_SÁCH_TÒA_NHÀ`)** | **Chưa có dữ liệu (`MISSING_BUILDING_SOURCE`):** số dư quỹ bảo trì hiện tại, số tài khoản ngân hàng, báo cáo quyết toán, kế hoạch bảo trì năm hiện hành, biểu phí vận hành, tỷ lệ phân bổ hoặc đơn giá chỗ đỗ xe. |
| **5. Quy trình nội bộ nhân sự (`INTERNAL_SOP` / `STAFF_ONLY`)** | Quy trình kế toán, duyệt phiếu chi/ngân sách và kiểm soát nội bộ của `ADMIN`/`STAFF` — không đưa vào tài liệu cư dân. |
| **6. Dữ liệu vận hành cá nhân của cư dân** | Hóa đơn, nghĩa vụ thanh toán và đăng ký phương tiện theo từng căn hộ — chỉ truy xuất qua API đã xác thực; quản trị nội bộ theo Luật `91/2025/QH15` (`SRC-PERSONAL-DATA-LAW-91-2025`, `INTERNAL_GOVERNANCE`), không đưa vào tri thức dùng chung. |

> **Cảnh báo văn bản chưa có hiệu lực (`FUTURE_EFFECTIVE`):** Luật Nhà ở `56/2026/QH16` (`SRC-LAW-HOUSING-56-2026`, ban hành `2026-11-21`, hiệu lực **`2027-07-01`**) **CHƯA có hiệu lực** tại ngày `2026-12-31`. Các nội dung chuyển tiếp (như hợp đồng chỗ để xe ô tô, kinh phí bảo trì chủ đầu tư, nhiệm kỳ BQT, nguồn thu sở hữu chung tại Điều 129 khoản 11) không được dùng như luật hiện hành trước `2027-07-01`.

## Bảng truy vết nguồn (Source Traceability Table)

| Mục / Đoạn | Phân loại nguồn | `Source ID` & Văn bản | Điều / Khoản / Điểm | Trạng thái hiệu lực tại `2026-12-31` | Ghi chú kiểm duyệt |
| :--- | :--- | :--- | :--- | :--- | :--- |
| S1 (Mục 1) | `TRỰC_TIẾP_PHÁP_LUẬT` | `SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`); `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`); `SRC-VBHN-BXD-21-2026` (`21/VBHN-BXD`) | `79/VBHN-VPQH`: Điều 142, 146–148 (gồm 147 khoản 2), 152–155; `17/VBHN-BXD` Quy chế: Điều 41 khoản 2, Điều 42 khoản 3 | Hiện hành *(gốc `2024-08-01`; `79/VBHN-VPQH` hết hiệu lực `2027-06-30`)* | Đã làm rõ điểm d, đ, g cho nhà 1 chủ sở hữu |
| S2 (Mục 2) | `TRỰC_TIẾP_PHÁP_LUẬT` | `SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`); `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`) | `79/VBHN-VPQH`: Điều 142 khoản 1–2, Điều 144 khoản 2 (a–c), khoản 3–4; `17/VBHN-BXD` Quy chế: Điều 5 khoản 1 | Đang có hiệu lực | Đã làm rõ xe 2 bánh/chung vs ô tô/hợp đồng |
| S3 (Mục 3) | `TRỰC_TIẾP_PHÁP_LUẬT` | `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`) | Quy chế Điều 8, Điều 9 khoản 1–3, Điều 10 khoản 2–3 (`20 ngày`, `02 bộ sao y`) | Đang có hiệu lực | `MISSING_BUILDING_SOURCE` về mô hình hỗn hợp |
| S4 (Mục 4) | `TRỰC_TIẾP_PHÁP_LUẬT` | `SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`); `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`); `SRC-VBHN-BXD-21-2026` (`21/VBHN-BXD`) | `79/VBHN-VPQH`: Điều 129–130, 152 (1–4), 153 (1.a), 154, 155 (1–6); `17/VBHN-BXD` Quy chế: Điều 31 (6), 32–39, 42 (2); `21/VBHN-BXD`: Điều 87–91 | Đang có hiệu lực *(`54/2026/NĐ-CP` đã hợp nhất trong `21/VBHN-BXD`)* | Bổ sung nhà hỗn hợp & không bắt buộc BQT (`155.4–6`) |
| S5 (Mục 5) | `TRỰC_TIẾP_PHÁP_LUẬT` | `SRC-HOUSING-LAW-79-2026` (`79/VBHN-VPQH`); `SRC-VBHN-BXD-17-2026` (`17/VBHN-BXD`) | `79/VBHN-VPQH`: Điều 146–150, 152–153; `17/VBHN-BXD` Quy chế: Điều 7, 10, 35–40, 43 | Đang có hiệu lực | BQT là thiết chế pháp lý |
| S5-App (Lưu ý 3 actor) | `HƯỚNG_DẪN_ỨNG_DỤNG` | Mã nguồn sản phẩm (commit `301173a`, `0` diff ứng dụng từ `f47e163`) | Mô hình `ADMIN` / `STAFF` (7 phòng ban) / `RESIDENT` | Hiện hành trên phần mềm | Tách biệt với pháp luật |
| S6 (Mục 6) | `GIÁO_DỤC_CHUNG` | Không áp dụng (ranh giới 6 nhóm & khuyến nghị chung) | — | Thông tin phân loại & khuyến nghị | Loại trừ `56/2026/QH16`, `91/2025/QH15` |
