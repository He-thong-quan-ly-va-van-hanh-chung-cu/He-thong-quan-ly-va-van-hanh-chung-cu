import { Request, Response } from 'express';
import { AuditSeverity, Role, StaffDepartment } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { clearUserLoginLockoutsAsync } from '../../../common/middleware/rate-limit';
import { hashPassword } from '../../../common/utils/security';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { lockRoomsInOrderTx, recomputeRoomOccupancyTx } from '../../rooms/rooms.occupancy.service';
import {
  validateCreateStaffInput,
  validateUserIdParam,
  validateUpdateAdminUserInput,
  validateAdminResetPasswordInput,
} from '../users.validator';
import {
  disconnectUserSockets,
  emitActivityEvent,
  syncUserSocketDepartment,
} from '../../notifications/notifications.socket';

const ASSIGNABLE_DEPARTMENTS: StaffDepartment[] = [
  StaffDepartment.RECEPTION,
  StaffDepartment.TECHNICAL,
  StaffDepartment.SECURITY,
  StaffDepartment.ACCOUNTING,
  StaffDepartment.OPERATIONS,
  StaffDepartment.OTHER,
];

/**
 * POST /api/admin/users
 * Admin tạo tài khoản nhân viên cá nhân (STAFF + phòng ban) hoặc tài khoản BQT độc lập
 */
export async function createStaffUserHandler(req: Request, res: Response) {
  try {
    const validation = validateCreateStaffInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { username, password, fullName, role, department, phone, email, employeeCode, jobTitle, internalPhone } =
      validation.parsed;
    const hashedPassword = await hashPassword(password);
    const auditCtx = buildAuditContextFromRequest(req);

    const newUser = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username,
          password: hashedPassword,
          fullName,
          role,
          department,
          phone,
          email,
          isApproved: true,
          isActive: true,
          mustChangePassword: true, // Nhân viên mới buộc đổi MK ở lần đăng nhập đầu
          roomId: null,
          ...(role === Role.STAFF
            ? {
                staffProfile: {
                  create: {
                    employeeCode: employeeCode ?? null,
                    jobTitle: jobTitle ?? null,
                    internalPhone: internalPhone ?? null,
                    joinedAt: new Date(),
                  },
                },
              }
            : {}),
        },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          phone: true,
          email: true,
          isApproved: true,
          isActive: true,
          mustChangePassword: true,
          createdAt: true,
          staffProfile: true,
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'STAFF_CREATED',
          entityType: 'User',
          entityId: created.id,
          severity: AuditSeverity.WARNING,
          afterData: {
            username: created.username,
            fullName: created.fullName,
            role: created.role,
            department: created.department,
            employeeCode: created.staffProfile?.employeeCode ?? null,
            jobTitle: created.staffProfile?.jobTitle ?? null,
          },
        },
        tx
      );

      return created;
    });

    try {
      emitActivityEvent(
        { staffAll: true },
        {
          id: `user-${newUser.id}`,
          type: 'USER_CREATED',
          title: `Tài khoản mới: ${String(newUser.fullName || '').slice(0, 50)}`,
          description: `${newUser.username} · Vai trò: ${newUser.role}${newUser.department ? ` (${newUser.department})` : ''}`,
          createdAt: newUser.createdAt ? new Date(newUser.createdAt).toISOString() : new Date().toISOString(),
          actorUserId: req.user?.id ?? null,
          targetPathByRole: {
            ADMIN: '/admin/staff',
          },
        }
      );
    } catch {
      // Non-blocking activity emission
    }

    return res.status(201).json({
      success: true,
      data: newUser,
      message: 'Tạo tài khoản nhân viên thành công.',
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      const target = error?.meta?.target;
      if (Array.isArray(target) && target.includes('email')) {
        return res.status(409).json({
          success: false,
          data: null,
          message: 'Địa chỉ email đã được sử dụng bởi tài khoản khác.',
        });
      }
      if (Array.isArray(target) && target.includes('employeeCode')) {
        return res.status(409).json({
          success: false,
          data: null,
          message: 'Mã nhân viên (employeeCode) đã tồn tại trong hệ thống.',
        });
      }
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Tên đăng nhập hoặc email đã tồn tại trong hệ thống.',
      });
    }

    console.error('[Admin Users Error - POST /]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tạo tài khoản nhân viên.',
    });
  }
}

/**
 * PUT /api/admin/users/:id
 * Admin cập nhật thông tin cơ bản (họ tên, SĐT, email, hồ sơ nhân viên)
 */
