import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { Role, StaffDepartment } from '@prisma/client';
import prisma from '../../database/prisma';
import { sanitizeForLog } from './error-handler';
import {
  getFallbackBasePermissions,
  resolveEffectivePermissions,
} from '../../modules/rbac/rbac.service';
import '../types/auth';

const INSECURE_DEFAULT_SECRETS = new Set([
  'super-secret-jwt-key',
  'change_me_generate_at_least_32_random_chars',
  'secret',
  '123456',
  'jwt-secret',
  'default',
  'password',
]);

let ephemeralDevSecret: string | null = null;
let warnedEphemeralSecret = false;

export function isStrictSecretEnv(): boolean {
  const env = (process.env.NODE_ENV || '').toLowerCase();
  return env === 'production' || env === 'staging';
}

/**
 * Kiểm tra điều kiện bật Demo Mode (Fail-Closed tuyệt đối).
 * - production, staging, unset hoặc NODE_ENV lạ: LUÔN trả về false (không cho ENABLE_DEMO_MODE ghi đè).
 * - development: chỉ bật khi ENABLE_DEMO_MODE === 'true'.
 * - test: bật mặc định trừ khi ENABLE_DEMO_MODE === 'false'.
 */
export function isDemoModeAllowed(
  ...args: [nodeEnv?: string | undefined, enableDemoEnv?: string | undefined]
): boolean {
  const nodeEnv = args.length >= 1 ? args[0] : process.env.NODE_ENV;
  const enableDemoEnv = args.length >= 2 ? args[1] : process.env.ENABLE_DEMO_MODE;
  const env = (nodeEnv || '').trim().toLowerCase();
  if (!env || env === 'production' || env === 'staging') {
    return false;
  }
  const flag = (enableDemoEnv || '').trim().toLowerCase();
  if (env === 'development') {
    return flag === 'true';
  }
  if (env === 'test') {
    return flag !== 'false';
  }
  return false;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function isStrongJwtSecret(secret: string | undefined): secret is string {
  if (typeof secret !== 'string') return false;
  const trimmed = secret.trim();
  if (trimmed.length < 32) return false;
  if (INSECURE_DEFAULT_SECRETS.has(trimmed.toLowerCase())) return false;
  if (/^(change_me|your_|placeholder)/i.test(trimmed)) return false;
  return true;
}

/**
 * Lấy JWT Secret động và kiểm tra tính an toàn nghiêm ngặt:
 * - Production/Staging: BẮT BUỘC JWT_SECRET >= 32 ký tự thực, không rỗng/khoảng trắng/mặc định.
 * - Dev/Test: ưu tiên JWT_SECRET; nếu chưa thiết lập, sinh secret ngẫu nhiên theo tiến trình.
 */
export function getJwtSecret(): string {
  const rawSecret = process.env.JWT_SECRET;

  if (isStrictSecretEnv()) {
    if (!isStrongJwtSecret(rawSecret)) {
      throw new Error(
        '[FATAL SECURITY ERROR] Ứng dụng từ chối khởi động ở môi trường Production/Staging: JWT_SECRET bị thiếu, chỉ chứa khoảng trắng, quá ngắn (< 32 ký tự), hoặc đang dùng giá trị mặc định/placeholder không an toàn!'
      );
    }
    return rawSecret.trim();
  }

  if (typeof rawSecret === 'string' && rawSecret.trim().length > 0) {
    return rawSecret.trim();
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!warnedEphemeralSecret && process.env.NODE_ENV !== 'test') {
    warnedEphemeralSecret = true;
    console.warn(
      '[Auth Security Warning] JWT_SECRET chưa được thiết lập; đang sử dụng secret ngẫu nhiên tạm thời cho tiến trình dev hiện tại (token sẽ hết hiệu lực khi khởi động lại).'
    );
  }
  return ephemeralDevSecret;
}

export function validateJwtSecretAtStartup(): void {
  getJwtSecret();
}

export interface DbPrincipalSyncResult {
  ok: boolean;
  errorCode?:
    | 'USER_NOT_FOUND'
    | 'ACCOUNT_DEACTIVATED'
    | 'ACCOUNT_NOT_APPROVED'
    | 'ROLE_DECOMMISSIONED'
    | 'TOKEN_REVOKED'
    | 'SESSION_MISSING'
    | 'SESSION_REVOKED'
    | 'SESSION_EXPIRED'
    | 'AUTH_DB_UNAVAILABLE';
  user?: {
    id: number;
    role: Role;
    department: StaffDepartment | null;
    username: string;
    fullName: string;
    roomId: number | null;
    mustChangePassword: boolean;
    sessionId?: string;
    permissions: string[];
  };
}

/**
 * Đồng bộ danh tính người dùng, phiên UserSession và quyền hiệu lực trực tiếp từ Database.
 * Chống sử dụng token cũ khi user bị xóa, vô hiệu hóa, đổi mật khẩu/logout (tokenVersion),
 * thu hồi phiên riêng lẻ (UserSession.revokedAt), đổi phòng ban hoặc thay đổi override quyền.
 */
export async function syncAuthenticatedPrincipalFromDb(
  userId: number,
  tokenVersion?: number,
  sessionId?: string,
  rawToken?: string
): Promise<DbPrincipalSyncResult> {
  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        department: true,
        username: true,
        fullName: true,
        roomId: true,
        isApproved: true,
        isActive: true,
        mustChangePassword: true,
        tokenVersion: true,
      },
    });

    if (!dbUser) {
      return { ok: false, errorCode: 'USER_NOT_FOUND' };
    }

    if (dbUser.role === Role.BQT) {
      return { ok: false, errorCode: 'ROLE_DECOMMISSIONED' };
    }

    if (dbUser.isActive === false) {
      return { ok: false, errorCode: 'ACCOUNT_DEACTIVATED' };
    }

    if (dbUser.role === Role.RESIDENT && dbUser.isApproved === false) {
      return { ok: false, errorCode: 'ACCOUNT_NOT_APPROVED' };
    }

    if (
      typeof tokenVersion === 'number' &&
      typeof dbUser.tokenVersion === 'number' &&
      tokenVersion !== dbUser.tokenVersion
    ) {
      return { ok: false, errorCode: 'TOKEN_REVOKED' };
    }

    // BẮT BUỘC xác minh UserSession (sid + tokenHash) — KHÔNG fallback sang JWT legacy thiếu sid
    const normalizedSid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!normalizedSid || !rawToken) {
      return { ok: false, errorCode: 'SESSION_MISSING' };
    }

    if (typeof (prisma as any)?.userSession?.findUnique !== 'function') {
      return { ok: false, errorCode: 'AUTH_DB_UNAVAILABLE' };
    }

    const session = await prisma.userSession.findUnique({
      where: { sessionId: normalizedSid },
      select: {
        userId: true,
        tokenHash: true,
        revokedAt: true,
        expiresAt: true,
        lastActiveAt: true,
      },
    });

    if (!session || session.userId !== dbUser.id) {
      return { ok: false, errorCode: 'SESSION_REVOKED' };
    }
    if (session.revokedAt) {
      return { ok: false, errorCode: 'SESSION_REVOKED' };
    }
    if (session.expiresAt && new Date(session.expiresAt).getTime() <= Date.now()) {
      return { ok: false, errorCode: 'SESSION_EXPIRED' };
    }
    const expectedHash = hashSessionToken(rawToken);
    const bufA = Buffer.from(String(session.tokenHash || ''), 'utf8');
    const bufB = Buffer.from(expectedHash, 'utf8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return { ok: false, errorCode: 'SESSION_REVOKED' };
    }

    // Cập nhật lastActiveAt best-effort khi đã quá 60 giây
    if (
      session.lastActiveAt &&
      Date.now() - new Date(session.lastActiveAt).getTime() > 60_000 &&
      typeof (prisma as any)?.userSession?.update === 'function'
    ) {
      void prisma.userSession
        .update({
          where: { sessionId: normalizedSid },
          data: { lastActiveAt: new Date() },
        })
        .catch(() => {});
    }

    // Phân giải quyền hiệu lực trực tiếp từ DB (fallback về catalog tĩnh chỉ khi mock thiếu bảng RBAC)
    const resolved = await resolveEffectivePermissions(
      dbUser.id,
      dbUser.role,
      dbUser.department ?? null,
      prisma
    );

    return {
      ok: true,
      user: {
        id: dbUser.id,
        role: dbUser.role,
        department: dbUser.department ?? null,
        username: dbUser.username,
        fullName: dbUser.fullName,
        roomId: dbUser.roomId ?? null,
        mustChangePassword: Boolean(dbUser.mustChangePassword),
        ...(normalizedSid ? { sessionId: normalizedSid } : {}),
        permissions: resolved.effectivePermissions,
      },
    };
  } catch (err: any) {
    const rawMsg =
      typeof err?.message === 'string' && err.message.trim()
        ? err.message
        : typeof err === 'string' && err.trim()
          ? err
          : 'Database verification failed';
    const sanitized =
      sanitizeForLog(rawMsg).replace(
        /(api[_-]?key|secret[_-]?key|x-api-key)[=:\s]+[^\s&"'}]+/gi,
        '$1=[REDACTED]'
      ) || 'Database verification failed';
    console.error('[Auth Middleware DB Sync Error]:', sanitized);
    return { ok: false, errorCode: 'AUTH_DB_UNAVAILABLE' };
  }
}

