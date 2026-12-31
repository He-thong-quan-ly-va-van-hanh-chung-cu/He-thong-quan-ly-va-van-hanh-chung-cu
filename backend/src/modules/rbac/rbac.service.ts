// =========================================================================
// RBAC EFFECTIVE PERMISSION RESOLVER & SERVICE
// Quy tắc: Default (Role/Department) + GRANT - REVOKE (REVOKE luôn thắng GRANT)
// =========================================================================

import { PermissionOverrideEffect, Role, StaffDepartment } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
} from './rbac.catalog';

export interface PermissionOverrideEntry {
  id?: number;
  permissionKey: string;
  effect: PermissionOverrideEffect;
  expiresAt?: Date | string | null;
  reason?: string;
}

/**
 * Tính toán tập quyền hiệu lực (thuần — dùng được cả production và unit test).
 * - Không hỗ trợ wildcard '*'.
 * - Override đã hết hạn bị bỏ qua.
 * - REVOKE luôn thắng GRANT và quyền mặc định.
 */
export function computeEffectivePermissions(
  baseKeys: string[],
  overrides: PermissionOverrideEntry[],
  now: Date = new Date()
): string[] {
  const effective = new Set<string>(baseKeys.filter((k) => k && k !== '*'));
  const activeGrants = new Set<string>();
  const activeRevokes = new Set<string>();

  for (const ov of overrides) {
    if (!ov || !ov.permissionKey || ov.permissionKey === '*') continue;
    if (ov.expiresAt) {
      const exp = ov.expiresAt instanceof Date ? ov.expiresAt : new Date(ov.expiresAt);
      if (Number.isNaN(exp.getTime()) || exp.getTime() <= now.getTime()) {
        continue;
      }
    }
    if (ov.effect === PermissionOverrideEffect.REVOKE) {
      activeRevokes.add(ov.permissionKey);
    } else if (ov.effect === PermissionOverrideEffect.GRANT) {
      activeGrants.add(ov.permissionKey);
    }
  }

  for (const k of activeGrants) {
    effective.add(k);
  }
  for (const k of activeRevokes) {
    effective.delete(k);
  }

  return Array.from(effective).sort();
}

export function getFallbackBasePermissions(
  role: Role,
  department?: StaffDepartment | null
): string[] {
  if (role === Role.STAFF) {
    const dept = department ?? StaffDepartment.UNASSIGNED;
    return [...(DEFAULT_DEPARTMENT_PERMISSIONS[dept] || DEFAULT_DEPARTMENT_PERMISSIONS.UNASSIGNED)];
  }
  return [...(DEFAULT_ROLE_PERMISSIONS[role] || [])];
}

/**
 * Phân giải quyền hiệu lực trực tiếp từ PostgreSQL (không cache cũ để thu hồi có hiệu lực tức thì).
 */
