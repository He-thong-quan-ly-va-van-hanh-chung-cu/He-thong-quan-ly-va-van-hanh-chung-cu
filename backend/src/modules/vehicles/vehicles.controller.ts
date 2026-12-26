// =========================================================================
// PHÂN HỆ ĐĂNG KÝ PHƯƠNG TIỆN (VEHICLES MODULE — /api/vehicles)
// Prompt 5/10:
//   - activeNormalizedPlate @unique bảo đảm DB-level không trùng biển số PENDING/APPROVED
//   - Cho phép đăng ký lại sau khi REJECTED hoặc REVOKED
//   - Chặn đăng ký vào căn hộ đã lưu trữ (isArchived)
//   - Cư dân chỉ xem/quản lý xe thuộc phòng của mình; AuditLog đầy đủ
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, Role, VehicleStatus } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { residentsRateLimiter } from '../../common/middleware/rate-limit';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { lockRoomsInOrderTx } from '../rooms/rooms.occupancy.service';
import {
  VALID_VEHICLE_STATUSES,
  VALID_VEHICLE_TYPES,
  validateCreateVehicleInput,
  validateUpdateVehicleInput,
} from './vehicles.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(residentsRateLimiter);

const VEHICLE_INCLUDE = {
  room: { select: { id: true, roomNumber: true, floor: true, status: true, isArchived: true } },
  householdMember: { select: { id: true, fullName: true, relationship: true, status: true } },
  registeredBy: { select: { id: true, fullName: true } },
  approvedBy: { select: { id: true, fullName: true } },
  revokedBy: { select: { id: true, fullName: true } },
};

// GET /api/vehicles
router.get('/', requirePermissions('vehicles.view'), async (req: Request, res: Response) => {
  try {
    const pag = parsePaginationParams(req.query.page, req.query.limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }

    const where: any = {};
    const currentUser = req.user!;

    if (currentUser.role === Role.RESIDENT) {
      if (!currentUser.roomId) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: { page: pag.page, limit: pag.limit, total: 0, totalPages: 1 },
          message: 'Bạn chưa được gán căn hộ.',
        });
      }
      where.roomId = currentUser.roomId;
    } else if (req.query.roomId !== undefined && req.query.roomId !== '') {
      const parsedRoomId = parsePositiveInt(req.query.roomId);
      if (!parsedRoomId) return res.status(400).json({ success: false, data: null, message: 'roomId không hợp lệ.' });
      where.roomId = parsedRoomId;
    }

    if (req.query.status !== undefined && req.query.status !== '') {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_VEHICLE_STATUSES.includes(s as VehicleStatus)) {
        return res.status(400).json({ success: false, data: null, message: 'Trạng thái phương tiện không hợp lệ.' });
      }
      where.status = s;
    }

    if (req.query.vehicleType !== undefined && req.query.vehicleType !== '') {
      const t = String(req.query.vehicleType).trim().toUpperCase();
      if (!VALID_VEHICLE_TYPES.includes(t as any)) {
        return res.status(400).json({ success: false, data: null, message: 'Loại phương tiện không hợp lệ.' });
      }
      where.vehicleType = t;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 50);
      const norm = term.toUpperCase().replace(/[\s.\-_]+/g, '');
      where.OR = [
        { licensePlate: { contains: term, mode: 'insensitive' } },
        ...(norm ? [{ normalizedPlate: { contains: norm } }] : []),
        { room: { roomNumber: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.vehicle.count({ where }),
      prisma.vehicle.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: VEHICLE_INCLUDE,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items,
      pagination: {
        page: pag.page,
        limit: pag.limit,
        total,
        totalPages: Math.ceil(total / pag.limit) || 1,
      },
      message: 'Lấy danh sách phương tiện thành công.',
    });
  } catch (error: any) {
    console.error('[Vehicles Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy danh sách phương tiện.' });
  }
});