export async function updateAdminUserHandler(req: Request, res: Response) {
  try {
    const paramValidation = validateUserIdParam(req.params.id);
    if (!paramValidation.isValid || !paramValidation.userId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: paramValidation.error || 'Mã định danh người dùng không hợp lệ.',
      });
    }

    const bodyValidation = validateUpdateAdminUserInput(req.body);
    if (!bodyValidation.isValid || !bodyValidation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: bodyValidation.errors.join('; '),
      });
    }

    const updateData: { fullName?: string; phone?: string | null; email?: string | null } = {};
    if (bodyValidation.parsed.fullName !== undefined) updateData.fullName = bodyValidation.parsed.fullName;
    if (bodyValidation.parsed.phone !== undefined) updateData.phone = bodyValidation.parsed.phone;
    if (bodyValidation.parsed.email !== undefined) updateData.email = bodyValidation.parsed.email;

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: paramValidation.userId },
        select: { id: true, username: true, fullName: true, phone: true, email: true, role: true, department: true },
      });
      if (!existing) return null;

      const updated = await tx.user.update({
        where: { id: paramValidation.userId },
        data: updateData,
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          phone: true,
          email: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          updatedAt: true,
          staffProfile: true,
        },
      });

      // Cập nhật StaffProfile nếu là STAFF và client có gửi jobTitle / internalPhone / employeeCode
      if (
        existing.role === Role.STAFF &&
        (req.body?.jobTitle !== undefined ||
          req.body?.internalPhone !== undefined ||
          req.body?.employeeCode !== undefined) &&
        typeof (tx as any)?.staffProfile?.upsert === 'function'
      ) {
        const profileData: Record<string, string | null> = {};
        if (req.body.jobTitle !== undefined) {
          profileData.jobTitle =
            typeof req.body.jobTitle === 'string' && req.body.jobTitle.trim()
              ? req.body.jobTitle.trim().slice(0, 100)
              : null;
        }
        if (req.body.internalPhone !== undefined) {
          profileData.internalPhone =
            typeof req.body.internalPhone === 'string' && req.body.internalPhone.trim()
              ? req.body.internalPhone.trim().slice(0, 30)
              : null;
        }
        if (req.body.employeeCode !== undefined) {
          profileData.employeeCode =
            typeof req.body.employeeCode === 'string' && req.body.employeeCode.trim()
              ? req.body.employeeCode.trim().slice(0, 40)
              : null;
        }
        if (Object.keys(profileData).length > 0) {
          await tx.staffProfile.upsert({
            where: { userId: existing.id },
            update: profileData,
            create: { userId: existing.id, ...profileData },
          });
        }
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'USER_UPDATED',
          entityType: 'User',
          entityId: existing.id,
          severity: AuditSeverity.INFO,
          beforeData: { fullName: existing.fullName, phone: existing.phone, email: existing.email },
          afterData: { fullName: updated.fullName, phone: updated.phone, email: updated.email },
        },
        tx
      );

      return updated;
    });

    if (!result) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }

    return res.status(200).json({
      success: true,
      data: result,
      message: 'Cập nhật thông tin tài khoản thành công.',
    });
  } catch (error: any) {
    if (error?.message?.startsWith('LEGACY_ROLE_LOCKED:')) {
      return res.status(400).json({
        success: false,
        code: 'ROLE_DECOMMISSIONED',
        data: null,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }
    if (error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Địa chỉ email hoặc mã nhân viên đã được sử dụng bởi tài khoản khác.',
      });
    }
    console.error('[Admin Users Error - PUT /:id]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi cập nhật thông tin tài khoản.',
    });
  }
}

/**
 * PATCH /api/admin/users/:id/department
 * Phân loại phòng ban cho tài khoản UNASSIGNED hoặc điều chuyển phòng ban nhân viên STAFF
 */
export async function updateStaffDepartmentHandler(req: Request, res: Response) {
  try {
    const paramValidation = validateUserIdParam(req.params.id);
    if (!paramValidation.isValid || !paramValidation.userId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã người dùng không hợp lệ.' });
    }

    const rawDept = typeof req.body?.department === 'string' ? req.body.department.trim().toUpperCase() : '';
    if (!rawDept || rawDept === StaffDepartment.UNASSIGNED || !ASSIGNABLE_DEPARTMENTS.includes(rawDept as StaffDepartment)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: `Phòng ban không hợp lệ. Chỉ cho phép: ${ASSIGNABLE_DEPARTMENTS.join(', ')}.`,
      });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const auditCtx = buildAuditContextFromRequest(req);

    const txResult = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: paramValidation.userId },
        select: { id: true, username: true, fullName: true, role: true, department: true },
      });
      if (!existing) throw new Error('USER_NOT_FOUND');
      if (existing.role !== Role.STAFF) {
        throw new Error(`NOT_STAFF:${existing.role}`);
      }

      const updated = await tx.user.update({
        where: { id: existing.id },
        data: { department: rawDept as StaffDepartment },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          isActive: true,
          updatedAt: true,
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'STAFF_DEPARTMENT_CHANGED',
          entityType: 'User',
          entityId: existing.id,
          severity: AuditSeverity.WARNING,
          beforeData: { department: existing.department },
          afterData: { department: updated.department },
          reason: reason || 'Phân loại / chuyển phòng ban nhân viên',
        },
        tx
      );

      return updated;
    });

    await syncUserSocketDepartment(txResult.id, txResult.role, txResult.department ?? null);

    return res.status(200).json({
      success: true,
      data: txResult,
      message: 'Cập nhật phòng ban nhân viên thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'USER_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tài khoản người dùng.' });
    }
    if (error?.message?.startsWith('NOT_STAFF:')) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Chỉ có thể phân phòng ban cho tài khoản nhân viên (STAFF).',
      });
    }
    console.error('[Admin Users Error - PATCH /:id/department]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi cập nhật phòng ban nhân viên.',
    });
  }
}

