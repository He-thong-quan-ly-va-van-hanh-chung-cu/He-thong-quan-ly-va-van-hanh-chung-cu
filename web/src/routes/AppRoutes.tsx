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
const ResidentDashboardPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentDashboardPage').then((m) => ({ default: m.ResidentDashboardPage }))
);
const ResidentMetersPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentMetersPage').then((m) => ({ default: m.ResidentMetersPage }))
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
const ResidentApartmentPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentApartmentPage').then((m) => ({ default: m.ResidentApartmentPage }))
);
const ResidentDocumentsPage = React.lazy(() =>
  import('../pages/resident-portal/ResidentDocumentsPage').then((m) => ({ default: m.ResidentDocumentsPage }))
);
const HouseholdsPage = React.lazy(() =>
  import('../pages/households/HouseholdsPage').then((m) => ({ default: m.HouseholdsPage }))
);
const VehiclesPage = React.lazy(() =>
  import('../pages/vehicles/VehiclesPage').then((m) => ({ default: m.VehiclesPage }))
);
const DocumentsPage = React.lazy(() =>
  import('../pages/documents/DocumentsPage').then((m) => ({ default: m.DocumentsPage }))
);
const KnowledgeBaseAdminPage = React.lazy(() =>
  import('../pages/knowledge-base/KnowledgeBaseAdminPage').then((m) => ({ default: m.KnowledgeBaseAdminPage }))
);
const AssetsPage = React.lazy(() =>
  import('../pages/assets/AssetsPage').then((m) => ({ default: m.AssetsPage }))
);
const MaintenancePage = React.lazy(() =>
  import('../pages/maintenance/MaintenancePage').then((m) => ({ default: m.MaintenancePage }))
);
const InventoryPage = React.lazy(() =>
  import('../pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage }))
);
const VendorsPage = React.lazy(() =>
  import('../pages/vendors/VendorsPage').then((m) => ({ default: m.VendorsPage }))
);
const ContractsPage = React.lazy(() =>
  import('../pages/contracts/ContractsPage').then((m) => ({ default: m.ContractsPage }))
);
const ShiftsPage = React.lazy(() =>
  import('../pages/operations/ShiftsPage').then((m) => ({ default: m.ShiftsPage }))
);
const ChecklistsPage = React.lazy(() =>
  import('../pages/operations/ChecklistsPage').then((m) => ({ default: m.ChecklistsPage }))
);
const VisitorsPage = React.lazy(() =>
  import('../pages/security/VisitorsPage').then((m) => ({ default: m.VisitorsPage }))
);
const SecurityPatrolsPage = React.lazy(() =>
  import('../pages/security/SecurityPatrolsPage').then((m) => ({ default: m.SecurityPatrolsPage }))
);
const EmergencyCenterPage = React.lazy(() =>
  import('../pages/EmergencyCenterPage').then((m) => ({ default: m.EmergencyCenterPage }))
);
const FinanceOverviewPage = React.lazy(() =>
  import('../pages/finance/FinanceOverviewPage').then((m) => ({ default: m.FinanceOverviewPage }))
);
const FeeTariffsPage = React.lazy(() =>
  import('../pages/finance/FeeTariffsPage').then((m) => ({ default: m.FeeTariffsPage }))
);
const DebtAgingPage = React.lazy(() =>
  import('../pages/finance/DebtAgingPage').then((m) => ({ default: m.DebtAgingPage }))
);
const ExpensesPage = React.lazy(() =>
  import('../pages/finance/ExpensesPage').then((m) => ({ default: m.ExpensesPage }))
);
const BudgetsPage = React.lazy(() =>
  import('../pages/finance/BudgetsPage').then((m) => ({ default: m.BudgetsPage }))
);
const AccountingPeriodsPage = React.lazy(() =>
  import('../pages/finance/AccountingPeriodsPage').then((m) => ({ default: m.AccountingPeriodsPage }))
);
const UtilityMetersPage = React.lazy(() =>
  import('../pages/finance/UtilityMetersPage').then((m) => ({ default: m.UtilityMetersPage }))
);
const ReportsCenterPage = React.lazy(() =>
  import('../pages/ReportsCenterPage').then((m) => ({ default: m.ReportsCenterPage }))
);
const BqtOversightPage = React.lazy(() =>
  import('../pages/BqtOversightPage').then((m) => ({ default: m.BqtOversightPage }))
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
                allowedRoles={['ADMIN']}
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

          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF']}
                requiredAnyPermissions={['documents.manage', 'documents.review', 'documents.publish', 'documents.withdraw']}
              />
            }
          >
            <Route path="/admin/knowledge-base" element={<KnowledgeBaseAdminPage />} />
          </Route>

          {/* Vận hành tòa nhà (Permission-driven) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['rooms.create', 'rooms.update', 'rooms.archive', 'rooms.restore', 'residents.view']}
              />
            }
          >
            <Route path="/rooms" element={<ResidentsPage initialTab="ROOMS" />} />
          </Route>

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

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['households.view', 'households.create', 'households.approve']}
              />
            }
          >
            <Route path="/households" element={<HouseholdsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['vehicles.view', 'vehicles.create', 'vehicles.approve', 'vehicles.revoke']}
              />
            }
          >
            <Route path="/vehicles" element={<VehiclesPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['documents.view', 'documents.manage', 'documents.publish']}
              />
            }
          >
            <Route path="/documents" element={<DocumentsPage />} />
          </Route>

          {/* Tài sản, Bảo trì định kỳ, Kho, Nhà cung cấp & Hợp đồng (Prompt 6/10) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['assets.view', 'assets.create', 'assets.update']}
              />
            }
          >
            <Route path="/assets" element={<AssetsPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['maintenance.view', 'maintenance.manage', 'maintenance.execute']}
              />
            }
          >
            <Route path="/maintenance" element={<MaintenancePage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['inventory.view', 'inventory.manage', 'inventory.receipt', 'inventory.issue']}
              />
            }
          >
            <Route path="/inventory" element={<InventoryPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['vendors.view', 'vendors.manage']}
              />
            }
          >
            <Route path="/vendors" element={<VendorsPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['contracts.view', 'contracts.create', 'contracts.approve']}
              />
            }
          >
            <Route path="/contracts" element={<ContractsPage />} />
          </Route>

          {/* Ca trực, Checklist, Khách & An ninh (Prompt 7/10) */}
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['shifts.view', 'shifts.manage', 'shifts.assign']}
              />
            }
          >
            <Route path="/operations/shifts" element={<ShiftsPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['checklists.view', 'checklists.manage_templates', 'checklists.execute']}
              />
            }
          >
            <Route path="/operations/checklists" element={<ChecklistsPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['visitors.view', 'visitors.register', 'visitors.check_in']}
              />
            }
          >
            <Route path="/security/visitors" element={<VisitorsPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'STAFF', 'BQT']}
                requiredAnyPermissions={['security_logs.view', 'security_logs.create']}
              />
            }
          >
            <Route path="/security/patrols" element={<SecurityPatrolsPage />} />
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
                allowedRoles={['BQT']}
                requiredAnyPermissions={['finance.approve', 'reports.view']}
              />
            }
          >
            <Route path="/bqt" element={<BqtOversightPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['ADMIN', 'BQT', 'STAFF']}
                requiredAnyPermissions={['reports.view']}
              />
            }
          >
            <Route path="/reports" element={<ReportsCenterPage />} />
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
            <Route path="/finance/invoices" element={<BillingManagerPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['invoices.view_all', 'finance.approve']}
              />
            }
          >
            <Route path="/finance" element={<FinanceOverviewPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['tariffs.view', 'tariffs.create', 'tariffs.approve']}
              />
            }
          >
            <Route path="/finance/tariffs" element={<FeeTariffsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['invoices.view_all']}
              />
            }
          >
            <Route path="/finance/debt" element={<DebtAgingPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['expenses.view', 'expenses.create', 'expenses.approve']}
              />
            }
          >
            <Route path="/finance/expenses" element={<ExpensesPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['budgets.view', 'budgets.manage', 'budgets.approve']}
              />
            }
          >
            <Route path="/finance/budgets" element={<BudgetsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['accounting_periods.view', 'accounting_periods.manage', 'accounting_periods.reopen']}
              />
            }
          >
            <Route path="/finance/periods" element={<AccountingPeriodsPage />} />
          </Route>

          <Route
            element={
              <RequirePermission
                allowedRoles={['STAFF', 'ADMIN', 'BQT']}
                requiredAnyPermissions={['meters.view', 'meters.read', 'meters.approve']}
              />
            }
          >
            <Route path="/meters" element={<UtilityMetersPage />} />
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
            <Route path="/resident/profile" element={<Navigate to="/resident/dashboard" replace />} />
            <Route path="/resident/dashboard" element={<ResidentDashboardPage />} />
            <Route path="/resident/apartment" element={<ResidentApartmentPage />} />
            <Route path="/resident/documents" element={<ResidentDocumentsPage />} />
            <Route path="/resident/tickets" element={<ResidentTicketsPage />} />
            <Route path="/resident/emergency" element={<ResidentEmergencyPage />} />
            <Route path="/resident/invoices" element={<ResidentInvoicesPage />} />
            <Route path="/resident/meters" element={<ResidentMetersPage />} />
            <Route path="/resident/feedback" element={<ResidentFeedbackPage />} />
            <Route path="/resident/notifications" element={<ResidentNotificationsPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};
