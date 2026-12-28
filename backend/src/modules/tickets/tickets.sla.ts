// =========================================================================
// TÍNH HẠN SLA NỘI BỘ CHO TICKET THEO BuildingConfig.defaultSlaHours
// Lưu ý: SLA là công cụ theo dõi nội bộ, không phải cam kết pháp lý tự động.
// =========================================================================

import { TicketPriority, TicketStatus } from '@prisma/client';
import prisma from '../../database/prisma';

export const DEFAULT_SLA_HOURS: Record<TicketPriority, number> = {
  LOW: 72,
  MEDIUM: 48,
  HIGH: 24,
  URGENT: 4,
};

export type SlaHealthStatus = 'ON_TRACK' | 'AT_RISK' | 'OVERDUE' | 'MET' | 'BREACHED' | 'NONE';

/**
 * Chuẩn hóa map SLA từ BuildingConfig.defaultSlaHours (fallback về DEFAULT_SLA_HOURS khi thiếu).
 */
export function resolveSlaHoursMap(rawConfig?: unknown): Record<TicketPriority, number> {
  const result: Record<TicketPriority, number> = { ...DEFAULT_SLA_HOURS };
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return result;
  }
  const obj = rawConfig as Record<string, unknown>;
  for (const key of Object.values(TicketPriority)) {
    const val = Number(obj[key]);
    if (Number.isFinite(val) && val >= 1 && val <= 720) {
      result[key] = Math.round(val);
    }
  }
  return result;
}

/**
 * Đọc SLA giờ theo priority từ BuildingConfig singleton (fallback an toàn nếu bảng chưa sẵn sàng trong unit test).
 */
export async function getConfiguredSlaHours(
  priority: TicketPriority,
  dbClient: any = prisma
): Promise<number> {
  try {
    if (typeof dbClient?.buildingConfig?.findUnique === 'function') {
      const cfg = await dbClient.buildingConfig.findUnique({
        where: { id: 1 },
        select: { defaultSlaHours: true },
      });
      return resolveSlaHoursMap(cfg?.defaultSlaHours)[priority];
    }
  } catch {
    // Fallback về policy mặc định nếu DB không có bản ghi cấu hình
  }
  return DEFAULT_SLA_HOURS[priority];
}

export function computeSlaDueAt(baseTime: Date, slaHours: number): Date {
  const safeHours = Number.isFinite(slaHours) && slaHours > 0 ? slaHours : DEFAULT_SLA_HOURS.MEDIUM;
  return new Date(baseTime.getTime() + safeHours * 60 * 60 * 1000);
}

/**
 * Tính trạng thái SLA hiện tại của Ticket.
 * - AT_RISK: còn <= 25% thời gian hoặc <= 4 giờ tới hạn (chưa quá hạn).
 * - OVERDUE: đã vượt slaDueAt khi phiếu chưa hoàn thành/đóng/hủy.
 * - MET / BREACHED: so sánh completedAt (hoặc closedAt) với slaDueAt.
 */
export function computeSlaStatus(
  ticket: {
    status: TicketStatus;
    slaDueAt?: Date | string | null;
    completedAt?: Date | string | null;
    closedAt?: Date | string | null;
    createdAt?: Date | string | null;
  },
  now: Date = new Date()
): SlaHealthStatus {
  if (!ticket.slaDueAt) return 'NONE';
  const dueMs = new Date(ticket.slaDueAt).getTime();
  if (!Number.isFinite(dueMs)) return 'NONE';

  if (ticket.status === TicketStatus.CANCELLED) {
    return 'NONE';
  }

  if (ticket.status === TicketStatus.COMPLETED || ticket.status === TicketStatus.CLOSED) {
    const finishRaw = ticket.completedAt || ticket.closedAt;
    if (!finishRaw) return 'MET';
    const finishMs = new Date(finishRaw).getTime();
    return Number.isFinite(finishMs) && finishMs <= dueMs ? 'MET' : 'BREACHED';
  }

  const nowMs = now.getTime();
  if (nowMs > dueMs) return 'OVERDUE';

  const remainingMs = dueMs - nowMs;
  const createdMs = ticket.createdAt ? new Date(ticket.createdAt).getTime() : NaN;
  const totalWindowMs = Number.isFinite(createdMs) && dueMs > createdMs ? dueMs - createdMs : 0;
  const atRiskThresholdMs =
    totalWindowMs > 0 ? Math.min(4 * 60 * 60 * 1000, totalWindowMs * 0.25) : 4 * 60 * 60 * 1000;

  return remainingMs <= atRiskThresholdMs ? 'AT_RISK' : 'ON_TRACK';
}

export function attachSlaInfo<
  T extends {
    status: TicketStatus;
    slaDueAt?: Date | string | null;
    completedAt?: Date | string | null;
    closedAt?: Date | string | null;
    createdAt?: Date | string | null;
  }
>(ticket: T, now: Date = new Date()): T & { slaStatus: SlaHealthStatus; isOverdue: boolean } {
  const slaStatus = computeSlaStatus(ticket, now);
  return {
    ...ticket,
    slaStatus,
    isOverdue: slaStatus === 'OVERDUE' || slaStatus === 'BREACHED',
  };
}
