// =========================================================================
// PERMISSION CATALOG & DEFAULT ROLE/DEPARTMENT MAPPINGS
// Khớp 100% với migration 20261226000000_rbac_staff_org_sessions_audit_config
// Nguyên tắc: KHÔNG dùng wildcard (* / ALL_PERMISSIONS). ADMIN chỉ nhận tập quyền tường minh ít đặc quyền.
// =========================================================================

import { Role, StaffDepartment } from '@prisma/client';

export interface PermissionDefinition {
  key: string;
  module: string;
  action: string;
  description: string;
  isSensitive: boolean;
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { key: 'users.view', module: 'users', action: 'view', description: 'Xem danh sách tài khoản hệ thống', isSensitive: true },
  { key: 'users.create', module: 'users', action: 'create', description: 'Tạo tài khoản nhân viên mới', isSensitive: true },
  { key: 'users.update', module: 'users', action: 'update', description: 'Cập nhật thông tin tài khoản nhân sự', isSensitive: true },
  { key: 'users.archive', module: 'users', action: 'archive', description: 'Khóa hoặc kích hoạt lại tài khoản', isSensitive: true },
  { key: 'users.reset_password', module: 'users', action: 'reset_password', description: 'Đặt lại mật khẩu tạm cho tài khoản khác', isSensitive: true },
  { key: 'users.manage_permissions', module: 'users', action: 'manage_permissions', description: 'Cấp và thu hồi ghi đè quyền cá nhân', isSensitive: true },
  { key: 'staff.view', module: 'staff', action: 'view', description: 'Xem thông tin nhân sự phòng ban', isSensitive: false },
  { key: 'staff.manage_departments', module: 'staff', action: 'manage_departments', description: 'Phân loại và chuyển phòng ban nhân viên', isSensitive: true },
  { key: 'rooms.view', module: 'rooms', action: 'view', description: 'Xem danh sách căn hộ', isSensitive: false },
  { key: 'rooms.create', module: 'rooms', action: 'create', description: 'Tạo căn hộ mới', isSensitive: false },
  { key: 'rooms.update', module: 'rooms', action: 'update', description: 'Cập nhật thông tin căn hộ', isSensitive: false },
  { key: 'rooms.archive', module: 'rooms', action: 'archive', description: 'Lưu trữ căn hộ', isSensitive: true },
  { key: 'residents.view', module: 'residents', action: 'view', description: 'Xem thông tin cư dân', isSensitive: true },
  { key: 'residents.view_contact', module: 'residents', action: 'view_contact', description: 'Xem số điện thoại và email cá nhân của cư dân', isSensitive: true },
  { key: 'residents.create', module: 'residents', action: 'create', description: 'Tạo tài khoản cư dân mới', isSensitive: false },
  { key: 'residents.update', module: 'residents', action: 'update', description: 'Cập nhật hồ sơ cư dân', isSensitive: false },
  { key: 'residents.approve', module: 'residents', action: 'approve', description: 'Phê duyệt cư dân tự đăng ký', isSensitive: true },
  { key: 'residents.revoke', module: 'residents', action: 'revoke', description: 'Thu hồi phê duyệt cư dân', isSensitive: true },
  { key: 'residents.assign_room', module: 'residents', action: 'assign_room', description: 'Gán hoặc chuyển căn hộ cho cư dân', isSensitive: false },
  { key: 'residents.move_in_out', module: 'residents', action: 'move_in_out', description: 'Xử lý thủ tục chuyển đến/chuyển đi', isSensitive: false },
  { key: 'tickets.view', module: 'tickets', action: 'view', description: 'Xem danh sách phiếu sự cố theo phạm vi', isSensitive: false },
  { key: 'tickets.view_all', module: 'tickets', action: 'view_all', description: 'Xem toàn bộ phiếu sự cố tòa nhà', isSensitive: false },
  { key: 'tickets.create', module: 'tickets', action: 'create', description: 'Tạo phiếu báo sự cố', isSensitive: false },
  { key: 'tickets.update', module: 'tickets', action: 'update', description: 'Cập nhật trạng thái phiếu sự cố', isSensitive: false },
  { key: 'tickets.assign', module: 'tickets', action: 'assign', description: 'Phân công kỹ thuật viên xử lý sự cố', isSensitive: false },
  { key: 'tickets.reopen', module: 'tickets', action: 'reopen', description: 'Mở lại phiếu sự cố đã đóng', isSensitive: true },
  { key: 'tickets.archive', module: 'tickets', action: 'archive', description: 'Lưu trữ phiếu sự cố', isSensitive: true },
  { key: 'workorders.view', module: 'workorders', action: 'view', description: 'Xem công việc kỹ thuật được giao', isSensitive: false },
  { key: 'workorders.view_all', module: 'workorders', action: 'view_all', description: 'Xem toàn bộ công việc kỹ thuật tòa nhà', isSensitive: false },
  { key: 'workorders.update', module: 'workorders', action: 'update', description: 'Cập nhật tiến độ công việc kỹ thuật', isSensitive: false },
  { key: 'workorders.materials', module: 'workorders', action: 'materials', description: 'Kê khai vật tư thay thế cho công việc', isSensitive: false },
  { key: 'invoices.view', module: 'invoices', action: 'view', description: 'Xem hóa đơn theo phạm vi', isSensitive: true },
  { key: 'invoices.view_all', module: 'invoices', action: 'view_all', description: 'Xem toàn bộ hóa đơn tòa nhà', isSensitive: true },
  { key: 'invoices.create', module: 'invoices', action: 'create', description: 'Lập hóa đơn mới', isSensitive: true },
  { key: 'invoices.update', module: 'invoices', action: 'update', description: 'Cập nhật hóa đơn nháp', isSensitive: true },
  { key: 'invoices.approve', module: 'invoices', action: 'approve', description: 'Phê duyệt phát hành hóa đơn', isSensitive: true },
  { key: 'invoices.reconcile', module: 'invoices', action: 'reconcile', description: 'Ghi nhận thanh toán và đối soát', isSensitive: true },
  { key: 'invoices.adjust', module: 'invoices', action: 'adjust', description: 'Lập đề xuất điều chỉnh hóa đơn', isSensitive: true },
  { key: 'payments.reverse', module: 'payments', action: 'reverse', description: 'Lập đề xuất đảo giao dịch thanh toán', isSensitive: true },
  { key: 'expenses.view', module: 'expenses', action: 'view', description: 'Xem phiếu chi nội bộ', isSensitive: true },
  { key: 'expenses.create', module: 'expenses', action: 'create', description: 'Lập phiếu chi nội bộ', isSensitive: true },
  { key: 'expenses.approve', module: 'expenses', action: 'approve', description: 'Phê duyệt phiếu chi nội bộ', isSensitive: true },
  { key: 'feedback.view', module: 'feedback', action: 'view', description: 'Xem góp ý cư dân', isSensitive: false },
  { key: 'feedback.create', module: 'feedback', action: 'create', description: 'Gửi góp ý phản ánh', isSensitive: false },
  { key: 'feedback.reply', module: 'feedback', action: 'reply', description: 'Phản hồi và cập nhật trạng thái góp ý', isSensitive: false },
  { key: 'notifications.view', module: 'notifications', action: 'view', description: 'Xem thông báo hệ thống', isSensitive: false },
  { key: 'notifications.create', module: 'notifications', action: 'create', description: 'Đăng thông báo tòa nhà', isSensitive: false },
  { key: 'media.upload_tickets', module: 'media', action: 'upload_tickets', description: 'Tải ảnh sự cố lên hệ thống', isSensitive: false },
  { key: 'media.upload_materials', module: 'media', action: 'upload_materials', description: 'Tải ảnh/video nghiệm thu kỹ thuật', isSensitive: false },
  { key: 'media.upload_announcements', module: 'media', action: 'upload_announcements', description: 'Tải tệp đính kèm thông báo', isSensitive: false },
  { key: 'media.view_all', module: 'media', action: 'view_all', description: 'Xem toàn bộ tệp đính kèm tòa nhà', isSensitive: true },
  { key: 'reports.view', module: 'reports', action: 'view', description: 'Xem báo cáo tổng hợp', isSensitive: false },
  { key: 'reports.export', module: 'reports', action: 'export', description: 'Xuất báo cáo vận hành', isSensitive: true },
  { key: 'finance.export', module: 'finance', action: 'export', description: 'Xuất báo cáo tài chính', isSensitive: true },
  { key: 'audit_logs.view', module: 'audit_logs', action: 'view', description: 'Tra cứu nhật ký kiểm toán bất biến', isSensitive: true },
  { key: 'audit_logs.export', module: 'audit_logs', action: 'export', description: 'Xuất nhật ký kiểm toán', isSensitive: true },
  { key: 'settings.view', module: 'settings', action: 'view', description: 'Xem cấu hình tòa nhà', isSensitive: false },
  { key: 'settings.manage_settings', module: 'settings', action: 'manage_settings', description: 'Cập nhật cấu hình tòa nhà', isSensitive: true },
  { key: 'sessions.manage_own', module: 'sessions', action: 'manage_own', description: 'Xem và thu hồi phiên đăng nhập cá nhân', isSensitive: false },
  // Prompt 3/10: Quotes & Emergency Alerts
  { key: 'quotes.view', module: 'quotes', action: 'view', description: 'Xem báo giá sửa chữa có phí theo phạm vi', isSensitive: false },
  { key: 'quotes.estimate', module: 'quotes', action: 'estimate', description: 'Lập ước tính kỹ thuật và vật tư cho sửa chữa có phí', isSensitive: false },
  { key: 'quotes.create', module: 'quotes', action: 'create', description: 'Lập báo giá sửa chữa có phí chính thức', isSensitive: true },
  { key: 'quotes.update', module: 'quotes', action: 'update', description: 'Chỉnh sửa bản nháp báo giá sửa chữa', isSensitive: true },
  { key: 'quotes.approve', module: 'quotes', action: 'approve', description: 'Phê duyệt nội bộ báo giá sửa chữa (Maker-Checker)', isSensitive: true },
  { key: 'quotes.send', module: 'quotes', action: 'send', description: 'Gửi báo giá đã duyệt cho cư dân xác nhận', isSensitive: true },
  { key: 'quotes.respond', module: 'quotes', action: 'respond', description: 'Cư dân chấp nhận hoặc từ chối báo giá sửa chữa', isSensitive: false },
  { key: 'emergency.trigger', module: 'emergency', action: 'trigger', description: 'Cư dân kích hoạt cảnh báo SOS hoặc Báo cháy', isSensitive: false },
  { key: 'emergency.view', module: 'emergency', action: 'view', description: 'Xem danh sách cảnh báo khẩn cấp theo phạm vi', isSensitive: true },
  { key: 'emergency.acknowledge', module: 'emergency', action: 'acknowledge', description: 'Xác nhận tiếp nhận cảnh báo khẩn cấp', isSensitive: true },
  { key: 'emergency.respond', module: 'emergency', action: 'respond', description: 'Cập nhật đang xử lý cảnh báo khẩn cấp', isSensitive: true },
  { key: 'emergency.resolve', module: 'emergency', action: 'resolve', description: 'Hoàn tất hoặc đánh dấu báo nhầm cảnh báo khẩn cấp', isSensitive: true },
  // Prompt 4/10: Tariffs, Utility Meters, Invoice Workflow, Adjustments, Reversals, Expenses, Budgets & Periods
  { key: 'tariffs.view', module: 'tariffs', action: 'view', description: 'Xem danh mục biểu phí tòa nhà', isSensitive: false },
  { key: 'tariffs.create', module: 'tariffs', action: 'create', description: 'Lập bản nháp biểu phí mới', isSensitive: true },
  { key: 'tariffs.update', module: 'tariffs', action: 'update', description: 'Chỉnh sửa bản nháp hoặc ngừng hiệu lực biểu phí', isSensitive: true },
  { key: 'tariffs.approve', module: 'tariffs', action: 'approve', description: 'Phê duyệt biểu phí (Maker-Checker)', isSensitive: true },
  { key: 'meters.view', module: 'meters', action: 'view', description: 'Xem danh sách đồng hồ và chỉ số điện/nước', isSensitive: false },
  { key: 'meters.read', module: 'meters', action: 'read', description: 'Ghi nhận chỉ số điện/nước hàng tháng', isSensitive: false },
  { key: 'meters.approve', module: 'meters', action: 'approve', description: 'Phê duyệt hoặc từ chối chỉ số điện/nước', isSensitive: true },
  { key: 'invoices.void', module: 'invoices', action: 'void', description: 'Hủy bỏ (VOID) hóa đơn chưa thu tiền', isSensitive: true },
  { key: 'invoices.adjust_approve', module: 'invoices', action: 'adjust_approve', description: 'Phê duyệt phiếu điều chỉnh hóa đơn (Maker-Checker)', isSensitive: true },
  { key: 'payment_reversals.approve', module: 'payments', action: 'reverse_approve', description: 'Phê duyệt đảo giao dịch thanh toán (Maker-Checker)', isSensitive: true },
  { key: 'expenses.pay', module: 'expenses', action: 'pay', description: 'Xác nhận chi tiền cho phiếu chi đã duyệt', isSensitive: true },
  { key: 'budgets.view', module: 'budgets', action: 'view', description: 'Xem ngân sách và thực chi tòa nhà', isSensitive: true },
  { key: 'budgets.manage', module: 'budgets', action: 'manage', description: 'Lập và cập nhật bản nháp ngân sách', isSensitive: true },
  { key: 'budgets.approve', module: 'budgets', action: 'approve', description: 'Phê duyệt ngân sách (Maker-Checker)', isSensitive: true },
  { key: 'accounting_periods.view', module: 'accounting_periods', action: 'view', description: 'Xem trạng thái kỳ kế toán', isSensitive: false },
  { key: 'accounting_periods.manage', module: 'accounting_periods', action: 'manage', description: 'Khóa hoặc chốt kỳ kế toán', isSensitive: true },
  { key: 'accounting_periods.reopen', module: 'accounting_periods', action: 'reopen', description: 'Mở lại kỳ kế toán đã khóa/chốt', isSensitive: true },
  { key: 'finance.approve', module: 'finance', action: 'approve', description: 'Phê duyệt tài chính vượt ngưỡng cấu hình', isSensitive: true },
  { key: 'media.upload_utility_readings', module: 'media', action: 'upload_utility_readings', description: 'Tải ảnh minh chứng chỉ số điện/nước', isSensitive: false },
];

