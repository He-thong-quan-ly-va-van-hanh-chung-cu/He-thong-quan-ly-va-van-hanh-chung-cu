# DESIGN SYSTEM — APARTMENT WEB PORTAL (PHASE 3)

Tài liệu chuẩn hóa hệ thống thiết kế giao diện dùng chung cho **3 actor chính thức** (`ADMIN`, `STAFF` theo phòng ban, `RESIDENT`) cùng theme tương thích hồi quy cho vai trò legacy `BQT` trên Unified Web Portal.

---

## 1. Design Tokens & CSS Variables (`web/src/index.css`)

### Surface, Border & Typography Tokens
| Token | Giá trị | Mục đích |
| :--- | :--- | :--- |
| `--bg-canvas` | `#f8fafc` | Nền toàn trang |
| `--bg-surface` | `#ffffff` | Nền Card, Header, Modal |
| `--bg-subtle` | `#f1f5f9` | Nền badge trung tính, vùng phụ |
| `--border-color` | `#e2e8f0` | Viền card, bảng, ô nhập |
| `--text-primary` | `#0f172a` | Tiêu đề, nội dung chính, số liệu |
| `--text-secondary` | `#475569` | Mô tả phụ, nhãn form |
| `--text-muted` | `#64748b` | Metadata, placeholder |

Font chữ chính: **`Be Vietnam Pro`** (hỗ trợ đầy đủ dấu tiếng Việt), kết hợp `tabular-nums` cho mọi con số tài chính, mã phiếu, số điện thoại và bộ đếm.

### Semantic Status Colors (giữ cố định, KHÔNG đổi theo actor)
| Trạng thái | Biến CSS | Tailwind |
| :--- | :--- | :--- |
| Success | `--color-success: #059669` | `emerald` |
| Warning | `--color-warning: #d97706` | `amber` |
| Danger / Error | `--color-danger: #e11d48` | `rose` |
| Information | `--color-info: #2563eb` | `blue` |

---

## 2. Role-Based Visual Identity (`web/src/constants/theme.ts`)

`AppLayout` gắn `data-actor-theme="admin | staff | resident | bqt"` lên container gốc. Màu vai trò **chỉ mang tính nhận diện giao diện**, tuyệt đối **không** thay thế phân quyền Backend RBAC.

| Actor | Accent | Scope CSS | `--actor-accent` | Ý nghĩa trực quan |
| :--- | :--- | :--- | :--- | :--- |
| **`ADMIN`** | `blue` (Navy / Deep Blue) | `[data-actor-theme='admin']` | `#1d4ed8` | Quản trị hệ thống, nhân sự, phân quyền |
| **`STAFF`** | `teal` (Teal / Operational) | `[data-actor-theme='staff']` | `#0d9488` | Điều hành vận hành (`TECHNICAL` dùng nhánh `emerald` bảo trì) |
| **`RESIDENT`** | `sky` (Bright Blue / Cyan) | `[data-actor-theme='resident']` | `#0284c7` | Cổng cư dân thân thiện, mobile-first |
| **`BQT`** | `violet` (Violet / Indigo) | `[data-actor-theme='bqt']` | `#7c3aed` | Ban quản trị giám sát độc lập, phê duyệt chi |

BQT sử dụng nhận diện **violet** nhất quán trên: đường nhấn topbar/sidebar, nút chuyển đổi `DEMO MODE`, nút `Mở Trung tâm báo cáo`, nút `Phê duyệt`, tab hàng đợi (`Tabs accent="violet"`), biểu đồ dòng tiền, và trang `ReportsCenterPage` khi đang ở vai trò `BQT`.

---

## 3. Thư Viện Component Dùng Chung (`web/src/components/common/`)

Tất cả được export qua `web/src/components/common/index.ts`:

