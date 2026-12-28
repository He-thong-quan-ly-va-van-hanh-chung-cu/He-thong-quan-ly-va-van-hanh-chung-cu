// =========================================================================
// PHÂN HỆ QUẢN LÝ CĂN HỘ (ROOMS MODULE) — Prompt 5/10
// - CRUD căn hộ kèm RoomType, lọc tầng/loại/trạng thái/isArchived
// - Soft archive & Restore (chặn xóa cứng, chặn archive khi còn ràng buộc hoạt động/công nợ)
// - Occupancy đồng bộ qua shared rooms.occupancy.service.ts (active+approved + HouseholdMember)
// - AuditLog cho mọi thao tác create / update / archive / restore
// =========================================================================

import { Router, Request, Response } from 'express';
import {
  AuditSeverity,
  HouseholdMemberStatus,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Role,
  RoomStatus,
  TicketStatus,
  VehicleStatus,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, requireAuth, requireAnyPermissions, requirePermissions } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { roomsRateLimiter } from '../../common/middleware/rate-limit';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { renameSocketRoom } from '../notifications/notifications.socket';
import {
  computeBatchRoomOccupancies,
  countRoomOccupantsTx,
  lockRoomsInOrderTx,
  recomputeRoomOccupancyTx,
} from './rooms.occupancy.service';
import {
  validateArchiveRoomInput,
  validateCreateRoomInput,
  validateRoomIdParam,
  validateRoomsQuery,
  validateUpdateRoomInput,
} from './rooms.validator';

const roomsRouter = Router();

roomsRouter.use(extractUser);
roomsRouter.use(requireAuth);
roomsRouter.use(roomsRateLimiter);

/**
 * GET /api/rooms
 * Mặc định chỉ hiển thị căn hộ chưa lưu trữ (isArchived = false), trừ khi truyền isArchived=true hoặc includeArchived=true
 */
