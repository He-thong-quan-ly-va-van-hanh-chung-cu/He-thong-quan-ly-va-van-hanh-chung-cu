// =========================================================================
// CONTROLLER TRUNG TÂM BÁO CÁO (PROMPT 9/10)
// Mounted at: /api/reports
// Mọi endpoint đều yêu cầu xác thực, chặn RESIDENT (403), và kiểm tra quyền domain chi tiết.
// =========================================================================

import zlib from 'zlib';
import { Request, Response, Router } from 'express';
import { AuditSeverity, ReportExportJobStatus, Role } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter, sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { buildAuditContextFromRequest, writeAuditLogSafe } from '../audit/audit.service';
import { ReportType, VALID_REPORT_TYPES, validateReportFilters } from './reports.validator';
import { getDebtAgingReport, getFinancialReport } from './reports.financial.service';
import {
  getAssetsReport,
  getInventoryReport,
  getOperationsReport,
  getSecurityReport,
  getTicketsReport,
} from './reports.operations.service';
import {
  ExportFormat,
  generateExportFile,
  hasExportPermission,
} from './reports.export.service';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

// Chặn tuyệt đối RESIDENT khỏi toàn bộ báo cáo nội bộ
router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không được phép truy cập báo cáo quản trị nội bộ.',
    });
  }
  return next();
});

function parseOr400(req: Request, res: Response, reportType?: ReportType) {
  const parsed = validateReportFilters(
    req.query,
    undefined,
    reportType ? { reportType } : undefined
  );
  if (!parsed.isValid) {
    res.status(400).json({
      success: false,
      data: null,
      message: parsed.errors.join(' '),
    });
    return null;
  }
  return parsed.data;
}

router.get('/financial', requirePermissions('reports.financial.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res, 'financial');
  if (!filters) return;
  try {
    const data = await getFinancialReport(filters);
    return res.json({ success: true, data, message: 'Lấy báo cáo tài chính thành công.' });
  } catch (err: any) {
    console.error('[Reports Financial Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo tài chính.' });
  }
});

router.get('/debt-aging', requirePermissions('reports.financial.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getDebtAgingReport(filters, req.user);
    return res.json({ success: true, data, message: 'Lấy báo cáo tuổi nợ thành công.' });
  } catch (err: any) {
    console.error('[Reports Debt Aging Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo tuổi nợ.' });
  }
});

router.get('/tickets', requirePermissions('reports.operations.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getTicketsReport(filters);
    return res.json({ success: true, data, message: 'Lấy báo cáo Ticket & SLA thành công.' });
  } catch (err: any) {
    console.error('[Reports Tickets Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo Ticket.' });
  }
});

router.get('/operations', requirePermissions('reports.operations.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getOperationsReport(filters);
    return res.json({ success: true, data, message: 'Lấy báo cáo vận hành tổng hợp thành công.' });
  } catch (err: any) {
    console.error('[Reports Operations Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo vận hành.' });
  }
});

router.get('/assets', requirePermissions('reports.operations.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getAssetsReport(filters);
    return res.json({ success: true, data, message: 'Lấy báo cáo tài sản & bảo trì thành công.' });
  } catch (err: any) {
    console.error('[Reports Assets Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo tài sản.' });
  }
});

router.get('/inventory', requirePermissions('reports.operations.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getInventoryReport(filters);
    return res.json({ success: true, data, message: 'Lấy báo cáo kho vật tư thành công.' });
  } catch (err: any) {
    console.error('[Reports Inventory Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo kho.' });
  }
});

router.get('/security', requirePermissions('reports.security.view'), async (req: Request, res: Response) => {
  const filters = parseOr400(req, res);
  if (!filters) return;
  try {
    const data = await getSecurityReport(filters, req.user);
    return res.json({ success: true, data, message: 'Lấy báo cáo an ninh thành công.' });
  } catch (err: any) {
    console.error('[Reports Security Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tổng hợp báo cáo an ninh.' });
  }
});

// =========================================================================
// CONTROLLED CSV & XLSX EXPORT + ASYNC JOB DOWNLOAD (PROMPT 9/10)
// =========================================================================

router.post('/export', sensitiveActionRateLimiter, async (req: Request, res: Response) => {
  const reportTypeRaw = String(req.body?.reportType || '').trim().toLowerCase();
  const formatRaw = String(req.body?.format || 'csv').trim().toLowerCase();
  const modeRaw = req.body?.mode === 'async' ? 'async' : 'sync';

  if (!VALID_REPORT_TYPES.has(reportTypeRaw)) {
    return res.status(400).json({ success: false, data: null, message: 'Loại báo cáo (reportType) không hợp lệ.' });
  }
  if (formatRaw !== 'csv' && formatRaw !== 'xlsx') {
    return res.status(400).json({ success: false, data: null, message: 'Định dạng xuất phải là csv hoặc xlsx.' });
  }

  const reportType = reportTypeRaw as ReportType;
  const format = formatRaw as ExportFormat;

  if (!hasExportPermission(req.user, reportType)) {
    return res.status(403).json({
      success: false,
      data: null,
      message: `Bạn không có đủ quyền xuất báo cáo [${reportType}].`,
    });
  }

  const parsed = validateReportFilters(req.body?.filters || {}, undefined, { reportType });
  if (!parsed.isValid) {
    return res.status(400).json({ success: false, data: null, message: parsed.errors.join(' ') });
  }

  try {
    const auditCtx = buildAuditContextFromRequest(req);
    const out = await generateExportFile({
      reportType,
      format,
      filters: parsed.data,
      user: req.user,
      auditCtx,
      mode: modeRaw,
    });

    if (out.isAsyncJob) {
      return res.status(202).json({
        success: true,
        data: { ...out.job, truncated: out.truncated },
        message: 'Đã tạo yêu cầu xuất báo cáo bất đồng bộ thành công.',
      });
    }

    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${out.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-Row-Count', String(out.rowCount));
    res.setHeader('X-Export-Truncated', out.truncated ? 'true' : 'false');
    return res.status(200).send(out.buffer);
  } catch (err: any) {
    console.error('[Reports Export Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi xuất báo cáo.' });
  }
});

