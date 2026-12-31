import crypto from 'crypto';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { AuditSeverity, Role, RoomStatus, StaffDepartment } from '@prisma/client';
import prisma from '../../../database/prisma';
import {
  getJwtSecret,
  hashSessionToken,
  isDemoModeAllowed,
} from '../../../common/middleware/auth';
import { sanitizeForLog } from '../../../common/middleware/error-handler';
import {
  checkAccountLoginLockoutAsync,
  clearAccountLoginFailureAsync,
  getClientIp,
  hashThrottleIdentifier,
  recordAccountLoginFailureAsync,
} from '../../../common/middleware/rate-limit';
import { comparePassword, hashPassword, normalizePhone } from '../../../common/utils/security';
import { writeAuditLogSafe } from '../../audit/audit.service';
import { resolveEffectivePermissions } from '../../rbac/rbac.service';
import {
  disconnectSessionSockets,
  disconnectUserSockets,
  emitActivityEvent,
} from '../../notifications/notifications.socket';
import { validateLoginInput, validateRegisterInput } from '../auth.validator';

const DUMMY_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

async function issueUserSessionAndJwt(
  req: Request,
  user: {
    id: number;
    role: Role;
    department?: StaffDepartment | null;
    username: string;
    fullName: string;
    roomId: number | null;
    tokenVersion?: number | null;
  }
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const secret = getJwtSecret();
  const tokenVersion = typeof user.tokenVersion === 'number' ? user.tokenVersion : 0;
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const token = jwt.sign(
    {
      id: user.id,
      role: user.role,
      department: user.department ?? null,
      username: user.username,
      fullName: user.fullName,
      roomId: user.roomId,
      tv: tokenVersion,
      sid: sessionId,
    },
    secret,
    { expiresIn: '1d', algorithm: 'HS256' }
  );

  if (typeof (prisma as any)?.userSession?.create === 'function') {
    await prisma.userSession.create({
      data: {
        sessionId,
        userId: user.id,
        tokenHash: hashSessionToken(token),
        userAgent: typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 300) : null,
        ipAddress: getClientIp(req).slice(0, 128),
        expiresAt,
      },
    });
  }

  return { token, sessionId, expiresAt };
}

