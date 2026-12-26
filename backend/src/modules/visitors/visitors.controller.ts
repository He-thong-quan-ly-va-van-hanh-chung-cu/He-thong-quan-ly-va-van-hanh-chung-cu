// =========================================================================
// CONTROLLER QUẢN LÝ KHÁCH RA/VÀO & XÁC MINH PHƯƠNG TIỆN (PROMPT 7/10)
// Mounted at /api/security/visitors
//   - TUYỆT ĐỐI không tin linkedVehicleId / normalizedVehiclePlate từ client
//   - Tái sử dụng normalizeLicensePlate() từ vehicles.validator.ts
//   - Bảo vệ PII: ẩn phone khách khi thiếu visitors.view_contact; không trả PII chủ xe
//   - Không lưu CCCD/hộ chiếu/ảnh giấy tờ; không hard delete
// =========================================================================

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { AuditSeverity, Role, VehicleStatus, VisitorStatus } from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import {
  evaluateVehicleVerification,
  maskVisitorForCaller,
  normalizeLicensePlate,
  validateRegisterVisitorInput,
} from './visitors.validator';

const router = Router();
router.use(requireAuth);

function denyResident(req: Request, res: Response): boolean {
  if (req.user?.role === Role.RESIDENT) {
    res.status(403).json({ success: false, data: null, message: 'Cư dân không có quyền truy cập nhật ký khách nội bộ.' });
    return true;
  }
  return false;
}

