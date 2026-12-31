// =========================================================================
// TOMBSTONE ROUTER CHO PHÂN HỆ BQT ĐÃ NGỪNG HOẠT ĐỘNG (ACTOR-3ACTOR-01)
// Mounted at: /api/bqt
//   - Mô hình sản phẩm chuẩn chỉ gồm 3 actor: ADMIN, STAFF, RESIDENT.
//   - Mọi request đã xác thực (không phải legacy BQT) trả 410 Gone (fail-closed, zero data leak).
//   - Request chưa xác thực trả 401; legacy BQT bị auth middleware chặn 403 ROLE_DECOMMISSIONED.
// =========================================================================

import { Request, Response, Router } from 'express';
import { extractUser, requireAuth } from '../../common/middleware/auth';

const router = Router();
router.use(extractUser);
router.use(requireAuth);

router.all('*', (_req: Request, res: Response) => {
  return res.status(410).json({
    success: false,
    code: 'BQT_DECOMMISSIONED',
    data: null,
    message:
      'Phân hệ BQT đã ngừng hoạt động theo mô hình 3 actor (ADMIN, STAFF, RESIDENT). Vui lòng sử dụng /api/finance và /api/reports.',
  });
});

export default router;
