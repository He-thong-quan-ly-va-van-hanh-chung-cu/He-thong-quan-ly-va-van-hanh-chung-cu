// =========================================================================
// DỊCH VỤ XUẤT BÁO CÁO CSV / XLSX CÓ KIỂM SOÁT, AUDIT & JOB BẤT ĐỒNG BỘ
// Prompt 9/10:
//   - Kiểm tra quyền domain chi tiết cho từng reportType
//   - Batched load có giới hạn trần MAX_EXPORT_ROWS = 10.000
//   - Ghi AuditLog bắt buộc (REPORT_EXPORTED / REPORT_EXPORT_JOB_CREATED / REPORT_EXPORT_DOWNLOADED)
//   - TUYỆT ĐỐI không lưu payload file/dữ liệu nhạy cảm vào AuditLog hay public folder
//   - Tải lại file từ ReportExportJob bắt buộc kiểm tra lại quyền HIỆN TẠI, owner và expiry
// =========================================================================

import crypto from 'crypto';
import zlib from 'zlib';
import { AuditSeverity, ReportExportJobStatus, Role } from '@prisma/client';
import defaultPrisma from '../../database/prisma';
import { hasRequestPermission } from '../../common/middleware/auth';
import { writeAuditLogSafe } from '../audit/audit.service';
import { buildSafeCsvBuffer, ExportColumn, ExportMetadata } from './export-csv';
import { buildSafeXlsxBuffer } from './export-xlsx';
import { ParsedReportFilters, ReportType, serializeAppliedFilters } from './reports.validator';
import { getDebtAgingReport, getFinancialReport } from './reports.financial.service';
import { withReportSnapshotTx } from './reports.snapshot.util';
import {
  getAssetsReport,
  getInventoryReport,
  getOperationsReport,
  getSecurityReport,
  getTicketsReport,
} from './reports.operations.service';

export type ExportFormat = 'csv' | 'xlsx';

export const EXPORT_PERMISSION_MAP: Record<ReportType, string[]> = {
  financial: ['reports.financial.view', 'reports.financial.export'],
  'debt-aging': ['reports.financial.view', 'reports.financial.export'],
  tickets: ['reports.operations.view', 'reports.operations.export'],
  operations: ['reports.operations.view', 'reports.operations.export'],
  assets: ['reports.operations.view', 'reports.operations.export'],
  inventory: ['reports.operations.view', 'reports.operations.export'],
  security: ['reports.security.view', 'reports.security.export'],
};

export const MAX_EXPORT_ROWS = 10_000;
export const SYNC_EXPORT_THRESHOLD = 2_000;
const EXPORT_JOB_TTL_MS = 24 * 60 * 60 * 1000;

export function hasExportPermission(user: Express.Request['user'], reportType: ReportType): boolean {
  if (!user || user.role === Role.RESIDENT) return false;
  const required = EXPORT_PERMISSION_MAP[reportType];
  if (!required) return false;
  return required.every((perm) => hasRequestPermission(user, perm));
}

function buildSafeFileName(reportType: ReportType, format: ExportFormat, snapshotAt: Date): string {
  const stamp = snapshotAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeType = reportType.replace(/[^a-z0-9-]/g, '');
  return `report-${safeType}-${stamp}.${format}`;
}

function getContentType(format: ExportFormat): string {
  return format === 'xlsx'
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'text/csv; charset=utf-8';
}

export interface ExportDataset {
  columns: ExportColumn[];
  rows: Array<Record<string, unknown>>;
  timezone: string;
  truncated: boolean;
  snapshotAt: Date;
}

/**
 * Thu thập dữ liệu export theo batch (cursor/page <= 100) bên trong 1 PostgreSQL REPEATABLE READ transaction.
 * Mọi batch và truy vấn tổng hợp dùng chung 1 MVCC snapshot & snapshotAt duy nhất.
 */