function buildVisitorCode(): string {
  const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `VIS-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function resolveVehicleMatchFromDb(tx: any, normalizedPlate: string | null, now = new Date()) {
  if (!normalizedPlate) return evaluateVehicleVerification(null, now);
  const v = await tx.vehicle.findFirst({
    where: {
      normalizedPlate,
      status: { in: [VehicleStatus.APPROVED, VehicleStatus.REVOKED, VehicleStatus.PENDING_APPROVAL, VehicleStatus.REJECTED] },
    },
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    select: {
      id: true,
      vehicleType: true,
      status: true,
      effectiveFrom: true,
      revokedAt: true,
      room: { select: { roomNumber: true } },
    },
  });
  return evaluateVehicleVerification(v, now);
}

// GET /api/security/visitors
router.get('/', requirePermissions('visitors.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const { page, limit, skip } = parsePaginationParams(req.query, { defaultLimit: 20, maxLimit: 100 });
  const canViewContact = hasRequestPermission(req.user!, 'visitors.view_contact');
  const where: any = {};
  if (typeof req.query.status === 'string' && req.query.status.trim()) where.status = req.query.status.trim().toUpperCase();
  if (req.query.hostRoomId) {
    const rid = parsePositiveInt(req.query.hostRoomId);
    if (rid) where.hostRoomId = rid;
  }
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const q = req.query.search.trim();
    where.OR = [
      { visitorCode: { contains: q, mode: 'insensitive' } },
      { fullName: { contains: q, mode: 'insensitive' } },
      { normalizedVehiclePlate: { contains: q.replace(/[\s.\-_]+/g, '').toUpperCase() } },
    ];
  }

  const [total, rows] = await Promise.all([
    prisma.visitorLog.count({ where }),
    prisma.visitorLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        hostRoom: { select: { id: true, roomNumber: true, floor: true } },
        hostResident: { select: { id: true, fullName: true } },
        linkedVehicle: { select: { id: true, licensePlate: true, vehicleType: true, status: true } },
      },
    }),
  ]);
  return res.json({
    success: true,
    data: rows.map((r) => maskVisitorForCaller(r, canViewContact)),
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    message: 'Lấy danh sách khách ra vào thành công.',
  });
});

// GET /api/security/visitors/currently-inside
router.get('/currently-inside', requirePermissions('visitors.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const canViewContact = hasRequestPermission(req.user!, 'visitors.view_contact');
  const rows = await prisma.visitorLog.findMany({
    where: { status: VisitorStatus.CHECKED_IN },
    orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
    include: {
      hostRoom: { select: { id: true, roomNumber: true, floor: true } },
      hostResident: { select: { id: true, fullName: true } },
    },
  });
  return res.json({
    success: true,
    data: rows.map((r) => maskVisitorForCaller(r, canViewContact)),
    message: 'Lấy danh sách khách đang ở trong tòa nhà thành công.',
  });
});

// GET /api/security/visitors/verify-vehicle?plate=...
router.get('/verify-vehicle', requirePermissions('visitors.verify_vehicle'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const plate = normalizeLicensePlate(req.query.plate);
  if (!plate.isValid) {
    return res.status(400).json({ success: false, data: null, message: plate.error });
  }
  const match = await resolveVehicleMatchFromDb(prisma, plate.normalizedPlate!, new Date());
  // CHỈ trả thông tin tối thiểu phục vụ quyết định ra/vào — KHÔNG trả phone/email/username/địa chỉ chủ xe
  return res.json({
    success: true,
    data: {
      plate: plate.displayPlate,
      normalizedPlate: plate.normalizedPlate,
      matchStatus: match.matchStatus,
      vehicleType: match.vehicleType,
      roomNumber: match.roomNumber,
    },
    message: 'Xác minh biển số phương tiện hoàn tất.',
  });
});

// GET /api/security/visitors/:id
router.get('/:id', requirePermissions('visitors.view'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  const row = await prisma.visitorLog.findUnique({
    where: { id },
    include: {
      hostRoom: { select: { id: true, roomNumber: true, floor: true } },
      hostResident: { select: { id: true, fullName: true } },
      linkedVehicle: { select: { id: true, licensePlate: true, vehicleType: true, status: true } },
    },
  });
  if (!row) return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
  return res.json({
    success: true,
    data: maskVisitorForCaller(row, hasRequestPermission(req.user!, 'visitors.view_contact')),
    message: 'Lấy chi tiết hồ sơ khách thành công.',
  });
});

// POST /api/security/visitors
router.post('/', requirePermissions('visitors.register'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const v = validateRegisterVisitorInput(req.body);
  if (!v.isValid || !v.parsed) return res.status(400).json({ success: false, data: null, message: v.errors[0], errors: v.errors });

  try {
    const created = await prisma.$transaction(async (tx) => {
      if (v.parsed!.hostRoomId) {
        const room = await tx.room.findUnique({ where: { id: v.parsed!.hostRoomId }, select: { id: true, isArchived: true } });
        if (!room) throw new Error('ROOM_NOT_FOUND');
        if (room.isArchived) throw new Error('ROOM_ARCHIVED');
      }
      if (v.parsed!.hostResidentId) {
        const host = await tx.user.findUnique({
          where: { id: v.parsed!.hostResidentId },
          select: { id: true, role: true, isActive: true, isApproved: true, roomId: true },
        });
        if (!host || host.role !== Role.RESIDENT || !host.isActive || !host.isApproved) {
          throw new Error('INVALID_HOST_RESIDENT');
        }
        if (v.parsed!.hostRoomId && host.roomId !== v.parsed!.hostRoomId) {
          throw new Error('HOST_ROOM_MISMATCH');
        }
      }

      // Server tự đối chiếu biển số — TUYỆT ĐỐI bỏ qua linkedVehicleId từ client
      const vehMatch = await resolveVehicleMatchFromDb(tx, v.parsed!.normalizedVehiclePlate, new Date());

      const row = await tx.visitorLog.create({
        data: {
          visitorCode: buildVisitorCode(),
          fullName: v.parsed!.fullName,
          phone: v.parsed!.phone,
          company: v.parsed!.company,
          purpose: v.parsed!.purpose,
          hostRoomId: v.parsed!.hostRoomId,
          hostResidentId: v.parsed!.hostResidentId,
          expectedAt: v.parsed!.expectedAt,
          vehiclePlate: v.parsed!.vehiclePlate,
          normalizedVehiclePlate: v.parsed!.normalizedVehiclePlate,
          linkedVehicleId: vehMatch.linkedVehicleId,
          notes: v.parsed!.notes,
          status: VisitorStatus.EXPECTED,
          registeredById: req.user!.id,
        },
      });
      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'VISITOR_REGISTERED',
          entityType: 'VisitorLog',
          entityId: row.id,
          severity: AuditSeverity.INFO,
          afterData: { visitorCode: row.visitorCode, hostRoomId: row.hostRoomId, vehicleMatchStatus: vehMatch.matchStatus },
        },
        tx
      );
      return { ...row, vehicleMatchStatus: vehMatch.matchStatus };
    });

    return res.status(201).json({
      success: true,
      data: maskVisitorForCaller(created, hasRequestPermission(req.user!, 'visitors.view_contact')),
      message: 'Đăng ký khách đến thành công.',
    });
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg === 'ROOM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ tiếp đón.' });
    if (msg === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể đăng ký khách.' });
    if (msg === 'INVALID_HOST_RESIDENT') return res.status(400).json({ success: false, data: null, message: 'Cư dân tiếp đón không hợp lệ hoặc chưa được duyệt/đã khóa.' });
    if (msg === 'HOST_ROOM_MISMATCH') return res.status(400).json({ success: false, data: null, message: 'Cư dân tiếp đón không thuộc căn hộ đã chọn.' });
    console.error('[Visitor Register Error]:', sanitizeForLog(msg));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi đăng ký khách.' });
  }
});

router.post('/:id/approve', requirePermissions('visitors.approve'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VisitorLog" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.visitorLog.findUnique({ where: { id } });
      if (!row) throw new Error('NOT_FOUND');
      if (row.status !== VisitorStatus.EXPECTED) throw new Error('INVALID_STATE');
      const next = await tx.visitorLog.update({ where: { id }, data: { status: VisitorStatus.APPROVED } });
      await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'VISITOR_APPROVED', entityType: 'VisitorLog', entityId: id, severity: AuditSeverity.INFO }, tx);
      return next;
    });
    return res.json({ success: true, data: maskVisitorForCaller(updated, hasRequestPermission(req.user!, 'visitors.view_contact')), message: 'Đã xác nhận khách đến.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
    return res.status(409).json({ success: false, data: null, message: 'Chỉ xác nhận được khách ở trạng thái EXPECTED.' });
  }
});

router.post('/:id/check-in', requirePermissions('visitors.check_in'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VisitorLog" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.visitorLog.findUnique({ where: { id } });
      if (!row) throw new Error('NOT_FOUND');
      if (row.status === VisitorStatus.CHECKED_IN) throw new Error('ALREADY_CHECKED_IN');
      if (row.status !== VisitorStatus.EXPECTED && row.status !== VisitorStatus.APPROVED) throw new Error('INVALID_STATE');
      const vehMatch = await resolveVehicleMatchFromDb(tx, row.normalizedVehiclePlate, new Date());
      const next = await tx.visitorLog.update({
        where: { id },
        data: {
          status: VisitorStatus.CHECKED_IN,
          checkedInAt: new Date(),
          checkInById: req.user!.id,
          linkedVehicleId: vehMatch.linkedVehicleId,
        },
      });
      await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'VISITOR_CHECKED_IN', entityType: 'VisitorLog', entityId: id, severity: AuditSeverity.INFO, afterData: { vehicleMatchStatus: vehMatch.matchStatus } }, tx);
      return next;
    });
    return res.json({ success: true, data: maskVisitorForCaller(updated, hasRequestPermission(req.user!, 'visitors.view_contact')), message: 'Đã ghi nhận khách check-in.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
    if (err?.message === 'ALREADY_CHECKED_IN') return res.status(409).json({ success: false, data: null, message: 'Khách đã check-in rồi.' });
    return res.status(409).json({ success: false, data: null, message: 'Trạng thái hồ sơ không cho phép check-in.' });
  }
});

router.post('/:id/check-out', requirePermissions('visitors.check_out'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VisitorLog" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.visitorLog.findUnique({ where: { id } });
      if (!row) throw new Error('NOT_FOUND');
      if (row.status === VisitorStatus.CHECKED_OUT) throw new Error('ALREADY_CHECKED_OUT');
      if (row.status !== VisitorStatus.CHECKED_IN || !row.checkedInAt) throw new Error('CHECK_IN_REQUIRED');
      const next = await tx.visitorLog.update({
        where: { id },
        data: { status: VisitorStatus.CHECKED_OUT, checkedOutAt: new Date(), checkOutById: req.user!.id },
      });
      await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'VISITOR_CHECKED_OUT', entityType: 'VisitorLog', entityId: id, severity: AuditSeverity.INFO }, tx);
      return next;
    });
    return res.json({ success: true, data: maskVisitorForCaller(updated, hasRequestPermission(req.user!, 'visitors.view_contact')), message: 'Đã ghi nhận khách check-out.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
    if (err?.message === 'ALREADY_CHECKED_OUT') return res.status(409).json({ success: false, data: null, message: 'Khách đã check-out rồi.' });
    return res.status(409).json({ success: false, data: null, message: 'Không thể check-out khi khách chưa check-in.' });
  }
});

router.post('/:id/deny', requirePermissions('visitors.deny'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3) return res.status(400).json({ success: false, data: null, message: 'Từ chối vào cổng bắt buộc nhập lý do (tối thiểu 3 ký tự).' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VisitorLog" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.visitorLog.findUnique({ where: { id } });
      if (!row) throw new Error('NOT_FOUND');
      if (row.status !== VisitorStatus.EXPECTED && row.status !== VisitorStatus.APPROVED) throw new Error('INVALID_STATE');
      const next = await tx.visitorLog.update({ where: { id }, data: { status: VisitorStatus.DENIED, denialReason: reason } });
      await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'VISITOR_DENIED', entityType: 'VisitorLog', entityId: id, severity: AuditSeverity.WARNING, reason }, tx);
      return next;
    });
    return res.json({ success: true, data: maskVisitorForCaller(updated, hasRequestPermission(req.user!, 'visitors.view_contact')), message: 'Đã từ chối khách vào cổng.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
    return res.status(409).json({ success: false, data: null, message: 'Không thể từ chối hồ sơ khách ở trạng thái hiện tại.' });
  }
});

router.post('/:id/no-show', requirePermissions('visitors.deny'), async (req: Request, res: Response) => {
  if (denyResident(req, res)) return;
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã khách không hợp lệ.' });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "VisitorLog" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.visitorLog.findUnique({ where: { id } });
      if (!row) throw new Error('NOT_FOUND');
      if (row.status !== VisitorStatus.EXPECTED && row.status !== VisitorStatus.APPROVED) throw new Error('INVALID_STATE');
      const next = await tx.visitorLog.update({ where: { id }, data: { status: VisitorStatus.NO_SHOW } });
      await writeAuditLog({ ...buildAuditContextFromRequest(req), action: 'VISITOR_NO_SHOW', entityType: 'VisitorLog', entityId: id, severity: AuditSeverity.INFO }, tx);
      return next;
    });
    return res.json({ success: true, data: maskVisitorForCaller(updated, hasRequestPermission(req.user!, 'visitors.view_contact')), message: 'Đã đánh dấu khách không đến.' });
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ khách.' });
    return res.status(409).json({ success: false, data: null, message: 'Chỉ đánh dấu NO_SHOW cho khách chưa check-in.' });
  }
});

export default router;
