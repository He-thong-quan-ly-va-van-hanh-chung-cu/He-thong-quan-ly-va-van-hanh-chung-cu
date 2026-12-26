import assert from 'assert';
import { ChecklistItemResult, ChecklistRunStatus, StaffDepartment } from '@prisma/client';
import {
  evaluateRunSubmitEligibility,
  validateChecklistRunItemUpdate,
  validateChecklistTemplateInput,
} from './checklists.validator';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  console.log(`  ✅ [PASS] ${name}`);
  passed++;
};

console.log('\n🧪 CHECKLISTS UNIT TESTS:');
test('Template rejects empty items and duplicate orderIndex', () => {
  assert.strictEqual(validateChecklistTemplateInput({ templateCode: 'T1', name: 'Test', department: StaffDepartment.OPERATIONS, items: [] }).isValid, false);
  assert.strictEqual(
    validateChecklistTemplateInput({
      templateCode: 'T1',
      name: 'Test',
      department: StaffDepartment.OPERATIONS,
      items: [
        { orderIndex: 1, title: 'Mục A' },
        { orderIndex: 1, title: 'Mục B' },
      ],
    }).isValid,
    false
  );
  assert.strictEqual(
    validateChecklistTemplateInput({
      templateCode: 'CHK-PCCC',
      name: 'Kiểm tra PCCC',
      department: StaffDepartment.SECURITY,
      items: [{ orderIndex: 1, title: 'Kiểm tra bình chữa cháy', requiresEvidenceOnFailure: true }],
    }).isValid,
    true
  );
});

test('FAIL item requires note and optional evidence', () => {
  assert.strictEqual(
    validateChecklistRunItemUpdate({ requiresNoteOnFailure: true, requiresEvidenceOnFailure: false }, { result: 'FAIL', notes: '' }).isValid,
    false
  );
  assert.strictEqual(
    validateChecklistRunItemUpdate({ requiresNoteOnFailure: true, requiresEvidenceOnFailure: true }, { result: 'FAIL', notes: 'Bình hết áp suất' }).isValid,
    false
  );
  assert.strictEqual(
    validateChecklistRunItemUpdate({ requiresNoteOnFailure: true, requiresEvidenceOnFailure: true }, { result: 'FAIL', notes: 'Bình hết áp suất', evidenceMediaAssetId: 12 }).isValid,
    true
  );
});

test('Submit blocks PENDING required items and accepts complete run', () => {
  const blocked = evaluateRunSubmitEligibility(ChecklistRunStatus.IN_PROGRESS, [
    { orderIndex: 1, isRequiredSnapshot: true, requiresNoteOnFailure: true, requiresEvidenceOnFailure: false, result: ChecklistItemResult.PENDING, notes: null, evidenceMediaAssetId: null },
  ]);
  assert.strictEqual(blocked.eligible, false);

  const ok = evaluateRunSubmitEligibility(ChecklistRunStatus.IN_PROGRESS, [
    { orderIndex: 1, isRequiredSnapshot: true, requiresNoteOnFailure: true, requiresEvidenceOnFailure: false, result: ChecklistItemResult.PASS, notes: null, evidenceMediaAssetId: null },
    { orderIndex: 2, isRequiredSnapshot: false, requiresNoteOnFailure: false, requiresEvidenceOnFailure: false, result: ChecklistItemResult.PENDING, notes: null, evidenceMediaAssetId: null },
  ]);
  assert.strictEqual(ok.eligible, true);
});

console.log(`📊 CHECKLISTS UNIT TESTS: ${passed}/3 PASS\n`);
