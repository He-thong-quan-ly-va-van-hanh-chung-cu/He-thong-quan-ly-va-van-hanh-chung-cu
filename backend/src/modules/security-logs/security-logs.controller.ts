// =========================================================================
// CONTROLLER NHẬT KÝ AN NINH & TUẦN TRA (APPEND-ONLY) — PROMPT 7/10
// Mounted at /api/security/logs
//   - TUYỆT ĐỐI KHÔNG có PUT / PATCH / DELETE route
//   - Mọi bản ghi nhạy cảm (isSensitive=true) yêu cầu security_logs.view_sensitive
//   - Incident lifecycle: INCIDENT_REPORTED -> INCIDENT_FOLLOW_UP -> INCIDENT_RESOLVED
// =========================================================================

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { AuditSeverity, Role, SecurityLogEventType } from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { verifySecurityLogMedia } from '../media/services/media-permission.service';
import { validateCreateSecurityLogInput, validateIncidentAppendInput } from './security-logs.validator';

const router = Router();
router.use(requireAuth);

function denyResident(req: Request, res: Response): boolean {
  if (req.user?.role === Role.RESIDENT) {
    res.status(403).json({ success: false, data: null, message: 'Cư dân không có quyền truy cập nhật ký an ninh nội bộ.' });
    return true;
  }
  return false;
}

function buildSecurityLogNumber(prefix = 'SEC'): string {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${prefix}-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// GET /api/security/logs
router.get('/', requirePermissions('security_logs.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const canSensitive = hasRequestPermission(req.user!, 'security_logs.view_sensitive');
  const where: any = {};
  if (!canSensitive) where.isSensitive = false;
  if (typeof req.query.eventType === 'string' && req.query.eventType.trim()) where.eventType = req.query.eventType.trim().toUpperCase();
  if (typeof req.query.severity === 'string' && req.query.severity.trim()) where.severity = req.query.severity.trim().toUpperCase();
  if (typeof req.query.checkpointCode === 'string' && req.query.checkpointCode.trim()) where.checkpointCode = req.query.checkpointCode.trim().toUpperCase();

  const [total, rows] = await Promise.all([
    prisma.securityLog.count({ where }),
    prisma.securityLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      include: {
        recordedBy: { select: { id: true, fullName: true, department: true } },
        handoverRecipient: { select: { id: true, fullName: true, department: true } },
        mediaAsset: { select: { id: true, publicId: true, resourceType: true } },
        followUpLogs: {
          orderBy: { occurredAt: 'asc' },
          select: { id: true, logNumber: true, eventType: true, severity: true, occurredAt: true, description: true, actionTaken: true, recordedById: true },
        },
      },
    }),
  ]);
  return res.json({
    success: true,
    data: rows,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy danh sách nhật ký an ninh thành công.',
  });
});

// GET /api/security/logs/patrols
router.get('/patrols', requirePermissions('security_logs.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const canSensitive = hasRequestPermission(req.user!, 'security_logs.view_sensitive');
  const where: any = { eventType: SecurityLogEventType.PATROL_CHECKPOINT };
  if (!canSensitive) where.isSensitive = false;
  const [total, rows] = await Promise.all([
    prisma.securityLog.count({ where }),
    prisma.securityLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      include: { recordedBy: { select: { id: true, fullName: true, department: true } } },
    }),
  ]);
  return res.json({
    success: true,
    data: rows,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy lịch sử tuần tra thành công.',
  });
});

// GET /api/security/logs/handovers
router.get('/handovers', requirePermissions('security_logs.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const where: any = { eventType: SecurityLogEventType.SHIFT_HANDOVER };
  const [total, rows] = await Promise.all([
    prisma.securityLog.count({ where }),
    prisma.securityLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      include: {
        recordedBy: { select: { id: true, fullName: true, department: true } },
        handoverRecipient: { select: { id: true, fullName: true, department: true } },
      },
    }),
  ]);
  return res.json({
    success: true,
    data: rows,
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy lịch sử bàn giao ca an ninh thành công.',
  });
});

