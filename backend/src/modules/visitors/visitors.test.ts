import assert from 'assert';
import { VehicleStatus } from '@prisma/client';
import {
  evaluateVehicleVerification,
  maskVisitorForCaller,
  normalizeLicensePlate,
  validateRegisterVisitorInput,
} from './visitors.validator';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  console.log(`  ✅ [PASS] ${name}`);
  passed++;
};

console.log('\n🧪 VISITORS UNIT TESTS:');
test('Reuses normalizeLicensePlate consistently', () => {
  const res = normalizeLicensePlate('30a - 123.45');
  assert.strictEqual(res.isValid, true);
  assert.strictEqual(res.normalizedPlate, '30A12345');
});

test('Vehicle verification distinguishes APPROVED, REVOKED, and UNKNOWN', () => {
  const now = new Date('2026-12-30T00:00:00Z');
  const active = evaluateVehicleVerification(
    { id: 1, vehicleType: 'CAR', status: VehicleStatus.APPROVED, effectiveFrom: new Date('2026-01-01T00:00:00Z'), revokedAt: null, room: { roomNumber: 'A101' } },
    now
  );
  assert.strictEqual(active.matchStatus, 'REGISTERED_ACTIVE_APARTMENT_VEHICLE');
  assert.strictEqual(active.roomNumber, 'A101');

  const revoked = evaluateVehicleVerification(
    { id: 2, vehicleType: 'CAR', status: VehicleStatus.REVOKED, effectiveFrom: new Date('2026-01-01T00:00:00Z'), revokedAt: new Date('2026-06-01T00:00:00Z'), room: { roomNumber: 'A101' } },
    now
  );
  assert.strictEqual(revoked.matchStatus, 'INVALID_OR_REVOKED_REGISTRATION');
  assert.strictEqual(revoked.linkedVehicleId, null);
  assert.strictEqual(revoked.roomNumber, null);

  const unknown = evaluateVehicleVerification(null, now);
  assert.strictEqual(unknown.matchStatus, 'UNKNOWN_VISITOR_VEHICLE');
});

test('Privacy masking hides phone without visitors.view_contact', () => {
  const row = { id: 1, fullName: 'Khách Mẫu', phone: '0900000099' };
  assert.strictEqual(maskVisitorForCaller(row, false).phone, null);
  assert.strictEqual(maskVisitorForCaller(row, true).phone, '0900000099');
});

test('Register visitor rejects invalid plate and missing purpose', () => {
  assert.strictEqual(validateRegisterVisitorInput({ fullName: 'Khách A', purpose: 'A' }).isValid, false);
  assert.strictEqual(validateRegisterVisitorInput({ fullName: 'Khách A', purpose: 'Giao hàng', vehiclePlate: '!' }).isValid, false);
  const ok = validateRegisterVisitorInput({ fullName: 'Khách A', purpose: 'Giao hàng', vehiclePlate: '29b-111.22' });
  assert.strictEqual(ok.isValid, true);
  assert.strictEqual(ok.parsed?.normalizedVehiclePlate, '29B11122');
});

console.log(`📊 VISITORS UNIT TESTS: ${passed}/4 PASS\n`);
