// =========================================================================
// SHARED TICKET ROUTE HANDLERS (Dùng chung cho /api/tickets & /api/technician/tickets)
// =========================================================================
import { Request, Response } from 'express';
import {
  AuditSeverity,
  NotificationAudienceType,
  NotificationPriority,
  NotificationTargetScope,
  Role,
  StaffDepartment,
  TicketPriority,
  TicketStatus,
  TicketType,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import {
  isValidMediaUrl,
  parsePaginationParams,
  parsePositiveInt,
  sanitizeMaterials,
} from '../../common/utils/validation';
import {
  TICKET_MEDIA_ASSETS_INCLUDE,
  attachTicketMediaUrls,
  isValidTicketStatus,
  isValidTicketType,
  isValidTicketPriority,
  canTransitionTicketStatus,
  expandTicketCategoryFilterTerms,
  validateReworkReason,
} from './tickets.validator';
import { verifyTicketMediaOwnership } from '../media/media.service';
import { normalizeAudienceEntries } from '../notifications/notification-audience.policy';
import { emitActivityEvent, emitNewNotification, NotificationPayload } from '../notifications/notifications.socket';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { createRepairInvoiceFromAcceptedQuoteTx } from '../invoices/invoices.repair.service';
import { recordTicketHistory } from './tickets.history';
import { attachSlaInfo } from './tickets.sla';
import { hasAcceptedQuoteForTicket } from './tickets.quotes.service';

const TICKET_STATUS_VI: Record<string, string> = {
  PENDING: 'Chờ tiếp nhận',
  ASSIGNED: 'Đã phân công',
  IN_PROGRESS: 'Đang sửa chữa',
  COMPLETED: 'Chờ nghiệm thu',
  CLOSED: 'Đã đóng',
  CANCELLED: 'Đã hủy',
};

const ACTIVE_TECH_CONTACT_STATUSES: Set<TicketStatus> = new Set([
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.COMPLETED,
]);

function projectResidentPiiForViewer(
  ticket: any,
  currentUser: NonNullable<Request['user']>
): any {
  if (!ticket?.resident) return ticket;
  const { roomId: _omitRoomId, ...resident } = ticket.resident;
  const isOwner = currentUser.role === Role.RESIDENT && ticket.residentId === currentUser.id;
  if (isOwner || hasRequestPermission(currentUser, 'residents.view_contact')) {
    return { ...ticket, resident };
  }
  const isAssignedActiveTech =
    currentUser.role === Role.STAFF &&
    ticket.technicianId === currentUser.id &&
    ACTIVE_TECH_CONTACT_STATUSES.has(ticket.status);
  if (isAssignedActiveTech) {
    return {
      ...ticket,
      resident: { id: resident.id, fullName: resident.fullName, phone: resident.phone },
    };
  }
  return {
    ...ticket,
    resident: { id: resident.id, fullName: resident.fullName },
  };
}

// =========================================================================
// 1. LẤY DANH SÁCH PHIẾU BÁO HỎNG (Có phân trang, bộ lọc và phân quyền xem)
// GET /api/tickets hoặc GET /api/technician/tickets
// =========================================================================
export async function listTicketsHandler(req: Request, res: Response) {
  try {
    const {
      status,
      ticketType,
      priority,
      overdue,
      category,
      roomId,
      residentId,
      technicianId,
      isDuplicate,
      search,
      page = '1',
      limit = '20',
    } = req.query;

    const pag = parsePaginationParams(page, limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }
    const { page: pageNum, limit: limitNum, skip } = pag;

    const where: any = {};
    const currentUser = req.user!; // Đã được bảo vệ bởi requireAuth
    const isTechnicianRoute = req.baseUrl.includes('technician');

    // 1. Phân quyền xem dữ liệu nghiêm ngặt theo permission + record-level scope
    if (currentUser.role === Role.RESIDENT) {
      // Chặn cư dân truy cập trái phép route alias của Thợ kỹ thuật
      if (isTechnicianRoute) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Cư dân không có quyền truy cập danh sách công việc của Thợ kỹ thuật.',
        });
      }
      // Cư dân TUYỆT ĐỐI CHỈ xem phiếu do chính mình tạo (ngăn chặn rò rỉ dữ liệu sự cố phòng khác, bất kể query params)
      where.residentId = currentUser.id;
    } else if (isTechnicianRoute) {
      if (hasRequestPermission(currentUser, 'workorders.view_all')) {
        const parsedResidentId = parsePositiveInt(residentId);
        if (parsedResidentId) where.residentId = parsedResidentId;
        const parsedTechnicianId = parsePositiveInt(technicianId);
        if (parsedTechnicianId) where.technicianId = parsedTechnicianId;
      } else if (hasRequestPermission(currentUser, 'workorders.view')) {
        where.technicianId = currentUser.id;
      } else {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền truy cập danh sách công việc kỹ thuật.',
        });
      }
    } else if (hasRequestPermission(currentUser, 'tickets.view_all')) {
      const parsedResidentId = parsePositiveInt(residentId);
      if (parsedResidentId) {
        where.residentId = parsedResidentId;
      }
      const parsedTechnicianId = parsePositiveInt(technicianId);
      if (parsedTechnicianId) {
        where.technicianId = parsedTechnicianId;
      }
    } else if (hasRequestPermission(currentUser, 'quotes.create')) {
      // Kế toán có quyền lập báo giá xem các phiếu sửa chữa có phí (không kèm PII liên hệ)
      where.ticketType = TicketType.PAID_REPAIR;
    } else if (hasRequestPermission(currentUser, 'workorders.view')) {
      // Nhân sự kỹ thuật chỉ xem các phiếu được phân công cho mình;
      // nếu có quotes.estimate được xem thêm phiếu PAID_REPAIR đang PENDING để ước tính kỹ thuật
      if (hasRequestPermission(currentUser, 'quotes.estimate')) {
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [
              { technicianId: currentUser.id },
              { ticketType: TicketType.PAID_REPAIR, status: TicketStatus.PENDING },
            ],
          },
        ];
      } else {
        where.technicianId = currentUser.id;
      }
    } else {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem danh sách phiếu sự cố.',
      });
    }

    // 2. Áp dụng các bộ lọc truy vấn an toàn
    if (status && isValidTicketStatus(status)) {
      where.status = status;
    }
    if (ticketType && isValidTicketType(ticketType)) {
      where.ticketType = ticketType as TicketType;
    }
    if (priority && isValidTicketPriority(priority)) {
      where.priority = priority as TicketPriority;
    }
    if (String(overdue || '').trim().toLowerCase() === 'true') {
      where.slaDueAt = { lt: new Date() };
      if (!where.status) {
        where.status = { in: [TicketStatus.PENDING, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS] };
      }
    }
    const andConditions: any[] = Array.isArray(where.AND) ? [...where.AND] : [];
    if (category) {
      const categoryTerms = expandTicketCategoryFilterTerms(String(category));
      if (categoryTerms.length === 1) {
        where.category = { contains: categoryTerms[0], mode: 'insensitive' };
      } else if (categoryTerms.length > 1) {
        andConditions.push({
          OR: categoryTerms.map((term) => ({
            category: { contains: term, mode: 'insensitive' },
          })),
        });
      }
    }
    const parsedRoomId = parsePositiveInt(roomId);
    if (parsedRoomId) {
      where.roomId = parsedRoomId;
    }
    if (isDuplicate !== undefined && isDuplicate !== '') {
      const normalizedDup = String(isDuplicate).trim().toLowerCase();
      if (normalizedDup === 'true') {
        where.isDuplicate = true;
      } else if (normalizedDup === 'false') {
        where.isDuplicate = false;
      } else {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Tham số isDuplicate chỉ chấp nhận giá trị true hoặc false.',
        });
      }
    }
    if (search && typeof search === 'string' && search.trim().length > 0) {
      const trimmedSearch = search.trim().slice(0, 100);
      const searchOr = [
        { title: { contains: trimmedSearch, mode: 'insensitive' } },
        { description: { contains: trimmedSearch, mode: 'insensitive' } },
        { room: { roomNumber: { contains: trimmedSearch, mode: 'insensitive' } } },
      ];
      if (andConditions.length > 0) {
        andConditions.push({ OR: searchOr });
      } else {
        where.OR = searchOr;
      }
    }
    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    const [total, tickets] = await Promise.all([
      prisma.ticket.count({ where }),
      prisma.ticket.findMany({
        where,
        include: {
          room: true,
          resident: { select: { id: true, fullName: true, phone: true, email: true } },
          technician: { select: { id: true, fullName: true, phone: true } },
          mediaAssets: TICKET_MEDIA_ASSETS_INCLUDE,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
    ]);

    const totalPages = Math.ceil(total / limitNum);

    res.json({
      success: true,
      data: tickets.map((t) => attachSlaInfo(projectResidentPiiForViewer(attachTicketMediaUrls(t), currentUser))),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
      },
      message: 'Lấy danh sách phiếu sự cố thành công',
    });
  } catch (error: any) {
    console.error('[Tickets Controller Error - GET /]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy danh sách phiếu sự cố.' });
  }
}