// GET /api/security/logs/:id
router.get('/:id', requirePermissions('security_logs.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã nhật ký không hợp lệ.' });
  const row = await prisma.securityLog.findUnique({
    where: { id },
    include: {
      recordedBy: { select: { id: true, fullName: true, department: true } },
      handoverRecipient: { select: { id: true, fullName: true, department: true } },
      mediaAsset: { select: { id: true, publicId: true, resourceType: true } },
      followUpLogs: {
        orderBy: { occurredAt: 'asc' },
        include: { recordedBy: { select: { id: true, fullName: true, department: true } } },
      },
    },
  });
  if (!row) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy nhật ký an ninh.' });
  if (row.isSensitive && !hasRequestPermission(req.user!, 'security_logs.view_sensitive')) {
    return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền xem nhật ký an ninh nhạy cảm.' });
  }
  return res.json({ success: true, data: row, message: 'Lấy chi tiết nhật ký an ninh thành công.' });
});

// POST /api/security/logs
router.post('/', requirePermissions('security_logs.create'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const v = validateCreateSecurityLogInput(req.body);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const created = await prisma.$transaction(async (tx) => {
      if (v.parsed!.mediaAssetId) {
        const mediaCheck = await verifySecurityLogMedia({
          mediaAssetId: v.parsed!.mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: hasRequestPermission(req.user!, 'media.view_all'),
          dbClient: tx,
        });
        if (!mediaCheck.isValid) throw new Error(`MEDIA:${mediaCheck.error}`);
      }

      const prefix = v.parsed!.eventType === SecurityLogEventType.PATROL_CHECKPOINT ? 'SEC-PT' : 'SEC';
      const row = await tx.securityLog.create({
        data: {
          logNumber: buildSecurityLogNumber(prefix),
          ...v.parsed!,
          recordedById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'SECURITY_LOG_CREATED',
          entityType: 'SecurityLog',
          entityId: row.id,
          severity: row.severity === 'CRITICAL' ? AuditSeverity.CRITICAL : row.severity === 'HIGH' ? AuditSeverity.WARNING : AuditSeverity.INFO,
          afterData: { logNumber: row.logNumber, eventType: row.eventType, severity: row.severity, isSensitive: row.isSensitive },
        },
        tx
      );
      return row;
    });
    return res.status(201).json({ success: true, data: created, message: 'Ghi nhận nhật ký an ninh thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('MEDIA:')) return res.status(400).json({ success: false, data: null, message: msg.slice(6) });
    console.error('[SecurityLog Create Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi ghi nhật ký an ninh.' });
  }
});

// POST /api/security/logs/:id/follow-up (append-only chain)
router.post('/:id/follow-up', requirePermissions('security_logs.review'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const parentId = parsePositiveInt(req.params.id);
  if (!parentId) return res.status(400).json({ success: false, data: null, message: 'Mã sự cố gốc không hợp lệ.' });
  const v = validateIncidentAppendInput(req.body, false);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: number }>>`
        SELECT 1 AS locked
        FROM (
          SELECT pg_advisory_xact_lock(7001, ${parentId}::int)
        ) AS advisory_lock
      `;
      const parent = await tx.securityLog.findUnique({ where: { id: parentId } });
      if (!parent) throw new Error('NOT_FOUND');
      if (parent.eventType !== SecurityLogEventType.INCIDENT_REPORTED) throw new Error('INVALID_PARENT');
      const alreadyResolved = await tx.securityLog.findFirst({
        where: { relatedLogId: parentId, eventType: SecurityLogEventType.INCIDENT_RESOLVED },
      });
      if (alreadyResolved) throw new Error('ALREADY_RESOLVED');

      if (v.parsed!.mediaAssetId) {
        const mediaCheck = await verifySecurityLogMedia({
          mediaAssetId: v.parsed!.mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: hasRequestPermission(req.user!, 'media.view_all'),
          dbClient: tx,
        });
        if (!mediaCheck.isValid) throw new Error(`MEDIA:${mediaCheck.error}`);
      }

      const created = await tx.securityLog.create({
        data: {
          logNumber: buildSecurityLogNumber('SEC-FU'),
          eventType: SecurityLogEventType.INCIDENT_FOLLOW_UP,
          severity: parent.severity,
          occurredAt: new Date(),
          location: parent.location,
          checkpointCode: parent.checkpointCode,
          description: v.parsed!.description,
          actionTaken: v.parsed!.actionTaken,
          isSensitive: parent.isSensitive,
          relatedLogId: parent.id,
          recordedById: req.user!.id,
          mediaAssetId: v.parsed!.mediaAssetId,
        },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'SECURITY_INCIDENT_FOLLOW_UP', entityType: 'SecurityLog', entityId: created.id, severity: AuditSeverity.INFO, afterData: { relatedLogId: parent.id } },
        tx
      );
      return created;
    });
    return res.status(201).json({ success: true, data: row, message: 'Đã thêm cập nhật theo dõi sự cố (append-only).' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy sự cố an ninh gốc.' });
    if (msg === 'INVALID_PARENT') return res.status(400).json({ success: false, data: null, message: 'Chỉ thêm theo dõi cho bản ghi INCIDENT_REPORTED.' });
    if (msg === 'ALREADY_RESOLVED') return res.status(409).json({ success: false, data: null, message: 'Sự cố này đã được đóng/giải quyết.' });
    if (msg.startsWith('MEDIA:')) return res.status(400).json({ success: false, data: null, message: msg.slice(6) });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi theo dõi sự cố.' });
  }
});

