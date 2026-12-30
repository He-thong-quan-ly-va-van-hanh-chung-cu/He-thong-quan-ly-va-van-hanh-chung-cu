import type { FeatureAccent } from './theme.ts';
import type { AppRole, StaffDepartment, StoredUser } from '../utils/auth/types.ts';
import { getDepartmentDisplayName, hasAnyPermission } from '../utils/auth/rbac.ts';

export type { AppRole, StaffDepartment };

/** Nhãn hiển thị tiếng Việt thống nhất cho các vai trò trên giao diện */
export const ROLE_DISPLAY_NAMES: Record<AppRole, string> = {
  ADMIN: 'Quản trị',
  STAFF: 'Ban quản lý',
  RESIDENT: 'Cư dân',
  BQT: 'Ban quản trị',
};

/** Trả về tên vai trò tiếng Việt tương ứng (kèm phòng ban nếu là STAFF) */
export function getRoleDisplayName(role?: string | null, department?: StaffDepartment | string | null): string {
  if (!role) return 'Chưa xác thực';
  if (role === 'STAFF' && department) {
    const deptName = getDepartmentDisplayName(department);
    return deptName ? `BQL · ${deptName}` : 'Ban quản lý';
  }
  return ROLE_DISPLAY_NAMES[role as AppRole] ?? role;
}

export interface MenuItem {
  title: string;
  path: string;
  roles: AppRole[];
  requiredAnyPermissions?: string[];
  accent: FeatureAccent;
  group: string;
  badgeIcon: string;
}

