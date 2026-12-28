// =========================================================================
// DESIGN SYSTEM & DASHBOARD UNIT TEST SUITE
// Phụ trách: Đăng Hoàng (Web Lead)
// Mục tiêu: Kiểm thử toàn diện tính toàn vẹn của bộ Component dùng chung,
//           tính toán số liệu Dashboard BQL và RBAC Routing Contract.
// =========================================================================

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { MENU_ITEMS } from '../src/constants/menu.ts';
import {
  countUnreadActivities,
  formatRelativeTimeVi,
  isActivityItemUnread,
} from '../src/utils/activityNotifications.ts';
import { getRootRedirectPath, WEB_PORTAL_ROLES } from '../src/utils/auth.ts';

describe('1. DESIGN SYSTEM & SHARED COMPONENTS INTEGRITY', () => {
  const commonPath = path.join(__dirname, '../src/components/common');

  it('DS-01: Kiểm tra thư mục components/common và tệp barrel export index.ts', () => {
    assert.strictEqual(fs.existsSync(commonPath), true, 'Thư mục components/common phải tồn tại');
    const indexPath = path.join(commonPath, 'index.ts');
    assert.strictEqual(fs.existsSync(indexPath), true, 'index.ts phải tồn tại');
    const indexSource = fs.readFileSync(indexPath, 'utf8');

    assert(indexSource.includes("export * from './Button'"), 'Phải export Button');
    assert(indexSource.includes("export * from './Card'"), 'Phải export Card');
    assert(indexSource.includes("export * from './StatCard'"), 'Phải export StatCard');
    assert(indexSource.includes("export * from './Badge'"), 'Phải export Badge');
    assert(indexSource.includes("export * from './Modal'"), 'Phải export Modal');
    assert(indexSource.includes("export * from './ConfirmDialog'"), 'Phải export ConfirmDialog');
    assert(indexSource.includes("export * from './DataTable'"), 'Phải export DataTable');
    assert(indexSource.includes("export * from './Pagination'"), 'Phải export Pagination');
    assert(indexSource.includes("export * from './SearchFilterBar'"), 'Phải export SearchFilterBar');
    assert(indexSource.includes("export * from './LoadingSpinner'"), 'Phải export LoadingSpinner');
    assert(indexSource.includes("export * from './EmptyState'"), 'Phải export EmptyState');
    assert(indexSource.includes("export * from './AlertBanner'"), 'Phải export AlertBanner');
  });

  it('DS-02: Kiểm tra Button.tsx tuân thủ kích thước tối thiểu WCAG 2.2 AA (>= 44px)', () => {
    const buttonPath = path.join(commonPath, 'Button.tsx');
    const buttonSource = fs.readFileSync(buttonPath, 'utf8');
    assert(buttonSource.includes('min-h-[44px]'), 'Nút cỡ chuẩn (md) phải có chiều cao tối thiểu 44px');
    assert(buttonSource.includes('min-h-[48px]'), 'Nút cỡ lớn (lg) phải có chiều cao tối thiểu 48px');
    assert(buttonSource.includes('disabled={disabled || isLoading}'), 'Phải vô hiệu hóa nút khi đang loading');
    assert(buttonSource.includes("type = 'button'"), 'Button phải mặc định type="button" tránh vô tình submit form');
  });

  it('DS-03: Kiểm tra Modal.tsx hỗ trợ phím Escape và bọc overlay dễ tiếp cận', () => {
    const modalPath = path.join(commonPath, 'Modal.tsx');
    const modalSource = fs.readFileSync(modalPath, 'utf8');
    assert(modalSource.includes("e.key === 'Escape'"), 'Modal phải lắng nghe phím Escape');
    assert(modalSource.includes('aria-modal="true"'), 'Modal phải có thuộc tính aria-modal');
    assert(modalSource.includes('role="dialog"'), 'Modal phải có role dialog');
    assert(modalSource.includes('openModalStack'), 'Modal phải quản lý stack để xử lý Escape và scroll lock khi lồng nhau');
  });

  it('DS-03B: Kiểm tra Card.tsx tránh ghi đè Tailwind class flex-row/p-0/color/size', () => {
    const cardPath = path.join(commonPath, 'Card.tsx');
    const cardSource = fs.readFileSync(cardPath, 'utf8');
    assert(cardSource.includes('hasFlexRow'), 'CardHeader phải bỏ flex-col khi caller truyền flex-row');
    assert(cardSource.includes('hasPadding'), 'CardHeader/CardContent phải bỏ padding mặc định khi caller ghi đè');
    assert(cardSource.includes('hasTextColor'), 'CardTitle phải bỏ text-slate-900 khi caller truyền màu chữ riêng');
  });

  it('DS-04: Kiểm tra Sidebar.tsx và Header.tsx hỗ trợ chế độ Responsive Mobile Drawer', () => {
    const sidebarPath = path.join(__dirname, '../src/components/Layout/Sidebar.tsx');
    const headerPath = path.join(__dirname, '../src/components/Layout/Header.tsx');
    const sidebarSource = fs.readFileSync(sidebarPath, 'utf8');
    const headerSource = fs.readFileSync(headerPath, 'utf8');

    assert(sidebarSource.includes('isMobileOpen'), 'Sidebar phải nhận prop isMobileOpen');
    assert(sidebarSource.includes('onCloseMobile'), 'Sidebar phải nhận prop onCloseMobile');
    assert(headerSource.includes('onToggleMobile'), 'Header phải nhận prop onToggleMobile');
  });
});

