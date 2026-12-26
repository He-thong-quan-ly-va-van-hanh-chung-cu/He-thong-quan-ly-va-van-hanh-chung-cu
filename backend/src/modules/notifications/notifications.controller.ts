// =========================================================================
// BỘ ĐIỀU KHIỂN PHÂN HỆ THÔNG BÁO TÒA NHÀ (NOTIFICATIONS CONTROLLER — Prompt 8/10)
//   GET  /api/notifications
//   GET  /api/notifications/unread-count
//   GET  /api/notifications/activity
//   POST /api/notifications
//   POST /api/notifications/:id/read
//   POST /api/notifications/read-all
//   POST /api/notifications/activity/:activityKey/read
//   POST /api/notifications/activity/read-all
//   POST /api/notifications/activity/import-read-state
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, NotificationTargetScope } from '@prisma/client';
import { extractUser, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { ApiResponse } from '../../common/types/api-response';
import {
  validateActivityKey,
  validateCreateNotificationInput,
  validateImportReadStateInput,
  validateNotificationQuery,
} from './notifications.validator';
import { NotificationService } from './notifications.service';
import { resolveNotificationTargetRoomLabel } from './notification-audience.policy';
import { getRecentActivityWithReadState } from './activity.service';
import { buildAuditContextFromRequest, writeAuditLogSafe } from '../audit/audit.service';

const router = Router();

router.use(extractUser);

function handleControllerError(res: Response, label: string, err: any, fallbackMessage: string) {
  console.error(`[Notifications Controller Error - ${label}]:`, sanitizeForLog(String(err?.message || 'Unknown error')));
  const statusCode = err?.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
  return res.status(statusCode).json({
    success: false,
    data: null,
    message: statusCode < 500 && err?.message ? err.message : fallbackMessage,
  });
}

// GET /api/notifications/unread-count
router.get('/unread-count', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const counts = await NotificationService.getUnreadCount(req.user!);
    return res.status(200).json({
      success: true,
      data: counts,
      message: 'Lấy số lượng thông báo chưa đọc thành công.',
    });
  } catch (err: any) {
    return handleControllerError(res, 'GET /unread-count', err, 'Lỗi máy chủ khi đếm thông báo chưa đọc.');
  }
});

// GET /api/notifications/activity
router.get('/activity', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.floor(rawLimit))) : 20;
    const { items, unreadCount } = await getRecentActivityWithReadState(
      {
        id: user.id,
        role: user.role,
        department: user.department ?? null,
        roomId: user.roomId,
        permissions: user.permissions,
      },
      limit
    );
    return res.status(200).json({
      success: true,
      data: items,
      unreadCount,
      message: 'Lấy danh sách hoạt động mới thành công.',
    });
  } catch (err: any) {
    return handleControllerError(res, 'GET /activity', err, 'Lỗi máy chủ khi tải thông báo hoạt động.');
  }
});

// POST /api/notifications/activity/import-read-state (one-time legacy localStorage import)
router.post(
  '/activity/import-read-state',
  requireAuth,
  requirePermissions('notifications.view'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const v = validateImportReadStateInput(req.body);
      if (!v.isValid || !v.data) {
        return res.status(400).json({ success: false, data: null, message: v.error });
      }
      const result = await NotificationService.importLegacyActivityReadState(req.user!, v.data);
      return res.status(200).json({
        success: true,
        data: result,
        message: 'Import trạng thái đã đọc legacy thành công.',
      });
    } catch (err: any) {
      return handleControllerError(res, 'POST /activity/import-read-state', err, 'Lỗi máy chủ khi import trạng thái đọc.');
    }
  }
);

// POST /api/notifications/activity/read-all
router.post('/activity/read-all', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const before = typeof req.body?.before === 'string' ? req.body.before : null;
    const result = await NotificationService.markAllActivitiesRead(req.user!, before);
    return res.status(200).json({
      success: true,
      data: result,
      message: 'Đã đánh dấu tất cả hoạt động và thông báo là đã đọc.',
    });
  } catch (err: any) {
    return handleControllerError(res, 'POST /activity/read-all', err, 'Lỗi máy chủ khi đánh dấu đã đọc tất cả.');
  }
});

