import { Router, Request, Response } from 'express';
import { AuditSeverity, Role } from '@prisma/client';
import prisma from '../../database/prisma';
import { extractUser, hasRequestPermission, requireAuth, requirePermissions } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { residentsRateLimiter } from '../../common/middleware/rate-limit';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { validateResidentsQuery, validateUpdateAdminUserInput, validateUserIdParam } from './users.validator';
import {
  approveResidentHandler,
  assignResidentRoomHandler,
  createResidentHandler,
  revokeResidentApprovalHandler,
} from './resident-actions.handlers';

// =========================================================================
// ROUTER 2: RESIDENTS ROUTER (/api/apartments/residents)
// Quản lý danh sách cư dân theo căn hộ & duyệt cư dân mới
// =========================================================================
export const residentsRouter = Router();

residentsRouter.use(extractUser);
residentsRouter.use(requireAuth);
residentsRouter.use(residentsRateLimiter);

/**
 * GET /api/apartments/residents
 * Lấy danh sách cư dân phục vụ trang Quản lý Căn hộ & Cư dân (ResidentsPage.tsx)
 */
residentsRouter.get('/', requirePermissions('residents.view'), async (req: Request, res: Response) => {
  try {
    const validation = validateResidentsQuery(req.query);

    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { roomId, isApproved, isActive, page, limit, search } = validation.parsed;

    // Nếu có truyền roomId, kiểm tra phòng có tồn tại trên hệ thống không
    if (roomId !== undefined) {
      const room = await prisma.room.findUnique({
        where: { id: roomId },
      });
      if (!room) {
        return res.status(404).json({
          success: false,
          data: null,
          message: `Không tìm thấy căn hộ với mã định danh [${roomId}].`,
        });
      }
    }

    // ÉP BUỘC CHẶT CHẼ: Endpoint này CHỈ trả về tài khoản RESIDENT
    const whereCondition: any = {
      role: Role.RESIDENT,
    };

    if (roomId !== undefined) {
      whereCondition.roomId = roomId;
    }

    if (isApproved !== undefined) {
      whereCondition.isApproved = isApproved;
    }

    if (isActive !== undefined) {
      whereCondition.isActive = isActive;
    }

    const canViewContact = hasRequestPermission(req.user, 'residents.view_contact');

    if (search) {
      const searchConditions: any[] = [
        { fullName: { contains: search, mode: 'insensitive' } },
        { username: { contains: search, mode: 'insensitive' } },
      ];
      // Chỉ cho phép tìm theo phone/email khi caller có quyền xem thông tin liên hệ (chống oracle PII)
      if (canViewContact) {
        searchConditions.push({ phone: { contains: search } });
        searchConditions.push({ email: { contains: search, mode: 'insensitive' } });
      }
      whereCondition.OR = searchConditions;
    }

    const skip = (page - 1) * limit;

    const [total, residents] = await Promise.all([
      prisma.user.count({ where: whereCondition }),
      prisma.user.findMany({
        where: whereCondition,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          username: true,
          fullName: true,
          ...(canViewContact ? { phone: true, email: true } : {}),
          role: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          createdAt: true,
          room: {
            select: {
              id: true,
              roomNumber: true,
              floor: true,
              area: true,
              status: true,
            },
          },
        },
      }),
    ]);

    const totalPages = Math.ceil(total / limit) || 1;

    return res.status(200).json({
      success: true,
      data: residents,
      message: 'Lấy danh sách cư dân thành công.',
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error: any) {
    console.error(
      '[Residents Router Error - GET /]:',
      sanitizeForLog(String(error?.message || 'Unknown error'))
    );
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi lấy danh sách cư dân.',
    });
  }
});

/**
 * GET /api/apartments/residents/:id
 * Chi tiết cư dân (ẩn PII nếu thiếu residents.view_contact)
 */