// =========================================================================
// 1. ĐĂNG NHẬP HỆ THỐNG, TẠO USER SESSION & CẤP JWT TOKEN
// POST /api/auth/login
// DEF-13: Khóa đăng nhập theo IP + hash(identifier), KHÔNG khóa theo bare username
//         để kẻ tấn công không thể DoS khóa tài khoản nạn nhân.
// =========================================================================
export async function loginHandler(req: Request, res: Response) {
  try {
    const validation = validateLoginInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { identifier, password } = validation.parsed;
    const normalizedPhone = normalizePhone(identifier);
    const clientIp = getClientIp(req);
    const throttleKeys = [
      `ip:${clientIp}:id:${hashThrottleIdentifier(identifier)}`,
      ...(normalizedPhone && normalizedPhone !== identifier
        ? [`ip:${clientIp}:id:${hashThrottleIdentifier(normalizedPhone)}`]
        : []),
    ];

    const preLockCheck = await checkAccountLoginLockoutAsync(throttleKeys);
    if (preLockCheck.unavailable) {
      res.setHeader?.('Retry-After', String(preLockCheck.retryAfterSeconds));
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Hệ thống kiểm soát đăng nhập tạm thời gián đoạn. Vui lòng thử lại sau.',
      });
    }
    if (preLockCheck.locked) {
      res.setHeader?.('Retry-After', String(preLockCheck.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        data: null,
        message: `Đăng nhập tạm thời bị hạn chế do thử sai nhiều lần từ thiết bị của bạn. Vui lòng thử lại sau ${preLockCheck.retryAfterSeconds} giây.`,
      });
    }

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ username: identifier }, { email: identifier.toLowerCase() }],
      },
      include: { room: true, staffProfile: true },
    });

    if (!user) {
      const phoneConditions: any[] = [{ phone: identifier }];
      if (normalizedPhone && normalizedPhone !== identifier) {
        phoneConditions.push({ phone: normalizedPhone });
      }
      if (typeof (prisma.user as any).findMany === 'function') {
        const phoneMatches = await prisma.user.findMany({
          where: { OR: phoneConditions },
          include: { room: true, staffProfile: true },
          take: 2,
        });
        if (phoneMatches.length > 1) {
          return res.status(409).json({
            success: false,
            data: null,
            message: 'Số điện thoại này đang liên kết với nhiều tài khoản. Vui lòng đăng nhập bằng tên đăng nhập hoặc email.',
          });
        }
        user = phoneMatches[0] || null;
      } else {
        user = await prisma.user.findFirst({
          where: { OR: phoneConditions },
          include: { room: true, staffProfile: true },
        });
      }
    }

    let isPasswordValid = false;
    if (user) {
      isPasswordValid = await comparePassword(password, user.password);
    } else {
      await comparePassword(password, DUMMY_HASH);
    }

    if (!user || !isPasswordValid) {
      const failureRes = await recordAccountLoginFailureAsync(throttleKeys);
      if (failureRes.unavailable) {
        res.setHeader?.('Retry-After', '5');
        return res.status(503).json({
          success: false,
          data: null,
          message: 'Hệ thống kiểm soát đăng nhập tạm thời gián đoạn. Vui lòng thử lại sau.',
        });
      }
      return res.status(401).json({
        success: false,
        data: null,
        message: 'Tên đăng nhập hoặc mật khẩu không chính xác.',
      });
    }

    const clearRes = await clearAccountLoginFailureAsync(throttleKeys);
    if (clearRes.unavailable) {
      res.setHeader?.('Retry-After', '5');
      return res.status(503).json({
        success: false,
        data: null,
        message: 'Hệ thống kiểm soát đăng nhập tạm thời gián đoạn. Vui lòng thử lại sau.',
      });
    }

    if (user.role === Role.BQT) {
      return res.status(403).json({
        success: false,
        code: 'ROLE_DECOMMISSIONED',
        data: null,
        message: 'Vai trò BQT đã ngừng hoạt động theo mô hình 3 actor (ADMIN, STAFF, RESIDENT). Tài khoản này chỉ còn lưu trữ để tra cứu lịch sử.',
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên.',
      });
    }

    if (user.role === Role.RESIDENT && !user.isApproved) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Tài khoản cư dân của bạn đang chờ Ban quản lý phê duyệt. Vui lòng liên hệ văn phòng BQL.',
      });
    }

    const { token, sessionId } = await issueUserSessionAndJwt(req, user);

    if (typeof (prisma.user as any).update === 'function') {
      void prisma.user
        .update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        })
        .catch(() => {});
    }

    const resolvedPerms = await resolveEffectivePermissions(
      user.id,
      user.role,
      user.department ?? null,
      prisma
    );

    void writeAuditLogSafe({
      actorUserId: user.id,
      actorRole: user.role,
      actorDepartment: user.department ?? null,
      action: 'AUTH_LOGIN',
      entityType: 'UserSession',
      entityId: sessionId,
      severity: AuditSeverity.INFO,
      requestId: req.requestId ? String(req.requestId) : null,
      ipAddress: clientIp,
      userAgent: typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });

    res.json({
      success: true,
      data: {
        token,
        sessionId,
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone,
          role: user.role,
          department: user.department ?? null,
          roomId: user.roomId,
          roomNumber: user.room?.roomNumber || null,
          isApproved: user.isApproved,
          isActive: user.isActive ?? true,
          mustChangePassword: Boolean(user.mustChangePassword),
          permissions: resolvedPerms.effectivePermissions,
          staffProfile: (user as any).staffProfile ?? null,
        },
      },
      message: 'Đăng nhập thành công.',
    });
  } catch (error: any) {
    console.error('[Auth Controller Error - POST /login]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi xử lý đăng nhập. Vui lòng thử lại sau.',
    });
  }
}