// =========================================================================
// 3. XEM CHI TIẾT VÀ TIẾN ĐỘ XỬ LÝ CỦA MỘT PHIẾU
// GET /api/tickets/:id
// =========================================================================
export async function getTicketDetailHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        room: true,
        resident: { select: { id: true, fullName: true, phone: true, email: true, roomId: true } },
        technician: { select: { id: true, fullName: true, phone: true } },
        mediaAssets: TICKET_MEDIA_ASSETS_INCLUDE,
      },
    });

    if (!ticket) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phiếu sự cố.' });
    }

    // KIỂM TRA PHÂN QUYỀN TRUY CẬP TỪNG BẢN GHI (Record-Level Access Control):
    const currentUser = req.user!;
    const isTechnicianRoute = req.baseUrl.includes('technician');
    let responseTicket: any = ticket;
    if (currentUser.role === Role.RESIDENT) {
      if (isTechnicianRoute) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Cư dân không có quyền truy cập công việc của Thợ kỹ thuật.',
        });
      }
      // Prompt 3 §9: Cư dân CHỈ được xem Ticket do chính tài khoản đó tạo (không tự chia sẻ cùng phòng)
      if (ticket.residentId !== currentUser.id) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Bạn không có quyền xem thông tin phiếu sự cố của cư dân hoặc căn hộ khác.',
        });
      }
      responseTicket = projectResidentPiiForViewer(ticket, currentUser);
    } else if (
      hasRequestPermission(currentUser, 'tickets.view_all') ||
      (isTechnicianRoute && hasRequestPermission(currentUser, 'workorders.view_all')) ||
      (hasRequestPermission(currentUser, 'quotes.create') && ticket.ticketType === TicketType.PAID_REPAIR)
    ) {
      responseTicket = projectResidentPiiForViewer(ticket, currentUser);
    } else if (hasRequestPermission(currentUser, 'workorders.view')) {
      const canViewPendingEstimate =
        hasRequestPermission(currentUser, 'quotes.estimate') &&
        ticket.ticketType === TicketType.PAID_REPAIR &&
        ticket.status === TicketStatus.PENDING;
      if (ticket.technicianId !== currentUser.id && !canViewPendingEstimate) {
        return res.status(403).json({
          success: false,
          data: null,
          message: 'Thợ kỹ thuật chỉ có quyền xem chi tiết các phiếu sự cố được phân công trực tiếp cho mình.',
        });
      }
      responseTicket = projectResidentPiiForViewer(ticket, currentUser);
    } else {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem chi tiết phiếu sự cố này.',
      });
    }

    res.json({
      success: true,
      data: attachSlaInfo(attachTicketMediaUrls(responseTicket)),
      message: 'Chi tiết phiếu sự cố và tiến độ xử lý',
    });
  } catch (error: any) {
    console.error('[Tickets Controller Error - GET /:id]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lấy chi tiết phiếu sự cố.' });
  }
}


