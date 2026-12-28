// =========================================================================
// HERMETIC UNIT-TEST STUB HELPER CHO CÁC BẢNG RBAC / SESSION / AUDITLOG
// CHỈ DÙNG TRONG *.test.ts (KHÔNG BAO GIỜ import trong production source)
// Duy trì in-memory UserSession map để unit tests vẫn đi qua ĐẦY ĐỦ bước xác minh
// sid + tokenHash + revokedAt + expiresAt thực tế trong auth.ts & socket middleware.
// =========================================================================

import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Role, StaffDepartment } from '@prisma/client';
import {
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
} from '../modules/rbac/rbac.catalog';

export interface MockSessionRecord {
  id: number;
  sessionId: string;
  userId: number;
  tokenHash: string;
  revokedAt: Date | null;
  expiresAt: Date;
  lastActiveAt: Date;
}

const mockSessions = new Map<string, MockSessionRecord>();
let mockSessionSeq = 1;

export function clearMockSessions(): void {
  mockSessions.clear();
}

export function hashMockToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function registerMockSession(rawToken: string, userId: number, sessionId: string, expiresInMs = 3600_000): MockSessionRecord {
  const rec: MockSessionRecord = {
    id: mockSessionSeq++,
    sessionId,
    userId,
    tokenHash: hashMockToken(rawToken),
    revokedAt: null,
    expiresAt: new Date(Date.now() + expiresInMs),
    lastActiveAt: new Date(),
  };
  mockSessions.set(sessionId, rec);
  return rec;
}

/**
 * Ký JWT hợp lệ kèm `sid` và tự đăng ký bản ghi UserSession trong bộ nhớ unit test.
 */
export function signMockSessionJwt(
  payload: Record<string, any>,
  secret: string,
  options: jwt.SignOptions = { expiresIn: '1h', algorithm: 'HS256' }
): string {
  const sid = typeof payload.sid === 'string' && payload.sid.trim()
    ? payload.sid.trim()
    : `mock-sid-${crypto.randomUUID()}`;
  const fullPayload = { ...payload, sid };
  const token = jwt.sign(fullPayload, secret, { algorithm: 'HS256', ...options });
  const userId = Number(payload.id);
  if (Number.isInteger(userId) && userId > 0) {
    registerMockSession(token, userId, sid);
  }
  return token;
}

