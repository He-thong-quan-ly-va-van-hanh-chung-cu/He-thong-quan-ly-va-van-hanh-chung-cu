import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from '../components/Layout/AppLayout';
import { LoginPage } from '../pages/LoginPage';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { RequireAuth, RequirePermission, RequireRole, RootRedirect } from './RouteGuard';

// Khai báo cố định React.lazy ngoài phạm vi component để tránh tái khởi tạo mỗi lần render.
const DashboardPage = React.lazy(() =>
  import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const AdminStaffPage = React.lazy(() =>
  import('../pages/admin/AdminStaffPage').then((m) => ({ default: m.AdminStaffPage }))
);
const AdminStaffPermissionsPage = React.lazy(() =>
  import('../pages/admin/AdminStaffPermissionsPage').then((m) => ({ default: m.AdminStaffPermissionsPage }))
);
const AdminAuditLogsPage = React.lazy(() =>
  import('../pages/admin/AdminAuditLogsPage').then((m) => ({ default: m.AdminAuditLogsPage }))
);
const AdminSettingsPage = React.lazy(() =>
  import('../pages/admin/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage }))
);
const ResidentsPage = React.lazy(() =>
  import('../pages/ResidentsPage').then((m) => ({ default: m.ResidentsPage }))
);
const TicketDispatchPage = React.lazy(() =>
  import('../pages/TicketDispatchPage').then((m) => ({ default: m.TicketDispatchPage }))
);
const TechnicianTasksPage = React.lazy(() =>
  import('../pages/TechnicianTasksPage').then((m) => ({ default: m.TechnicianTasksPage }))
);
const BillingManagerPage = React.lazy(() =>
  import('../pages/BillingManagerPage').then((m) => ({ default: m.BillingManagerPage }))
);
const FeedbackManagementPage = React.lazy(() =>
  import('../pages/FeedbackManagementPage').then((m) => ({ default: m.FeedbackManagementPage }))
);
const AnnouncementsPage = React.lazy(() =>
  import('../pages/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage }))
);
const TechnicianNotificationsPage = React.lazy(() =>
  import('../pages/TechnicianNotificationsPage').then((m) => ({ default: m.TechnicianNotificationsPage }))
);
const AccountSecurityPage = React.lazy(() =>
  import('../pages/AccountSecurityPage').then((m) => ({ default: m.AccountSecurityPage }))
);
const NotificationsCenterPage = React.lazy(() =>
  import('../pages/NotificationsCenterPage').then((m) => ({ default: m.NotificationsCenterPage }))
);
const ResidentTicketsPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentTicketsPage').then((m) => ({ default: m.ResidentTicketsPage }))
);
const ResidentInvoicesPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentInvoicesPage').then((m) => ({ default: m.ResidentInvoicesPage }))
);
const ResidentFeedbackPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentFeedbackPage').then((m) => ({ default: m.ResidentFeedbackPage }))
);
const ResidentNotificationsPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentNotificationsPage').then((m) => ({ default: m.ResidentNotificationsPage }))
);
const ResidentEmergencyPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentEmergencyPage').then((m) => ({ default: m.ResidentEmergencyPage }))
);
const EmergencyCenterPage = React.lazy(() =>
  import('../pages/EmergencyCenterPage').then((m) => ({ default: m.EmergencyCenterPage }))
);

export const AppRoutes: React.FC = () => {
  return (
    <Routes>
      {/* 1. Tuyến đường công khai của Unified Web Portal */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/unauthorized" element={<UnauthorizedPage standalone />} />

      {/* 2. Tuyến đường yêu cầu đăng nhập */}
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<RootRedirect />} />

          {/* Chuyển hướng tương thích ngược */}
          <Route path="/ticket-dispatch" element={<Navigate to="/tickets/dispatch" replace />} />
          <Route path="/technician-tasks" element={<Navigate to="/technician/tasks" replace />} />
          <Route path="/recent-announcements" element={<Navigate to="/announcements" replace />} />
          <Route path="/admin/accounts" element={<Navigate to="/admin/staff" replace />} />
          <Route path="/admin/accounts/*" element={<Navigate to="/admin/staff" replace />} />

          {/* Tổng quan (ADMIN, BQT, STAFF có quyền xem tổng quan) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['users.view', 'tickets.view_all', 'reports.view']}
              />
            }
          >
            <Route path="/dashboard" element={<DashboardPage />} />
          </Route>

          {/* 4 trang Quản trị hệ thống mới (Prompt 2) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF']}
                requiredAnyPermissions={['users.view', 'staff.manage_departments']}
              />
            }
          >
            <Route path="/admin/staff" element={<AdminStaffPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF']}
                requiredAnyPermissions={['users.manage_permissions']}
              />
            }
          >
            <Route path="/admin/staff/permissions" element={<AdminStaffPermissionsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'BQT', 'STAFF']}
                requiredAnyPermissions={['audit_logs.view']}
              />
            }
          >
            <Route path="/admin/audit-logs" element={<AdminAuditLogsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'BQT', 'STAFF']}
                requiredAnyPermissions={['settings.view', 'settings.manage_settings']}
              />
            }
          >
            <Route path="/admin/settings" element={<AdminSettingsPage />} />
          </Route>

          {/* Vận hành tòa nhà (Permission-driven) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['residents.view', 'rooms.create']}
              />
            }
          >
            <Route path="/residents" element={<ResidentsPage />} />
          </Route>

          {/* Trung tâm Cảnh báo Khẩn cấp (Prompt 3) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['emergency.view']}
              />
            }
          >
            <Route path="/emergency" element={<EmergencyCenterPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['tickets.view_all', 'tickets.assign', 'quotes.create', 'quotes.view']}
              />
            }
          >
            <Route path="/tickets" element={<TicketDispatchPage />} />
            <Route path="/tickets/dispatch" element={<TicketDispatchPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['invoices.view_all', 'invoices.create', 'invoices.reconcile']}
              />
            }
          >
            <Route path="/billing" element={<BillingManagerPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['feedback.view', 'feedback.reply']}
              />
            }
          >
            <Route path="/feedback" element={<FeedbackManagementPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN']}
                requiredAnyPermissions={['notifications.create']}
              />
            }
          >
            <Route path="/announcements" element={<AnnouncementsPage />} />
          </Route>

          {/* Công việc Kỹ thuật (STAFF/TECHNICAL có workorders.update / workorders.materials) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF']}
                requiredAnyPermissions={['workorders.update', 'workorders.materials']}
              />
            }
          >
            <Route path="/technician/tasks" element={<TechnicianTasksPage />} />
            <Route path="/technician/notifications" element={<TechnicianNotificationsPage />} />
          </Route>

          {/* Trung tâm thông báo & Tài khoản cá nhân */}
          <Route path="/notifications" element={<NotificationsCenterPage />} />
          <Route path="/account" element={<AccountSecurityPage />} />

          {/* Cổng Cư dân (RESIDENT) */}
          <Route element={<RequireRole allowedRoles={['RESIDENT']} />}>
            <Route path="/resident/profile" element={<Navigate to="/resident/notifications" replace />} />
            <Route path="/resident/tickets" element={<ResidentTicketsPage />} />
            <Route path="/resident/emergency" element={<ResidentEmergencyPage />} />
            <Route path="/resident/invoices" element={<ResidentInvoicesPage />} />
            <Route path="/resident/feedback" element={<ResidentFeedbackPage />} />
            <Route path="/resident/notifications" element={<ResidentNotificationsPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};