// =========================================================================
// 1B. ĐĂNG KÝ TÀI KHOẢN CƯ DÂN CHỜ PHÊ DUYỆT
// POST /api/auth/register
// =========================================================================
export async function registerResidentHandler(req: Request, res: Response) {
  try {
    const validation = validateRegisterInput(req.body);
    if (!validation.isValid || !validation.parsed) {
      return res.status(400).json({
        success: false,
        data: null,
        message: validation.errors.join('; '),
      });
    }

    const { username, password, fullName, phone, email, roomId, roomNumber } = validation.parsed;

    let resolvedRoom: { id: number; roomNumber: string; status: RoomStatus; isArchived?: boolean } | null = null;
    if (roomId !== undefined) {
      resolvedRoom = await prisma.room.findUnique({
        where: { id: roomId },
        select: { id: true, roomNumber: true, status: true, isArchived: true },
      });
    } else if (roomNumber !== undefined) {
      resolvedRoom = await prisma.room.findUnique({
        where: { roomNumber },
        select: { id: true, roomNumber: true, status: true, isArchived: true },
      });
    }

    if ((roomId !== undefined || roomNumber !== undefined) && !resolvedRoom) {
      return res.status(404).json({
        success: false,
        data: null,
        message: 'Không tìm thấy căn hộ tương ứng trong hệ thống.',
      });
    }

    if (resolvedRoom && resolvedRoom.isArchived) {
      return res.status(409).json({
        success: false,
        data: null,
        message: 'Căn hộ này đã được lưu trữ, không thể đăng ký cư trú mới.',
      });
    }

    if (resolvedRoom && resolvedRoom.status === RoomStatus.MAINTENANCE) {
      return res.status(400).json({
        success: false,
        data: null,
        message: 'Căn hộ này đang tạm bảo trì (MAINTENANCE), chưa thể tiếp nhận đăng ký.',
      });
    }

    const hashedPassword = await hashPassword(password);

    const createdUser = await prisma.user.create({
      data: {
        username,
        password: hashedPassword,
        fullName,
        phone,
        email,
        role: Role.RESIDENT,
        department: null,
        roomId: resolvedRoom ? resolvedRoom.id : null,
        isApproved: false,
        isActive: true,
        mustChangePassword: false,
        tokenVersion: 0,
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        phone: true,
        email: true,
        role: true,
        department: true,
        roomId: true,
        isApproved: true,
        createdAt: true,
        room: { select: { id: true, roomNumber: true } },
      },
    });

    try {
      await writeAuditLogSafe({
        actorUserId: createdUser.id,
        actorRole: Role.RESIDENT,
        actorDepartment: null,
        action: 'RESIDENT_SELF_REGISTERED',
        entityType: 'User',
        entityId: createdUser.id,
        severity: AuditSeverity.INFO,
        afterData: { username: createdUser.username, roomId: createdUser.roomId, isApproved: false },
      });
    } catch {
      // Non-blocking audit fallback for unit tests mocking minimal prisma client
    }

    try {
      emitActivityEvent(
        { staffAll: true },
        {
          id: `user-${createdUser.id}`,
          type: 'USER_CREATED',
          title: `Cư dân đăng ký mới: ${String(createdUser.fullName || '').slice(0, 50)}`,
          description: `${createdUser.username}${createdUser.room?.roomNumber ? ` · Phòng ${createdUser.room.roomNumber}` : ''}`,
          createdAt: createdUser.createdAt ? new Date(createdUser.createdAt).toISOString() : new Date().toISOString(),
          actorUserId: createdUser.id,
          targetPathByRole: {
            ADMIN: '/dashboard',
            STAFF: '/residents',
          },
        }
      );
    } catch {
      // Non-blocking activity emission
    }

    return res.status(201).json({
      success: true,
      data: createdUser,
      message: 'Đăng ký tài khoản cư dân thành công. Vui lòng chờ Ban Quản Lý phê duyệt trước khi đăng nhập.',
    });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      const target = error?.meta?.target;
      const isEmailConflict = Array.isArray(target) ? target.includes('email') : String(target || '').includes('email');
      return res.status(409).json({
        success: false,
        data: null,
        message: isEmailConflict ? 'Email này đã được sử dụng trên hệ thống.' : 'Tên đăng nhập (username) đã tồn tại trên hệ thống.',
      });
    }
    console.error('[Auth Controller Error - POST /register]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi đăng ký tài khoản cư dân. Vui lòng thử lại sau.',
    });
  }
}