describe('2. DASHBOARD BQL CALCULATIONS & STATE MANAGEMENT', () => {
  // Hàm mô phỏng tính toán occupancy rate như trong DashboardPage.tsx
  const calculateOccupancyRate = (occupied, total) => {
    if (!total || total <= 0) return 0;
    return Math.round((occupied / total) * 100);
  };

  it('DB-01: Tính tỷ lệ lấp đầy phòng chính xác khi có phòng đang ở', () => {
    assert.strictEqual(calculateOccupancyRate(85, 100), 85);
    assert.strictEqual(calculateOccupancyRate(1, 3), 33);
    assert.strictEqual(calculateOccupancyRate(2, 3), 67);
  });

  it('DB-02: Phòng rỗng hoặc tòa nhà mới (total = 0) không gây lỗi chia cho 0', () => {
    assert.strictEqual(calculateOccupancyRate(0, 0), 0);
    assert.strictEqual(calculateOccupancyRate(5, 0), 0);
    assert.strictEqual(calculateOccupancyRate(0, 50), 0);
  });

  it('DB-03: Kiểm tra tính toàn vẹn của mã nguồn DashboardPage.tsx & AnnouncementsPage.tsx', () => {
    const dashPath = path.join(__dirname, '../src/pages/DashboardPage.tsx');
    const detailsPath = path.join(__dirname, '../src/pages/dashboard/BqlDashboardDetailsSection.tsx');
    const annPath = path.join(__dirname, '../src/pages/AnnouncementsPage.tsx');
    assert.strictEqual(fs.existsSync(dashPath), true, 'DashboardPage.tsx phải tồn tại');
    assert.strictEqual(fs.existsSync(annPath), true, 'AnnouncementsPage.tsx phải tồn tại');
    assert.strictEqual(
      fs.existsSync(path.join(__dirname, '../src/pages/RecentAnnouncementsPage.tsx')),
      false,
      'Đã gộp RecentAnnouncementsPage vào AnnouncementsPage'
    );

    const dashSource = fs.readFileSync(dashPath, 'utf8');
    const detailsSource = fs.readFileSync(detailsPath, 'utf8');
    const annSource = fs.readFileSync(annPath, 'utf8');

    assert(dashSource.includes('Promise.allSettled'), 'Dashboard phải gọi đồng thời các API qua Promise.allSettled');
    assert(dashSource.includes('API_ENDPOINTS.TICKETS.LIST'), 'Kết nối sự cố kỹ thuật');
    assert(dashSource.includes('API_ENDPOINTS.FEEDBACK.LIST'), 'Kết nối hòm thư góp ý');
    assert(!dashSource.includes('Số lượng căn hộ còn trống'), 'Đã bỏ thẻ Số lượng căn hộ còn trống trên Dashboard BQL');
    assert(!dashSource.includes('Tổng số cư dân'), 'Đã bỏ thẻ Tổng số cư dân trên Dashboard BQL');
    assert(!dashSource.includes('Sự cố chờ điều phối'), 'Đã bỏ thẻ Sự cố chờ điều phối trên Dashboard BQL');
    assert(!dashSource.includes('Hóa đơn chưa thanh toán'), 'Đã bỏ thẻ Hóa đơn chưa thanh toán trên Dashboard BQL');
    assert(!dashSource.includes('Cư dân cần duyệt mới'), 'Đã bỏ thẻ Cư dân cần duyệt mới');
    assert(!dashSource.includes('${occupancyRate}%'), 'Đã bỏ hiển thị tỷ lệ % lấp đầy');
    assert(detailsSource.includes('Cần hoàn thành'), 'Hiển thị số lượng sự cố cần hoàn thành trong mục Sự cố cần gán Thợ gấp');
    assert(dashSource.includes('TicketDispatchPage'), 'Dashboard nhúng modal điều phối sự cố');
    assert(dashSource.includes('FeedbackManagementPage'), 'Dashboard nhúng modal phản ánh & đóng góp');
    assert(!detailsSource.includes('Thao tác nhanh'), 'Đã bỏ khung Thao tác nhanh cho Ban Quản Lý');
    assert(!detailsSource.includes('Thông báo tòa nhà gần đây'), 'Đã chuyển phần Thông báo gần đây khỏi Dashboard');
    assert(annSource.includes('API_ENDPOINTS.NOTIFICATIONS.LIST'), 'AnnouncementsPage kết nối thông báo tòa nhà');
    assert(annSource.includes('CreateAnnouncementModal'), 'AnnouncementsPage mở modal tạo thông báo mới');
    assert(!annSource.includes('filter-pills-row'), 'Đã bỏ thanh lọc trùng lặp trên AnnouncementsPage');
  });
});

