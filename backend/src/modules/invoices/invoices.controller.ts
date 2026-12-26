// =========================================================================
// PHÂN HỆ QUẢN LÝ HÓA ĐƠN & THANH TOÁN VIETQR (INVOICES & VIETQR MODULE)
// Phụ trách: Hiếu
// Chức năng: Router khai báo endpoints hóa đơn & VietQR; nghiệp vụ tách về handlers/
// An toàn bảo mật: Permission RBAC, Room Isolation, Anti-IDOR, Decimal Precision, Anti-Duplicate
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
  getMyInvoiceHandler,
  getInvoiceVietQrHandler,
} from './handlers/invoices-read.handlers';
import {
  createInvoiceHandler,
  updateInvoicePaymentHandler,
} from './handlers/invoices-write.handlers';

const router = Router();

// BẮT BUỘC: Toàn bộ API của phân hệ Hóa đơn & VietQR đều yêu cầu xác thực người dùng
router.use(extractUser);
router.use(requireAuth);
router.use(invoicesRateLimiter);

router.get('/', requireAnyPermissions('invoices.view', 'invoices.view_all'), listInvoicesHandler);
router.post('/', requirePermissions('invoices.create'), createInvoiceHandler);
router.get('/my-invoice', requireAnyPermissions('invoices.view', 'invoices.view_all'), getMyInvoiceHandler);
router.get('/:id/vietqr', requireAnyPermissions('invoices.view', 'invoices.view_all'), getInvoiceVietQrHandler);
router.put('/:id/status', requirePermissions('invoices.reconcile'), updateInvoicePaymentHandler);

export default router;