// =========================================================================
// 2. ĐĂNG XUẤT — THU HỒI ĐÚNG PHIÊN HIỆN TẠI (hoặc tokenVersion nếu legacy token không có sid)
// POST /api/auth/logout
// =========================================================================
export async function logoutHandler(req: Request, res: Response) {
  try {
    const currentUser = req.user!;

    if (currentUser.sessionId && typeof (prisma as any)?.userSession?.updateMany === 'function') {
      await prisma.userSession.updateMany({
        where: { sessionId: currentUser.sessionId, userId: currentUser.id, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'USER_LOGOUT' },
      });
      await disconnectSessionSockets(currentUser.sessionId, 'SESSION_REVOKED');
    } else {
      await prisma.user.update({
        where: { id: currentUser.id },
        data: { tokenVersion: { increment: 1 } },
      });
      await disconnectUserSockets(currentUser.id, 'SESSION_REVOKED');
    }

    void writeAuditLogSafe({
      actorUserId: currentUser.id,
      actorRole: currentUser.role,
      actorDepartment: currentUser.department ?? null,
      action: 'AUTH_LOGOUT',
      entityType: 'UserSession',
      entityId: currentUser.sessionId ?? null,
      severity: AuditSeverity.INFO,
      requestId: req.requestId ? String(req.requestId) : null,
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    });

    res.json({
      success: true,
      data: null,
      message: 'Đăng xuất và thu hồi phiên đăng nhập thành công.',
    });
  } catch (error: any) {
    console.error('[Auth Controller Error - POST /logout]:', sanitizeForLog(String(error?.message || error)));
    res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi đăng xuất.',
    });
  }
}

interface DemoActorSpec {
  slotKey: string;
  role: Role;
  department: StaffDepartment | null;
  preferredUsername: string;
  optional?: boolean;
}

const DEMO_ACTOR_SPECS: DemoActorSpec[] = [
  { slotKey: 'ADMIN', role: Role.ADMIN, department: null, preferredUsername: 'ad111' },
  { slotKey: 'RECEPTION', role: Role.STAFF, department: StaffDepartment.RECEPTION, preferredUsername: 'bql111' },
  { slotKey: 'TECHNICAL', role: Role.STAFF, department: StaffDepartment.TECHNICAL, preferredUsername: 'bkt111' },
  { slotKey: 'RESIDENT', role: Role.RESIDENT, department: null, preferredUsername: 'cd111' },
];

