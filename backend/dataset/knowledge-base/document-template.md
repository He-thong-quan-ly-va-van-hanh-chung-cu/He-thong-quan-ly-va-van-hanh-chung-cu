---
isTemplate: true
doNotIndex: true
docId: "[PLACEHOLDER: KB-CAT-001]"
title: "[PLACEHOLDER: Tiêu đề tài liệu 2–200 ký tự]"
category: "[PLACEHOLDER: regulations | fees-billing | parking-visitors | repairs-maintenance | fire-safety-emergency | facilities | app-guide]"
buildingDocumentCategory: "[PLACEHOLDER: REGULATIONS | UTILITY_GUIDE | VEHICLE_PROCESS | MOVE_IN_OUT | FIRE_SAFETY | RESIDENT_INFO | OTHER]"
version: 1
effectiveFrom: null
effectiveTo: null
visibility: "RESIDENTS"
status: "DRAFT"
sourceAuthority: "[PLACEHOLDER: Đơn vị ban hành có thẩm quyền]"
sourceReference: "[PLACEHOLDER: Số hiệu văn bản / nguồn gốc đã xác minh]"
approvedBy: null
lastReviewedAt: null
sections:
  - sectionId: "SEC-01"
    heading: "[PLACEHOLDER: Tên mục 1]"
    summary: "[PLACEHOLDER: Tóm tắt ngắn gọn phạm vi nội dung mục 1]"
  - sectionId: "SEC-02"
    heading: "[PLACEHOLDER: Tên mục 2]"
    summary: "[PLACEHOLDER: Tóm tắt ngắn gọn phạm vi nội dung mục 2]"
---

> **CẢNH BÁO MẪU (TEMPLATE ONLY — DO NOT INDEX):**
> Đây chỉ là biểu mẫu biên soạn tài liệu tri thức cho Phase 1. Không đưa file này vào vector index, không nạp vào `BuildingDocument` khi còn `[PLACEHOLDER]`, và không tự ý điền số liệu phí, quy định, số điện thoại khẩn cấp hay tiện ích chưa được đơn vị vận hành xác nhận.

## 1. Mục đích và phạm vi áp dụng

[PLACEHOLDER: Nêu rõ đối tượng áp dụng (ví dụ: cư dân đang sinh sống tại tòa nhà) và phạm vi vấn đề tài liệu này giải đáp.]

## 2. [PLACEHOLDER: Tên mục 1 — khớp `sections[0].heading`]

[PLACEHOLDER: Trình bày quy định/quy trình chính thức đã được phê duyệt. Sử dụng câu văn rõ ràng, tránh mốc thời gian tương đối như "hôm nay", "tuần sau", "đêm nay".]

## 3. [PLACEHOLDER: Tên mục 2 — khớp `sections[1].heading`]

[PLACEHOLDER: Trình bày các bước thực hiện, hồ sơ cần chuẩn bị hoặc điều kiện áp dụng nếu có.]

## 4. Ngoại lệ và kênh hỗ trợ chính thức

- **Trường hợp ngoài phạm vi:** [PLACEHOLDER: Chỉ rõ trường hợp nào cần liên hệ trực tiếp bộ phận phụ trách.]
- **Kênh liên hệ đã xác minh:** [PLACEHOLDER: Không tự điền số điện thoại/email giả.]

## 5. Checklist trước khi import sang `BuildingDocument`

- [ ] Đã xóa toàn bộ `[PLACEHOLDER]` và đặt `isTemplate: false`, `doNotIndex: false`.
- [ ] `title` dài `2..200` ký tự, `content` `<= 100.000` ký tự (`documents.validator.ts`).
- [ ] `buildingDocumentCategory` khớp enum `DocumentCategory` trong `schema.prisma` (không dùng `INTERNAL_SOP` cho tài liệu cư dân).
- [ ] `visibility = RESIDENTS`, `status = PUBLISHED` chỉ được đặt sau khi đã có phê duyệt ghi nhận tại `approvedBy`.
- [ ] `effectiveFrom` / `effectiveTo` dùng chuẩn ISO 8601 UTC (`effectiveTo >= effectiveFrom` nếu có).
- [ ] Đã kiểm tra không chứa thông tin cá nhân (PII), số tài khoản nội bộ chưa công bố hoặc dữ liệu vận hành nhạy cảm.
