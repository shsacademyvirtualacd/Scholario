import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build, transformSync } from 'esbuild';
import { readFile } from 'node:fs/promises';

let fixtureFailure = null;
let fixtureTests = [], fixtureSubs = [];
globalThis.__studentAssessmentFixtureDb = {
  auth:{getSession:async()=>({data:{session:{access_token:'fixture'}}})},
  from(table) {
    assert.ok(table === 'tests' || table === 'test_submissions');
    let bounds=null;
    const q = {
      select(){return q}, order(){return q}, eq(){return q}, in(){return q},range(from,to){bounds=[from,to];return q},
      then(ok, err) {
        const rows=table==='tests'?fixtureTests:fixtureSubs;
        return Promise.resolve(fixtureFailure===table
          ? {data:null,error:{message:'Synthetic '+table+' query failure'}}
          : {data:bounds?rows.slice(bounds[0],bounds[1]+1):rows,error:null,count:rows.length}).then(ok, err);
      }
    };
    return q;
  }
};
const plugin = {name:'isolated-student-data',setup(b){
  b.onResolve({filter:/^\.\/supabase$/},()=>({path:'db',namespace:'student-fixture'}));
  b.onLoad({filter:/.*/,namespace:'student-fixture'},()=>({loader:'js',contents:
    'export const supabase=globalThis.__studentAssessmentFixtureDb; export const isSupabaseConfigured=true; export const supabaseUrl="https://isolated.invalid"; export const supabaseAnonKey="fixture";'
  }));
}};
async function bundled(path) {
  const r = await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',
    banner:{js:"import { createRequire } from 'node:module'; const require=createRequire(process.cwd()+'/package.json');"},plugins:[plugin]});
  return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));
}
globalThis.fetch = async (path,init) => {
  assert.equal(path,'/api/student-class-tests');
  assert.equal(init.headers.Authorization,'Bearer fixture');
  if(fixtureFailure==='tests')return new Response('synthetic list failure',{status:503});
  return Response.json({tests:fixtureTests.map(t=>({...t,paper_access:'open',can_submit:true}))});
};
const db=await bundled('src/lib/db.ts');
const refresh=await bundled('src/lib/studentTestRefresh.ts');
const attempt=(id,time='2026-12-26T15:00:00.000Z',status='submitted')=>({id,test_id:'T1',student_id:'student-only',submitted_at:time,status});
const paper={id:'T1',title:'Fixture physics',grade:'10',board:'fbise',stream:'all',file_type:'pdf'};
const writtenPaper={id:'W1',title:'Fixture written'};
const writtenAttempt={...attempt('written-1'),test_id:'W1'};
const good=(x)=>async()=>x;
const bad=async()=>{throw new Error('Synthetic fetch failure')};
function loads(overrides={}) {
  return {standardTests:good([paper]),standardSubmissions:good([attempt('sub-1')]),
    writtenTests:good([writtenPaper]),writtenSubmissions:good([writtenAttempt]),offerings:good([]),...overrides};
}