export async function resolveEffectivePermissions(
  userId: number,
  role: Role,
  department?: StaffDepartment | null,
  dbClient: any = prisma
): Promise<{
  basePermissions: string[];
  overrides: Array<{
    id: number;
    permissionId: number;
    permissionKey: string;
    effect: PermissionOverrideEffect;
    reason: string;
    expiresAt: Date | null;
    createdAt: Date;
    grantedById: number | null;
    isExpired: boolean;
  }>;
  effectivePermissions: string[];
}> {
  // Fail-closed: legacy BQT role is decommissioned (ACTOR-3ACTOR-01) and receives zero effective permissions
  if (role === Role.BQT) {
    return { basePermissions: [], overrides: [], effectivePermissions: [] };
  }

  let basePermissions: string[] = [];

  if (role === Role.STAFF) {
    const dept = department ?? StaffDepartment.UNASSIGNED;
    if (typeof dbClient?.departmentPermission?.findMany === 'function') {
      try {
        const rows = await dbClient.departmentPermission.findMany({
          where: { department: dept },
          include: { permission: { select: { key: true } } },
        });
        if (Array.isArray(rows) && rows.length > 0) {
          basePermissions = rows
            .map((r: any) => r?.permission?.key)
            .filter((k: unknown): k is string => typeof k === 'string');
        } else {
          // Fail-closed: DB thật tồn tại bảng nhưng trả rỗng -> KHÔNG tự cấp lại quyền mặc định
          console.warn(
            `[RBAC Fail-Closed] DepartmentPermission trả về rỗng cho department=${dept}. Không fallback về catalog tĩnh.`
          );
          basePermissions = [];
        }
      } catch (err: any) {
        console.error(
          `[RBAC Fail-Closed] Lỗi truy vấn DepartmentPermission cho department=${dept}: ${String(err?.message || err)}`
        );
        return { basePermissions: [], overrides: [], effectivePermissions: [] };
      }
    } else {
      // Chỉ dùng fallback tĩnh khi mock/adapter không có bảng DepartmentPermission
      basePermissions = getFallbackBasePermissions(role, dept);
    }
  } else {
    if (typeof dbClient?.rolePermission?.findMany === 'function') {
      try {
        const rows = await dbClient.rolePermission.findMany({
          where: { role },
          include: { permission: { select: { key: true } } },
        });
        if (Array.isArray(rows) && rows.length > 0) {
          basePermissions = rows
            .map((r: any) => r?.permission?.key)
            .filter((k: unknown): k is string => typeof k === 'string');
        } else {
          // Fail-closed: DB thật tồn tại bảng nhưng trả rỗng -> KHÔNG tự cấp lại quyền mặc định
          console.warn(
            `[RBAC Fail-Closed] RolePermission trả về rỗng cho role=${role}. Không fallback về catalog tĩnh.`
          );
          basePermissions = [];
        }
      } catch (err: any) {
        console.error(
          `[RBAC Fail-Closed] Lỗi truy vấn RolePermission cho role=${role}: ${String(err?.message || err)}`
        );
        return { basePermissions: [], overrides: [], effectivePermissions: [] };
      }
    } else {
      // Chỉ dùng fallback tĩnh khi mock/adapter không có bảng RolePermission
      basePermissions = getFallbackBasePermissions(role, null);
    }
  }

  const now = new Date();
  let rawOverrides: any[] = [];
  if (typeof dbClient?.userPermissionOverride?.findMany === 'function') {
    try {
      rawOverrides = await dbClient.userPermissionOverride.findMany({
        where: { userId },
        include: { permission: { select: { key: true } } },
        orderBy: { createdAt: 'desc' },
      });
    } catch (err: any) {
      // Fail-closed: nếu không đọc được override (có thể chứa REVOKE), tuyệt đối không cấp quyền base
      console.error(
        `[RBAC Fail-Closed] Lỗi truy vấn UserPermissionOverride cho userId=${userId}: ${String(err?.message || err)}`
      );
      return { basePermissions: [], overrides: [], effectivePermissions: [] };
    }
  }

  const overrides = rawOverrides.map((ov: any) => {
    const expDate = ov.expiresAt ? new Date(ov.expiresAt) : null;
    const isExpired = Boolean(expDate && !Number.isNaN(expDate.getTime()) && expDate.getTime() <= now.getTime());
    return {
      id: ov.id,
      permissionId: ov.permissionId,
      permissionKey: String(ov.permission?.key || ''),
      effect: ov.effect as PermissionOverrideEffect,
      reason: ov.reason,
      expiresAt: expDate,
      createdAt: ov.createdAt,
      grantedById: ov.grantedById ?? null,
      isExpired,
    };
  });

  const effectivePermissions = computeEffectivePermissions(
    basePermissions,
    overrides.map((o) => ({
      permissionKey: o.permissionKey,
      effect: o.effect,
      expiresAt: o.expiresAt,
      reason: o.reason,
    })),
    now
  );

  return {
    basePermissions: Array.from(new Set(basePermissions)).sort(),
    overrides,
    effectivePermissions,
  };
}

/**
 * Helper kiểm tra Maker-Checker: người lập không được tự duyệt giao dịch do chính mình tạo.
 */
export function enforceMakerChecker(createdById: number | null | undefined, approverUserId: number): boolean {
  if (!createdById) return true;
  return createdById !== approverUserId;
}

export function userHasPermission(user: { permissions?: string[] } | undefined, permissionKey: string): boolean {
  if (!user || !Array.isArray(user.permissions)) return false;
  return user.permissions.includes(permissionKey);
}

export function userHasAnyPermission(
  user: { permissions?: string[] } | undefined,
  permissionKeys: string[]
): boolean {
  if (!user || !Array.isArray(user.permissions)) return false;
  return permissionKeys.some((k) => user.permissions!.includes(k));
}
