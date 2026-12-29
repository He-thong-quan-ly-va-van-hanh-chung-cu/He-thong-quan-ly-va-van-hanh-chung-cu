// =========================================================================
// DỊCH VỤ BÁO CÁO VẬN HÀNH, TICKET/SLA, TÀI SẢN, KHO & AN NINH (PROMPT 9/10)
//   - Không tự suy luận SLA khi Ticket thiếu timestamp slaDueAt
//   - Tuyệt đối không tính Ticket CANCELLED là đã hoàn thành
//   - Kho: đảm bảo tồn kho >= 0 & trung thực valuation.available = false (schema không có giá vốn)
//   - An ninh: mask SĐT khách khi thiếu visitors.view_contact; ẩn bản ghi nhạy cảm khi thiếu security_logs.view_sensitive
// =========================================================================

import {
  AssetStatus,
  ChecklistRunStatus,
  ContractStatus,
  EmergencyAlertStatus,
  MaintenancePlanStatus,
  MaintenanceRunStatus,
  Prisma,
  ShiftAssignmentStatus,
  TicketStatus,
  WorkOrderStatus,
} from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { getOrCreateBuildingConfig } from '../settings/settings.service';
import { hasRequestPermission } from '../../common/middleware/auth';
import { ParsedReportFilters, serializeAppliedFilters } from './reports.validator';
import { withReportSnapshotTx, WithReportSnapshotOptions } from './reports.snapshot.util';

function buildDateWhere(filters: ParsedReportFilters): Prisma.DateTimeFilter | undefined {
  if (!filters.from && !filters.to) return undefined;
  return {
    ...(filters.from ? { gte: filters.from } : {}),
    ...(filters.to ? { lte: filters.to } : {}),
  };
}

function roundHours(msSum: number, count: number): number | null {
  if (count <= 0) return null;
  return Math.round((msSum / count / (60 * 60 * 1000)) * 100) / 100;
}

