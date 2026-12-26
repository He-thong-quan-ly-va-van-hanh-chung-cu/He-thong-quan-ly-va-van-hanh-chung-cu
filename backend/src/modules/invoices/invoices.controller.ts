// =========================================================================
// PHÂN HỆ QUẢN LÝ HÓA ĐƠN & THANH TOÁN VIETQR (INVOICES & VIETQR MODULE)
// Prompt 4/10: Workflow DRAFT -> PENDING_APPROVAL -> ISSUED -> VOIDED,
//              Batch monthly billing, InvoiceAdjustment & PaymentReversal.
// =========================================================================
import { Router } from 'express';
import {
  extractUser,
  requireAuth,
  requireAnyPermissions,
  requirePermissions,
} from '../../common/middleware/auth';
import { invoicesRateLimiter } from '../../common/middleware/rate-limit';
import {
  listInvoicesHandler,
  getInvoiceDetailHandler,
  getMyInvoiceHandler,
  getInvoiceVietQrHandler,
} from './handlers/invoices-read.handlers';
import {
  createInvoiceHandler,
  updateDraftInvoiceHandler,
  submitInvoiceForApprovalHandler,
  approveInvoiceHandler,
  voidInvoiceHandler,
  updateInvoicePaymentHandler,
} from './handlers/invoices-write.handlers';
import {
  previewBatchMonthlyInvoicesHandler,
  executeBatchMonthlyInvoicesHandler,
} from './handlers/invoices-batch.handlers';
import {
  createInvoiceAdjustmentHandler,
  approveInvoiceAdjustmentHandler,
  rejectInvoiceAdjustmentHandler,
} from './handlers/invoices-adjustments.handlers';
import {
  createPaymentReversalHandler,
  approvePaymentReversalHandler,
  rejectPaymentReversalHandler,
} from './handlers/payments-reversals.handlers';

const router = Router();

router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

router.get('/', requireAnyPermissions('invoices.view', 'invoices.view_all'), listInvoicesHandler);
router.post('/', requirePermissions('invoices.create'), createInvoiceHandler);
router.post('/batch-monthly/preview', requirePermissions('invoices.create'), previewBatchMonthlyInvoicesHandler);
router.post('/batch-monthly/execute', requirePermissions('invoices.create'), executeBatchMonthlyInvoicesHandler);
router.get('/my-invoice', requireAnyPermissions('invoices.view', 'invoices.view_all'), getMyInvoiceHandler);

router.get('/:id', requireAnyPermissions('invoices.view', 'invoices.view_all'), getInvoiceDetailHandler);
router.put('/:id', requirePermissions('invoices.update'), updateDraftInvoiceHandler);
router.post('/:id/submit', requireAnyPermissions('invoices.create', 'invoices.update'), submitInvoiceForApprovalHandler);
router.post('/:id/approve', requirePermissions('invoices.approve'), approveInvoiceHandler);
router.post('/:id/void', requirePermissions('invoices.void'), voidInvoiceHandler);

router.get('/:id/vietqr', requireAnyPermissions('invoices.view', 'invoices.view_all'), getInvoiceVietQrHandler);
router.put('/:id/status', requirePermissions('invoices.reconcile'), updateInvoicePaymentHandler);

router.post('/:id/adjustments', requirePermissions('invoices.adjust'), createInvoiceAdjustmentHandler);
router.post('/:id/adjustments/:adjId/approve', requirePermissions('invoices.adjust_approve'), approveInvoiceAdjustmentHandler);
router.post('/:id/adjustments/:adjId/reject', requirePermissions('invoices.adjust_approve'), rejectInvoiceAdjustmentHandler);

router.post('/:id/payments/:paymentId/reversals', requirePermissions('payments.reverse'), createPaymentReversalHandler);
router.post('/:id/payments/:paymentId/reversals/:revId/approve', requirePermissions('payment_reversals.approve'), approvePaymentReversalHandler);
router.post('/:id/payments/:paymentId/reversals/:revId/reject', requirePermissions('payment_reversals.approve'), rejectPaymentReversalHandler);

export default router;
