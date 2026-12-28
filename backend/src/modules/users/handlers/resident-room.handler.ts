import { Request, Response } from 'express';
import { AuditSeverity, HouseholdMemberStatus, Role, RoomStatus } from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { validateUserIdParam, validateAssignRoomInput } from '../users.validator';
import { updateUserSocketRoom } from '../../notifications/notifications.socket';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { lockRoomsInOrderTx, recomputeRoomOccupancyTx } from '../../rooms/rooms.occupancy.service';

// =========================================================================
// SERVICE FUNCTION GÁN VÀ ĐIỀU CHUYỂN CĂN HỘ CHO CƯ DÂN
// Endpoint: PUT /api/apartments/residents/:id/room
// =========================================================================
export async function assignResidentRoomHandler(req: Request, res: Response) {
  try {
    const paramValidation = validateUserIdParam(req.params.id);
    if (!paramValidation.isValid || !paramValidation.userId) {
      return res.status(400).json({
        success: false,
        data: null,
        message: paramValidation.error || 'Mã định danh cư dân không hợp lệ.',
      });
    }

    const bodyValidation = validateAssignRoomInput(req.body);
    if (!bodyValidation.isValid || bodyValidation.roomId === undefined) {
      return res.status(400).json({
        success: false,
        data: null,
        message: bodyValidation.error || 'Dữ liệu gán căn hộ không hợp lệ.',
      });
    }

    const userId = paramValidation.userId;
    const targetRoomId = bodyValidation.roomId;

    // Thực hiện gán / chuyển / gỡ phòng trong transaction có khóa FOR UPDATE để ngăn chặn race condition
    const result = await prisma.$transaction(async (tx) => {
      // 1. Khóa hàng User của cư dân
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;

      const user = await tx.user.findUnique({
        where: { id: userId },
        include: {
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
      });

      if (!user) {
        throw new Error('USER_NOT_FOUND');
      }

      if (user.role !== Role.RESIDENT) {
        throw new Error(`INVALID_ROLE_${user.role}`);
      }

      if (targetRoomId !== null && user.isActive === false) {
        throw new Error('USER_DEACTIVATED');
      }

      // 2. Khóa các phòng liên quan theo thứ tự ID tăng dần để triệt tiêu hoàn toàn nguy cơ deadlock
      const oldRoomId = user.roomId;
      await lockRoomsInOrderTx(tx, [targetRoomId, oldRoomId]);

      // 3. Nếu gán/chuyển phòng mới, đọc và kiểm tra phòng đích
      let targetRoom: { id: number; roomNumber: string; floor: number; area: number; status: RoomStatus; isArchived?: boolean } | null = null;
      if (targetRoomId !== null) {
        targetRoom = await tx.room.findUnique({
          where: { id: targetRoomId },
          select: {
            id: true,
            roomNumber: true,
            floor: true,
            area: true,
            status: true,
            isArchived: true,
          },
        });

        if (!targetRoom) {
          throw new Error('TARGET_ROOM_NOT_FOUND');
        }

        if (targetRoom.isArchived) {
          throw new Error('TARGET_ROOM_ARCHIVED');
        }

        if (targetRoom.status === RoomStatus.MAINTENANCE) {
          throw new Error('TARGET_ROOM_MAINTENANCE');
        }
      }

      if (user.roomId === targetRoomId) {
        return {
          idempotent: true,
          oldRoomId,
          oldRoomNumber: user.room?.roomNumber || null,
          data: {
            id: user.id,
            username: user.username,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            role: user.role,
            roomId: user.roomId,
            isApproved: user.isApproved,
            room: targetRoom,
          },
        };
      }

      const isApproved = user.isApproved;

      // 4. Cập nhật roomId cho cư dân (hoặc gỡ về null khi move-out)
      const updated = await tx.user.update({
        where: { id: userId },
        data: { roomId: targetRoomId },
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
          createdAt: true,
          updatedAt: true,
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
      });

      // 4.5. Nếu rời khỏi phòng cũ (move-out hoặc transfer), đánh dấu HouseholdMember liên kết là MOVED_OUT
      if (oldRoomId && oldRoomId !== targetRoomId && typeof (tx as any)?.householdMember?.updateMany === 'function') {
        await (tx as any).householdMember.updateMany({
          where: {
            roomId: oldRoomId,
            linkedUserId: userId,
            status: { in: [HouseholdMemberStatus.PENDING_APPROVAL, HouseholdMemberStatus.APPROVED] },
          },
          data: {
            status: HouseholdMemberStatus.MOVED_OUT,
            moveOutDate: new Date(),
            activeLinkedUserKey: null,
          },
        });
      }

      // 5. Đồng bộ trạng thái phòng đích & phòng cũ qua shared occupancy service
      if (targetRoomId !== null) {
        const occTarget = await recomputeRoomOccupancyTx(tx, targetRoomId, { alreadyLocked: true });
        if (occTarget && updated.room) {
          updated.room.status = occTarget.status;
        }
      }
      if (oldRoomId && oldRoomId !== targetRoomId) {
        await recomputeRoomOccupancyTx(tx, oldRoomId, { alreadyLocked: true });
      }

      await writeAuditLog(
        {
          ...buildAuditContextFromRequest(req),
          action: 'RESIDENT_ASSIGN_ROOM',
          entityType: 'User',
          entityId: userId,
          severity: AuditSeverity.INFO,
          beforeData: { roomId: oldRoomId },
          afterData: { roomId: targetRoomId },
        },
        tx
      );

      return {
        idempotent: false,
        oldRoomId,
        oldRoomNumber: user.room?.roomNumber || null,
        data: updated,
      };
    });

    if (result.idempotent) {
      return res.status(200).json({
        success: true,
        data: result.data,
        message:
          targetRoomId === null
            ? 'Cư dân hiện chưa được gán căn hộ nào.'
            : 'Cư dân đã được gán vào căn hộ này trước đó.',
      });
    }

    // ĐỒNG BỘ REALTIME: Cập nhật hoặc gỡ Socket.IO room membership tuần tự (await) trước khi trả kết quả
    if (result.data.room?.roomNumber || (targetRoomId === null && result.oldRoomId)) {
      try {
        const syncRes = await updateUserSocketRoom(
          userId,
          result.oldRoomNumber,
          result.data.room?.roomNumber ?? null,
          targetRoomId,
          result.oldRoomId
        );
        if (!syncRes.success) {
          console.warn(
            `[Users Controller - Socket Sync Warning]: User [${userId}] cập nhật room thất bại, đã kích hoạt disconnect fallback: ${syncRes.error}`
          );
        }
      } catch (syncErr: any) {
        console.error(
          `[Users Controller - Socket Sync Error]: User [${userId}] gặp lỗi khi đồng bộ socket room:`,
          sanitizeForLog(String(syncErr?.message || 'Unknown error'))
        );
      }
    }

    return res.status(200).json({
      success: true,
      data: result.data,
      message:
        targetRoomId === null
          ? 'Gỡ cư dân khỏi căn hộ thành công.'
          : result.oldRoomId
            ? 'Chuyển căn hộ cho cư dân thành công.'
            : 'Gán căn hộ cho cư dân thành công.',
    });
  } catch (error: any) {
    if (error?.message === 'USER_NOT_FOUND') {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy tài khoản người dùng trên hệ thống.',
      });
    }

    if (error?.message?.startsWith('INVALID_ROLE_')) {
      const role = error.message.replace('INVALID_ROLE_', '');
      return res.status(400).json({
        success: false,
        data: null,
        message: `Chỉ có thể gán căn hộ cho tài khoản có vai trò cư dân. Tài khoản này có vai trò [${role}].`,
      });
    }

    if (error?.message === 'USER_DEACTIVATED') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Không thể gán căn hộ cho tài khoản cư dân đã bị vô hiệu hóa.',
      });
    }

    if (error?.message === 'TARGET_ROOM_NOT_FOUND') {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy căn hộ đích yêu cầu.',
      });
    }

    if (error?.message === 'TARGET_ROOM_ARCHIVED') {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Không thể gán cư dân vào căn hộ đã lưu trữ.',
      });
    }

    if (error?.message === 'TARGET_ROOM_MAINTENANCE') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Không thể gán cư dân vào căn hộ đang trong trạng thái bảo trì (MAINTENANCE).',
      });
    }

    console.error(
      '[Users Controller Error - assignResidentRoomHandler]:',
      sanitizeForLog(String(error?.message || 'Unknown error'))
    );
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi gán căn hộ cho cư dân.',
    });
  }
}