roomsRouter.get(
  '/',
  requireAnyPermissions('rooms.create', 'rooms.update', 'residents.view', 'tickets.view_all', 'invoices.view_all'),
  async (req: Request, res: Response) => {
    try {
      const validation = validateRoomsQuery(req.query);
      if (!validation.isValid || !validation.parsed) {
        return res.status(400).json({
          success: false,
          data: null,
          message: validation.errors.join('; '),
        });
      }

      const { page, limit, search, floor, status, type, isArchived, includeArchived } = validation.parsed;

      const whereCondition: any = {};

      if (search) {
        whereCondition.roomNumber = {
          contains: search,
          mode: 'insensitive',
        };
      }

      if (floor !== undefined) whereCondition.floor = floor;
      if (status !== undefined) whereCondition.status = status;
      if (type !== undefined) whereCondition.type = type;

      if (isArchived !== undefined) {
        whereCondition.isArchived = isArchived;
      } else if (!includeArchived) {
        whereCondition.isArchived = false;
      }

      const skip = (page - 1) * limit;

      const [total, rooms] = await Promise.all([
        prisma.room.count({ where: whereCondition }),
        prisma.room.findMany({
          where: whereCondition,
          skip,
          take: limit,
          orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
          select: {
            id: true,
            roomNumber: true,
            floor: true,
            area: true,
            type: true,
            status: true,
            isArchived: true,
            archivedAt: true,
            archiveReason: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      const occupancyMap = await computeBatchRoomOccupancies(
        prisma,
        rooms.map((r) => r.id)
      );

      const mappedRooms = rooms.map((r) => {
        const occ = occupancyMap.get(r.id) || { residentCount: 0, householdMemberCount: 0, occupantCount: 0 };
        return {
          ...r,
          residentCount: occ.residentCount,
          householdMemberCount: occ.householdMemberCount,
          occupantCount: occ.occupantCount,
        };
      });

      const totalPages = Math.ceil(total / limit) || 1;

      return res.status(200).json({
        success: true,
        data: mappedRooms,
        message: 'Lấy danh mục căn hộ thành công.',
        pagination: { page, limit, total, totalPages },
      });
    } catch (error: any) {
      console.error('[Rooms Controller Error - GET /]:', sanitizeForLog(String(error?.message || 'Unknown error')));
      return res.status(500).json({
        success: false,
        data: null,
        message: 'Lỗi máy chủ khi lấy danh mục căn hộ.',
      });
    }
  }
);

/**
 * GET /api/rooms/:id
 * Chi tiết căn hộ (resident/household/vehicle/meter/invoice summary — không lộ PII liên hệ)
 */
roomsRouter.get(
  '/:id',
  requireAnyPermissions('rooms.view', 'rooms.create', 'rooms.update', 'residents.view', 'tickets.view_all', 'invoices.view_all'),
  async (req: Request, res: Response) => {
    try {
      const idValidation = validateRoomIdParam(req.params.id);
      if (!idValidation.isValid || !idValidation.roomId) {
        return res.status(400).json({ success: false, data: null, message: idValidation.error });
      }
      const roomId = idValidation.roomId;

      if (req.user!.role === Role.RESIDENT && req.user!.roomId !== roomId) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền xem thông tin căn hộ khác.',
        });
      }

      const room = await prisma.room.findUnique({
        where: { id: roomId },
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          area: true,
          type: true,
          status: true,
          isArchived: true,
          archivedAt: true,
          archivedById: true,
          archiveReason: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      if (!room) {
        return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
      }

      const occMap = await computeBatchRoomOccupancies(prisma, [roomId]);
      const occ = occMap.get(roomId) || { residentCount: 0, householdMemberCount: 0, occupantCount: 0 };

      const [activeVehicles, openTickets, activeMeters, unpaidInvoices] = await Promise.all([
        typeof (prisma as any).vehicle?.count === 'function'
          ? (prisma as any).vehicle.count({
              where: { roomId, status: { in: [VehicleStatus.PENDING_APPROVAL, VehicleStatus.APPROVED] } },
            })
          : 0,
        prisma.ticket.count({
          where: {
            roomId,
            status: { in: [TicketStatus.PENDING, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, TicketStatus.COMPLETED] },
          },
        }),
        typeof (prisma as any).utilityMeter?.count === 'function'
          ? (prisma as any).utilityMeter.count({ where: { roomId, isActive: true } })
          : 0,
        prisma.invoice.count({
          where: {
            roomId,
            workflowStatus: { in: [InvoiceWorkflowStatus.DRAFT, InvoiceWorkflowStatus.PENDING_APPROVAL, InvoiceWorkflowStatus.ISSUED] },
            status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID] },
          },
        }),
      ]);

      return res.status(200).json({
        success: true,
        data: {
          ...room,
          ...occ,
          activeVehicleCount: activeVehicles,
          openTicketCount: openTickets,
          activeMeterCount: activeMeters,
          unpaidInvoiceCount: unpaidInvoices,
        },
        message: 'Lấy chi tiết căn hộ thành công.',
      });
    } catch (error: any) {
      console.error('[Rooms Controller Error - GET /:id]:', sanitizeForLog(String(error?.message || 'Unknown error')));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy chi tiết căn hộ.' });
    }
  }
);

/**
 * POST /api/rooms
 */
roomsRouter.post('/', requirePermissions('rooms.create'), async (req: Request, res: Response) => {
  try {
    const validation = validateCreateRoomInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { roomNumber, floor, area, type, status } = validation.parsed;

    const existing = await prisma.room.findUnique({ where: { roomNumber } });
    if (existing) {
      return res.status(409).json({
        success: false,
        data: null,
        message: `Số phòng [${roomNumber}] đã tồn tại trong hệ thống (bao gồm căn hộ đã lưu trữ).`,
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const newRoom = await prisma.$transaction(async (tx) => {
      const created = await tx.room.create({
        data: { roomNumber, floor, area, type, status, isArchived: false },
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          area: true,
          type: true,
          status: true,
          isArchived: true,
          archivedAt: true,
          archiveReason: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ROOM_CREATED',
          entityType: 'Room',
          entityId: created.id,
          severity: AuditSeverity.INFO,
          afterData: { roomNumber: created.roomNumber, floor: created.floor, area: created.area, type: created.type, status: created.status },
        },
        tx
      );
      return created;
    });

    return res.status(201).json({
      success: true,
      data: { ...newRoom, residentCount: 0, householdMemberCount: 0, occupantCount: 0 },
      message: 'Tạo căn hộ mới thành công.',
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Số phòng đã tồn tại trong hệ thống.',
      });
    }
    console.error('[Rooms Controller Error - POST /]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tạo căn hộ mới.' });
  }
});

/**
 * PUT /api/rooms/:id
 */
roomsRouter.put('/:id', requirePermissions('rooms.update'), async (req: Request, res: Response) => {
  try {
    const idValidation = validateRoomIdParam(req.params.id);
    if (!idValidation.isValid || !idValidation.roomId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: idValidation.error || 'Mã định danh căn hộ không hợp lệ.',
      });
    }

    const roomId = idValidation.roomId;
    const bodyValidation = validateUpdateRoomInput(req.body);
    if (!bodyValidation.isValid || !bodyValidation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: bodyValidation.errors.join('; '),
      });
    }

    const parsed = bodyValidation.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const txResult = await prisma.$transaction(async (tx) => {
      await lockRoomsInOrderTx(tx, [roomId]);

      const currentRoom = await tx.room.findUnique({ where: { id: roomId } });
      if (!currentRoom) throw new Error('ROOM_NOT_FOUND');
      if (currentRoom.isArchived) throw new Error('ROOM_ARCHIVED');

      if (parsed.roomNumber && parsed.roomNumber !== currentRoom.roomNumber) {
        const duplicate = await tx.room.findUnique({ where: { roomNumber: parsed.roomNumber } });
        if (duplicate && duplicate.id !== roomId) throw new Error('DUPLICATE_ROOM_NUMBER');
      }

      const occ = await countRoomOccupantsTx(tx, roomId);

      if (parsed.status === RoomStatus.VACANT && occ.occupantCount > 0) {
        throw new Error('STATUS_GUARD_VACANT_CONFLICT');
      }
      if (parsed.status === RoomStatus.OCCUPIED && occ.occupantCount === 0) {
        throw new Error('STATUS_GUARD_OCCUPIED_CONFLICT');
      }

      const updateData: any = {};
      if (parsed.roomNumber) updateData.roomNumber = parsed.roomNumber;
      if (parsed.floor !== undefined) updateData.floor = parsed.floor;
      if (parsed.area !== undefined) updateData.area = parsed.area;
      if (parsed.type !== undefined) updateData.type = parsed.type;
      if (parsed.status) updateData.status = parsed.status;

      const updated = await tx.room.update({
        where: { id: roomId },
        data: updateData,
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          area: true,
          type: true,
          status: true,
          isArchived: true,
          archivedAt: true,
          archiveReason: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (parsed.roomNumber && parsed.roomNumber !== currentRoom.roomNumber) {
        await tx.notification.updateMany({
          where: { targetRoomId: roomId },
          data: { targetRoom: parsed.roomNumber },
        });
      }

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ROOM_UPDATED',
          entityType: 'Room',
          entityId: roomId,
          severity: AuditSeverity.INFO,
          beforeData: {
            roomNumber: currentRoom.roomNumber,
            floor: currentRoom.floor,
            area: currentRoom.area,
            type: currentRoom.type,
            status: currentRoom.status,
          },
          afterData: {
            roomNumber: updated.roomNumber,
            floor: updated.floor,
            area: updated.area,
            type: updated.type,
            status: updated.status,
          },
        },
        tx
      );

      return {
        previousRoomNumber: currentRoom.roomNumber,
        updatedRoom: {
          ...updated,
          residentCount: occ.residentCount,
          householdMemberCount: occ.householdMemberCount,
          occupantCount: occ.occupantCount,
        },
      };
    });

    if (parsed.roomNumber && parsed.roomNumber !== txResult.previousRoomNumber) {
      await renameSocketRoom(roomId, txResult.previousRoomNumber, parsed.roomNumber);
    }

    return res.status(200).json({
      success: true,
      data: txResult.updatedRoom,
      message: 'Cập nhật thông tin căn hộ thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'ROOM_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ với mã định danh yêu cầu.' });
    }
    if (error?.message === 'ROOM_ARCHIVED') {
      return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã lưu trữ, vui lòng khôi phục trước khi chỉnh sửa.' });
    }
    if (error?.message === 'DUPLICATE_ROOM_NUMBER' || error?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Số phòng đã tồn tại trên căn hộ khác.' });
    }
    if (error?.message === 'STATUS_GUARD_VACANT_CONFLICT') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Không thể chuyển căn hộ sang trạng thái Trống (VACANT) khi vẫn còn cư dân/thành viên hộ đang cư trú.',
      });
    }
    if (error?.message === 'STATUS_GUARD_OCCUPIED_CONFLICT') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Không thể chuyển căn hộ sang trạng thái Đang có người ở (OCCUPIED) khi chưa có cư dân nào được phê duyệt.',
      });
    }
    console.error('[Rooms Controller Error - PUT /:id]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật thông tin căn hộ.' });
  }
});