// GET /api/vehicles/:id
router.get('/:id', requirePermissions('vehicles.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID phương tiện không hợp lệ.' });

    const vehicle = await prisma.vehicle.findUnique({ where: { id }, include: VEHICLE_INCLUDE });
    if (!vehicle) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phương tiện.' });

    if (req.user!.role === Role.RESIDENT && req.user!.roomId !== vehicle.roomId) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem phương tiện của căn hộ khác.',
      });
    }

    return res.status(200).json({ success: true, data: vehicle, message: 'Lấy chi tiết phương tiện thành công.' });
  } catch (error: any) {
    console.error('[Vehicles Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vehicles
router.post('/', requirePermissions('vehicles.create'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateVehicleInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;

    let targetRoomId: number;
    if (currentUser.role === Role.RESIDENT) {
      if (!currentUser.roomId) {
        return res.status(403).json({ success: false, data: null, message: 'Bạn chưa được gán căn hộ.' });
      }
      if (input.roomId !== undefined && input.roomId !== currentUser.roomId) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn chỉ có thể đăng ký phương tiện cho căn hộ của chính mình.',
        });
      }
      targetRoomId = currentUser.roomId;
    } else {
      if (!input.roomId) {
        return res.status(400).json({ success: false, data: null, message: 'Vui lòng chọn căn hộ (roomId).' });
      }
      targetRoomId = input.roomId;
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created = await prisma.$transaction(async (tx) => {
      await lockRoomsInOrderTx(tx, [targetRoomId]);
      const room = await tx.room.findUnique({ where: { id: targetRoomId } });
      if (!room) throw new Error('ROOM_NOT_FOUND');
      if (room.isArchived) throw new Error('ROOM_ARCHIVED');

      if (input.householdMemberId !== null) {
        const hm = await tx.householdMember.findUnique({
          where: { id: input.householdMemberId },
          select: { id: true, roomId: true },
        });
        if (!hm || hm.roomId !== targetRoomId) {
          throw new Error('HOUSEHOLD_MEMBER_ROOM_MISMATCH');
        }
      }

      const vehicle = await tx.vehicle.create({
        data: {
          roomId: targetRoomId,
          registeredById: currentUser.id,
          householdMemberId: input.householdMemberId,
          vehicleType: input.vehicleType,
          licensePlate: input.licensePlate,
          normalizedPlate: input.normalizedPlate,
          activeNormalizedPlate: input.normalizedPlate,
          brand: input.brand,
          model: input.model,
          color: input.color,
          status: VehicleStatus.PENDING_APPROVAL,
        },
        include: VEHICLE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VEHICLE_REGISTERED',
          entityType: 'Vehicle',
          entityId: vehicle.id,
          severity: AuditSeverity.INFO,
          afterData: {
            roomId: vehicle.roomId,
            vehicleType: vehicle.vehicleType,
            normalizedPlate: vehicle.normalizedPlate,
            status: vehicle.status,
          },
        },
        tx
      );
      return vehicle;
    });

    return res.status(201).json({
      success: true,
      data: created,
      message: 'Đăng ký phương tiện thành công (chờ BQL phê duyệt).',
    });
  } catch (error: any) {
    if (error?.message === 'ROOM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể đăng ký phương tiện.' });
    if (error?.message === 'HOUSEHOLD_MEMBER_ROOM_MISMATCH') return res.status(403).json({ success: false, data: null, message: 'Thành viên hộ không thuộc căn hộ này.' });
    if (error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Biển số xe này đang được đăng ký hoặc hoạt động trên hệ thống.',
      });
    }
    console.error('[Vehicles Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi đăng ký phương tiện.' });
  }
});

