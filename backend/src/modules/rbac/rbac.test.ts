// =========================================================================
// KIỂM THỬ ĐƠN VỊ RBAC, DEMO LOCKDOWN, AUDIT REDACTION & BUILDING CONFIG
// Prompt 2/10 — Security Lockdown & Least-Privilege Verification
// Chạy bằng: npx ts-node src/modules/rbac/rbac.test.ts
// =========================================================================

import { PermissionOverrideEffect, Role, StaffDepartment } from '@prisma/client';
import { isDemoModeAllowed } from '../../common/middleware/auth';
import {
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_KEY_SET,
} from './rbac.catalog';
import {
  computeEffectivePermissions,
  enforceMakerChecker,
  getFallbackBasePermissions,
  resolveEffectivePermissions,
} from './rbac.service';
import { redactAuditPayload } from '../audit/audit.redaction';
import {
  mergeApprovalThresholds,
  sanitizePublicBuildingConfig,
  validateBuildingConfigInput,
} from '../settings/settings.service';

let passCount = 0;
let failCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passCount++;
  } else {
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` -> ${detail}` : ''}`);
    failCount++;
  }
}

console.log('\n======================================================');
console.log('🧪 BẮT ĐẦU KIỂM THỬ ĐƠN VỊ RBAC, DEMO LOCKDOWN & AUDIT');
console.log('======================================================\n');

// 1. Demo Mode Lockdown (DEF-01)
console.log('1. Demo Mode Fail-Closed Matrix (DEF-01):');
assert(isDemoModeAllowed('production', undefined) === false, 'production + unset -> false');
assert(isDemoModeAllowed('production', 'true') === false, 'production + ENABLE_DEMO_MODE=true -> false (locked)');
assert(isDemoModeAllowed('staging', 'true') === false, 'staging + ENABLE_DEMO_MODE=true -> false (locked)');
assert(isDemoModeAllowed(undefined, 'true') === false, 'unset NODE_ENV + ENABLE_DEMO_MODE=true -> false (fail-closed)');
assert(isDemoModeAllowed('', 'true') === false, 'empty NODE_ENV + ENABLE_DEMO_MODE=true -> false (fail-closed)');
assert(isDemoModeAllowed('qa', 'true') === false, 'unknown NODE_ENV=qa + ENABLE_DEMO_MODE=true -> false');
assert(isDemoModeAllowed('development', undefined) === false, 'development + unset -> false');
assert(isDemoModeAllowed('development', 'false') === false, 'development + false -> false');
assert(isDemoModeAllowed('development', 'true') === true, 'development + true -> true');
assert(isDemoModeAllowed('test', undefined) === true, 'test + unset -> true');
assert(isDemoModeAllowed('test', 'true') === true, 'test + true -> true');
assert(isDemoModeAllowed('test', 'false') === false, 'test + false -> false');

// 2. Permission Catalog & Least-Privilege Defaults (DEF-03)
console.log('\n2. Permission Catalog & ADMIN Least-Privilege (DEF-03):');
assert(PERMISSION_CATALOG.length === 158, `Catalog có đúng 158 mã quyền chuẩn (thực tế: ${PERMISSION_CATALOG.length})`);
assert(!PERMISSION_KEY_SET.has('*') && !PERMISSION_KEY_SET.has('ALL_PERMISSIONS'), 'Không tồn tại wildcard * hay ALL_PERMISSIONS');

const adminDefaults = new Set(DEFAULT_ROLE_PERMISSIONS[Role.ADMIN]);
const forbiddenAdminOperationalWrites = [
  'rooms.create',
  'rooms.update',
  'rooms.archive',
  'residents.create',
  'residents.update',
  'residents.approve',
  'residents.revoke',
  'residents.assign_room',
  'residents.move_in_out',
  'tickets.create',
  'tickets.update',
  'tickets.assign',
  'workorders.update',
  'workorders.materials',
  'invoices.create',
  'invoices.update',
  'invoices.reconcile',
  'invoices.adjust',
  'payments.reverse',
  'expenses.create',
  'feedback.reply',
  'media.upload_materials',
];
for (const key of forbiddenAdminOperationalWrites) {
  assert(!adminDefaults.has(key), `ADMIN mặc định KHÔNG có quyền nghiệp vụ [${key}]`);
}

assert(
  DEFAULT_DEPARTMENT_PERMISSIONS[StaffDepartment.UNASSIGNED].length === 2 &&
    DEFAULT_DEPARTMENT_PERMISSIONS[StaffDepartment.UNASSIGNED].includes('notifications.view') &&
    DEFAULT_DEPARTMENT_PERMISSIONS[StaffDepartment.UNASSIGNED].includes('sessions.manage_own'),
  'STAFF/UNASSIGNED chỉ có quyền cá nhân tối thiểu (notifications.view, sessions.manage_own)'
);

// KM-ADMIN-02A: Department-scoped document makers & least privilege
const makerDepts: StaffDepartment[] = [
  StaffDepartment.RECEPTION,
  StaffDepartment.TECHNICAL,
  StaffDepartment.SECURITY,
  StaffDepartment.ACCOUNTING,
  StaffDepartment.OPERATIONS,
];
for (const dept of makerDepts) {
  const perms = new Set(DEFAULT_DEPARTMENT_PERMISSIONS[dept]);
  assert(
    perms.has('documents.view') &&
      perms.has('documents.manage') &&
      perms.has('media.upload_documents') &&
      !perms.has('documents.review') &&
      !perms.has('documents.publish') &&
      !perms.has('documents.withdraw'),
    `KM-02A: STAFF/${dept} có quyền maker (view/manage/upload_documents) và KHÔNG có review/publish/withdraw mặc định`
  );
}
for (const dept of [StaffDepartment.OTHER, StaffDepartment.UNASSIGNED]) {
  const perms = new Set(DEFAULT_DEPARTMENT_PERMISSIONS[dept]);
  assert(
    !perms.has('documents.view') &&
      !perms.has('documents.manage') &&
      !perms.has('documents.review') &&
      !perms.has('documents.publish') &&
      !perms.has('documents.withdraw') &&
      !perms.has('media.upload_documents'),
    `KM-02A: STAFF/${dept} không có quyền tài liệu mặc định`
  );
}
assert(
  adminDefaults.has('documents.view') &&
    adminDefaults.has('documents.review') &&
    adminDefaults.has('documents.publish') &&
    adminDefaults.has('documents.withdraw') &&
    !adminDefaults.has('documents.manage'),
  'KM-02A: ADMIN giữ tách quyền review/publish/withdraw và KHÔNG có documents.manage mặc định'
);

const bqtDefaults = new Set(DEFAULT_ROLE_PERMISSIONS[Role.BQT]);
assert(
  bqtDefaults.has('audit_logs.view') &&
    bqtDefaults.has('reports.view') &&
    !bqtDefaults.has('invoices.create') &&
    !bqtDefaults.has('users.create') &&
    !bqtDefaults.has('tickets.assign'),
  'BQT chỉ có quyền giám sát/đọc báo cáo, không có quyền ghi nghiệp vụ'
);

assert(
  getFallbackBasePermissions(Role.STAFF, null).join(',') ===
    DEFAULT_DEPARTMENT_PERMISSIONS[StaffDepartment.UNASSIGNED].slice().sort().join(',') ||
    getFallbackBasePermissions(Role.STAFF, null).every((p) =>
      DEFAULT_DEPARTMENT_PERMISSIONS[StaffDepartment.UNASSIGNED].includes(p)
    ),
  'STAFF thiếu department luôn fallback về UNASSIGNED tối thiểu'
);

// 3. Effective Permission Resolution (REVOKE beats GRANT, expired ignored, wildcard ignored)
console.log('\n3. computeEffectivePermissions:');
const now = new Date('2026-12-26T12:00:00.000Z');
const future = new Date('2026-12-27T12:00:00.000Z');
const past = new Date('2026-12-25T12:00:00.000Z');

const resolved = computeEffectivePermissions(
  ['users.view', 'reports.view', '*'],
  [
    { permissionKey: 'invoices.create', effect: PermissionOverrideEffect.GRANT, expiresAt: future },
    { permissionKey: 'invoices.create', effect: PermissionOverrideEffect.REVOKE, expiresAt: future },
    { permissionKey: 'rooms.create', effect: PermissionOverrideEffect.GRANT, expiresAt: past },
    { permissionKey: 'tickets.assign', effect: PermissionOverrideEffect.GRANT, expiresAt: future },
    { permissionKey: 'reports.view', effect: PermissionOverrideEffect.REVOKE, expiresAt: null },
    { permissionKey: '*', effect: PermissionOverrideEffect.GRANT, expiresAt: future },
  ],
  now
);

assert(!resolved.includes('*'), 'Bỏ qua wildcard * trong base và override');
assert(!resolved.includes('invoices.create'), 'REVOKE thắng GRANT khi cả hai đều còn hiệu lực');
assert(!resolved.includes('rooms.create'), 'Override GRANT đã hết hạn bị bỏ qua');
assert(!resolved.includes('reports.view'), 'Override REVOKE thu hồi quyền mặc định');
assert(resolved.includes('tickets.assign') && resolved.includes('users.view'), 'Giữ quyền gốc và GRANT hợp lệ');

// 4. Maker-Checker
console.log('\n4. Maker-Checker Helper:');
assert(enforceMakerChecker(10, 10) === false, 'Chặn người tạo tự duyệt giao dịch của chính mình');
assert(enforceMakerChecker(10, 11) === true, 'Cho phép người khác duyệt giao dịch');
assert(enforceMakerChecker(null, 10) === true, 'Bỏ qua nếu bản ghi cũ chưa ghi creatorId');

// 5. Audit Redaction
console.log('\n5. Audit Log Payload Redaction:');
const redacted = redactAuditPayload({
  username: 'bql111',
  password: 'SecretPassword123!',
  nested: {
    jwt: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
    tokenHash: 'abc123',
    apiSecret: 'cloudinary_secret',
    authorization: 'Bearer eyJ...',
    cookie: 'sid=xyz',
    safeNote: 'Cập nhật phòng ban',
  },
  items: [{ clientSecret: 'shh', label: 'ok' }],
}) as any;

assert(redacted.username === 'bql111', 'Giữ nguyên trường không nhạy cảm');
assert(redacted.password === '[REDACTED]', 'Ẩn password');
assert(redacted.nested.jwt === '[REDACTED]', 'Ẩn jwt lồng nhau');
assert(redacted.nested.tokenHash === '[REDACTED]', 'Ẩn tokenHash lồng nhau');
assert(redacted.nested.apiSecret === '[REDACTED]', 'Ẩn apiSecret lồng nhau');
assert(redacted.nested.authorization === '[REDACTED]', 'Ẩn authorization header');
assert(redacted.nested.cookie === '[REDACTED]', 'Ẩn cookie header');
assert(redacted.nested.safeNote === 'Cập nhật phòng ban', 'Giữ nguyên safeNote');
assert(redacted.items[0].clientSecret === '[REDACTED]' && redacted.items[0].label === 'ok', 'Ẩn secret trong mảng object');

// 6. BuildingConfig Validation & Sanitization
console.log('\n6. BuildingConfig Validation & Public Sanitization:');
assert(!validateBuildingConfigInput({}).isValid, 'Từ chối payload rỗng');
assert(!validateBuildingConfigInput({ logoUrl: 'javascript:alert(1)' }).isValid, 'Chặn logoUrl javascript:');
assert(!validateBuildingConfigInput({ contactEmail: 'not-an-email' }).isValid, 'Chặn email sai định dạng');
assert(!validateBuildingConfigInput({ defaultSlaHours: { URGENT: -5 } }).isValid, 'Chặn SLA âm');
assert(!validateBuildingConfigInput({ approvalThresholds: { expenseAdminMax: -1 } }).isValid, 'Chặn ngưỡng duyệt âm');

const validCfg = validateBuildingConfigInput({
  buildingName: 'Tòa nhà Sunrise A',
  contactEmail: 'bql@sunrise.vn',
  logoUrl: 'https://example.com/logo.png',
  hotlines: [{ label: 'Lễ tân', phone: '02412345678' }],
  bankId: 'VCB',
  bankAccountNo: '0011001234567',
  bankAccountName: 'BQL SUNRISE A',
  defaultSlaHours: { LOW: 72, MEDIUM: 48, HIGH: 24, URGENT: 4 },
  approvalThresholds: { expenseAdminMax: 5000000, requireBqtAbove: 20000000 },
});
assert(validCfg.isValid && validCfg.parsed?.buildingName === 'Tòa nhà Sunrise A', 'Chấp nhận cấu hình tòa nhà hợp lệ');

const sampleConfig = {
  id: 1,
  ...validCfg.parsed,
  address: '123 Đường Mẫu',
  workingHours: '08:00 - 17:30',
  contactPhone: '02412345678',
};
const publicResident = sanitizePublicBuildingConfig(sampleConfig, { role: Role.RESIDENT, permissions: [] }) as any;
const publicSecurity = sanitizePublicBuildingConfig(sampleConfig, { role: Role.STAFF, permissions: ['notifications.view'] }) as any;
assert(publicResident.bankAccountNo === '0011001234567', 'RESIDENT xem được thông tin chuyển khoản ngân hàng');
assert(publicSecurity.bankAccountNo === undefined, 'STAFF không có invoices.view/settings.view bị ẩn số tài khoản');

// 7. Partial approvalThresholds merge & guards (Fix 7)
console.log('\n7. approvalThresholds Safe Partial Merge (Fix 7):');
assert(!validateBuildingConfigInput({ approvalThresholds: null }).isValid, 'Chặn approvalThresholds = null');
assert(!validateBuildingConfigInput({ approvalThresholds: {} }).isValid, 'Chặn approvalThresholds = {} rỗng');
assert(!validateBuildingConfigInput({ approvalThresholds: { unknownKey: 100 } }).isValid, 'Chặn key lạ trong approvalThresholds');
assert(!validateBuildingConfigInput({ approvalThresholds: { invoiceBqtAbove: null } }).isValid, 'Chặn xóa ngưỡng bằng null khi thiếu confirmDisableThresholds');
assert(
  validateBuildingConfigInput({ approvalThresholds: { invoiceBqtAbove: null }, confirmDisableThresholds: true }).isValid,
  'Cho phép xóa 1 ngưỡng rõ ràng khi confirmDisableThresholds=true'
);
const partialThresh = validateBuildingConfigInput({ approvalThresholds: { expenseAdminMax: 8000000 } });
const mergedThresh = mergeApprovalThresholds(
  {
    expenseAdminMax: 5000000,
    requireBqtAbove: 20000000,
    invoiceBqtAbove: 20000000,
    adjustmentBqtAbove: 5000000,
    reversalBqtAbove: 5000000,
  },
  partialThresh.parsed!.approvalThresholds!
);
assert(
  mergedThresh.expenseAdminMax === 8000000 &&
    mergedThresh.requireBqtAbove === 20000000 &&
    mergedThresh.invoiceBqtAbove === 20000000 &&
    mergedThresh.adjustmentBqtAbove === 5000000 &&
    mergedThresh.reversalBqtAbove === 5000000,
  'Cập nhật riêng expenseAdminMax giữ nguyên đủ 4 ngưỡng còn lại'
);

// 8. RBAC Fail-Closed when DB returns empty rows or throws (Fix 9)
console.log('\n8. RBAC Fail-Closed Resolution (Fix 9):');
async function runAsyncRbacTests() {
  const emptyRoleDb = {
    rolePermission: { findMany: async () => [] },
    userPermissionOverride: { findMany: async () => [] },
  };
  const emptyRoleRes = await resolveEffectivePermissions(1, Role.ADMIN, null, emptyRoleDb);
  assert(emptyRoleRes.basePermissions.length === 0 && emptyRoleRes.effectivePermissions.length === 0, 'RolePermission trả [] -> fail-closed (không fallback tĩnh)');

  const emptyDeptDb = {
    departmentPermission: { findMany: async () => [] },
    userPermissionOverride: { findMany: async () => [] },
  };
  const emptyDeptRes = await resolveEffectivePermissions(2, Role.STAFF, StaffDepartment.TECHNICAL, emptyDeptDb);
  assert(emptyDeptRes.basePermissions.length === 0 && emptyDeptRes.effectivePermissions.length === 0, 'DepartmentPermission trả [] -> fail-closed (không fallback tĩnh)');

  const errBaseDb = {
    departmentPermission: { findMany: async () => { throw new Error('DB timeout'); } },
    userPermissionOverride: { findMany: async () => [] },
  };
  const errBaseRes = await resolveEffectivePermissions(3, Role.STAFF, StaffDepartment.ACCOUNTING, errBaseDb);
  assert(errBaseRes.effectivePermissions.length === 0, 'Lỗi truy vấn DepartmentPermission -> fail-closed []');

  const errOvDb = {
    rolePermission: { findMany: async () => [{ permission: { key: 'users.view' } }] },
    userPermissionOverride: { findMany: async () => { throw new Error('Override query failed'); } },
  };
  const errOvRes = await resolveEffectivePermissions(4, Role.ADMIN, null, errOvDb);
  assert(errOvRes.effectivePermissions.length === 0, 'Lỗi truy vấn UserPermissionOverride (có thể chứa REVOKE) -> fail-closed []');

  const mockNoTableDb = {};
  const mockNoTableRes = await resolveEffectivePermissions(5, Role.RESIDENT, null, mockNoTableDb);
  assert(mockNoTableRes.effectivePermissions.length > 0, 'Mock DB không có bảng rolePermission vẫn dùng fallback tĩnh');

  const emptyWithOverridesDb = {
    departmentPermission: { findMany: async () => [] },
    userPermissionOverride: {
      findMany: async () => [
        { id: 1, permissionId: 10, permission: { key: 'tickets.view' }, effect: PermissionOverrideEffect.GRANT, reason: 'g', expiresAt: null, createdAt: new Date() },
        { id: 2, permissionId: 10, permission: { key: 'tickets.view' }, effect: PermissionOverrideEffect.REVOKE, reason: 'r', expiresAt: null, createdAt: new Date() },
      ],
    },
  };
  const emptyWithOvRes = await resolveEffectivePermissions(6, Role.STAFF, StaffDepartment.TECHNICAL, emptyWithOverridesDb);
  assert(!emptyWithOvRes.effectivePermissions.includes('tickets.view'), 'REVOKE vẫn thắng GRANT trên base rỗng');

  console.log('\n======================================================');
  console.log(`📊 TỔNG KẾT RBAC UNIT TESTS: ${passCount} ĐẠT (PASS) | ${failCount} THẤT BẠI (FAIL)`);
  console.log('======================================================\n');

  if (failCount > 0) {
    process.exit(1);
  }
}

runAsyncRbacTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
