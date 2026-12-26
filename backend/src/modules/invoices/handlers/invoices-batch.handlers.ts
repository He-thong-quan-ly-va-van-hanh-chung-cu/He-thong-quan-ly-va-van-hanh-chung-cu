// =========================================================================
// BATCH MONTHLY INVOICING (DRY-RUN PREVIEW & EXECUTE)
// - Chỉ lập cho phòng OCCUPIED trừ khi BuildingConfig.allowBillingNonOccupiedRooms = true
// - Chỉ dùng FeeTariff ACTIVE đúng hiệu lực & UtilityReading APPROVED chưa gắn hóa đơn
// - Giao dịch riêng theo từng phòng (không khóa toàn bộ bảng)
// - Idempotent qua billingCycleKey & sourceUtilityReadingId @unique
// =========================================================================

import { Request, Response } from 'express';
import {
  AuditSeverity,
  FeeRateBasis,
  FeeTariffStatus,
  InvoiceKind,
  InvoiceLineCategory,
  InvoiceLineSourceType,
  InvoiceStatus,
  InvoiceWorkflowStatus,
  Prisma,
  RoomStatus,
  UtilityMeterType,
  UtilityReadingStatus,
} from '@prisma/client';
import prisma from '../../../database/prisma';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import { buildAuditContextFromRequest, writeAuditLog } from '../../audit/audit.service';
import { getOrCreateBuildingConfig } from '../../settings/settings.service';
import {
  assertPeriodOpen,
  roundVndHalfUp,
  summarizeInvoiceLineItems,
} from '../../finance/finance.policy';
import { buildBillingCycleKey, normalizeMonth } from '../invoices.validator';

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

async function buildBatchPreviewForRoom(room: any, month: string, tariffs: any[], existingKeys: Set<string>, readingsByRoom: Map<number, any[]>) {
  const billingCycleKey = buildBillingCycleKey(room.id, month);
  if (existingKeys.has(billingCycleKey)) {
    return { eligible: false, roomId: room.id, roomNumber: room.roomNumber, reason: 'ALREADY_BILLED', lines: [], totalAmount: '0.00' };
  }

  const lines: Array<{
    category: InvoiceLineCategory;
    description: string;
    quantity: Prisma.Decimal;
    unit: string;
    unitPrice: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
    sourceType: InvoiceLineSourceType;
    sourceTariffId?: number | null;
    sourceUtilityReadingId?: number | null;
  }> = [];

  for (const tariff of tariffs) {
    if (tariff.category === InvoiceLineCategory.ELECTRIC || tariff.category === InvoiceLineCategory.WATER) {
      continue;
    }
    if (tariff.rateBasis === FeeRateBasis.PER_SQM) {
      const qty = new Prisma.Decimal(room.area).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const price = new Prisma.Decimal(tariff.unitPrice);
      const total = roundVndHalfUp(qty.mul(price));
      if (total.gt(0)) {
        lines.push({
          category: tariff.category,
          description: `${tariff.name} (${month})`,
          quantity: qty,
          unit: tariff.unit,
          unitPrice: price,
          lineTotal: total,
          sourceType: InvoiceLineSourceType.TARIFF,
          sourceTariffId: tariff.id,
        });
      }
    } else if (tariff.rateBasis === FeeRateBasis.FIXED) {
      const price = roundVndHalfUp(tariff.unitPrice);
      if (price.gt(0)) {
        lines.push({
          category: tariff.category,
          description: `${tariff.name} (${month})`,
          quantity: new Prisma.Decimal('1.00'),
          unit: tariff.unit,
          unitPrice: price,
          lineTotal: price,
          sourceType: InvoiceLineSourceType.TARIFF,
          sourceTariffId: tariff.id,
        });
      }
    }
  }

  const roomReadings = readingsByRoom.get(room.id) || [];
  for (const reading of roomReadings) {
    const category =
      reading.meter.type === UtilityMeterType.ELECTRIC
        ? InvoiceLineCategory.ELECTRIC
        : InvoiceLineCategory.WATER;
    const tariff = tariffs.find((t) => t.category === category);
    if (!tariff) continue;
    const qty = new Prisma.Decimal(reading.consumption).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const price = new Prisma.Decimal(tariff.unitPrice);
    const total = roundVndHalfUp(qty.mul(price));
    if (total.gt(0)) {
      lines.push({
        category,
        description: `${category === InvoiceLineCategory.ELECTRIC ? 'Tiền điện' : 'Tiền nước'} ${month} (ĐH ${reading.meter.meterSerial}: ${reading.previousReading}→${reading.currentReading})`,
        quantity: qty,
        unit: reading.meter.unit,
        unitPrice: price,
        lineTotal: total,
        sourceType: InvoiceLineSourceType.UTILITY_READING,
        sourceTariffId: tariff.id,
        sourceUtilityReadingId: reading.id,
      });
    }
  }

  if (lines.length === 0) {
    return { eligible: false, roomId: room.id, roomNumber: room.roomNumber, reason: 'NO_BILLABLE_ITEMS', lines: [], totalAmount: '0.00' };
  }

  const summary = summarizeInvoiceLineItems(lines);
  return {
    eligible: true,
    roomId: room.id,
    roomNumber: room.roomNumber,
    reason: null,
    lines,
    summary,
    totalAmount: summary.totalAmount.toFixed(2),
  };
}