/**
 * POST /api/admin/users/:id/reset-password
 * Đặt lại mật khẩu tạm, bật mustChangePassword, xóa lockout, thu hồi toàn bộ UserSession & tokenVersion
 */
export async function resetAdminUserPasswordHandler(req: Request, res: Response) {
  try {
    const paramValidation = validateUserIdParam(req.params.id);
    if (!paramValidation.isValid || !paramValidation.userId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: paramValidation.error || 'Mã định danh người dùng không hợp lệ.',
      });
    }

    const targetUserId = paramValidation.userId;
    if (targetUserId === req.user!.id) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Vui lòng sử dụng chức năng Đổi mật khẩu cá nhân cho tài khoản đang đăng nhập.',
      });
    }

    const bodyValidation = validateAdminResetPasswordInput(req.body);
    if (!bodyValidation.isValid || !bodyValidation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: bodyValidation.errors.join('; '),
      });
    }

    const hashedPassword = await hashPassword(bodyValidation.parsed.newPassword);
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      if (typeof (tx as any)?.user?.findUnique === 'function') {
        const existingTarget = await tx.user.findUnique({
          where: { id: targetUserId },
          select: { id: true, role: true },
        });
        if (!existingTarget) return null;
        if (existingTarget.role === Role.BQT) {
          throw new Error('LEGACY_ROLE_LOCKED: Không thể đặt lại mật khẩu cho tài khoản BQT lịch sử đã ngừng hoạt động.');
        }
      }

      const user = await tx.user.update({
        where: { id: targetUserId },
        data: {
          password: hashedPassword,
          mustChangePassword: true,
          tokenVersion: { increment: 1 },
        },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          email: true,
          phone: true,
          mustChangePassword: true,
        },
      });

      if (typeof (tx as any)?.userSession?.updateMany === 'function') {
        await tx.userSession.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'PASSWORD_RESET_BY_ADMIN' },
        });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'USER_PASSWORD_RESET',
          entityType: 'User',
          entityId: targetUserId,
          severity: AuditSeverity.CRITICAL,
          afterData: { username: user.username, mustChangePassword: true },
          reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
        },
        tx
      );

      return user;
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }

    // DEF-13: Xóa lockout đăng nhập cũ (in-memory & Redis dùng chung) khi Admin reset mật khẩu
    const lockoutClear = await clearUserLoginLockoutsAsync([updated.username, updated.email, updated.phone], updated.id);
    await disconnectUserSockets(targetUserId, 'PASSWORD_RESET_BY_ADMIN');

    const lockoutPendingRetry = lockoutClear.redisCleared === false;
    return res.status(200).json({
      success: true,
      data: {
        id: updated.id,
        username: updated.username,
        fullName: updated.fullName,
        role: updated.role,
        department: updated.department,
        mustChangePassword: updated.mustChangePassword,
        lockoutCleared: !lockoutPendingRetry,
        lockoutClearStatus: lockoutPendingRetry ? 'PENDING_RETRY' : 'CLEARED',
      },
      message: lockoutPendingRetry
        ? 'Đã đặt lại mật khẩu tạm và thu hồi phiên cũ trong CSDL, nhưng CHƯA xóa được khóa đăng nhập trên Redis. Vui lòng thử xóa khóa lại khi Redis ổn định.'
        : 'Đã đặt lại mật khẩu tạm, xóa khóa đăng nhập và thu hồi toàn bộ phiên cũ của tài khoản.',
    });
  } catch (error: any) {
    if (error?.message?.startsWith('LEGACY_ROLE_LOCKED:')) {
      return res.status(400).json({
        success: false,
        code: 'ROLE_DECOMMISSIONED',
        data: null,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }
    console.error('[Admin Users Error - POST /:id/reset-password]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi đặt lại mật khẩu tài khoản.',
    });
  }
}

