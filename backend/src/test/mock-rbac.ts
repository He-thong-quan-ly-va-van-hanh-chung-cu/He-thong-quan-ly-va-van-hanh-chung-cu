// =========================================================================
// HERMETIC UNIT-TEST STUB HELPER CHO CÁC BẢNG MỚI PROMPT 2
// CHỈ DÙNG TRONG *.test.ts (KHÔNG BAO GIỜ import trong production source)
// Giúp unit tests mock prisma.user.* không bị chạm PostgreSQL thật cho RBAC/Session/AuditLog.
// =========================================================================

export function installUnitTestRbacStubs(prisma: any): () => void {
  const originals = {
    rolePermissionFindMany: prisma.rolePermission?.findMany,
    departmentPermissionFindMany: prisma.departmentPermission?.findMany,
    userPermissionOverrideFindMany: prisma.userPermissionOverride?.findMany,
    userSessionCreate: prisma.userSession?.create,
    userSessionFindUnique: prisma.userSession?.findUnique,
    userSessionUpdate: prisma.userSession?.update,
    userSessionUpdateMany: prisma.userSession?.updateMany,
    auditLogCreate: prisma.auditLog?.create,
    staffProfileCreate: prisma.staffProfile?.create,
    staffProfileUpsert: prisma.staffProfile?.upsert,
  };

  if (prisma.rolePermission) {
    prisma.rolePermission.findMany = async () => [];
  }
  if (prisma.departmentPermission) {
    prisma.departmentPermission.findMany = async () => [];
  }
  if (prisma.userPermissionOverride) {
    prisma.userPermissionOverride.findMany = async () => [];
  }
  if (prisma.userSession) {
    prisma.userSession.create = async (args: any) => ({ id: 1, ...args?.data });
    prisma.userSession.findUnique = async () => null;
    prisma.userSession.update = async (args: any) => ({ ...args?.data });
    prisma.userSession.updateMany = async () => ({ count: 0 });
  }
  if (prisma.auditLog) {
    prisma.auditLog.create = async (args: any) => ({ id: 1, ...args?.data });
  }
  if (prisma.staffProfile) {
    prisma.staffProfile.create = async (args: any) => ({ id: 1, ...args?.data });
    prisma.staffProfile.upsert = async (args: any) => ({ id: 1, ...args?.create });
  }

  return () => {
    if (prisma.rolePermission) prisma.rolePermission.findMany = originals.rolePermissionFindMany;
    if (prisma.departmentPermission) prisma.departmentPermission.findMany = originals.departmentPermissionFindMany;
    if (prisma.userPermissionOverride) prisma.userPermissionOverride.findMany = originals.userPermissionOverrideFindMany;
    if (prisma.userSession) {
      prisma.userSession.create = originals.userSessionCreate;
      prisma.userSession.findUnique = originals.userSessionFindUnique;
      prisma.userSession.update = originals.userSessionUpdate;
      prisma.userSession.updateMany = originals.userSessionUpdateMany;
    }
    if (prisma.auditLog) prisma.auditLog.create = originals.auditLogCreate;
    if (prisma.staffProfile) {
      prisma.staffProfile.create = originals.staffProfileCreate;
      prisma.staffProfile.upsert = originals.staffProfileUpsert;
    }
  };
}