export async function getTicketsReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const cfg = await getOrCreateBuildingConfig(tx).catch(() => ({ timezone: 'Asia/Ho_Chi_Minh' }));
  const dateWhere = buildDateWhere(filters);

  const ticketWhere: Prisma.TicketWhereInput = {
    ...(dateWhere ? { createdAt: dateWhere } : {}),
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.staffId ? { technicianId: filters.staffId } : {}),
    ...(filters.status && Object.values(TicketStatus).includes(filters.status as TicketStatus)
      ? { status: filters.status as TicketStatus }
      : {}),
  };

  const skip = (filters.page - 1) * filters.limit;

  const hasRawSql = typeof tx.$queryRaw === 'function';
  const ticketSqlConds: Prisma.Sql[] = [Prisma.sql`t."status" <> 'CANCELLED'`];
  if (filters.from) ticketSqlConds.push(Prisma.sql`t."createdAt" >= ${filters.from}`);
  if (filters.to) ticketSqlConds.push(Prisma.sql`t."createdAt" <= ${filters.to}`);
  if (filters.roomId) ticketSqlConds.push(Prisma.sql`t."roomId" = ${filters.roomId}`);
  if (filters.category) ticketSqlConds.push(Prisma.sql`t."category" = ${filters.category}`);
  if (filters.priority) ticketSqlConds.push(Prisma.sql`t."priority"::text = ${filters.priority}`);
  if (filters.staffId) ticketSqlConds.push(Prisma.sql`t."technicianId" = ${filters.staffId}`);
  if (filters.status && Object.values(TicketStatus).includes(filters.status as TicketStatus)) {
    ticketSqlConds.push(Prisma.sql`t."status"::text = ${filters.status}`);
  }

  const totalCreated = await tx.ticket.count({ where: ticketWhere });
  const byStatus = await tx.ticket.groupBy({ by: ['status'], where: ticketWhere, _count: { id: true } });
  const byCategory = await tx.ticket.groupBy({ by: ['category'], where: ticketWhere, _count: { id: true } });
  const byPriority = await tx.ticket.groupBy({ by: ['priority'], where: ticketWhere, _count: { id: true } });
  const byType = await tx.ticket.groupBy({ by: ['ticketType'], where: ticketWhere, _count: { id: true } });
  const reopenedDistinct = await tx.ticketHistory.findMany({
    where: {
      fromStatus: { in: [TicketStatus.CLOSED, TicketStatus.COMPLETED] },
      toStatus: { in: [TicketStatus.PENDING, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS] },
      ticket: ticketWhere,
    },
    select: { ticketId: true },
    distinct: ['ticketId'],
  });
  const slaAggOrCandidates = hasRawSql
    ? await tx.$queryRaw(Prisma.sql`
        SELECT
          COUNT(*) FILTER (
            WHERE t."slaDueAt" IS NOT NULL
              AND (t."status" NOT IN ('COMPLETED', 'CLOSED') OR t."completedAt" IS NOT NULL)
          )::int AS "slaEvaluatedCount",
          COUNT(*) FILTER (
            WHERE t."slaDueAt" IS NOT NULL
              AND (
                (t."status" IN ('COMPLETED', 'CLOSED') AND t."completedAt" IS NOT NULL AND t."completedAt" <= t."slaDueAt")
                OR (t."status" NOT IN ('COMPLETED', 'CLOSED') AND ${filters.cutoffDate} <= t."slaDueAt")
              )
          )::int AS "slaMetCount",
          COUNT(*) FILTER (
            WHERE t."slaDueAt" IS NOT NULL
              AND (
                (t."status" IN ('COMPLETED', 'CLOSED') AND t."completedAt" IS NOT NULL AND t."completedAt" > t."slaDueAt")
                OR (t."status" NOT IN ('COMPLETED', 'CLOSED') AND ${filters.cutoffDate} > t."slaDueAt")
              )
          )::int AS "slaBreachedCount",
          COUNT(*) FILTER (
            WHERE t."slaDueAt" IS NULL
              OR (t."status" IN ('COMPLETED', 'CLOSED') AND t."completedAt" IS NULL)
          )::int AS "slaSkippedNoTimestampCount",
          AVG(EXTRACT(EPOCH FROM (t."firstResponseAt" - t."createdAt")) / 3600.0) FILTER (
            WHERE t."firstResponseAt" IS NOT NULL AND t."firstResponseAt" >= t."createdAt"
          )::double precision AS "avgResponseHours",
          AVG(EXTRACT(EPOCH FROM (t."completedAt" - t."createdAt")) / 3600.0) FILTER (
            WHERE t."status" IN ('COMPLETED', 'CLOSED') AND t."completedAt" IS NOT NULL AND t."completedAt" >= t."createdAt"
          )::double precision AS "avgResolutionHours"
        FROM "Ticket" t
        WHERE ${Prisma.join(ticketSqlConds, ' AND ')}
      `)
    : await tx.ticket.findMany({
        where: { ...ticketWhere, status: { not: TicketStatus.CANCELLED } },
        select: {
          id: true,
          status: true,
          slaDueAt: true,
          firstResponseAt: true,
          completedAt: true,
          createdAt: true,
        },
      });
  const pageItems = await tx.ticket.findMany({
    where: ticketWhere,
    skip,
    take: filters.limit,
    orderBy: [{ createdAt: filters.sortOrder }, { id: filters.sortOrder }],
    select: {
      id: true,
      title: true,
      category: true,
      ticketType: true,
      priority: true,
      status: true,
      roomId: true,
      room: { select: { roomNumber: true } },
      technicianId: true,
      technician: { select: { fullName: true, department: true } },
      slaDueAt: true,
      firstResponseAt: true,
      completedAt: true,
      closedAt: true,
      cancelledAt: true,
      createdAt: true,
    },
  });

  let completedCount = 0;
  let cancelledCount = 0;
  let openCount = 0;
  for (const row of byStatus || []) {
    const c = row._count?.id || 0;
    if (row.status === TicketStatus.COMPLETED || row.status === TicketStatus.CLOSED) completedCount += c;
    else if (row.status === TicketStatus.CANCELLED) cancelledCount += c;
    else openCount += c;
  }

  // SLA evaluation STRICTLY from non-null timestamps (PostgreSQL-aggregated when $queryRaw available)
  let slaEvaluatedCount = 0;
  let slaMetCount = 0;
  let slaBreachedCount = 0;
  let slaSkippedNoTimestampCount = 0;
  let avgResponseHours: number | null = null;
  let avgResolutionHours: number | null = null;

  if (hasRawSql && Array.isArray(slaAggOrCandidates)) {
    const r = (slaAggOrCandidates as any[])[0] || {};
    slaEvaluatedCount = Number(r.slaEvaluatedCount || 0);
    slaMetCount = Number(r.slaMetCount || 0);
    slaBreachedCount = Number(r.slaBreachedCount || 0);
    slaSkippedNoTimestampCount = Number(r.slaSkippedNoTimestampCount || 0);
    avgResponseHours =
      r.avgResponseHours !== null && r.avgResponseHours !== undefined && Number.isFinite(Number(r.avgResponseHours))
        ? Math.round(Number(r.avgResponseHours) * 100) / 100
        : null;
    avgResolutionHours =
      r.avgResolutionHours !== null && r.avgResolutionHours !== undefined && Number.isFinite(Number(r.avgResolutionHours))
        ? Math.round(Number(r.avgResolutionHours) * 100) / 100
        : null;
  } else {
    let responseMsSum = 0;
    let responseSampleCount = 0;
    let resolutionMsSum = 0;
    let resolutionSampleCount = 0;
    const nowMs = filters.cutoffDate.getTime();

    for (const t of (slaAggOrCandidates as any[]) || []) {
      const createdMs = new Date(t.createdAt).getTime();
      if (t.firstResponseAt) {
        const diff = new Date(t.firstResponseAt).getTime() - createdMs;
        if (diff >= 0) {
          responseMsSum += diff;
          responseSampleCount += 1;
        }
      }
      if ((t.status === TicketStatus.COMPLETED || t.status === TicketStatus.CLOSED) && t.completedAt) {
        const diff = new Date(t.completedAt).getTime() - createdMs;
        if (diff >= 0) {
          resolutionMsSum += diff;
          resolutionSampleCount += 1;
        }
      }

      if (!t.slaDueAt) {
        slaSkippedNoTimestampCount += 1;
        continue;
      }
      const dueMs = new Date(t.slaDueAt).getTime();
      if (t.status === TicketStatus.COMPLETED || t.status === TicketStatus.CLOSED) {
        if (!t.completedAt) {
          slaSkippedNoTimestampCount += 1;
          continue;
        }
        slaEvaluatedCount += 1;
        if (new Date(t.completedAt).getTime() <= dueMs) slaMetCount += 1;
        else slaBreachedCount += 1;
      } else if (nowMs > dueMs) {
        slaEvaluatedCount += 1;
        slaBreachedCount += 1;
      } else {
        slaEvaluatedCount += 1;
        slaMetCount += 1;
      }
    }
    avgResponseHours = roundHours(responseMsSum, responseSampleCount);
    avgResolutionHours = roundHours(resolutionMsSum, resolutionSampleCount);
  }

  const slaCompliancePercent =
    slaEvaluatedCount > 0 ? ((slaMetCount / slaEvaluatedCount) * 100).toFixed(2) : null;

  return {
    reportType: 'tickets',
    snapshotAt: snapshotAt.toISOString(),
    timezone: (cfg as any)?.timezone || 'Asia/Ho_Chi_Minh',
    appliedFilters: serializeAppliedFilters(filters),
    definitions: {
      completed: 'Bao gồm COMPLETED và CLOSED; TUYỆT ĐỐI không tính CANCELLED.',
      sla: 'Chỉ đánh giá Ticket có slaDueAt khác null (và completedAt nếu đã hoàn tất). Ticket thiếu timestamp được thống kê riêng.',
    },
    summary: {
      totalCreated,
      completedCount,
      cancelledCount,
      openCount,
      reopenedCount: (reopenedDistinct || []).length,
      slaEvaluatedCount,
      slaMetCount,
      slaBreachedCount,
      slaSkippedNoTimestampCount,
      slaCompliancePercent,
      avgResponseHours,
      avgResolutionHours,
    },
    byCategory: (byCategory || []).map((r: any) => ({ category: r.category, count: r._count?.id || 0 })),
    byPriority: (byPriority || []).map((r: any) => ({ priority: r.priority, count: r._count?.id || 0 })),
    byType: (byType || []).map((r: any) => ({ ticketType: r.ticketType, count: r._count?.id || 0 })),
    items: (pageItems || []).map((t: any) => ({
      id: t.id,
      title: t.title,
      category: t.category,
      ticketType: t.ticketType,
      priority: t.priority,
      status: t.status,
      roomNumber: t.room?.roomNumber ?? null,
      technicianName: t.technician?.fullName ?? null,
      department: t.technician?.department ?? null,
      slaDueAt: t.slaDueAt ? new Date(t.slaDueAt).toISOString() : null,
      firstResponseAt: t.firstResponseAt ? new Date(t.firstResponseAt).toISOString() : null,
      completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : null,
      createdAt: new Date(t.createdAt).toISOString(),
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: totalCreated,
      totalPages: Math.ceil(totalCreated / filters.limit) || 1,
    },
  };
  }, snapshotOptions);
}

