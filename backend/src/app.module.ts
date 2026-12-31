// ===================================================================
// FILE LINK TẬP TRUNG TOÀN BỘ CÁC MODULE BACKEND VÀO ỨNG DỤNG
// Phụ trách duyệt: Đặng Hoàng (Leader)
// Thành viên KHÔNG tự ý sửa file này, chỉ code trong module của mình!
// ===================================================================

import { Router } from 'express';
// 1. Modules của Đặng Hoàng
import authRoutes from './modules/auth/auth.controller';
import usersRoutes, { residentsRouter } from './modules/users/users.controller';
import notificationsRoutes from './modules/notifications/notifications.controller';
import roomsRoutes from './modules/rooms/rooms.controller';

// 2. Modules của Hiếu
import ticketsRoutes, { technicianTicketsRouter } from './modules/tickets/tickets.controller';
import invoicesRoutes from './modules/invoices/invoices.controller';
import feedbackRoutes from './modules/feedback/feedback.controller';

// 3. Modules Tải lên Đa phương tiện Cloudinary của Việt Hoàng
import mediaRoutes from './modules/media/media.controller';

// 4. Modules RBAC, Audit Log, Building Settings & Emergency (Prompt 2–3/10)
import rbacRoutes from './modules/rbac/rbac.controller';
import auditRoutes from './modules/audit/audit.controller';
import settingsRoutes from './modules/settings/settings.controller';
import emergencyRoutes from './modules/emergency/emergency.controller';

// 5. Modules Finance Core, Tariffs, Utility Meters, Expenses, Budgets & Periods (Prompt 4/10)
import financeReportsRoutes from './modules/finance/finance-reports.controller';
import tariffsRoutes from './modules/finance/tariffs.controller';
import metersRoutes from './modules/finance/meters.controller';
import expensesRoutes from './modules/finance/expenses.controller';
import budgetsRoutes from './modules/finance/budgets.controller';
import periodsRoutes from './modules/finance/periods.controller';

// 6. Modules Households, Vehicles & Building Documents (Prompt 5/10)
import householdsRoutes from './modules/households/households.controller';
import vehiclesRoutes from './modules/vehicles/vehicles.controller';
import documentsRoutes from './modules/documents/documents.controller';

// 7. Modules Assets, Preventive Maintenance, Inventory, Vendors & Contracts (Prompt 6/10)
import assetsRoutes from './modules/assets/assets.controller';
import maintenanceRoutes from './modules/maintenance/maintenance.controller';
import inventoryRoutes from './modules/inventory/inventory.controller';
import vendorsRoutes from './modules/vendors/vendors.controller';
import contractsRoutes from './modules/contracts/contracts.controller';

// 8. Modules Shifts, Checklists, Visitors & Security Logs (Prompt 7/10)
import shiftsRoutes from './modules/shifts/shifts.controller';
import checklistsRoutes from './modules/checklists/checklists.controller';
import visitorsRoutes from './modules/visitors/visitors.controller';
import securityLogsRoutes from './modules/security-logs/security-logs.controller';

// 9. Modules Reporting Center & BQT Oversight (Prompt 9/10)
import reportsRoutes from './modules/reports/reports.controller';
import bqtRoutes from './modules/bqt/bqt.controller';

// 10. Module AI Resident Assistant Retrieval (RAG Wave 2/4 — Retrieval-only)
import assistantRoutes from './modules/assistant/assistant.controller';

const rootRouter = Router();

// Link toàn bộ API theo đúng quy ước:
rootRouter.use('/auth', authRoutes);
rootRouter.use('/admin/users', usersRoutes);
rootRouter.use('/apartments/residents', residentsRouter);
rootRouter.use('/rooms', roomsRoutes);
rootRouter.use('/notifications', notificationsRoutes);
rootRouter.use('/media', mediaRoutes);
rootRouter.use('/admin/rbac', rbacRoutes);
rootRouter.use('/admin/audit-logs', auditRoutes);
rootRouter.use('/settings/building', settingsRoutes);
rootRouter.use('/emergency-alerts', emergencyRoutes);

rootRouter.use('/tickets', ticketsRoutes);
rootRouter.use('/technician/tickets', technicianTicketsRouter);
rootRouter.use('/invoices', invoicesRoutes);
rootRouter.use('/feedback', feedbackRoutes);

rootRouter.use('/finance/tariffs', tariffsRoutes);
rootRouter.use('/finance/expenses', expensesRoutes);
rootRouter.use('/finance/budgets', budgetsRoutes);
rootRouter.use('/finance/periods', periodsRoutes);
rootRouter.use('/finance', financeReportsRoutes);
rootRouter.use('/meters', metersRoutes);

rootRouter.use('/households', householdsRoutes);
rootRouter.use('/vehicles', vehiclesRoutes);
rootRouter.use('/documents', documentsRoutes);

rootRouter.use('/assets', assetsRoutes);
rootRouter.use('/maintenance', maintenanceRoutes);
rootRouter.use('/inventory', inventoryRoutes);
rootRouter.use('/vendors', vendorsRoutes);
rootRouter.use('/contracts', contractsRoutes);

rootRouter.use('/operations/shifts', shiftsRoutes);
rootRouter.use('/operations/checklists', checklistsRoutes);
rootRouter.use('/security/visitors', visitorsRoutes);
rootRouter.use('/security/logs', securityLogsRoutes);
rootRouter.use('/reports', reportsRoutes);
rootRouter.use('/bqt', bqtRoutes);
rootRouter.use('/assistant', assistantRoutes);

export default rootRouter;
