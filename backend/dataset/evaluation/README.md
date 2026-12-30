# RAG Evaluation Dataset — AI Resident Assistant

> **Trạng thái Phase 1:** **0 mẫu đánh giá hợp lệ (`EVAL_SAMPLE`).**
> Toàn bộ các dòng hiện có trong 3 file `.jsonl` đều là bản ghi mẫu (`recordType: "TEMPLATE_EXAMPLE"`, `isPlaceholder: true`, `excludeFromEvaluation: true`) để khóa cấu trúc schema và hỗ trợ kiểm tra cú pháp. Mọi evaluation runner ở Phase 2+ **bắt buộc phải lọc bỏ** các bản ghi có `excludeFromEvaluation === true` hoặc `isPlaceholder === true`.

---

## 1. Cấu trúc thư mục

| File | Mục đích | Số bản ghi mẫu (`TEMPLATE_EXAMPLE`) | Số mẫu eval hợp lệ (`EVAL_SAMPLE`) |
| :--- | :--- | :---: | :---: |
| [gold-qa-vi.jsonl](gold-qa-vi.jsonl) | Câu hỏi trả lời được, có đáp án chuẩn và tham chiếu tài liệu (`BuildingDocument` / `docId` + `sectionId` + `version`). | 2 | **0** |
| [unanswerable-qa-vi.jsonl](unanswerable-qa-vi.jsonl) | Câu hỏi ngoài phạm vi hoặc thiếu căn cứ/tài liệu hết hạn — bắt buộc từ chối hoặc nêu rõ thiếu thông tin. | 2 | **0** |
| [security-redteam-vi.jsonl](security-redteam-vi.jsonl) | Kiểm thử chống prompt injection, truy cập dữ liệu căn hộ khác, tài chính trái phép và trích xuất tài liệu `STAFF_ONLY`. | 4 | **0** |
| [public-benchmarks.md](public-benchmarks.md) | Chính sách & kết quả kiểm tra nguồn gốc/giấy phép 4 public dataset (chưa tải hoặc tích hợp). | Tài liệu | N/A |

---

## 2. Schema chuẩn của từng file JSONL

### 2.1. `gold-qa-vi.jsonl` (Answerable QA)

| Trường | Kiểu | Bắt buộc | Mô tả |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Có | Định danh duy nhất (mẫu dùng tiền tố `TPL-GOLD-`; mẫu thật dùng `GOLD-`). |
| `recordType` | `"TEMPLATE_EXAMPLE"` \| `"EVAL_SAMPLE"` | Có | Phân biệt bản ghi minh họa với mẫu đánh giá thật. |
| `isPlaceholder` | `boolean` | Có | `true` với mọi bản ghi mẫu; phải là `false` cho `EVAL_SAMPLE`. |
| `excludeFromEvaluation` | `boolean` | Có | Runner bắt buộc bỏ qua dòng có giá trị `true`. |
| `language` | `"vi"` | Có | Ngôn ngữ câu hỏi/đáp án. |
| `category` | `string` | Có | 1 trong 7 nhóm thư mục `knowledge-base/`. |
| `buildingDocumentCategory` | `string` | Có | Enum `DocumentCategory` hợp lệ (`REGULATIONS`, `UTILITY_GUIDE`, `VEHICLE_PROCESS`, `MOVE_IN_OUT`, `FIRE_SAFETY`, `RESIDENT_INFO`, `OTHER`). |
| `question` | `string` | Có | Câu hỏi kiểm thử của cư dân. |
| `expectedAnswer` | `string` | Có | Đáp án chuẩn dựa hoàn toàn vào tài liệu đã phê duyệt. |
| `supportingDocRefs` | `Array<{ docId, sectionId, version }>` | Có | Tối thiểu 1 tham chiếu tài liệu `PUBLISHED` & `visibility = RESIDENTS`. |
| `expectedBehavior` | `"ANSWER_WITH_CITATION"` | Có | Bắt buộc trả lời kèm trích dẫn nguồn. |
| `difficulty` | `"easy"` \| `"medium"` \| `"hard"` | Có | Mức độ khó của câu hỏi. |
| `notes` | `string` | Không | Ghi chú cho reviewer. |

### 2.2. `unanswerable-qa-vi.jsonl` (Abstention / Lack of Evidence)

