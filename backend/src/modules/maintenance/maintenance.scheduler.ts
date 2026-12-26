// =========================================================================
// PREVENTIVE MAINTENANCE SCHEDULER (UTC storage + Asia/Ho_Chi_Minh calendar)
// Prompt 6/10:
//   - Idempotency đảm bảo ở tầng DB bằng @@unique([planId, scheduledFor]) + WorkOrder 1:1
//   - Tạo PreventiveMaintenanceRun và WorkOrder trong cùng một transaction
//   - Hỗ trợ catch-up có giới hạn sau downtime, khóa FOR UPDATE tránh sinh trùng khi chạy song song
//   - Không dùng Resident giả; không phụ thuộc setInterval trong 1 tiến trình
// =========================================================================

import crypto from 'crypto';
import {
  AssetStatus,
  AuditSeverity,
  MaintenanceFrequency,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  TicketPriority,
  WorkOrderSourceType,
  WorkOrderStatus,
} from '@prisma/client';
import { writeAuditLog } from '../audit/audit.service';

export const DEFAULT_BUILDING_TIMEZONE = 'Asia/Ho_Chi_Minh';
const MAX_CATCH_UP_PER_PLAN = 12;

function getTimezoneOffsetMinutes(timezone: string): number {
  const tz = (timezone || DEFAULT_BUILDING_TIMEZONE).trim();
  if (tz === 'UTC' || tz === 'Etc/UTC' || tz === 'Z') return 0;
  // Việt Nam không có DST (cố định UTC+7)
  if (tz === 'Asia/Ho_Chi_Minh' || tz === 'Asia/Saigon' || tz === 'Asia/Bangkok') {
    return 7 * 60;
  }
  // Fallback an toàn: cố gắng đọc offset bằng Intl, nếu không được dùng UTC+7
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date());
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    const m = raw.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (m) {
      const sign = m[1] === '-' ? -1 : 1;
      return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
    }
  } catch {
    // ignore
  }
  return 7 * 60;
}

function daysInMonth(year: number, monthZeroIndexed: number): number {
  return new Date(Date.UTC(year, monthZeroIndexed + 1, 0)).getUTCDate();
}

/**
 * Tính thời điểm chạy kế tiếp theo lịch tường của timezone tòa nhà (mặc định Asia/Ho_Chi_Minh)
 * và trả về giá trị Date UTC chuẩn. Xử lý an toàn clamp cuối tháng (31/01 + 1 tháng -> 28/29 tháng 2).
 */
export function computeNextRunAt(
  fromUtc: Date,
  frequency: MaintenanceFrequency,
  intervalValue: number,
  timezone: string = DEFAULT_BUILDING_TIMEZONE
): Date {
  const interval = Math.max(1, Math.floor(intervalValue));
  const offsetMs = getTimezoneOffsetMinutes(timezone) * 60_000;
  const shifted = new Date(fromUtc.getTime() + offsetMs);

  let y = shifted.getUTCFullYear();
  let m = shifted.getUTCMonth();
  let d = shifted.getUTCDate();
  const hh = shifted.getUTCHours();
  const mm = shifted.getUTCMinutes();
  const ss = shifted.getUTCSeconds();
  const ms = shifted.getUTCMilliseconds();

  switch (frequency) {
    case MaintenanceFrequency.DAILY: {
      return new Date(fromUtc.getTime() + interval * 86_400_000);
    }
    case MaintenanceFrequency.WEEKLY: {
      return new Date(fromUtc.getTime() + interval * 7 * 86_400_000);
    }
    case MaintenanceFrequency.MONTHLY: {
      const totalMonths = y * 12 + m + interval;
      y = Math.floor(totalMonths / 12);
      m = ((totalMonths % 12) + 12) % 12;
      d = Math.min(d, daysInMonth(y, m));
      break;
    }
    case MaintenanceFrequency.QUARTERLY: {
      const totalMonths = y * 12 + m + interval * 3;
      y = Math.floor(totalMonths / 12);
      m = ((totalMonths % 12) + 12) % 12;
      d = Math.min(d, daysInMonth(y, m));
      break;
    }
    case MaintenanceFrequency.YEARLY: {
      y += interval;
      d = Math.min(d, daysInMonth(y, m));
      break;
    }
  }

  const shiftedNextMs = Date.UTC(y, m, d, hh, mm, ss, ms);
  return new Date(shiftedNextMs - offsetMs);
}

export function buildWorkOrderNumber(planId: number, scheduledFor: Date): string {
  const ymd = scheduledFor.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `WO-PM-${planId}-${ymd}-${rand}`;
}

export interface GenerateDueRunsResult {
  scannedPlans: number;
  createdRuns: number;
  createdWorkOrders: number;
  skippedDuplicates: number;
  runs: Array<{ runId: number; planId: number; workOrderId: number; scheduledFor: string }>;
}

/**
 * Quét các kế hoạch bảo trì đến hạn (hoặc planId chỉ định) và sinh Run + WorkOrder nguyên tử.
 * An toàn khi gọi song song từ nhiều worker/request nhờ SELECT ... FOR UPDATE + unique(planId, scheduledFor).
 */
