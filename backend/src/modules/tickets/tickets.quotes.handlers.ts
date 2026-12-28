// =========================================================================
// HANDLERS QUẢN LÝ BÁO GIÁ SỬA CHỮA CÓ PHÍ (TicketQuote Lifecycle)
// - Phiên bản hóa báo giá (version = 1, 2, 3...)
// - Maker-Checker: createdById !== approvedById (kể cả ADMIN)
// - Row lock FOR UPDATE chống race condition chấp nhận đồng thời / hết hạn / version cũ
// - Không tạo hóa đơn giả (tích hợp khoản phải thu thuộc Prompt 4)
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  Role,
  TicketQuoteStatus,
  TicketStatus,
  TicketType,
} from '@prisma/client';
import prisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest, writeAuditLog } from '../audit/audit.service';
import { emitActivityEvent } from '../notifications/notifications.socket';
import { recordTicketHistory } from './tickets.history';
import {
  canApproveQuoteMakerChecker,
  serializeQuote,
  validateQuoteInput,
} from './tickets.quotes.service';

const QUOTE_INCLUDE = {
  lines: { orderBy: { id: 'asc' as const } },
  createdBy: { select: { id: true, fullName: true, role: true, department: true } },
  approvedBy: { select: { id: true, fullName: true, role: true, department: true } },
  sentBy: { select: { id: true, fullName: true, role: true, department: true } },
  respondedBy: { select: { id: true, fullName: true, role: true } },
};

const DEFAULT_QUOTE_VALIDITY_MS = 7 * 24 * 60 * 60 * 1000;

function canAccessTicketQuotes(
  currentUser: NonNullable<Request['user']>,
  ticket: { residentId: number; technicianId: number | null; ticketType: TicketType; status?: TicketStatus }
): boolean {
  if (!hasRequestPermission(currentUser, 'quotes.view')) return false;
  if (currentUser.role === Role.RESIDENT) {
    return ticket.residentId === currentUser.id;
  }
  if (hasRequestPermission(currentUser, 'tickets.view_all') || hasRequestPermission(currentUser, 'quotes.create')) {
    return true;
  }
  if (hasRequestPermission(currentUser, 'quotes.estimate')) {
    if (ticket.technicianId === currentUser.id) {
      return true;
    }
    return (
      ticket.ticketType === TicketType.PAID_REPAIR &&
      ticket.status === TicketStatus.PENDING &&
      ticket.technicianId === null
    );
  }
  return false;
}

/**
 * GET /api/tickets/:id/quotes
 */
export async function listTicketQuotesHandler(req: Request, res: Response) {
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
    if (!canAccessTicketQuotes(currentUser, ticket)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền xem báo giá của phiếu sự cố này.',
      });
    }

    // Tự động chuyển các báo giá SENT quá hạn thành EXPIRED trước khi trả về
    await prisma.ticketQuote.updateMany({
      where: {
        ticketId,
        status: TicketQuoteStatus.SENT,
        validUntil: { lt: new Date() },
      },
      data: { status: TicketQuoteStatus.EXPIRED },
    });

    // Cư dân chỉ thấy các phiên bản đã gửi/phản hồi/hết hạn/thay thế (không thấy bản nháp nội bộ)
    const whereClause: any = { ticketId };
    if (currentUser.role === Role.RESIDENT) {
      whereClause.status = {
        in: [
          TicketQuoteStatus.SENT,
          TicketQuoteStatus.ACCEPTED,
          TicketQuoteStatus.REJECTED,
          TicketQuoteStatus.EXPIRED,
          TicketQuoteStatus.SUPERSEDED,
        ],
      };
    }

    const quotes = await prisma.ticketQuote.findMany({
      where: whereClause,
      include: QUOTE_INCLUDE,
      orderBy: { version: 'desc' },
    });

    return res.status(200).json({
      success: true,
      data: quotes.map(serializeQuote),
      message: 'Lấy danh sách báo giá thành công.',
    });
  } catch (error: any) {
    console.error('[Quotes Error - GET /:id/quotes]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải báo giá.' });
  }
}

/**
 * POST /api/tickets/:id/quotes — Tạo phiên bản báo giá mới (DRAFT) cho Ticket PAID_REPAIR
 */
