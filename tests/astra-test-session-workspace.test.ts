import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionDateInScope} from '../src/lib/testSessionWorkspace';
import {readFileSync} from 'node:fs';
test('test workspace uses Monday–Sunday Pakistan date bounds across UTC midnight',()=>{
  const sundayUtc=Date.parse('2026-12-27T19:01:00Z');
  assert.equal(sessionDateInScope('2026-12-28','today',sundayUtc),true);
  assert.equal(sessionDateInScope('2026-12-27','week',sundayUtc),false);
  assert.equal(sessionDateInScope('2027-01-03','week',sundayUtc),true);
  assert.equal(sessionDateInScope('2027-01-04','week',sundayUtc),false);
  assert.equal(sessionDateInScope('2026-12-27','all',sundayUtc),true);
});
test('staff can grade on a phone and review only the selected submission revision',()=>{
  const centre=readFileSync('src/components/tests/AssessmentCentre.tsx','utf8');
  const css=readFileSync('src/components/tests/assessment-centre.css','utf8');
  const grading=readFileSync('src/components/teacher/TeacherSubmissionsPanel.tsx','utf8');
  assert.ok(css.includes('@media(max-width:400px)'));
  assert.ok(css.includes('min-height:44px'));
  for(const text of ['test_submissions','revision={revision}','Grade submissions','All tests','WrittenTestSubmissionsList'])assert.ok(centre.includes(text),text);
  for(const text of ['submissionReviewKey','gradeTestSubmission','captureSubmissionReview','marks_obtained','teacher_feedback'])assert.ok(grading.includes(text),text);
});