/**
 * PATCH /api/admin/users/:id/status
 * Vô hiệu hóa hoặc kích hoạt lại tài khoản (thu hồi toàn bộ session & socket khi khóa, giữ nguyên StaffProfile)
 */
export async function updateAdminUserStatusHandler(req: Request, res: Response) {
  try {
    const paramValidation = validateUserIdParam(req.params.id);
    if (!paramValidation.isValid || !paramValidation.userId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: paramValidation.error || 'Mã định danh người dùng không hợp lệ.',
      });
    }

    if (!req.body || typeof req.body !== 'object' || typeof req.body.isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Trường isActive phải là giá trị boolean (true hoặc false).',
      });
    }

    const targetUserId = paramValidation.userId;
    const targetIsActive = req.body.isActive;
    const actingAdminId = req.user!.id;

    if (!targetIsActive && targetUserId === actingAdminId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Quản trị viên không thể tự vô hiệu hóa chính tài khoản đang đăng nhập.',
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updatedUser = await prisma.$transaction(async (tx) => {
      if (!targetIsActive && typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN' AND "isActive" = true ORDER BY id ASC FOR UPDATE`;
      }

      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${targetUserId} FOR UPDATE`;
      }

      const existing = await tx.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, username: true, role: true, department: true, isActive: true, isApproved: true, roomId: true },
      });
      if (!existing) return null;

      if (existing.role === Role.BQT && targetIsActive) {
        throw new Error('LEGACY_ROLE_LOCKED: Vai trò BQT đã ngừng hoạt động; không thể kích hoạt lại tài khoản BQT lịch sử.');
      }

      if (existing.role === Role.RESIDENT && existing.roomId) {
        await lockRoomsInOrderTx(tx, [existing.roomId]);
        if (targetIsActive) {
          const roomCheck = await tx.room.findUnique({
            where: { id: existing.roomId },
            select: { id: true, isArchived: true },
          });
          if (roomCheck?.isArchived) {
            throw new Error('ROOM_ARCHIVED: Không thể kích hoạt lại cư dân đang gắn với căn hộ đã lưu trữ.');
          }
        }
      }

      if (!targetIsActive && existing.role === Role.ADMIN && existing.isActive !== false) {
        const remainingActiveAdmins = await tx.user.count({
          where: {
            role: Role.ADMIN,
            isActive: true,
            id: { not: targetUserId },
          },
        });
        if (remainingActiveAdmins === 0) {
          throw new Error('LAST_ACTIVE_ADMIN: Không thể vô hiệu hóa tài khoản Quản trị viên hoạt động cuối cùng.');
        }
      }

      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: {
          isActive: targetIsActive,
          ...(targetIsActive ? {} : { tokenVersion: { increment: 1 } }),
        },
        select: {
          id: true,
          username: true,
          fullName: true,
          role: true,
          department: true,
          phone: true,
          email: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          updatedAt: true,
        },
      });

      if (!targetIsActive && typeof (tx as any)?.userSession?.updateMany === 'function') {
        await tx.userSession.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'ACCOUNT_DEACTIVATED' },
        });
      }

      // DEF-12: Đồng bộ Room.status khi vô hiệu hóa hoặc kích hoạt lại tài khoản cư dân có phòng
      if (existing.role === Role.RESIDENT && existing.roomId) {
        await recomputeRoomOccupancyTx(tx, existing.roomId, { alreadyLocked: true });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: targetIsActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
          entityType: 'User',
          entityId: targetUserId,
          severity: AuditSeverity.CRITICAL,
          beforeData: { isActive: existing.isActive },
          afterData: { isActive: updated.isActive },
          reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
        },
        tx
      );

      return updated;
    });

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }

    if (!targetIsActive) {
      await disconnectUserSockets(targetUserId, 'ACCOUNT_DEACTIVATED');
    }

    return res.status(200).json({
      success: true,
      data: updatedUser,
      message: targetIsActive
        ? 'Kích hoạt lại tài khoản thành công.'
        : 'Vô hiệu hóa tài khoản thành công và đã thu hồi toàn bộ phiên đăng nhập.',
    });
  } catch (error: any) {
    if (error?.message?.startsWith('LEGACY_ROLE_LOCKED:')) {
      return res.status(400).json({
        success: false,
        code: 'ROLE_DECOMMISSIONED',
        data: null,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error?.message?.startsWith('LAST_ACTIVE_ADMIN:')) {
      return res.status(400).json({
        success: false,
        data: null,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error?.message?.startsWith('ROOM_ARCHIVED:')) {
      return res.status(409).json({
        success: false,
        data: null,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    console.error(
      '[Admin Users Error - PATCH /:id/status]:',
      sanitizeForLog(String(error?.message || 'Unknown error'))
    );
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi cập nhật trạng thái hoạt động tài khoản.',
    });
  }
}