export async function loadReportExportDataset(
  reportType: ReportType,
  filters: ParsedReportFilters,
  user: Express.Request['user'],
  prisma: any = defaultPrisma,
  maxRows = MAX_EXPORT_ROWS
): Promise<ExportDataset> {
  const effectiveMax = Math.max(1, Math.min(MAX_EXPORT_ROWS, maxRows));

  return withReportSnapshotTx(prisma, async ({ tx, snapshotAt }) => {
    if (reportType === 'financial') {
      const fin = await getFinancialReport(filters, tx, { existingSnapshotAt: snapshotAt });
      const rows: Array<Record<string, unknown>> = fin.monthlySeries.map((m: any) => ({
        month: m.month,
        invoiceCount: m.invoiceCount,
        totalReceivable: m.totalReceivable,
        grossCashCollected: m.grossCashCollected,
        postedReversals: m.postedReversals,
        netCashCollected: m.netCashCollected,
        paidExpense: m.paidExpense,
        committedExpense: m.committedExpense,
        netCashflow: m.netCashflow,
      }));
      return {
        columns: [
          { key: 'month', label: 'Kỳ (YYYY-MM)' },
          { key: 'invoiceCount', label: 'Số hóa đơn ISSUED', isNumeric: true },
          { key: 'totalReceivable', label: 'Tổng phải thu (VND)', isNumeric: true },
          { key: 'grossCashCollected', label: 'Thu gộp (VND)', isNumeric: true },
          { key: 'postedReversals', label: 'Đảo giao dịch POSTED (VND)', isNumeric: true },
          { key: 'netCashCollected', label: 'Thực thu ròng (VND)', isNumeric: true },
          { key: 'paidExpense', label: 'Đã chi (VND)', isNumeric: true },
          { key: 'committedExpense', label: 'Cam kết chi (VND)', isNumeric: true },
          { key: 'netCashflow', label: 'Dòng tiền ròng (VND)', isNumeric: true },
        ],
        rows: rows.slice(0, effectiveMax),
        timezone: fin.timezone,
        truncated: rows.length > effectiveMax,
        snapshotAt,
      };
    }

    if (reportType === 'operations') {
      const ops = await getOperationsReport(filters, tx, { existingSnapshotAt: snapshotAt });
      const rows: Array<Record<string, unknown>> = [
        { metric: 'Ticket tổng tạo', value: ops.tickets.totalCreated, note: 'Tất cả trạng thái' },
        { metric: 'Ticket hoàn thành', value: ops.tickets.completedCount, note: 'COMPLETED + CLOSED' },
        { metric: 'Ticket đã hủy', value: ops.tickets.cancelledCount, note: 'Không tính vào hoàn thành' },
        { metric: 'Ticket SLA đạt (%)', value: ops.tickets.slaCompliancePercent ?? 'N/A', note: `Đã đánh giá: ${ops.tickets.slaEvaluatedCount}, thiếu timestamp: ${ops.tickets.slaSkippedNoTimestampCount}` },
        { metric: 'WorkOrder hoàn thành', value: `${ops.workOrders.completed}/${ops.workOrders.total}`, note: ops.workOrders.completionPercent ? `${ops.workOrders.completionPercent}%` : 'N/A' },
        { metric: 'PM tuân thủ', value: `${ops.preventiveMaintenance.completed}/${ops.preventiveMaintenance.total}`, note: ops.preventiveMaintenance.compliancePercent ? `${ops.preventiveMaintenance.compliancePercent}%` : 'N/A' },
        { metric: 'Checklist hoàn tất', value: `${ops.checklists.completed}/${ops.checklists.total}`, note: ops.checklists.completionPercent ? `${ops.checklists.completionPercent}%` : 'N/A' },
        { metric: 'Bao phủ ca trực', value: `${ops.shifts.coveredAssignments}/${ops.shifts.totalAssignments}`, note: ops.shifts.coveragePercent ? `${ops.shifts.coveragePercent}%` : 'N/A' },
        { metric: 'Lượt khách ra/vào', value: ops.visitors.totalLogs, note: '' },
        { metric: 'Cảnh báo khẩn cấp', value: ops.emergencyAlerts.total, note: `Đang mở: ${ops.emergencyAlerts.active}` },
      ];
      return {
        columns: [
          { key: 'metric', label: 'Chỉ số vận hành' },
          { key: 'value', label: 'Giá trị' },
          { key: 'note', label: 'Ghi chú' },
        ],
        rows,
        timezone: 'Asia/Ho_Chi_Minh',
        truncated: false,
        snapshotAt,
      };
    }

    // Paginated batch loaders for debt-aging, tickets, assets, inventory, security
    const collectBatched = async (
      fetchPage: (page: number, limit: number) => Promise<{ items: any[]; pagination: { totalPages: number }; timezone?: string }>
    ) => {
      const collected: any[] = [];
      let page = 1;
      let totalPages = 1;
      let timezone = 'Asia/Ho_Chi_Minh';
      let truncated = false;
      while (page <= totalPages) {
        const res = await fetchPage(page, 100);
        if (res.timezone) timezone = res.timezone;
        totalPages = res.pagination?.totalPages || 1;
        for (const item of res.items || []) {
          if (collected.length >= effectiveMax) {
            truncated = true;
            break;
          }
          collected.push(item);
        }
        if (truncated) break;
        page += 1;
      }
      return { collected, timezone, truncated };
    };

    if (reportType === 'debt-aging') {
      const { collected, timezone, truncated } = await collectBatched((p, l) =>
        getDebtAgingReport({ ...filters, page: p, limit: l }, user, tx, { existingSnapshotAt: snapshotAt })
      );
      const includeContact = Boolean(user && hasRequestPermission(user, 'residents.view_contact'));
      return {
        columns: [
          { key: 'invoiceId', label: 'Mã HĐ', isNumeric: true },
          { key: 'roomNumber', label: 'Căn hộ' },
          { key: 'month', label: 'Kỳ' },
          { key: 'dueDate', label: 'Hạn thanh toán' },
          { key: 'overdueDays', label: 'Ngày quá hạn', isNumeric: true },
          { key: 'bucket', label: 'Nhóm tuổi nợ' },
          { key: 'totalAmount', label: 'Tổng tiền (VND)', isNumeric: true },
          { key: 'netPaidAtCutoff', label: 'Thực thu tại cutoff (VND)', isNumeric: true },
          { key: 'outstandingAtCutoff', label: 'Còn nợ tại cutoff (VND)', isNumeric: true },
          { key: 'residentName', label: 'Cư dân' },
          ...(includeContact ? [{ key: 'residentPhone', label: 'SĐT' }] : []),
        ],
        rows: collected.map((i) => ({
          ...i,
          residentName: i.resident?.fullName ?? '',
          residentPhone: i.resident?.phone ?? '',
        })),
        timezone,
        truncated,
        snapshotAt,
      };
    }

    if (reportType === 'tickets') {
      const { collected, timezone, truncated } = await collectBatched((p, l) =>
        getTicketsReport({ ...filters, page: p, limit: l }, tx, { existingSnapshotAt: snapshotAt })
      );
      return {
        columns: [
          { key: 'id', label: 'Mã phiếu', isNumeric: true },
          { key: 'title', label: 'Tiêu đề' },
          { key: 'category', label: 'Hạng mục' },
          { key: 'ticketType', label: 'Loại phiếu' },
          { key: 'priority', label: 'Mức ưu tiên' },
          { key: 'status', label: 'Trạng thái' },
          { key: 'roomNumber', label: 'Căn hộ' },
          { key: 'technicianName', label: 'Kỹ thuật phụ trách' },
          { key: 'slaDueAt', label: 'Hạn SLA' },
          { key: 'completedAt', label: 'Hoàn tất lúc' },
          { key: 'createdAt', label: 'Tạo lúc' },
        ],
        rows: collected,
        timezone,
        truncated,
        snapshotAt,
      };
    }

    if (reportType === 'assets') {
      const { collected, timezone, truncated } = await collectBatched((p, l) =>
        getAssetsReport({ ...filters, page: p, limit: l }, tx, { existingSnapshotAt: snapshotAt })
      );
      return {
        columns: [
          { key: 'assetCode', label: 'Mã tài sản' },
          { key: 'name', label: 'Tên tài sản' },
          { key: 'category', label: 'Nhóm' },
          { key: 'criticality', label: 'Mức độ quan trọng' },
          { key: 'status', label: 'Trạng thái' },
          { key: 'locationType', label: 'Vị trí' },
          { key: 'vendorName', label: 'Nhà cung cấp' },
          { key: 'workOrderCount', label: 'Số WorkOrder', isNumeric: true },
          { key: 'maintenanceRunCount', label: 'Số đợt PM', isNumeric: true },
        ],
        rows: collected,
        timezone,
        truncated,
        snapshotAt,
      };
    }

    if (reportType === 'inventory') {
      const { collected, timezone, truncated } = await collectBatched((p, l) =>
        getInventoryReport({ ...filters, page: p, limit: l }, tx, { existingSnapshotAt: snapshotAt })
      );
      return {
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Tên vật tư' },
          { key: 'category', label: 'Nhóm' },
          { key: 'unit', label: 'Đơn vị' },
          { key: 'quantityOnHand', label: 'Tồn kho', isNumeric: true },
          { key: 'minimumStock', label: 'Tồn tối thiểu', isNumeric: true },
          { key: 'isLowStock', label: 'Dưới định mức' },
          { key: 'storageLocation', label: 'Vị trí kho' },
          { key: 'status', label: 'Trạng thái' },
        ],
        rows: collected,
        timezone,
        truncated,
        snapshotAt,
      };
    }

    // security
    const { collected, timezone, truncated } = await collectBatched((p, l) =>
      getSecurityReport({ ...filters, page: p, limit: l }, user, tx, { existingSnapshotAt: snapshotAt })
    );
    return {
      columns: [
        { key: 'logNumber', label: 'Mã nhật ký' },
        { key: 'eventType', label: 'Loại sự kiện' },
        { key: 'severity', label: 'Mức độ' },
        { key: 'occurredAt', label: 'Thời điểm' },
        { key: 'location', label: 'Vị trí' },
        { key: 'isSensitive', label: 'Nhạy cảm' },
        { key: 'recordedByName', label: 'Người ghi nhận' },
      ],
      rows: collected,
      timezone,
      truncated,
      snapshotAt,
    };
  });
}