describe('3. PRODUCTION MENU & RBAC CONTRACT VERIFICATION', () => {
  it('MN-01: MENU_ITEMS có đúng 42 danh mục chức năng phân quyền (35 quản trị/vận hành/BQT + 7 cư dân)', () => {
    assert.strictEqual(MENU_ITEMS.length, 42);
  });

  it('MN-01B: activityNotifications đếm đúng chưa đọc, bỏ qua thao tác của chính mình và format thời gian', () => {
    const now = Date.parse('2026-12-25T12:00:00.000Z');
    const readState = { lastReadAt: '2026-12-25T10:00:00.000Z', readIds: ['a2'] };
    const items = [
      { id: 'a1', createdAt: '2026-12-25T11:30:00.000Z', actorUserId: 9 },
      { id: 'a2', createdAt: '2026-12-25T11:45:00.000Z', actorUserId: 9 },
      { id: 'a3', createdAt: '2026-12-25T11:50:00.000Z', actorUserId: 2 },
      { id: 'a4', createdAt: '2026-12-25T09:00:00.000Z', actorUserId: 9 },
    ];
    assert.strictEqual(isActivityItemUnread(items[0], 2, readState), true);
    assert.strictEqual(isActivityItemUnread(items[1], 2, readState), false);
    assert.strictEqual(isActivityItemUnread(items[2], 2, readState), false);
    assert.strictEqual(isActivityItemUnread(items[3], 2, readState), false);
    assert.strictEqual(countUnreadActivities(items, 2, readState), 1);
    assert.strictEqual(formatRelativeTimeVi('2026-12-25T11:59:30.000Z', now), 'Vừa xong');
    assert.strictEqual(formatRelativeTimeVi('2026-12-25T11:45:00.000Z', now), '15 phút trước');
    assert.strictEqual(formatRelativeTimeVi('2026-12-25T10:00:00.000Z', now), '2 giờ trước');
  });

  it('MN-02: Route /dashboard được cấp quyền cho ADMIN, STAFF và BQT', () => {
    const dashItem = MENU_ITEMS.find((item) => item.path === '/dashboard');
    assert.ok(dashItem, 'Phải có mục menu /dashboard');
    assert.strictEqual(dashItem.roles.includes('STAFF'), true);
    assert.strictEqual(dashItem.roles.includes('ADMIN'), true);
    assert.strictEqual(dashItem.roles.includes('BQT'), true);
    assert.strictEqual(dashItem.roles.includes('RESIDENT'), false);
  });

  it('MN-03: getRootRedirectPath tự động chuyển hướng đúng theo vai trò và phòng ban', () => {
    assert.strictEqual(getRootRedirectPath('ADMIN'), '/dashboard');
    assert.strictEqual(getRootRedirectPath('BQT'), '/dashboard');
    assert.strictEqual(getRootRedirectPath('STAFF', 'RECEPTION'), '/dashboard');
    assert.strictEqual(getRootRedirectPath('STAFF', 'OPERATIONS'), '/dashboard');
    assert.strictEqual(getRootRedirectPath('STAFF', 'TECHNICAL'), '/technician/tasks');
    assert.strictEqual(getRootRedirectPath('STAFF', 'ACCOUNTING'), '/billing');
    assert.strictEqual(getRootRedirectPath('STAFF', 'SECURITY'), '/emergency');
    assert.strictEqual(getRootRedirectPath('STAFF', 'UNASSIGNED'), '/notifications');
    assert.strictEqual(getRootRedirectPath('RESIDENT'), '/resident/notifications');
  });

  it('MN-04: Tách biệt tuyệt đối menu Quản lý/Kỹ thuật với menu Cư dân (RESIDENT)', () => {
    const residentPaths = [
      '/resident/notifications',
      '/resident/apartment',
      '/resident/documents',
      '/resident/tickets',
      '/resident/emergency',
      '/resident/invoices',
      '/resident/feedback',
    ];
    const residentItems = MENU_ITEMS.filter((item) => item.roles.includes('RESIDENT'));
    assert.strictEqual(residentItems[0]?.path, '/resident/notifications', 'Bảng tin tòa nhà phải đứng đầu menu cư dân');
    MENU_ITEMS.forEach((item) => {
      if (residentPaths.includes(item.path)) {
        assert.deepStrictEqual(item.roles, ['RESIDENT'], `Mục cư dân [${item.title}] chỉ dành cho RESIDENT`);
      } else {
        assert.strictEqual(
          item.roles.includes('RESIDENT'),
          false,
          `Mục vận hành [${item.title}] không được cấp quyền cho RESIDENT`
        );
      }
    });
  });

  it('MN-05: AdminDashboardView hiển thị danh sách tài khoản & thanh tìm kiếm ngay bên dưới 4 ô thống kê', () => {
    const adminDashPath = path.join(__dirname, '../src/pages/dashboard/AdminDashboardView.tsx');
    const dirSectionPath = path.join(__dirname, '../src/pages/dashboard/AdminAccountDirectorySection.tsx');
    const adminDashSrc = fs.readFileSync(adminDashPath, 'utf8');
    const dirSectionSrc = fs.readFileSync(dirSectionPath, 'utf8');

    assert.ok(adminDashSrc.includes('AdminAccountDirectorySection'), 'AdminDashboardView phải nhúng AdminAccountDirectorySection');
    assert.ok(!adminDashSrc.includes('/admin/accounts'), 'AdminDashboardView không được chuyển trang sang /admin/accounts');
    assert.ok(dirSectionSrc.includes('Tìm kiếm tài khoản'), 'Phải có thanh tìm kiếm tài khoản');
    assert.ok(dirSectionSrc.includes("params.set('search'"), 'Phải gửi tham số search tới API');
    assert.ok(dirSectionSrc.includes('Phòng / Tầng'), 'Phải hiển thị cột Phòng / Tầng');
    assert.strictEqual(fs.existsSync(path.join(__dirname, '../src/pages/AdminAccountsPage.tsx')), false, 'Đã gỡ bỏ trang AdminAccountsPage riêng');
  });
});