export async function getOperationsReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const dateWhere = buildDateWhere(filters);
  const ticketReport = await getTicketsReport({ ...filters, page: 1, limit: 1 }, tx, { existingSnapshotAt: snapshotAt });
  const woGroups = await tx.workOrder.groupBy({
    by: ['status'],
    where: {
      ...(dateWhere ? { createdAt: dateWhere } : {}),
      ...(filters.department ? { assignedDepartment: filters.department } : {}),
    },
    _count: { id: true },
  });
  const pmGroups = await tx.preventiveMaintenanceRun.groupBy({
    by: ['status'],
    where: dateWhere ? { scheduledFor: dateWhere } : {},
    _count: { id: true },
  });
  const checklistGroups = await tx.checklistRun.groupBy({
    by: ['status'],
    where: {
      ...(dateWhere ? { scheduledFor: dateWhere } : {}),
      ...(filters.department ? { assignedDepartment: filters.department } : {}),
    },
    _count: { id: true },
  });
  const shiftAssignments = await tx.shiftAssignment.groupBy({
    by: ['status'],
    where: {
      ...(dateWhere ? { shiftSchedule: { shiftDate: dateWhere } } : {}),
      ...(filters.department ? { shiftSchedule: { department: filters.department } } : {}),
    },
    _count: { id: true },
  });
  const visitorTotal = await tx.visitorLog.count({
    where: dateWhere ? { createdAt: dateWhere } : {},
  });
  const emergencyGroups = await tx.emergencyAlert.groupBy({
    by: ['type', 'status'],
    where: dateWhere ? { createdAt: dateWhere } : {},
    _count: { id: true },
  });

  const sumBy = (rows: any[]) => rows.reduce((acc, r) => acc + (r._count?.id || 0), 0);
  const countStatus = (rows: any[], statuses: string[]) =>
    rows.filter((r) => statuses.includes(r.status)).reduce((acc, r) => acc + (r._count?.id || 0), 0);

  const woTotal = sumBy(woGroups || []);
  const woDone = countStatus(woGroups || [], [WorkOrderStatus.COMPLETED]);
  const pmTotal = sumBy(pmGroups || []);
  const pmDone = countStatus(pmGroups || [], [MaintenanceRunStatus.COMPLETED]);
  const chkTotal = sumBy(checklistGroups || []);
  const chkDone = countStatus(checklistGroups || [], [ChecklistRunStatus.SUBMITTED, ChecklistRunStatus.REVIEWED]);
  const shiftTotal = sumBy(shiftAssignments || []);
  const shiftCovered = countStatus(shiftAssignments || [], [ShiftAssignmentStatus.CHECKED_IN, ShiftAssignmentStatus.CHECKED_OUT]);

  return {
    reportType: 'operations',
    snapshotAt: snapshotAt.toISOString(),
    appliedFilters: serializeAppliedFilters(filters),
    tickets: ticketReport.summary,
    workOrders: {
      total: woTotal,
      completed: woDone,
      completionPercent: woTotal > 0 ? ((woDone / woTotal) * 100).toFixed(2) : null,
      byStatus: woGroups,
    },
    preventiveMaintenance: {
      total: pmTotal,
      completed: pmDone,
      compliancePercent: pmTotal > 0 ? ((pmDone / pmTotal) * 100).toFixed(2) : null,
      byStatus: pmGroups,
    },
    checklists: {
      total: chkTotal,
      completed: chkDone,
      completionPercent: chkTotal > 0 ? ((chkDone / chkTotal) * 100).toFixed(2) : null,
      byStatus: checklistGroups,
    },
    shifts: {
      totalAssignments: shiftTotal,
      coveredAssignments: shiftCovered,
      coveragePercent: shiftTotal > 0 ? ((shiftCovered / shiftTotal) * 100).toFixed(2) : null,
      byStatus: shiftAssignments,
    },
    visitors: {
      totalLogs: visitorTotal,
    },
    emergencyAlerts: {
      total: sumBy(emergencyGroups || []),
      active: countStatus(emergencyGroups || [], [EmergencyAlertStatus.ACTIVE, EmergencyAlertStatus.ACKNOWLEDGED, EmergencyAlertStatus.RESPONDING]),
      byTypeAndStatus: emergencyGroups,
    },
  };
  }, snapshotOptions);
}