test('actual student DB helper differentiates error and successful empty test/history reads', async()=>{
  fixtureFailure='tests';
  await assert.rejects(db.getTestsForStudent('10','all','fbise',true),err=>err.message==='Assessment list unavailable');
  fixtureFailure='test_submissions';
  await assert.rejects(db.getSubmissionsForStudent('student-only',true),err=>err.message==='Synthetic test_submissions query failure');
  fixtureFailure=null;
  assert.deepEqual(await db.getTestsForStudent('10','all','fbise',true),[]);
  assert.deepEqual(await db.getSubmissionsForStudent('student-only',true),[]);
  fixtureTests=[paper]; fixtureSubs=[attempt('sub-1')];
  assert.equal((await db.getTestsForStudent('10','all','fbise',true))[0].id,paper.id);
  assert.equal((await db.getSubmissionsForStudent('student-only',true))[0].id,'sub-1');
});
test('failed standard history preserves last known completed attempt; no fabricated pending assessment', async()=>{
  const start=refresh.emptyStudentAssessmentState();
  const goodResult=await refresh.loadStudentAssessmentState(loads());
  const current=refresh.commitStudentAssessmentState(start,goodResult,[],[]);
  const failed=await refresh.loadStudentAssessmentState(loads({standardSubmissions:bad,standardTests:good([{...paper,id:'T2'}])}));
  const next=refresh.commitStudentAssessmentState(current,failed,[],[]);
  assert.equal(next.standardFailed,true);
  assert.deepEqual(next.standard,current.standard);
  assert.equal(next.standard.submissions[0].test_id,paper.id);
  assert.equal(next.writtenFailed,false);
  assert.deepEqual(next.written,current.written);
});
test('failed test-list read is not a valid empty snapshot, and written failure does not wipe standard history',async()=>{
  const initial=refresh.emptyStudentAssessmentState();
  const failed=await refresh.loadStudentAssessmentState(loads({standardTests:bad,writtenSubmissions:bad}));
  const first=refresh.commitStudentAssessmentState(initial,failed,[],[]);
  assert.equal(first.standard,null);
  assert.equal(first.written,null);
  assert.equal(first.standardFailed,true);
  assert.equal(first.writtenFailed,true);
  const loaded=refresh.commitStudentAssessmentState(initial,await refresh.loadStudentAssessmentState(loads()),[],[]);
  const next=refresh.commitStudentAssessmentState(loaded,await refresh.loadStudentAssessmentState(loads({writtenTests:bad})),[],[]);
  assert.equal(next.standardFailed,false);
  assert.equal(next.writtenFailed,true);
  assert.deepEqual(next.written,loaded.written);
  assert.deepEqual(next.standard,loaded.standard);
});
test('older successes and older failures cannot replace latest snapshot or finish loading; local mutation invalidates older request',async()=>{
  const gate=new refresh.StudentAssessmentRequestGate();
  let state=refresh.emptyStudentAssessmentState();
  let loading=true;
  let releaseOld;
  const oldPending=new Promise(resolve=>{releaseOld=resolve});
  const run=async(pending)=>{
    const token=gate.begin(); loading=true;
    const r=await pending;
    if(!gate.isCurrent(token)) return;
    state=refresh.commitStudentAssessmentState(state,r,[],[]);
    loading=false;
  };
  const first=run(oldPending);
  const second=run(refresh.loadStudentAssessmentState(loads({standardSubmissions:good([attempt('latest','2026-12-26T16:00:00.000Z','graded')])})));
  await second; assert.equal(loading,false);
  releaseOld(await refresh.loadStudentAssessmentState(loads({standardSubmissions:bad})));
  await first; assert.equal(state.standardFailed,false); assert.equal(state.standard.submissions[0].id,'latest');
  let releaseStale;
  const late=run(new Promise(resolve=>{releaseStale=resolve}));
  gate.invalidate();
  const newer=await refresh.loadStudentAssessmentState(loads({standardSubmissions:good([])}));
  state=refresh.commitStudentAssessmentState(state,newer,[attempt('receipt')],[]);
  releaseStale(await refresh.loadStudentAssessmentState(loads()));
  await late; assert.equal(state.standard.submissions[0].id,'receipt');
  assert.equal(loading,true); // invalidated response cannot finish current refresh
});
test('a confirmed upload is kept until matching or newer server history is returned, preserving a newer grade',async()=>{
  const receipt=attempt('sub-new','2026-12-26T16:00:00.000Z');
  const stale=attempt('sub-old');
  assert.deepEqual(refresh.mergeConfirmedStudentAttempts([stale],[receipt]),[receipt]);
  assert.deepEqual(refresh.mergeConfirmedStudentAttempts([],[receipt]),[receipt]);
  const graded={...receipt,status:'graded',marks_obtained:9};
  assert.equal(refresh.isStudentAttemptAcknowledged([graded],receipt),true);
  assert.deepEqual(refresh.mergeConfirmedStudentAttempts([graded],[receipt]),[graded]);
  const sameInstant={...graded,submitted_at:'2026-12-26T16:00:00+00:00'};
  assert.deepEqual(refresh.mergeConfirmedStudentAttempts([sameInstant],[receipt]),[sameInstant]);
  const replaced=attempt('sub-latest','2026-12-26T17:00:00.000Z','graded');
  assert.deepEqual(refresh.mergeConfirmedStudentAttempts([replaced],[receipt]),[replaced]);
});
test('actual student views wire strict reads, unavailable copy, pinned submission confirmation, and guarded uploads',async()=>{
  const page=await readFile('src/pages/student/TestsPage.tsx','utf8');
  const modal=await readFile('src/components/student/WrittenTestExamModal.tsx','utf8');
  const panel=await readFile('src/components/student/StudentSubmissionPanel.tsx','utf8');
  assert.match(page,/getTestsForStudent\(studentGrade, studentStream, studentBoardId, true\)/);
  assert.match(page,/getSubmissionsForStudent\(studentId, true\)/);
  assert.match(page,/!gate\.current\.isCurrent\(version\)\) return/);
  assert.match(page,/statusUnverified && !submissionByTestId\.has\(t\.id\)\) return/);
  assert.match(page,/Some assessments could not be loaded/);
  assert.match(page,/No matching assessments/);
  assert.match(page,/focusSubmittedPaper\(newSub\.test_id, newSub\.status\)/);
  assert.match(page,/Assessment submitted successfully/);
  assert.match(page,/onSubmitted=\{handleWrittenSubmissionSuccess\}/);
  assert.doesNotMatch(page,/onSubmitSuccess=\{/);
  assert.match(modal,/setPhase\('submitted'\)/);
  assert.match(modal,/Close & Return to Tests/);
  assert.match(panel,/if \(!submissionHistoryVerified\)/);
  assert.match(panel,/disabled=\{!submissionHistoryVerified \|\| uploading/);
});


