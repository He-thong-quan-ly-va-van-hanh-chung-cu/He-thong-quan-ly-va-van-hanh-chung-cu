// =========================================================================
// CONTROLLER GIÁM SÁT & PHÊ DUYỆT VƯỢT NGƯỠNG BQT (PROMPT 9/10)
// Mounted at: /api/bqt
//   - BQT là vai trò giám sát & phê duyệt, KHÔNG phải ADMIN thứ hai
//   - Dùng chung expense-approval.service.ts (không tạo approval workflow thứ hai)
// =========================================================================

import { Request, Response, Router } from 'express';
import { Role } from '@prisma/client';
import prisma from '../../database/prisma';
import {
  extractUser,
  requireAnyPermissions,
  requireAuth,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter, sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { parsePositiveInt } from '../../common/utils/validation';
import { buildAuditContextFromRequest } from '../audit/audit.service';
import { approveExpenseVoucher, rejectExpenseVoucher } from '../finance/expense-approval.service';
import {
  getBqtAuditSummary,
  getBqtExpenseApprovalQueue,
  getBqtOversightDashboard,
} from './bqt.service';

const router = Router();
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

router.use((req: Request, res: Response, next) => {
  if (req.user?.role === Role.RESIDENT) {
    return res.status(403).json({
      success: false,
      data: null,
      message: 'Cư dân không được phép truy cập khu vực giám sát Ban Quản Trị.',
    });
  }
  return next();
});

// GET /api/bqt/dashboard
router.get(
  '/dashboard',
  requireAnyPermissions('finance.approve', 'reports.view'),
  async (req: Request, res: Response) => {
    try {
      const data = await getBqtOversightDashboard(req.query, req.user, prisma);
      return res.json({ success: true, data, message: 'Lấy tổng quan giám sát BQT thành công.' });
    } catch (err: any) {
      console.error('[BQT Dashboard Error]:', sanitizeForLog(err?.message));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải dashboard BQT.' });
    }
  }
);

// GET /api/bqt/approvals/expenses
router.get('/approvals/expenses', requirePermissions('expenses.view'), async (req: Request, res: Response) => {
  try {
    const data = await getBqtExpenseApprovalQueue(req.query, prisma);
    return res.json({ success: true, data, message: 'Lấy hàng đợi phiếu chi BQT thành công.' });
  } catch (err: any) {
    console.error('[BQT Approvals List Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải hàng đợi phê duyệt.' });
  }
});

// POST /api/bqt/approvals/expenses/:id/approve
router.post(
  '/approvals/expenses/:id/approve',
  requirePermissions('expenses.approve', 'finance.approve'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
      const allowOverBudget = req.body?.allowOverBudget === true;
      const allowUnbudgeted = req.body?.allowUnbudgeted === true;
      const overBudgetReason =
        typeof req.body?.overBudgetReason === 'string'
          ? req.body.overBudgetReason
          : typeof req.body?.reason === 'string'
            ? req.body.reason
            : null;
      const unbudgetedReason =
        typeof req.body?.unbudgetedReason === 'string'
          ? req.body.unbudgetedReason
          : typeof req.body?.reason === 'string'
            ? req.body.reason
            : null;

      const updated = await approveExpenseVoucher(
        id,
        req.user!,
        allowOverBudget,
        buildAuditContextFromRequest(req),
        prisma,
        overBudgetReason,
        allowUnbudgeted,
        unbudgetedReason
      );
      return res.json({ success: true, data: updated, message: 'BQT đã phê duyệt phiếu chi thành công.' });
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
      if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
      if (
        msg.startsWith('MAKER_CHECKER_VIOLATION:') ||
        msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:') ||
        msg.startsWith('BUDGET_OVERRIDE_FORBIDDEN:')
      ) {
        return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
      }
      if (
        msg.startsWith('INVALID_STATE:') ||
        msg.startsWith('PERIOD_LOCKED:') ||
        msg.startsWith('SCOPE_CHANGED:') ||
        msg.startsWith('BUDGET_EXCEEDED:') ||
        msg.startsWith('BUDGET_REQUIRED:')
      ) {
        return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
      }
      console.error('[BQT Approve Expense Error]:', sanitizeForLog(msg));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi phê duyệt phiếu chi.' });
    }
  }
);

// POST /api/bqt/approvals/expenses/:id/reject
router.post(
  '/approvals/expenses/:id/reject',
  requirePermissions('expenses.approve', 'finance.approve'),
  sensitiveActionRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const id = parsePositiveInt(req.params.id);
      if (!id) return res.status(400).json({ success: false, data: null, message: 'Mã phiếu chi không hợp lệ.' });
      const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';

      const updated = await rejectExpenseVoucher(
        id,
        req.user!,
        rejectionReason,
        buildAuditContextFromRequest(req),
        prisma
      );
      return res.json({ success: true, data: updated, message: 'BQT đã từ chối phiếu chi.' });
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.startsWith('BAD_INPUT:')) return res.status(400).json({ success: false, data: null, message: msg.slice(10).trim() });
      if (msg.startsWith('NOT_FOUND:')) return res.status(404).json({ success: false, data: null, message: msg.slice(10).trim() });
      if (msg.startsWith('MAKER_CHECKER_VIOLATION:') || msg.startsWith('THRESHOLD_APPROVAL_REQUIRED:')) {
        return res.status(403).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
      }
      if (msg.startsWith('INVALID_STATE:') || msg.startsWith('PERIOD_LOCKED:') || msg.startsWith('SCOPE_CHANGED:')) {
        return res.status(409).json({ success: false, data: null, message: msg.split(':').slice(1).join(':').trim() });
      }
      console.error('[BQT Reject Expense Error]:', sanitizeForLog(msg));
      return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi từ chối phiếu chi.' });
    }
  }
);

// GET /api/bqt/audit-summary
router.get('/audit-summary', requirePermissions('audit_logs.view'), async (req: Request, res: Response) => {
  try {
    const data = await getBqtAuditSummary(req.query, prisma);
    return res.json({ success: true, data, message: 'Lấy tóm tắt nhật ký kiểm toán cho BQT thành công.' });
  } catch (err: any) {
    console.error('[BQT Audit Summary Error]:', sanitizeForLog(err?.message));
    return res.status(500).json({ success: false, data: null, message: 'Lỗi máy chủ khi tải nhật ký kiểm toán.' });
  }
});

export default router;
