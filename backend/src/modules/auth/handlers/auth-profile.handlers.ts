import { Request, Response } from 'express';
import { AuditSeverity } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { comparePassword, hashPassword } from '../../../common/utils/security';
import { buildAuditContextFromRequest, writeAuditLogSafe } from '../../audit/audit.service';
import { resolveEffectivePermissions } from '../../rbac/rbac.service';
import { disconnectUserSockets } from '../../notifications/notifications.socket';
import { validateChangePasswordInput, validateUpdateOwnProfileInput } from '../auth.validator';

// =========================================================================
// 3. ĐỔI MẬT KHẨU TÀI KHOẢN (Xóa mustChangePassword, tăng tokenVersion, thu hồi UserSessions)
// POST /api/auth/change-password
// =========================================================================
export async function changePasswordHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;

    const validation = validateChangePasswordInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { currentPassword, newPassword } = validation.parsed;

    const user = await prisma.user.findUnique({ where: { id: currentUser.id } });
    if (!user) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }

    const isCurrentPasswordValid = await comparePassword(currentPassword, user.password);
    if (!isCurrentPasswordValid) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Mật khẩu hiện tại không chính xác.',
      });
    }

    const newHashedPassword = await hashPassword(newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: currentUser.id },
        data: {
          password: newHashedPassword,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
      });
      if (typeof (tx as any)?.userSession?.updateMany === 'function') {
        await tx.userSession.updateMany({
          where: { userId: currentUser.id, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGED' },
        });
      }
    });

    await disconnectUserSockets(currentUser.id, 'PASSWORD_CHANGED');

    void writeAuditLogSafe({
      ...buildAuditContextFromRequest(req),
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: currentUser.id,
      severity: AuditSeverity.WARNING,
    });

    res.json({
      success: true,
      data: null,
      message: 'Đổi mật khẩu thành công. Mật khẩu mới đã được cập nhật và các phiên đăng nhập cũ đã bị thu hồi.',
    });
  } catch (error: any) {
    console.error('[Auth Controller Error - POST /change-password]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi đổi mật khẩu. Vui lòng thử lại sau.',
    });
  }
}

// =========================================================================
// 4. XEM THÔNG TIN TÀI KHOẢN & QUYỀN HIỆU LỰC
// GET /api/auth/me
// =========================================================================
export async function getMeHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;

    const user = await prisma.user.findUnique({
      where: { id: currentUser.id },
      include: { room: true, staffProfile: true },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy thông tin tài khoản người dùng.',
      });
    }

    const resolvedPerms = await resolveEffectivePermissions(
      user.id,
      user.role,
      user.department ?? null,
      prisma
    );

    res.json({
      success: true,
      data: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        role: user.role,
        department: user.department ?? null,
        roomId: user.roomId,
        room: user.room
          ? {
              id: user.room.id,
              roomNumber: user.room.roomNumber,
              floor: user.room.floor,
              area: user.room.area,
              status: user.room.status,
            }
          : null,
        staffProfile: (user as any).staffProfile ?? null,
        isApproved: user.isApproved,
        isActive: user.isActive ?? true,
        mustChangePassword: Boolean(user.mustChangePassword),
        permissions: resolvedPerms.effectivePermissions,
        sessionId: currentUser.sessionId ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      message: 'Lấy thông tin tài khoản cá nhân thành công.',
    });
  } catch (error: any) {
    console.error('[Auth Controller Error - GET /me]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy thông tin tài khoản.',
    });
  }
}

// =========================================================================
// 5. TỰ CẬP NHẬT THÔNG TIN LIÊN HỆ CÁ NHÂN (SĐT & EMAIL)
// PUT /api/auth/me
// =========================================================================
export async function updateMeHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const validation = validateUpdateOwnProfileInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const updateData: { phone?: string | null; email?: string | null } = {};
    if (validation.parsed.phone !== undefined) updateData.phone = validation.parsed.phone;
    if (validation.parsed.email !== undefined) updateData.email = validation.parsed.email;

    const updatedUser = await prisma.user.update({
      where: { id: currentUser.id },
      data: updateData,
      include: { room: true, staffProfile: true },
    });

    const resolvedPerms = await resolveEffectivePermissions(
      updatedUser.id,
      updatedUser.role,
      updatedUser.department ?? null,
      prisma
    );

    return res.status(200).json({
      success: true,
      data: {
        id: updatedUser.id,
        username: updatedUser.username,
        fullName: updatedUser.fullName,
        email: updatedUser.email,
        phone: updatedUser.phone,
        role: updatedUser.role,
        department: updatedUser.department ?? null,
        roomId: updatedUser.roomId,
        room: updatedUser.room
          ? {
              id: updatedUser.room.id,
              roomNumber: updatedUser.room.roomNumber,
              floor: updatedUser.room.floor,
              area: updatedUser.room.area,
              status: updatedUser.room.status,
            }
          : null,
        staffProfile: (updatedUser as any).staffProfile ?? null,
        isApproved: updatedUser.isApproved,
        isActive: updatedUser.isActive ?? true,
        mustChangePassword: Boolean(updatedUser.mustChangePassword),
        permissions: resolvedPerms.effectivePermissions,
        createdAt: updatedUser.createdAt,
        updatedAt: updatedUser.updatedAt,
      },
      message: 'Cập nhật thông tin liên hệ thành công.',
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Địa chỉ email này đã được sử dụng bởi tài khoản khác.',
      });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng.',
      });
    }
    console.error('[Auth Controller Error - PUT /me]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi cập nhật thông tin liên hệ.',
    });
  }
}
