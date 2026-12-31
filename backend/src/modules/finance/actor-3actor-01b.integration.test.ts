// =========================================================================
// SUITE 23/23: ACTOR-3ACTOR-01B ACCEPTANCE CLOSURE
//   - Part A (AUD-F01): Disposable PG16 pre-seeded migration proof for
//     20270107000000 + 20270107010000 (BQT user/session/override/perms,
//     PENDING_BQT_APPROVAL -> PENDING_ADMIN_APPROVAL, audit trails,
//     threshold preservation, idempotency).
//   - Part B (AUD-F02): Budget rejection Maker-Checker & concurrency.
//   - Part C (AUD-F04): Submitter identity tracking on Invoice, Budget,
//     Contract, FeeTariff (creator/submitter Maker-Checker, anti-spoof,
//     PUT immutability, historical NULL submitter compatibility).
//   - Part D (AUD-F06): Over-threshold ExpenseVoucher void authorization
//     (PENDING_ADMIN_APPROVAL, legacy PENDING_BQT_APPROVAL, below-threshold
//     control, concurrent void vs approve).
// =========================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import express from 'express';
import {
  BudgetStatus,
  ContractStatus,
  ExpenseVoucherStatus,
  FeeRateBasis,
  FeeTariffStatus,
  InvoiceLineCategory,
  InvoiceWorkflowStatus,
  PermissionOverrideEffect,
  Prisma,
  PrismaClient,
  Role,
  RoomStatus,
  StaffDepartment,
  VendorStatus,
} from '@prisma/client';
import rootRouter from '../../app.module';
import { getJwtSecret } from '../../common/middleware/auth';
import { hashPassword } from '../../common/utils/security';
import { resetAllRateLimiters } from '../../common/middleware/rate-limit';
import { createTestSessionToken, ResourceTracker } from '../../test/integration-setup';

export interface IntegrationTestResult {
  passed: number;
  failed: number;
}