residentsRouter.get('/:id', requirePermissions('residents.view'), async (req: Request, res: Response) => {
  try {
    const idVal = validateUserIdParam(req.params.id);
    if (!idVal.isValid || !idVal.userId) {
      return res.status(400).json({ success: false, data: null, message: idVal.error });
    }
    const canViewContact = hasRequestPermission(req.user, 'residents.view_contact');
    const resident = await prisma.user.findFirst({
      where: { id: idVal.userId, role: Role.RESIDENT },
      select: {
        id: true,
        username: true,
        fullName: true,
        ...(canViewContact ? { phone: true, email: true } : {}),
        role: true,
        roomId: true,
        isApproved: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        room: {
          select: { id: true, roomNumber: true, floor: true, area: true, type: true, status: true, isArchived: true },
        },
      },
    });
    if (!resident) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ cư dân.' });
    }
    return res.status(200).json({ success: true, data: resident, message: 'Lấy chi tiết cư dân thành công.' });
  } catch (error: any) {
    console.error('[Residents Router Error - GET /:id]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy chi tiết cư dân.' });
  }
});

/**
 * PUT /api/apartments/residents/:id
 * Cập nhật thông tin cơ bản cư dân (residents.update)
 */
residentsRouter.put('/:id', requirePermissions('residents.update'), async (req: Request, res: Response) => {
  try {
    const idVal = validateUserIdParam(req.params.id);
    if (!idVal.isValid || !idVal.userId) {
      return res.status(400).json({ success: false, data: null, message: idVal.error });
    }
    const bodyVal = validateUpdateAdminUserInput(req.body);
    if (!bodyVal.isValid || !bodyVal.parsed) {
      return res.status(400).json({ success: false, data: null, message: bodyVal.errors.join('; ') });
    }
    const targetId = idVal.userId;
    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { id: targetId } });
      if (!existing || existing.role !== Role.RESIDENT) return null;
      const resUser = await tx.user.update({
        where: { id: targetId },
        data: bodyVal.parsed!,
        select: {
          id: true,
          username: true,
          fullName: true,
          phone: true,
          email: true,
          role: true,
          roomId: true,
          isApproved: true,
          isActive: true,
          updatedAt: true,
        },
      });
      await writeAuditLog(
        {
          ...auditCtx,
          action: 'RESIDENT_UPDATED',
          entityType: 'User',
          entityId: targetId,
          severity: AuditSeverity.INFO,
          beforeData: { fullName: existing.fullName },
          afterData: { fullName: resUser.fullName },
        },
        tx
      );
      return resUser;
    });
    if (!updated) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy hồ sơ cư dân.' });
    }
    return res.status(200).json({ success: true, data: updated, message: 'Cập nhật hồ sơ cư dân thành công.' });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({ success: false, data: null, message: 'Email đã tồn tại trên hệ thống.' });
    }
    console.error('[Residents Router Error - PUT /:id]:', sanitizeForLog(String(error?.message || 'Unknown error')));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật hồ sơ cư dân.' });
  }
});

/**
 * POST /api/apartments/residents
 * Ban Quản Lý tạo tài khoản cư dân mới
 */
residentsRouter.post('/', requirePermissions('residents.create'), createResidentHandler);

/**
 * PUT /api/apartments/residents/:id/approve
 * Canonical Endpoint cho thao tác duyệt tài khoản cư dân
 */
residentsRouter.put('/:id/approve', requirePermissions('residents.approve'), approveResidentHandler);

/**
 * PUT /api/apartments/residents/:id/revoke
 * Thu hồi phê duyệt tài khoản cư dân
 */
residentsRouter.put('/:id/revoke', requirePermissions('residents.revoke'), revokeResidentApprovalHandler);

/**
 * PUT /api/apartments/residents/:id/room
 * Endpoint riêng gán và chuyển căn hộ cho cư dân
 */
residentsRouter.put('/:id/room', requirePermissions('residents.assign_room'), assignResidentRoomHandler);