export const PERMISSION_KEY_SET = new Set(PERMISSION_CATALOG.map((p) => p.key));

/**
 * Các quyền tuyệt đối KHÔNG được phép cấp qua UserPermissionOverride (chống leo thang phân quyền).
 */
export const NON_OVERRIDABLE_PERMISSIONS = new Set<string>(['users.manage_permissions']);

/**
 * Quyền mặc định theo vai trò (ADMIN tuyệt đối KHÔNG dùng wildcard và KHÔNG có quyền nghiệp vụ hàng ngày).
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<Role, string[]> = {
  [Role.ADMIN]: [
    'users.view', 'users.create', 'users.update', 'users.archive',
    'users.reset_password', 'users.manage_permissions',
    'staff.view', 'staff.manage_departments',
    'rooms.view', 'residents.view', 'residents.view_contact',
    'tickets.view', 'tickets.view_all', 'tickets.reopen',
    'workorders.view', 'workorders.view_all',
    'invoices.view', 'invoices.view_all', 'invoices.approve',
    'expenses.view', 'expenses.approve',
    'feedback.view',
    'notifications.view', 'notifications.create',
    'media.upload_announcements', 'media.view_all',
    'reports.view', 'reports.export', 'finance.export',
    'audit_logs.view', 'audit_logs.export',
    'settings.view', 'settings.manage_settings',
    'sessions.manage_own',
    'quotes.view', 'quotes.approve',
    'emergency.view', 'emergency.acknowledge', 'emergency.respond', 'emergency.resolve',
    'tariffs.view', 'tariffs.approve',
    'meters.view', 'meters.approve',
    'invoices.void', 'invoices.adjust_approve',
    'payment_reversals.approve',
    'budgets.view', 'budgets.approve',
    'accounting_periods.view', 'accounting_periods.reopen',
  ],
  [Role.STAFF]: [], // Luôn lấy theo DEFAULT_DEPARTMENT_PERMISSIONS[department]
  [Role.RESIDENT]: [
    'rooms.view',
    'tickets.view', 'tickets.create', 'tickets.update',
    'invoices.view',
    'feedback.view', 'feedback.create',
    'notifications.view',
    'media.upload_tickets',
    'sessions.manage_own',
    'quotes.view', 'quotes.respond',
    'emergency.trigger', 'emergency.view',
    'meters.view',
  ],
  [Role.BQT]: [
    'staff.view', 'rooms.view',
    'tickets.view', 'tickets.view_all',
    'invoices.view', 'invoices.view_all',
    'expenses.view', 'expenses.approve', 'feedback.view',
    'notifications.view',
    'reports.view', 'reports.export', 'finance.export',
    'audit_logs.view', 'settings.view',
    'sessions.manage_own',
    'quotes.view',
    'emergency.view',
    'tariffs.view', 'meters.view',
    'budgets.view', 'budgets.approve',
    'accounting_periods.view',
    'finance.approve',
    'invoices.adjust_approve',
    'payment_reversals.approve',
  ],
};

/**
 * Quyền mặc định theo phòng ban Ban quản lý (chỉ áp dụng khi role = STAFF).
 * UNASSIGNED chỉ có quyền tài khoản cá nhân tối thiểu.
 */
