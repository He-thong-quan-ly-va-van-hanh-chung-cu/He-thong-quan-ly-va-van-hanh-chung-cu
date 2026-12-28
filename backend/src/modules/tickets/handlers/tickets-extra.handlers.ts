// =========================================================================
// HANDLERS MỞ RỘNG CHO TICKET THỐNG NHẤT (Prompt 3/10)
// - GET    /api/tickets/:id/history         (Timeline append-only; ẩn ghi chú nội bộ với cư dân)
// - POST   /api/tickets/:id/notes           (Ghi chú tiến độ / nội bộ)
// - PATCH  /api/tickets/:id/classification  (Phân loại ticketType / priority / SLA)
// - POST   /api/tickets/:id/cancel          (Hủy phiếu -> CANCELLED, không dùng CLOSED)
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  Role,
  TicketPriority,
  TicketQuoteStatus,
  TicketStatus,
  TicketType,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { hasRequestPermission } from '../../../common/middleware/auth';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { parsePositiveInt } from '../../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { emitActivityEvent } from '../../notifications/notifications.socket';
import { listTicketHistoriesForActor, recordTicketHistory } from '../tickets.history';
import { attachSlaInfo, computeSlaDueAt, getConfiguredSlaHours } from '../tickets.sla';

function canReadTicketRecord(
  currentUser: NonNullable<Request['user']>,
  ticket: { residentId: number; technicianId: number | null; ticketType: TicketType; status: TicketStatus }
): boolean {
  if (currentUser.role === Role.RESIDENT) {
    return ticket.residentId === currentUser.id;
  }
  if (hasRequestPermission(currentUser, 'tickets.view_all')) {
    return true;
  }
  if (hasRequestPermission(currentUser, 'quotes.create') && ticket.ticketType === TicketType.PAID_REPAIR) {
    return true;
  }
  if (hasRequestPermission(currentUser, 'workorders.view_all')) {
    return true;
  }
  if (hasRequestPermission(currentUser, 'workorders.view') && ticket.technicianId === currentUser.id) {
    return true;
  }
  if (
    hasRequestPermission(currentUser, 'quotes.estimate') &&
    ticket.ticketType === TicketType.PAID_REPAIR &&
    ticket.status === TicketStatus.PENDING
  ) {
    return true;
  }
  return false;
}

/**
 * GET /api/tickets/:id/history
 */
export async function getTicketHistoryHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      select: { id: true, residentId: true, technicianId: true, ticketType: true, status: true },
    });
    if (!ticket) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy phiếu sự cố.' });
    }

    const currentUser = req.user!;
    if (!canReadTicketRecord(currentUser, ticket)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem lịch sử xử lý của phiếu sự cố này.',
      });
    }

    const histories = await listTicketHistoriesForActor(ticketId, currentUser.role === Role.RESIDENT);

    return res.status(200).json({
      success: true,
      data: histories,
      message: 'Lấy lịch sử xử lý phiếu thành công.',
    });
  } catch (error: any) {
    console.error('[Tickets Extra - GET /:id/history]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải lịch sử phiếu.' });
  }
}

/**
 * POST /api/tickets/:id/notes — Ghi chú tiến độ hoặc ghi chú nội bộ
 */
export async function addTicketNoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (content.length < 2 || content.length > 1000) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Nội dung ghi chú phải từ 2 đến 1000 ký tự.',
      });
    }

    const currentUser = req.user!;
    if (currentUser.role === Role.BQT) {
      return res.status(403).json({ success: false, data: null, message: 'BQT không có quyền thêm ghi chú xử lý.' });
    }

    // Cư dân tuyệt đối không thể gắn cờ nội bộ
    const isInternal = currentUser.role === Role.RESIDENT ? false : req.body?.isInternal === true;

    const noteEntry = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      const ticket = await tx.ticket.findUnique({
        where: { id: ticketId },
        select: { id: true, residentId: true, technicianId: true, ticketType: true, status: true, firstResponseAt: true },
      });
      if (!ticket) {
        throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      }

      const canNote =
        (currentUser.role === Role.RESIDENT && ticket.residentId === currentUser.id) ||
        hasRequestPermission(currentUser, 'tickets.assign') ||
        (hasRequestPermission(currentUser, 'workorders.update') && ticket.technicianId === currentUser.id) ||
        (hasRequestPermission(currentUser, 'quotes.create') && ticket.ticketType === TicketType.PAID_REPAIR);

      if (!canNote) {
        throw new Error('FORBIDDEN: Bạn không có quyền ghi chú trên phiếu sự cố này.');
      }

      const now = new Date();
      await tx.ticket.update({
        where: { id: ticketId },
        data: {
          lastActivityAt: now,
          ...(currentUser.role !== Role.RESIDENT && !ticket.firstResponseAt ? { firstResponseAt: now } : {}),
        },
      });

      return recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: isInternal ? 'INTERNAL_NOTE' : 'PROGRESS_NOTE',
        content,
        isInternal,
      });
    });

    return res.status(201).json({
      success: true,
      data: noteEntry,
      message: isInternal ? 'Đã lưu ghi chú nội bộ.' : 'Đã lưu ghi chú tiến độ.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Tickets Extra - POST /:id/notes]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lưu ghi chú.' });
  }
}