export async function runActor3Actor01BIntegrationTests(
  prisma: PrismaClient,
  tracker: ResourceTracker
): Promise<IntegrationTestResult> {
  console.log('\n======================================================');
  console.log('🧪 SUITE 23/23: ACTOR-3ACTOR-01B (AUD-F01, F02, F04, F06)');
  console.log('======================================================');

  let passed = 0;
  let failed = 0;
  const assert = (cond: boolean, label: string, detail?: string) => {
    if (cond) {
      passed++;
      console.log(`  ✅ [PASS] ${label}`);
    } else {
      failed++;
      console.error(`  ❌ [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
    }
  };

  resetAllRateLimiters();
  const RUN = `A3B${Date.now().toString(36).slice(-5)}`.toUpperCase();
  const pwHash = await hashPassword('Test@12345');

  const app = express();
  app.use(express.json());
  app.use('/api', rootRouter);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;

  const callApi = async (
    method: string,
    urlPath: string,
    token?: string,
    body?: any
  ): Promise<{ status: number; body: any }> =>
    new Promise((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: `/api${urlPath}`,
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(payload !== undefined
              ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed: any = null;
            try {
              parsed = raw ? JSON.parse(raw) : null;
            } catch {
              parsed = raw;
            }
            resolve({ status: res.statusCode || 0, body: parsed });
          });
        }
      );
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });

  const createdBudgetIds: number[] = [];
  const createdExpenseIds: number[] = [];
  const createdContractIds: number[] = [];
  const createdVendorIds: number[] = [];
  const createdTariffIds: number[] = [];
  const createdInvoiceIds: number[] = [];
  const createdRoomIds: number[] = [];
  const createdOverrideIds: number[] = [];
  let savedThresholds: any = null;

  try {
    // =========================================================================
    // PART A — AUD-F01: DISPOSABLE PG16 PRE-SEEDED MIGRATION PROOF
    // =========================================================================
    console.log('\n--- Part A: AUD-F01 Disposable PG16 Migration Proof (20270107000000 + 20270107010000) ---');
    const adminDbUrlRaw = process.env.MIGRATION_TEST_ADMIN_DATABASE_URL || '';
    if (!adminDbUrlRaw) {
      const msg = 'AUD-F01: MIGRATION_TEST_ADMIN_DATABASE_URL is required to test 20270107000000/20270107010000 on disposable PG16 DB';
      if (process.env.CI === 'true') {
        assert(false, msg);
      } else {
        console.warn(`  ⚠️ [SKIP-LOCAL] ${msg}`);
      }
    } else {
      const adminUrl = new URL(adminDbUrlRaw);
      const dispDbName = `apartment_3actor_mig_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PGPASSWORD: decodeURIComponent(adminUrl.password || ''),
        PGCLIENTENCODING: 'UTF8',
      };
      const psqlArgs = (dbName: string) => [
        '-v', 'ON_ERROR_STOP=1',
        '-h', adminUrl.hostname,
        '-p', adminUrl.port || '5432',
        '-U', decodeURIComponent(adminUrl.username),
        '-d', dbName,
      ];
      const runSql = (dbName: string, sql: string): string =>
        execFileSync('psql', [...psqlArgs(dbName), '-t', '-A', '-F', '|'], {
          env: baseEnv,
          input: sql,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        }).trim();
      const runSqlFile = (dbName: string, filePath: string): void => {
        execFileSync('psql', [...psqlArgs(dbName), '-f', filePath], {
          env: baseEnv,
          stdio: 'pipe',
        });
      };

      const migrationsRoot = path.resolve(__dirname, '../../database/migrations');
      const enumMigDir = '20270107000000_actor_3actor_add_pending_admin_approval_enum';
      const decomMigDir = '20270107010000_actor_3actor_decommission_bqt_and_admin_finance';
      const predecessorDirs = fs
        .readdirSync(migrationsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name < enumMigDir)
        .map((d) => d.name)
        .sort();
      const maintenanceDb = adminUrl.pathname.replace(/^\//, '') || 'postgres';

      try {
        runSql(maintenanceDb, `CREATE DATABASE "${dispDbName}" ENCODING 'UTF8';`);
        for (const dir of predecessorDirs) {
          const sqlFile = path.join(migrationsRoot, dir, 'migration.sql');
          if (fs.existsSync(sqlFile)) {
            runSqlFile(dispDbName, sqlFile);
          }
        }

        // Seed realistic legacy pre-migration fixtures via raw SQL (zero dependency on future columns)
        const escapedHash = pwHash.replace(/'/g, "''");
        runSql(
          dispDbName,
          `
INSERT INTO "BuildingConfig" ("id", "buildingName", "timezone", "approvalThresholds", "updatedAt")
VALUES (
  1,
  'Legacy Pre-Migration Building',
  'Asia/Ho_Chi_Minh',
  '{"expenseAdminMax": 5000000, "requireBqtAbove": 20000000, "invoiceBqtAbove": 18000000, "adjustmentBqtAbove": 4500000, "reversalBqtAbove": 4000000}'::jsonb,
  NOW()
)
ON CONFLICT ("id") DO UPDATE
SET "approvalThresholds" = EXCLUDED."approvalThresholds";

INSERT INTO "User" ("username", "password", "fullName", "role", "isActive", "isApproved", "tokenVersion", "updatedAt")
VALUES ('legacy_admin', '${escapedHash}', 'Legacy Admin', 'ADMIN', true, true, 1, NOW());

INSERT INTO "User" ("username", "password", "fullName", "role", "department", "isActive", "isApproved", "tokenVersion", "updatedAt")
VALUES ('legacy_acct', '${escapedHash}', 'Legacy Accounting', 'STAFF', 'ACCOUNTING', true, true, 1, NOW());

INSERT INTO "User" ("username", "password", "fullName", "role", "isActive", "isApproved", "tokenVersion", "updatedAt")
VALUES ('legacy_bqt', '${escapedHash}', 'Legacy BQT Member', 'BQT', true, true, 1, NOW());

INSERT INTO "UserSession" ("sessionId", "userId", "tokenHash", "expiresAt")
SELECT 'legacy-bqt-sid-1', u."id", 'hash_legacy_bqt_session_1', NOW() + interval '1 day'
FROM "User" u WHERE u."username" = 'legacy_bqt';

-- Ensure legacy BQT has at least one RolePermission (remove finance.approve from ADMIN to prove Part 2 grants ONLY finance.approve)
DELETE FROM "RolePermission"
WHERE "role" = 'ADMIN'
  AND "permissionId" IN (SELECT "id" FROM "Permission" WHERE "key" = 'finance.approve');

INSERT INTO "RolePermission" ("role", "permissionId")
SELECT 'BQT'::"Role", p."id"
FROM "Permission" p
WHERE p."key" IN ('finance.approve', 'expenses.approve', 'budgets.approve')
ON CONFLICT ("role", "permissionId") DO NOTHING;

INSERT INTO "UserPermissionOverride" ("userId", "permissionId", "effect", "reason", "grantedById", "updatedAt")
SELECT b."id", p."id", 'GRANT'::"PermissionOverrideEffect", 'Legacy BQT test override', a."id", NOW()
FROM "User" b, "User" a, "Permission" p
WHERE b."username" = 'legacy_bqt' AND a."username" = 'legacy_admin' AND p."key" = 'reports.financial.view';

INSERT INTO "AuditLog" ("actorUserId", "actorRole", "action", "entityType", "entityId", "severity", "reason", "createdAt")
SELECT b."id", 'BQT'::"Role", 'AUTH_LOGOUT', 'UserSession', 'legacy-hist-1', 'INFO'::"AuditSeverity", 'Pre-migration BQT history', NOW()
FROM "User" b WHERE b."username" = 'legacy_bqt';

INSERT INTO "Vendor" ("vendorCode", "legalName", "serviceCategories", "status", "createdById", "updatedAt")
SELECT 'VEND-MIG-1', 'Legacy Elevator Co', ARRAY['ELEVATOR']::text[], 'ACTIVE'::"VendorStatus", a."id", NOW()
FROM "User" a WHERE a."username" = 'legacy_acct';

INSERT INTO "Contract" ("contractNumber", "vendorId", "name", "contractType", "startDate", "endDate", "contractValue", "status", "createdById", "updatedAt")
SELECT 'HD-MIG-1', v."id", 'Legacy Maintenance Contract', 'MAINTENANCE', '2026-01-01', '2027-01-01', 120000000.00, 'ACTIVE'::"ContractStatus", a."id", NOW()
FROM "Vendor" v, "User" a WHERE v."vendorCode" = 'VEND-MIG-1' AND a."username" = 'legacy_acct';

INSERT INTO "ExpenseVoucher" ("voucherNumber", "expenseDate", "period", "category", "vendorId", "contractId", "description", "amount", "status", "createdById", "updatedAt")
SELECT 'PC-MIG-BQT-1', '2026-12-10', '2026-12', 'MAINTENANCE', v."id", c."id", 'Pending BQT elevator overhaul', 15000000.00, 'PENDING_BQT_APPROVAL'::"ExpenseVoucherStatus", a."id", '2026-12-10T01:00:00Z'
FROM "Vendor" v, "Contract" c, "User" a WHERE v."vendorCode" = 'VEND-MIG-1' AND c."contractNumber" = 'HD-MIG-1' AND a."username" = 'legacy_acct';

INSERT INTO "ExpenseVoucher" ("voucherNumber", "expenseDate", "period", "category", "description", "amount", "status", "createdById", "updatedAt")
SELECT 'PC-MIG-BQT-2', '2026-12-12', '2026-12', 'SECURITY', 'Pending BQT CCTV replacement', 8500000.00, 'PENDING_BQT_APPROVAL'::"ExpenseVoucherStatus", a."id", '2026-12-12T01:00:00Z'
FROM "User" a WHERE a."username" = 'legacy_acct';

INSERT INTO "ExpenseVoucher" ("voucherNumber", "expenseDate", "period", "category", "description", "amount", "status", "createdById", "updatedAt")
SELECT 'PC-MIG-DRAFT', '2026-12-15', '2026-12', 'UTILITIES', 'Control draft voucher', 1200000.00, 'DRAFT'::"ExpenseVoucherStatus", a."id", '2026-12-15T01:00:00Z'
FROM "User" a WHERE a."username" = 'legacy_acct';
          `
        );

        const beforeThresholds = runSql(dispDbName, `SELECT "approvalThresholds"::text FROM "BuildingConfig" WHERE "id" = 1;`);
        const beforeAdminPermCount = Number(runSql(dispDbName, `SELECT count(*) FROM "RolePermission" WHERE "role" = 'ADMIN';`));
        const beforeBqtRpCount = Number(runSql(dispDbName, `SELECT count(*) FROM "RolePermission" WHERE "role" = 'BQT';`));
        const beforeBqtOvCount = Number(runSql(dispDbName, `SELECT count(*) FROM "UserPermissionOverride" uo JOIN "User" u ON u."id" = uo."userId" WHERE u."role" = 'BQT';`));
        const beforeActiveSess = Number(runSql(dispDbName, `SELECT count(*) FROM "UserSession" s JOIN "User" u ON u."id" = s."userId" WHERE u."role" = 'BQT' AND s."revokedAt" IS NULL;`));
        const beforePendingBqt = Number(runSql(dispDbName, `SELECT count(*) FROM "ExpenseVoucher" WHERE "status" = 'PENDING_BQT_APPROVAL';`));
        assert(
          beforeBqtRpCount >= 3 && beforeBqtOvCount === 1 && beforeActiveSess === 1 && beforePendingBqt === 2,
          'AUD-F01-PRE: Disposable PG16 DB seeded with active BQT user, session, RolePermission, override & 2 PENDING_BQT_APPROVAL vouchers',
          `bqtRp=${beforeBqtRpCount} bqtOv=${beforeBqtOvCount} sess=${beforeActiveSess} pendingBqt=${beforePendingBqt}`
        );

        // Execute the REAL ACTOR-3ACTOR-01 migrations in exact sequential order
        runSqlFile(dispDbName, path.join(migrationsRoot, enumMigDir, 'migration.sql'));
        runSqlFile(dispDbName, path.join(migrationsRoot, decomMigDir, 'migration.sql'));

        const bqtUserRow = runSql(dispDbName, `SELECT "username", "isActive"::text, "tokenVersion"::text FROM "User" WHERE "role" = 'BQT';`);
        const afterBqtRp = Number(runSql(dispDbName, `SELECT count(*) FROM "RolePermission" WHERE "role" = 'BQT';`));
        const afterBqtOv = Number(runSql(dispDbName, `SELECT count(*) FROM "UserPermissionOverride" uo JOIN "User" u ON u."id" = uo."userId" WHERE u."role" = 'BQT';`));
        const afterAdminPermCount = Number(runSql(dispDbName, `SELECT count(*) FROM "RolePermission" WHERE "role" = 'ADMIN';`));
        const afterAdminFinApprove = Number(runSql(dispDbName, `SELECT count(*) FROM "RolePermission" rp JOIN "Permission" p ON p."id" = rp."permissionId" WHERE rp."role" = 'ADMIN' AND p."key" = 'finance.approve';`));
        const afterRevokedSess = Number(runSql(dispDbName, `SELECT count(*) FROM "UserSession" s JOIN "User" u ON u."id" = s."userId" WHERE u."role" = 'BQT' AND s."revokedAt" IS NOT NULL AND s."revokeReason" = 'BQT_ROLE_DECOMMISSIONED';`));
        const afterActiveSess = Number(runSql(dispDbName, `SELECT count(*) FROM "UserSession" s JOIN "User" u ON u."id" = s."userId" WHERE u."role" = 'BQT' AND s."revokedAt" IS NULL;`));
        const histAudit = Number(runSql(dispDbName, `SELECT count(*) FROM "AuditLog" WHERE "actorRole" = 'BQT' AND "action" = 'AUTH_LOGOUT';`));

        assert(
          bqtUserRow === 'legacy_bqt|false|2' &&
            afterBqtRp === 0 &&
            afterBqtOv === 0 &&
            afterActiveSess === 0 &&
            afterRevokedSess === 1 &&
            afterAdminFinApprove === 1 &&
            afterAdminPermCount === beforeAdminPermCount + 1 &&
            histAudit === 1,
          'AUD-F01-POST-1: BQT account preserved+disabled (tokenVersion 1->2), sessions revoked, perms/overrides removed, ADMIN granted ONLY finance.approve, history intact',
          `bqt=${bqtUserRow} rp=${afterBqtRp} ov=${afterBqtOv} actSess=${afterActiveSess} revSess=${afterRevokedSess} admDelta=${afterAdminPermCount - beforeAdminPermCount} hist=${histAudit}`
        );

        const exp1 = runSql(
          dispDbName,
          `SELECT e."status"::text, e."amount"::text, e."period", e."category", e."description", v."vendorCode", c."contractNumber", u."username", e."submittedById" IS NULL, (e."updatedAt" > '2026-12-10T01:00:00Z'::timestamp)::text FROM "ExpenseVoucher" e JOIN "Vendor" v ON v."id" = e."vendorId" JOIN "Contract" c ON c."id" = e."contractId" JOIN "User" u ON u."id" = e."createdById" WHERE e."voucherNumber" = 'PC-MIG-BQT-1';`
        );
        const exp2 = runSql(
          dispDbName,
          `SELECT e."status"::text, e."amount"::text, e."period", e."category", e."description", u."username", e."submittedById" IS NULL FROM "ExpenseVoucher" e JOIN "User" u ON u."id" = e."createdById" WHERE e."voucherNumber" = 'PC-MIG-BQT-2';`
        );
        const expDraft = runSql(dispDbName, `SELECT "status"::text, "amount"::text FROM "ExpenseVoucher" WHERE "voucherNumber" = 'PC-MIG-DRAFT';`);
        const pendingBqtAfter = Number(runSql(dispDbName, `SELECT count(*) FROM "ExpenseVoucher" WHERE "status" = 'PENDING_BQT_APPROVAL';`));
        const pendingAdminAfter = Number(runSql(dispDbName, `SELECT count(*) FROM "ExpenseVoucher" WHERE "status" = 'PENDING_ADMIN_APPROVAL';`));
        const totalExpAfter = Number(runSql(dispDbName, `SELECT count(*) FROM "ExpenseVoucher";`));

        assert(
          totalExpAfter === 3 &&
            pendingBqtAfter === 0 &&
            pendingAdminAfter === 2 &&
            exp1 === 'PENDING_ADMIN_APPROVAL|15000000.00|2026-12|MAINTENANCE|Pending BQT elevator overhaul|VEND-MIG-1|HD-MIG-1|legacy_acct|t|true' &&
            exp2 === 'PENDING_ADMIN_APPROVAL|8500000.00|2026-12|SECURITY|Pending BQT CCTV replacement|legacy_acct|t' &&
            expDraft === 'DRAFT|1200000.00',
          'AUD-F01-POST-2: Both PENDING_BQT_APPROVAL vouchers transitioned to PENDING_ADMIN_APPROVAL with all business fields/FKs unchanged and control DRAFT untouched',
          `tot=${totalExpAfter} pBqt=${pendingBqtAfter} pAdm=${pendingAdminAfter} exp1=${exp1} exp2=${exp2}`
        );

        const decomAuditCount = Number(runSql(dispDbName, `SELECT count(*) FROM "AuditLog" WHERE "action" = 'BQT_USER_DECOMMISSIONED' AND "entityType" = 'User' AND "beforeData"->>'isActive' = 'true' AND "afterData"->>'isActive' = 'false';`));
        const migAuditCount = Number(runSql(dispDbName, `SELECT count(*) FROM "AuditLog" WHERE "action" = 'EXPENSE_VOUCHER_MIGRATED_TO_ADMIN_APPROVAL' AND "entityType" = 'ExpenseVoucher' AND "beforeData"->>'status' = 'PENDING_BQT_APPROVAL' AND "afterData"->>'status' = 'PENDING_ADMIN_APPROVAL';`));
        const afterThresholds = runSql(dispDbName, `SELECT "approvalThresholds"::text FROM "BuildingConfig" WHERE "id" = 1;`);
        assert(
          decomAuditCount === 1 && migAuditCount === 2 && afterThresholds === beforeThresholds,
          'AUD-F01-POST-3: AuditLog records BQT_USER_DECOMMISSIONED (1) & EXPENSE_VOUCHER_MIGRATED_TO_ADMIN_APPROVAL (2) with exact before/afterData; BuildingConfig thresholds preserved identically',
          `decom=${decomAuditCount} mig=${migAuditCount} threshEq=${afterThresholds === beforeThresholds}`
        );

        // Idempotency check: re-run Part 2 migration SQL -> zero duplicate audit entries
        runSqlFile(dispDbName, path.join(migrationsRoot, decomMigDir, 'migration.sql'));
        const decomAuditIdem = Number(runSql(dispDbName, `SELECT count(*) FROM "AuditLog" WHERE "action" = 'BQT_USER_DECOMMISSIONED';`));
        const migAuditIdem = Number(runSql(dispDbName, `SELECT count(*) FROM "AuditLog" WHERE "action" = 'EXPENSE_VOUCHER_MIGRATED_TO_ADMIN_APPROVAL';`));
        assert(
          decomAuditIdem === 1 && migAuditIdem === 2,
          'AUD-F01-IDEM: Re-running 20270107010000 produces zero duplicate AuditLog events',
          `decom=${decomAuditIdem} mig=${migAuditIdem}`
        );
      } finally {
        try {
          runSql(maintenanceDb, `DROP DATABASE IF EXISTS "${dispDbName}" WITH (FORCE);`);
        } catch {
          // ignore if creation failed
        }
      }
    }

    // =========================================================================
    // SHARED FIXTURES FOR PARTS B, C, D
    // =========================================================================
    const mkUser = async (suffix: string, role: Role, department: StaffDepartment | null = null) => {
      const user = await prisma.user.create({
        data: {
          username: `${RUN}_${suffix}`.toLowerCase(),
          password: pwHash,
          fullName: `${RUN} ${suffix}`,
          role,
          department,
          isActive: true,
          isApproved: true,
        },
      });
      tracker.trackUser(user.id);
      const token = await createTestSessionToken(prisma, user, getJwtSecret());
      return { user, token };
    };

    const grantOverride = async (userId: number, permKey: string, grantedById: number) => {
      const perm = await prisma.permission.findUnique({ where: { key: permKey } });
      if (!perm) throw new Error(`Missing permission key: ${permKey}`);
      const ov = await prisma.userPermissionOverride.create({
        data: {
          userId,
          permissionId: perm.id,
          effect: PermissionOverrideEffect.GRANT,
          reason: `ACTOR-3ACTOR-01B temp grant ${permKey}`,
          grantedById,
        },
      });
      createdOverrideIds.push(ov.id);
      return ov;
    };
    const revokeOverride = async (userId: number, permKey: string, grantedById: number) => {
      const perm = await prisma.permission.findUnique({ where: { key: permKey } });
      if (!perm) throw new Error(`Missing permission key: ${permKey}`);
      const ov = await prisma.userPermissionOverride.create({
        data: {
          userId,
          permissionId: perm.id,
          effect: PermissionOverrideEffect.REVOKE,
          reason: `ACTOR-3ACTOR-01B temp revoke ${permKey}`,
          grantedById,
        },
      });
      createdOverrideIds.push(ov.id);
      return ov;
    };

    const admin1 = await mkUser('adm1', Role.ADMIN);
    const admin2 = await mkUser('adm2', Role.ADMIN);
    const adminNoFin = await mkUser('adm_nf', Role.ADMIN);
    await revokeOverride(adminNoFin.user.id, 'finance.approve', admin1.user.id);
    const acct = await mkUser('acct', Role.STAFF, StaffDepartment.ACCOUNTING);
    const ops = await mkUser('ops', Role.STAFF, StaffDepartment.OPERATIONS);
    const makerBudgetUser = await mkUser('mk_bud', Role.ADMIN);
    await grantOverride(makerBudgetUser.user.id, 'budgets.manage', admin1.user.id);

    const cfgRow = await prisma.buildingConfig.findUnique({ where: { id: 1 } });
    savedThresholds = cfgRow?.approvalThresholds ?? null;
    await prisma.buildingConfig.upsert({
      where: { id: 1 },
      update: {
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 20000000,
          invoiceBqtAbove: 20000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
          allowUnbudgetedExpenses: true,
        },
      },
      create: {
        id: 1,
        buildingName: 'A3B Test Building',
        approvalThresholds: {
          expenseAdminMax: 5000000,
          requireBqtAbove: 20000000,
          invoiceBqtAbove: 20000000,
          adjustmentBqtAbove: 5000000,
          reversalBqtAbove: 5000000,
          allowUnbudgetedExpenses: true,
        },
      },
    });

    // =========================================================================
    // PART B — AUD-F02: BUDGET REJECTION MAKER-CHECKER & CONCURRENCY
    // =========================================================================
    console.log('\n--- Part B: AUD-F02 Budget Rejection Maker-Checker ---');
    const b1Create = await callApi('POST', '/finance/budgets', makerBudgetUser.token, {
      fiscalYear: 2041,
      period: '2041-01',
      category: `A3B_BUD1_${RUN}`,
      allocatedAmount: 10000000,
    });
    const b1Id = b1Create.body?.data?.id;
    if (b1Id) createdBudgetIds.push(b1Id);
    await callApi('POST', `/finance/budgets/${b1Id}/submit`, makerBudgetUser.token, {});

    const creatorSelfReject = await callApi('POST', `/finance/budgets/${b1Id}/reject`, makerBudgetUser.token, {
      rejectionReason: 'Creator attempting self reject',
    });
    const staffNoPermReject = await callApi('POST', `/finance/budgets/${b1Id}/reject`, acct.token, {
      rejectionReason: 'Staff without budgets.approve',
    });
    const [rRej1, rRej2] = await Promise.all([
      callApi('POST', `/finance/budgets/${b1Id}/reject`, admin1.token, { rejectionReason: 'Thiếu bảng dự toán chi tiết #1' }),
      callApi('POST', `/finance/budgets/${b1Id}/reject`, admin2.token, { rejectionReason: 'Thiếu bảng dự toán chi tiết #2' }),
    ]);
    const rejStatuses = [rRej1.status, rRej2.status].sort();
    const b1Db = await prisma.budget.findUnique({ where: { id: b1Id } });
    const b1Audit = await prisma.auditLog.count({ where: { entityType: 'Budget', entityId: String(b1Id), action: 'BUDGET_REJECTED' } });
    assert(
      creatorSelfReject.status === 403 &&
        creatorSelfReject.body?.code === 'MAKER_CHECKER_VIOLATION' &&
        staffNoPermReject.status === 403 &&
        rejStatuses[0] === 200 &&
        rejStatuses[1] === 409 &&
        b1Db?.status === BudgetStatus.REJECTED &&
        Boolean(b1Db?.rejectionReason) &&
        b1Audit === 1,
      'AUD-F02: Budget reject blocks creator self-reject (403 MAKER_CHECKER_VIOLATION), blocks STAFF (403), and concurrent dual-ADMIN reject yields 1x200 / 1x409 with 1 AuditLog',
      `self=${creatorSelfReject.status}/${creatorSelfReject.body?.code} staff=${staffNoPermReject.status} conc=${rejStatuses.join(',')} audit=${b1Audit}`
    );

    // =========================================================================
    // PART C — AUD-F04: SUBMITTER TRACKING (INVOICE, BUDGET, CONTRACT, FEETARIFF)
    // =========================================================================
    console.log('\n--- Part C: AUD-F04 Submitter Tracking (Budget, Invoice, Contract, FeeTariff) ---');

    // C1. Budget (grant admin1 temp budgets.manage to submit STAFF draft)
    const b2Create = await callApi('POST', '/finance/budgets', acct.token, {
      fiscalYear: 2041,
      period: '2041-02',
      category: `A3B_BUD2_${RUN}`,
      allocatedAmount: 15000000,
      submittedById: admin2.user.id, // spoof attempt must be ignored
    });
    const b2Id = b2Create.body?.data?.id;
    if (b2Id) createdBudgetIds.push(b2Id);
    const b2BeforeSub = await prisma.budget.findUnique({ where: { id: b2Id } });
    await callApi('PUT', `/finance/budgets/${b2Id}`, acct.token, { note: 'Draft edit', submittedById: admin2.user.id });
    const budMgrOv = await grantOverride(admin1.user.id, 'budgets.manage', admin1.user.id);
    await callApi('POST', `/finance/budgets/${b2Id}/submit`, admin1.token, { submittedById: admin2.user.id });
    await prisma.userPermissionOverride.delete({ where: { id: budMgrOv.id } }).catch(() => {});
    const b2AfterSub = await prisma.budget.findUnique({ where: { id: b2Id } });
    const b2SubApprove = await callApi('POST', `/finance/budgets/${b2Id}/approve`, admin1.token, {});
    const b2SubReject = await callApi('POST', `/finance/budgets/${b2Id}/reject`, admin1.token, { rejectionReason: 'Submitter self-reject blocked' });
    const b2OkApprove = await callApi('POST', `/finance/budgets/${b2Id}/approve`, admin2.token, {});
    // Historical NULL submitter compatibility
    const bHist = await prisma.budget.create({
      data: {
        fiscalYear: 2041,
        period: '2041-03',
        category: `A3B_BUDH_${RUN}`,
        allocatedAmount: new Prisma.Decimal('5000000.00'),
        status: BudgetStatus.PENDING_APPROVAL,
        createdById: acct.user.id,
        submittedById: null,
      },
    });
    createdBudgetIds.push(bHist.id);
    const bHistOk = await callApi('POST', `/finance/budgets/${bHist.id}/approve`, admin2.token, {});
    assert(
      b2BeforeSub?.submittedById === null &&
        b2AfterSub?.submittedById === admin1.user.id &&
        b2AfterSub?.submittedAt !== null &&
        b2SubApprove.status === 403 &&
        b2SubReject.status === 403 &&
        b2OkApprove.status === 200 &&
        bHistOk.status === 200,
      'AUD-F04-BUDGET: Anti-spoof submitter persisted, submitter blocked from approve & reject (403), independent ADMIN approves (200), NULL historical compatible',
      `subId=${b2AfterSub?.submittedById} subApp=${b2SubApprove.status} subRej=${b2SubReject.status} ok=${b2OkApprove.status} hist=${bHistOk.status}`
    );

    // C2. Invoice
    const room = await prisma.room.create({
      data: { roomNumber: `A3B-${RUN}`, floor: 3, area: 70, status: RoomStatus.OCCUPIED },
    });
    tracker.trackRoom(room.id);
    createdRoomIds.push(room.id);
    const invCreate = await callApi('POST', '/invoices', acct.token, {
      roomId: room.id,
      month: '2041-04',
      managementFee: 1500000,
      submittedById: admin2.user.id,
    });
    const invId = invCreate.body?.data?.id;
    if (invId) {
      createdInvoiceIds.push(invId);
      tracker.trackInvoice(invId);
    }
    const invCreOv = await grantOverride(admin1.user.id, 'invoices.create', admin1.user.id);
    await callApi('POST', `/invoices/${invId}/submit`, admin1.token, { submittedById: admin2.user.id });
    await prisma.userPermissionOverride.delete({ where: { id: invCreOv.id } }).catch(() => {});
    const invAfterSub = await prisma.invoice.findUnique({ where: { id: invId } });
    const invSubApp = await callApi('POST', `/invoices/${invId}/approve`, admin1.token, {});
    const invOkApp = await callApi('POST', `/invoices/${invId}/approve`, admin2.token, {});
    assert(
      invAfterSub?.submittedById === admin1.user.id &&
        invAfterSub?.submittedAt !== null &&
        invSubApp.status === 403 &&
        invOkApp.status === 200 &&
        invOkApp.body?.data?.workflowStatus === InvoiceWorkflowStatus.ISSUED,
      'AUD-F04-INVOICE: Anti-spoof submitter persisted, submitter blocked from approve (403), independent ADMIN issues (200)',
      `subId=${invAfterSub?.submittedById} subApp=${invSubApp.status} ok=${invOkApp.status}`
    );

    // C3. Contract
    const vendor = await prisma.vendor.create({
      data: {
        vendorCode: `VA3B_${RUN}`,
        legalName: `A3B Vendor ${RUN}`,
        serviceCategories: ['CLEANING'],
        status: VendorStatus.ACTIVE,
        createdById: ops.user.id,
      },
    });
    createdVendorIds.push(vendor.id);
    const ctrCreate = await callApi('POST', '/contracts', ops.token, {
      contractNumber: `HDA3B-${RUN}`,
      vendorId: vendor.id,
      name: 'A3B Contract Test',
      contractType: 'CLEANING',
      startDate: '2041-01-01',
      endDate: '2042-01-01',
      contractValue: '50000000.00',
      submittedById: admin2.user.id,
    });
    const ctrId = ctrCreate.body?.data?.id;
    if (ctrId) createdContractIds.push(ctrId);
    const ctrCreOv = await grantOverride(admin1.user.id, 'contracts.create', admin1.user.id);
    await callApi('POST', `/contracts/${ctrId}/submit`, admin1.token, { submittedById: admin2.user.id });
    await prisma.userPermissionOverride.delete({ where: { id: ctrCreOv.id } }).catch(() => {});
    const ctrAfterSub = await prisma.contract.findUnique({ where: { id: ctrId } });
    const ctrSubApp = await callApi('POST', `/contracts/${ctrId}/approve`, admin1.token, {});
    const ctrSubRej = await callApi('POST', `/contracts/${ctrId}/reject`, admin1.token, { reason: 'Submitter self-reject blocked' });
    const ctrOkApp = await callApi('POST', `/contracts/${ctrId}/approve`, admin2.token, {});
    assert(
      ctrAfterSub?.submittedById === admin1.user.id &&
        ctrAfterSub?.submittedAt !== null &&
        ctrSubApp.status === 403 &&
        ctrSubRej.status === 403 &&
        ctrOkApp.status === 200 &&
        ctrOkApp.body?.data?.status === ContractStatus.ACTIVE,
      'AUD-F04-CONTRACT: Anti-spoof submitter persisted, submitter blocked from approve & reject (403), independent ADMIN activates (200)',
      `subId=${ctrAfterSub?.submittedById} subApp=${ctrSubApp.status} subRej=${ctrSubRej.status} ok=${ctrOkApp.status}`
    );

    // C4. FeeTariff
    const tarCreate = await callApi('POST', '/finance/tariffs', acct.token, {
      name: `A3B Tariff ${RUN}`,
      category: InvoiceLineCategory.OTHER,
      unit: 'm2',
      rateBasis: FeeRateBasis.PER_SQM,
      unitPrice: 12000,
      effectiveFrom: '2045-01-01',
      effectiveTo: '2045-12-31',
      submittedById: admin2.user.id,
    });
    const tarId = tarCreate.body?.data?.id;
    if (tarId) createdTariffIds.push(tarId);
    const tarCreOv = await grantOverride(admin1.user.id, 'tariffs.create', admin1.user.id);
    await callApi('POST', `/finance/tariffs/${tarId}/submit`, admin1.token, { submittedById: admin2.user.id });
    await prisma.userPermissionOverride.delete({ where: { id: tarCreOv.id } }).catch(() => {});
    const tarAfterSub = await prisma.feeTariff.findUnique({ where: { id: tarId } });
    const tarSubApp = await callApi('POST', `/finance/tariffs/${tarId}/approve`, admin1.token, {});
    const tarOkApp = await callApi('POST', `/finance/tariffs/${tarId}/approve`, admin2.token, {});
    assert(
      tarAfterSub?.submittedById === admin1.user.id &&
        tarAfterSub?.submittedAt !== null &&
        tarSubApp.status === 403 &&
        tarOkApp.status === 200 &&
        tarOkApp.body?.data?.status === FeeTariffStatus.ACTIVE,
      'AUD-F04-TARIFF: Anti-spoof submitter persisted, submitter blocked from approve (403), independent ADMIN activates (200)',
      `subId=${tarAfterSub?.submittedById} subApp=${tarSubApp.status} ok=${tarOkApp.status}`
    );

    // =========================================================================
    // PART D — AUD-F06: OVER-THRESHOLD EXPENSE VOID AUTHORIZATION & CONCURRENCY
    // =========================================================================
    console.log('\n--- Part D: AUD-F06 Over-Threshold Expense Void Authorization ---');
    const expOver = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-OV1`,
        expenseDate: new Date('2041-05-10T05:00:00.000Z'),
        period: '2041-05',
        category: 'MAINTENANCE',
        description: 'Over threshold void check',
        amount: new Prisma.Decimal('12000000.00'),
        status: ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL,
        createdById: acct.user.id,
        submittedById: admin1.user.id,
        submittedAt: new Date(),
      },
    });
    createdExpenseIds.push(expOver.id);
    const vNoFin = await callApi('POST', `/finance/expenses/${expOver.id}/void`, adminNoFin.token, { reason: 'Missing finance.approve' });
    const vSubSelf = await callApi('POST', `/finance/expenses/${expOver.id}/void`, admin1.token, { reason: 'Submitter self-void blocked' });
    const vOk = await callApi('POST', `/finance/expenses/${expOver.id}/void`, admin2.token, { reason: 'ADMIN độc lập hủy phiếu sai dự toán' });

    const expLeg = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-LEG`,
        expenseDate: new Date('2041-05-11T05:00:00.000Z'),
        period: '2041-05',
        category: 'MAINTENANCE',
        description: 'Legacy pending BQT void check',
        amount: new Prisma.Decimal('9000000.00'),
        status: ExpenseVoucherStatus.PENDING_BQT_APPROVAL,
        createdById: acct.user.id,
      },
    });
    createdExpenseIds.push(expLeg.id);
    const vLegNoFin = await callApi('POST', `/finance/expenses/${expLeg.id}/void`, adminNoFin.token, { reason: 'Cannot bypass on legacy status' });
    const vLegOk = await callApi('POST', `/finance/expenses/${expLeg.id}/void`, admin2.token, { reason: 'ADMIN độc lập hủy phiếu legacy' });

    const expLow = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-LOW`,
        expenseDate: new Date('2041-05-12T05:00:00.000Z'),
        period: '2041-05',
        category: 'UTILITIES',
        description: 'Below threshold void control',
        amount: new Prisma.Decimal('1000000.00'),
        status: ExpenseVoucherStatus.PENDING_APPROVAL,
        createdById: acct.user.id,
      },
    });
    createdExpenseIds.push(expLow.id);
    const vLowOk = await callApi('POST', `/finance/expenses/${expLow.id}/void`, adminNoFin.token, { reason: 'Hủy phiếu dưới ngưỡng hợp lệ' });

    const expRace = await prisma.expenseVoucher.create({
      data: {
        voucherNumber: `PC-${RUN}-RC`,
        expenseDate: new Date('2041-05-13T05:00:00.000Z'),
        period: '2041-05',
        category: 'MAINTENANCE',
        description: 'Concurrent void vs approve',
        amount: new Prisma.Decimal('11000000.00'),
        status: ExpenseVoucherStatus.PENDING_ADMIN_APPROVAL,
        createdById: acct.user.id,
      },
    });
    createdExpenseIds.push(expRace.id);
    const [rApp, rVoid] = await Promise.all([
      callApi('POST', `/finance/expenses/${expRace.id}/approve`, admin1.token, {
        allowUnbudgeted: true,
        unbudgetedReason: 'Race approve vs void test',
      }),
      callApi('POST', `/finance/expenses/${expRace.id}/void`, admin2.token, {
        reason: 'Race void vs approve test',
      }),
    ]);
    const raceFinal = await prisma.expenseVoucher.findUnique({ where: { id: expRace.id } });
    const voidAudit = await prisma.auditLog.count({ where: { entityType: 'ExpenseVoucher', entityId: String(expOver.id), action: 'EXPENSE_VOUCHER_VOIDED' } });

    assert(
      vNoFin.status === 403 &&
        vSubSelf.status === 403 &&
        vOk.status === 200 &&
        vOk.body?.data?.status === ExpenseVoucherStatus.VOIDED &&
        vLegNoFin.status === 403 &&
        vLegOk.status === 200 &&
        vLowOk.status === 200 &&
        voidAudit === 1 &&
        (raceFinal?.status === ExpenseVoucherStatus.APPROVED || raceFinal?.status === ExpenseVoucherStatus.VOIDED) &&
        [rApp.status, rVoid.status].every((s) => s === 200 || s === 409),
      'AUD-F06: Over-threshold void enforces finance.approve + Maker-Checker on PENDING_ADMIN_APPROVAL & legacy PENDING_BQT_APPROVAL, keeps below-threshold void working, and serializes approve/void race',
      `ov=${vNoFin.status}/${vSubSelf.status}/${vOk.status} leg=${vLegNoFin.status}/${vLegOk.status} low=${vLowOk.status} race=${rApp.status}/${rVoid.status}/${raceFinal?.status} audit=${voidAudit}`
    );
  } finally {
    if (savedThresholds !== null) {
      await prisma.buildingConfig
        .update({ where: { id: 1 }, data: { approvalThresholds: savedThresholds } })
        .catch(() => {});
    }
    if (createdOverrideIds.length) {
      await prisma.userPermissionOverride.deleteMany({ where: { id: { in: createdOverrideIds } } }).catch(() => {});
    }
    if (createdExpenseIds.length) {
      await prisma.expenseVoucher.deleteMany({ where: { id: { in: createdExpenseIds } } }).catch(() => {});
    }
    if (createdContractIds.length) {
      await prisma.contract.deleteMany({ where: { id: { in: createdContractIds } } }).catch(() => {});
    }
    if (createdVendorIds.length) {
      await prisma.vendor.deleteMany({ where: { id: { in: createdVendorIds } } }).catch(() => {});
    }
    if (createdTariffIds.length) {
      await prisma.feeTariff.deleteMany({ where: { id: { in: createdTariffIds } } }).catch(() => {});
    }
    if (createdBudgetIds.length) {
      await prisma.budget.deleteMany({ where: { id: { in: createdBudgetIds } } }).catch(() => {});
    }
    if (createdInvoiceIds.length) {
      await prisma.invoiceLineItem.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } }).catch(() => {});
      await prisma.invoice.deleteMany({ where: { id: { in: createdInvoiceIds } } }).catch(() => {});
    }
    if (createdRoomIds.length) {
      await prisma.room.deleteMany({ where: { id: { in: createdRoomIds } } }).catch(() => {});
    }
    server.close();
  }

  console.log(`\n📊 SUITE 23/23 (ACTOR-3ACTOR-01B): ${passed} ĐẠT (PASS) | ${failed} THẤT BẠI (FAIL)`);
  return { passed, failed };
}
