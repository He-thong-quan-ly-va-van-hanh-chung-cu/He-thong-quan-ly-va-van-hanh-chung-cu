import assert from 'assert';
import { SecurityLogEventType } from '@prisma/client';
import { validateCreateSecurityLogInput, validateIncidentAppendInput } from './security-logs.validator';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  console.log(`  ✅ [PASS] ${name}`);
  passed++;
};

console.log('\n🧪 SECURITY LOGS UNIT TESTS:');
test('Blocks direct SHIFT_HANDOVER / INCIDENT_RESOLVED creation via generic POST', () => {
  assert.strictEqual(
    validateCreateSecurityLogInput({ eventType: SecurityLogEventType.SHIFT_HANDOVER, location: 'Cổng chính', description: 'Bàn giao giả' }).isValid,
    false
  );
  assert.strictEqual(
    validateCreateSecurityLogInput({ eventType: SecurityLogEventType.INCIDENT_RESOLVED, location: 'Cổng chính', description: 'Đóng giả' }).isValid,
    false
  );
  assert.strictEqual(
    validateCreateSecurityLogInput({ eventType: SecurityLogEventType.PATROL_CHECKPOINT, location: 'Tầng hầm B1', checkpointCode: 'CP-B1', description: 'Kiểm tra cửa thoát hiểm ổn định' }).isValid,
    true
  );
});

test('Incident resolve requires actionTaken >= 3 chars', () => {
  assert.strictEqual(validateIncidentAppendInput({ description: 'Đã xử lý xong' }, true).isValid, false);
  assert.strictEqual(validateIncidentAppendInput({ description: 'Đã xử lý xong', actionTaken: 'Khóa lại van nước và báo KT' }, true).isValid, true);
  assert.strictEqual(validateIncidentAppendInput({ description: 'Đang theo dõi tiếp' }, false).isValid, true);
});

console.log(`📊 SECURITY LOGS UNIT TESTS: ${passed}/2 PASS\n`);