export async function getAssetsReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const cutoff = filters.cutoffDate;
  const in30Days = new Date(cutoff.getTime() + 30 * 24 * 60 * 60 * 1000);
  const in60Days = new Date(cutoff.getTime() + 60 * 24 * 60 * 60 * 1000);

  const assetWhere: Prisma.AssetWhereInput = {
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
    ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
    ...(filters.status && Object.values(AssetStatus).includes(filters.status as AssetStatus)
      ? { status: filters.status as AssetStatus }
      : {}),
  };

  const skip = (filters.page - 1) * filters.limit;

  const totalAssets = await tx.asset.count({ where: assetWhere });
  const activeAssets = await tx.asset.count({ where: { ...assetWhere, status: { not: AssetStatus.RETIRED } } });
  const byCategory = await tx.asset.groupBy({ by: ['category'], where: assetWhere, _count: { id: true } });
  const byStatus = await tx.asset.groupBy({ by: ['status'], where: assetWhere, _count: { id: true } });
  const pmDueCount = await tx.preventiveMaintenancePlan.count({
    where: { status: MaintenancePlanStatus.ACTIVE, nextRunAt: { lte: in30Days } },
  });
  const pmOverdueRuns = await tx.preventiveMaintenanceRun.count({
    where: {
      status: { in: [MaintenanceRunStatus.SCHEDULED, MaintenanceRunStatus.PENDING] },
      scheduledFor: { lt: cutoff },
    },
  });
  const expiringContracts = await tx.contract.findMany({
    where: {
      status: ContractStatus.ACTIVE,
      endDate: { lte: in60Days },
      ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
    },
    select: {
      id: true,
      contractNumber: true,
      name: true,
      endDate: true,
      contractValue: true,
      vendor: { select: { id: true, vendorCode: true, legalName: true } },
    },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  const items = await tx.asset.findMany({
    where: assetWhere,
    skip,
    take: filters.limit,
    orderBy: [{ id: 'desc' }],
    select: {
      id: true,
      assetCode: true,
      name: true,
      category: true,
      criticality: true,
      status: true,
      locationType: true,
      roomId: true,
      warrantyExpiresAt: true,
      vendor: { select: { legalName: true } },
      _count: { select: { workOrders: true, maintenanceRuns: true } },
    },
  });

  return {
    reportType: 'assets',
    snapshotAt: snapshotAt.toISOString(),
    appliedFilters: serializeAppliedFilters(filters),
    summary: {
      totalAssets,
      activeAssets,
      pmDueWithin30Days: pmDueCount,
      pmOverdueRuns,
      expiringContractsWithin60Days: (expiringContracts || []).length,
    },
    byCategory: (byCategory || []).map((r: any) => ({ category: r.category, count: r._count?.id || 0 })),
    byStatus: (byStatus || []).map((r: any) => ({ status: r.status, count: r._count?.id || 0 })),
    expiringContracts: (expiringContracts || []).map((c: any) => ({
      id: c.id,
      contractNumber: c.contractNumber,
      name: c.name,
      vendorName: c.vendor?.legalName ?? null,
      endDate: new Date(c.endDate).toISOString(),
      contractValue: new Prisma.Decimal(c.contractValue || 0).toFixed(2),
    })),
    items: (items || []).map((a: any) => ({
      id: a.id,
      assetCode: a.assetCode,
      name: a.name,
      category: a.category,
      criticality: a.criticality,
      status: a.status,
      locationType: a.locationType,
      vendorName: a.vendor?.legalName ?? null,
      workOrderCount: a._count?.workOrders ?? 0,
      maintenanceRunCount: a._count?.maintenanceRuns ?? 0,
      warrantyExpiresAt: a.warrantyExpiresAt ? new Date(a.warrantyExpiresAt).toISOString() : null,
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: totalAssets,
      totalPages: Math.ceil(totalAssets / filters.limit) || 1,
    },
  };
  }, snapshotOptions);
}

export async function getInventoryReport(
  filters: ParsedReportFilters,
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const dateWhere = buildDateWhere(filters);
  const itemWhere: Prisma.InventoryItemWhereInput = {
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.vendorId ? { preferredVendorId: filters.vendorId } : {}),
  };

  const skip = (filters.page - 1) * filters.limit;

  const allItemsForCount = await tx.inventoryItem.findMany({
    where: itemWhere,
    select: { id: true, status: true, quantityOnHand: true, minimumStock: true },
  });
  const stockTxGroups = await tx.stockTransaction.groupBy({
    by: ['transactionType'],
    where: {
      ...(dateWhere ? { createdAt: dateWhere } : {}),
      ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
    },
    _count: { id: true },
    _sum: { quantity: true },
  });
  const pageItems = await tx.inventoryItem.findMany({
    where: itemWhere,
    skip,
    take: filters.limit,
    orderBy: [{ sku: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      sku: true,
      name: true,
      category: true,
      unit: true,
      quantityOnHand: true,
      minimumStock: true,
      storageLocation: true,
      status: true,
      preferredVendor: { select: { legalName: true } },
    },
  });

  let activeCount = 0;
  let lowStockCount = 0;
  let negativeStockCount = 0;
  for (const row of allItemsForCount || []) {
    const qty = new Prisma.Decimal(row.quantityOnHand || 0);
    const min = new Prisma.Decimal(row.minimumStock || 0);
    if (row.status === 'ACTIVE') activeCount += 1;
    if (qty.lt(0)) negativeStockCount += 1;
    if (row.status === 'ACTIVE' && qty.lte(min)) lowStockCount += 1;
  }

  return {
    reportType: 'inventory',
    snapshotAt: snapshotAt.toISOString(),
    appliedFilters: serializeAppliedFilters(filters),
    valuation: {
      available: false,
      reason: 'Schema InventoryItem/StockTransaction hiện chưa lưu đơn giá vốn (unitCost). Hệ thống không tự suy luận giá trị tồn kho.',
    },
    summary: {
      totalItems: (allItemsForCount || []).length,
      activeItems: activeCount,
      lowStockItems: lowStockCount,
      negativeStockItems: negativeStockCount,
    },
    stockMovements: (stockTxGroups || []).map((g: any) => ({
      transactionType: g.transactionType,
      transactionCount: g._count?.id || 0,
      totalQuantity: new Prisma.Decimal(g._sum?.quantity || 0).toFixed(3),
    })),
    items: (pageItems || []).map((i: any) => {
      const qty = new Prisma.Decimal(i.quantityOnHand || 0);
      const min = new Prisma.Decimal(i.minimumStock || 0);
      return {
        id: i.id,
        sku: i.sku,
        name: i.name,
        category: i.category,
        unit: i.unit,
        quantityOnHand: qty.toFixed(3),
        minimumStock: min.toFixed(3),
        isLowStock: i.status === 'ACTIVE' && qty.lte(min),
        storageLocation: i.storageLocation,
        status: i.status,
        preferredVendorName: i.preferredVendor?.legalName ?? null,
      };
    }),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: (allItemsForCount || []).length,
      totalPages: Math.ceil((allItemsForCount || []).length / filters.limit) || 1,
    },
  };
  }, snapshotOptions);
}

