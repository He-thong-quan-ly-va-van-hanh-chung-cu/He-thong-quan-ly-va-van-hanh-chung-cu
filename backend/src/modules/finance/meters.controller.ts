// =========================================================================
// PHÂN HỆ ĐỒNG HỒ & CHỈ SỐ ĐIỆN / NƯỚC (UTILITY METERS & READINGS)
// Mounted at: /api/meters
// - RESIDENT chỉ được xem đồng hồ & chỉ số thuộc chính căn hộ của mình.
// - previousReading được suy ra từ chỉ số APPROVED gần nhất (không tin mù client).
// - photoMediaAssetId phải là MediaAsset purpose='utility_readings' đã xác minh trong DB.
// - Maker-Checker bắt buộc khi duyệt chỉ số.
// =========================================================================

import { Request, Response, Router } from 'express';
import {
  AuditSeverity,
  Prisma,
  Role,
  UtilityMeterType,
  UtilityReadingStatus,
} from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { verifyUtilityReadingMediaOwnership } from '../media/services/media-permission.service';
import {
  assertMakerChecker,
  assertPeriodOpen,
  isValidPeriod,
  MAX_DECIMAL_12_2,
  parseStrictDecimal,
} from './finance.policy';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

const VALID_METER_TYPES = new Set<string>(Object.values(UtilityMeterType));
const VALID_READING_STATUSES = new Set<string>(Object.values(UtilityReadingStatus));

// GET /api/meters
router.get('/', requirePermissions('meters.view'), async (req: Request, res: Response) => {
  try {
    const where: Prisma.UtilityMeterWhereInput = {};
    if (req.user!.role === Role.RESIDENT) {
      if (!req.user!.roomId) {
        return res.json({ success: true, data: [], message: 'Cư dân chưa được gán căn hộ.' });
      }
      where.roomId = req.user!.roomId;
    } else if (req.query.roomId) {
      const rid = parsePositiveInt(req.query.roomId);
      if (rid) where.roomId = rid;
    }
    if (typeof req.query.type === 'string' && VALID_METER_TYPES.has(req.query.type)) {
      where.type = req.query.type as UtilityMeterType;
    }
    if (req.query.isActive === 'true') where.isActive = true;
    if (req.query.isActive === 'false') where.isActive = false;

    const meters = await prisma.utilityMeter.findMany({
      where,
      include: {
        room: { select: { id: true, roomNumber: true, floor: true } },
        readings: {
          orderBy: [{ period: 'desc' }, { id: 'desc' }],
          take: 1,
          select: {
            id: true,
            period: true,
            previousReading: true,
            currentReading: true,
            consumption: true,
            status: true,
            recordedAt: true,
          },
        },
      },
      orderBy: [{ type: 'asc' }, { roomId: 'asc' }, { meterSerial: 'asc' }],
    });

    return res.json({ success: true, data: meters, message: 'Lấy danh sách đồng hồ thành công.' });
  } catch (err: any) {
    console.error('[List Meters Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải đồng hồ.' });
  }
});