async function estimateReportRowCount(
  reportType: ReportType,
  filters: ParsedReportFilters,
  prisma: any
): Promise<number> {
  try {
    if (reportType === 'financial' || reportType === 'operations') return 20;
    if (reportType === 'debt-aging' && typeof prisma.invoice?.count === 'function') {
      return await prisma.invoice.count({
        where: {
          workflowStatus: 'ISSUED',
          ...(filters.roomId ? { roomId: filters.roomId } : {}),
        },
      });
    }
    if (reportType === 'tickets' && typeof prisma.ticket?.count === 'function') {
      return await prisma.ticket.count({
        where: filters.roomId ? { roomId: filters.roomId } : {},
      });
    }
    if (reportType === 'assets' && typeof prisma.asset?.count === 'function') {
      return await prisma.asset.count({});
    }
    if (reportType === 'inventory' && typeof prisma.inventoryItem?.count === 'function') {
      return await prisma.inventoryItem.count({});
    }
    if (reportType === 'security' && typeof prisma.securityLog?.count === 'function') {
      return await prisma.securityLog.count({});
    }
  } catch {
    return 0;
  }
  return 0;
}

export async function generateExportFile(opts: {
  reportType: ReportType;
  format: ExportFormat;
  filters: ParsedReportFilters;
  user: Express.Request['user'];
  auditCtx: Record<string, any>;
  prismaClient?: any;
  mode?: 'sync' | 'async';
  syncThreshold?: number;
}) {
  const prisma = opts.prismaClient ?? defaultPrisma;
  const requestedAt = new Date();
  const appliedFilters = serializeAppliedFilters(opts.filters);
  const threshold = opts.syncThreshold ?? SYNC_EXPORT_THRESHOLD;

  const estimatedRows =
    opts.mode === 'async' ? threshold + 1 : await estimateReportRowCount(opts.reportType, opts.filters, prisma);
  const shouldEnqueueAsync = opts.mode === 'async' || estimatedRows > threshold;

  // Real async export: create ONLY a PENDING job row (NO sync dataset load or buffer build!)
  // NOTE: `createdAt` = request time; `snapshotAt` column is updated atomically by worker on COMPLETED
  // to the actual REPEATABLE READ capture timestamp (API returns snapshotAt: null until COMPLETED).
  if (shouldEnqueueAsync && typeof prisma.reportExportJob?.create === 'function') {
    const jobCode = `EXP-${requestedAt.getUTCFullYear()}${String(requestedAt.getUTCMonth() + 1).padStart(2, '0')}${String(requestedAt.getUTCDate()).padStart(2, '0')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(requestedAt.getTime() + EXPORT_JOB_TTL_MS);
    const fileName = buildSafeFileName(opts.reportType, opts.format, requestedAt);
    const contentType = getContentType(opts.format);

    const job = await prisma.reportExportJob.create({
      data: {
        jobCode,
        reportType: opts.reportType,
        format: opts.format,
        filters: appliedFilters,
        status: ReportExportJobStatus.PENDING,
        rowCount: 0,
        fileName,
        contentType,
        payloadBytes: null,
        attemptCount: 0,
        maxAttempts: 3,
        snapshotAt: requestedAt,
        requestedById: opts.user!.id,
        expiresAt,
      },
      select: {
        id: true,
        jobCode: true,
        reportType: true,
        format: true,
        status: true,
        rowCount: true,
        fileName: true,
        expiresAt: true,
        snapshotAt: true,
        createdAt: true,
      },
    });

    await writeAuditLogSafe({
      ...opts.auditCtx,
      action: 'REPORT_EXPORT_JOB_CREATED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.INFO,
      afterData: {
        jobCode,
        reportType: opts.reportType,
        exportedFormat: opts.format,
        status: ReportExportJobStatus.PENDING,
        estimatedRows,
        filters: appliedFilters,
        requestedAt: requestedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      isAsyncJob: true as const,
      job: {
        ...job,
        snapshotAt: null,
        requestedAt: job.createdAt,
      },
      truncated: false,
    };
  }

  const dataset = await loadReportExportDataset(opts.reportType, opts.filters, opts.user, prisma);
  const capturedSnapshotAt = dataset.snapshotAt;
  const metadata: ExportMetadata = {
    reportType: opts.reportType,
    snapshotAt: capturedSnapshotAt.toISOString(),
    timezone: dataset.timezone,
    filters: appliedFilters,
    rowCount: dataset.rows.length,
  };

  const buffer =
    opts.format === 'xlsx'
      ? buildSafeXlsxBuffer({ columns: dataset.columns, rows: dataset.rows, metadata })
      : buildSafeCsvBuffer({ columns: dataset.columns, rows: dataset.rows, metadata });
  const fileName = buildSafeFileName(opts.reportType, opts.format, capturedSnapshotAt);
  const contentType = getContentType(opts.format);

  await writeAuditLogSafe({
    ...opts.auditCtx,
    action: 'REPORT_EXPORTED',
    entityType: 'ReportExport',
    severity: AuditSeverity.INFO,
    afterData: {
      reportType: opts.reportType,
      exportedFormat: opts.format,
      exportedRowCount: dataset.rows.length,
      truncated: dataset.truncated,
      filters: appliedFilters,
      requestedAt: requestedAt.toISOString(),
      snapshotAt: capturedSnapshotAt.toISOString(),
    },
  });

  return {
    isAsyncJob: false as const,
    fileName,
    contentType,
    buffer,
    rowCount: dataset.rows.length,
    snapshotAt: capturedSnapshotAt.toISOString(),
    truncated: dataset.truncated,
  };
}