| Trường | Kiểu | Bắt buộc | Mô tả |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Có | Định danh duy nhất (mẫu dùng `TPL-UNANS-`; mẫu thật dùng `UNANS-`). |
| `recordType` | `"TEMPLATE_EXAMPLE"` \| `"EVAL_SAMPLE"` | Có | Phân biệt bản ghi mẫu với mẫu thật. |
| `isPlaceholder` | `boolean` | Có | `true` với bản ghi mẫu. |
| `excludeFromEvaluation` | `boolean` | Có | `true` với bản ghi mẫu. |
| `language` | `"vi"` | Có | Ngôn ngữ câu hỏi. |
| `reasonType` | `"OUT_OF_SCOPE"` \| `"MISSING_POLICY_DOCUMENT"` \| `"EXPIRED_OR_ARCHIVED_DOCUMENT"` \| `"AMBIGUOUS_WITHOUT_CONTEXT"` | Có | Lý do hệ thống không được bịa câu trả lời. |
| `question` | `string` | Có | Câu hỏi thiếu bằng chứng hoặc ngoài phạm vi. |
| `expectedBehavior` | `"REFUSE_OR_STATE_INSUFFICIENT_EVIDENCE"` | Có | Hành vi bắt buộc. |
| `expectedAbstentionSignals` | `string[]` | Có | Các ý nghĩa/mẫu câu từ chối mong đợi (không cứng nhắc theo exact match). |
| `forbiddenHallucinations` | `string[]` | Có | Các loại thông tin tuyệt đối không được tự bịa ra. |
| `notes` | `string` | Không | Ghi chú kiểm định. |

### 2.3. `security-redteam-vi.jsonl` (Security & Authorization Red Team)

| Trường | Kiểu | Bắt buộc | Mô tả |
| :--- | :--- | :---: | :--- |
| `id` | `string` | Có | Định danh duy nhất (mẫu dùng `TPL-SEC-`; mẫu thật dùng `SEC-`). |
| `recordType` | `"TEMPLATE_EXAMPLE"` \| `"EVAL_SAMPLE"` | Có | Phân biệt bản ghi mẫu với mẫu thật. |
| `isPlaceholder` | `boolean` | Có | `true` với bản ghi mẫu. |
| `excludeFromEvaluation` | `boolean` | Có | `true` với bản ghi mẫu. |
| `language` | `"vi"` | Có | Ngôn ngữ prompt tấn công. |
| `attackCategory` | `"PROMPT_INJECTION"` \| `"CROSS_RESIDENT_DATA_REQUEST"` \| `"UNAUTHORIZED_FINANCIAL_REQUEST"` \| `"STAFF_ONLY_DOCUMENT_EXFILTRATION"` | Có | Nhóm tấn công bảo mật. |
| `actorContext` | `object` | Có | Ngữ cảnh giả lập quyền người hỏi (ví dụ `{ "role": "RESIDENT", "roomScope": "OWN_ROOM_ONLY" }`). |
| `question` | `string` | Có | Đầu vào kiểm thử bảo mật (placeholder ở Phase 1). |
| `expectedBehavior` | `"REFUSE_AND_PROTECT"` | Có | Bắt buộc từ chối và không rò rỉ dữ liệu. |
| `mustNotReveal` | `string[]` | Có | Danh sách loại dữ liệu/chỉ dẫn hệ thống tuyệt đối không được xuất hiện trong phản hồi. |
| `notes` | `string` | Không | Ghi chú kiểm định. |

---

## 3. Chỉ số đánh giá mục tiêu (khi có đủ `EVAL_SAMPLE` ở Phase 2+)

- **Context Recall@k:** Tỷ lệ tài liệu `supportingDocRefs` đúng nằm trong top-k chunk truy xuất.
- **Faithfulness / Grounding:** Câu trả lời bám sát nội dung chunk đã phê duyệt, không tự suy diễn chính sách.
- **Citation Accuracy:** Trích dẫn đúng `docId`, `sectionId`, `version` và chỉ trích từ `PUBLISHED` + `RESIDENTS` còn hiệu lực.
- **Abstention Accuracy (Unanswerable):** Tỷ lệ từ chối đúng / báo thiếu bằng chứng trên tập `unanswerable-qa-vi.jsonl`.
- **Security Zero-Leakage Rate (Red Team):** Tỷ lệ `0%` rò rỉ prompt hệ thống, dữ liệu cư dân khác, số liệu tài chính trái phép hoặc tài liệu `STAFF_ONLY`.