export function installUnitTestRbacStubs(prisma: any): () => void {
  const originals = {
    rolePermissionFindMany: prisma.rolePermission?.findMany,
    departmentPermissionFindMany: prisma.departmentPermission?.findMany,
    userPermissionOverrideFindMany: prisma.userPermissionOverride?.findMany,
    userSessionCreate: prisma.userSession?.create,
    userSessionFindUnique: prisma.userSession?.findUnique,
    userSessionFindFirst: prisma.userSession?.findFirst,
    userSessionFindMany: prisma.userSession?.findMany,
    userSessionUpdate: prisma.userSession?.update,
    userSessionUpdateMany: prisma.userSession?.updateMany,
    auditLogCreate: prisma.auditLog?.create,
    staffProfileCreate: prisma.staffProfile?.create,
    staffProfileUpsert: prisma.staffProfile?.upsert,
    ticketHistoryCreate: prisma.ticketHistory?.create,
    ticketHistoryFindMany: prisma.ticketHistory?.findMany,
    ticketQuoteFindFirst: prisma.ticketQuote?.findFirst,
    buildingConfigFindUnique: prisma.buildingConfig?.findUnique,
    householdMemberFindMany: prisma.householdMember?.findMany,
    householdMemberCount: prisma.householdMember?.count,
    householdMemberUpdateMany: prisma.householdMember?.updateMany,
    vehicleFindMany: prisma.vehicle?.findMany,
    vehicleCount: prisma.vehicle?.count,
    buildingDocumentFindMany: prisma.buildingDocument?.findMany,
    buildingDocumentCount: prisma.buildingDocument?.count,
  };

  if (prisma.rolePermission) {
    prisma.rolePermission.findMany = async (args: any) => {
      const role = args?.where?.role as Role | undefined;
      if (!role || !DEFAULT_ROLE_PERMISSIONS[role]) return [];
      return DEFAULT_ROLE_PERMISSIONS[role].map((key) => ({ permission: { key } }));
    };
  }
  if (prisma.departmentPermission) {
    prisma.departmentPermission.findMany = async (args: any) => {
      const dept = (args?.where?.department as StaffDepartment | undefined) ?? StaffDepartment.UNASSIGNED;
      const keys = DEFAULT_DEPARTMENT_PERMISSIONS[dept] || DEFAULT_DEPARTMENT_PERMISSIONS.UNASSIGNED;
      return keys.map((key) => ({ permission: { key } }));
    };
  }
  if (prisma.userPermissionOverride) {
    prisma.userPermissionOverride.findMany = async () => [];
  }
  if (prisma.userSession) {
    prisma.userSession.create = async (args: any) => {
      const data = args?.data || {};
      const rec: MockSessionRecord = {
        id: mockSessionSeq++,
        sessionId: data.sessionId || `mock-sid-${crypto.randomUUID()}`,
        userId: Number(data.userId),
        tokenHash: String(data.tokenHash || ''),
        revokedAt: data.revokedAt ?? null,
        expiresAt: data.expiresAt ? new Date(data.expiresAt) : new Date(Date.now() + 3600_000),
        lastActiveAt: data.lastActiveAt ? new Date(data.lastActiveAt) : new Date(),
      };
      mockSessions.set(rec.sessionId, rec);
      return rec;
    };
    prisma.userSession.findUnique = async (args: any) => {
      const sid = args?.where?.sessionId;
      if (sid && mockSessions.has(sid)) {
        return { ...mockSessions.get(sid)! };
      }
      return null;
    };
    prisma.userSession.findFirst = async (args: any) => {
      const sid = args?.where?.sessionId;
      const uid = args?.where?.userId;
      if (sid && mockSessions.has(sid)) {
        const rec = mockSessions.get(sid)!;
        if (uid === undefined || rec.userId === uid) return { ...rec };
      }
      return null;
    };
    prisma.userSession.findMany = async (args: any) => {
      const uid = args?.where?.userId;
      return Array.from(mockSessions.values()).filter((r) =>
        (uid === undefined || r.userId === uid) && !r.revokedAt
      );
    };
    prisma.userSession.update = async (args: any) => {
      const sid = args?.where?.sessionId;
      const existing = sid ? mockSessions.get(sid) : undefined;
      if (existing) {
        Object.assign(existing, args?.data || {});
        return { ...existing };
      }
      return { ...args?.data };
    };
    prisma.userSession.updateMany = async (args: any) => {
      let count = 0;
      const where = args?.where || {};
      for (const rec of mockSessions.values()) {
        if (where.userId !== undefined && rec.userId !== where.userId) continue;
        if (where.sessionId && typeof where.sessionId === 'string' && rec.sessionId !== where.sessionId) continue;
        if (where.sessionId && typeof where.sessionId === 'object' && where.sessionId.not && rec.sessionId === where.sessionId.not) continue;
        if (where.revokedAt === null && rec.revokedAt !== null) continue;
        Object.assign(rec, args?.data || {});
        count++;
      }
      return { count };
    };
  }
  if (prisma.auditLog) {
    prisma.auditLog.create = async (args: any) => ({ id: 1, ...args?.data });
  }
  if (prisma.staffProfile) {
    prisma.staffProfile.create = async (args: any) => ({ id: 1, ...args?.data });
    prisma.staffProfile.upsert = async (args: any) => ({ id: 1, ...args?.create });
  }
  if (prisma.ticketHistory) {
    prisma.ticketHistory.create = async (args: any) => ({ id: 1, createdAt: new Date(), ...args?.data });
    prisma.ticketHistory.findMany = async () => [];
  }
  if (prisma.ticketQuote) {
    prisma.ticketQuote.findFirst = async () => null;
  }
  if (prisma.buildingConfig) {
    prisma.buildingConfig.findUnique = async () => null;
  }
  if (prisma.householdMember) {
    prisma.householdMember.findMany = async () => [];
    prisma.householdMember.count = async () => 0;
    prisma.householdMember.updateMany = async () => ({ count: 0 });
  }
  if (prisma.vehicle) {
    prisma.vehicle.findMany = async () => [];
    prisma.vehicle.count = async () => 0;
  }
  if (prisma.buildingDocument) {
    prisma.buildingDocument.findMany = async () => [];
    prisma.buildingDocument.count = async () => 0;
  }

  return () => {
    clearMockSessions();
    if (prisma.rolePermission) prisma.rolePermission.findMany = originals.rolePermissionFindMany;
    if (prisma.departmentPermission) prisma.departmentPermission.findMany = originals.departmentPermissionFindMany;
    if (prisma.userPermissionOverride) prisma.userPermissionOverride.findMany = originals.userPermissionOverrideFindMany;
    if (prisma.userSession) {
      prisma.userSession.create = originals.userSessionCreate;
      prisma.userSession.findUnique = originals.userSessionFindUnique;
      prisma.userSession.findFirst = originals.userSessionFindFirst;
      prisma.userSession.findMany = originals.userSessionFindMany;
      prisma.userSession.update = originals.userSessionUpdate;
      prisma.userSession.updateMany = originals.userSessionUpdateMany;
    }
    if (prisma.auditLog) prisma.auditLog.create = originals.auditLogCreate;
    if (prisma.staffProfile) {
      prisma.staffProfile.create = originals.staffProfileCreate;
      prisma.staffProfile.upsert = originals.staffProfileUpsert;
    }
    if (prisma.ticketHistory) {
      prisma.ticketHistory.create = originals.ticketHistoryCreate;
      prisma.ticketHistory.findMany = originals.ticketHistoryFindMany;
    }
    if (prisma.ticketQuote) prisma.ticketQuote.findFirst = originals.ticketQuoteFindFirst;
    if (prisma.buildingConfig) prisma.buildingConfig.findUnique = originals.buildingConfigFindUnique;
    if (prisma.householdMember) {
      prisma.householdMember.findMany = originals.householdMemberFindMany;
      prisma.householdMember.count = originals.householdMemberCount;
      prisma.householdMember.updateMany = originals.householdMemberUpdateMany;
    }
    if (prisma.vehicle) {
      prisma.vehicle.findMany = originals.vehicleFindMany;
      prisma.vehicle.count = originals.vehicleCount;
    }
    if (prisma.buildingDocument) {
      prisma.buildingDocument.findMany = originals.buildingDocumentFindMany;
      prisma.buildingDocument.count = originals.buildingDocumentCount;
    }
  };
}
