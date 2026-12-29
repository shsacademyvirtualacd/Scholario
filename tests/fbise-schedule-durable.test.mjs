import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);

const live={id:'old',batch_id:'original-batch',board_id:'fbise',grade:'9',stream:'General',subject:'Physics',test_date:'2026-12-28',phase:'round_1',session_name:'General',status:'live',setup_status:'live',paper_file_path:'old/original.pdf',linked_test_id:'paper-1',teacher_user_id:null,teacher_id:'teacher-record',start_time:'16:00',end_time:'17:30',updated_at:'2026-12-26T09:00:00Z'};
const editable={...live,id:'new',paper_file_path:null,linked_test_id:null,status:'published',setup_status:'pending_setup'};
const settings={window_days_before:7,allow_sunday_override:true,session_start_date:'2026-12-28'};
let calls=[],rpcResults={},uploads=[],removeReceipts=[],rows=[];
const reply=(data)=>({data,error:null});
const db={
 async rpc(name,args){calls.push({rpc:name,args});return rpcResults[name]??reply(null)},
 from(table){
   calls.push({read:table});
   let values=table==='test_schedule_entries'?rows:table==='teachers'?[{id:'teacher-record',user_id:'teacher'}]:table==='test_schedule_settings'?[settings]:[];
   const query={select(){return query;},order(){return query;},in(k,v){values=values.filter(row=>v.includes(row[k]));return query},eq(k,v){values=values.filter(row=>row[k]===v);return query},range(start,end){values=values.slice(start,end+1);return query},limit(n){values=values.slice(0,n);return query},then(ok,err){return Promise.resolve(reply(structuredClone(values))).then(ok,err)}};
   // Explicitly disallow direct insert/updates/deletes; any such call fails the test.
   return query;
 },
 storage:{from(bucket){assert.equal(bucket,'test-papers');return{
  async upload(path,file,options){uploads.push({path,file,options});return reply({path});},
  async remove(paths){removeReceipts.push(paths);return reply(paths.map(name=>({name})));},
 }}}
};
globalThis.__fbiseFixture=db;
const plugin={name:'isolated-supabase',setup(b){
 b.onResolve({filter:/^\.\/supabase$/},()=>({path:'fixture',namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__fbiseFixture;export const isSupabaseConfigured=true;export const supabaseUrl="";export const supabaseAnonKey="";',loader:'js'}));
}};
const built=await build({entryPoints:['src/lib/fbiseScheduleImportService.ts'],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent',plugins:[plugin]});
const tmp=mkdtempSync(join(tmpdir(),'fbise-durable-'));
const bundle=join(tmp,'service.cjs');writeFileSync(bundle,built.outputFiles[0].text);
const svc=require(bundle);rmSync(tmp,{recursive:true,force:true});
const imported={included:true,sourceRowNumber:2,tempId:'r',grade:'9',stream:'General',phase:'round_1',phase_label:'Round 1',session_name:'General',subject:'Physics',test_date:'2026-12-28',start_time:'16:00',end_time:'17:30',duration_minutes:90,total_marks:25,syllabus:'Ch1',instructions:'',teacher_id:null,teacher_user_id:null,teacher_name:''};
const params={fileName:'fixture.xlsx',rows:[imported],publishImmediately:false,uploadedBy:'fixture-admin'};

test('atomic import only uses RPC, rejects invalid row and receipt, cannot overwrite duplicate entries',async()=>{
 calls=[];rows=[structuredClone(live)];
 rpcResults={fbise_import_batch:reply({batch:{id:'batch-receipt',imported_rows:0},inserted_count:0,skipped_duplicates:1})};
 const saved=await svc.saveFbiseImportBatch(params);
 assert.equal(saved.insertedCount,0);assert.equal(saved.updatedCount,0);assert.equal(saved.skippedDuplicates,1);
 assert.deepEqual(rows,[live]);assert.equal(calls.length,1);assert.equal(calls[0].rpc,'fbise_import_batch');
 await assert.rejects(svc.saveFbiseImportBatch({...params,rows:[{...imported,start_time:'18:00',total_marks:-1}]}),/Cannot save/);assert.equal(calls.length,1);
 rpcResults.fbise_import_batch=reply({batch:{id:'bad-receipt',imported_rows:1},inserted_count:0,skipped_duplicates:1});
 await assert.rejects(svc.saveFbiseImportBatch(params),/receipt invalid/);
 rpcResults.fbise_import_batch={data:null,error:{code:'P0001',message:'fixture transaction rolled back'}};
 await assert.rejects(svc.saveFbiseImportBatch(params));assert.deepEqual(rows,[live]);
});

test('guarded saves and deletions require reviewed updated_at and exact durable receipts',async()=>{
 calls=[];
 await assert.rejects(svc.updateFbiseEntry(editable.id,{subject:'Chemistry'},'actor',''),/Missing schedule revision/);
 await assert.rejects(svc.deleteFbiseBatch('batch',''),/Refresh/);assert.equal(calls.length,0);
 const patch={source_mode:'pdf',paper_file_path:'new/fixture.pdf',linked_test_id:null,status:'published',setup_status:'ready'};
 rpcResults={fbise_save_entry:{data:null,error:{code:'40001',message:'stale schedule revision'}}};
 await assert.rejects(svc.updateFbiseEntry(editable.id,patch,'actor',editable.updated_at),svc.ConfirmedScheduleRejection);
 assert.equal(calls[0].args.p_expected_updated_at,editable.updated_at);
 rpcResults.fbise_save_entry=reply({...editable,...patch,linked_test_id:'unrelated-paper',updated_at:'2026-12-26T10:00:00Z'});
 await assert.rejects(svc.updateFbiseEntry(editable.id,patch,'actor',editable.updated_at),/association unconfirmed/);
 rpcResults.fbise_save_entry=reply({...editable,...patch,linked_test_id:'schedule-'+editable.id,updated_at:'2026-12-26T10:00:00Z'});
 assert.equal((await svc.updateFbiseEntry(editable.id,patch,'actor',editable.updated_at)).linked_test_id,'schedule-'+editable.id);
 rpcResults.fbise_delete_batch=reply({id:'different',deleted_rows_count:2});
 await assert.rejects(svc.deleteFbiseBatch('batch',editable.updated_at),/not confirmed/);
 rpcResults.fbise_delete_batch=reply({id:'batch',deleted_rows_count:2});
 assert.equal((await svc.deleteFbiseBatch('batch',editable.updated_at)).deletedRowsCount,2);
 rpcResults.fbise_delete_entry=reply({id:'different'});
 await assert.rejects(svc.deleteFbiseEntry('old',live.updated_at),/not confirmed/);
 assert.ok(calls.every(c=>c.rpc));
});

test('settings use verified read and write receipt; no zero-row or stale apparent success',async()=>{
 calls=[];rpcResults={fbise_put_settings:reply(null)};
 await assert.rejects(svc.saveFbiseScheduleSettings({window_days_before:2}),/settings unavailable/);
 rpcResults.fbise_put_settings=reply(settings);
 await assert.rejects(svc.saveFbiseScheduleSettings({window_days_before:2}),/not confirmed/);
 rpcResults.fbise_put_settings=reply({...settings,window_days_before:2});
 assert.equal((await svc.saveFbiseScheduleSettings({window_days_before:2})).window_days_before,2);
});

test('teacher explicit own record is visible without grade scope and student reads only redacted projection',async()=>{
 calls=[];rows=[structuredClone(live)];
 const result=await svc.listFbiseEntriesForTeacher('teacher',null,{grades:[],subjects:[]});
 assert.equal(result.length,1);assert.equal(result[0].teacher_user_id,'teacher');
 calls=[];
 rpcResults.fbise_student_schedule=reply([{...live,status:'published',setup_status:'ready',paper_file_path:null,test_url:null,linked_test_id:null}]);
 const student=await svc.listFbiseEntriesForStudent({grade:'9',boardId:'fbise',stream:'General'});
 assert.equal(student.length,1);assert.equal(student[0].paper_file_path,null);
 assert.deepEqual(calls.map(c=>c.rpc),['fbise_student_schedule']);
 rpcResults.fbise_student_schedule={data:null,error:{code:'42501',message:'not authorized'}};
 await assert.rejects(svc.listFbiseEntriesForStudent({grade:'9',boardId:'fbise'}));
 assert.ok(calls.every(c=>c.rpc==='fbise_student_schedule'));
});

test('strict PKT windows and teacher setup dates never turn malformed, future or closed papers live',()=>{
 assert.equal(svc.parseSpreadsheetDateToISO('29/02/2027'),'');
 assert.equal(svc.parseSpreadsheetDateToISO('2026-02-31'),'');
 assert.equal(svc.parseSpreadsheetTime('18:22 PM'),'');
 assert.equal(svc.parseSpreadsheetTime('16:30:59'),'');
 assert.ok(svc.validateDraftRowsForSave([{...imported,start_time:'17:30',end_time:'16:00',total_marks:-1}])[0].missing.length>=2);
 const t=Date.parse('2026-12-28T15:00:00+05:00');
 assert.notEqual(svc.formatRelativeCountdownPKT(live,t),'Live Now');
 assert.equal(svc.formatRelativeCountdownPKT({...live,status:'closed'},t),'Completed');
 assert.equal(svc.formatRelativeCountdownPKT({...live,status:'published',setup_status:'ready'},t+3600000),'Awaiting publication');
 assert.equal(svc.canTeacherPrepareEntry(editable,settings,Date.parse('2026-12-20T12:00:00+05:00')),false);
 assert.equal(svc.canTeacherPrepareEntry(editable,settings,Date.parse('2026-12-21T12:00:00+05:00')),true);
 assert.equal(svc.canTeacherPrepareEntry(editable,settings,Date.parse('2026-12-28T16:01:00+05:00')),false);
 assert.equal(svc.canTeacherPrepareEntry(live,settings,t),false);
});

function validPdf(){
 let content='%PDF-1.4\n';const offsets=[0];
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>'];
 for(let i=0;i<objects.length;i++){offsets.push(content.length);content+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';}
 const xref=content.length;content+='xref\n0 4\n0000000000 65535 f \n';
 for(const offset of offsets.slice(1))content+=String(offset).padStart(10,'0')+' 00000 n \n';
 content+='trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return new File([content],'paper.pdf',{type:'application/pdf'});
}
test('PDF bytes validated and unique write-once path, no upload on invalid file, no student signed URLs',async()=>{
 uploads=[];
 for(const f of [new File([''],'empty.pdf',{type:'application/pdf'}),new File(['renamed text'],'wrong.pdf',{type:'text/plain'}),new File(['renamed text'],'wrong.pdf',{type:'application/pdf'}),new File(['%PDF-1.4\ntruncated'],'broken.pdf',{type:'application/pdf'})])
  await assert.rejects(svc.uploadTestPaperPdf('new',f));
 assert.equal(uploads.length,0);
 const saved1=await svc.uploadTestPaperPdf('new',validPdf());const saved2=await svc.uploadTestPaperPdf('new',validPdf());
 assert.notEqual(saved1.path,saved2.path);assert.equal(uploads.length,2);
 assert.ok(uploads.every(x=>x.options.upsert===false));
 const student=readFileSync('src/pages/student/TestsPage.tsx','utf8');
 assert.doesNotMatch(student,/getTestPaperSignedUrl|createSignedUrl|paper_file_path/);
 assert.ok(student.includes("test.paper_access === 'open'"));
 assert.ok(student.includes('Date.now() <= deadline(test.due_date)'));
 assert.ok(student.includes('submissionHistoryVerified='));
});

test('role-authorized timetable remains visible when local identity/stream metadata is incomplete or stale',async()=>{
 calls=[];
 // The mocked SELECT represents rows the exact server RLS already authorized.
 // In particular, this published entry is unassigned but matches an actual
 // teacher offering. The client may not invent a teacher assignment.
 const matching={...editable,id:'matching-offering',teacher_id:null,teacher_user_id:null,stream:'Medical'};
 rows=[matching,{...matching,id:'hidden-draft',status:'draft'}];
 const teacher=await svc.listFbiseEntriesForTeacher('teacher',null,{grades:[],subjects:[],streams:['Computer']});
 assert.deepEqual(teacher.map(row=>row.id),['matching-offering']);
 assert.equal(teacher[0].teacher_user_id,null);
 assert.equal(teacher[0].teacher_id,null);
 assert.deepEqual(calls.filter(c=>c.read).map(c=>c.read),['test_schedule_entries','teachers']);
 // Student receives only the authenticated server projection, including
 // timetable metadata before a paper is attached or open.
 const redacted={...matching,linked_test_id:null,paper_file_path:null,test_url:null,material_url:null,instructions:null};
 calls=[];
 rpcResults.fbise_student_schedule=reply([redacted]);
 const student=await svc.listFbiseEntriesForStudent({grade:null,boardId:'old-board',stream:'Computer'});
 assert.equal(student.length,1);
 assert.equal(student[0].subject,'Physics');
 assert.equal(student[0].linked_test_id,null);
 assert.equal(student[0].paper_file_path,null);
 assert.equal(student[0].test_url,null);
 assert.equal(student[0].material_url,null);
 assert.equal(student[0].instructions,null);
 assert.deepEqual(calls.map(c=>c.rpc),['fbise_student_schedule']);
 rpcResults.fbise_student_schedule=reply([]);
 assert.deepEqual(await svc.listFbiseEntriesForStudent({grade:'9',boardId:'fbise',stream:'Medical'}),[]);
});

test('explicit ready publication uses revision-only RPC and exact clock gate, no source update or upload',async()=>{
 const exam={...editable,session_date:'2026-12-28',starts_at:'2026-12-28T11:00:00.000Z',ends_at:'2026-12-28T12:30:00.000Z',total_marks:30,setup_status:'ready',test_url:'https://example.com/paper'};
 const start=Date.parse(exam.starts_at),end=Date.parse(exam.ends_at);
 assert.equal(svc.canPublishReadyFbiseEntry(exam,start-1),false);
 assert.equal(svc.canPublishReadyFbiseEntry(exam,end+1),false);
 assert.equal(svc.canPublishReadyFbiseEntry({...exam,setup_status:'pending_setup'},start),false);
 assert.equal(svc.canPublishReadyFbiseEntry({...exam,session_date:'2026-12-27'},start),false);
 assert.equal(svc.canPublishReadyFbiseEntry({...exam,ends_at:'2026-12-28T12:31:00Z'},start),false);
 assert.equal(svc.canPublishReadyFbiseEntry(exam,start),true);
 assert.equal(svc.canPublishReadyFbiseEntry(exam,end),true);
 const realNow=Date.now;
 try{
   Date.now=()=>start-1;calls=[];
   await assert.rejects(svc.publishReadyFbiseEntry(exam),/scheduled window/);
   assert.deepEqual(calls,[]);
   Date.now=()=>start;rpcResults.fbise_publish_ready_entry=reply({...exam,status:'live',setup_status:'live',updated_at:'2026-12-28T11:00:01Z'});
   const receipt=await svc.publishReadyFbiseEntry(exam);
   assert.equal(receipt.status,'live');
   assert.deepEqual(calls,[{rpc:'fbise_publish_ready_entry',args:{p_id:exam.id,p_expected_updated_at:exam.updated_at}}]);
   rpcResults.fbise_publish_ready_entry=reply({...receipt,test_url:'https://example.com/wrong-paper'});
   await assert.rejects(svc.publishReadyFbiseEntry(exam),/receipt not confirmed/);
   rpcResults.fbise_publish_ready_entry={data:null,error:{code:'42501',message:'Assigned examiner required'}};
   await assert.rejects(svc.publishReadyFbiseEntry(exam),/permission to access or update/);
 }finally{Date.now=realNow;}
});


test('confirmed schedule validation failures describe the editable cause, not an uncertain transport failure',async()=>{
  const patch={source_mode:'pdf',paper_file_path:'new/fixture.pdf',status:'published',setup_status:'ready'};
  rpcResults={fbise_save_entry:{data:null,error:{code:'22023',message:'Invalid schedule date, time, marks, scope or status'}}};
  await assert.rejects(svc.updateFbiseEntry(editable.id,patch,'actor',editable.updated_at),/Review the board, phase, date, time and marks/);
  assert.equal(svc.formatFbiseError({code:'22023',message:'Teacher account is unverified'},'fallback'),'The assigned teacher account could not be verified. Review the teacher assignment.');
  assert.equal(svc.formatFbiseError({code:'22023',message:'unrecognized backend details'},'safe fallback'),'safe fallback');
  const migration=readFileSync('supabase/migrations/20261227154800_fbise_board_validation.sql','utf8');
  assert.ok(migration.includes("public.fbise_board_key(e.board_id) IS DISTINCT FROM public.fbise_board_key('fbise')"));
  assert.ok(migration.includes("lower(regexp_replace(btrim(e.phase),'[[:space:]_-]+','_','g')) not in"));
  assert.ok(!/grant\s+execute/i.test(migration));
});
