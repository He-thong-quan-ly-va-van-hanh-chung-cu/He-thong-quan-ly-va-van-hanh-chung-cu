// =========================================================================
// RBAC & PERMISSION OVERRIDE MANAGEMENT ROUTER (/api/admin/rbac)
// Yêu cầu quyền users.manage_permissions; cấm nhân viên tự cấp/sửa quyền cho chính mình
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, PermissionOverrideEffect, Role } from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, requirePermissions, requireRoles } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { emitPermissionsUpdated } from '../notifications/notifications.socket';
import { NON_OVERRIDABLE_PERMISSIONS } from './rbac.catalog';
import { resolveEffectivePermissions } from './rbac.service';

const router = Router();

router.use(extractUser);

// Chỉ ADMIN được quản lý catalog/phân quyền (chặn chuỗi tự phân quyền giữa nhân viên STAFF)
router.get('/catalog', requireRoles(Role.ADMIN), requirePermissions('users.manage_permissions'), async (_req: Request, res: Response) => {
  try {
    const [permissions, rolePerms, deptPerms] = await Promise.all([
      prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] }),
      prisma.rolePermission.findMany({ include: { permission: { select: { key: true } } } }),
      prisma.departmentPermission.findMany({ include: { permission: { select: { key: true } } } }),
    ]);

    const byRole: Record<string, string[]> = {};
    for (const rp of rolePerms) {
      if (!byRole[rp.role]) byRole[rp.role] = [];
      byRole[rp.role].push(rp.permission.key);
    }

    const byDepartment: Record<string, string[]> = {};
    for (const dp of deptPerms) {
      if (!byDepartment[dp.department]) byDepartment[dp.department] = [];
      byDepartment[dp.department].push(dp.permission.key);
    }

    return res.status(200).json({
      success: true,
      data: {
        permissions,
        byRole,
        byDepartment,
      },
      message: 'Lấy danh mục quyền hệ thống thành công.',
    });
  } catch (error: any) {
    console.error('[RBAC Error - GET /catalog]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tải danh mục quyền.',
    });
  }
});

// GET /api/admin/rbac/users/:id/permissions — Xem quyền mặc định, override và effective của 1 user
router.get('/users/:id/permissions', requireRoles(Role.ADMIN), requirePermissions('users.manage_permissions'), async (req: Request, res: Response) => {
  try {
    const targetUserId = parsePositiveInt(req.params.id);
    if (!targetUserId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã người dùng không hợp lệ.' });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        username: true,
        fullName: true,
        role: true,
        department: true,
        isActive: true,
      },
    });

    if (!targetUser) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy người dùng.' });
    }

    const resolved = await resolveEffectivePermissions(
      targetUser.id,
      targetUser.role,
      targetUser.department
    );

    return res.status(200).json({
      success: true,
      data: {
        user: targetUser,
        ...resolved,
      },
      message: 'Lấy thông tin phân quyền thành công.',
    });
  } catch (error: any) {
    console.error('[RBAC Error - GET /users/:id/permissions]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tải phân quyền người dùng.',
    });
  }
});