/**
 * POST /api/rooms/:id/archive
 * Soft archive căn hộ — chặn khi còn cư dân active+approved, thành viên hộ, ticket mở, xe active, đồng hồ active hoặc công nợ chưa thanh toán.
 */
roomsRouter.post('/:id/archive', requirePermissions('rooms.archive'), async (req: Request, res: Response) => {
  try {
    const idValidation = validateRoomIdParam(req.params.id);
    if (!idValidation.isValid || !idValidation.roomId) {
      return res.status(400).json({ success: false, data: null, message: idValidation.error });
    }
    const reasonVal = validateArchiveRoomInput(req.body);
    if (!reasonVal.isValid || !reasonVal.parsed) {
      return res.status(400).json({ success: false, data: null, message: reasonVal.errors.join('; ') });
    }

    const roomId = idValidation.roomId;
    const { reason } = reasonVal.parsed;
    const auditCtx = buildAuditContextFromRequest(req);

    const archived = await prisma.$transaction(async (tx) => {
      await lockRoomsInOrderTx(tx, [roomId]);
      const room = await tx.room.findUnique({ where: { id: roomId } });
      if (!room) throw new Error('ROOM_NOT_FOUND');
      if (room.isArchived) throw new Error('ROOM_ALREADY_ARCHIVED');

      const [activeResidents, activeMembers, openTickets, activeVehicles, activeMeters, unpaidInvoices] = await Promise.all([
        tx.user.count({ where: { roomId, role: Role.RESIDENT, isActive: true, isApproved: true } }),
        typeof (tx as any).householdMember?.count === 'function'
          ? (tx as any).householdMember.count({
              where: { roomId, status: { in: [HouseholdMemberStatus.PENDING_APPROVAL, HouseholdMemberStatus.APPROVED] } },
            })
          : 0,
        tx.ticket.count({
          where: {
            roomId,
            status: { in: [TicketStatus.PENDING, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, TicketStatus.COMPLETED] },
          },
        }),
        typeof (tx as any).vehicle?.count === 'function'
          ? (tx as any).vehicle.count({
              where: { roomId, status: { in: [VehicleStatus.PENDING_APPROVAL, VehicleStatus.APPROVED] } },
            })
          : 0,
        typeof (tx as any).utilityMeter?.count === 'function'
          ? (tx as any).utilityMeter.count({ where: { roomId, isActive: true } })
          : 0,
        tx.invoice.count({
          where: {
            roomId,
            workflowStatus: { in: [InvoiceWorkflowStatus.DRAFT, InvoiceWorkflowStatus.PENDING_APPROVAL, InvoiceWorkflowStatus.ISSUED] },
            status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.PARTIALLY_PAID] },
          },
        }),
      ]);

      const blockers: string[] = [];
      if (activeResidents > 0) blockers.push(`${activeResidents} cư dân đang hoạt động`);
      if (activeMembers > 0) blockers.push(`${activeMembers} thành viên hộ đang chờ/cư trú`);
      if (openTickets > 0) blockers.push(`${openTickets} phiếu sự cố chưa đóng`);
      if (activeVehicles > 0) blockers.push(`${activeVehicles} phương tiện chưa thu hồi`);
      if (activeMeters > 0) blockers.push(`${activeMeters} đồng hồ điện/nước đang hoạt động`);
      if (unpaidInvoices > 0) blockers.push(`${unpaidInvoices} hóa đơn chưa thanh toán hết`);

      if (blockers.length > 0) {
        throw new Error(`ARCHIVE_BLOCKED: Không thể lưu trữ căn hộ ${room.roomNumber} do còn ${blockers.join(', ')}.`);
      }

      const updated = await tx.room.update({
        where: { id: roomId },
        data: {
          isArchived: true,
          archivedAt: new Date(),
          archivedById: req.user!.id,
          archiveReason: reason,
        },
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          area: true,
          type: true,
          status: true,
          isArchived: true,
          archivedAt: true,
          archivedById: true,
          archiveReason: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ROOM_ARCHIVED',
          entityType: 'Room',
          entityId: roomId,
          severity: AuditSeverity.WARNING,
          beforeData: { isArchived: false, status: room.status },
          afterData: { isArchived: true, status: updated.status },
          reason,
        },
        tx
      );

      return updated;
    });

    return res.status(200).json({
      success: true,
      data: archived,
      message: 'Lưu trữ mềm căn hộ thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'ROOM_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    }
    if (error?.message === 'ROOM_ALREADY_ARCHIVED') {
      return res.status(409).json({ success: false, data: null, message: 'Căn hộ đã được lưu trữ trước đó.' });
    }
    if (error?.message?.startsWith('ARCHIVE_BLOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace('ARCHIVE_BLOCKED: ', '') });
    }
    console.error('[Rooms Controller Error - POST /:id/archive]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lưu trữ căn hộ.' });
  }
});

