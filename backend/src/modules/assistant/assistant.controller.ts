// =========================================================================
// PHÂN HỆ TRUY XUẤT TRI THỨC TRỢ LÝ CƯ DÂN (ASSISTANT — /api/assistant)
// RAG Wave 2/4 — RETRIEVAL-ONLY ENDPOINT (NO LLM, NO CHAT, NO INTERNAL LEAKS)
//   - JWT required (401 if unauthenticated)
//   - RESIDENT-only (403 for ADMIN, STAFF, BQT)
//   - Rate-limited per user (30 req / 60s)
//   - Feature-flagged: RAG_RETRIEVAL_ENABLED=true (default FALSE -> 503)
//   - Zero raw query logging (privacy-preserving)
// =========================================================================

import { Router, Request, Response } from 'express';
import { Role } from '@prisma/client';
import { extractUser, requireAuth } from '../../common/middleware/auth';
import { sanitizeForLog } from '../../common/middleware/error-handler';
import { createRateLimiterMiddleware } from '../../common/middleware/rate-limit';
import { isRagRetrievalEnabled } from '../rag/rag.config';
import { retrieveResidentKnowledge } from '../rag/retrieval.service';

const router = Router();

const retrieveRateLimiter = createRateLimiterMiddleware({
  namespace: 'assistant-retrieve',
  windowMs: 60_000,
  maxRequests: 30,
  message: 'Bạn đã gửi quá nhiều yêu cầu tra cứu.',
});

router.use(extractUser);
router.use(requireAuth);

// POST /api/assistant/retrieve
router.post('/retrieve', retrieveRateLimiter, async (req: Request, res: Response) => {
  try {
    const currentUser = req.user;
    if (!currentUser || currentUser.role !== Role.RESIDENT) {
      return res.status(403).json({
        success: false,
        code: 'RESIDENT_ONLY_ENDPOINT',
        data: null,
        message: 'Chỉ tài khoản Cư dân (RESIDENT) được phép truy xuất tri thức từ endpoint này.',
      });
    }

    if (!isRagRetrievalEnabled()) {
      return res.status(503).json({
        success: false,
        code: 'RAG_RETRIEVAL_DISABLED',
        data: null,
        message: 'Tính năng truy xuất tri thức AI (RAG_RETRIEVAL_ENABLED) đang tạm tắt.',
      });
    }

    const result = await retrieveResidentKnowledge({
      query: req.body?.query,
      topK: req.body?.topK,
      category: req.body?.category,
    });

    return res.status(200).json({
      success: true,
      data: result,
      message: result.total > 0 ? 'Truy xuất tài liệu thành công.' : 'Không tìm thấy đoạn tài liệu phù hợp.',
    });
  } catch (error: any) {
    const msg = String(error?.message || error);
    if (msg.startsWith('INVALID_QUERY:')) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_QUERY',
        data: null,
        message: msg.replace('INVALID_QUERY:', '').trim(),
      });
    }
    if (msg.startsWith('INVALID_CATEGORY:')) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CATEGORY',
        data: null,
        message: msg.replace('INVALID_CATEGORY:', '').trim(),
      });
    }
    if (msg.includes('statement timeout')) {
      return res.status(504).json({
        success: false,
        code: 'RETRIEVAL_TIMEOUT',
        data: null,
        message: 'Yêu cầu tra cứu vượt quá thời gian xử lý cho phép. Vui lòng thử lại.',
      });
    }
    console.error('[Assistant Error - POST /retrieve]:', sanitizeForLog(msg));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi truy xuất tài liệu.',
    });
  }
});

export default router;