// POST /api/security/logs/:id/resolve (append-only resolution record)
router.post('/:id/resolve', requirePermissions('security_logs.resolve'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const parentId = parsePositiveInt(req.params.id);
  if (!parentId) return res.status(400).json({ success: false, data: null, message: 'Mã sự cố gốc không hợp lệ.' });
  const v = validateIncidentAppendInput(req.body, true);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: number }>>`
        SELECT 1 AS locked
        FROM (
          SELECT pg_advisory_xact_lock(7001, ${parentId}::int)
        ) AS advisory_lock
      `;
      const parent = await tx.securityLog.findUnique({ where: { id: parentId } });
      if (!parent) throw new Error('NOT_FOUND');
      if (parent.eventType !== SecurityLogEventType.INCIDENT_REPORTED) throw new Error('INVALID_PARENT');
      const alreadyResolved = await tx.securityLog.findFirst({
        where: { relatedLogId: parentId, eventType: SecurityLogEventType.INCIDENT_RESOLVED },
      });
      if (alreadyResolved) throw new Error('ALREADY_RESOLVED');

      if (v.parsed!.mediaAssetId) {
        const mediaCheck = await verifySecurityLogMedia({
          mediaAssetId: v.parsed!.mediaAssetId,
          userId: req.user!.id,
          allowExistingSharedByPermission: hasRequestPermission(req.user!, 'media.view_all'),
          dbClient: tx,
        });
        if (!mediaCheck.isValid) throw new Error(`MEDIA:${mediaCheck.error}`);
      }

      const created = await tx.securityLog.create({
        data: {
          logNumber: buildSecurityLogNumber('SEC-RS'),
          eventType: SecurityLogEventType.INCIDENT_RESOLVED,
          severity: parent.severity,
          occurredAt: new Date(),
          location: parent.location,
          checkpointCode: parent.checkpointCode,
          description: v.parsed!.description,
          actionTaken: v.parsed!.actionTaken,
          isSensitive: parent.isSensitive,
          relatedLogId: parent.id,
          recordedById: req.user!.id,
          reviewedById: req.user!.id,
          mediaAssetId: v.parsed!.mediaAssetId,
        },
      });
      await writeAuditLog(
        { ...buildAuditContextFromRequest(req), action: 'SECURITY_INCIDENT_RESOLVED', entityType: 'SecurityLog', entityId: created.id, severity: AuditSeverity.WARNING, afterData: { relatedLogId: parent.id, actionTaken: v.parsed!.actionTaken } },
        tx
      );
      return created;
    });
    return res.status(201).json({ success: true, data: row, message: 'Đã ghi nhận giải quyết sự cố an ninh (append-only).' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy sự cố an ninh gốc.' });
    if (msg === 'INVALID_PARENT') return res.status(400).json({ success: false, data: null, message: 'Chỉ giải quyết bản ghi INCIDENT_REPORTED.' });
    if (msg === 'ALREADY_RESOLVED') return res.status(409).json({ success: false, data: null, message: 'Sự cố này đã được giải quyết trước đó.' });
    if (msg.startsWith('MEDIA:')) return res.status(400).json({ success: false, data: null, message: msg.slice(6) });
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi giải quyết sự cố.' });
  }
});

export default router;