export async function createTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu không hợp lệ.' });
    }

    const currentUser = req.user!;
    const canCreate = hasRequestPermission(currentUser, 'quotes.create');
    const canEstimate = hasRequestPermission(currentUser, 'quotes.estimate');
    if (!canCreate && !canEstimate) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền lập báo giá hoặc ước tính chi phí kỹ thuật.',
      });
    }

    const validation = validateQuoteInput(req.body);
    if (!validation.isValid || !validation.lines || !validation.totalAmount) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const revisionReason =
      typeof req.body?.revisionReason === 'string'
        ? req.body.revisionReason.trim().slice(0, 500)
        : typeof req.body?.reason === 'string'
        ? req.body.reason.trim().slice(0, 500)
        : '';

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) {
        throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      }
      if (ticket.ticketType !== TicketType.PAID_REPAIR) {
        throw new Error('INVALID_TICKET_TYPE: Chỉ có thể lập báo giá cho yêu cầu sửa chữa có phí (PAID_REPAIR).');
      }
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(
          `INVALID_STATUS: Chỉ có thể lập báo giá khi phiếu đang ở trạng thái PENDING (hiện tại: ${ticket.status}). Không thể lập báo giá mới khi đã phân công, đang thi công hoặc đã kết thúc.`
        );
      }

      if (!canCreate) {
        if (ticket.technicianId !== null && ticket.technicianId !== currentUser.id) {
          throw new Error(
            'FORBIDDEN: Kỹ thuật viên không được phép lập/thay thế ước tính cho phiếu đang do nhân sự khác phụ trách.'
          );
        }
        const foreignActiveQuote = await tx.ticketQuote.findFirst({
          where: {
            ticketId,
            status: { in: [TicketQuoteStatus.PENDING_APPROVAL, TicketQuoteStatus.SENT] },
            createdById: { not: currentUser.id },
          },
          select: { id: true, version: true, status: true },
        });
        if (foreignActiveQuote) {
          throw new Error(
            `FORBIDDEN: Phiếu đã có báo giá v${foreignActiveQuote.version} (${foreignActiveQuote.status}) do nhân sự khác lập. Kỹ thuật viên chỉ có thể ước tính khi chưa có báo giá chính thức chờ duyệt/đã gửi.`
          );
        }
      }

      const alreadyAccepted = await tx.ticketQuote.findFirst({
        where: { ticketId, status: TicketQuoteStatus.ACCEPTED },
        select: { id: true, version: true },
      });
      if (alreadyAccepted) {
        throw new Error(
          `QUOTE_LOCKED: Phiếu đã có báo giá phiên bản v${alreadyAccepted.version} được cư dân chấp nhận (bất biến).`
        );
      }

      const existingSentQuote = await tx.ticketQuote.findFirst({
        where: { ticketId, status: TicketQuoteStatus.SENT },
        orderBy: { version: 'desc' },
        select: { id: true, version: true, totalAmount: true },
      });
      if (existingSentQuote && revisionReason.length < 5) {
        throw new Error(
          `REVISION_REASON_REQUIRED: Đang tồn tại báo giá đã gửi v${existingSentQuote.version}. Vui lòng nhập lý do điều chỉnh (revisionReason) tối thiểu 5 ký tự để tạo phiên bản mới.`
        );
      }

      await tx.ticketQuote.updateMany({
        where: {
          ticketId,
          status: {
            in: [
              TicketQuoteStatus.DRAFT,
              TicketQuoteStatus.PENDING_APPROVAL,
              TicketQuoteStatus.SENT,
              TicketQuoteStatus.REJECTED,
            ],
          },
        },
        data: { status: TicketQuoteStatus.SUPERSEDED },
      });

      const latest = await tx.ticketQuote.findFirst({
        where: { ticketId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const nextVersion = (latest?.version ?? 0) + 1;

      const quote = await tx.ticketQuote.create({
        data: {
          ticketId,
          version: nextVersion,
          status: TicketQuoteStatus.DRAFT,
          totalAmount: validation.totalAmount!,
          note: validation.note ?? null,
          validUntil: validation.validUntil ?? null,
          createdById: currentUser.id,
          lines: {
            create: validation.lines!.map((l) => ({
              description: l.description,
              category: l.category,
              quantity: l.quantity,
              unit: l.unit,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
            })),
          },
        },
        include: QUOTE_INCLUDE,
      });

      const now = new Date();
      await tx.ticket.update({
        where: { id: ticketId },
        data: {
          lastActivityAt: now,
          ...(ticket.firstResponseAt ? {} : { firstResponseAt: now }),
        },
      });

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: existingSentQuote ? 'QUOTE_REVISED' : canCreate ? 'QUOTE_CREATED' : 'QUOTE_ESTIMATED',
        content: existingSentQuote
          ? `Điều chỉnh báo giá từ v${existingSentQuote.version} sang bản nháp v${nextVersion} (${validation.totalAmount!.toFixed(2)} VND). Lý do: ${revisionReason}`
          : canCreate
          ? `Lập bản nháp báo giá v${nextVersion} (tổng ${validation.totalAmount!.toFixed(2)} VND).`
          : `Kỹ thuật viên đề xuất ước tính chi phí v${nextVersion} (tổng ${validation.totalAmount!.toFixed(2)} VND).`,
        metadata: {
          quoteId: quote.id,
          version: nextVersion,
          totalAmount: validation.totalAmount!.toFixed(2),
          ...(existingSentQuote
            ? { supersededQuoteId: existingSentQuote.id, supersededVersion: existingSentQuote.version, revisionReason }
            : {}),
        },
        isInternal: !existingSentQuote,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: existingSentQuote ? 'TICKET_QUOTE_REVISED' : 'TICKET_QUOTE_CREATED',
          entityType: 'TicketQuote',
          entityId: quote.id,
          severity: existingSentQuote ? AuditSeverity.WARNING : AuditSeverity.INFO,
          beforeData: existingSentQuote
            ? { quoteId: existingSentQuote.id, version: existingSentQuote.version, totalAmount: existingSentQuote.totalAmount.toString() }
            : undefined,
          afterData: {
            ticketId,
            version: nextVersion,
            status: quote.status,
            totalAmount: validation.totalAmount!.toFixed(2),
            lineCount: validation.lines!.length,
          },
          reason: existingSentQuote ? revisionReason : null,
        },
        tx
      );

      return { quote, residentId: ticket.residentId, supersededVersion: existingSentQuote?.version ?? null };
    });

    if (result.supersededVersion !== null) {
      try {
        emitActivityEvent(
          { userIds: [result.residentId] },
          {
            id: `quote-${result.quote.id}-revised`,
            type: 'TICKET_UPDATED',
            title: `Điều chỉnh báo giá phiếu #${ticketId}`,
            description: `Báo giá v${result.supersededVersion} đã được thay thế bằng bản điều chỉnh v${result.quote.version} chờ duyệt và gửi lại.`,
            createdAt: new Date().toISOString(),
            actorUserId: currentUser.id,
            targetPathByRole: { RESIDENT: '/resident/tickets' },
          }
        );
      } catch {
        // Non-blocking
      }
    }

    return res.status(201).json({
      success: true,
      data: serializeQuote(result.quote),
      message: `Tạo báo giá phiên bản v${result.quote.version} thành công.`,
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('QUOTE_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_') || error.message?.startsWith('REVISION_REASON_REQUIRED:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - POST /:id/quotes]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi lập báo giá.' });
  }
}