// PUT /api/vehicles/:id (chỉ cập nhật khi PENDING_APPROVAL; không cho đổi roomId)
router.put('/:id', requirePermissions('vehicles.update'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID phương tiện không hợp lệ.' });
    const val = validateUpdateVehicleInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      // Lock order chuẩn toàn hệ thống: Room -> Vehicle (tránh deadlock với batch monthly billing)
      const pre = await tx.vehicle.findUnique({ where: { id }, select: { id: true, roomId: true } });
      if (!pre) throw new Error('NOT_FOUND');

      await lockRoomsInOrderTx(tx, [pre.roomId]);
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;

      const existing = await tx.vehicle.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.roomId !== pre.roomId) throw new Error('ROOM_CHANGED_RETRY');

      if (currentUser.role === Role.RESIDENT && existing.roomId !== currentUser.roomId) {
        throw new Error('FORBIDDEN_ROOM');
      }
      if (existing.status !== VehicleStatus.PENDING_APPROVAL) {
        throw new Error('INVALID_STATUS');
      }
      const room = await tx.room.findUnique({ where: { id: existing.roomId } });
      if (!room || room.isArchived) throw new Error('ROOM_ARCHIVED');

      if (input.householdMemberId) {
        const hm = await tx.householdMember.findUnique({
          where: { id: input.householdMemberId },
          select: { id: true, roomId: true },
        });
        if (!hm || hm.roomId !== existing.roomId) throw new Error('HOUSEHOLD_MEMBER_ROOM_MISMATCH');
      }

      const saved = await tx.vehicle.update({
        where: { id },
        data: input,
        include: VEHICLE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VEHICLE_UPDATED',
          entityType: 'Vehicle',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { normalizedPlate: existing.normalizedPlate, vehicleType: existing.vehicleType },
          afterData: { normalizedPlate: saved.normalizedPlate, vehicleType: saved.vehicleType },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật thông tin phương tiện thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phương tiện.' });
    if (error?.message === 'FORBIDDEN_ROOM') return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền sửa phương tiện của căn hộ khác.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể cập nhật phương tiện.' });
    if (error?.message === 'ROOM_CHANGED_RETRY') return res.status(409).json({ success: false, data: null, message: 'Dữ liệu căn hộ vừa thay đổi, vui lòng thử lại.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ được chỉnh sửa phương tiện đang chờ phê duyệt.' });
    if (error?.message === 'HOUSEHOLD_MEMBER_ROOM_MISMATCH') return res.status(403).json({ success: false, data: null, message: 'Thành viên hộ không thuộc căn hộ này.' });
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Biển số xe đã tồn tại trên một đăng ký đang hoạt động.' });
    console.error('[Vehicles Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vehicles/:id/approve
router.post('/:id/approve', requirePermissions('vehicles.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID phương tiện không hợp lệ.' });
    const now = new Date();
    const effectiveFrom = req.body?.effectiveFrom ? new Date(req.body.effectiveFrom) : now;
    if (Number.isNaN(effectiveFrom.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày hiệu lực (effectiveFrom) không hợp lệ.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      // Lock order chuẩn toàn hệ thống: Room -> Vehicle (khắc phục deadlock với batch monthly billing)
      const pre = await tx.vehicle.findUnique({ where: { id }, select: { id: true, roomId: true } });
      if (!pre) throw new Error('NOT_FOUND');

      await lockRoomsInOrderTx(tx, [pre.roomId]);
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;

      const existing = await tx.vehicle.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.roomId !== pre.roomId) throw new Error('ROOM_CHANGED_RETRY');
      if (existing.status === VehicleStatus.APPROVED) return existing;
      if (existing.status !== VehicleStatus.PENDING_APPROVAL) throw new Error('INVALID_STATUS');
      if (!existing.activeNormalizedPlate || existing.activeNormalizedPlate !== existing.normalizedPlate) {
        throw new Error('INVALID_PLATE_STATE');
      }

      const room = await tx.room.findUnique({ where: { id: existing.roomId } });
      if (!room || room.isArchived) throw new Error('ROOM_ARCHIVED');

      const saved = await tx.vehicle.update({
        where: { id },
        data: {
          status: VehicleStatus.APPROVED,
          approvedById: req.user!.id,
          approvedAt: now,
          effectiveFrom,
          activeNormalizedPlate: existing.normalizedPlate,
          rejectionReason: null,
        },
        include: VEHICLE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VEHICLE_APPROVED',
          entityType: 'Vehicle',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: saved.status, normalizedPlate: saved.normalizedPlate, effectiveFrom: saved.effectiveFrom?.toISOString() },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Phê duyệt phương tiện thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phương tiện.' });
    if (error?.message === 'ROOM_CHANGED_RETRY') return res.status(409).json({ success: false, data: null, message: 'Dữ liệu căn hộ vừa thay đổi, vui lòng thử lại.' });
    if (error?.message === 'INVALID_PLATE_STATE') return res.status(409).json({ success: false, data: null, message: 'Trạng thái khóa biển số không hợp lệ, vui lòng kiểm tra lại.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ được duyệt phương tiện đang chờ phê duyệt.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể duyệt xe.' });
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Biển số xe đang hoạt động trên một đăng ký khác.' });
    console.error('[Vehicles Error - POST /:id/approve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vehicles/:id/reject
router.post('/:id/reject', requirePermissions('vehicles.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID phương tiện không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do từ chối (reason) phải từ 3 đến 500 ký tự.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      // Lock order chuẩn toàn hệ thống: Room -> Vehicle
      const pre = await tx.vehicle.findUnique({ where: { id }, select: { id: true, roomId: true } });
      if (!pre) throw new Error('NOT_FOUND');

      await lockRoomsInOrderTx(tx, [pre.roomId]);
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;

      const existing = await tx.vehicle.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.roomId !== pre.roomId) throw new Error('ROOM_CHANGED_RETRY');
      if (existing.status !== VehicleStatus.PENDING_APPROVAL) throw new Error('INVALID_STATUS');

      const saved = await tx.vehicle.update({
        where: { id },
        data: {
          status: VehicleStatus.REJECTED,
          activeNormalizedPlate: null,
          rejectionReason: reason,
        },
        include: VEHICLE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VEHICLE_REJECTED',
          entityType: 'Vehicle',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status, normalizedPlate: saved.normalizedPlate },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Từ chối đăng ký phương tiện thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phương tiện.' });
    if (error?.message === 'ROOM_CHANGED_RETRY') return res.status(409).json({ success: false, data: null, message: 'Dữ liệu căn hộ vừa thay đổi, vui lòng thử lại.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ được từ chối phương tiện đang chờ phê duyệt.' });
    console.error('[Vehicles Error - POST /:id/reject]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/vehicles/:id/revoke
router.post('/:id/revoke', requirePermissions('vehicles.revoke'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID phương tiện không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do thu hồi (reason) phải từ 3 đến 500 ký tự.' });
    }
    const revokedAtInput = req.body?.revokedAt ? new Date(req.body.revokedAt) : new Date();
    if (Number.isNaN(revokedAtInput.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày thu hồi (revokedAt) không hợp lệ.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      // Lock order chuẩn toàn hệ thống: Room -> Vehicle (khớp với batch monthly billing)
      const pre = await tx.vehicle.findUnique({ where: { id }, select: { id: true, roomId: true } });
      if (!pre) throw new Error('NOT_FOUND');

      await lockRoomsInOrderTx(tx, [pre.roomId]);
      await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE id = ${id} FOR UPDATE`;

      const existing = await tx.vehicle.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.roomId !== pre.roomId) throw new Error('ROOM_CHANGED_RETRY');
      if (existing.status !== VehicleStatus.APPROVED) throw new Error('INVALID_STATUS');

      const effectiveRevokedAt =
        existing.effectiveFrom && revokedAtInput < existing.effectiveFrom
          ? existing.effectiveFrom
          : revokedAtInput;

      const saved = await tx.vehicle.update({
        where: { id },
        data: {
          status: VehicleStatus.REVOKED,
          activeNormalizedPlate: null,
          revokedById: req.user!.id,
          revokedAt: effectiveRevokedAt,
          revokeReason: reason,
        },
        include: VEHICLE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'VEHICLE_REVOKED',
          entityType: 'Vehicle',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status, normalizedPlate: existing.normalizedPlate },
          afterData: { status: saved.status, revokedAt: saved.revokedAt?.toISOString() },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({ success: true, data: updated, message: 'Thu hồi đăng ký phương tiện thành công.' });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phương tiện.' });
    if (error?.message === 'ROOM_CHANGED_RETRY') return res.status(409).json({ success: false, data: null, message: 'Dữ liệu căn hộ vừa thay đổi, vui lòng thử lại.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ được thu hồi phương tiện đang ở trạng thái APPROVED.' });
    console.error('[Vehicles Error - POST /:id/revoke]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