async function prepareBatch(monthRaw: unknown) {
  const month = normalizeMonth(monthRaw);
  await assertPeriodOpen(month);
  const { start, end } = periodToBounds(month);
  const cfg = await getOrCreateBuildingConfig();
  const allowNonOccupied = Boolean(cfg?.allowBillingNonOccupiedRooms);

  const [rooms, existingInvoices, mgmtTariff, parkTariff, elecTariff, waterTariff, approvedReadings] = await Promise.all([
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

  const eligible: any[] = [];
  const skipped: any[] = [];

  for (const room of rooms) {
    if (!allowNonOccupied && room.status !== RoomStatus.OCCUPIED) {
      skipped.push({ roomId: room.id, roomNumber: room.roomNumber, reason: `ROOM_STATUS_${room.status}` });
      continue;
    }
    const plan = await buildBatchPreviewForRoom(room, month, tariffs, existingKeys, readingsByRoom);
    if (plan.eligible) eligible.push(plan);
    else skipped.push({ roomId: room.id, roomNumber: room.roomNumber, reason: plan.reason });
  }

  return { month, allowNonOccupied, eligible, skipped, activeTariffCount: tariffs.length };
}

export async function previewBatchMonthlyInvoicesHandler(req: Request, res: Response) {
  try {
    const prep = await prepareBatch(req.body?.month || req.query?.month);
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
    const prep = await prepareBatch(req.body?.month);
    const dueDate = req.body?.dueDate ? new Date(req.body.dueDate) : new Date(Date.UTC(Number(prep.month.slice(0, 4)), Number(prep.month.slice(5, 7)) - 1, 15, 23, 59, 59));
    if (Number.isNaN(dueDate.getTime())) {
      return res.status(400).json({ success: false, data: null, message: 'Hạn nộp tiền (dueDate) không hợp lệ.' });
    }

    const auditCtx = buildAuditContextFromRequest(req);
    const created: any[] = [];
    const failed: any[] = [];
    const skipped = [...prep.skipped];

    for (const plan of prep.eligible) {
      const billingCycleKey = buildBillingCycleKey(plan.roomId, prep.month);
      try {
        const inv = await prisma.$transaction(async (tx) => {
          await assertPeriodOpen(prep.month, tx);
          const createdInv = await tx.invoice.create({
            data: {
              roomId: plan.roomId,
              month: prep.month,
              invoiceKind: InvoiceKind.MONTHLY,
              workflowStatus: InvoiceWorkflowStatus.DRAFT,
              billingCycleKey,
              managementFee: plan.summary.managementFee,
              parkingFee: plan.summary.parkingFee,
              waterFee: plan.summary.waterFee,
              electricFee: plan.summary.electricFee,
              repairFee: plan.summary.repairFee,
              otherFee: plan.summary.otherFee,
              adjustmentTotal: new Prisma.Decimal('0.00'),
              totalAmount: plan.summary.totalAmount,
              paidAmount: new Prisma.Decimal('0.00'),
              dueDate,
              status: InvoiceStatus.UNPAID,
              createdById: req.user!.id,
              lineItems: {
                create: plan.lines.map((l: any) => ({
                  category: l.category,
                  description: l.description,
                  quantity: l.quantity,
                  unit: l.unit,
                  unitPrice: l.unitPrice,
                  lineTotal: l.lineTotal,
                  sourceType: l.sourceType,
                  sourceTariffId: l.sourceTariffId ?? null,
                  sourceUtilityReadingId: l.sourceUtilityReadingId ?? null,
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
              afterData: { roomId: plan.roomId, month: prep.month, totalAmount: plan.totalAmount },
            },
            tx
          );
          return createdInv;
        });

        created.push({ invoiceId: inv.id, roomId: plan.roomId, roomNumber: plan.roomNumber, totalAmount: plan.totalAmount });
      } catch (roomErr: any) {
        if (roomErr?.code === 'P2002') {
          skipped.push({ roomId: plan.roomId, roomNumber: plan.roomNumber, reason: 'ALREADY_BILLED_RACE' });
        } else {
          failed.push({ roomId: plan.roomId, roomNumber: plan.roomNumber, error: String(roomErr?.message || 'Lỗi tạo hóa đơn') });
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