/**
 * PUT /api/tickets/:id/quotes/:quoteId — Chỉ sửa khi status === DRAFT
 */
export async function updateTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const quoteId = parsePositiveInt(req.params.quoteId);
    if (!ticketId || !quoteId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu hoặc báo giá không hợp lệ.' });
    }

    const currentUser = req.user!;
    const canUpdate = hasRequestPermission(currentUser, 'quotes.update');
    const canEstimate = hasRequestPermission(currentUser, 'quotes.estimate');
    if (!canUpdate && !canEstimate) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền chỉnh sửa bản nháp báo giá.',
      });
    }

    const validation = validateQuoteInput(req.body);
    if (!validation.isValid || !validation.lines || !validation.totalAmount) {
      return res.status(400).json({ success: false, data: null, message: validation.errors.join('; ') });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TicketQuote" WHERE "id" = ${quoteId} AND "ticketId" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(`INVALID_STATUS: Chỉ có thể sửa bản nháp báo giá khi phiếu đang PENDING (hiện tại: ${ticket.status}).`);
      }

      const existing = await tx.ticketQuote.findFirst({ where: { id: quoteId, ticketId } });
      if (!existing) {
        throw new Error('NOT_FOUND: Không tìm thấy báo giá thuộc phiếu sự cố này.');
      }
      if (existing.status !== TicketQuoteStatus.DRAFT) {
        throw new Error(
          `QUOTE_IMMUTABLE: Không thể chỉnh sửa trực tiếp báo giá ở trạng thái [${existing.status}]. Vui lòng tạo phiên bản mới.`
        );
      }
      if (!canUpdate) {
        if (existing.createdById !== currentUser.id) {
          throw new Error('FORBIDDEN: Bạn chỉ có thể sửa bản ước tính do chính mình lập.');
        }
        if (ticket.technicianId !== null && ticket.technicianId !== currentUser.id) {
          throw new Error('FORBIDDEN: Phiếu đang được kỹ thuật viên khác phụ trách.');
        }
      }

      await tx.ticketQuoteLine.deleteMany({ where: { quoteId } });
      const nextQuote = await tx.ticketQuote.update({
        where: { id: quoteId },
        data: {
          totalAmount: validation.totalAmount!,
          note: validation.note ?? null,
          validUntil: validation.validUntil ?? existing.validUntil,
          lines: {
            create: validation.lines!.map((l) => ({
              description: l.description,
              category: l.category,
              quantity: l.quantity,
              unit: l.unit,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
            })),
          },
        },
        include: QUOTE_INCLUDE,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'TICKET_QUOTE_UPDATED',
          entityType: 'TicketQuote',
          entityId: quoteId,
          severity: AuditSeverity.INFO,
          beforeData: { totalAmount: existing.totalAmount.toString(), status: existing.status },
          afterData: { totalAmount: validation.totalAmount!.toFixed(2), status: nextQuote.status },
        },
        tx
      );

      return nextQuote;
    });

    return res.status(200).json({
      success: true,
      data: serializeQuote(updated),
      message: 'Cập nhật bản nháp báo giá thành công.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('QUOTE_IMMUTABLE:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - PUT /:id/quotes/:quoteId]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi cập nhật báo giá.' });
  }
}

