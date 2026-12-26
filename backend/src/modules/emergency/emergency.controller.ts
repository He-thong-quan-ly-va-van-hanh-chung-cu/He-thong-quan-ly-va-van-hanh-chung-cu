// =========================================================================
// ROUTER CẢNH BÁO KHẨN CẤP (/api/emergency-alerts)
// - Độc lập hoàn toàn với Ticket
// - Hỗ trợ SOS và FIRE_ALARM
// - TUYỆT ĐỐI KHÔNG có endpoint xóa cảnh báo
// - LƯU Ý: Chỉ gửi cảnh báo nội bộ, KHÔNG tự động gọi 114/113/115 hoặc tủ báo cháy vật lý
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  EmergencyAlertStatus,
  EmergencyAlertType,
  Role,
  StaffDepartment,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
  requireRoles,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { emergencyTriggerRateLimiter } from '../../common/middleware/rate-limit';
import {
  executeWithIdempotency,
  extractIdempotencyKeyHeader,
  IdempotencyValidationError,
} from '../../common/utils/idempotency';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { emitEmergencyAlert } from '../notifications/notifications.socket';
import {
  buildEmergencySocketPayload,
  canUserViewEmergencyAlert,
  EMERGENCY_ALERT_INCLUDE,
  serializeEmergencyForViewer,
} from './emergency.service';
import {
  canTransitionEmergencyStatus,
  isValidEmergencyStatus,
  isValidEmergencyType,
  validateResolveEmergencyInput,
  validateTriggerEmergencyInput,
} from './emergency.validator';

const router = Router();

router.use(extractUser);
router.use(requireAuth);

/**
 * POST /api/emergency-alerts — Cư dân kích hoạt SOS hoặc FIRE_ALARM
 * Backend tự lấy triggeredById & roomId từ DB principal (chống giả mạo tuyệt đối).
 */
