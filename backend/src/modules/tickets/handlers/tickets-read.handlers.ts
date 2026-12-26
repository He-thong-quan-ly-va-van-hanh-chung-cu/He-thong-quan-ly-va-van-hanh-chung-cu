import { Request, Response } from 'express';
import { Role } from '@prisma/client';
import prisma from '../../../database/prisma';
import { hasRequestPermission } from '../../../common/middleware/auth';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { parsePaginationParams, parsePositiveInt } from '../../../common/utils/validation';
import {
  TICKET_MEDIA_ASSETS_INCLUDE,
  attachTicketMediaUrls,
  isValidTicketStatus,
  isValidTicketType,
  isValidTicketPriority,
} from '../tickets.validator';
import { attachSlaInfo } from '../tickets.sla';

// =========================================================================
// 2. CƯ DÂN XEM DANH SÁCH PHIẾU CỦA CHÍNH MÌNH
// GET /api/tickets/my-tickets
// =========================================================================
export async function getMyTicketsHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;

    let targetResidentId: number;

    // BẢO MẬT: Cư dân chỉ được xem phiếu của mình, không được dùng query residentId để xem của người khác
    if (currentUser.role === Role.RESIDENT) {
      targetResidentId = currentUser.id;
    } else if (hasRequestPermission(currentUser, 'tickets.view_all')) {
      // Nhân sự có quyền tickets.view_all có thể tra cứu theo residentId nếu truyền
      if (req.query.residentId !== undefined && req.query.residentId !== '') {
        const parsedQueryResident = parsePositiveInt(req.query.residentId);
        if (!parsedQueryResident) {
          return res.status(400).json({ success: false, data: null, message: 'Mã cư dân (residentId) không hợp lệ.' });
        }
        targetResidentId = parsedQueryResident;
      } else {
        targetResidentId = currentUser.id;
      }
    } else {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Bạn không có quyền truy cập danh sách phiếu sự cố cá nhân này.',
      });
    }

    const { status, ticketType, priority, page = '1', limit = '20' } = req.query;
    const pag = parsePaginationParams(page, limit);
    if (!pag.isValid) {
      return res.status(400).json({ success: false, data: null, message: pag.error });
    }
    const { page: pageNum, limit: limitNum, skip } = pag;

    const where: any = { residentId: targetResidentId };
    if (status && isValidTicketStatus(status)) {
      where.status = status;
    }
    if (ticketType && isValidTicketType(ticketType)) {
      where.ticketType = ticketType;
    }
    if (priority && isValidTicketPriority(priority)) {
      where.priority = priority;
    }

    const [total, tickets] = await Promise.all([
      prisma.ticket.count({ where }),
      prisma.ticket.findMany({
        where,
        include: {
          room: true,
          technician: { select: { id: true, fullName: true, phone: true } },
          mediaAssets: TICKET_MEDIA_ASSETS_INCLUDE,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
    ]);

    res.json({
      success: true,
      data: tickets.map((t) => attachSlaInfo(attachTicketMediaUrls(t))),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
      message: 'Danh sách phiếu sự cố của căn hộ',
    });
  } catch (error: any) {
    console.error('[Tickets Controller Error - GET /my-tickets]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tra cứu phiếu sự cố cá nhân.' });
  }
}