/**
 * POST /api/tickets/:id/quotes/:quoteId/submit — DRAFT -> PENDING_APPROVAL
 */
export async function submitTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const quoteId = parsePositiveInt(req.params.quoteId);
    if (!ticketId || !quoteId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu hoặc báo giá không hợp lệ.' });
    }

    const currentUser = req.user!;
    if (!hasRequestPermission(currentUser, 'quotes.create') && !hasRequestPermission(currentUser, 'quotes.estimate')) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền trình duyệt báo giá.' });
    }

    const canCreateSubmit = hasRequestPermission(currentUser, 'quotes.create');
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TicketQuote" WHERE "id" = ${quoteId} AND "ticketId" = ${ticketId} FOR UPDATE`;
      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(`INVALID_STATUS: Chỉ có thể trình duyệt báo giá khi phiếu đang PENDING (hiện tại: ${ticket.status}).`);
      }
      const existing = await tx.ticketQuote.findFirst({ where: { id: quoteId, ticketId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy báo giá.');
      if (existing.status !== TicketQuoteStatus.DRAFT) {
        throw new Error(`CONFLICT: Chỉ báo giá DRAFT mới được trình duyệt (hiện tại: ${existing.status}).`);
      }
      if (!canCreateSubmit) {
        if (existing.createdById !== currentUser.id) {
          throw new Error('FORBIDDEN: Bạn chỉ có thể trình duyệt bản ước tính do chính mình lập.');
        }
        if (ticket.technicianId !== null && ticket.technicianId !== currentUser.id) {
          throw new Error('FORBIDDEN: Phiếu đang được kỹ thuật viên khác phụ trách.');
        }
      }

      const next = await tx.ticketQuote.update({
        where: { id: quoteId },
        data: { status: TicketQuoteStatus.PENDING_APPROVAL },
        include: QUOTE_INCLUDE,
      });

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: 'QUOTE_SUBMITTED',
        content: `Trình duyệt nội bộ báo giá v${existing.version}.`,
        metadata: { quoteId, version: existing.version },
        isInternal: true,
      });

      return next;
    });

    return res.status(200).json({
      success: true,
      data: serializeQuote(updated),
      message: 'Đã trình báo giá chờ phê duyệt nội bộ.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - POST submit]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi trình duyệt báo giá.' });
  }
}

