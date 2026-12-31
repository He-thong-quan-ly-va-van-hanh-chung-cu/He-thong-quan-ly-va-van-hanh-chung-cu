// =========================================================================
// AUDIT LOG READ-ONLY ROUTER (/api/admin/audit-logs)
// Tuyệt đối không có endpoint POST/PUT/PATCH/DELETE để chỉnh sửa hay xóa AuditLog
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity } from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, requirePermissions } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';

const router = Router();

router.use(extractUser);

router.get('/', requirePermissions('audit_logs.view'), async (req: Request, res: Response) => {
  try {
    const { page, limit } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
    const where: Record<string, any> = {};

    if (req.query.actorUserId !== undefined && String(req.query.actorUserId).trim() !== '') {
      const actorId = parsePositiveInt(req.query.actorUserId);
      if (!actorId) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Tham số actorUserId phải là số nguyên dương.',
        });
      }
      where.actorUserId = actorId;
    }

    if (typeof req.query.action === 'string' && req.query.action.trim()) {
      where.action = { contains: req.query.action.trim(), mode: 'insensitive' };
    }

    if (typeof req.query.entityType === 'string' && req.query.entityType.trim()) {
      where.entityType = { equals: req.query.entityType.trim(), mode: 'insensitive' };
    }

    if (typeof req.query.severity === 'string' && req.query.severity.trim()) {
      const sev = req.query.severity.trim().toUpperCase();
      if (!Object.values(AuditSeverity).includes(sev as AuditSeverity)) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Mức độ severity không hợp lệ (INFO, WARNING, CRITICAL).',
        });
      }
      where.severity = sev as AuditSeverity;
    }

    const fromRaw = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const toRaw = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    if (fromRaw || toRaw) {
      where.createdAt = {};
      if (fromRaw) {
        const fromDate = new Date(fromRaw);
        if (Number.isNaN(fromDate.getTime())) {
          return res.status(400).json({ success: false, data: null, message: 'Tham số from không phải ngày hợp lệ.' });
        }
        where.createdAt.gte = fromDate;
      }
      if (toRaw) {
        const toDate = new Date(toRaw);
        if (Number.isNaN(toDate.getTime())) {
          return res.status(400).json({ success: false, data: null, message: 'Tham số to không phải ngày hợp lệ.' });
        }
        // Nếu chỉ truyền YYYY-MM-DD thì mở rộng tới cuối ngày UTC
        if (/^\d{4}-\d{2}-\d{2}$/.test(toRaw)) {
          toDate.setUTCHours(23, 59, 59, 999);
        }
        where.createdAt.lte = toDate;
      }
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const q = req.query.search.trim();
      where.OR = [
        { action: { contains: q, mode: 'insensitive' } },
        { entityType: { contains: q, mode: 'insensitive' } },
        { entityId: { contains: q, mode: 'insensitive' } },
        { reason: { contains: q, mode: 'insensitive' } },
        { actorUser: { is: { username: { contains: q, mode: 'insensitive' as const } } } },
        { actorUser: { is: { fullName: { contains: q, mode: 'insensitive' } } } },
      ];
    }

    const skip = (page - 1) * limit;
    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          actorUserId: true,
          actorRole: true,
          actorDepartment: true,
          action: true,
          entityType: true,
          entityId: true,
          severity: true,
          beforeData: true,
          afterData: true,
          reason: true,
          requestId: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          actorUser: {
            select: {
              id: true,
              username: true,
              fullName: true,
              role: true,
              department: true,
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: logs,
      message: 'Lấy nhật ký kiểm toán thành công.',
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error: any) {
    console.error('[AuditLog Controller Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi tra cứu nhật ký kiểm toán.',
    });
  }
});

export default router;
