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
test('class test publication requires a selected subject, future start and close and durable receipt',()=>{
  const form=readFileSync('src/components/teacher/TestUploadModal.tsx','utf8');
  for (const required of ["useState('30')",'parseAssessmentWindow(start,due)','getOfferingsForTeacher(profile.id)','subjects.find','uploadTestPaperToR2','receipt?.success!==true',"receipt.test.status!=='published'",'onSuccess(receipt.test)'])assert.ok(form.includes(required),required);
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

import {parseAssessmentWindow,directTestWindow,assessmentWindowState,assessmentCountdown} from '../src/lib/testDeadline';
test('direct paper starts at 9 PM PKT, closes exclusively at 9:30 PM, never opens early',()=>{
 const s='2026-12-30T21:00:00+05:00', e='2026-12-30T21:30:00+05:00';
 const t=Date.parse(s), end=Date.parse(e);
 assert.deepEqual(parseAssessmentWindow(s,e,t-1),{start:t,end,minutes:30});
 assert.deepEqual(directTestWindow(e,30),{start:t,end,minutes:30});
 assert.equal(assessmentWindowState(s,e,t-1)?.phase,'upcoming');
 assert.equal(assessmentWindowState(s,e,t)?.phase,'open');
 assert.equal(assessmentWindowState(s,e,end-1)?.phase,'open');
 assert.equal(assessmentWindowState(s,e,end)?.phase,'closed');
 assert.equal(assessmentCountdown(300000),'05:00');
 for(const [start,close,now] of [[s,e,t],[e,s,t-1],['2026-12-30',e,t-1],[s,'2026-12-30T21:30:00',t-1]])assert.equal(parseAssessmentWindow(start,close,now),null);
 assert.equal(directTestWindow(e,0),null);
});

import {resolveStandardPaperAccess, type StandardActor} from '../functions/_lib/standardTestAccess';
test('actual server access rejects early and late paper reads, draft, and cross-class actor',()=>{
 const actor:StandardActor={db:null,userClient:null,userId:'fixture-student',role:'student',isAdmin:false,email:null,
  profile:{class_id:'grade9',board_id:'fbise',plan_type:'all'},teacherIds:[],
  offerings:[{id:'fixture-offering',class_id:'grade9',class:{id:'grade9',board_id:'fbise',grade:'9'},subject:{name:'Chemistry'},_verifiedEnrollment:true}]};
 const paper={id:'fixture',file_type:'pdf',file_path:'tests/fixture.pdf',status:'published',published_at:'2026-12-29T00:00:00Z',board:'fbise',grade:'9',subject:'Chemistry',stream:'all',due_date:'2026-12-30T21:30:00+05:00',duration_minutes:30};
 const maps={imported:new Map(),standard:new Map()};
 const t=Date.parse('2026-12-30T21:00:00+05:00'),e=t+1800000;
 for(const [moment,expected] of [[t-1,false],[t,true],[e-1,true],[e,false]] as const){
   const result=resolveStandardPaperAccess(actor,paper,maps,moment);
   assert.equal(result.studentOpen,expected);assert.equal(result.canSubmit,expected);
   assert.equal(result.startsAt,t);assert.equal(result.directTimed,true);
 }
 assert.equal(resolveStandardPaperAccess(actor,{...paper,status:'draft'},maps,t).studentOpen,false);
 assert.equal(resolveStandardPaperAccess(actor,{...paper,duration_minutes:0},maps,t).studentOpen,false);
 assert.throws(()=>resolveStandardPaperAccess(actor,{...paper,grade:'10'},maps,t),/unavailable/);
});

import {assessmentExaminer} from '../src/lib/assessmentExaminer';
test('verified teacher mapping, unassigned classes, and unavailable examiners remain distinct',()=>{
 const teacher={id:'directory',user_id:'auth',full_name:'Assigned teacher',is_active:true,directory_archived_at:null};
 assert.deepEqual(assessmentExaminer({teacher_id:'directory',teacher},true,'admin'),{teacherId:'directory',teacher:'Assigned teacher',examinerReady:true});
 assert.equal(assessmentExaminer({teacher_id:'directory',teacher},false,'other'),null);
 assert.deepEqual(assessmentExaminer({teacher_id:null},true,'admin'),{teacherId:null,teacher:'Administration (unassigned)',examinerReady:true});
 for(const t of [null,{...teacher,user_id:null},{...teacher,is_active:false},{...teacher,directory_archived_at:'2026-12-28'},{...teacher,id:'other'}]){
   const result=assessmentExaminer({teacher_id:'directory',teacher:t},true,'admin');
   assert.equal(result?.examinerReady,false);assert.match(result?.teacher||'',/verification pending/);assert.equal(result?.teacherId,null);
 }
 assert.match(readFileSync('src/components/teacher/TestUploadModal.tsx','utf8'),/if\(!selected.examinerReady\)return setError/);
});