/**
 * PATCH /api/tickets/:id/classification — Điều phối viên phân loại ticketType, priority & SLA
 */
export async function updateTicketClassificationHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const currentUser = req.user!;
    if (!hasRequestPermission(currentUser, 'tickets.assign')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Chỉ nhân sự có quyền điều phối (tickets.assign) mới được phân loại loại yêu cầu/ưu tiên.',
      });
    }

    const rawType = req.body?.ticketType;
    const rawPriority = req.body?.priority;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';

    if (rawType !== undefined && !Object.values(TicketType).includes(rawType as TicketType)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: `Loại yêu cầu không hợp lệ. Chỉ chấp nhận: ${Object.values(TicketType).join(', ')}.`,
      });
    }
    if (rawPriority !== undefined && !Object.values(TicketPriority).includes(rawPriority as TicketPriority)) {
      return res.status(400).json({
        success: false,
        data: null,
        message: `Mức độ ưu tiên không hợp lệ. Chỉ chấp nhận: ${Object.values(TicketPriority).join(', ')}.`,
      });
    }
    if (rawType === undefined && rawPriority === undefined) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Vui lòng cung cấp ticketType hoặc priority cần cập nhật.',
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      const existing = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (existing.status === TicketStatus.CLOSED || existing.status === TicketStatus.CANCELLED) {
        throw new Error(`INVALID_STATUS: Không thể đổi phân loại cho phiếu đã kết thúc (${existing.status}).`);
      }

      const nextType = (rawType as TicketType) ?? existing.ticketType;
      const nextPriority = (rawPriority as TicketPriority) ?? existing.priority;

      if (nextType === existing.ticketType && nextPriority === existing.priority) {
        return { ticket: existing, changed: false };
      }

      const typeChanged = nextType !== existing.ticketType;
      if (typeChanged && reason.length < 5) {
        throw new Error('REASON_REQUIRED: Thay đổi loại phiếu (ticketType) bắt buộc nhập lý do tối thiểu 5 ký tự.');
      }

      // Prompt 4 Phase 0.2: Chặn đổi PAID_REPAIR -> BUILDING_MAINTENANCE để né khoản thu
      const lockedForDowngrade: ReadonlySet<string> = new Set([
        TicketStatus.IN_PROGRESS,
        TicketStatus.COMPLETED,
        TicketStatus.CLOSED,
        TicketStatus.CANCELLED,
      ]);
      if (existing.ticketType === TicketType.PAID_REPAIR && nextType === TicketType.BUILDING_MAINTENANCE) {
        if (lockedForDowngrade.has(existing.status)) {
          throw new Error(
            `CLASSIFICATION_LOCKED: Không thể chuyển PAID_REPAIR sang BUILDING_MAINTENANCE khi phiếu đang ở trạng thái [${existing.status}].`
          );
        }
        const committedQuote = await tx.ticketQuote.findFirst({
          where: {
            ticketId,
            status: { in: [TicketQuoteStatus.SENT, TicketQuoteStatus.ACCEPTED] },
          },
          select: { id: true, version: true, status: true },
        });
        if (committedQuote) {
          throw new Error(
            `CLASSIFICATION_LOCKED: Không thể chuyển PAID_REPAIR sang BUILDING_MAINTENANCE vì đã có báo giá v${committedQuote.version} ở trạng thái [${committedQuote.status}].`
          );
        }
      }

      const updateData: any = {
        ticketType: nextType,
        priority: nextPriority,
        lastActivityAt: new Date(),
        ...(existing.firstResponseAt ? {} : { firstResponseAt: new Date() }),
      };

      if (nextPriority !== existing.priority) {
        const slaHours = await getConfiguredSlaHours(nextPriority, tx);
        updateData.slaDueAt = computeSlaDueAt(existing.createdAt, slaHours);
      }

      const nextTicket = await tx.ticket.update({
        where: { id: ticketId },
        data: updateData,
      });

      const parts: string[] = [];
      if (nextType !== existing.ticketType) parts.push(`loại phiếu ${existing.ticketType} → ${nextType}`);
      if (nextPriority !== existing.priority) parts.push(`ưu tiên ${existing.priority} → ${nextPriority}`);

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: nextPriority !== existing.priority ? 'PRIORITY_CHANGED' : 'CLASSIFICATION_CHANGED',
        content: `Cập nhật phân loại: ${parts.join(', ')}.${reason ? ` Lý do: ${reason}` : ''}`,
        metadata: {
          before: { ticketType: existing.ticketType, priority: existing.priority, slaDueAt: existing.slaDueAt },
          after: { ticketType: nextTicket.ticketType, priority: nextTicket.priority, slaDueAt: nextTicket.slaDueAt },
        },
        isInternal: false,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'TICKET_CLASSIFIED',
          entityType: 'Ticket',
          entityId: ticketId,
          severity: typeChanged ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: { ticketType: existing.ticketType, priority: existing.priority },
          afterData: { ticketType: nextTicket.ticketType, priority: nextTicket.priority },
          reason: reason || null,
        },
        tx
      );

      return { ticket: nextTicket, changed: true };
    });

    return res.status(200).json({
      success: true,
      data: attachSlaInfo(updated.ticket),
      message: updated.changed ? 'Cập nhật phân loại và hạn SLA thành công.' : 'Không có thay đổi nào cần cập nhật.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CLASSIFICATION_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, code: 'CLASSIFICATION_LOCKED', message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:') || error.message?.startsWith('REASON_REQUIRED:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Tickets Extra - PATCH /:id/classification]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phân loại phiếu.' });
  }
}