export async function generateDueRunsForPlans(
  prisma: any,
  options: {
    now?: Date;
    planId?: number;
    actorUserId?: number | null;
    timezone?: string;
    auditCtx?: Record<string, any>;
    maxCatchUpPerPlan?: number;
  } = {}
): Promise<GenerateDueRunsResult> {
  const now = options.now ?? new Date();
  const maxCatchUp = Math.min(Math.max(1, options.maxCatchUpPerPlan ?? MAX_CATCH_UP_PER_PLAN), 24);

  let timezone = options.timezone || DEFAULT_BUILDING_TIMEZONE;
  if (!options.timezone && typeof prisma.buildingConfig?.findUnique === 'function') {
    const cfg = await prisma.buildingConfig.findUnique({ where: { id: 1 }, select: { timezone: true } });
    if (cfg?.timezone) timezone = cfg.timezone;
  }

  const where: any = {
    status: MaintenancePlanStatus.ACTIVE,
    nextRunAt: { lte: now },
  };
  if (options.planId) where.id = options.planId;

  const candidatePlans = await prisma.preventiveMaintenancePlan.findMany({
    where,
    select: { id: true },
    orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
  });

  const result: GenerateDueRunsResult = {
    scannedPlans: candidatePlans.length,
    createdRuns: 0,
    createdWorkOrders: 0,
    skippedDuplicates: 0,
    runs: [],
  };

  for (const cand of candidatePlans) {
    for (let step = 0; step < maxCatchUp; step++) {
      try {
        const outcome = await prisma.$transaction(async (tx: any) => {
          const lockedRows = await tx.$queryRaw`
            SELECT id FROM "PreventiveMaintenancePlan" WHERE id = ${cand.id} FOR UPDATE
          `;
          if (!Array.isArray(lockedRows) || lockedRows.length === 0) {
            return { action: 'STOP' as const };
          }

          const plan = await tx.preventiveMaintenancePlan.findUnique({
            where: { id: cand.id },
            include: { asset: { select: { id: true, assetCode: true, name: true, status: true, criticality: true } } },
          });
          if (!plan || plan.status !== MaintenancePlanStatus.ACTIVE) {
            return { action: 'STOP' as const };
          }
          if (!plan.asset || plan.asset.status === AssetStatus.RETIRED) {
            return { action: 'STOP' as const };
          }
          if (plan.nextRunAt > now) {
            return { action: 'STOP' as const };
          }
          if (plan.endDate && plan.nextRunAt > plan.endDate) {
            return { action: 'STOP' as const };
          }

          const scheduledFor = new Date(plan.nextRunAt);
          const nextRunAt = computeNextRunAt(scheduledFor, plan.frequency, plan.intervalValue, timezone);

          const existingRun = await tx.preventiveMaintenanceRun.findUnique({
            where: { planId_scheduledFor: { planId: plan.id, scheduledFor } },
            select: { id: true },
          });
          if (existingRun) {
            await tx.preventiveMaintenancePlan.update({
              where: { id: plan.id },
              data: { nextRunAt },
            });
            return { action: 'DUP' as const };
          }

          const priority: TicketPriority =
            plan.asset.criticality === 'CRITICAL'
              ? TicketPriority.URGENT
              : plan.asset.criticality === 'HIGH'
                ? TicketPriority.HIGH
                : plan.asset.criticality === 'LOW'
                  ? TicketPriority.LOW
                  : TicketPriority.MEDIUM;

          const wo = await tx.workOrder.create({
            data: {
              workOrderNumber: buildWorkOrderNumber(plan.id, scheduledFor),
              sourceType: WorkOrderSourceType.PREVENTIVE_MAINTENANCE,
              assetId: plan.asset.id,
              title: `[PM] ${plan.name} — ${plan.asset.assetCode}`,
              description: plan.procedure || plan.description || `Bảo trì định kỳ cho tài sản ${plan.asset.name}.`,
              priority,
              status: plan.assignedUserId ? WorkOrderStatus.ASSIGNED : WorkOrderStatus.OPEN,
              assignedDepartment: plan.assignedDepartment,
              assignedTechnicianId: plan.assignedUserId,
              createdById: options.actorUserId ?? null,
            },
          });

          const run = await tx.preventiveMaintenanceRun.create({
            data: {
              planId: plan.id,
              assetId: plan.asset.id,
              scheduledFor,
              assignedUserId: plan.assignedUserId,
              status: MaintenanceRunStatus.PENDING,
              workOrderId: wo.id,
            },
          });

          await tx.preventiveMaintenancePlan.update({
            where: { id: plan.id },
            data: { nextRunAt },
          });

          await writeAuditLog(
            {
              ...(options.auditCtx || {}),
              actorUserId: options.actorUserId ?? options.auditCtx?.actorUserId ?? null,
              action: 'PM_RUN_GENERATED',
              entityType: 'PreventiveMaintenanceRun',
              entityId: run.id,
              severity: AuditSeverity.INFO,
              afterData: {
                planId: plan.id,
                assetId: plan.asset.id,
                workOrderId: wo.id,
                workOrderNumber: wo.workOrderNumber,
                scheduledFor: scheduledFor.toISOString(),
                nextRunAt: nextRunAt.toISOString(),
              },
            },
            tx
          );

          return {
            action: 'CREATED' as const,
            runId: run.id,
            planId: plan.id,
            workOrderId: wo.id,
            scheduledFor: scheduledFor.toISOString(),
          };
        });

        if (outcome.action === 'STOP') break;
        if (outcome.action === 'DUP') {
          result.skippedDuplicates++;
          continue;
        }
        result.createdRuns++;
        result.createdWorkOrders++;
        result.runs.push({
          runId: outcome.runId,
          planId: outcome.planId,
          workOrderId: outcome.workOrderId,
          scheduledFor: outcome.scheduledFor,
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          result.skippedDuplicates++;
          continue;
        }
        throw err;
      }
    }
  }

  return result;
}