// POST /api/notifications/activity/:activityKey/read
router.post(
  '/activity/:activityKey/read',
  requireAuth,
  requirePermissions('notifications.view'),
  async (req: Request, res: Response) => {
    try {
      const check = validateActivityKey(req.params.activityKey);
      if (!check.isValid || !check.value) {
        return res.status(400).json({ success: false, data: null, message: check.error });
      }
      const result = await NotificationService.markActivityRead(req.user!, check.value);
      return res.status(200).json({
        success: true,
        data: result,
        message: 'Đã đánh dấu hoạt động là đã đọc.',
      });
    } catch (err: any) {
      return handleControllerError(res, 'POST /activity/:key/read', err, 'Lỗi máy chủ khi đánh dấu hoạt động đã đọc.');
    }
  }
);

// POST /api/notifications/read-all
router.post('/read-all', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const before = typeof req.body?.before === 'string' ? req.body.before : null;
    const result = await NotificationService.markAllNotificationsRead(req.user!, before);
    return res.status(200).json({
      success: true,
      data: result,
      message: 'Đã đánh dấu tất cả thông báo là đã đọc.',
    });
  } catch (err: any) {
    return handleControllerError(res, 'POST /read-all', err, 'Lỗi máy chủ khi đánh dấu đã đọc tất cả thông báo.');
  }
});

// POST /api/notifications/:id/read
router.post('/:id/read', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const notificationId = parsePositiveInt(req.params.id);
    if (!notificationId) {
      return res.status(400).json({ success: false, data: null, message: 'ID thông báo không hợp lệ.' });
    }
    const result = await NotificationService.markNotificationRead(req.user!, notificationId);
    return res.status(200).json({
      success: true,
      data: result,
      message: 'Đã đánh dấu thông báo là đã đọc.',
    });
  } catch (err: any) {
    return handleControllerError(res, 'POST /:id/read', err, 'Lỗi máy chủ khi đánh dấu thông báo đã đọc.');
  }
});

// GET /api/notifications
router.get('/', requireAuth, requirePermissions('notifications.view'), async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const query = validateNotificationQuery(req.query);
    const pag = parsePaginationParams(req.query.page, req.query.limit, { maxLimit: 50 });
    if (!pag.isValid) {
      return res.status(400).json({
        success: false,
        data: null,
        message: pag.error || 'Tham số phân trang không hợp lệ.',
      });
    }

    const result = await NotificationService.getNotifications({
      user,
      page: pag.page,
      limit: pag.limit,
      targetRoom: query.targetRoom,
      targetScope: query.targetScope,
      priority: query.priority,
      readStatus: query.readStatus,
      entityType: query.entityType,
      view: query.view,
    });

    const response: ApiResponse<typeof result.notifications> = {
      success: true,
      data: result.notifications,
      message: 'Lấy danh sách thông báo thành công.',
      pagination: result.pagination,
    };

    return res.status(200).json(response);
  } catch (err: any) {
    return handleControllerError(res, 'GET /', err, 'Lỗi máy chủ khi tải danh sách thông báo.');
  }
});

// POST /api/notifications
router.post(
  '/',
  requireAuth,
  requirePermissions('notifications.create'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const user = req.user!;
      const validation = validateCreateNotificationInput(req.body);
      if (!validation.isValid || !validation.data) {
        return res.status(400).json({
          success: false,
          data: null,
          message: validation.error || 'Dữ liệu thông báo không hợp lệ.',
        });
      }

      const notification = await NotificationService.createNotification({
        ...validation.data,
        authorId: user.id,
      });

      await writeAuditLogSafe({
        ...buildAuditContextFromRequest(req),
        action: 'NOTIFICATION_CREATE',
        entityType: 'Notification',
        entityId: notification.id,
        severity: AuditSeverity.INFO,
        afterData: {
          title: notification.title,
          targetScope: notification.targetScope,
          targetRoom: notification.targetRoom,
          targetRoomId: notification.targetRoomId,
          targetDepartment: notification.targetDepartment,
          targetRole: notification.targetRole,
          targetUserId: notification.targetUserId,
          priority: notification.priority,
        },
      });

      const scopeLabel = resolveNotificationTargetRoomLabel(notification);
      return res.status(201).json({
        success: true,
        data: notification,
        message:
          notification.targetScope === NotificationTargetScope.BUILDING
            ? 'Tạo và phát thông báo chung toàn tòa nhà thành công.'
            : `Tạo và gửi thông báo tới [${scopeLabel}] thành công.`,
      });
    } catch (err: any) {
      return handleControllerError(res, 'POST /', err, 'Lỗi máy chủ khi tạo thông báo.');
    }
  }
);

export default router;