// POST /api/admin/rbac/users/:id/overrides — Thêm GRANT hoặc REVOKE override (bắt buộc lý do)
router.post(
  '/users/:id/overrides',
  requireRoles(Role.ADMIN),
  requirePermissions('users.manage_permissions'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const targetUserId = parsePositiveInt(req.params.id);
      if (!targetUserId) {
        return res.status(400).json({ success: false, data: null, message: 'Mã người dùng không hợp lệ.' });
      }

      if (targetUserId === req.user!.id) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Không được tự cấp hoặc tự chỉnh sửa ghi đè quyền cho chính tài khoản của mình.',
        });
      }

      const permissionKey = typeof req.body?.permissionKey === 'string' ? req.body.permissionKey.trim() : '';
      const rawEffect = typeof req.body?.effect === 'string' ? req.body.effect.trim().toUpperCase() : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      const rawExpiresAt = req.body?.expiresAt;

      if (!permissionKey) {
        return res.status(400).json({ success: false, data: null, message: 'Vui lòng chọn mã quyền (permissionKey).' });
      }
      if (permissionKey.includes('*') || permissionKey.toUpperCase() === 'ALL_PERMISSIONS') {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Không cho phép cấp hoặc thu hồi quyền bằng ký tự đại diện (wildcard).',
        });
      }
      if (NON_OVERRIDABLE_PERMISSIONS.has(permissionKey)) {
        return res.status(403).json({
          success: false,
          data: null,
          message: `Quyền [${permissionKey}] không được phép cấp hoặc thu hồi qua UserPermissionOverride.`,
        });
      }
      if (rawEffect !== PermissionOverrideEffect.GRANT && rawEffect !== PermissionOverrideEffect.REVOKE) {
        return res.status(400).json({ success: false, data: null, message: 'Loại ghi đè phải là GRANT hoặc REVOKE.' });
      }
      if (reason.length < 5 || reason.length > 500) {
        return res.status(400).json({ success: false, data: null, message: 'Lý do thay đổi quyền phải từ 5 đến 500 ký tự.' });
      }

      let expiresAt: Date | null = null;
      if (rawExpiresAt !== undefined && rawExpiresAt !== null && String(rawExpiresAt).trim() !== '') {
        expiresAt = new Date(rawExpiresAt);
        if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
          return res.status(400).json({
            success: false,
            data: null,
            message: 'Thời hạn hết hiệu lực (expiresAt) phải là thời điểm trong tương lai.',
          });
        }
      }

      const [targetUser, permission] = await Promise.all([
        prisma.user.findUnique({
          where: { id: targetUserId },
          select: { id: true, username: true, role: true, department: true, isActive: true },
        }),
        prisma.permission.findUnique({ where: { key: permissionKey } }),
      ]);

      if (!targetUser) {
        return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy người dùng.' });
      }
      if (targetUser.role === Role.BQT) {
        return res.status(400).json({
          success: false,
          code: 'ROLE_DECOMMISSIONED',
          data: null,
          message: 'Vai trò BQT đã ngừng hoạt động; không thể cấp hoặc sửa ghi đè quyền cho tài khoản BQT lịch sử.',
        });
      }
      if (targetUser.isActive === false) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Không thể cấp hoặc sửa ghi đè quyền cho tài khoản đã bị vô hiệu hóa.',
        });
      }
      if (!permission) {
        return res.status(404).json({ success: false, data: null, message: `Không tìm thấy mã quyền [${permissionKey}].` });
      }

      const auditCtx = buildAuditContextFromRequest(req);
      const override = await prisma.$transaction(async (tx) => {
        const upserted = await tx.userPermissionOverride.upsert({
          where: {
            userId_permissionId_effect: {
              userId: targetUser.id,
              permissionId: permission.id,
              effect: rawEffect as PermissionOverrideEffect,
            },
          },
          update: {
            reason,
            expiresAt,
            grantedById: req.user!.id,
          },
          create: {
            userId: targetUser.id,
            permissionId: permission.id,
            effect: rawEffect as PermissionOverrideEffect,
            reason,
            expiresAt,
            grantedById: req.user!.id,
          },
          include: { permission: { select: { key: true } } },
        });

        await writeAuditLog(
          {
            ...auditCtx,
            action: rawEffect === PermissionOverrideEffect.GRANT ? 'PERMISSION_OVERRIDE_GRANT' : 'PERMISSION_OVERRIDE_REVOKE',
            entityType: 'UserPermissionOverride',
            entityId: upserted.id,
            severity: permission.isSensitive ? AuditSeverity.CRITICAL : AuditSeverity.WARNING,
            afterData: {
              targetUserId: targetUser.id,
              targetUsername: targetUser.username,
              permissionKey: permission.key,
              effect: rawEffect,
              expiresAt,
            },
            reason,
          },
          tx
        );

        return upserted;
      });

      emitPermissionsUpdated(targetUser.id);

      const updatedResolved = await resolveEffectivePermissions(
        targetUser.id,
        targetUser.role,
        targetUser.department
      );

      return res.status(200).json({
        success: true,
        data: {
          override,
          ...updatedResolved,
        },
        message: 'Cập nhật ghi đè quyền thành công.',
      });
    } catch (error: any) {
      console.error('[RBAC Error - POST /users/:id/overrides]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({
        success: false,
        data: null,
        message: 'Lỗi máy chủ khi cập nhật ghi đè quyền.',
      });
    }
  }
);

// DELETE /api/admin/rbac/users/:id/overrides/:overrideId — Gỡ bỏ ghi đè quyền cá nhân
router.delete(
  '/users/:id/overrides/:overrideId',
  requireRoles(Role.ADMIN),
  requirePermissions('users.manage_permissions'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const targetUserId = parsePositiveInt(req.params.id);
      const overrideId = parsePositiveInt(req.params.overrideId);
      if (!targetUserId || !overrideId) {
        return res.status(400).json({ success: false, data: null, message: 'Mã người dùng hoặc override không hợp lệ.' });
      }

      if (targetUserId === req.user!.id) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Không được tự gỡ bỏ ghi đè quyền của chính tài khoản mình.',
        });
      }

      const auditCtx = buildAuditContextFromRequest(req);
      const existing = await prisma.userPermissionOverride.findFirst({
        where: { id: overrideId, userId: targetUserId },
        include: { permission: { select: { key: true, isSensitive: true } } },
      });

      if (!existing) {
        return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy ghi đè quyền.' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.userPermissionOverride.delete({ where: { id: existing.id } });
        await writeAuditLog(
          {
            ...auditCtx,
            action: 'PERMISSION_OVERRIDE_REMOVED',
            entityType: 'UserPermissionOverride',
            entityId: existing.id,
            severity: existing.permission?.isSensitive ? AuditSeverity.WARNING : AuditSeverity.INFO,
            beforeData: {
              targetUserId,
              permissionKey: existing.permission?.key,
              effect: existing.effect,
              reason: existing.reason,
              expiresAt: existing.expiresAt,
            },
            reason: typeof req.body?.reason === 'string' && req.body.reason.trim()
              ? req.body.reason.trim()
              : 'Quản trị viên gỡ bỏ ghi đè quyền cá nhân',
          },
          tx
        );
      });

      emitPermissionsUpdated(targetUserId);

      return res.status(200).json({
        success: true,
        data: null,
        message: 'Đã gỡ bỏ ghi đè quyền cá nhân.',
      });
    } catch (error: any) {
      console.error('[RBAC Error - DELETE /users/:id/overrides/:overrideId]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({
        success: false,
        data: null,
        message: 'Lỗi máy chủ khi gỡ bỏ ghi đè quyền.',
      });
    }
  }
);

export default router;