// =========================================================================
// 3. KHỞI TẠO PHIÊN DEMO — DEF-01: FAIL-CLOSED Ở PRODUCTION / STAGING / UNSET NODE_ENV
// POST /api/auth/demo-sessions
// =========================================================================
export async function demoSessionsHandler(req: Request, res: Response) {
  try {
    if (!isDemoModeAllowed(process.env.NODE_ENV, process.env.ENABLE_DEMO_MODE)) {
      return res.status(403).json({
        success: false,
        data: null,
        message: 'Chế độ DEMO đã bị khóa trên môi trường này (Fail-Closed).',
      });
    }

    const resolvedTargets: Array<{
      spec: DemoActorSpec;
      user: {
        id: number;
        username: string;
        fullName: string;
        email: string | null;
        phone: string | null;
        role: Role;
        department: StaffDepartment | null;
        roomId: number | null;
        room?: { roomNumber: string } | null;
        isApproved: boolean;
        isActive: boolean;
        mustChangePassword: boolean;
        tokenVersion?: number;
      };
    }> = [];
    const missingRequiredSlots: string[] = [];
    const missingOptionalSlots: string[] = [];

    // Pass 1: Resolve all required & optional demo users BEFORE creating any DB sessions
    for (const spec of DEMO_ACTOR_SPECS) {
      let user = await prisma.user.findFirst({
        where: {
          username: spec.preferredUsername,
          role: spec.role,
          ...(spec.department ? { department: spec.department } : {}),
          isActive: true,
          ...(spec.role === Role.RESIDENT ? { isApproved: true } : {}),
        },
        include: { room: true },
      });

      if (!user) {
        user = await prisma.user.findFirst({
          where: {
            role: spec.role,
            ...(spec.department ? { department: spec.department } : {}),
            isActive: true,
            ...(spec.role === Role.RESIDENT ? { isApproved: true } : {}),
          },
          orderBy: { id: 'asc' },
          include: { room: true },
        });
      }

      if (!user) {
        if (spec.optional) {
          missingOptionalSlots.push(spec.slotKey);
        } else {
          missingRequiredSlots.push(spec.slotKey);
        }
        continue;
      }

      resolvedTargets.push({ spec, user });
    }

    if (missingRequiredSlots.length > 0) {
      return res.status(503).json({
        success: false,
        data: null,
        message: `Chưa đủ tài khoản hoạt động để vào chế độ DEMO. Thiếu nhóm: ${missingRequiredSlots.join(', ')}.`,
      });
    }

    // Pass 2: Issue UserSessions & JWTs only after all required actors are verified present
    const sessions: Record<string, { token: string; user: Record<string, unknown> }> = {};
    for (const { spec, user } of resolvedTargets) {
      const { token, sessionId } = await issueUserSessionAndJwt(req, user);
      const resolvedPerms = await resolveEffectivePermissions(
        user.id,
        user.role,
        user.department ?? null,
        prisma
      );

      sessions[spec.slotKey] = {
        token,
        user: {
          id: user.id,
          username: user.username,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone,
          role: user.role,
          department: user.department ?? null,
          roomId: user.roomId,
          roomNumber: user.room?.roomNumber || null,
          isApproved: user.isApproved,
          isActive: user.isActive ?? true,
          mustChangePassword: Boolean(user.mustChangePassword),
          sessionId,
          permissions: resolvedPerms.effectivePermissions,
        },
      };
    }

    if (sessions.RECEPTION) {
      sessions.STAFF = sessions.RECEPTION;
    }

    void writeAuditLogSafe({
      action: 'AUTH_DEMO_SESSIONS_ISSUED',
      entityType: 'UserSession',
      entityId: 'demo',
      severity: AuditSeverity.INFO,
      actorUserId: resolvedTargets[0]?.user.id ?? null,
      actorRole: resolvedTargets[0]?.user.role ?? null,
      ipAddress: getClientIp(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 255) : null,
      afterData: {
        availableActors: Object.keys(sessions),
        missingActors: missingOptionalSlots,
      },
    });

    return res.status(200).json({
      success: true,
      data: {
        defaultActor: 'RECEPTION',
        sessions,
        availableActors: Object.keys(sessions),
        missingActors: missingOptionalSlots,
      },
      message: 'Đã khởi tạo phiên DEMO cho môi trường phát triển/kiểm thử.',
    });
  } catch (error: any) {
    console.error('[Auth Controller Error - POST /demo-sessions]:', sanitizeForLog(String(error?.message || error)));
    return res.status(500).json({
      success: false,
      data: null,
      message: 'Lỗi máy chủ khi khởi tạo chế độ DEMO.',
    });
  }
}