router.get('/export/jobs', async (req: Request, res: Response) => {
  try {
    const isAdmin = req.user!.role === Role.ADMIN;
    const jobs = await prisma.reportExportJob.findMany({
      where: isAdmin ? {} : { requestedById: req.user!.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 30,
      select: {
        id: true,
        jobCode: true,
        reportType: true,
        format: true,
        status: true,
        rowCount: true,
        fileName: true,
        snapshotAt: true,
        expiresAt: true,
        createdAt: true,
        completedAt: true,
        errorMessage: true,
        requestedById: true,
      },
    });
    const normalizedJobs = jobs.map((job) => ({
      ...job,
      // Only expose snapshotAt once worker has actually captured the snapshot & completed the job
      snapshotAt: job.status === ReportExportJobStatus.COMPLETED ? job.snapshotAt : null,
      requestedAt: job.createdAt,
    }));
    return res.json({ success: true, data: normalizedJobs, message: 'Lấy danh sách tác vụ xuất báo cáo thành công.' });
  } catch (err: any) {
    console.error('[List Export Jobs Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải danh sách tác vụ xuất.' });
  }
});

router.get('/export/jobs/:jobCode', async (req: Request, res: Response) => {
  try {
    const jobCode = String(req.params.jobCode || '').trim();
    const job = await prisma.reportExportJob.findUnique({
      where: { jobCode },
      select: {
        id: true,
        jobCode: true,
        reportType: true,
        format: true,
        status: true,
        rowCount: true,
        fileName: true,
        snapshotAt: true,
        expiresAt: true,
        createdAt: true,
        completedAt: true,
        errorMessage: true,
        requestedById: true,
      },
    });
    if (!job) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tác vụ xuất báo cáo.' });
    }
    if (job.requestedById !== req.user!.id && req.user!.role !== Role.ADMIN) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền xem tác vụ xuất này.' });
    }
    return res.json({
      success: true,
      data: {
        ...job,
        snapshotAt: job.status === ReportExportJobStatus.COMPLETED ? job.snapshotAt : null,
        requestedAt: job.createdAt,
      },
      message: 'Lấy trạng thái tác vụ thành công.',
    });
  } catch (err: any) {
    console.error('[Get Export Job Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải tác vụ xuất.' });
  }
});

router.get('/export/jobs/:jobCode/download', sensitiveActionRateLimiter, async (req: Request, res: Response) => {
  try {
    const jobCode = String(req.params.jobCode || '').trim();
    const job = await prisma.reportExportJob.findUnique({ where: { jobCode } });
    if (!job) {
      return res.status(404).json({ success: false, data: null, message: 'Không tìm thấy tác vụ xuất báo cáo.' });
    }
    if (job.requestedById !== req.user!.id && req.user!.role !== Role.ADMIN) {
      return res.status(403).json({ success: false, data: null, message: 'Bạn không có quyền tải tệp xuất của người dùng khác.' });
    }
    // BẮT BUỘC kiểm tra lại quyền export HIỆN TẠI (trường hợp quyền đã bị thu hồi sau khi tạo job)
    if (!VALID_REPORT_TYPES.has(job.reportType) || !hasExportPermission(req.user, job.reportType as ReportType)) {
      return res.status(403).json({ success: false, data: null, message: 'Quyền xuất báo cáo này đã bị thu hồi hoặc không đủ.' });
    }
    if (job.expiresAt.getTime() <= Date.now() || job.status === ReportExportJobStatus.EXPIRED) {
      return res.status(410).json({ success: false, data: null, message: 'Tệp xuất báo cáo đã hết hạn tải xuống.' });
    }
    if (job.status !== ReportExportJobStatus.COMPLETED || !job.payloadBytes) {
      return res.status(409).json({ success: false, data: null, message: 'Tệp xuất báo cáo chưa sẵn sàng.' });
    }

    const rawBytes = zlib.gunzipSync(Buffer.from(job.payloadBytes));
    await writeAuditLogSafe({
      ...buildAuditContextFromRequest(req),
      action: 'REPORT_EXPORT_DOWNLOADED',
      entityType: 'ReportExportJob',
      entityId: job.id,
      severity: AuditSeverity.INFO,
      afterData: {
        jobCode: job.jobCode,
        reportType: job.reportType,
        exportedFormat: job.format,
        exportedRowCount: job.rowCount,
      },
    });

    res.setHeader('Content-Type', job.contentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${job.fileName || `${job.jobCode}.${job.format}`}"`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(rawBytes);
  } catch (err: any) {
    console.error('[Download Export Job Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải tệp xuất.' });
  }
});

export default router;