// POST /api/meters (tạo đồng hồ — yêu cầu meters.approve)
router.post('/', requirePermissions('meters.approve'), async (req: Request, res: Response) => {
  try {
    const meterSerial = typeof req.body?.meterSerial === 'string' ? req.body.meterSerial.trim() : '';
    const type = typeof req.body?.type === 'string' ? req.body.type.trim() : '';
    const roomId = req.body?.roomId !== undefined && req.body?.roomId !== null && req.body?.roomId !== ''
      ? parsePositiveInt(req.body.roomId)
      : null;
    const areaLabel = typeof req.body?.areaLabel === 'string' ? req.body.areaLabel.trim().slice(0, 100) : null;
    const defaultUnit = type === UtilityMeterType.ELECTRIC ? 'kWh' : 'm3';
    const unit = typeof req.body?.unit === 'string' && req.body.unit.trim() ? req.body.unit.trim().slice(0, 20) : defaultUnit;

    if (meterSerial.length < 2 || meterSerial.length > 60) {
      return res.status(400).json({ success: false, data: null, message: 'Số seri đồng hồ phải từ 2 đến 60 ký tự.' });
    }
    if (!VALID_METER_TYPES.has(type)) {
      return res.status(400).json({ success: false, data: null, message: 'Loại đồng hồ phải là ELECTRIC hoặc WATER.' });
    }
    if (req.body?.roomId && !roomId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã căn hộ không hợp lệ.' });
    }
    if (!roomId && !areaLabel) {
      return res.status(400).json({ success: false, data: null, message: 'Phải chọn căn hộ hoặc nhập khu vực chung (areaLabel).' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      if (roomId) {
        const room = await tx.room.findUnique({ where: { id: roomId }, select: { id: true, isArchived: true } });
        if (!room) throw new Error('NOT_FOUND: Không tìm thấy căn hộ.');
        if (room.isArchived) throw new Error('ROOM_ARCHIVED: Căn hộ đã lưu trữ, không thể gắn đồng hồ mới.');
      }
      const dup = await tx.utilityMeter.findUnique({ where: { meterSerial }, select: { id: true } });
      if (dup) throw new Error('DUPLICATE: Số seri đồng hồ đã tồn tại.');

      const meter = await tx.utilityMeter.create({
        data: {
          meterSerial,
          type: type as UtilityMeterType,
          roomId,
          areaLabel,
          unit,
          isActive: true,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'UTILITY_METER_CREATED',
          entityType: 'UtilityMeter',
          entityId: meter.id,
          severity: AuditSeverity.INFO,
          afterData: { id: meter.id, meterSerial, type, roomId, areaLabel, unit },
        },
        tx
      );
      return meter;
    });

    return res.status(201).json({ success: true, data: created, message: 'Tạo đồng hồ mới thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('DUPLICATE:') || msg.startsWith('ROOM_ARCHIVED:')) return res.status(409).json({ success: false, data: null, message: msg.replace(/^[A-Z0-9_]+:\s*/, '') });
    console.error('[Create Meter Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo đồng hồ.' });
  }
});

// PUT /api/meters/:id
router.put('/:id', requirePermissions('meters.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã đồng hồ không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.utilityMeter.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy đồng hồ.');

      const data: Prisma.UtilityMeterUpdateInput = {};
      if (typeof req.body?.isActive === 'boolean') data.isActive = req.body.isActive;
      if (req.body?.areaLabel !== undefined) {
        data.areaLabel = req.body.areaLabel ? String(req.body.areaLabel).trim().slice(0, 100) : null;
      }
      if (Object.keys(data).length === 0) throw new Error('BAD_INPUT: Không có trường nào để cập nhật.');

      const meter = await tx.utilityMeter.update({ where: { id }, data });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'UTILITY_METER_UPDATED',
          entityType: 'UtilityMeter',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { isActive: existing.isActive, areaLabel: existing.areaLabel },
          afterData: { isActive: meter.isActive, areaLabel: meter.areaLabel },
        },
        tx
      );
      return meter;
    });

    return res.json({ success: true, data: updated, message: 'Cập nhật đồng hồ thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
    console.error('[Update Meter Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật đồng hồ.' });
  }
});

