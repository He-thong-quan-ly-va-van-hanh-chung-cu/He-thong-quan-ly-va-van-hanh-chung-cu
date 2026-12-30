import crypto from 'crypto';
import http from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import prisma from './database/prisma';
import rootRouter from './app.module';
import { validateJwtSecretAtStartup } from './common/middleware/auth';
import { globalErrorHandler, sanitizeForLog } from './common/middleware/error-handler';
import { sanitizeInputMiddleware } from './common/middleware/sanitize-input';
import { checkRedisHealth, closeConfiguredRedisStore } from './common/middleware/redis-rate-limit.store';
import { createHttpCorsOptions, validateCorsConfigAtStartup } from './common/config/cors';
import { validateVietQRConfigAtStartup } from './common/utils/vietqr';
import { initSocketServer } from './modules/notifications/notifications.socket';

dotenv.config();

// Kiểm tra bảo mật khi khởi động (Fail-Fast cho JWT, CORS & cấu hình VietQR sai)
validateJwtSecretAtStartup();
validateCorsConfigAtStartup();
validateVietQRConfigAtStartup();

export function parseTrustProxySetting(raw: string | undefined): boolean | number | string {
  const val = (raw || '').trim();
  if (!val || val.toLowerCase() === 'false') return false;
  if (val.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val;
}

export function createExpressApp(): express.Express {
  const app = express();

  app.disable('x-powered-by');
  const trustProxy = parseTrustProxySetting(process.env.TRUST_PROXY);
  if ((process.env.NODE_ENV || '').toLowerCase() === 'production' && trustProxy === true) {
    console.warn(
      '[Security Warning] TRUST_PROXY=true trusts every proxy hop. Prefer an explicit hop count (e.g. 1) or trusted subnet CIDR in production.'
    );
  }
  app.set('trust proxy', trustProxy);

  // Security Headers & Correlation ID
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts:
        process.env.NODE_ENV === 'production'
          ? { maxAge: 31536000, includeSubDomains: true }
          : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use((req, res, next) => {
    const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
    const safeId =
      incomingId && /^[A-Za-z0-9._-]{1,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    req.requestId = safeId;
    res.setHeader('X-Request-Id', safeId);
    next();
  });

  app.use(cors(createHttpCorsOptions()));
  // Allow up to 100,000 Vietnamese UTF-8 chars (~300 KB JSON) on /api/documents while keeping strict 100kb elsewhere
  app.use('/api/documents', express.json({ limit: '512kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(sanitizeInputMiddleware);

  // Link toàn bộ router hệ thống
  app.use('/api', rootRouter);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', message: 'Hệ thống Quản lý Chung cư Backend đang chạy mượt mà!' });
  });

  app.get('/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const redis = await checkRedisHealth();
      if (redis.enabled && redis.status !== 'connected' && redis.failurePolicy === 'fail-closed') {
        res.status(503).json({
          status: 'not_ready',
          database: 'connected',
          redis: redis.status,
          redisFailurePolicy: redis.failurePolicy,
        });
        return;
      }
      res.status(200).json({
        status: 'ready',
        database: 'connected',
        redis: redis.status,
      });
    } catch (err: any) {
      console.error('[Readiness Check Failed]:', sanitizeForLog(String(err?.message || 'DB unreachable')));
      res.status(503).json({ status: 'not_ready', database: 'disconnected' });
    }
  });

  // Fallback JSON 404 cho các đường dẫn không tồn tại (tránh HTML 404 mặc định của Express)
  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      data: null,
      message: 'Đường dẫn API không tồn tại.',
    });
  });

  // Global Error Handler - Đăng ký sau cùng sau toàn bộ routes và middlewares
  app.use(globalErrorHandler);

  return app;
}

const app = createExpressApp();
const PORT = process.env.PORT || 5000;

// Khởi tạo HTTP Server bọc ngoài Express để tích hợp Socket.IO Realtime
const server = http.createServer(app);
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

const io = initSocketServer(server);

let shuttingDown = false;
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[Backend Server] Nhận tín hiệu ${signal}, bắt đầu đóng kết nối an toàn...`);

  const forceExitTimer = setTimeout(() => {
    console.error('[Backend Server] Quá thời gian đóng kết nối an toàn, buộc thoát tiến trình.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
    await closeConfiguredRedisStore();
    await prisma.$disconnect();
    clearTimeout(forceExitTimer);
    console.info('[Backend Server] Đã giải phóng HTTP, Socket.IO và Prisma thành công.');
    process.exit(0);
  } catch (err: any) {
    console.error('[Backend Server] Lỗi khi graceful shutdown:', sanitizeForLog(String(err?.message || err)));
    process.exit(1);
  }
}

if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, () => {
    console.log(`[Backend Server] Đang lắng nghe tại cổng: http://localhost:${PORT}`);
    console.log(`[API Base URL] http://localhost:${PORT}/api`);
    console.log(`[Socket.IO Realtime] Sẵn sàng phục vụ kết nối WebSocket/Polling`);
  });

  process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
  process.on('unhandledRejection', (reason: any) => {
    console.error('[UnhandledRejection]:', sanitizeForLog(String(reason?.message || reason || 'Unknown rejection')));
  });
}

export { app, server, io };