export const DEFAULT_DEPARTMENT_PERMISSIONS: Record<StaffDepartment, string[]> = {
  [StaffDepartment.RECEPTION]: [
    'staff.view',
    'rooms.view', 'rooms.create', 'rooms.update', 'rooms.archive',
    'residents.view', 'residents.view_contact', 'residents.create', 'residents.update', 'residents.approve',
    'residents.revoke', 'residents.assign_room', 'residents.move_in_out',
    'tickets.view', 'tickets.view_all', 'tickets.create', 'tickets.update', 'tickets.assign',
    'workorders.view',
    'feedback.view', 'feedback.reply',
    'notifications.view', 'notifications.create',
    'media.upload_tickets', 'media.upload_announcements', 'media.view_all',
    'reports.view',
    'sessions.manage_own',
    'quotes.view', 'quotes.send',
    'emergency.view', 'emergency.acknowledge', 'emergency.respond',
  ],
  [StaffDepartment.TECHNICAL]: [
    'staff.view', 'rooms.view',
    'workorders.view', 'workorders.update', 'workorders.materials',
    'tickets.view',
    'notifications.view',
    'media.upload_materials',
    'reports.view',
    'sessions.manage_own',
    'quotes.view', 'quotes.estimate',
    'emergency.view',
    'meters.view', 'meters.read', 'media.upload_utility_readings',
  ],
  [StaffDepartment.SECURITY]: [
    'staff.view', 'rooms.view', 'residents.view',
    'notifications.view', 'reports.view', 'sessions.manage_own',
    'emergency.view', 'emergency.acknowledge', 'emergency.respond', 'emergency.resolve',
  ],
  [StaffDepartment.ACCOUNTING]: [
    'staff.view', 'rooms.view', 'residents.view',
    'invoices.view', 'invoices.view_all', 'invoices.create', 'invoices.update',
    'invoices.reconcile', 'invoices.adjust', 'payments.reverse',
    'expenses.view', 'expenses.create', 'expenses.pay',
    'tariffs.view', 'tariffs.create', 'tariffs.update',
    'meters.view', 'meters.approve',
    'budgets.view', 'budgets.manage',
    'accounting_periods.view', 'accounting_periods.manage',
    'notifications.view',
    'reports.view', 'reports.export', 'finance.export',
    'sessions.manage_own',
    'quotes.view', 'quotes.create', 'quotes.update', 'quotes.send',
  ],
  [StaffDepartment.OPERATIONS]: [
    'staff.view', 'rooms.view',
    'tickets.view', 'tickets.view_all', 'tickets.create',
    'workorders.view', 'workorders.view_all',
    'expenses.view',
    'tariffs.view', 'budgets.view', 'accounting_periods.view',
    'notifications.view', 'notifications.create',
    'media.upload_announcements',
    'reports.view', 'reports.export',
    'sessions.manage_own',
  ],
  [StaffDepartment.OTHER]: [
    'staff.view', 'notifications.view', 'sessions.manage_own',
  ],
  [StaffDepartment.UNASSIGNED]: [
    'notifications.view', 'sessions.manage_own',
  ],
};

/**
 * Phòng ban được phép gán khi tạo mới nhân viên (từ chối UNASSIGNED).
 */
export const ASSIGNABLE_STAFF_DEPARTMENTS: StaffDepartment[] = [
  StaffDepartment.RECEPTION,
  StaffDepartment.TECHNICAL,
  StaffDepartment.SECURITY,
  StaffDepartment.ACCOUNTING,
  StaffDepartment.OPERATIONS,
  StaffDepartment.OTHER,
];