// GET /api/meters/readings
router.get('/readings', requirePermissions('meters.view'), async (req: Request, res: Response) => {
  try {
    const where: Prisma.UtilityReadingWhereInput = {};
    if (req.user!.role === Role.RESIDENT) {
      if (!req.user!.roomId) {
        return res.json({ success: true, data: [], message: 'Cư dân chưa được gán căn hộ.' });
      }
      where.meter = { roomId: req.user!.roomId };
    } else {
      if (req.query.roomId) {
        const rid = parsePositiveInt(req.query.roomId);
        if (rid) where.meter = { roomId: rid };
      }
    }
    if (req.query.meterId) {
      const mid = parsePositiveInt(req.query.meterId);
      if (mid) where.meterId = mid;
    }
    if (typeof req.query.period === 'string' && isValidPeriod(req.query.period)) {
      where.period = req.query.period.trim();
    }
    if (typeof req.query.status === 'string' && VALID_READING_STATUSES.has(req.query.status)) {
      where.status = req.query.status as UtilityReadingStatus;
    }

    const canSeeInternalStaff = req.user!.role !== Role.RESIDENT;
    const readings = await prisma.utilityReading.findMany({
      where,
      include: {
        meter: {
          include: { room: { select: { id: true, roomNumber: true, floor: true } } },
        },
        photoMediaAsset: { select: { id: true, purpose: true, format: true, url: true } },
        ...(canSeeInternalStaff
          ? {
              recordedBy: { select: { id: true, fullName: true, username: true } },
              approvedBy: { select: { id: true, fullName: true, username: true } },
            }
          : {}),
      },
      orderBy: [{ period: 'desc' }, { id: 'desc' }],
    });

    const payload = readings.map((r) => ({
      ...r,
      // Trả signed access endpoint thay vì URL thô cho cư dân/staff nếu có photoMediaAsset
      photoAccessPath: r.photoMediaAssetId ? `/api/media/${r.photoMediaAssetId}/access` : null,
      photoMediaAsset: r.photoMediaAsset
        ? { id: r.photoMediaAsset.id, purpose: r.photoMediaAsset.purpose, format: r.photoMediaAsset.format }
        : null,
    }));

    return res.json({ success: true, data: payload, message: 'Lấy danh sách chỉ số thành công.' });
  } catch (err: any) {
    console.error('[List Readings Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải chỉ số.' });
  }
});