export async function getSecurityReport(
  filters: ParsedReportFilters,
  user: Express.Request['user'],
  prisma: any = defaultPrisma,
  snapshotOptions?: WithReportSnapshotOptions
) {
  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
  const dateWhere = buildDateWhere(filters);
  const canViewSensitive = Boolean(user && hasRequestPermission(user, 'security_logs.view_sensitive'));
  const canViewVisitorContact = Boolean(user && hasRequestPermission(user, 'visitors.view_contact'));

  const secLogWhere: Prisma.SecurityLogWhereInput = {
    ...(dateWhere ? { occurredAt: dateWhere } : {}),
    ...(canViewSensitive ? {} : { isSensitive: false }),
  };

  const visitorWhere: Prisma.VisitorLogWhereInput = {
    ...(dateWhere ? { createdAt: dateWhere } : {}),
    ...(filters.roomId ? { hostRoomId: filters.roomId } : {}),
  };

  const emergencyWhere: Prisma.EmergencyAlertWhereInput = {
    ...(dateWhere ? { createdAt: dateWhere } : {}),
    ...(filters.roomId ? { roomId: filters.roomId } : {}),
  };

  const skip = (filters.page - 1) * filters.limit;

  const secByEvent = await tx.securityLog.groupBy({ by: ['eventType'], where: secLogWhere, _count: { id: true } });
  const secBySeverity = await tx.securityLog.groupBy({ by: ['severity'], where: secLogWhere, _count: { id: true } });
  const secTotal = await tx.securityLog.count({ where: secLogWhere });
  const secItems = await tx.securityLog.findMany({
    where: secLogWhere,
    skip,
    take: filters.limit,
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      logNumber: true,
      eventType: true,
      severity: true,
      occurredAt: true,
      location: true,
      isSensitive: true,
      recordedBy: { select: { fullName: true } },
    },
  });
  const visitorByStatus = await tx.visitorLog.groupBy({ by: ['status'], where: visitorWhere, _count: { id: true } });
  const emergencyRows = await tx.emergencyAlert.findMany({
    where: emergencyWhere,
    select: { type: true, status: true, createdAt: true, acknowledgedAt: true, resolvedAt: true },
  });
  const recentVisitors = await tx.visitorLog.findMany({
    where: visitorWhere,
    take: 20,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      visitorCode: true,
      fullName: true,
      phone: true,
      status: true,
      hostRoom: { select: { roomNumber: true } },
      checkedInAt: true,
      checkedOutAt: true,
    },
  });

  let ackMsSum = 0;
  let ackCount = 0;
  let resMsSum = 0;
  let resCount = 0;
  let sosCount = 0;
  let fireCount = 0;
  for (const a of emergencyRows || []) {
    if (a.type === 'SOS') sosCount += 1;
    else fireCount += 1;
    const cMs = new Date(a.createdAt).getTime();
    if (a.acknowledgedAt) {
      ackMsSum += Math.max(0, new Date(a.acknowledgedAt).getTime() - cMs);
      ackCount += 1;
    }
    if (a.resolvedAt) {
      resMsSum += Math.max(0, new Date(a.resolvedAt).getTime() - cMs);
      resCount += 1;
    }
  }

  return {
    reportType: 'security',
    snapshotAt: snapshotAt.toISOString(),
    appliedFilters: serializeAppliedFilters(filters),
    sensitiveLogsIncluded: canViewSensitive,
    summary: {
      securityLogCount: secTotal,
      visitorCount: (visitorByStatus || []).reduce((acc: number, r: any) => acc + (r._count?.id || 0), 0),
      emergencyTotal: (emergencyRows || []).length,
      sosCount,
      fireAlarmCount: fireCount,
      avgAcknowledgeMinutes: ackCount > 0 ? Math.round((ackMsSum / ackCount / 60000) * 100) / 100 : null,
      avgResolveMinutes: resCount > 0 ? Math.round((resMsSum / resCount / 60000) * 100) / 100 : null,
    },
    securityLogsByEventType: (secByEvent || []).map((r: any) => ({ eventType: r.eventType, count: r._count?.id || 0 })),
    securityLogsBySeverity: (secBySeverity || []).map((r: any) => ({ severity: r.severity, count: r._count?.id || 0 })),
    visitorsByStatus: (visitorByStatus || []).map((r: any) => ({ status: r.status, count: r._count?.id || 0 })),
    recentVisitors: (recentVisitors || []).map((v: any) => ({
      id: v.id,
      visitorCode: v.visitorCode,
      fullName: v.fullName,
      ...(canViewVisitorContact ? { phone: v.phone } : {}),
      status: v.status,
      roomNumber: v.hostRoom?.roomNumber ?? null,
      checkedInAt: v.checkedInAt ? new Date(v.checkedInAt).toISOString() : null,
      checkedOutAt: v.checkedOutAt ? new Date(v.checkedOutAt).toISOString() : null,
    })),
    items: (secItems || []).map((l: any) => ({
      id: l.id,
      logNumber: l.logNumber,
      eventType: l.eventType,
      severity: l.severity,
      occurredAt: new Date(l.occurredAt).toISOString(),
      location: l.location,
      isSensitive: l.isSensitive,
      recordedByName: l.recordedBy?.fullName ?? null,
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: secTotal,
      totalPages: Math.ceil(secTotal / filters.limit) || 1,
    },
  };
  }, snapshotOptions);
}