export const MENU_ITEMS: MenuItem[] = [
  {
    title: 'Bàn làm việc tổng quan',
    path: '/dashboard',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['users.view', 'tickets.view_all', 'reports.view'],
    accent: 'teal',
    group: 'Tổng quan',
    badgeIcon: '',
  },
  // Nhóm Quản trị hệ thống & Tổ chức BQL
  {
    title: 'Nhân sự & Phòng ban',
    path: '/admin/staff',
    roles: ['ADMIN', 'STAFF'],
    requiredAnyPermissions: ['users.view', 'staff.manage_departments'],
    accent: 'blue',
    group: 'Quản trị hệ thống',
    badgeIcon: '',
  },
  {
    title: 'Phân quyền chi tiết',
    path: '/admin/staff/permissions',
    roles: ['ADMIN'],
    requiredAnyPermissions: ['users.manage_permissions'],
    accent: 'blue',
    group: 'Quản trị hệ thống',
    badgeIcon: '',
  },
  {
    title: 'Nhật ký kiểm toán',
    path: '/admin/audit-logs',
    roles: ['ADMIN', 'STAFF'],
    requiredAnyPermissions: ['audit_logs.view'],
    accent: 'slate',
    group: 'Quản trị hệ thống',
    badgeIcon: '',
  },
  {
    title: 'Cấu hình tòa nhà',
    path: '/admin/settings',
    roles: ['ADMIN', 'BQT', 'STAFF'],
    requiredAnyPermissions: ['settings.view', 'settings.manage_settings'],
    accent: 'slate',
    group: 'Quản trị hệ thống',
    badgeIcon: '',
  },
  {
    title: 'Quản lý tri thức AI',
    path: '/admin/knowledge-base',
    roles: ['ADMIN', 'STAFF'],
    requiredAnyPermissions: ['documents.manage', 'documents.review', 'documents.publish', 'documents.withdraw'],
    accent: 'indigo',
    group: 'Quản trị hệ thống',
    badgeIcon: '',
  },
  // Nhóm Vận hành tòa nhà
  {
    title: 'Trung tâm Khẩn cấp',
    path: '/emergency',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['emergency.view'],
    accent: 'rose',
    group: 'Tổng quan',
    badgeIcon: '',
  },
  {
    title: 'Giám sát BQT',
    path: '/bqt',
    roles: ['BQT'],
    requiredAnyPermissions: ['finance.approve', 'reports.view'],
    accent: 'violet',
    group: 'Tổng quan',
    badgeIcon: '',
  },
  {
    title: 'Trung tâm báo cáo',
    path: '/reports',
    roles: ['ADMIN', 'BQT', 'STAFF'],
    requiredAnyPermissions: ['reports.view'],
    accent: 'indigo',
    group: 'Tổng quan',
    badgeIcon: '',
  },
  {
    title: 'Căn hộ',
    path: '/rooms',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['rooms.create', 'rooms.update', 'rooms.archive', 'rooms.restore', 'residents.view'],
    accent: 'blue',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Cư dân & Căn hộ',
    path: '/residents',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['residents.view', 'rooms.create'],
    accent: 'blue',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Hộ gia đình',
    path: '/households',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['households.view', 'households.create', 'households.approve'],
    accent: 'blue',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Phương tiện',
    path: '/vehicles',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['vehicles.view', 'vehicles.create', 'vehicles.approve', 'vehicles.revoke'],
    accent: 'blue',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Tài liệu tòa nhà',
    path: '/documents',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['documents.view', 'documents.manage', 'documents.publish'],
    accent: 'slate',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Điều phối sự cố & Báo giá',
    path: '/tickets/dispatch',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['tickets.view_all', 'tickets.assign', 'quotes.create', 'quotes.view'],
    accent: 'orange',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  {
    title: 'Phản ánh cư dân',
    path: '/feedback',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['feedback.view', 'feedback.reply'],
    accent: 'violet',
    group: 'Vận hành tòa nhà',
    badgeIcon: '',
  },
  // Nhóm Công việc kỹ thuật
  {
    title: 'Nhiệm vụ kỹ thuật',
    path: '/technician/tasks',
    roles: ['STAFF'],
    requiredAnyPermissions: ['workorders.update', 'workorders.materials'],
    accent: 'emerald',
    group: 'Công việc kỹ thuật',
    badgeIcon: '',
  },
  {
    title: 'Thông báo từ BQL',
    path: '/technician/notifications',
    roles: ['STAFF'],
    requiredAnyPermissions: ['workorders.update', 'workorders.materials'],
    accent: 'emerald',
    group: 'Công việc kỹ thuật',
    badgeIcon: '',
  },
  // Nhóm Tài sản, Bảo trì, Kho & Đối tác (Prompt 6/10)
  {
    title: 'Tài sản & Thiết bị',
    path: '/assets',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['assets.view', 'assets.create', 'assets.update'],
    accent: 'emerald',
    group: 'Tài sản & Đối tác',
    badgeIcon: '',
  },
  {
    title: 'Bảo trì định kỳ',
    path: '/maintenance',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['maintenance.view', 'maintenance.manage', 'maintenance.execute'],
    accent: 'emerald',
    group: 'Tài sản & Đối tác',
    badgeIcon: '',
  },
  {
    title: 'Kho & Vật tư',
    path: '/inventory',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue'],
    accent: 'amber',
    group: 'Tài sản & Đối tác',
    badgeIcon: '',
  },
  {
    title: 'Nhà cung cấp',
    path: '/vendors',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['vendors.view', 'vendors.manage'],
    accent: 'indigo',
    group: 'Tài sản & Đối tác',
    badgeIcon: '',
  },
  {
    title: 'Hợp đồng dịch vụ',
    path: '/contracts',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['contracts.view', 'contracts.create', 'contracts.approve'],
    accent: 'indigo',
    group: 'Tài sản & Đối tác',
    badgeIcon: '',
  },
  // Nhóm Vận hành ca trực, Checklist & An ninh (Prompt 7/10)
  {
    title: 'Lịch trực & Bàn giao',
    path: '/operations/shifts',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['shifts.view', 'shifts.manage', 'shifts.assign'],
    accent: 'indigo',
    group: 'Ca trực & An ninh',
    badgeIcon: '',
  },
  {
    title: 'Checklist vận hành',
    path: '/operations/checklists',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['checklists.view', 'checklists.manage_templates', 'checklists.execute'],
    accent: 'cyan',
    group: 'Ca trực & An ninh',
    badgeIcon: '',
  },
  {
    title: 'Khách ra / vào',
    path: '/security/visitors',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['visitors.view', 'visitors.register', 'visitors.check_in'],
    accent: 'amber',
    group: 'Ca trực & An ninh',
    badgeIcon: '',
  },
  {
    title: 'Tuần tra & An ninh',
    path: '/security/patrols',
    roles: ['ADMIN', 'STAFF', 'BQT'],
    requiredAnyPermissions: ['security_logs.view', 'security_logs.create'],
    accent: 'rose',
    group: 'Ca trực & An ninh',
    badgeIcon: '',
  },
  // Nhóm Tài chính & Giao tiếp
  {
    title: 'Tổng quan tài chính',
    path: '/finance',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['invoices.view_all', 'finance.approve'],
    accent: 'emerald',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Biểu phí tòa nhà',
    path: '/finance/tariffs',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['tariffs.view', 'tariffs.create', 'tariffs.approve'],
    accent: 'emerald',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Hóa đơn & Thu phí',
    path: '/billing',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['invoices.view_all', 'invoices.create', 'invoices.reconcile'],
    accent: 'emerald',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Công nợ & Tuổi nợ',
    path: '/finance/debt',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['invoices.view_all'],
    accent: 'rose',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Phiếu chi nội bộ',
    path: '/finance/expenses',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['expenses.view', 'expenses.create', 'expenses.approve'],
    accent: 'amber',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Ngân sách tòa nhà',
    path: '/finance/budgets',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['budgets.view', 'budgets.manage', 'budgets.approve'],
    accent: 'indigo',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Kỳ kế toán',
    path: '/finance/periods',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['accounting_periods.view', 'accounting_periods.manage', 'accounting_periods.reopen'],
    accent: 'slate',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Đồng hồ điện / nước',
    path: '/meters',
    roles: ['STAFF', 'ADMIN', 'BQT'],
    requiredAnyPermissions: ['meters.view', 'meters.read', 'meters.approve'],
    accent: 'cyan',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  {
    title: 'Thông báo tòa nhà',
    path: '/announcements',
    roles: ['STAFF', 'ADMIN'],
    requiredAnyPermissions: ['notifications.create'],
    accent: 'cyan',
    group: 'Tài chính & Giao tiếp',
    badgeIcon: '',
  },
  // Menu dành riêng cho Cư dân (RESIDENT)
  {
    title: 'Tổng quan cư dân',
    path: '/resident/dashboard',
    roles: ['RESIDENT'],
    accent: 'sky',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Bảng tin tòa nhà',
    path: '/resident/notifications',
    roles: ['RESIDENT'],
    accent: 'cyan',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Căn hộ của tôi',
    path: '/resident/apartment',
    roles: ['RESIDENT'],
    accent: 'blue',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Tài liệu tòa nhà',
    path: '/resident/documents',
    roles: ['RESIDENT'],
    accent: 'slate',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Hỗ trợ sửa chữa',
    path: '/resident/tickets',
    roles: ['RESIDENT'],
    accent: 'orange',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Khẩn cấp (SOS / Cháy)',
    path: '/resident/emergency',
    roles: ['RESIDENT'],
    accent: 'rose',
    group: 'Cổng cư dân',
    badgeIcon: '',
  },
  {
    title: 'Hóa đơn của tôi',
    path: '/resident/invoices',
    roles: ['RESIDENT'],
    accent: 'emerald',
    group: 'Tài chính & Tương tác',
    badgeIcon: '',
  },
  {
    title: 'Chỉ số điện / nước',
    path: '/resident/meters',
    roles: ['RESIDENT'],
    requiredAnyPermissions: ['meters.view'],
    accent: 'cyan',
    group: 'Tài chính & Tương tác',
    badgeIcon: '',
  },
  {
    title: 'Góp ý của tôi',
    path: '/resident/feedback',
    roles: ['RESIDENT'],
    accent: 'violet',
    group: 'Tài chính & Tương tác',
    badgeIcon: '',
  },
];

export function getMenuItemsForUser(user: StoredUser | null | undefined): MenuItem[] {
  if (!user?.role) return [];
  return MENU_ITEMS.filter((item) => {
    if (!item.roles.includes(user.role!)) return false;
    if (item.requiredAnyPermissions && item.requiredAnyPermissions.length > 0) {
      return hasAnyPermission(user, item.requiredAnyPermissions);
    }
    return true;
  });
}

export function getMenuItemsForRole(role?: AppRole): MenuItem[] {
  if (!role) return [];
  return MENU_ITEMS.filter((item) => item.roles.includes(role));
}