- **Bố cục & Tiêu đề:** `PageHeader`, `FeatureHeader`, `Breadcrumbs`, `PageToolbar`, `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`).
- **Số liệu & Biểu đồ:** `StatCard`, `MetricCard`, `ChartContainer`, `HorizontalBarChart` (`style={{ width: '${pct}%' }}` là inline style động hợp lệ duy nhất).
- **Bảng & Tìm kiếm:** `DataTable`, `SearchFilterBar`, `SearchInput`, `DateRangePicker`, `Pagination` (`<nav aria-label="Phân trang">`).
- **Nút & Trạng thái:** `Button` (`primary`, `secondary`, `success`, `danger`, `violet`, `outline`, `ghost`), `Badge` (hỗ trợ `teal`, `violet`, `sky`, ...), `StatusBadge`, `PriorityBadge`, `AlertBanner`, `EmptyState`, `ErrorState`, `LoadingSpinner`.
- **Hộp thoại & Điều hướng tab:**
  - `Modal`: Portal, `useId()` cho `aria-labelledby`/`aria-describedby`, bẫy focus (`Tab`/`Shift+Tab`), đóng bằng `Escape` theo stack modal lồng nhau, khôi phục focus khi đóng.
  - `ConfirmDialog`: Xác nhận hành động nhạy cảm/nguy hiểm.
  - `ActionPromptModal`: Thay thế toàn bộ `window.prompt()`, hỗ trợ 1 hoặc 2 trường nhập, validate inline với `aria-invalid` + `aria-describedby` + `role="alert"`.
  - `ResponsiveDrawer`: Ngăn kéo phụ responsive có khóa cuộn nền, `Escape` và khôi phục focus.
  - `Tabs`: Chuẩn `role="tablist"` / `role="tab"`, hỗ trợ phím `ArrowLeft`/`ArrowRight`, cuộn ngang an toàn trên mobile và accent theo actor.
- **Media:** `SecureMediaViewer`, `ImageLightbox` (đã chuyển toàn bộ CSS tĩnh sang Tailwind; chỉ giữ `maxHeight` động).

---

## 4. Inline Style & Native Dialog Policy

- **0** lời gọi `window.prompt()`, `window.confirm()`, `window.alert()` trong `web/src`.
- Chỉ cho phép `style={{...}}` cho giá trị runtime động (ví dụ phần trăm thanh tiến độ, chiều rộng cột biểu đồ `HorizontalBarChart`, hoặc prop `maxHeight` của `SecureMediaViewer`).

---

## 5. Responsive & Mobile Touch Targets

- Mọi nút thao tác chính (`Button` cỡ `md`/`lg`), nút mở/đóng menu mobile, chuông thông báo, nút cài đặt, nút đăng xuất sidebar và Resident bottom nav có vùng chạm tối thiểu **`>= 44×44px`**.
- `Button` cỡ `sm`, `Tabs`, `SearchFilterBar`, `Pagination` nâng `min-h-[40px]`–`min-h-[44px]` trên mobile để dễ bấm bằng ngón tay.
- Mọi bảng tài chính/duyệt chi đều nằm trong khung `overflow-x-auto` để không gây tràn ngang toàn trang tại `360px`, `390px`, `430px`, `768px`, `1366px`, `1440px`.

---

## 6. Accessibility (WCAG 2.2 AA)

- Skip link `#main-content` trong `AppLayout`.
- `:focus-visible` rõ nét theo màu accent của từng actor.
- `@media (prefers-reduced-motion: reduce)` vô hiệu hóa animation không cần thiết.
- Không chỉ dùng màu sắc để biểu thị trạng thái (luôn kèm nhãn chữ/icon).
- Đóng Mobile Sidebar drawer bằng phím `Escape`.

---

## 7. Quy Ước Demo Mode UI

- Thanh **`DEMO MODE`** chỉ xuất hiện khi dev server bật cờ tường minh (`VITE_ENABLE_DEMO_MODE=true` + Backend `ENABLE_DEMO_MODE=true`).
- Bản build Production luôn khóa **Fail-Closed** về Real Login (không chứa `/api/auth/demo` hay `DEMO_BYPASS`).
- Thanh chuyển đổi hiển thị đúng 4 actor (`Quản trị`, `Ban quản lý`, `Cư dân`, `Ban quản trị`) với chấm trạng thái sẵn sàng và nút **`Thoát DEMO`**.