router.post(
  '/',
  requireRoles(Role.RESIDENT),
  requirePermissions('emergency.trigger'),
  emergencyTriggerRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const validation = validateTriggerEmergencyInput(req.body);
      if (!validation.isValid || !validation.parsed) {
        return res.status(400).json({
          success: false,
          data: null,
          message: validation.errors.join('; '),
        });
      }

      const idempotencyKey = extractIdempotencyKeyHeader(req.headers['idempotency-key']);
      const currentUser = req.user!;
      const auditCtx = buildAuditContextFromRequest(req);
      const { type, locationNote, message } = validation.parsed;

      const outcome = await executeWithIdempotency({
        userId: currentUser.id,
        endpoint: 'POST /api/emergency-alerts',
        idempotencyKey,
        requestPayload: { type, locationNote, message },
        runInTransaction: async (tx) => {
          const dbResident = await tx.user.findUnique({
            where: { id: currentUser.id },
            select: { id: true, role: true, isActive: true, isApproved: true, roomId: true },
          });
          if (!dbResident || dbResident.role !== Role.RESIDENT || dbResident.isActive === false || !dbResident.isApproved) {
            return {
              statusCode: 403,
              persistIdempotency: false,
              body: {
                success: false,
                data: null,
                message: 'Chỉ tài khoản cư dân đã được phê duyệt và đang hoạt động mới có thể gửi cảnh báo khẩn cấp.',
              },
            };
          }

          const created = await tx.emergencyAlert.create({
            data: {
              type,
              status: EmergencyAlertStatus.ACTIVE,
              triggeredById: dbResident.id,
              roomId: dbResident.roomId ?? null,
              locationNote,
              message,
            },
            include: EMERGENCY_ALERT_INCLUDE,
          });

          await writeAuditLog(
            {
              ...auditCtx,
              action: type === EmergencyAlertType.FIRE_ALARM ? 'EMERGENCY_FIRE_TRIGGERED' : 'EMERGENCY_SOS_TRIGGERED',
              entityType: 'EmergencyAlert',
              entityId: created.id,
              severity: AuditSeverity.CRITICAL,
              afterData: {
                type: created.type,
                status: created.status,
                roomId: created.roomId,
                locationNote: created.locationNote,
              },
            },
            tx
          );

          return {
            statusCode: 201,
            body: {
              success: true,
              data: serializeEmergencyForViewer(created, currentUser),
              message:
                type === EmergencyAlertType.FIRE_ALARM
                  ? 'Đã phát cảnh báo BÁO CHÁY nội bộ tới An ninh, Ban quản lý và Kỹ thuật. Hệ thống KHÔNG tự động gọi 114 — hãy gọi trực tiếp 114 nếu cần.'
                  : 'Đã phát cảnh báo SOS nội bộ tới An ninh và Ban quản lý. Hệ thống KHÔNG tự động gọi 113/115.',
              _rawForSocket: created,
            },
          };
        },
      });

      const rawForSocket = (outcome.body as any)?._rawForSocket;
      const clientBody =
        outcome.body && typeof outcome.body === 'object'
          ? { ...(outcome.body as Record<string, unknown>) }
          : outcome.body;
      if (clientBody && typeof clientBody === 'object' && '_rawForSocket' in clientBody) {
        delete (clientBody as any)._rawForSocket;
      }

      if (outcome.replayed) {
        res.setHeader?.('Idempotency-Replayed', 'true');
      } else if (outcome.statusCode === 201 && rawForSocket) {
        try {
          emitEmergencyAlert('emergency:alert', buildEmergencySocketPayload(rawForSocket));
        } catch {
          // Alert đã lưu DB bền vững nên lỗi socket không chặn phản hồi HTTP
        }
      }

      return res.status(outcome.statusCode).json(clientBody);
    } catch (error: any) {
      if (error instanceof IdempotencyValidationError) {
        return res.status(error.statusCode).json({ success: false, data: null, message: error.message });
      }
      console.error('[Emergency Error - POST /]:', sanitizeForLog(String(error?.message || error)));
      return res.status(500).json({
        success: false,
        data: null,
        message: 'Lỗi máy chủ khi phát cảnh báo khẩn cấp. Nếu nguy cấp, hãy gọi trực tiếp 114 / 113 / 115.',
      });
    }
  }
);

/**
 * GET /api/emergency-alerts — Danh sách cảnh báo theo quyền và phạm vi bộ phận
 */
router.get('/', requirePermissions('emergency.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }

    const currentUser = req.user!;
    const where: any = {};

    if (currentUser.role === Role.RESIDENT) {
      where.triggeredById = currentUser.id;
    } else if (
      currentUser.role === Role.STAFF &&
      currentUser.department === StaffDepartment.TECHNICAL &&
      !hasRequestPermission(currentUser, 'emergency.acknowledge')
    ) {
      where.type = EmergencyAlertType.FIRE_ALARM;
    }

    if (req.query.type && isValidEmergencyType(req.query.type)) {
      if (where.type && where.type !== req.query.type) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: { page: pag.page, limit: pag.limit, total: 0, totalPages: 1 },
          message: 'Không có cảnh báo thuộc phạm vi quyền của bạn.',
        });
      }
      where.type = req.query.type as EmergencyAlertType;
    }

    if (req.query.status && isValidEmergencyStatus(req.query.status)) {
      where.status = req.query.status as EmergencyAlertStatus;
    } else if (String(req.query.activeOnly || '').toLowerCase() === 'true') {
      where.status = {
        in: [
          EmergencyAlertStatus.ACTIVE,
          EmergencyAlertStatus.ACKNOWLEDGED,
          EmergencyAlertStatus.RESPONDING,
        ],
      };
    }

    const [total, alerts] = await Promise.all([
      prisma.emergencyAlert.count({ where }),
      prisma.emergencyAlert.findMany({
        where,
        include: EMERGENCY_ALERT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pag.skip,
        take: pag.limit,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: alerts.map((a) => serializeEmergencyForViewer(a, currentUser)),
      pagination: {
        page: pag.page,
        limit: pag.limit,
        total,
        totalPages: Math.ceil(total / pag.limit) || 1,
      },
      message: 'Lấy danh sách cảnh báo khẩn cấp thành công.',
    });
  } catch (error: any) {
    console.error('[Emergency Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tải danh sách cảnh báo khẩn cấp.',
    });
  }
});