test('actual mobile test page returns to the list if a selected paper leaves its tab', async()=>{
  const page=await readFile('src/pages/student/TestsPage.tsx','utf8');
  // Execute the actual selection and responsive visibility logic using
  // synthetic tab contents, without any network or real student records.
  const begin=page.indexOf('  const selectedTest = selectedTestId');
  const end=page.indexOf('  const handleSelectTest',begin);
  assert.ok(begin>=0 && end>begin);
  const block=page.slice(begin,end);
  const resolve=new Function('selectedTestId','activeTestsList','mobileDetailOpen','submissionByTestId','useEffect','setMobileDetailOpen','setSelectedTestId',
    block+'return {selectedTest,showMobileDetail};');
  for (const [list,selectedId,open,expected] of [
    [[paper],paper.id,true,true],
    [[],paper.id,true,false],
    [[{...paper,id:'other'}],paper.id,true,false],
    [[paper],paper.id,false,false],
  ]) {
    const state=[];
    const result=resolve(selectedId,list,open,new Map(),callback=>callback(),v=>state.push(['open',v]),v=>state.push(['selection',v]));
    assert.equal(result.showMobileDetail,expected);
    assert.deepEqual(state,open&&!expected?[['open',false],['selection',null]]:[]);
  }
  assert.ok(page.includes("showMobileDetail ? 'hidden lg:block' : 'block'"));
  assert.ok(page.includes("!showMobileDetail ? 'hidden lg:block' : 'block'"));
});