// =========================================================================
// 6. CẬP NHẬT TRẠNG THÁI TIẾN ĐỘ XỬ LÝ (Kiểm soát nghiêm ngặt Record-Level Access + State Machine)
// PUT /api/tickets/:id/status hoặc PUT /api/technician/tickets/:id/status
// =========================================================================
export async function updateTicketStatusHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const { status, completedMediaUrl, reworkReason } = req.body;

    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    if (!status || !isValidTicketStatus(status)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: `Trạng thái mới không hợp lệ. Danh sách hợp lệ: [${Object.values(TicketStatus).join(', ')}]`,
      });
    }

    // Chặn ảnh Base64 nếu có gửi ảnh nghiệm thu
    if (completedMediaUrl && !isValidMediaUrl(completedMediaUrl)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Ảnh nghiệm thu không hợp lệ hoặc chứa mã Base64! Vui lòng tải ảnh lên Cloud trước.',
      });
    }

    const currentUser = req.user!;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) {
        throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      }

      const isAssignedTech = ticket.technicianId === currentUser.id;
      const isCreator = ticket.residentId === currentUser.id;

      // 1. KIỂM TRA PHÂN QUYỀN & STATE MACHINE TRƯỚC MỌI THAO TÁC KHÁC (P0 F-01 + RBAC)
      const isTechnicianRoute = req.baseUrl.includes('technician');
      if (isTechnicianRoute && !hasRequestPermission(currentUser, 'workorders.update')) {
        throw new Error('FORBIDDEN: Bạn không có quyền cập nhật tiến độ công việc kỹ thuật.');
      }

      const canManage = hasRequestPermission(currentUser, 'tickets.assign');
      const canReopen = hasRequestPermission(currentUser, 'tickets.reopen');
      const canWorkOrderUpdate = hasRequestPermission(currentUser, 'workorders.update');

      const transitionCheck = canTransitionTicketStatus(
        ticket.status,
        status as TicketStatus,
        currentUser.role,
        isAssignedTech,
        isCreator,
        {
          hasTechnician: ticket.technicianId !== null,
          hasCompletedMediaUrl: Boolean(completedMediaUrl),
          userDepartment: currentUser.department ?? null,
          canManage,
          canReopen,
          canWorkOrderUpdate,
        }
      );

      if (!transitionCheck.allowed) {
        if (transitionCheck.errorType === 'FORBIDDEN') {
          throw new Error(`FORBIDDEN: ${transitionCheck.reason || 'Bạn không có quyền thao tác trên phiếu sự cố này.'}`);
        }
        throw new Error(`INVALID_TRANSITION: ${transitionCheck.reason || 'Bước chuyển trạng thái không hợp lệ.'}`);
      }

      // Chặn bắt đầu/phân công/hoàn thành sửa chữa có phí (PAID_REPAIR) khi chưa có báo giá ACCEPTED
      if (
        ticket.ticketType === TicketType.PAID_REPAIR &&
        status !== ticket.status &&
        (status === TicketStatus.ASSIGNED ||
          status === TicketStatus.IN_PROGRESS ||
          status === TicketStatus.COMPLETED)
      ) {
        const accepted = await hasAcceptedQuoteForTicket(ticketId, tx);
        if (!accepted) {
          throw new Error(
            'QUOTE_ACCEPTANCE_REQUIRED: Yêu cầu sửa chữa có phí (PAID_REPAIR) bắt buộc phải có báo giá được cư dân chấp nhận (ACCEPTED) trước khi triển khai.'
          );
        }
      }

      // 2. Xác minh quyền sở hữu ảnh nghiệm thu sau khi đã qua kiểm tra quyền bản ghi
      let completedMediaAssetId: number | undefined;
      if (completedMediaUrl) {
        const mediaOwnership = await verifyTicketMediaOwnership({
          mediaUrl: completedMediaUrl,
          userId: currentUser.id,
          purpose: 'materials',
          ticketId,
        });
        if (!mediaOwnership.isValid) {
          throw new Error(
            `FORBIDDEN: ${mediaOwnership.error || 'Ảnh nghiệm thu không hợp lệ hoặc không thuộc quyền sở hữu của bạn.'}`
          );
        }
        completedMediaAssetId = mediaOwnership.assetId;
      }

      const isCompletionReject =
        ticket.status === TicketStatus.COMPLETED && status === TicketStatus.IN_PROGRESS;
      const isResidentRework = isCompletionReject && currentUser.role === Role.RESIDENT;

      let sanitizedReworkReason: string | null = null;
      if (isResidentRework) {
        const reworkCheck = validateReworkReason(reworkReason);
        if (!reworkCheck.isValid) {
          throw new Error(`INVALID_REWORK_REASON: ${reworkCheck.error}`);
        }
        sanitizedReworkReason = reworkCheck.sanitized!;
      } else if (
        isCompletionReject &&
        reworkReason !== undefined &&
        reworkReason !== null &&
        String(reworkReason).trim() !== ''
      ) {
        const reworkCheck = validateReworkReason(reworkReason);
        if (!reworkCheck.isValid) {
          throw new Error(`INVALID_REWORK_REASON: ${reworkCheck.error}`);
        }
        sanitizedReworkReason = reworkCheck.sanitized!;
      }

      const isNoOp = ticket.status === status && !completedMediaUrl;
      if (isNoOp) {
        const unchanged = await tx.ticket.findUnique({
          where: { id: ticketId },
          include: {
            room: true,
            resident: { select: { id: true, fullName: true, phone: true } },
            technician: { select: { id: true, fullName: true, phone: true } },
          },
        });
        return { ticket: unchanged as any, changed: false, reworkNotification: null as any };
      }

      const previousCompletedAt = ticket.completedAt ? ticket.completedAt.toISOString() : null;
      const previousCompletedMediaUrl = ticket.completedMediaUrl ?? null;

      const now = new Date();
      const updateData: any = { status: status as TicketStatus, lastActivityAt: now };

      if (status === TicketStatus.ASSIGNED && !ticket.assignedAt) {
        updateData.assignedAt = now;
      }
      if (status === TicketStatus.IN_PROGRESS && !ticket.startedAt) {
        updateData.startedAt = now;
      }
      if (status === TicketStatus.COMPLETED) {
        updateData.completedAt = now;
      }
      if (status === TicketStatus.CLOSED) {
        updateData.closedAt = now;
      }
      if (status === TicketStatus.CANCELLED) {
        updateData.cancelledAt = now;
        const cancelReason =
          typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
        if (cancelReason) updateData.cancellationReason = cancelReason;
      }
      if (currentUser.role !== Role.RESIDENT && !ticket.firstResponseAt && status !== ticket.status) {
        updateData.firstResponseAt = now;
      }

      // Thu hồi phân công về PENDING -> xóa sạch technicianId cũ để không còn quyền truy cập dư thừa
      if (ticket.status === TicketStatus.ASSIGNED && status === TicketStatus.PENDING) {
        updateData.technicianId = null;
      }

      // Từ chối nghiệm thu (COMPLETED -> IN_PROGRESS): xóa trạng thái hoàn thành hiện hành sau khi đã lưu bằng chứng lịch sử; giữ nguyên technicianId, assignedAt, startedAt, slaDueAt
      if (isCompletionReject) {
        updateData.completedAt = null;
        updateData.completedMediaUrl = null;
      }

      // Mở lại phiếu đã CLOSED -> xóa đánh giá nghiệm thu cũ để bảo toàn bất biến dữ liệu
      if (ticket.status === TicketStatus.CLOSED && status === TicketStatus.IN_PROGRESS) {
        updateData.rating = null;
        updateData.ratingComment = null;
        updateData.closedAt = null;
      }

      if (completedMediaUrl && !isCompletionReject) {
        updateData.completedMediaUrl = completedMediaUrl;
      }

      const updatedTicket = await tx.ticket.update({
        where: { id: ticketId },
        data: updateData,
        include: {
          room: true,
          resident: { select: { id: true, fullName: true, phone: true } },
          technician: { select: { id: true, fullName: true, phone: true } },
        },
      });

      // Liên kết bền vững MediaAsset nghiệm thu với Ticket trong cùng transaction
      if (completedMediaAssetId) {
        const claimResult = await tx.mediaAsset.updateMany({
          where: {
            id: completedMediaAssetId,
            uploaderId: currentUser.id,
            purpose: 'materials',
            isConfirmed: true,
            OR: [
              { ticketId: null },
              { ticketId: ticketId },
            ],
          },
          data: { ticketId },
        });

        if (claimResult.count === 0) {
          throw new Error('ASSET_CLAIM_FAILED: Ảnh nghiệm thu đã được sử dụng cho phiếu sự cố khác hoặc không còn khả dụng.');
        }
      }

      let reworkNotification: any = null;
      if (ticket.status !== status) {
        const isReopen = ticket.status === TicketStatus.CLOSED && status === TicketStatus.IN_PROGRESS;
        const isCancel = status === TicketStatus.CANCELLED;
        await recordTicketHistory(tx, {
          ticketId,
          actorUserId: currentUser.id,
          eventType: isResidentRework
            ? 'TICKET_REWORK_REQUESTED'
            : isReopen
              ? 'TICKET_REOPENED'
              : isCancel
                ? 'TICKET_CANCELLED'
                : 'STATUS_CHANGED',
          fromStatus: ticket.status,
          toStatus: status as TicketStatus,
          content: isResidentRework
            ? `Cư dân từ chối nghiệm thu và yêu cầu sửa lại: ${sanitizedReworkReason}`
            : isReopen
              ? 'Mở lại phiếu đã đóng để xử lý tiếp.'
              : isCancel
                ? `Phiếu đã chuyển sang trạng thái Đã hủy.${updateData.cancellationReason ? ` Lý do: ${updateData.cancellationReason}` : ''}`
                : isCompletionReject && sanitizedReworkReason
                  ? `Chuyển trạng thái từ ${TICKET_STATUS_VI[ticket.status] || ticket.status} sang ${TICKET_STATUS_VI[status] || status}. Lý do: ${sanitizedReworkReason}`
                  : `Chuyển trạng thái từ ${TICKET_STATUS_VI[ticket.status] || ticket.status} sang ${TICKET_STATUS_VI[status] || status}.`,
          metadata: sanitizedReworkReason ? { reworkReason: sanitizedReworkReason } : undefined,
          isInternal: false,
        });

        // Bảo tồn bằng chứng hoàn thành cũ trong lịch sử nội bộ (chỉ nhân sự được phép xem)
        if (isCompletionReject && (previousCompletedAt || previousCompletedMediaUrl)) {
          await recordTicketHistory(tx, {
            ticketId,
            actorUserId: currentUser.id,
            eventType: 'COMPLETION_EVIDENCE_ARCHIVED',
            fromStatus: TicketStatus.COMPLETED,
            toStatus: TicketStatus.IN_PROGRESS,
            content: 'Lưu trữ bằng chứng hoàn thành trước đó khi phiếu chuyển sang sửa lại.',
            metadata: {
              previousCompletedAt,
              previousCompletedMediaUrl,
            },
            isInternal: true,
          });
        }

        await writeAuditLog(
          {
            ...buildAuditContextFromRequest(req),
            action: isResidentRework
              ? 'TICKET_REWORK_REQUESTED'
              : isReopen
                ? 'TICKET_REOPEN'
                : isCancel
                  ? 'TICKET_CANCELLED'
                  : 'TICKET_STATUS_UPDATE',
            entityType: 'Ticket',
            entityId: ticketId,
            severity: isResidentRework || isReopen || isCancel ? AuditSeverity.WARNING : AuditSeverity.INFO,
            reason: sanitizedReworkReason ?? (isCancel ? (updateData.cancellationReason ?? null) : null),
            beforeData: {
              status: ticket.status,
              technicianId: ticket.technicianId,
              ...(isCompletionReject
                ? { completedAt: previousCompletedAt, completedMediaUrl: previousCompletedMediaUrl }
                : {}),
              ...(isReopen ? { rating: ticket.rating } : {}),
            },
            afterData: {
              status: updatedTicket.status,
              technicianId: updatedTicket.technicianId,
              ...(isCompletionReject ? { completedAt: null, completedMediaUrl: null } : {}),
              ...(isReopen ? { rating: null } : {}),
            },
          },
          tx
        );

        // Tạo thông báo bền vững trong cùng transaction khi cư dân yêu cầu sửa lại (COMPLETED -> IN_PROGRESS)
        if (isResidentRework) {
          let hasActiveAssignedTech = false;
          if (ticket.technicianId) {
            const assignedTech = await tx.user.findUnique({
              where: { id: ticket.technicianId },
              select: { id: true, isActive: true },
            });
            hasActiveAssignedTech = Boolean(assignedTech && assignedTech.isActive);
          }

          const rawAudiences: Array<{
            targetType: NotificationAudienceType;
            targetDepartment?: StaffDepartment;
            targetUserId?: number;
          }> = [
            { targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: StaffDepartment.RECEPTION },
            { targetType: NotificationAudienceType.DEPARTMENT, targetDepartment: StaffDepartment.OPERATIONS },
          ];
          if (hasActiveAssignedTech && ticket.technicianId) {
            rawAudiences.push({ targetType: NotificationAudienceType.USER, targetUserId: ticket.technicianId });
          } else {
            rawAudiences.push({
              targetType: NotificationAudienceType.DEPARTMENT,
              targetDepartment: StaffDepartment.TECHNICAL,
            });
          }
          const audiences = normalizeAudienceEntries(rawAudiences);

          reworkNotification = await tx.notification.create({
            data: {
              title: `Yêu cầu sửa lại phiếu #${ticketId}`,
              content: `Cư dân đã từ chối nghiệm thu và yêu cầu khắc phục. Vui lòng kiểm tra phiếu. Lý do: ${sanitizedReworkReason}`,
              targetScope: NotificationTargetScope.MULTI,
              targetRoom: null,
              targetRoomId: null,
              targetDepartment: null,
              targetRole: null,
              targetUserId: null,
              priority: NotificationPriority.HIGH,
              entityType: 'Ticket',
              entityId: String(ticketId),
              targetPath: hasActiveAssignedTech ? '/technician/tasks' : '/tickets/dispatch',
              authorId: currentUser.id,
              audiences: { create: audiences },
            },
            include: {
              author: {
                select: { id: true, fullName: true, role: true, department: true, username: true },
              },
              room: { select: { id: true, roomNumber: true } },
              audiences: true,
            },
          });
        }

        // Nếu phiếu PAID_REPAIR chuyển từ COMPLETED -> CLOSED, tự lập hóa đơn sửa chữa PENDING_APPROVAL (idempotent)
        if (
          ticket.ticketType === TicketType.PAID_REPAIR &&
          ticket.status === TicketStatus.COMPLETED &&
          status === TicketStatus.CLOSED
        ) {
          await createRepairInvoiceFromAcceptedQuoteTx(tx, {
            ticketId,
            actorUserId: currentUser.id,
            auditCtx: buildAuditContextFromRequest(req),
          });
        }
      }

      return { ticket: updatedTicket, changed: true, reworkNotification };
    });

    if (updated.changed && updated.reworkNotification) {
      try {
        const n = updated.reworkNotification;
        const notifPayload: NotificationPayload = {
          id: n.id,
          title: n.title,
          content: n.content,
          targetScope: n.targetScope,
          targetRoom: n.targetRoom,
          targetRoomId: n.targetRoomId,
          targetDepartment: n.targetDepartment,
          targetRole: n.targetRole,
          targetUserId: n.targetUserId,
          priority: n.priority,
          entityType: n.entityType,
          entityId: n.entityId,
          targetPath: n.targetPath,
          audiences: n.audiences,
          authorId: n.authorId,
          author: n.author,
          createdAt: n.createdAt,
        };
        emitNewNotification(notifPayload);
      } catch (socketErr: any) {
        console.warn(
          '[Tickets Warning]: Phát sự kiện notification:new khi yêu cầu sửa lại gặp lỗi:',
          sanitizeForLog(String(socketErr?.message || 'Unknown error'))
        );
      }
    }

    if (updated.changed) {
      try {
        const t = updated.ticket;
        const roomLabel = t.room?.roomNumber ? `Phòng ${t.room.roomNumber}` : 'Khu vực chung';
        const updatedIso = t.updatedAt ? new Date(t.updatedAt).toISOString() : new Date().toISOString();
        const statusLabel = TICKET_STATUS_VI[status] || status;
        emitActivityEvent(
          updated.reworkNotification
            ? { userIds: [t.residentId] }
            : {
                staffAll: true,
                userIds: [t.residentId, ...(t.technicianId ? [t.technicianId] : [])],
              },
          {
            id: `ticket-${t.id}-${updatedIso}`,
            type: 'TICKET_UPDATED',
            title: `Cập nhật phiếu #${t.id}: ${String(t.title || t.category || '').slice(0, 55)}`,
            description: `${roomLabel} · ${statusLabel}`,
            detail: `${roomLabel} · Trạng thái: ${statusLabel}`,
            createdAt: updatedIso,
            actorUserId: currentUser.id,
            targetPathByRole: {
              ADMIN: '/tickets',
              STAFF: '/tickets',
              RESIDENT: '/resident/tickets',
              BQT: '/tickets',
            },
          }
        );
      } catch {
        // Non-blocking activity emission
      }
    }

    res.json({
      success: true,
      data: attachSlaInfo(projectResidentPiiForViewer(updated.ticket, currentUser)),
      message: updated.changed ? `Cập nhật trạng thái thành công: ${status}` : `Trạng thái hiện tại không đổi: ${status}`,
    });
  } catch (error: any) {
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('ASSET_CLAIM_FAILED:') || error.message?.startsWith('QUOTE_ACCEPTANCE_REQUIRED:')) {
      return res.status(409).json({
        success: false,
        data: null,
        code: error.message.startsWith('QUOTE_ACCEPTANCE_REQUIRED:') ? 'QUOTE_ACCEPTANCE_REQUIRED' : undefined,
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_REWORK_REASON:')) {
      return res.status(400).json({
        success: false,
        data: null,
        code: 'INVALID_REWORK_REASON',
        message: error.message.replace(/^[A-Z0-9_]+:\s*/, ''),
      });
    }
    if (error.message?.startsWith('INVALID_TRANSITION:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Tickets Controller Error - PUT /:id/status]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật trạng thái phiếu.' });
  }
}