/**
 * POST /api/rooms/:id/restore
 * Khôi phục căn hộ đã lưu trữ mềm và đồng bộ lại occupancy
 */
roomsRouter.post('/:id/restore', requirePermissions('rooms.restore'), async (req: Request, res: Response) => {
  try {
    const idValidation = validateRoomIdParam(req.params.id);
    if (!idValidation.isValid || !idValidation.roomId) {
      return res.status(400).json({ success: false, data: null, message: idValidation.error });
    }

    const roomId = idValidation.roomId;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : null;
    const auditCtx = buildAuditContextFromRequest(req);

    const restored = await prisma.$transaction(async (tx) => {
      await lockRoomsInOrderTx(tx, [roomId]);
      const room = await tx.room.findUnique({ where: { id: roomId } });
      if (!room) throw new Error('ROOM_NOT_FOUND');
      if (!room.isArchived) throw new Error('ROOM_NOT_ARCHIVED');

      await tx.room.update({
        where: { id: roomId },
        data: {
          isArchived: false,
          archivedAt: null,
          archivedById: null,
          archiveReason: null,
        },
      });

      const occ = await recomputeRoomOccupancyTx(tx, roomId, { alreadyLocked: true });
      const updated = await tx.room.findUnique({
        where: { id: roomId },
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          area: true,
          type: true,
          status: true,
          isArchived: true,
          archivedAt: true,
          archiveReason: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'ROOM_RESTORED',
          entityType: 'Room',
          entityId: roomId,
          severity: AuditSeverity.INFO,
          beforeData: { isArchived: true, archiveReason: room.archiveReason },
          afterData: { isArchived: false, status: updated?.status },
          reason,
        },
        tx
      );

      return {
        ...updated,
        residentCount: occ?.residentCount ?? 0,
        householdMemberCount: occ?.householdMemberCount ?? 0,
        occupantCount: occ?.occupantCount ?? 0,
      };
    });

    return res.status(200).json({
      success: true,
      data: restored,
      message: 'Khôi phục căn hộ thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'ROOM_NOT_FOUND') {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy căn hộ.' });
    }
    if (error?.message === 'ROOM_NOT_ARCHIVED') {
      return res.status(409).json({ success: false, data: null, message: 'Căn hộ hiện không ở trạng thái lưu trữ.' });
    }
    console.error('[Rooms Controller Error - POST /:id/restore]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi khôi phục căn hộ.' });
  }
});

export default roomsRouter;
