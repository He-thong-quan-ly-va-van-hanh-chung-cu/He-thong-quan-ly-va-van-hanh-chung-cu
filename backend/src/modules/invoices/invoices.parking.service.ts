// =========================================================================
// SHARED PARKING FEE & BATCH BILLING CALCULATION SERVICE (Prompt 5/10)
// - Chính sách tính phí gửi xe mặc định: WHOLE_PERIOD (không prorate theo ngày)
//   Xe được tính phí cho kỳ [periodStart, periodEnd] khi:
//     * approvedAt IS NOT NULL
//     * (effectiveFrom ?? approvedAt) <= periodEnd
//     * (revokedAt IS NULL OR revokedAt >= periodStart)
//   (Loại trừ PENDING_APPROVAL, REJECTED và xe đã REVOKED trước khi kỳ bắt đầu.)
// - KHÔNG ghi biển số đầy đủ vào snapshotMeta tài chính (chỉ lưu vehicleIds, số lượng, breakdown).
// - Dùng chung cho cả Preview và Execute để bảo đảm tổng tiền & snapshot nhất quán 100%.
// =========================================================================

import {
  FeeRateBasis,
  InvoiceLineCategory,
  InvoiceLineSourceType,
  Prisma,
  RoomStatus,
  UtilityMeterType,
  VehicleStatus,
} from '@prisma/client';
import { roundVndHalfUp, summarizeInvoiceLineItems } from '../finance/finance.policy';
import { buildBillingCycleKey } from './invoices.validator';

export interface BillableVehicleSummary {
  vehicleCount: number;
  vehicleIds: number[];
  vehicleTypesBreakdown: Record<string, number>;
}

/**
 * Xác định danh sách phương tiện hợp lệ phát sinh phí gửi xe trong kỳ [periodStart, periodEnd].
 */
export function computeBillableVehiclesForPeriod(
  vehicles: Array<{
    id: number;
    vehicleType: string;
    status: VehicleStatus | string;
    approvedAt: Date | null;
    effectiveFrom: Date | null;
    revokedAt: Date | null;
  }>,
  periodStart: Date,
  periodEnd: Date
): BillableVehicleSummary {
  const billableIds: number[] = [];
  const breakdown: Record<string, number> = {};

  for (const v of vehicles) {
    if (v.status === VehicleStatus.PENDING_APPROVAL || v.status === VehicleStatus.REJECTED) {
      continue;
    }
    if (!v.approvedAt) continue;

    const start = v.effectiveFrom ? new Date(v.effectiveFrom) : new Date(v.approvedAt);
    if (start > periodEnd) continue;

    if (v.revokedAt) {
      const revokedDate = new Date(v.revokedAt);
      if (revokedDate < periodStart) continue;
    }

    billableIds.push(v.id);
    breakdown[v.vehicleType] = (breakdown[v.vehicleType] || 0) + 1;
  }

  return {
    vehicleCount: billableIds.length,
    vehicleIds: billableIds.sort((a, b) => a - b),
    vehicleTypesBreakdown: breakdown,
  };
}

export interface BatchPlanLine {
  category: InvoiceLineCategory;
  description: string;
  quantity: Prisma.Decimal;
  unit: string;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  sourceType: InvoiceLineSourceType;
  sourceTariffId?: number | null;
  sourceUtilityReadingId?: number | null;
  snapshotMeta?: Prisma.InputJsonValue | null;
}

export interface RoomBatchPlan {
  eligible: boolean;
  roomId: number;
  roomNumber: string;
  reason: string | null;
  lines: BatchPlanLine[];
  summary?: ReturnType<typeof summarizeInvoiceLineItems>;
  totalAmount: string;
  parkingFee: string;
  vehicleCount: number;
  parkingTariffName: string | null;
}

/**
 * Xây dựng kế hoạch dòng phí cho 1 phòng (dùng chung cho cả Preview và Execute trong transaction).
 */