/**
 * POST /api/tickets/:id/cancel — Hủy phiếu sự cố (chuyển sang CANCELLED, KHÔNG dùng CLOSED)
 */
export async function cancelTicketHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    const currentUser = req.user!;
    const canManage = hasRequestPermission(currentUser, 'tickets.assign');

    if (currentUser.role === Role.BQT) {
      return res.status(403).json({ success: false, data: null, message: 'BQT không có quyền hủy phiếu sự cố.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');

      if (ticket.status === TicketStatus.CANCELLED) {
        return { ticket, idempotent: true };
      }

      const isOwner = currentUser.role === Role.RESIDENT && ticket.residentId === currentUser.id;
      if (!isOwner && !canManage) {
        throw new Error('FORBIDDEN: Chỉ cư dân tạo phiếu (khi còn PENDING) hoặc nhân sự điều phối mới có quyền hủy phiếu.');
      }

      if (isOwner && ticket.status !== TicketStatus.PENDING) {
        throw new Error('INVALID_STATUS: Cư dân chỉ có thể tự hủy phiếu khi đang ở trạng thái PENDING.');
      }

      if (ticket.status === TicketStatus.COMPLETED || ticket.status === TicketStatus.CLOSED) {
        throw new Error(`INVALID_STATUS: Không thể hủy phiếu đã hoàn thành hoặc đã đóng (${ticket.status}).`);
      }

      if (ticket.status === TicketStatus.IN_PROGRESS && reason.length < 5) {
        throw new Error('REASON_REQUIRED: Hủy phiếu đang sửa chữa bắt buộc phải nhập lý do tối thiểu 5 ký tự.');
      }

      const now = new Date();
      const updatedTicket = await tx.ticket.update({
        where: { id: ticketId },
        data: {
          status: TicketStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: reason || (isOwner ? 'Cư dân chủ động hủy yêu cầu.' : 'Ban quản lý hủy phiếu.'),
          lastActivityAt: now,
        },
      });

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: 'TICKET_CANCELLED',
        fromStatus: ticket.status,
        toStatus: TicketStatus.CANCELLED,
        content: `Phiếu đã bị hủy.${reason ? ` Lý do: ${reason}` : ''}`,
        isInternal: false,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'TICKET_CANCELLED',
          entityType: 'Ticket',
          entityId: ticketId,
          severity: AuditSeverity.WARNING,
          beforeData: { status: ticket.status },
          afterData: { status: TicketStatus.CANCELLED, cancellationReason: updatedTicket.cancellationReason },
          reason: reason || null,
        },
        tx
      );

      return { ticket: updatedTicket, idempotent: false };
    });

    if (!result.idempotent) {
      try {
        emitActivityEvent(
          {
            staffAll: true,
            userIds: [
              result.ticket.residentId,
              ...(result.ticket.technicianId ? [result.ticket.technicianId] : []),
            ],
          },
          {
            id: `ticket-${result.ticket.id}-cancelled`,
            type: 'TICKET_UPDATED',
            title: `Đã hủy phiếu #${result.ticket.id}`,
            description: result.ticket.cancellationReason || 'Yêu cầu đã được hủy.',
            createdAt: new Date().toISOString(),
            actorUserId: currentUser.id,
            targetPathByRole: {
              ADMIN: '/tickets',
              STAFF: '/tickets',
              RESIDENT: '/resident/tickets',
            },
          }
        );
      } catch {
        // Non-blocking
      }
    }

    return res.status(200).json({
      success: true,
      data: attachSlaInfo(result.ticket),
      message: result.idempotent ? 'Phiếu đã ở trạng thái CANCELLED trước đó.' : 'Hủy phiếu sự cố thành công.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:') || error.message?.startsWith('REASON_REQUIRED:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Tickets Extra - POST /:id/cancel]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi hủy phiếu sự cố.' });
  }
}
