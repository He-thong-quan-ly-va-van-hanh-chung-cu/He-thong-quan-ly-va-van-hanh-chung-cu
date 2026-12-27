// =========================================================================
// CONTROLLER TRUNG TÂM BÁO CÁO (PROMPT 9/10)
// Mounted at: /api/reports
// Mọi endpoint đều yêu cầu xác thực, chặn RESIDENT (403), và kiểm tra quyền domain chi tiết.
// =========================================================================

import { Request, Response, Router } from 'express';
import { Role } from '@prisma/client';
import {
  extractUser,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { validateReportFilters } from './reports.validator';
import { getDebtAgingReport, getFinancialReport } from './reports.financial.service';
import {
  getAssetsReport,
  getInventoryReport,
  getOperationsReport,
  getSecurityReport,
  getTicketsReport,
} from './reports.operations.service';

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

function parseOr400(req: Request, res: Response) {
  const parsed = validateReportFilters(req.query);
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
  const filters = parseOr400(req, res);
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

export default router;
