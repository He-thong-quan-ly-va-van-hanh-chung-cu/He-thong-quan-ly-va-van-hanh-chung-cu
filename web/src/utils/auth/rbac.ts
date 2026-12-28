import {
  WEB_PORTAL_ROLES,
  MAX_BCRYPT_PASSWORD_BYTES,
  type AppRole,
  type StaffDepartment,
  type StoredUser,
  type RouteAccessDecision,
} from './types.ts';

export const DEPARTMENT_DISPLAY_NAMES: Record<StaffDepartment, string> = {
  RECEPTION: 'Lễ tân & CSKH',
  TECHNICAL: 'Kỹ thuật',
  SECURITY: 'An ninh',
  ACCOUNTING: 'Kế toán',
  OPERATIONS: 'Vận hành',
  OTHER: 'Khác',
  UNASSIGNED: 'Chưa phân phòng ban',
};

export function getDepartmentDisplayName(department?: StaffDepartment | string | null): string {
  if (!department) return '';
  return DEPARTMENT_DISPLAY_NAMES[department as StaffDepartment] ?? department;
}

export function hasPermission(user: StoredUser | null | undefined, permissionKey: string): boolean {
  if (!user || !Array.isArray(user.permissions)) return false;
  return user.permissions.includes(permissionKey);
}

export function hasAnyPermission(
  user: StoredUser | null | undefined,
  permissionKeys: string[]
): boolean {
  if (!user || !Array.isArray(user.permissions)) return false;
  return permissionKeys.some((key) => user.permissions!.includes(key));
}

export function validateWebPassword(password: string, fieldLabel = 'Mật khẩu'): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return `${fieldLabel} không được để trống.`;
  }
  if (!password.trim()) {
    return `${fieldLabel} không được chỉ gồm khoảng trắng.`;
  }
  if (password.length < 6) {
    return `${fieldLabel} phải có ít nhất 6 ký tự.`;
  }
  const utf8Bytes = new TextEncoder().encode(password).length;
  if (utf8Bytes > MAX_BCRYPT_PASSWORD_BYTES) {
    return `${fieldLabel} vượt quá giới hạn tối đa ${MAX_BCRYPT_PASSWORD_BYTES} byte UTF-8.`;
  }
  return null;
}

/**
 * Đường dẫn điều hướng mặc định sau đăng nhập theo vai trò và phòng ban
 */
export function getRootRedirectPath(
  role?: AppRole,
  department?: StaffDepartment | null,
  permissions?: string[]
): string {
  switch (role) {
    case 'ADMIN':
      return '/dashboard';
    case 'BQT':
      return '/dashboard';
    case 'STAFF':
      if (department === 'TECHNICAL') return '/technician/tasks';
      if (department === 'ACCOUNTING') return '/billing';
      if (department === 'SECURITY') return '/emergency';
      if (department === 'RECEPTION' || department === 'OPERATIONS') return '/dashboard';
      if (Array.isArray(permissions) && permissions.includes('invoices.view_all')) return '/billing';
      if (Array.isArray(permissions) && permissions.includes('workorders.update')) return '/technician/tasks';
      if (Array.isArray(permissions) && permissions.includes('tickets.view_all')) return '/dashboard';
      return '/notifications';
    case 'RESIDENT':
      return '/resident/notifications';
    default:
      return '/login';
  }
}

/**
 * Đánh giá phân quyền truy cập tuyến đường cho RouteGuard (Production & Test dùng chung)
 */
export function evaluateRouteAccess(
  user: StoredUser | null,
  allowedRoles?: AppRole[],
  token?: string | null,
  requiredAnyPermissions?: string[]
): RouteAccessDecision {
  if (!token || !user || !user.role) {
    return { allowed: false, status: 302, redirect: '/login', reason: 'UNAUTHENTICATED' };
  }

  if (!WEB_PORTAL_ROLES.includes(user.role)) {
    return { allowed: false, status: 403, reason: 'INVALID_ROLE' };
  }

  if (user.isActive === false || (user.role === 'RESIDENT' && user.isApproved === false)) {
    return { allowed: false, status: 403, reason: 'ACCOUNT_INACTIVE_OR_UNAPPROVED' };
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return { allowed: false, status: 403, reason: 'ROLE_UNAUTHORIZED' };
  }

  if (requiredAnyPermissions && requiredAnyPermissions.length > 0) {
    if (!hasAnyPermission(user, requiredAnyPermissions)) {
      return { allowed: false, status: 403, reason: 'MISSING_PERMISSION' };
    }
  }

  return { allowed: true, status: 200 };
}
