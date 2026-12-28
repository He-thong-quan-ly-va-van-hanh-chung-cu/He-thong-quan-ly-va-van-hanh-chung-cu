// =========================================================================
// PHÂN HỆ HÒM THƯ GÓP Ý & PHẢN ÁNH CỦA CƯ DÂN (FEEDBACK MODULE)
// Phụ trách: Hiếu
// Chức năng: Router khai báo endpoints góp ý; nghiệp vụ tách về handlers/
// An toàn bảo mật: Permission RBAC, Record-Level Access Control, Chống ID Probing, ACID Transaction
// =========================================================================
import { Router } from 'express';
import { Role } from '@prisma/client';
import {
  extractUser,
  requireAuth,
  requirePermissions,
  requireRoles,
} from '../../common/middleware/auth';
import { sensitiveActionRateLimiter } from '../../common/middleware/rate-limit';
import {
  listMyFeedbackHandler,
  listFeedbackHandler,
  getFeedbackDetailHandler,
} from './handlers/feedback-read.handlers';
import {
  createFeedbackHandler,
  replyFeedbackHandler,
  updateFeedbackStatusHandler,
} from './handlers/feedback-write.handlers';

const router = Router();

// BẮT BUỘC: Toàn bộ API của Feedback Module đều yêu cầu xác thực người dùng
router.use(extractUser);
router.use(requireAuth);

router.post('/', requirePermissions('feedback.create'), sensitiveActionRateLimiter, createFeedbackHandler);
router.get('/my-feedback', requireRoles(Role.RESIDENT), listMyFeedbackHandler);
router.get('/', requirePermissions('feedback.view'), listFeedbackHandler);
router.get('/:id', requirePermissions('feedback.view'), getFeedbackDetailHandler);
router.post('/:id/reply', requirePermissions('feedback.reply'), replyFeedbackHandler);
router.put('/:id/reply', requirePermissions('feedback.reply'), replyFeedbackHandler);
router.patch('/:id/status', requirePermissions('feedback.reply'), updateFeedbackStatusHandler);

export default router;