export function buildRoomBatchPlan(params: {
  room: { id: number; roomNumber: string; area: number; status: RoomStatus; isArchived?: boolean };
  month: string;
  periodStart: Date;
  periodEnd: Date;
  tariffs: any[];
  alreadyBilled: boolean;
  allowNonOccupied: boolean;
  roomReadings: any[];
  roomVehicles: any[];
}): RoomBatchPlan {
  const { room, month, periodStart, periodEnd, tariffs, alreadyBilled, allowNonOccupied, roomReadings, roomVehicles } = params;

  if (room.isArchived) {
    return {
      eligible: false,
      roomId: room.id,
      roomNumber: room.roomNumber,
      reason: 'ROOM_ARCHIVED',
      lines: [],
      totalAmount: '0.00',
      parkingFee: '0.00',
      vehicleCount: 0,
      parkingTariffName: null,
    };
  }

  if (!allowNonOccupied && room.status !== RoomStatus.OCCUPIED) {
    return {
      eligible: false,
      roomId: room.id,
      roomNumber: room.roomNumber,
      reason: `ROOM_STATUS_${room.status}`,
      lines: [],
      totalAmount: '0.00',
      parkingFee: '0.00',
      vehicleCount: 0,
      parkingTariffName: null,
    };
  }

  if (alreadyBilled) {
    return {
      eligible: false,
      roomId: room.id,
      roomNumber: room.roomNumber,
      reason: 'ALREADY_BILLED',
      lines: [],
      totalAmount: '0.00',
      parkingFee: '0.00',
      vehicleCount: 0,
      parkingTariffName: null,
    };
  }

  const lines: BatchPlanLine[] = [];
  let parkingFeeDec = new Prisma.Decimal('0.00');
  let vehicleCount = 0;
  let parkingTariffName: string | null = null;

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
          snapshotMeta: {
            tariffId: tariff.id,
            tariffName: tariff.name,
            rateBasis: tariff.rateBasis,
            roomArea: Number(room.area),
          },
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
          snapshotMeta: {
            tariffId: tariff.id,
            tariffName: tariff.name,
            rateBasis: tariff.rateBasis,
          },
        });
      }
    } else if (tariff.rateBasis === FeeRateBasis.PER_VEHICLE && tariff.category === InvoiceLineCategory.PARKING) {
      const vSummary = computeBillableVehiclesForPeriod(roomVehicles, periodStart, periodEnd);
      vehicleCount = vSummary.vehicleCount;
      parkingTariffName = tariff.name;
      if (vSummary.vehicleCount > 0) {
        const qty = new Prisma.Decimal(vSummary.vehicleCount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const price = new Prisma.Decimal(tariff.unitPrice);
        const total = roundVndHalfUp(qty.mul(price));
        if (total.gt(0)) {
          parkingFeeDec = parkingFeeDec.plus(total);
          lines.push({
            category: InvoiceLineCategory.PARKING,
            description: `${tariff.name} ${month} (${vSummary.vehicleCount} phương tiện)`,
            quantity: qty,
            unit: tariff.unit,
            unitPrice: price,
            lineTotal: total,
            sourceType: InvoiceLineSourceType.TARIFF,
            sourceTariffId: tariff.id,
            snapshotMeta: {
              billingPolicy: 'WHOLE_PERIOD',
              tariffId: tariff.id,
              tariffName: tariff.name,
              rateBasis: tariff.rateBasis,
              unitPrice: price.toFixed(2),
              vehicleCount: vSummary.vehicleCount,
              vehicleIds: vSummary.vehicleIds,
              vehicleTypesBreakdown: vSummary.vehicleTypesBreakdown,
            },
          });
        }
      }
    }
  }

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
        snapshotMeta: {
          readingId: reading.id,
          meterId: reading.meter.id,
          previousReading: String(reading.previousReading),
          currentReading: String(reading.currentReading),
          consumption: String(reading.consumption),
          tariffId: tariff.id,
        },
      });
    }
  }

  if (lines.length === 0) {
    return {
      eligible: false,
      roomId: room.id,
      roomNumber: room.roomNumber,
      reason: 'NO_BILLABLE_ITEMS',
      lines: [],
      totalAmount: '0.00',
      parkingFee: '0.00',
      vehicleCount,
      parkingTariffName,
    };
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
    parkingFee: parkingFeeDec.toFixed(2),
    vehicleCount,
    parkingTariffName,
  };
}

export function getBatchBillingCycleKey(roomId: number, month: string): string {
  return buildBillingCycleKey(roomId, month);
}