// POST /api/meters/readings
router.post('/readings', requirePermissions('meters.read'), async (req: Request, res: Response) => {
  try {
    const meterId = parsePositiveInt(req.body?.meterId);
    const period = typeof req.body?.period === 'string' ? req.body.period.trim() : '';
    const currentReading = parseStrictDecimal(req.body?.currentReading, 2);
    const initialReadingRaw = req.body?.initialReading;
    const photoMediaAssetId =
      req.body?.photoMediaAssetId !== undefined && req.body?.photoMediaAssetId !== null && req.body?.photoMediaAssetId !== ''
        ? parsePositiveInt(req.body.photoMediaAssetId)
        : null;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;

    if (!meterId) return res.status(400).json({ success: false, data: null, message: 'Mã đồng hồ (meterId) không hợp lệ.' });
    if (!isValidPeriod(period)) {
      return res.status(400).json({ success: false, data: null, message: 'Kỳ ghi chỉ số (period) phải theo định dạng YYYY-MM.' });
    }
    if (!currentReading || currentReading.lt(0) || currentReading.gt(MAX_DECIMAL_12_2)) {
      return res.status(400).json({ success: false, data: null, message: 'Chỉ số hiện tại (currentReading) phải là số >= 0 hợp lệ.' });
    }
    if (req.body?.photoMediaAssetId && !photoMediaAssetId) {
      return res.status(400).json({ success: false, data: null, message: 'Mã ảnh minh chứng không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await assertPeriodOpen(period, tx);

      const meter = await tx.utilityMeter.findUnique({
        where: { id: meterId },
        include: { room: { select: { id: true, isArchived: true } } },
      });
      if (!meter || !meter.isActive) {
        throw new Error('NOT_FOUND: Không tìm thấy đồng hồ đang hoạt động.');
      }
      if (meter.room?.isArchived) {
        throw new Error('ROOM_ARCHIVED: Căn hộ đã lưu trữ, không thể ghi chỉ số mới.');
      }

      const dupPeriod = await tx.utilityReading.findUnique({
        where: { meterId_period: { meterId, period } },
        select: { id: true, status: true, previousReading: true, currentReading: true },
      });
      if (dupPeriod && dupPeriod.status !== UtilityReadingStatus.REJECTED) {
        throw new Error(`DUPLICATE: Đồng hồ ${meter.meterSerial} đã có chỉ số cho kỳ ${period}.`);
      }

      if (photoMediaAssetId) {
        const mediaCheck = await verifyUtilityReadingMediaOwnership({
          mediaAssetId: photoMediaAssetId,
          userId: req.user!.id,
          dbClient: tx,
        });
        if (!mediaCheck.isValid) {
          throw new Error(`MEDIA_INVALID: ${mediaCheck.error}`);
        }
      }

      // Server-derived previousReading từ chỉ số APPROVED gần nhất trước kỳ hiện tại
      const prevApproved = await tx.utilityReading.findFirst({
        where: {
          meterId,
          status: UtilityReadingStatus.APPROVED,
          period: { lt: period },
        },
        orderBy: [{ period: 'desc' }, { id: 'desc' }],
        select: { currentReading: true },
      });

      let previousReading: Prisma.Decimal;
      if (prevApproved) {
        previousReading = new Prisma.Decimal(prevApproved.currentReading);
      } else if (initialReadingRaw !== undefined && initialReadingRaw !== null && initialReadingRaw !== '') {
        const parsedInit = parseStrictDecimal(initialReadingRaw, 2);
        if (!parsedInit || parsedInit.lt(0) || parsedInit.gt(MAX_DECIMAL_12_2)) {
          throw new Error('BAD_INPUT: Chỉ số đầu kỳ (initialReading) không hợp lệ.');
        }
        previousReading = parsedInit;
      } else {
        previousReading = new Prisma.Decimal('0.00');
      }

      if (currentReading.lt(previousReading)) {
        throw new Error(
          `READING_DECREASING: Chỉ số mới (${currentReading.toFixed(2)}) nhỏ hơn chỉ số cũ (${previousReading.toFixed(2)}).`
        );
      }

      const consumption = currentReading.minus(previousReading).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const reading = dupPeriod
        ? await tx.utilityReading.update({
            where: { id: dupPeriod.id },
            data: {
              previousReading,
              currentReading,
              consumption,
              photoMediaAssetId,
              recordedById: req.user!.id,
              recordedAt: new Date(),
              approvedById: null,
              approvedAt: null,
              rejectionReason: null,
              status: UtilityReadingStatus.PENDING_APPROVAL,
              note,
            },
          })
        : await tx.utilityReading.create({
            data: {
              meterId,
              period,
              previousReading,
              currentReading,
              consumption,
              photoMediaAssetId,
              recordedById: req.user!.id,
              status: UtilityReadingStatus.PENDING_APPROVAL,
              note,
            },
          });

      await writeAuditLog(
        {
          ...auditCtx,
          action: dupPeriod ? 'UTILITY_READING_RESUBMITTED' : 'UTILITY_READING_RECORDED',
          entityType: 'UtilityReading',
          entityId: reading.id,
          severity: AuditSeverity.INFO,
          beforeData: dupPeriod
            ? {
                status: dupPeriod.status,
                previousReading: new Prisma.Decimal(dupPeriod.previousReading).toFixed(2),
                currentReading: new Prisma.Decimal(dupPeriod.currentReading).toFixed(2),
              }
            : null,
          afterData: {
            id: reading.id,
            meterId,
            period,
            previousReading: previousReading.toFixed(2),
            currentReading: currentReading.toFixed(2),
            consumption: consumption.toFixed(2),
            photoMediaAssetId,
          },
        },
        tx
      );
      return { reading, resubmitted: Boolean(dupPeriod) };
    });

    return res.status(created.resubmitted ? 200 : 201).json({
      success: true,
      data: created.reading,
      message: created.resubmitted
        ? 'Đã gửi lại chỉ số sau khi bị từ chối (chờ phê duyệt).'
        : 'Ghi nhận chỉ số thành công (chờ phê duyệt).',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('DUPLICATE:') || msg.startsWith('ROOM_ARCHIVED:')) return res.status(409).json({ success: false, data: null, message: msg.replace(/^[A-Z0-9_]+:\s*/, '') });
    if (msg.startsWith('PERIOD_LOCKED:')) return res.status(409).json({ success: false, data: null, message: msg.slice(14).trim() });
    if (msg.startsWith('READING_DECREASING:') || msg.startsWith('BAD_INPUT:') || msg.startsWith('MEDIA_INVALID:')) {
      return res.status(400).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Create Reading Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi ghi chỉ số.' });
  }
});

// POST /api/meters/readings/:id/approve (Maker-Checker)
router.post('/readings/:id/approve', requirePermissions('meters.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã chỉ số không hợp lệ.' });

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.utilityReading.findUnique({ where: { id }, select: { period: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy bản ghi chỉ số.');
      await assertPeriodOpen(initial.period, tx);
      const existing = await tx.utilityReading.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy bản ghi chỉ số.');
      if (existing.period !== initial.period) {
        throw new Error('INVALID_STATE: Kỳ chỉ số vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.status !== UtilityReadingStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ bản ghi PENDING_APPROVAL mới được duyệt (Hiện tại: ${existing.status}).`);
      }

      await assertMakerChecker({
        createdById: existing.recordedById,
        approverUser: req.user!,
        entityLabel: `chỉ số đồng hồ #${id}`,
        dbClient: tx,
      });

      const row = await tx.utilityReading.update({
        where: { id },
        data: {
          status: UtilityReadingStatus.APPROVED,
          approvedById: req.user!.id,
          approvedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'UTILITY_READING_APPROVED',
          entityType: 'UtilityReading',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: row.status, approvedById: row.approvedById },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Phê duyệt chỉ số điện/nước thành công.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('MAKER_CHECKER_VIOLATION:')) return res.status(403).json({ success: false, data: null, message: msg.slice(24).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Approve Reading Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi duyệt chỉ số.' });
  }
});

// POST /api/meters/readings/:id/reject
router.post('/readings/:id/reject', requirePermissions('meters.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã chỉ số không hợp lệ.' });
    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (rejectionReason.length < 3) {
      return res.status(400).json({ success: false, data: null, message: 'Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const initial = await tx.utilityReading.findUnique({ where: { id }, select: { period: true } });
      if (!initial) throw new Error('NOT_FOUND: Không tìm thấy bản ghi chỉ số.');
      await assertPeriodOpen(initial.period, tx);
      const existing = await tx.utilityReading.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy bản ghi chỉ số.');
      if (existing.period !== initial.period) {
        throw new Error('INVALID_STATE: Kỳ chỉ số vừa thay đổi đồng thời. Vui lòng thử lại.');
      }
      if (existing.status !== UtilityReadingStatus.PENDING_APPROVAL) {
        throw new Error(`INVALID_STATE: Chỉ bản ghi PENDING_APPROVAL mới được từ chối (Hiện tại: ${existing.status}).`);
      }

      if (!hasRequestPermission(req.user, 'meters.approve')) {
        throw new Error('FORBIDDEN: Không có quyền từ chối chỉ số.');
      }

      const row = await tx.utilityReading.update({
        where: { id },
        data: {
          status: UtilityReadingStatus.REJECTED,
          rejectionReason: rejectionReason.slice(0, 500),
          approvedById: req.user!.id,
          approvedAt: new Date(),
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'UTILITY_READING_REJECTED',
          entityType: 'UtilityReading',
          entityId: id,
          severity: AuditSeverity.WARNING,
          reason: rejectionReason,
          beforeData: { status: existing.status },
          afterData: { status: row.status },
        },
        tx
      );
      return row;
    });

    return res.json({ success: true, data: updated, message: 'Đã từ chối bản ghi chỉ số.' });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('FORBIDDEN:')) return res.status(403).json({ success: false, data: null, message: msg.slice(10).trim() });
    if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
    }
    console.error('[Reject Reading Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối chỉ số.' });
  }
});

export default router;
