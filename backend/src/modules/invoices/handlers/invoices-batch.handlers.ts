// =========================================================================
// BATCH MONTHLY INVOICING (DRY-RUN PREVIEW & EXECUTE) — Prompt 4 & 5/10
// - Loại trừ tuyệt đối căn hộ isArchived=true (kể cả khi allowBillingNonOccupiedRooms=true)
// - Chỉ lập cho phòng OCCUPIED trừ khi BuildingConfig.allowBillingNonOccupiedRooms=true
// - Dùng chung buildRoomBatchPlan() cho cả Preview và Execute (tích hợp PER_VEHICLE PARKING)
// - Giao dịch riêng theo từng phòng có FOR UPDATE trên Room & Vehicle rows để chống race condition
// - Idempotent qua billingCycleKey & sourceUtilityReadingId @unique
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  FeeTariffStatus,
  InvoiceKind,
  InvoiceLineCategory,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
  UtilityReadingStatus,
  VehicleStatus,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { getOrCreateBuildingConfig } from '../../settings/settings.service';
import { assertPeriodOpen } from '../../finance/finance.policy';
import { normalizeMonth } from '../invoices.validator';
import { buildRoomBatchPlan, getBatchBillingCycleKey } from '../invoices.parking.service';

function periodToBounds(period: string): { start: Date; end: Date } {
  const year = Number(period.slice(0, 4));
  const month = Number(period.slice(5, 7));
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
  return { start, end };
}

