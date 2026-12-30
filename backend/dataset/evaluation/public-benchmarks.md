# Chính sách & Đánh giá Public Datasets cho Benchmark RAG

> **Trạng thái Phase 1:** **Không tải về và không tích hợp** bất kỳ public dataset nào vào repository.
> **Quy tắc bắt buộc:** Public datasets bên ngoài **TUYỆT ĐỐI KHÔNG** được dùng làm **Knowledge Corpus chính thức** của tòa nhà chung cư. Nếu được phê duyệt sử dụng trong tương lai, chúng chỉ được chạy ngoài kho nguồn (local cache / eval artifact riêng) phục vụ đo lường mô hình embedding, reranker, phương pháp trích dẫn hoặc khả năng từ chối (abstention).

---

## 1. Bảng ghi nhận kết quả kiểm toán nguồn gốc & giấy phép

| Public Dataset | Nguồn / Tham chiếu kiểm tra | Trạng thái giấy phép (License) | Vai trò có thể cân nhắc (ngoài Corpus) | Quyết định Phase 1 |
| :--- | :--- | :--- | :--- | :---: |
| **ViAdminRAG** | Chưa tìm thấy nguồn công khai được lập chỉ mục chính xác dưới tên `ViAdminRAG` trên Hugging Face / tài liệu NLP tiếng Việt. | **Chưa xác minh nguồn gốc & license.** | Không áp dụng cho tới khi có URL nguồn chính thức. | **HOLD** — không tải, không sử dụng cho tới khi xác minh đúng nguồn và license. |
| **Vietnamese Legal QA RAG** | Hugging Face: `NamSyntax/Vietnamese-Legal-QA-RAG` (gắn với repo `vietnamese-rag-system`). | Repo code liên quan khai báo Apache-2.0, nhưng **cần xác minh dataset-specific license** trực tiếp trên dataset card Hugging Face trước khi tái sử dụng. | Tham khảo cấu trúc grounding/trích dẫn văn bản quy phạm và đánh giá abstention tiếng Việt. | **VERIFY LICENSE FIRST** — chưa tải/chưa tích hợp. |
| **VN Enterprise RAG Bench 300** | Hugging Face: `daudaudinang/vn-enterprise-rag-bench300`. | **Cần xác minh license** trực tiếp trên trang dataset card Hugging Face trước khi dùng làm benchmark. | Tham khảo phương pháp thiết kế benchmark doanh nghiệp tiếng Việt (~300 mục) và đo Recall@k/MRR/Faithfulness. | **VERIFY LICENSE FIRST** — chưa tải/chưa tích hợp. |
| **Vietnamese_RAG** | Hugging Face: `sailor2/Vietnamese_RAG` (ZD AI lab). | Metadata công bố Apache-2.0, tuy nhiên dataset là tập hợp thành từ nhiều nguồn con (Expert QA dịch GPT-4, RAG ViQuAD từ UIT-ViQuAD2.0, Legal RAG, BKAI_RAG) — **cần xác minh dataset card và license cấp từng tập con (component-level licensing)** trước khi tái sử dụng. | Benchmark tiếng Việt cho chọn model embedding/reranker và kiểm thử câu hỏi không trả lời được (unanswerable). | **VERIFY CARD & COMPONENT LICENSES FIRST** — chưa tải/chưa tích hợp. |

---

## 2. Điều kiện trước khi phê duyệt sử dụng bất kỳ public dataset nào (Phase 2+)

1. Xác minh trực tiếp URL gốc, commit/revision cố định và điều khoản giấy phép (bao gồm quyền dùng thương mại/nội bộ và nghĩa vụ ghi nguồn).
2. Xác minh giấy phép của từng tập con (component datasets) nếu là dataset tổng hợp.
3. Không commit raw dataset dung lượng lớn vào Git repository này; lưu riêng ở cache/artifact đánh giá.
4. Không trộn câu hỏi hay ngữ liệu công khai vào bảng `BuildingDocument` hoặc vector index sản phẩm phục vụ cư dân.
5. Ghi nhận rõ nguồn, revision, hash kiểm tra và kết quả benchmark trong báo cáo đánh giá.