function respondAuthError(res: Response, authError?: string): void {
  if (authError === 'TOKEN_EXPIRED' || authError === 'SESSION_EXPIRED') {
    res.status(401).json({
      success: false,
      data: null,
      message: 'Phiên đăng nhập đã hết hạn (Token Expired). Vui lòng đăng nhập lại.',
    });
    return;
  }

  if (authError === 'TOKEN_REVOKED' || authError === 'SESSION_REVOKED' || authError === 'SESSION_MISSING') {
    res.status(401).json({
      success: false,
      data: null,
      message: 'Phiên đăng nhập không hợp lệ hoặc đã bị thu hồi. Vui lòng đăng nhập lại.',
    });
    return;
  }

  if (authError === 'INVALID_SIGNATURE' || authError === 'INVALID_TOKEN') {
    res.status(401).json({
      success: false,
      data: null,
      message: 'Mã xác thực không hợp lệ (Invalid Token Signature hoặc sai chữ ký bí mật).',
    });
    return;
  }

  if (authError === 'USER_NOT_FOUND') {
    res.status(401).json({
      success: false,
      data: null,
      message: 'Tài khoản không còn tồn tại hoặc phiên đăng nhập không hợp lệ.',
    });
    return;
  }

  if (authError === 'ACCOUNT_DEACTIVATED') {
    res.status(403).json({
      success: false,
      data: null,
      message: 'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên.',
    });
    return;
  }

  if (authError === 'ROLE_DECOMMISSIONED') {
    res.status(403).json({
      success: false,
      code: 'ROLE_DECOMMISSIONED',
      data: null,
      message: 'Vai trò BQT đã ngừng hoạt động theo mô hình 3 actor (ADMIN, STAFF, RESIDENT). Tài khoản chỉ còn lưu trữ lịch sử.',
    });
    return;
  }

  if (authError === 'ACCOUNT_NOT_APPROVED') {
    res.status(403).json({
      success: false,
      data: null,
      message: 'Tài khoản cư dân chưa được phê duyệt hoặc đã bị thu hồi quyền truy cập.',
    });
    return;
  }

  if (authError === 'AUTH_DB_UNAVAILABLE') {
    res.status(503).json({
      success: false,
      data: null,
      message: 'Không thể xác minh phiên đăng nhập do lỗi kết nối cơ sở dữ liệu.',
    });
    return;
  }

  res.status(401).json({
    success: false,
    data: null,
    message: 'Yêu cầu đăng nhập. Vui lòng cung cấp Authorization Bearer Token hợp lệ.',
  });
}

