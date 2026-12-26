// ===================================================
// FRONTEND ROUTE GUARDS (RBAC, PERMISSION & PASSWORD CHANGE)
// ===================================================

import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { evaluateRouteAccess, getRootRedirectPath } from '../utils/auth';
import { UnauthorizedPage } from '../pages/UnauthorizedPage';
import { AppRole } from '../constants/menu';

/**
 * 1. RequireAuth: Bảo vệ các tuyến đường yêu cầu người dùng phải đăng nhập.
 *    Bắt buộc chuyển hướng tới /account?forcePasswordChange=1 nếu mustChangePassword = true.
 */
export const RequireAuth: React.FC = () => {
  const { activeUser: user, activeToken } = useAuth();
  const location = useLocation();
  const decision = evaluateRouteAccess(user, undefined, activeToken);

  if (decision.status === 302) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (decision.status === 403) {
    return <UnauthorizedPage standalone />;
  }

  if (
    user?.mustChangePassword &&
    location.pathname !== '/account'
  ) {
    return <Navigate to="/account?forcePasswordChange=1" replace />;
  }

  return <Outlet />;
};

interface RequireRoleProps {
  allowedRoles: AppRole[];
}

/**
 * 2. RequireRole: Kiểm soát phân quyền dựa trên vai trò thực tế từ Backend
 */
export const RequireRole: React.FC<RequireRoleProps> = ({ allowedRoles }) => {
  const { activeUser: user, activeToken } = useAuth();
  const decision = evaluateRouteAccess(user, allowedRoles, activeToken);

  if (decision.status === 302) {
    return <Navigate to="/login" replace />;
  }

  if (decision.status === 403) {
    return <UnauthorizedPage requiredRoles={allowedRoles} />;
  }

  return <Outlet />;
};

interface RequirePermissionProps {
  requiredAnyPermissions: string[];
  allowedRoles?: AppRole[];
}

/**
 * 2b. RequirePermission: Kiểm soát phân quyền theo mã Permission chuẩn (OR logic).
 */
export const RequirePermission: React.FC<RequirePermissionProps> = ({
  requiredAnyPermissions,
  allowedRoles,
}) => {
  const { activeUser: user, activeToken } = useAuth();
  const decision = evaluateRouteAccess(user, allowedRoles, activeToken, requiredAnyPermissions);

  if (decision.status === 302) {
    return <Navigate to="/login" replace />;
  }

  if (decision.status === 403) {
    return <UnauthorizedPage requiredRoles={allowedRoles} />;
  }

  return <Outlet />;
};

/**
 * 3. RootRedirect: Tự động điều hướng từ trang gốc '/' tới màn hình làm việc mặc định theo vai trò & phòng ban
 */
export const RootRedirect: React.FC = () => {
  const { activeUser: user } = useAuth();
  const targetPath = getRootRedirectPath(user?.role, user?.department ?? null, user?.permissions);
  return <Navigate to={targetPath} replace />;
};