/**
 * POST /api/tickets/:id/quotes/:quoteId/approve — Maker-Checker nội bộ (approvedById !== createdById)
 */
export async function approveTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const quoteId = parsePositiveInt(req.params.quoteId);
    if (!ticketId || !quoteId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu hoặc báo giá không hợp lệ.' });
    }

    const currentUser = req.user!;
    if (!hasRequestPermission(currentUser, 'quotes.approve')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền phê duyệt nội bộ báo giá (cần quyền quotes.approve).',
      });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TicketQuote" WHERE "id" = ${quoteId} AND "ticketId" = ${ticketId} FOR UPDATE`;
      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(`INVALID_STATUS: Chỉ có thể phê duyệt báo giá khi phiếu đang PENDING (hiện tại: ${ticket.status}).`);
      }
      const existing = await tx.ticketQuote.findFirst({ where: { id: quoteId, ticketId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy báo giá.');
      if (existing.status !== TicketQuoteStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Báo giá phải ở trạng thái PENDING_APPROVAL để phê duyệt (hiện tại: ${existing.status}).`);
      }
      if (!canApproveQuoteMakerChecker(existing.createdById, currentUser.id)) {
        throw new Error('MAKER_CHECKER_VIOLATION: Người lập báo giá không được tự phê duyệt báo giá do chính mình tạo.');
      }

      const next = await tx.ticketQuote.update({
        where: { id: quoteId },
        data: {
          approvedById: currentUser.id,
          approvedAt: new Date(),
        },
        include: QUOTE_INCLUDE,
      });

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: 'QUOTE_APPROVED_INTERNAL',
        content: `Phê duyệt nội bộ báo giá v${existing.version}.`,
        metadata: { quoteId, version: existing.version },
        isInternal: true,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'TICKET_QUOTE_APPROVED',
          entityType: 'TicketQuote',
          entityId: quoteId,
          severity: AuditSeverity.WARNING,
          afterData: { ticketId, version: existing.version, totalAmount: existing.totalAmount.toString() },
          reason: typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null,
        },
        tx
      );

      return next;
    });

    return res.status(200).json({
      success: true,
      data: serializeQuote(updated),
      message: 'Phê duyệt nội bộ báo giá thành công. Có thể gửi cho cư dân xác nhận.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('MAKER_CHECKER_VIOLATION:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - POST approve]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt báo giá.' });
  }
}

/**
 * POST /api/tickets/:id/quotes/:quoteId/send — Gửi báo giá đã duyệt nội bộ cho cư dân
 */
export async function sendTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const quoteId = parsePositiveInt(req.params.quoteId);
    if (!ticketId || !quoteId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu hoặc báo giá không hợp lệ.' });
    }

    const currentUser = req.user!;
    if (!hasRequestPermission(currentUser, 'quotes.send')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền gửi báo giá cho cư dân (cần quyền quotes.send).',
      });
    }

    let requestedValidUntil: Date | null = null;
    if (req.body?.validUntil) {
      const d = new Date(req.body.validUntil);
      if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
        return res.status(400).json({
          success: false,
          data: null,
          message: 'Hạn hiệu lực báo giá (validUntil) phải là thời điểm trong tương lai.',
        });
      }
      requestedValidUntil = d;
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TicketQuote" WHERE "id" = ${quoteId} AND "ticketId" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(`INVALID_STATUS: Chỉ có thể gửi báo giá khi phiếu đang PENDING (hiện tại: ${ticket.status}).`);
      }

      const existing = await tx.ticketQuote.findFirst({ where: { id: quoteId, ticketId } });
      if (!existing) throw new Error('NOT_FOUND: Không tìm thấy báo giá.');
      if (existing.status !== TicketQuoteStatus.PENDING_APPROVAL) {
        throw new Error(`CONFLICT: Báo giá phải ở trạng thái PENDING_APPROVAL trước khi gửi (hiện tại: ${existing.status}).`);
      }
      if (!existing.approvedById || existing.approvedById === existing.createdById) {
        throw new Error('APPROVAL_REQUIRED: Báo giá bắt buộc phải được người khác phê duyệt nội bộ (Maker-Checker) trước khi gửi cư dân.');
      }

      const latest = await tx.ticketQuote.findFirst({
        where: { ticketId },
        orderBy: { version: 'desc' },
        select: { id: true, version: true },
      });
      if (!latest || latest.id !== existing.id) {
        throw new Error('CONFLICT: Chỉ có thể gửi phiên bản báo giá mới nhất.');
      }

      const now = new Date();
      const effectiveValidUntil =
        requestedValidUntil ||
        (existing.validUntil && existing.validUntil.getTime() > now.getTime()
          ? existing.validUntil
          : new Date(now.getTime() + DEFAULT_QUOTE_VALIDITY_MS));

      const next = await tx.ticketQuote.update({
        where: { id: quoteId },
        data: {
          status: TicketQuoteStatus.SENT,
          sentById: currentUser.id,
          sentAt: now,
          validUntil: effectiveValidUntil,
        },
        include: QUOTE_INCLUDE,
      });

      await tx.ticket.update({
        where: { id: ticketId },
        data: { lastActivityAt: now },
      });

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: 'QUOTE_SENT',
        content: `Đã gửi báo giá v${existing.version} (${existing.totalAmount.toString()} VND) cho cư dân xác nhận.`,
        metadata: { quoteId, version: existing.version, validUntil: effectiveValidUntil.toISOString() },
        isInternal: false,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: 'TICKET_QUOTE_SENT',
          entityType: 'TicketQuote',
          entityId: quoteId,
          severity: AuditSeverity.INFO,
          afterData: {
            ticketId,
            version: existing.version,
            totalAmount: existing.totalAmount.toString(),
            validUntil: effectiveValidUntil.toISOString(),
          },
        },
        tx
      );

      return { quote: next, residentId: ticket.residentId };
    });

    try {
      const sentIso = result.quote.sentAt ? new Date(result.quote.sentAt).toISOString() : new Date().toISOString();
      emitActivityEvent(
        { userIds: [result.residentId] },
        {
          id: `quote-${result.quote.id}-sent`,
          type: 'TICKET_UPDATED',
          title: `Báo giá mới cho phiếu #${ticketId} (v${result.quote.version})`,
          description: `Tổng chi phí: ${result.quote.totalAmount.toString()} VND · Chờ bạn xác nhận`,
          createdAt: sentIso,
          actorUserId: currentUser.id,
          targetPathByRole: { RESIDENT: '/resident/tickets' },
        }
      );
    } catch {
      // Non-blocking
    }

    return res.status(200).json({
      success: true,
      data: serializeQuote(result.quote),
      message: 'Đã gửi báo giá tới cư dân để xác nhận.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('APPROVAL_REQUIRED:') || error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('INVALID_STATUS:')) {
      return res.status(400).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - POST send]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi gửi báo giá.' });
  }
}

