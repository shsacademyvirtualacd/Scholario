import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assessmentStage} from '../src/lib/assessmentCentreState';
const row={status:'published',setup_status:'ready',test_date:'2027-01-04',session_date:'2027-01-04',start_time:'21:00',end_time:'21:30',starts_at:'2027-01-04T16:00:00Z',ends_at:'2027-01-04T16:30:00Z'};
const before=Date.parse('2027-01-04T15:59:59Z'),start=before+1000,close=Date.parse(row.ends_at);
test('assessment stage requires ready paper then explicit live release during exact PKT window',()=>{
  assert.equal(assessmentStage(row,before),'ready');
  assert.equal(assessmentStage(row,start),'awaiting');
  assert.equal(assessmentStage({...row,status:'live',setup_status:'live'},before),'prepare');
  assert.equal(assessmentStage({...row,status:'live',setup_status:'live'},start),'live');
  assert.equal(assessmentStage({...row,status:'live',setup_status:'live'},close),'live');
  assert.equal(assessmentStage({...row,status:'live',setup_status:'live'},close+1),'completed');
  assert.equal(assessmentStage(row,close+1),'missed');
  assert.equal(assessmentStage({...row,starts_at:'2027-01-04T15:00:00Z'},start),'invalid');
  assert.equal(assessmentStage({...row,status:'draft'},start),'draft');
  assert.equal(assessmentStage({...row,status:'closed'},start),'completed');
});
test('regular pages no longer depend on timetable uploads or a release step',()=>{
  for(const p of ['src/pages/admin/AdminTestsPage.tsx','src/pages/teacher/TeacherTestsPage.tsx','src/pages/student/TestsPage.tsx','src/components/tests/AssessmentCentre.tsx','src/pages/student/StudentDashboardPage.tsx']){
    const page=readFileSync(p,'utf8');
    assert.doesNotMatch(page,/FbiseScheduleAdminPanel|fbise-schedule|TestSessionsSection|parseSpreadsheetFile|createFbiseEntry|test-sessions|listFbiseEntries/);
  }
  const centre=readFileSync('src/components/tests/AssessmentCentre.tsx','utf8');
  assert.match(centre,/<AddTest /);
  assert.ok(centre.includes('TeacherSubmissionsPanel key={paper.id}'));
  assert.ok(centre.includes('filterTestId={written.id}'));
  assert.ok(centre.includes('getAllTests(true)'));
});
test('class test publication requires a selected subject, future deadline and durable receipt',()=>{
  const form=readFileSync('src/components/teacher/TestUploadModal.tsx','utf8');
  for (const required of ["useState('30')",'parseTestDeadline(due)>Date.now()','getOfferingsForTeacher(profile.id)','subjects.find','uploadTestPaperToR2','receipt?.success!==true',"receipt.test.status!=='published'",'onSuccess(receipt.test)'])assert.ok(form.includes(required),required);
  assert.doesNotMatch(form,/xlsx|spreadsheet|schedule_entry_id|test_\$\{/i);
});
test('migration generalizes exact offering scope while retaining actor and timing checks',()=>{
  const s=readFileSync('supabase/migrations/20261229042500_assessment_centre.sql','utf8');
  assert.match(s,/c.board_id=e.board_id/);
  assert.match(s,/public.fbise_subject_key\(s.name\)=public.fbise_subject_key\(e.subject\)/);
  assert.match(s,/public.normalize_stream\(st.name\)=public.normalize_stream\(e.stream\)/);
  assert.match(s,/A verified active examiner is required/);
  assert.match(s,/public.fbise_teacher_assigned\(prior\)/);
  assert.match(s,/prior.updated_at is distinct from p_expected_updated_at/);
  assert.match(s,/PDF upload is not verified/);
  assert.match(s,/e.board,e.board_id,canonical_teacher/);
  assert.doesNotMatch(s,/TRUNCATE TABLE|DROP TABLE|DELETE FROM public\.(profiles|classes|enrollments|scholarship)/i);
});
