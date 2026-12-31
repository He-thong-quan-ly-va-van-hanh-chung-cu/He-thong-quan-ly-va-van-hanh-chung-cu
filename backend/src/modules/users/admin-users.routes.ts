import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  extractUser,
  requireAnyPermissions,
  requirePermissions,
  requireRoles,
} from '../../common/middleware/auth';
import { sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { approveResidentHandler } from './resident-actions.handlers';
import {
  getAdminUsersSummaryHandler,
  listAdminUsersHandler,
} from './handlers/admin-users-read.handlers';
import {
  createStaffUserHandler,
  updateAdminUserHandler,
  updateStaffDepartmentHandler,
  resetAdminUserPasswordHandler,
  updateAdminUserStatusHandler,
} from './handlers/admin-users-write.handlers';

// =========================================================================
// ROUTER 1: ADMIN USERS ROUTER (/api/admin/users)
// Quản lý nhân sự Ban quản lý theo phòng ban & tài khoản hệ thống (mô hình 3 actor)
// =========================================================================
export const adminUsersRouter = Router();

adminUsersRouter.use(extractUser);

adminUsersRouter.get('/summary', requirePermissions('users.view'), getAdminUsersSummaryHandler);
adminUsersRouter.get('/', requireAnyPermissions('users.view', 'tickets.assign'), listAdminUsersHandler);
adminUsersRouter.post('/', requirePermissions('users.create'), sensitiveActionRateLimiter, createStaffUserHandler);
adminUsersRouter.put('/:id/approve', requirePermissions('residents.approve'), approveResidentHandler);
adminUsersRouter.patch('/:id/department', requireRoles(Role.ADMIN), requirePermissions('staff.manage_departments'), sensitiveActionRateLimiter, updateStaffDepartmentHandler);
adminUsersRouter.put('/:id', requirePermissions('users.update'), updateAdminUserHandler);
adminUsersRouter.post('/:id/reset-password', requirePermissions('users.reset_password'), sensitiveActionRateLimiter, resetAdminUserPasswordHandler);
adminUsersRouter.patch('/:id/status', requirePermissions('users.archive'), sensitiveActionRateLimiter, updateAdminUserStatusHandler);