/**
 * POST /api/tickets/:id/quotes/:quoteId/respond — Cư dân ACCEPT hoặc REJECT báo giá
 * Kiểm soát đồng thời tuyệt đối (FOR UPDATE trên cả Ticket và Quote).
 */
export async function respondTicketQuoteHandler(req: Request, res: Response) {
  try {
    const ticketId = parsePositiveInt(req.params.id);
    const quoteId = parsePositiveInt(req.params.quoteId);
    if (!ticketId || !quoteId) {
      return res.status(400).json({ success: false, data: null, message: 'ID phiếu hoặc báo giá không hợp lệ.' });
    }

    const currentUser = req.user!;
    if (currentUser.role !== Role.RESIDENT || !hasRequestPermission(currentUser, 'quotes.respond')) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Chỉ cư dân tạo yêu cầu mới có quyền chấp nhận hoặc từ chối báo giá.',
      });
    }

    const rawDecision = typeof req.body?.decision === 'string' ? req.body.decision.trim().toUpperCase() : '';
    if (rawDecision !== 'ACCEPT' && rawDecision !== 'REJECT') {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Quyết định (decision) phải là ACCEPT hoặc REJECT.',
      });
    }
    const responseNote =
      typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) || null : null;
    const cancelTicketOnReject = req.body?.cancelTicket === true;

    const auditCtx = buildAuditContextFromRequest(req);
    const outcome = await prisma.$transaction(async (tx) => {
      // Lock Ticket trước rồi lock Quote để tránh deadlock khi concurrent requests
      await tx.$queryRaw`SELECT "id" FROM "Ticket" WHERE "id" = ${ticketId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "TicketQuote" WHERE "id" = ${quoteId} AND "ticketId" = ${ticketId} FOR UPDATE`;

      const ticket = await tx.ticket.findUnique({ where: { id: ticketId } });
      if (!ticket) throw new Error('NOT_FOUND: Không tìm thấy phiếu sự cố.');
      if (ticket.status !== TicketStatus.PENDING) {
        throw new Error(`INVALID_STATUS: Chỉ có thể gửi báo giá khi phiếu đang PENDING (hiện tại: ${ticket.status}).`);
      }
      if (ticket.residentId !== currentUser.id) {
        throw new Error('FORBIDDEN: Bạn không có quyền phản hồi báo giá cho phiếu của cư dân khác.');
      }

      const quote = await tx.ticketQuote.findFirst({
        where: { id: quoteId, ticketId },
        include: QUOTE_INCLUDE,
      });
      if (!quote) throw new Error('NOT_FOUND: Không tìm thấy báo giá.');

      // Idempotency nếu cư dân bấm lặp đúng quyết định ACCEPTED / REJECTED
      if (rawDecision === 'ACCEPT' && quote.status === TicketQuoteStatus.ACCEPTED) {
        return { quote, idempotent: true, ticketStatus: ticket.status, expired: false as const };
      }
      if (rawDecision === 'REJECT' && quote.status === TicketQuoteStatus.REJECTED) {
        return { quote, idempotent: true, ticketStatus: ticket.status, expired: false as const };
      }

      if (quote.status !== TicketQuoteStatus.SENT) {
        throw new Error(
          `CONFLICT: Báo giá ở trạng thái [${quote.status}] không thể phản hồi (chỉ chấp nhận/từ chối báo giá SENT mới nhất).`
        );
      }

      const terminalStatuses: ReadonlySet<string> = new Set([TicketStatus.CLOSED, TicketStatus.CANCELLED]);
      if (terminalStatuses.has(ticket.status)) {
        throw new Error(`CONFLICT: Phiếu đã kết thúc (${ticket.status}), không thể phản hồi báo giá.`);
      }

      const latest = await tx.ticketQuote.findFirst({
        where: { ticketId },
        orderBy: { version: 'desc' },
        select: { id: true, version: true },
      });
      if (!latest || latest.id !== quote.id) {
        throw new Error('CONFLICT: Đã có phiên bản báo giá mới hơn. Không thể chấp nhận báo giá cũ.');
      }

      const now = new Date();
      if (quote.validUntil && new Date(quote.validUntil).getTime() <= now.getTime()) {
        await tx.ticketQuote.update({
          where: { id: quoteId },
          data: { status: TicketQuoteStatus.EXPIRED },
        });
        await recordTicketHistory(tx, {
          ticketId,
          actorUserId: currentUser.id,
          eventType: 'QUOTE_EXPIRED',
          content: `Báo giá v${quote.version} đã hết hạn hiệu lực.`,
          metadata: { quoteId, version: quote.version },
          isInternal: false,
        });
        // Throw custom marker outside transaction? No, returning expired flag lets EXPIRED commit cleanly!
        return { expired: true, version: quote.version };
      }

      const targetQuoteStatus =
        rawDecision === 'ACCEPT' ? TicketQuoteStatus.ACCEPTED : TicketQuoteStatus.REJECTED;

      const updatedQuote = await tx.ticketQuote.update({
        where: { id: quoteId },
        data: {
          status: targetQuoteStatus,
          respondedById: currentUser.id,
          respondedAt: now,
          responseNote,
        },
        include: QUOTE_INCLUDE,
      });

      let nextTicketStatus: TicketStatus = ticket.status;
      if (rawDecision === 'REJECT' && cancelTicketOnReject && ticket.status === TicketStatus.PENDING) {
        nextTicketStatus = TicketStatus.CANCELLED;
        await tx.ticket.update({
          where: { id: ticketId },
          data: {
            status: TicketStatus.CANCELLED,
            cancelledAt: now,
            cancellationReason: responseNote || 'Cư dân từ chối báo giá sửa chữa có phí.',
            lastActivityAt: now,
          },
        });
      } else {
        await tx.ticket.update({
          where: { id: ticketId },
          data: { lastActivityAt: now },
        });
      }

      await recordTicketHistory(tx, {
        ticketId,
        actorUserId: currentUser.id,
        eventType: rawDecision === 'ACCEPT' ? 'QUOTE_ACCEPTED' : 'QUOTE_REJECTED',
        fromStatus: ticket.status,
        toStatus: nextTicketStatus,
        content:
          rawDecision === 'ACCEPT'
            ? `Cư dân chấp nhận báo giá v${quote.version} (${quote.totalAmount.toString()} VND).${responseNote ? ` Ghi chú: ${responseNote}` : ''}`
            : `Cư dân từ chối báo giá v${quote.version}.${responseNote ? ` Lý do: ${responseNote}` : ''}`,
        metadata: { quoteId, version: quote.version, decision: rawDecision, totalAmount: quote.totalAmount.toString() },
        isInternal: false,
      });

      await writeAuditLog(
        {
          ...auditCtx,
          action: rawDecision === 'ACCEPT' ? 'TICKET_QUOTE_ACCEPTED' : 'TICKET_QUOTE_REJECTED',
          entityType: 'TicketQuote',
          entityId: quoteId,
          severity: AuditSeverity.WARNING,
          afterData: {
            ticketId,
            version: quote.version,
            decision: rawDecision,
            totalAmount: quote.totalAmount.toString(),
            ticketStatus: nextTicketStatus,
          },
          reason: responseNote,
        },
        tx
      );

      return { quote: updatedQuote, idempotent: false, ticketStatus: nextTicketStatus, expired: false as const };
    });

    if (outcome.expired) {
      return res.status(409).json({
        success: false,
        data: null,
        code: 'QUOTE_EXPIRED',
        message: `Báo giá v${outcome.version} đã hết hạn hiệu lực. Vui lòng yêu cầu Ban quản lý gửi báo giá mới.`,
      });
    }

    const resolvedQuote = outcome.quote!;
    if (!outcome.idempotent) {
      try {
        emitActivityEvent(
          { staffAll: true },
          {
            id: `quote-${quoteId}-${rawDecision.toLowerCase()}`,
            type: 'TICKET_UPDATED',
            title:
              rawDecision === 'ACCEPT'
                ? `Cư dân chấp nhận báo giá phiếu #${ticketId}`
                : `Cư dân từ chối báo giá phiếu #${ticketId}`,
            description: `Phiên bản v${resolvedQuote.version} · ${resolvedQuote.totalAmount.toString()} VND`,
            createdAt: new Date().toISOString(),
            actorUserId: currentUser.id,
            targetPathByRole: { ADMIN: '/tickets', STAFF: '/tickets' },
          }
        );
      } catch {
        // Non-blocking
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        quote: serializeQuote(outcome.quote),
        ticketStatus: outcome.ticketStatus,
        idempotent: outcome.idempotent,
      },
      message:
        rawDecision === 'ACCEPT'
          ? 'Bạn đã chấp nhận báo giá sửa chữa. Ban quản lý sẽ sớm phân công kỹ thuật viên.'
          : 'Bạn đã từ chối báo giá sửa chữa.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('NOT_FOUND:')) {
      return res.status(404).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('FORBIDDEN:')) {
      return res.status(403).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    if (error.message?.startsWith('CONFLICT:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Quotes Error - POST respond]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phản hồi báo giá.' });
  }
}