function respondPasswordChangeRequired(res: Response): void {
  res.status(403).json({
    success: false,
    data: null,
    code: 'PASSWORD_CHANGE_REQUIRED',
    message: 'Bạn bắt buộc phải đổi mật khẩu trước khi sử dụng các chức năng nghiệp vụ.',
  });
}

export async function extractUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    req.authError = undefined;
    const authHeader = req.headers.authorization;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      req.user = undefined;
      const token = authHeader.substring(7).trim();
      if (!token) {
        req.authError = 'INVALID_TOKEN';
        return next();
      }

      const secret = getJwtSecret();
      const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as any;
      const decodedId = Number(decoded?.id);

      if (!decoded || !Number.isInteger(decodedId) || decodedId <= 0 || !decoded.role) {
        req.authError = 'INVALID_TOKEN';
        return next();
      }

      const decodedTv = typeof decoded.tv === 'number' && Number.isInteger(decoded.tv) ? decoded.tv : 0;
      const decodedSid = typeof decoded.sid === 'string' && decoded.sid.trim() ? decoded.sid.trim() : undefined;
      const syncResult = await syncAuthenticatedPrincipalFromDb(decodedId, decodedTv, decodedSid, token);
      if (!syncResult.ok || !syncResult.user) {
        req.user = undefined;
        req.authError = syncResult.errorCode || 'AUTH_ERROR';
        return next();
      }

      req.user = syncResult.user;
      return next();
    }

    // Header giả lập danh tính dev chỉ bật khi dev/test + ALLOW_DEV_AUTH_HEADERS=true
    const isProduction = isStrictSecretEnv();
    const isAllowedEnv =
      process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
    const isExplicitlyEnabled =
      !isProduction && isAllowedEnv && process.env.ALLOW_DEV_AUTH_HEADERS === 'true';

    if (isExplicitlyEnabled) {
      const devUserId = req.headers['x-user-id'];
      const devUserRole = req.headers['x-user-role'];
      const devDept = req.headers['x-user-department'];
      const devRoomId = req.headers['x-user-room-id'];

      if (devUserId && devUserRole) {
        const parsedDevId = Number(devUserId);
        const roleStr = String(devUserRole).toUpperCase();
        const deptStr = devDept ? String(devDept).toUpperCase() : '';
        const parsedDevRoomId =
          devRoomId !== undefined && devRoomId !== '' ? Number(devRoomId) : null;

        if (
          Number.isInteger(parsedDevId) &&
          parsedDevId > 0 &&
          Object.values(Role).includes(roleStr as Role) &&
          (parsedDevRoomId === null || (Number.isInteger(parsedDevRoomId) && parsedDevRoomId > 0))
        ) {
          const validDept =
            roleStr === Role.STAFF && Object.values(StaffDepartment).includes(deptStr as StaffDepartment)
              ? (deptStr as StaffDepartment)
              : roleStr === Role.STAFF
                ? StaffDepartment.UNASSIGNED
                : null;
          req.user = {
            id: parsedDevId,
            role: roleStr as Role,
            department: validDept,
            roomId: parsedDevRoomId,
            mustChangePassword: false,
            permissions: getFallbackBasePermissions(roleStr as Role, validDept),
          };
          return next();
        }
      }
    }

    next();
  } catch (error: any) {
    req.user = undefined;
    if (error.name === 'TokenExpiredError') {
      req.authError = 'TOKEN_EXPIRED';
    } else if (error.name === 'JsonWebTokenError') {
      req.authError = 'INVALID_SIGNATURE';
    } else {
      req.authError = 'AUTH_ERROR';
    }
    next();
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const handle = () => {
    if (!req.user) {
      respondAuthError(res, req.authError);
      return;
    }
    next();
  };

  if (req.user || req.authError) {
    handle();
    return;
  }

  void extractUser(req, res, handle);
}

