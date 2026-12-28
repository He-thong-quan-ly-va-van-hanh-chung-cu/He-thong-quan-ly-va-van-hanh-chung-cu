// =========================================================================
// PHÂN HỆ QUẢN LÝ HỘ GIA ĐÌNH (HOUSEHOLDS MODULE — /api/households)
// Prompt 5/10:
//   - Cư dân chỉ xem/đăng ký/cập nhật trong phạm vi phòng của chính mình (lấy từ DB, không tin client roomId)
//   - Không tự duyệt, không liên kết user phòng khác, không double-count occupancy
//   - Duyệt/Từ chối/Move-out có FOR UPDATE lock, recomputeRoomOccupancyTx & AuditLog
// =========================================================================

import { Router, Request, Response } from 'express';
import { AuditSeverity, HouseholdMemberStatus, Role } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  hasRequestPermission,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { residentsRateLimiter } from '../../common/middleware/rate-limit';
import { parsePaginationParams, parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { lockRoomsInOrderTx, recomputeRoomOccupancyTx } from '../rooms/rooms.occupancy.service';
import {
  VALID_MEMBER_STATUSES,
  validateCreateHouseholdMemberInput,
  validateUpdateHouseholdMemberInput,
} from './households.validator';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(residentsRateLimiter);

function maskMemberForViewer(member: any, reqUser: NonNullable<Request['user']>) {
  const canViewPhone =
    hasRequestPermission(reqUser, 'residents.view_contact') ||
    (reqUser.role === Role.RESIDENT && reqUser.roomId !== null && member.roomId === reqUser.roomId);
  const { activeLinkedUserKey: _omitKey, ...rest } = member;
  if (!canViewPhone) {
    const { phone: _omitPhone, ...noPhone } = rest;
    return noPhone;
  }
  return rest;
}

const MEMBER_ROOM_SELECT = {
  id: true,
  roomNumber: true,
  floor: true,
  type: true,
  status: true,
  isArchived: true,
};

const MEMBER_LINKED_USER_SELECT = {
  id: true,
  username: true,
  fullName: true,
  isApproved: true,
  isActive: true,
};

// GET /api/households
router.get('/', requirePermissions('households.view'), async (req: Request, res: Response) => {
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
      if (!parsedRoomId) {
        return res.status(400).json({ success: false, data: null, message: 'Mã căn hộ (roomId) không hợp lệ.' });
      }
      where.roomId = parsedRoomId;
    }

    if (req.query.status !== undefined && req.query.status !== '') {
      const s = String(req.query.status).trim().toUpperCase();
      if (!VALID_MEMBER_STATUSES.includes(s as HouseholdMemberStatus)) {
        return res.status(400).json({ success: false, data: null, message: 'Trạng thái thành viên không hợp lệ.' });
      }
      where.status = s as HouseholdMemberStatus;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      where.OR = [
        { fullName: { contains: term, mode: 'insensitive' } },
        { room: { roomNumber: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.householdMember.count({ where }),
      prisma.householdMember.findMany({
        where,
        skip: pag.skip,
        take: pag.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          room: { select: MEMBER_ROOM_SELECT },
          linkedUser: { select: MEMBER_LINKED_USER_SELECT },
          registeredBy: { select: { id: true, fullName: true } },
          approvedBy: { select: { id: true, fullName: true } },
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: items.map((m) => maskMemberForViewer(m, currentUser)),
      pagination: {
        page: pag.page,
        limit: pag.limit,
        total,
        totalPages: Math.ceil(total / pag.limit) || 1,
      },
      message: 'Lấy danh sách thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    console.error('[Households Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy danh sách hộ gia đình.' });
  }
});

// GET /api/households/:id
router.get('/:id', requirePermissions('households.view'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID thành viên không hợp lệ.' });

    const member = await prisma.householdMember.findUnique({
      where: { id },
      include: {
        room: { select: MEMBER_ROOM_SELECT },
        linkedUser: { select: MEMBER_LINKED_USER_SELECT },
        registeredBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
        vehicles: {
          select: { id: true, vehicleType: true, licensePlate: true, status: true },
        },
      },
    });
    if (!member) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy thành viên hộ gia đình.' });
    }
    if (req.user!.role === Role.RESIDENT && req.user!.roomId !== member.roomId) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem thành viên hộ gia đình của căn hộ khác.',
      });
    }
    return res.status(200).json({
      success: true,
      data: maskMemberForViewer(member, req.user!),
      message: 'Lấy chi tiết thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    console.error('[Households Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/households
router.post('/', requirePermissions('households.create'), async (req: Request, res: Response) => {
  try {
    const val = validateCreateHouseholdMemberInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;

    // Không tin roomId từ cư dân — luôn lấy từ DB principal
    let targetRoomId: number;
    if (currentUser.role === Role.RESIDENT) {
      if (!currentUser.roomId) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn chưa được gán căn hộ nên không thể đăng ký thành viên hộ.',
        });
      }
      if (input.roomId !== undefined && input.roomId !== currentUser.roomId) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn chỉ có thể đăng ký thành viên cho căn hộ của chính mình.',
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

      if (input.linkedUserId !== null) {
        const linkedUser = await tx.user.findUnique({
          where: { id: input.linkedUserId },
          select: { id: true, role: true, roomId: true, isActive: true },
        });
        if (!linkedUser || linkedUser.role !== Role.RESIDENT) {
          throw new Error('INVALID_LINKED_USER');
        }
        if (linkedUser.roomId !== targetRoomId) {
          throw new Error('LINKED_USER_ROOM_MISMATCH');
        }
      }

      const activeLinkedUserKey = input.linkedUserId !== null ? String(input.linkedUserId) : null;
      const member = await tx.householdMember.create({
        data: {
          roomId: targetRoomId,
          fullName: input.fullName,
          relationship: input.relationship,
          memberType: input.memberType,
          phone: input.phone,
          linkedUserId: input.linkedUserId,
          activeLinkedUserKey,
          status: HouseholdMemberStatus.PENDING_APPROVAL, // luôn chờ duyệt
          moveInDate: input.moveInDate,
          registeredById: currentUser.id,
        },
        include: {
          room: { select: MEMBER_ROOM_SELECT },
          linkedUser: { select: MEMBER_LINKED_USER_SELECT },
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'HOUSEHOLD_MEMBER_CREATED',
          entityType: 'HouseholdMember',
          entityId: member.id,
          severity: AuditSeverity.INFO,
          afterData: {
            roomId: member.roomId,
            relationship: member.relationship,
            memberType: member.memberType,
            linkedUserId: member.linkedUserId,
            status: member.status,
          },
        },
        tx
      );
      return member;
    });

    return res.status(201).json({
      success: true,
      data: maskMemberForViewer(created, currentUser),
      message: 'Đăng ký thành viên hộ gia đình thành công (chờ BQL phê duyệt).',
    });
  } catch (error: any) {
    if (error?.message === 'ROOM_NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể đăng ký thành viên.' });
    if (error?.message === 'INVALID_LINKED_USER') return res.status(400).json({ success: false, data: null, message: 'Tài khoản liên kết không phải là cư dân hợp lệ.' });
    if (error?.message === 'LINKED_USER_ROOM_MISMATCH') return res.status(403).json({ success: false, data: null, message: 'Không thể liên kết tài khoản cư dân thuộc căn hộ khác.' });
    if (error?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Tài khoản cư dân này đã có hồ sơ thành viên hộ đang hoạt động/chờ duyệt.' });
    }
    console.error('[Households Error - POST /]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi đăng ký thành viên hộ gia đình.' });
  }
});

// PUT /api/households/:id
router.put('/:id', requirePermissions('households.update'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID thành viên không hợp lệ.' });

    const val = validateUpdateHouseholdMemberInput(req.body);
    if (!val.isValid || !val.parsed) {
      return res.status(400).json({ success: false, data: null, message: val.errors.join('; ') });
    }
    const input = val.parsed;
    const currentUser = req.user!;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "HouseholdMember" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.householdMember.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');

      if (currentUser.role === Role.RESIDENT) {
        if (existing.roomId !== currentUser.roomId) throw new Error('FORBIDDEN_ROOM');
        if (existing.status !== HouseholdMemberStatus.PENDING_APPROVAL) throw new Error('RESIDENT_CANNOT_EDIT_APPROVED');
      } else if (existing.status === HouseholdMemberStatus.MOVED_OUT || existing.status === HouseholdMemberStatus.REJECTED) {
        throw new Error('TERMINAL_STATUS');
      }

      if (input.linkedUserId !== undefined && input.linkedUserId !== null) {
        const linkedUser = await tx.user.findUnique({
          where: { id: input.linkedUserId },
          select: { id: true, role: true, roomId: true },
        });
        if (!linkedUser || linkedUser.role !== Role.RESIDENT) throw new Error('INVALID_LINKED_USER');
        if (linkedUser.roomId !== existing.roomId) throw new Error('LINKED_USER_ROOM_MISMATCH');
      }

      const data: any = { ...input };
      if (Object.prototype.hasOwnProperty.call(input, 'linkedUserId')) {
        const isActiveStatus =
          existing.status === HouseholdMemberStatus.PENDING_APPROVAL ||
          existing.status === HouseholdMemberStatus.APPROVED;
        data.activeLinkedUserKey =
          isActiveStatus && input.linkedUserId ? String(input.linkedUserId) : null;
      }

      const saved = await tx.householdMember.update({
        where: { id },
        data,
        include: {
          room: { select: MEMBER_ROOM_SELECT },
          linkedUser: { select: MEMBER_LINKED_USER_SELECT },
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'HOUSEHOLD_MEMBER_UPDATED',
          entityType: 'HouseholdMember',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { relationship: existing.relationship, memberType: existing.memberType, linkedUserId: existing.linkedUserId },
          afterData: { relationship: saved.relationship, memberType: saved.memberType, linkedUserId: saved.linkedUserId },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: maskMemberForViewer(updated, currentUser),
      message: 'Cập nhật hồ sơ thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy thành viên hộ gia đình.' });
    if (error?.message === 'FORBIDDEN_ROOM') return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền sửa thành viên căn hộ khác.' });
    if (error?.message === 'RESIDENT_CANNOT_EDIT_APPROVED') return res.status(409).json({ success: false, data: null, message: 'Cư dân chỉ được chỉnh sửa hồ sơ đang chờ duyệt.' });
    if (error?.message === 'TERMINAL_STATUS') return res.status(409).json({ success: false, data: null, message: 'Không thể chỉnh sửa hồ sơ đã từ chối hoặc đã chuyển đi.' });
    if (error?.message === 'INVALID_LINKED_USER') return res.status(400).json({ success: false, data: null, message: 'Tài khoản liên kết không hợp lệ.' });
    if (error?.message === 'LINKED_USER_ROOM_MISMATCH') return res.status(403).json({ success: false, data: null, message: 'Không thể liên kết tài khoản thuộc căn hộ khác.' });
    if (error?.code === 'P2002') return res.status(409).json({ success: false, data: null, message: 'Tài khoản cư dân này đã liên kết với một hồ sơ thành viên hộ khác.' });
    console.error('[Households Error - PUT /:id]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/households/:id/approve
router.post('/:id/approve', requirePermissions('households.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID thành viên không hợp lệ.' });
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "HouseholdMember" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.householdMember.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === HouseholdMemberStatus.APPROVED) return existing;
      if (existing.status !== HouseholdMemberStatus.PENDING_APPROVAL) throw new Error('INVALID_STATUS');

      await lockRoomsInOrderTx(tx, [existing.roomId]);
      const room = await tx.room.findUnique({ where: { id: existing.roomId } });
      if (!room || room.isArchived) throw new Error('ROOM_ARCHIVED');

      const saved = await tx.householdMember.update({
        where: { id },
        data: {
          status: HouseholdMemberStatus.APPROVED,
          approvedById: req.user!.id,
          approvedAt: new Date(),
          rejectionReason: null,
        },
        include: { room: { select: MEMBER_ROOM_SELECT }, linkedUser: { select: MEMBER_LINKED_USER_SELECT } },
      });

      await recomputeRoomOccupancyTx(tx, existing.roomId, { alreadyLocked: true });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'HOUSEHOLD_MEMBER_APPROVED',
          entityType: 'HouseholdMember',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status },
          afterData: { status: saved.status, roomId: saved.roomId },
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: maskMemberForViewer(updated, req.user!),
      message: 'Phê duyệt thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy thành viên.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể duyệt hồ sơ đang chờ phê duyệt.' });
    if (error?.message === 'ROOM_ARCHIVED') return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, không thể phê duyệt.' });
    console.error('[Households Error - POST /:id/approve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/households/:id/reject
router.post('/:id/reject', requirePermissions('households.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID thành viên không hợp lệ.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      return res.status(400).json({ success: false, data: null, message: 'Lý do từ chối (reason) phải từ 3 đến 500 ký tự.' });
    }
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "HouseholdMember" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.householdMember.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== HouseholdMemberStatus.PENDING_APPROVAL) throw new Error('INVALID_STATUS');

      const saved = await tx.householdMember.update({
        where: { id },
        data: {
          status: HouseholdMemberStatus.REJECTED,
          rejectionReason: reason,
          activeLinkedUserKey: null,
        },
        include: { room: { select: MEMBER_ROOM_SELECT } },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'HOUSEHOLD_MEMBER_REJECTED',
          entityType: 'HouseholdMember',
          entityId: id,
          severity: AuditSeverity.WARNING,
          beforeData: { status: existing.status },
          afterData: { status: saved.status },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: maskMemberForViewer(updated, req.user!),
      message: 'Từ chối đăng ký thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy thành viên.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể từ chối hồ sơ đang chờ duyệt.' });
    console.error('[Households Error - POST /:id/reject]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

// POST /api/households/:id/move-out
router.post('/:id/move-out', requirePermissions('households.approve'), async (req: Request, res: Response) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ success: false, data: null, message: 'ID thành viên không hợp lệ.' });
    const moveOutDateRaw = req.body?.moveOutDate ? new Date(req.body.moveOutDate) : new Date();
    if (Number.isNaN(moveOutDateRaw.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Ngày chuyển đi không hợp lệ.' });
    }
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : null;
    const auditCtx = buildAuditContextFromRequest(req);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "HouseholdMember" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.householdMember.findUnique({ where: { id } });
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status !== HouseholdMemberStatus.APPROVED) throw new Error('INVALID_STATUS');

      const effectiveMoveOut = moveOutDateRaw < existing.moveInDate ? existing.moveInDate : moveOutDateRaw;
      await lockRoomsInOrderTx(tx, [existing.roomId]);

      const saved = await tx.householdMember.update({
        where: { id },
        data: {
          status: HouseholdMemberStatus.MOVED_OUT,
          moveOutDate: effectiveMoveOut,
          activeLinkedUserKey: null,
        },
        include: { room: { select: MEMBER_ROOM_SELECT } },
      });

      await recomputeRoomOccupancyTx(tx, existing.roomId, { alreadyLocked: true });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'HOUSEHOLD_MEMBER_MOVED_OUT',
          entityType: 'HouseholdMember',
          entityId: id,
          severity: AuditSeverity.INFO,
          beforeData: { status: existing.status, roomId: existing.roomId },
          afterData: { status: saved.status, moveOutDate: saved.moveOutDate?.toISOString() },
          reason,
        },
        tx
      );
      return saved;
    });

    return res.status(200).json({
      success: true,
      data: maskMemberForViewer(updated, req.user!),
      message: 'Xác nhận chuyển đi thành viên hộ gia đình thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'NOT_FOUND') return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy thành viên.' });
    if (error?.message === 'INVALID_STATUS') return res.status(409).json({ success: false, data: null, message: 'Chỉ có thể xác nhận chuyển đi đối với thành viên đang cư trú (APPROVED).' });
    console.error('[Households Error - POST /:id/move-out]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ.' });
  }
});

export default router;