async function findActiveTariff(
  category: InvoiceLineCategory,
  periodStart: Date,
  periodEnd: Date,
  db: any
) {
  return db.feeTariff.findFirst({
    where: {
      category,
      status: FeeTariffStatus.ACTIVE,
      isActive: true,
      effectiveFrom: { lte: periodEnd },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: periodStart } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

async function prepareBatchContext(monthRaw: unknown) {
  const month = normalizeMonth(monthRaw);
  // Read-only preview check; execute re-locks & re-verifies inside each per-room transaction.
  await assertPeriodOpen(month, prisma, { allowReadOnlyOutsideTx: true });
  const { start, end } = periodToBounds(month);
  const cfg = await getOrCreateBuildingConfig();
  const allowNonOccupied = Boolean(cfg?.allowBillingNonOccupiedRooms);

  const [rooms, existingInvoices, mgmtTariff, parkTariff, elecTariff, waterTariff, approvedReadings, vehicles] =
    await Promise.all([
      prisma.room.findMany({ orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }] }),
      prisma.invoice.findMany({
        where: { month, invoiceKind: InvoiceKind.MONTHLY },
        select: { billingCycleKey: true },
      }),
      findActiveTariff(InvoiceLineCategory.MANAGEMENT, start, end, prisma),
      findActiveTariff(InvoiceLineCategory.PARKING, start, end, prisma),
      findActiveTariff(InvoiceLineCategory.ELECTRIC, start, end, prisma),
      findActiveTariff(InvoiceLineCategory.WATER, start, end, prisma),
      prisma.utilityReading.findMany({
        where: {
          period: month,
          status: UtilityReadingStatus.APPROVED,
          invoiceLineItem: { is: null },
          meter: { roomId: { not: null } },
        },
        include: { meter: true },
      }),
      typeof (prisma as any).vehicle?.findMany === 'function'
        ? (prisma as any).vehicle.findMany({
            where: {
              status: { in: [VehicleStatus.APPROVED, VehicleStatus.REVOKED] },
              approvedAt: { not: null },
            },
            select: {
              id: true,
              roomId: true,
              vehicleType: true,
              status: true,
              approvedAt: true,
              effectiveFrom: true,
              revokedAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

  const tariffs = [mgmtTariff, parkTariff, elecTariff, waterTariff].filter(Boolean);
  const existingKeys = new Set(existingInvoices.map((i) => i.billingCycleKey).filter(Boolean) as string[]);

  const readingsByRoom = new Map<number, any[]>();
  for (const r of approvedReadings) {
    if (!r.meter.roomId) continue;
    const arr = readingsByRoom.get(r.meter.roomId) || [];
    arr.push(r);
    readingsByRoom.set(r.meter.roomId, arr);
  }

  const vehiclesByRoom = new Map<number, any[]>();
  for (const v of vehicles) {
    const arr = vehiclesByRoom.get(v.roomId) || [];
    arr.push(v);
    vehiclesByRoom.set(v.roomId, arr);
  }

  const eligible: any[] = [];
  const skipped: any[] = [];

  for (const room of rooms) {
    const key = getBatchBillingCycleKey(room.id, month);
    const plan = buildRoomBatchPlan({
      room,
      month,
      periodStart: start,
      periodEnd: end,
      tariffs,
      alreadyBilled: existingKeys.has(key),
      allowNonOccupied,
      roomReadings: readingsByRoom.get(room.id) || [],
      roomVehicles: vehiclesByRoom.get(room.id) || [],
    });
    if (plan.eligible) eligible.push(plan);
    else skipped.push({ roomId: plan.roomId, roomNumber: plan.roomNumber, reason: plan.reason });
  }

  return {
    month,
    periodStart: start,
    periodEnd: end,
    allowNonOccupied,
    tariffs,
    eligible,
    skipped,
    activeTariffCount: tariffs.length,
  };
}

export async function previewBatchMonthlyInvoicesHandler(req: Request, res: Response) {
  try {
    const prep = await prepareBatchContext(req.body?.month || req.query?.month);
    return res.status(200).json({
      success: true,
      data: {
        month: prep.month,
        allowBillingNonOccupiedRooms: prep.allowNonOccupied,
        activeTariffCount: prep.activeTariffCount,
        eligibleCount: prep.eligible.length,
        skippedCount: prep.skipped.length,
        eligibleRooms: prep.eligible.map((e) => ({
          roomId: e.roomId,
          roomNumber: e.roomNumber,
          lineCount: e.lines.length,
          vehicleCount: e.vehicleCount,
          parkingFee: e.parkingFee,
          parkingTariffName: e.parkingTariffName,
          totalAmount: e.totalAmount,
        })),
        skippedRooms: prep.skipped,
      },
      message: 'Xem trước lập hóa đơn định kỳ hàng loạt thành công.',
    });
  } catch (error: any) {
    if (error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    return res.status(400).json({ success: false, data: null, message: error.message || 'Tham số tháng không hợp lệ.' });
  }
}

export async function executeBatchMonthlyInvoicesHandler(req: Request, res: Response) {
  try {
    const prep = await prepareBatchContext(req.body?.month);
    const dueDate = req.body?.dueDate
      ? new Date(req.body.dueDate)
      : new Date(Date.UTC(Number(prep.month.slice(0, 4)), Number(prep.month.slice(5, 7)) - 1, 15, 23, 59, 59));
    if (Number.isNaN(dueDate.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Hạn nộp tiền (dueDate) không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created: any[] = [];
    const failed: any[] = [];
    const skipped = [...prep.skipped];

    for (const previewPlan of prep.eligible) {
      const billingCycleKey = getBatchBillingCycleKey(previewPlan.roomId, prep.month);
      try {
        const outcome = await prisma.$transaction(async (tx) => {
          await assertPeriodOpen(prep.month, tx);

          // Khóa hàng Room và toàn bộ Vehicle của phòng để chống concurrent archive/revoke/approve race
          if (typeof (tx as any).$queryRaw === 'function') {
            await tx.$queryRaw`SELECT id, status, "isArchived" FROM "Room" WHERE id = ${previewPlan.roomId} FOR UPDATE`;
            await tx.$queryRaw`SELECT id FROM "Vehicle" WHERE "roomId" = ${previewPlan.roomId} ORDER BY id ASC FOR UPDATE`;
          }

          const liveRoom = await tx.room.findUnique({ where: { id: previewPlan.roomId } });
          if (!liveRoom) {
            return { skippedReason: 'ROOM_NOT_FOUND' as string, inv: null, plan: null };
          }

          const existing = await tx.invoice.findUnique({
            where: { billingCycleKey },
            select: { id: true },
          });

          const [liveReadings, liveVehicles] = await Promise.all([
            tx.utilityReading.findMany({
              where: {
                period: prep.month,
                status: UtilityReadingStatus.APPROVED,
                invoiceLineItem: { is: null },
                meter: { roomId: liveRoom.id },
              },
              include: { meter: true },
            }),
            typeof (tx as any).vehicle?.findMany === 'function'
              ? (tx as any).vehicle.findMany({
                  where: {
                    roomId: liveRoom.id,
                    status: { in: [VehicleStatus.APPROVED, VehicleStatus.REVOKED] },
                    approvedAt: { not: null },
                  },
                  select: {
                    id: true,
                    roomId: true,
                    vehicleType: true,
                    status: true,
                    approvedAt: true,
                    effectiveFrom: true,
                    revokedAt: true,
                  },
                })
              : Promise.resolve([]),
          ]);

          const livePlan = buildRoomBatchPlan({
            room: liveRoom,
            month: prep.month,
            periodStart: prep.periodStart,
            periodEnd: prep.periodEnd,
            tariffs: prep.tariffs,
            alreadyBilled: Boolean(existing),
            allowNonOccupied: prep.allowNonOccupied,
            roomReadings: liveReadings,
            roomVehicles: liveVehicles,
          });

          if (!livePlan.eligible || !livePlan.summary) {
            return { skippedReason: livePlan.reason || 'NOT_ELIGIBLE', inv: null, plan: livePlan };
          }

          const createdInv = await tx.invoice.create({
            data: {
              roomId: livePlan.roomId,
              month: prep.month,
              invoiceKind: InvoiceKind.MONTHLY,
              workflowStatus: InvoiceWorkflowStatus.DRAFT,
              billingCycleKey,
              managementFee: livePlan.summary.managementFee,
              parkingFee: livePlan.summary.parkingFee,
              waterFee: livePlan.summary.waterFee,
              electricFee: livePlan.summary.electricFee,
              repairFee: livePlan.summary.repairFee,
              otherFee: livePlan.summary.otherFee,
              adjustmentTotal: new Prisma.Decimal('0.00'),
              totalAmount: livePlan.summary.totalAmount,
              paidAmount: new Prisma.Decimal('0.00'),
              dueDate,
              status: InvoiceStatus.UNPAID,
              createdById: req.user!.id,
              lineItems: {
                create: livePlan.lines.map((l) => ({
                  category: l.category,
                  description: l.description,
                  quantity: l.quantity,
                  unit: l.unit,
                  unitPrice: l.unitPrice,
                  lineTotal: l.lineTotal,
                  sourceType: l.sourceType,
                  sourceTariffId: l.sourceTariffId ?? null,
                  sourceUtilityReadingId: l.sourceUtilityReadingId ?? null,
                  snapshotMeta: l.snapshotMeta ?? undefined,
                })),
              },
            },
          });

          await writeAuditLog(
            {
              ...auditCtx,
              action: 'INVOICE_BATCH_CREATED',
              entityType: 'Invoice',
              entityId: createdInv.id,
              severity: AuditSeverity.INFO,
              afterData: {
                roomId: livePlan.roomId,
                month: prep.month,
                vehicleCount: livePlan.vehicleCount,
                parkingFee: livePlan.parkingFee,
                totalAmount: livePlan.totalAmount,
              },
            },
            tx
          );

          return { skippedReason: null, inv: createdInv, plan: livePlan };
        });

        if (outcome.skippedReason || !outcome.inv || !outcome.plan) {
          skipped.push({
            roomId: previewPlan.roomId,
            roomNumber: previewPlan.roomNumber,
            reason: outcome.skippedReason || 'SKIPPED',
          });
        } else {
          created.push({
            invoiceId: outcome.inv.id,
            roomId: outcome.plan.roomId,
            roomNumber: outcome.plan.roomNumber,
            vehicleCount: outcome.plan.vehicleCount,
            parkingFee: outcome.plan.parkingFee,
            totalAmount: outcome.plan.totalAmount,
          });
        }
      } catch (roomErr: any) {
        if (roomErr?.code === 'P2002') {
          skipped.push({ roomId: previewPlan.roomId, roomNumber: previewPlan.roomNumber, reason: 'ALREADY_BILLED_RACE' });
        } else {
          failed.push({ roomId: previewPlan.roomId, roomNumber: previewPlan.roomNumber, error: String(roomErr?.message || 'Lỗi tạo hóa đơn') });
        }
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        month: prep.month,
        createdCount: created.length,
        skippedCount: skipped.length,
        failedCount: failed.length,
        created,
        skipped,
        failed,
      },
      message: `Hoàn tất lập hóa đơn hàng loạt kỳ ${prep.month}: tạo ${created.length}, bỏ qua ${skipped.length}, lỗi ${failed.length}.`,
    });
  } catch (error: any) {
    if (error.message?.startsWith('PERIOD_LOCKED:')) {
      return res.status(409).json({ success: false, data: null, message: error.message.replace(/^[A-Z0-9_]+:\s*/, '') });
    }
    console.error('[Batch Monthly Invoicing Error]:', sanitizeForLog(String(error?.message || error)));
    return res.status(400).json({ success: false, data: null, message: error.message || 'Lỗi lập hóa đơn hàng loạt.' });
  }
}