/**
 * Chặn truy cập API nghiệp vụ khi tài khoản đang ở trạng thái mustChangePassword = true.
 */
export function requirePasswordChangeCleared(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    respondAuthError(res, req.authError);
    return;
  }
  if (req.user.mustChangePassword) {
    respondPasswordChangeRequired(res);
    return;
  }
  next();
}

export function getEffectivePermissionsForRequest(user: NonNullable<Request['user']>): string[] {
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  // Fallback chỉ dùng cho unit test inject req.user trực tiếp không qua extractUser
  return getFallbackBasePermissions(user.role, user.department ?? null);
}

export function hasRequestPermission(
  user: Request['user'] | undefined,
  permissionKey: string
): boolean {
  if (!user) return false;
  return getEffectivePermissionsForRequest(user).includes(permissionKey);
}

/**
 * Middleware RBAC chuẩn: yêu cầu TẤT CẢ các quyền liệt kê (AND).
 * Mặc định từ chối (Fail-Closed) và chặn khi mustChangePassword = true.
 */
export function requirePermissions(...requiredKeys: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const handleAuthorization = () => {
      if (!req.user) {
        respondAuthError(res, req.authError);
        return;
      }

      if (req.user.mustChangePassword) {
        respondPasswordChangeRequired(res);
        return;
      }

      const perms = getEffectivePermissionsForRequest(req.user);
      const missing = requiredKeys.filter((k) => !perms.includes(k));
      if (missing.length > 0) {
        res.status(403).json({
          success: false,
          data: null,
          message: `Từ chối truy cập! Bạn thiếu quyền thực hiện thao tác này: [${missing.join(', ')}].`,
        });
        return;
      }

      next();
    };

    if (req.user || req.authError) {
      handleAuthorization();
    } else {
      void extractUser(req, res, handleAuthorization);
    }
  };
}

