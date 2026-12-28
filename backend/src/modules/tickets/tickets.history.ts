// =========================================================================
// LỊCH SỬ XỬ LÝ TICKET (APPEND-ONLY)
// - Ghi mọi mốc thay đổi quan trọng của Ticket & Quote
// - Tuyệt đối không có API sửa/xóa lịch sử
// - Tự động ẩn ghi chú nội bộ (isInternal = true) đối với RESIDENT
// =========================================================================

import { TicketStatus } from '@prisma/client';
import prisma from '../../database/prisma';

export interface RecordTicketHistoryInput {
  ticketId: number;
  actorUserId?: number | null;
  eventType: string;
  fromStatus?: TicketStatus | null;
  toStatus?: TicketStatus | null;
  content: string;
  metadata?: Record<string, unknown> | null;
  isInternal?: boolean;
}

export async function recordTicketHistory(
  dbClient: any,
  input: RecordTicketHistoryInput
): Promise<any> {
  const client = dbClient ?? prisma;
  if (typeof client?.ticketHistory?.create !== 'function') {
    return null;
  }

  const safeContent = String(input.content || '').trim().slice(0, 2000);
  const safeEventType = String(input.eventType || '').trim().slice(0, 64);
  if (!safeContent || !safeEventType) {
    return null;
  }

  return client.ticketHistory.create({
    data: {
      ticketId: input.ticketId,
      actorUserId: input.actorUserId ?? null,
      eventType: safeEventType,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      content: safeContent,
      metadata: input.metadata ?? undefined,
      isInternal: Boolean(input.isInternal),
    },
  });
}

export async function listTicketHistoriesForActor(
  ticketId: number,
  isResident: boolean,
  dbClient: any = prisma
): Promise<any[]> {
  if (typeof dbClient?.ticketHistory?.findMany !== 'function') {
    return [];
  }

  return dbClient.ticketHistory.findMany({
    where: {
      ticketId,
      ...(isResident ? { isInternal: false } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      ticketId: true,
      eventType: true,
      fromStatus: true,
      toStatus: true,
      content: true,
      metadata: true,
      isInternal: true,
      createdAt: true,
      actorUser: {
        select: {
          id: true,
          fullName: true,
          role: true,
          department: true,
        },
      },
    },
  });
}
