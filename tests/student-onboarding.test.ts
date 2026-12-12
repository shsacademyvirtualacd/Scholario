import assert from 'node:assert/strict';
import test from 'node:test';
import { studentNeedsOnboarding } from '../src/features/auth/studentOnboarding';

test('a completed assigned class does not require a stream on future sign-ins', () => {
  const persisted = { role: 'student' as const, class_id: 'assigned-class', stream: null, onboarding_complete: true };
  assert.equal(studentNeedsOnboarding(persisted), false);
  assert.equal(studentNeedsOnboarding({ ...persisted, onboarding_complete: false }), true);
});

test('legacy completed stream profiles still bypass setup', () => {
  assert.equal(studentNeedsOnboarding({ role: 'student', stream: 'Science', onboarding_complete: true }), false);
});

test('unassigned students and incomplete ordinary profiles still require setup', () => {
  assert.equal(studentNeedsOnboarding({ role: 'student', onboarding_complete: true }), true);
  assert.equal(studentNeedsOnboarding({ role: 'student', stream: 'Science' }), true);
  assert.equal(studentNeedsOnboarding({ role: 'student', onboarding_complete: false, stream: 'Science' }), true);
});

test('staff and absent profiles are not classified as incomplete students', () => {
  assert.equal(studentNeedsOnboarding({ role: 'teacher' }), false);
  assert.equal(studentNeedsOnboarding({ role: 'admin' }), false);
  assert.equal(studentNeedsOnboarding(null), false);
});