// =========================================================================
// 7. THỢ KỸ THUẬT KÊ KHAI VẬT TƯ THAY THẾ (Chặn Base64, Khóa khi đã CLOSED)
// POST /api/tickets/:id/materials hoặc POST /api/technician/tickets/:id/materials
// =========================================================================
export async function addTicketMaterialsHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const { materials } = req.body;

    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    if (materials === undefined || materials === null || (typeof materials === 'string' && !materials.trim())) {
      return res.status(400).json({ success: false, data: null, message: 'Vui lòng nhập nội dung vật tư thay thế (materials).' });
    }

    const validation = sanitizeMaterials(materials);
    if (!validation.isValid) {
      return res.status(400).json({ success: false, data: null, message: validation.error });
    }

    const currentUser = req.user!;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) {
        throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      }

      // 1. Phân quyền: Bắt buộc có quyền workorders.materials và (nếu không phải điều phối viên) phải là thợ được phân công
      if (!hasRequestPermission(currentUser, 'workorders.materials')) {
        throw new Error('FORBIDDEN: Bạn không có quyền kê khai vật tư thay thế (cần quyền workorders.materials).');
      }
      if (currentUser.role === Role.RESIDENT || currentUser.role === Role.BQT) {
        throw new Error('FORBIDDEN: Bạn không có quyền kê khai vật tư kỹ thuật.');
      }
      if (!hasRequestPermission(currentUser, 'tickets.assign') && ticket.technicianId !== currentUser.id) {
        throw new Error('FORBIDDEN: Bạn không được chỉ định phụ trách phiếu này nên không thể kê khai vật tư.');
      }

      // 2. Trạng thái: Chỉ được kê khai khi đang sửa hoặc mới xong chưa đóng/hủy
      if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.CANCELLED) {
        throw new Error(`LOCKED: Phiếu đã kết thúc (${ticket.status}). Danh mục vật tư đã bị khóa và không thể chỉnh sửa.`);
      }
      if (ticket.status !== TicketStatus.IN_PROGRESS && ticket.status !== TicketStatus.COMPLETED) {
        throw new Error(`INVALID_STATUS: Chỉ có thể kê khai vật tư khi phiếu đang ở trạng thái [IN_PROGRESS] hoặc [COMPLETED] (Hiện tại: ${ticket.status}).`);
      }

      return tx.ticket.update({
        where: { id: ticketId },
        data: { materials: validation.sanitized },
      });
    });

    res.json({ success: true, data: updated, message: 'Kê khai vật tư thay thế thành công' });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('LOCKED:') || error.message?.startsWith('INVALID_STATUS:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Tickets Controller Error - POST /:id/materials]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi kê khai vật tư thay thế.' });
  }
}