/**
 * GET /api/emergency-alerts/:id
 */
router.get('/:id', requirePermissions('emergency.view'), async (req: Request, res: Response) => {
  try {
    const alertId = parsePositiveInt(req.params.id);
    if (!alertId) {
      return res.status(400).json({ success: false, data: null, message: 'ID cảnh báo không hợp lệ.' });
    }

    const alert = await prisma.emergencyAlert.findUnique({
      where: { id: alertId },
      include: EMERGENCY_ALERT_INCLUDE,
    });
    if (!alert) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy cảnh báo khẩn cấp.' });
    }

    if (!canUserViewEmergencyAlert(req.user!, alert)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem cảnh báo khẩn cấp này.',
      });
    }

    return res.status(200).json({
      success: true,
      data: serializeEmergencyForViewer(alert, req.user!),
      message: 'Lấy chi tiết cảnh báo khẩn cấp thành công.',
    });
  } catch (error: any) {
    console.error('[Emergency Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải chi tiết cảnh báo.' });
  }
});

/**
 * PATCH /api/emergency-alerts/:id/acknowledge — ACTIVE -> ACKNOWLEDGED (row lock FOR UPDATE)
 */
router.patch('/:id/acknowledge', requirePermissions('emergency.acknowledge'), async (req: Request, res: Response) => {
  try {
    const alertId = parsePositiveInt(req.params.id);
    if (!alertId) {
      return res.status(400).json({ success: false, data: null, message: 'ID cảnh báo không hợp lệ.' });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "EmergencyAlert" WHERE "id" = ${alertId} FOR UPDATE`;
      const existing = await tx.emergencyAlert.findUnique({ where: { id: alertId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy cảnh báo khẩn cấp.');

      const check = canTransitionEmergencyStatus(existing.status, 'ACKNOWLEDGE');
      if (!check.allowed) {
        throw new Error(`CONFLICT: ${check.reason}`);
      }

      const next = await tx.emergencyAlert.update({
        where: { id: alertId },
        data: {
          status: EmergencyAlertStatus.ACKNOWLEDGED,
          acknowledgedById: currentUser.id,
          acknowledgedAt: new Date(),
        },
        include: EMERGENCY_ALERT_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EMERGENCY_ACKNOWLEDGED',
          entityType: 'EmergencyAlert',
          entityId: alertId,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: next.status, acknowledgedById: currentUser.id },
        },
        tx
      );

      return next;
    });

    try {
      emitEmergencyAlert('emergency:updated', buildEmergencySocketPayload(updated));
    } catch {
      // Non-blocking
    }

    return res.status(200).json({
      success: true,
      data: serializeEmergencyForViewer(updated, currentUser),
      message: 'Đã xác nhận tiếp nhận cảnh báo khẩn cấp.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Emergency Error - PATCH acknowledge]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tiếp nhận cảnh báo.' });
  }
});

/**
 * PATCH /api/emergency-alerts/:id/respond — ACTIVE | ACKNOWLEDGED -> RESPONDING
 */
router.patch('/:id/respond', requirePermissions('emergency.respond'), async (req: Request, res: Response) => {
  try {
    const alertId = parsePositiveInt(req.params.id);
    if (!alertId) {
      return res.status(400).json({ success: false, data: null, message: 'ID cảnh báo không hợp lệ.' });
    }

    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "EmergencyAlert" WHERE "id" = ${alertId} FOR UPDATE`;
      const existing = await tx.emergencyAlert.findUnique({ where: { id: alertId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy cảnh báo khẩn cấp.');

      const check = canTransitionEmergencyStatus(existing.status, 'RESPOND');
      if (!check.allowed) {
        throw new Error(`CONFLICT: ${check.reason}`);
      }

      const now = new Date();
      const next = await tx.emergencyAlert.update({
        where: { id: alertId },
        data: {
          status: EmergencyAlertStatus.RESPONDING,
          acknowledgedById: existing.acknowledgedById ?? currentUser.id,
          acknowledgedAt: existing.acknowledgedAt ?? now,
          respondingAt: now,
        },
        include: EMERGENCY_ALERT_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'EMERGENCY_RESPONDING',
          entityType: 'EmergencyAlert',
          entityId: alertId,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: next.status },
        },
        tx
      );

      return next;
    });

    try {
      emitEmergencyAlert('emergency:updated', buildEmergencySocketPayload(updated));
    } catch {
      // Non-blocking
    }

    return res.status(200).json({
      success: true,
      data: serializeEmergencyForViewer(updated, currentUser),
      message: 'Đã cập nhật trạng thái đang xử lý hiện trường.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Emergency Error - PATCH respond]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật xử lý cảnh báo.' });
  }
});

/**
 * PATCH /api/emergency-alerts/:id/resolve — ACTIVE | ACKNOWLEDGED | RESPONDING -> RESOLVED | FALSE_ALARM
 */
router.patch('/:id/resolve', requirePermissions('emergency.resolve'), async (req: Request, res: Response) => {
  try {
    const alertId = parsePositiveInt(req.params.id);
    if (!alertId) {
      return res.status(400).json({ success: false, data: null, message: 'ID cảnh báo không hợp lệ.' });
    }

    const validation = validateResolveEmergencyInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({ success: false, data: null, message: validation.error });
    }

    const { resolutionStatus, resolutionNote } = validation.parsed;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "EmergencyAlert" WHERE "id" = ${alertId} FOR UPDATE`;
      const existing = await tx.emergencyAlert.findUnique({ where: { id: alertId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy cảnh báo khẩn cấp.');

      const check = canTransitionEmergencyStatus(existing.status, 'RESOLVE');
      if (!check.allowed) {
        throw new Error(`CONFLICT: ${check.reason}`);
      }

      const now = new Date();
      const next = await tx.emergencyAlert.update({
        where: { id: alertId },
        data: {
          status: resolutionStatus,
          acknowledgedById: existing.acknowledgedById ?? currentUser.id,
          acknowledgedAt: existing.acknowledgedAt ?? now,
          resolvedById: currentUser.id,
          resolvedAt: now,
          resolutionNote,
        },
        include: EMERGENCY_ALERT_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: resolutionStatus === EmergencyAlertStatus.FALSE_ALARM ? 'EMERGENCY_FALSE_ALARM' : 'EMERGENCY_RESOLVED',
          entityType: 'EmergencyAlert',
          entityId: alertId,
          severity: AuditSeverity.CRITICAL,
          beforeData: { status: existing.status },
          afterData: { status: next.status, resolvedById: currentUser.id, resolutionNote },
          reason: resolutionNote,
        },
        tx
      );

      return next;
    });

    try {
      emitEmergencyAlert('emergency:updated', buildEmergencySocketPayload(updated));
    } catch {
      // Non-blocking
    }

    return res.status(200).json({
      success: true,
      data: serializeEmergencyForViewer(updated, currentUser),
      message:
        resolutionStatus === EmergencyAlertStatus.FALSE_ALARM
          ? 'Đã đóng cảnh báo và đánh dấu báo nhầm kèm lý do xác minh.'
          : 'Đã hoàn tất xử lý cảnh báo khẩn cấp.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Emergency Error - PATCH resolve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi kết thúc cảnh báo.' });
  }
});

export default router;
