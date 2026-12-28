// =========================================================================
// QUẢN LÝ PHIÊN ĐĂNG NHẬP CÁ NHÂN (USER SESSIONS)
// GET /api/auth/sessions
// DELETE /api/auth/sessions/:sessionId
// POST /api/auth/sessions/revoke-others
// =========================================================================

import { Request, Response } from 'express';
import { AuditSeverity } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { buildAuditContextFromRequest, writeAuditLogSafe } from '../../audit/audit.service';
import {
  disconnectOtherUserSockets,
  disconnectSessionSockets,
} from '../../notifications/notifications.socket';

export async function listMySessionsHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const sessions = await prisma.userSession.findMany({
      where: {
        userId: currentUser.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: {
        sessionId: true,
        userAgent: true,
        ipAddress: true,
        lastActiveAt: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    const data = sessions.map((s) => ({
      ...s,
      isCurrent: Boolean(currentUser.sessionId && s.sessionId === currentUser.sessionId),
    }));

    return res.status(200).json({
      success: true,
      data,
      message: 'Lấy danh sách phiên đăng nhập thành công.',
    });
  } catch (error: any) {
    console.error('[Auth Sessions Error - GET /sessions]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy danh sách phiên đăng nhập.',
    });
  }
}

export async function revokeMySessionHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    const targetSessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId.trim() : '';
    if (!targetSessionId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Mã phiên đăng nhập (sessionId) không hợp lệ.',
      });
    }

    const existing = await prisma.userSession.findFirst({
      where: { sessionId: targetSessionId, userId: currentUser.id },
      select: { sessionId: true, revokedAt: true },
    });

    if (!existing) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy phiên đăng nhập thuộc tài khoản của bạn.',
      });
    }

    if (!existing.revokedAt) {
      await prisma.userSession.update({
        where: { sessionId: targetSessionId },
        data: { revokedAt: new Date(), revokeReason: 'REVOKED_BY_USER' },
      });
      await disconnectSessionSockets(targetSessionId, 'SESSION_REVOKED');
    }

    void writeAuditLogSafe({
      ...buildAuditContextFromRequest(req),
      action: 'SESSION_REVOKED',
      entityType: 'UserSession',
      entityId: targetSessionId,
      severity: AuditSeverity.INFO,
    });

    return res.status(200).json({
      success: true,
      data: {
        sessionId: targetSessionId,
        wasCurrent: Boolean(currentUser.sessionId && targetSessionId === currentUser.sessionId),
      },
      message: 'Đã thu hồi phiên đăng nhập thành công.',
    });
  } catch (error: any) {
    console.error('[Auth Sessions Error - DELETE /sessions/:sessionId]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi thu hồi phiên đăng nhập.',
    });
  }
}

export async function revokeOtherSessionsHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;
    if (!currentUser.sessionId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Phiên hiện tại không hỗ trợ giữ lại riêng lẻ. Vui lòng đăng xuất và đăng nhập lại.',
      });
    }

    const result = await prisma.userSession.updateMany({
      where: {
        userId: currentUser.id,
        revokedAt: null,
        sessionId: { not: currentUser.sessionId },
      },
      data: {
        revokedAt: new Date(),
        revokeReason: 'REVOKED_OTHER_DEVICES',
      },
    });

    await disconnectOtherUserSockets(currentUser.id, currentUser.sessionId, 'SESSION_REVOKED');

    void writeAuditLogSafe({
      ...buildAuditContextFromRequest(req),
      action: 'SESSIONS_REVOKED_OTHERS',
      entityType: 'User',
      entityId: currentUser.id,
      severity: AuditSeverity.INFO,
      afterData: { revokedCount: result.count },
    });

    return res.status(200).json({
      success: true,
      data: { revokedCount: result.count },
      message: `Đã đăng xuất ${result.count} thiết bị/phiên khác.`,
    });
  } catch (error: any) {
    console.error('[Auth Sessions Error - POST /sessions/revoke-others]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi đăng xuất các thiết bị khác.',
    });
  }
}