describe('4. PHASE 3 DESIGN SYSTEM, ROLE THEMES & ACCESSIBILITY', () => {
  it('P3-01: Zero window.prompt() / window.confirm() / window.alert() across web/src', () => {
    const walk = (dir) => {
      let files = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files = files.concat(walk(full));
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };
    const allSrcFiles = walk(path.join(__dirname, '../src'));
    const offenders = [];
    for (const f of allSrcFiles) {
      const content = fs.readFileSync(f, 'utf8');
      if (/\b(window\.)?(prompt|confirm|alert)\s*\(/.test(content)) {
        offenders.push(path.relative(path.join(__dirname, '..'), f));
      }
    }
    assert.deepStrictEqual(offenders, [], `Found native browser dialogs in: ${offenders.join(', ')}`);
  });

  it('P3-02: Role-based visual identity (ADMIN blue, STAFF teal, RESIDENT sky, BQT violet)', () => {
    const themeSrc = fs.readFileSync(path.join(__dirname, '../src/constants/theme.ts'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(__dirname, '../src/index.css'), 'utf8');
    const headerSrc = fs.readFileSync(path.join(__dirname, '../src/components/Layout/Header.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/components/Layout/Sidebar.tsx'), 'utf8');
    const layoutSrc = fs.readFileSync(path.join(__dirname, '../src/components/Layout/AppLayout.tsx'), 'utf8');

    assert.ok(/ADMIN:\s*\{[\s\S]*?accent:\s*'blue'/.test(themeSrc), 'ADMIN theme accent must be blue');
    assert.ok(/STAFF:\s*\{[\s\S]*?accent:\s*'teal'/.test(themeSrc), 'STAFF theme accent must be teal');
    assert.ok(/RESIDENT:\s*\{[\s\S]*?accent:\s*'sky'/.test(themeSrc), 'RESIDENT theme accent must be sky');
    assert.ok(/BQT:\s*\{[\s\S]*?accent:\s*'violet'/.test(themeSrc), 'BQT theme accent must be violet');

    assert.ok(cssSrc.includes("[data-actor-theme='bqt']"), 'index.css must define BQT role CSS vars');
    assert.ok(cssSrc.includes("[data-actor-theme='admin']"), 'index.css must define ADMIN role CSS vars');
    assert.ok(cssSrc.includes("[data-actor-theme='staff']"), 'index.css must define STAFF role CSS vars');
    assert.ok(cssSrc.includes("[data-actor-theme='resident']"), 'index.css must define RESIDENT role CSS vars');
    assert.ok(cssSrc.includes('prefers-reduced-motion'), 'index.css must honor prefers-reduced-motion');

    assert.ok(headerSrc.includes('bg-violet-600'), 'Header must use violet for BQT active switcher');
    assert.ok(!headerSrc.includes("BQT: 'bg-amber-"), 'Header must not use amber badge for BQT');
    assert.ok(sidebarSrc.includes("BQT: 'bg-violet-400'"), 'Sidebar must use violet dot for BQT');
    assert.ok(layoutSrc.includes('data-actor-theme='), 'AppLayout must attach data-actor-theme attribute');
    assert.ok(layoutSrc.includes('#main-content'), 'AppLayout must provide skip-to-content link');
  });

  it('P3-03: Shared primitives ActionPromptModal & Tabs exported; Modal uses useId & focus trap', () => {
    const commonDir = path.join(__dirname, '../src/components/common');
    const indexSrc = fs.readFileSync(path.join(commonDir, 'index.ts'), 'utf8');
    const promptSrc = fs.readFileSync(path.join(commonDir, 'ActionPromptModal.tsx'), 'utf8');
    const tabsSrc = fs.readFileSync(path.join(commonDir, 'Tabs.tsx'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(commonDir, 'Modal.tsx'), 'utf8');
    const btnSrc = fs.readFileSync(path.join(commonDir, 'Button.tsx'), 'utf8');

    assert.ok(indexSrc.includes("export * from './ActionPromptModal'"), 'Must export ActionPromptModal');
    assert.ok(indexSrc.includes("export * from './Tabs'"), 'Must export Tabs');
    assert.ok(promptSrc.includes('aria-invalid') && promptSrc.includes('aria-describedby'), 'ActionPromptModal must associate errors via ARIA');
    assert.ok(tabsSrc.includes('role="tablist"') && tabsSrc.includes('ArrowRight'), 'Tabs must support ARIA tablist and keyboard navigation');
    assert.ok(modalSrc.includes('useId') && modalSrc.includes('previouslyFocusedRef'), 'Modal must use unique IDs and restore focus');
    assert.ok(btnSrc.includes("violet:"), 'Button must support violet variant for BQT');
  });

  it('P3-04: Static inline styles eliminated from refactored TicketDispatch & Billing modules', () => {
    const refactoredFiles = [
      '../src/pages/ticket-dispatch/TicketDispatchModals.tsx',
      '../src/pages/ticket-dispatch/TicketDispatchTable.tsx',
      '../src/pages/ticket-dispatch/TicketDispatchFilterBar.tsx',
      '../src/pages/TicketDispatchPage.tsx',
      '../src/pages/billing/CreateInvoiceModal.tsx',
      '../src/pages/billing/PaymentReconciliationModal.tsx',
      '../src/pages/billing/BillingOverviewStats.tsx',
      '../src/pages/FeedbackManagementPage.tsx',
    ];
    for (const rel of refactoredFiles) {
      const src = fs.readFileSync(path.join(__dirname, rel), 'utf8');
      assert.strictEqual(src.includes('style={{'), false, `${rel} should not contain static style={{}} attributes`);
    }
  });
});
