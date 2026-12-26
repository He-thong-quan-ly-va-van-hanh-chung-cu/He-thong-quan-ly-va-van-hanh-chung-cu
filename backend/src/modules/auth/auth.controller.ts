// =========================================================================
// PHÂN HỆ XÁC THỰC & QUẢN LÝ PHIÊN ĐĂNG NHẬP (AUTHENTICATION MODULE)
// =========================================================================

import { Router } from 'express';
import { extractUser, requireAuth } from '../../common/middleware/auth';
import {
  changePasswordRateLimiter,
  getActiveLockoutStoreSize,
  getFailureCounterStoreSize,
  loginIpRateLimiter,
  registerIpRateLimiter,
  resetAllRateLimiters,
} from '../../common/middleware/rate-limit';
import {
  loginHandler,
  registerResidentHandler,
  logoutHandler,
  demoSessionsHandler,
} from './handlers/auth-session.handlers';
import {
  listMySessionsHandler,
  revokeMySessionHandler,
  revokeOtherSessionsHandler,
} from './handlers/auth-sessions.handlers';
import {
  changePasswordHandler,
  getMeHandler,
  updateMeHandler,
} from './handlers/auth-profile.handlers';

export function resetLoginAttempts(): void {
  resetAllRateLimiters();
}

export function getLoginAttemptStoreSize(): number {
  return getFailureCounterStoreSize() + getActiveLockoutStoreSize();
}

const router = Router();

router.use(extractUser);

router.post('/login', loginIpRateLimiter, loginHandler);
router.post('/demo-sessions', loginIpRateLimiter, demoSessionsHandler);
router.post('/register', registerIpRateLimiter, registerResidentHandler);

// Các endpoint cá nhân được phép hoạt động ngay cả khi mustChangePassword = true
router.post('/logout', requireAuth, logoutHandler);
router.post('/change-password', requireAuth, changePasswordRateLimiter, changePasswordHandler);
router.get('/me', requireAuth, getMeHandler);
router.put('/me', requireAuth, updateMeHandler);
router.get('/sessions', requireAuth, listMySessionsHandler);
router.post('/sessions/revoke-others', requireAuth, revokeOtherSessionsHandler);
router.delete('/sessions/:sessionId', requireAuth, revokeMySessionHandler);

export default router;