test('only a durable, exact owner and paper receipt may show submission success',()=>{
  const row={...attempt('confirmed'), file_type:'pdf',file_path:'submissions/student-only/fixture.pdf',file_size_bytes:17};
  const good={success:true,submission:row};
  assert.equal(refresh.verifiedStandardSubmissionReceipt(good,'student-only','T1',17),row);
  for(const broken of [null,{submission:row},{...good,success:false},{...good,submission:{...row,student_id:'other'}},
    {...good,submission:{...row,test_id:'other'}},{...good,submission:{...row,status:'pending'}},
    {...good,submission:{...row,file_path:'submissions/other/fixture.pdf'}},{...good,submission:{...row,file_path:null}},
    {...good,submission:{...row,file_size_bytes:0}},{...good,submission:{...row,file_size_bytes:18}},
    {...good,submission:{...row,submitted_at:'invalid'}}]){
    assert.throws(()=>refresh.verifiedStandardSubmissionReceipt(broken,'student-only','T1',17),/Submission not confirmed/);
  }
});
test('upload state survives paper panel removal and cannot confuse another test',async()=>{
  const state=refresh.updateStudentUploadNotice({},'T1',{testId:'T1',title:'English',phase:'uploading'});
  const parallel=refresh.updateStudentUploadNotice(state,'T2',{testId:'T2',title:'Math',phase:'uploading'});
  const fail=refresh.updateStudentUploadNotice(parallel,'T1',{testId:'T1',title:'English',phase:'failed',message:'Window closed'});
  assert.equal(fail.T1.phase,'failed');assert.equal(fail.T2.phase,'uploading');
  assert.deepEqual(refresh.updateStudentUploadNotice(fail,'T2',null),{T1:fail.T1});
  const page=await readFile('src/pages/student/TestsPage.tsx','utf8');
  const panel=await readFile('src/components/student/StudentSubmissionPanel.tsx','utf8');
  assert.match(page,/activeUploads\.current\.has\(test\.id\)/);
  assert.match(page,/Object\.values\(uploadNotices\)\.map/);
  assert.match(page,/onSubmissionFailure=\{handleSubmissionFailure\}/);
  assert.match(page,/uploadPending=\{!!selectedTest && uploadNotices\[selectedTest\.id\]\?\.phase === 'uploading'\}/);
  assert.match(panel,/verifiedStandardSubmissionReceipt\(result, profile.id, selectedTest.id, file.size\)/);
  assert.match(panel,/onSubmissionFailure\(selectedTest, message\)/);
  assert.match(panel,/progress >= 100 \? 'Verifying submission…'/);
});


test('actual upload callback delivers a failure after the selected panel has been unmounted',async()=>{
  const panel=await readFile('src/components/student/StudentSubmissionPanel.tsx','utf8');
  const start=panel.indexOf('  const handleUploadSubmission =');
  const end=panel.indexOf('  const handleDownloadSub =',start);
  assert.ok(start>=0&&end>start);
  const transformed=transformSync(panel.slice(start,end),{loader:'ts',format:'cjs'}).code;
  let release, visible=true, pageNotices={}, localError='';
  const deferred=new Promise((_resolve,reject)=>{release=reject;});
  const names=['file','selectedTest','uploading','uploadPending','isGraded','submissionHistoryVerified',
    'submissionUnavailable','dueDate','profile','setError','onSubmissionStart','setUploading','setProgress',
    'uploadTestSubmissionToR2','verifiedStandardSubmissionReceipt','setFile','setShowReupload',
    'onSubmissionSuccess','onSubmissionFailure','console'];
  const run=new Function(...names,transformed+'\nreturn handleUploadSubmission;');
  const submit=run({name:'fixture.pdf',size:17,type:'application/pdf'},paper,false,false,false,true,false,
    new Date(Date.now()+60000),{id:'student-only'},v=>{if(visible)localError=v;},test=>{
      pageNotices=refresh.updateStudentUploadNotice(pageNotices,test.id,{testId:test.id,title:test.title,phase:'uploading'});return true;
    },()=>{},()=>{},()=>deferred,refresh.verifiedStandardSubmissionReceipt,()=>{},()=>{},
    ()=>assert.fail('must not show success for a rejected upload'),(test,message)=>{
      pageNotices=refresh.updateStudentUploadNotice(pageNotices,test.id,{testId:test.id,title:test.title,phase:'failed',message});
    },{error(){}});
  const pending=submit({preventDefault(){}});
  assert.equal(pageNotices.T1.phase,'uploading');
  visible=false; // cutoff/filter removes the old detail panel
  release(new Error('Submission window is not open or has closed.'));
  await pending;
  assert.equal(localError,null);
  assert.equal(pageNotices.T1.phase,'failed');
  assert.match(pageNotices.T1.message,/closed/);
});