export const requireAllPermissions = requirePermissions;

/**
 * Middleware RBAC chuẩn: yêu cầu ÍT NHẤT MỘT quyền trong danh sách (OR).
 */
export function requireAnyPermissions(...requiredKeys: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const handleAuthorization = () => {
      if (!req.user) {
        respondAuthError(res, req.authError);
        return;
      }

      if (req.user.mustChangePassword) {
        respondPasswordChangeRequired(res);
        return;
      }

      const perms = getEffectivePermissionsForRequest(req.user);
      const allowed = requiredKeys.some((k) => perms.includes(k));
      if (!allowed) {
        res.status(403).json({
          success: false,
          data: null,
          message: `Từ chối truy cập! Cần ít nhất một quyền trong: [${requiredKeys.join(', ')}].`,
        });
        return;
      }

      next();
    };

    if (req.user || req.authError) {
      handleAuthorization();
    } else {
      void extractUser(req, res, handleAuthorization);
    }
  };
}

/**
 * Phân quyền theo vai trò (giữ cho kiểm tra ngữ nghĩa vai trò như RESIDENT self-rating/feedback)
 */
export function requireRoles(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const handleAuthorization = () => {
      if (!req.user) {
        respondAuthError(res, req.authError);
        return;
      }

      if (req.user.mustChangePassword) {
        respondPasswordChangeRequired(res);
        return;
      }

      if (!allowedRoles.includes(req.user.role)) {
        res.status(403).json({
          success: false,
          data: null,
          message: `Từ chối truy cập! Vai trò [${req.user.role}] không có quyền thực hiện thao tác này. Cần vai trò: [${allowedRoles.join(', ')}].`,
        });
        return;
      }

      next();
    };

    if (req.user || req.authError) {
      handleAuthorization();
    } else {
      void extractUser(req, res, handleAuthorization);
    }
  };
}
