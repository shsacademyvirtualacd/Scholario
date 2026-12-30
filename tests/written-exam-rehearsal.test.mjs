import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build, transformSync } from 'esbuild';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ids={admin:'10000000-0000-4000-8000-000000000001',student:'10000000-0000-4000-8000-000000000002',teacher:'10000000-0000-4000-8000-000000000003',other:'10000000-0000-4000-8000-000000000004'};
const teacherRow='20000000-0000-4000-8000-000000000003';
const classId='30000000-0000-4000-8000-000000000001';
const offering={id:'fixture-offering',class_id:classId,class:{id:classId,board_id:'fbise',grade:'11'},subject:{name:'Physics'},stream_id:'fixture-stream',stream:{name:'Pre-Engineering'},teacher_id:teacherRow};
const tables={profiles:Object.entries(ids).map(([role,id])=>({id,role:role==='other'?'teacher':role,full_name:'Synthetic '+role,...(role==='student'?{class_id:classId,board_id:'fbise',stream:'Pre-Engineering',plan_type:'all'}:{})})),teachers:[{id:teacherRow,user_id:ids.teacher},{id:'other-teacher-row',user_id:ids.other}],class_offerings:[offering],enrollments:[{student_id:ids.student,offering}],tests:[],test_sessions:[],test_schedule_entries:[],fbise_schedule_entries:[],test_submissions:[]};
let fixtureRowCap=null;
let fakeRole='admin',rejectStorage=false,rejectGrade=false,replaceOnGrade=null,entitled=true,afterPut=null,rejectGradingCounts=false;
const privatePdfs=new Map();
globalThis.fetch=async()=>{throw Error('External network prohibited during fixture initialization');};
const copies=value=>structuredClone(value);
function dbClient(){
  return {auth:{getUser:async token=>({data:{user:ids[token]?{id:ids[token]}:null},error:ids[token]?null:{message:'invalid fixture token'}}),getSession:async()=>({data:{session:{access_token:fakeRole}}})},
    rpc:async(name,args)=>{assert.equal(name,'sch_student_section_allowed');assert.equal(args.section,'tests');return {data:entitled,error:null};},
    storage:{from(bucketName){assert.equal(bucketName,'test-papers');return {download:async path=>({data:privatePdfs.get(path)||null,error:privatePdfs.has(path)?null:{message:'not found'}})};}},
    from(table){
      assert.ok(table in tables,'Unexpected local table '+table);
      let mode='read',payload=null,filters=[],head=false,countRequested=false,bounds=null;
      const evaluate=()=>{
        const rows=tables[table];
        if (mode==='update'&&table==='test_submissions'&&replaceOnGrade) {
          const replace=replaceOnGrade; replaceOnGrade=null;
          Object.assign(rows.find(row=>row.id===replace.id),replace.patch);
        }
        const match=row=>filters.every(f=>f(row));
        let results=rows.filter(match);
        if(countRequested&&table==='test_submissions'&&rejectGradingCounts)return {data:null,error:{message:'fixture count unavailable'},count:null};
        if(mode==='upsert'){let existing=rows.find(r=>r.id===payload.id);if(existing)Object.assign(existing,copies(payload));else rows.push(existing=copies(payload));results=[existing];}
        else if(mode==='insert'){if(rows.some(r=>r.id===payload.id))return {data:null,error:{message:'duplicate'}};rows.push(copies(payload));results=[rows.at(-1)];}
        else if(mode==='update'){if(rejectGrade&&table==='test_submissions')return {data:null,error:{message:'fixture write failed'}};for(const row of results)Object.assign(row,copies(payload));}
        const count=countRequested?results.length:null;
        if(bounds)results=results.slice(bounds[0],bounds[1]+1);
        if(fixtureRowCap!==null&&mode==='read')results=results.slice(0,fixtureRowCap);
        return {data:copies(results),error:null,count};
      };
      const convert=single=>{const res=evaluate();if(res.error)return res;if(single==='maybe'&&res.data.length===0)return {...res,data:null};if(res.data.length!==1)return {data:null,error:{message:'not one row'}};return {...res,data:res.data[0]};};
      const q={select(_x,opts){head=opts?.head||false;countRequested=head||opts?.count==='exact';return q;},range(a,b){bounds=[a,b];return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},in(k,v){filters.push(r=>v.includes(r[k]));return q;},is(k,v){filters.push(r=>r[k]===v);return q;},order(){return q;},insert(v){mode='insert';payload=v;return q;},upsert(v){mode='upsert';payload=v;return q;},update(v){mode='update';payload=v;return q;},single:async()=>convert('one'),maybeSingle:async()=>convert('maybe'),then:(ok,err)=>Promise.resolve().then(evaluate).then(ok,err)};
      return q;
    }};
}
globalThis.__examDbFactory=(url,key)=>{assert.equal(url,'https://isolated.invalid');assert.ok(['fixture-anon','fixture-service'].includes(key));return dbClient();};
globalThis.__examBrowserDb=dbClient();
const plugin={name:'isolated-exam-db',setup(b){
  b.onResolve({filter:/^@supabase\/supabase-js$/},()=>({path:'server',namespace:'exam-fixture'}));
  b.onResolve({filter:/^\.\/supabase$/},()=>({path:'browser',namespace:'exam-fixture'}));
  b.onLoad({filter:/.*/,namespace:'exam-fixture'},({path})=>({loader:'js',contents:path==='server'?'export const createClient=globalThis.__examDbFactory;':'export const supabase=globalThis.__examBrowserDb; export const isSupabaseConfigured=true; export const supabaseUrl="https://isolated.invalid"; export const supabaseAnonKey="fixture-anon";'}));
}};
async function bundled(path){
 const r=await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',banner:{js:"import { createRequire } from 'node:module'; const require=createRequire(process.cwd()+'/package.json');"},plugins:[plugin]});
 return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));
}
const worker=(await bundled('src/worker.ts')).default;
const client=await bundled('src/lib/writtenTestService.ts');
const stored=new Map();
const bucket={
 async put(key,bytes,metadata){if(rejectStorage)return null;stored.set(key,{body:new Uint8Array(bytes),size:bytes.byteLength,customMetadata:metadata.customMetadata,httpMetadata:metadata.httpMetadata,writeHttpMetadata(h){if(metadata.httpMetadata?.contentType)h.set('Content-Type',metadata.httpMetadata.contentType);},uploaded:new Date()});if(afterPut)afterPut(key);return {key};},
 async get(key){return stored.get(key)||null;},async head(key){return stored.get(key)||null;},async delete(key){stored.delete(key);}
};
const env={SUPABASE_URL:'https://isolated.invalid',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',NOTES_BUCKET:bucket};
let requests=[];
globalThis.fetch=async(input,init)=>{
 const raw=typeof input==='string'?input:input.url;
 assert.ok(raw.startsWith('/api/'),'No external network permitted in rehearsal: '+raw);
 const req=new Request('https://scholario-fixture.invalid'+raw,init);
 requests.push({method:req.method,path:new URL(req.url).pathname,role:fakeRole});
 return worker.fetch(req,env,{waitUntil(){}});
};
const future=()=>new Date(Date.now()+30*60*1000).toISOString();
test('isolated full written exam: admin publishes, student uploads and reloads, teacher grades, student reloads and keeps original',async()=>{
 const paper={id:'fixture-exam-'+randomUUID(),title:'Synthetic rehearsal only',subject:'Physics',grade:'11',stream:'Pre-Engineering',board:'fbise',due_date:future(),duration_minutes:30,total_marks:4,pass_marks:2,type:'short_question',questions:[{id:'q1',type:'short_question',question:'Explain acceleration',marks:4}],instructions:'Mock exam',status:'draft'};
 assert.equal((await client.saveWrittenTest(paper,'admin')).status,'draft');
 fakeRole='student';assert.equal((await client.getWrittenTests()).length,0);
 fakeRole='admin';assert.equal((await client.publishWrittenTest(paper.id,'admin')).status,'published');
 tables.test_sessions.push({id:'fixture-session',test_id:paper.id,board:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',status:'published',starts_at:new Date(Date.now()-1000).toISOString(),ends_at:future()});
 fakeRole='student';const visible=(await client.getWrittenTests()).find(x=>x.id===paper.id);assert.equal(visible.questions.length,1);
 const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ2QAAAAASUVORK5CYII=','base64');
 const uploaded=await client.uploadExamQuestionPhoto(paper.id,ids.student,'q1',new Blob([image],{type:'image/png'}));assert.ok(stored.has(uploaded.r2_key));
 rejectStorage=true;await assert.rejects(client.uploadExamQuestionPhoto(paper.id,ids.student,'q1',new Blob([image],{type:'image/png'})),/Photo upload failed/);rejectStorage=false;
 assert.equal(stored.size,1);assert.deepEqual(stored.get(uploaded.r2_key).body,new Uint8Array(image));
 const sub={id:'fixture-sub-'+randomUUID(),test_id:paper.id,student_id:ids.student,answers:[{question_id:'q1',r2_key:uploaded.r2_key}],time_spent_seconds:42};
 assert.equal((await client.submitWrittenTest(sub)).id,sub.id);
 assert.equal((await client.getWrittenSubmissions())[0].id,sub.id);
 assert.equal((await client.submitWrittenTest(sub)).id,sub.id);assert.equal(tables.test_submissions.length,1);
 fakeRole='other';assert.equal((await client.getWrittenSubmissions()).length,0);
 await assert.rejects(client.gradeWrittenSubmission({submission_id:sub.id,per_question_grades:[{question_id:'q1',marks_awarded:3}],graded_by:ids.other,graded_by_name:'Mock unrelated'}));
 fakeRole='teacher';const found=(await client.getWrittenSubmissions())[0];assert.equal(found.id,sub.id);assert.equal(found.status,'submitted');
 // The actual staff list must count pending written answers without sending
 // answer payloads, while students cannot request staff-wide counts.
 const countPaper=async()=> (await client.getWrittenTests({includeGradingCounts:true})).find(t=>t.id===paper.id);
 for(const role of ['admin','teacher']){
   fakeRole=role;const counted=await countPaper();assert.equal(counted.submissions_count,1);assert.equal(counted.graded_count,0);
 }
 fakeRole='other';assert.equal((await client.getWrittenTests({includeGradingCounts:true})).length,0);
 fakeRole='student';const studentList=await worker.fetch(new Request('https://scholario-fixture.invalid/api/written-tests?grading_counts=1',{headers:{Authorization:'Bearer student'}}),env,{waitUntil(){}});
 const ownMetadata=(await studentList.json()).tests.find(t=>t.id===paper.id);
 assert.equal(Object.hasOwn(ownMetadata,'submissions_count'),false);assert.equal(Object.hasOwn(ownMetadata,'graded_count'),false);
 fakeRole='admin';rejectGradingCounts=true;await assert.rejects(client.getWrittenTests({includeGradingCounts:true}),/Tests unavailable/);
 rejectGradingCounts=false;fakeRole='teacher';
 const originalBytes=await client.readAnswerPhoto(found.answers[0].photo_url,sub.id,new AbortController().signal);
 assert.deepEqual(new Uint8Array(await originalBytes.arrayBuffer()),new Uint8Array(image));
 const payload={submission_id:sub.id,answer_revision:found.answer_revision,per_question_grades:[{question_id:'q1',marks_awarded:3,remarks:'Good'}],teacher_feedback:'Mock feedback',graded_by:ids.teacher,graded_by_name:'Mock teacher'};
 // An older list snapshot is no longer acceptable even if a replacement kept the same id.
 const raw=tables.test_submissions[0];
 const beforeFeedback=raw.feedback;
 const revised=JSON.parse(beforeFeedback);
 revised.answers[0].r2_key='written-answers/'+randomUUID();
 raw.feedback=JSON.stringify(revised);
 await assert.rejects(client.gradeWrittenSubmission(payload),/Answer sheet changed/);
 assert.equal(raw.status,'submitted');
 // Also simulate replacement between server read and UPDATE: the CAS must fail.
 raw.feedback=beforeFeedback;
 replaceOnGrade={id:sub.id,patch:{feedback:JSON.stringify(revised)}};
 await assert.rejects(client.gradeWrittenSubmission(payload),/Grade unconfirmed/);
 assert.equal(raw.status,'submitted');
 raw.feedback=beforeFeedback;
 rejectGrade=true;await assert.rejects(client.gradeWrittenSubmission(payload),/Grade unconfirmed/);rejectGrade=false;
 assert.equal(tables.test_submissions[0].status,'submitted');assert.ok(stored.has(uploaded.r2_key));
 assert.equal((await client.gradeWrittenSubmission(payload)).status,'graded');
 for(const role of ['admin','teacher']){
   fakeRole=role;const counted=await countPaper();assert.equal(counted.submissions_count,1);assert.equal(counted.graded_count,1);
 }
 fakeRole='student';const fresh=(await client.getWrittenSubmissions())[0];assert.equal(fresh.status,'graded');assert.equal(fresh.final_score,3);assert.equal(fresh.answers[0].r2_key,uploaded.r2_key);assert.equal(fresh.teacher_feedback,'Mock feedback');
 assert.equal(tables.test_submissions.length,1);assert.equal(stored.size,1);
 // Exact metadata count must not silently truncate at a single 500-row page.
 const many=Array.from({length:501},(_,i)=>({id:'synthetic-count-'+i,test_id:paper.id,file_type:'short_written',status:i%2===0?'submitted':'graded'}));
 tables.test_submissions.push(...many);
 try{
   fakeRole='admin';const counted=await countPaper();assert.equal(counted.submissions_count,502);assert.equal(counted.graded_count,251);
 }finally{tables.test_submissions=tables.test_submissions.filter(row=>!row.id.startsWith('synthetic-count-'));fakeRole='student';}
 // The selected test must be scoped before reading answers, including when
 // other history is malformed or the selected paper spans multiple pages.
 const otherPaper={...tables.tests.find(t=>t.id===paper.id),id:'synthetic-review-other'};
 tables.tests.push(otherPaper);
 const reviewRows=Array.from({length:251},(_,i)=>({...raw,id:'synthetic-review-'+i,student_id:'synthetic-student-'+i,test_id:paper.id}));
 tables.test_submissions.push(...reviewRows,{...raw,id:'synthetic-review-unrelated',test_id:otherPaper.id,feedback:'malformed unrelated history'});
 try{
   fakeRole='admin';const selected=await client.getWrittenSubmissions({testId:paper.id});
   assert.equal(selected.length,252);assert.ok(selected.every(x=>x.test_id===paper.id));
   fakeRole='teacher';assert.equal((await client.getWrittenSubmissions({testId:paper.id})).length,252);
   fakeRole='other';assert.deepEqual(await client.getWrittenSubmissions({testId:paper.id}),[]);
   fakeRole='student';const onlyMine=await client.getWrittenSubmissions({testId:paper.id});
   assert.deepEqual(onlyMine.map(x=>x.id),[sub.id]);
   fakeRole='admin';rejectGradingCounts=true;
   await assert.rejects(client.getWrittenSubmissions({testId:paper.id}),/Could not verify written submissions/);
 }finally{rejectGradingCounts=false;tables.tests=tables.tests.filter(t=>t.id!==otherPaper.id);tables.test_submissions=tables.test_submissions.filter(row=>!row.id.startsWith('synthetic-review-'));fakeRole='student';}
 console.log('Actual Worker + client service isolated rehearsal passed:',requests.length,'requests; no network or production records.');
});

test('imported schedule controls actual question GET, photo upload and original submission even when a legacy session is open',async()=>{
 const paper={id:'fixture-imported-'+randomUUID(),title:'Synthetic imported only',subject:'Physics',grade:'11',stream:'Pre-Engineering',board:'fbise',due_date:future(),duration_minutes:30,total_marks:4,pass_marks:2,type:'short_question',questions:[{id:'q2',type:'short_question',question:'Explain velocity',marks:4}],instructions:'Mock imported exam',status:'published'};
 fakeRole='admin';await client.saveWrittenTest(paper,'admin');
 const row={id:randomUUID(),linked_test_id:paper.id,test_id:null,board_id:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',status:'published',setup_status:'ready',starts_at:new Date(Date.now()-5000).toISOString(),ends_at:future()};
 tables.test_schedule_entries.push(row);
 tables.test_sessions.push({id:'legacy-imported',test_id:paper.id,board:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',status:'published',starts_at:new Date(Date.now()-1000).toISOString(),ends_at:future()});
 const img=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ2QAAAAASUVORK5CYII=','base64');
 const upload=()=>client.uploadExamQuestionPhoto(paper.id,ids.student,'q2',new Blob([img],{type:'image/png'}));
 const questions=async()=>(await client.getWrittenTests()).find(x=>x.id===paper.id)?.questions.length;
 fakeRole='student';assert.equal(await questions(),0);await assert.rejects(upload());
 row.status='live';row.setup_status='live';row.starts_at=new Date(Date.now()+10000).toISOString();
 assert.equal(await questions(),0);await assert.rejects(upload());
 row.starts_at=new Date(Date.now()-1000).toISOString();row.grade='10';assert.equal(await questions(),0);await assert.rejects(upload());
 row.grade='11';assert.equal(await questions(),1);const photo=await upload();
 const sub={id:'imported-sub-'+randomUUID(),test_id:paper.id,student_id:ids.student,answers:[{question_id:'q2',r2_key:photo.r2_key}],time_spent_seconds:42};
 const before=tables.test_submissions.length;
 row.status='closed';assert.equal(await questions(),0);await assert.rejects(client.submitWrittenTest(sub));assert.equal(tables.test_submissions.length,before);
 row.status='live';row.ends_at=new Date(Date.now()-100).toISOString();assert.equal(await questions(),0);await assert.rejects(client.submitWrittenTest(sub));
 row.ends_at=future();assert.equal((await client.submitWrittenTest(sub)).id,sub.id);assert.equal(tables.test_submissions.length,before+1);
 row.status='closed';assert.equal((await client.submitWrittenTest(sub)).id,sub.id);assert.equal(tables.test_submissions.length,before+1);
});


test('ordinary grading rejects stale file versions and racing replacements, then accepts exact fresh review',async()=>{
 const student=ids.student,id='fixture-pdf-'+randomUUID(),test_id='fixture-test-'+randomUUID();
 tables.tests.push({id:test_id,title:'Ordinary grading fixture',board:'fbise',board_id:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',teacher_id:teacherRow,file_type:'pdf',file_path:'tests/'+test_id+'_paper.pdf',status:null,published_at:new Date().toISOString(),total_marks:10,due_date:future()});
 const original={id,test_id,student_id:student,status:'submitted',file_type:'pdf',file_path:'submissions/'+student+'/old.pdf',submitted_at:new Date(Date.now()-3000).toISOString(),graded_at:null,marks_obtained:null};
 tables.test_submissions.push({...original});
 const row=tables.test_submissions.at(-1);
 const reviewed=(r)=>Object.fromEntries(['id','test_id','student_id','file_path','file_type','submitted_at','status','graded_at'].map(k=>[k,r[k]]));
 const grade=(review,role='teacher')=>worker.fetch(new Request('https://scholario-fixture.invalid/api/submissions/grade',{
   method:'POST',headers:{Authorization:'Bearer '+role,'Content-Type':'application/json'},
   body:JSON.stringify({submission_id:id,review,marks_obtained:8,max_marks:10,teacher_feedback:'Fixture'})
 }),env,{waitUntil(){}});
 assert.equal((await grade(undefined)).status,409);
 assert.equal((await grade(reviewed(row),'student')).status,403);
 const replacement={file_path:'submissions/'+student+'/new.pdf',submitted_at:new Date(Date.now()-2000).toISOString()};
 Object.assign(row,replacement);
 assert.equal((await grade(reviewed(original))).status,409);
 assert.equal(row.marks_obtained,null);
 const staleView='?review='+encodeURIComponent(JSON.stringify([original.file_path,original.submitted_at]));
 for(const path of ['view','dl']) {
   const res=await worker.fetch(new Request('https://scholario-fixture.invalid/api/submissions/'+path+'/'+id+staleView,{headers:{Authorization:'Bearer teacher'}}),env,{waitUntil(){}});
   assert.equal(res.status,409);
 }
 const secondReview=reviewed(row);
 replaceOnGrade={id,patch:{file_path:'submissions/'+student+'/newest.pdf',submitted_at:new Date().toISOString()}};
 assert.equal((await grade(secondReview)).status,409);
 assert.equal(row.status,'submitted');
 const freshReview=reviewed(row);
 const saved=await grade(freshReview);
 assert.equal(saved.status,200);
 assert.equal((await saved.json()).submission.file_path,freshReview.file_path);
 assert.equal(row.marks_obtained,8);
 assert.equal(row.status,'graded');
 assert.equal((await grade(freshReview)).status,409);
});

function ordinaryRequest(path,role='student',init={}){
 return worker.fetch(new Request('https://scholario-fixture.invalid'+path,{...init,headers:{...(role?{Authorization:'Bearer '+role}:{}),...init.headers}}),env,{waitUntil(){}});
}
function ordinaryPaper(id,extra={}){
 return {id,title:'Synthetic ordinary paper',board:'fbise',board_id:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',
  teacher_id:teacherRow,file_type:'pdf',file_path:'tests/'+id+'_paper.pdf',file_url:'/api/tests/view/'+id,status:null,published_at:new Date().toISOString(),
  created_at:new Date().toISOString(),total_marks:10,due_date:future(),instructions:'Synthetic question instructions',
  answer_key_path:'tests/'+id+'/answer-key.pdf',answer_key_url:'PRIVATE-ANSWER-KEY',...extra};
}
const submitOrdinary=(id,role='student')=>{
 const form=new FormData();form.set('file',new File(['%PDF-1.7\nfixture'],'sheet.pdf',{type:'application/pdf'}));
 form.set('test_id',id);form.set('student_name','FORGED NAME');form.set('student_email','forged@invalid.test');
 return ordinaryRequest('/api/submissions/upload',role,{method:'POST',body:form});
};
const paperList=async(role='student')=>{
 const response=await ordinaryRequest('/api/student-class-tests',role);
 assert.equal(response.status,200);return (await response.json()).tests;
};
test('ordinary endpoints retain legacy class papers, deny unauthenticated, unentitled and unrelated access',async()=>{
 const id='legacy-regular-'+randomUUID();
 const paper=ordinaryPaper(id);
 tables.tests.push(paper);
 const data=new TextEncoder().encode('%PDF-1.7 synthetic legacy file');
 await bucket.put(paper.file_path,data,{customMetadata:{testId:id},httpMetadata:{contentType:'application/pdf'}});
 assert.equal((await ordinaryRequest('/api/student-class-tests',null)).status,401);
 assert.equal((await ordinaryRequest('/api/tests/view/'+id,null)).status,401);
 assert.equal((await ordinaryRequest('/api/tests/view/'+id,'other')).status,403);
 entitled=false;assert.equal((await ordinaryRequest('/api/student-class-tests')).status,403);
 assert.equal((await ordinaryRequest('/api/tests/dl/'+id)).status,403);
 assert.equal((await submitOrdinary(id)).status,403);entitled=true;
 const view=await ordinaryRequest('/api/tests/view/'+id);
 assert.equal(view.status,200);
 assert.equal(view.headers.get('cache-control'),'private, no-store');
 assert.equal(await view.text(),new TextDecoder().decode(data));
 const found=(await paperList()).find(t=>t.id===id);
 assert.equal(found.paper_access,'open');assert.equal(found.can_submit,true);assert.equal(found.has_submission,false);
 assert.equal('answer_key_path' in found,false);assert.equal('answer_key_url' in found,false);
 assert.equal('file_path' in found,false);
 // Existing all-subject class profile remains eligible even without an enrollment row.
 const enrollment=tables.enrollments.shift();
 try {
   assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,200);
   const profile=tables.profiles.find(p=>p.id===ids.student);profile.plan_type=null;
   assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,403);
   profile.plan_type='custom';profile.subjects=['Chemistry'];
   assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,403);
   profile.subjects=['Physics'];
   assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,200);
   profile.plan_type='all';profile.subjects=[];
 } finally {tables.enrollments.push(enrollment);}
 const wrong=ordinaryPaper('wrong-course-'+randomUUID(),{subject:'Chemistry'});tables.tests.push(wrong);
 assert.equal((await ordinaryRequest('/api/tests/view/'+wrong.id)).status,403);
 assert.equal((await submitOrdinary(wrong.id)).status,403);
 assert.equal((await paperList()).some(t=>t.id===wrong.id),false);
 paper.due_date=new Date(Date.now()-10).toISOString();
 assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,200); // ordinary homework review
 assert.equal((await submitOrdinary(id)).status,409);
 assert.equal((await paperList()).find(t=>t.id===id).can_submit,false);
});
test('ordinary imported exam: Save Ready/early/closed denied, exact live private PDF opens, submission and assigned teacher grading succeed',async()=>{
 const scheduleId=randomUUID(),id='schedule-'+scheduleId,path=scheduleId+'/fixture.pdf';
 const starts=new Date(Date.now()-1000).toISOString(),ends=future();
 const paper=ordinaryPaper(id,{schedule_entry_id:scheduleId,file_path:'test-papers/'+path,stream:'all',status:'published'});
 const row={id:scheduleId,linked_test_id:id,board_id:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',teacher_id:teacherRow,teacher_user_id:ids.teacher,
  paper_file_path:path,status:'published',setup_status:'ready',starts_at:starts,ends_at:ends};
 tables.tests.push(paper);tables.test_schedule_entries.push(row);
 tables.test_sessions.push({id:'legacy-cannot-bypass',test_id:id,board:'fbise',grade:'11',subject:'Physics',stream:'all',status:'published',starts_at:starts,ends_at:ends});
 privatePdfs.set(path,new Blob(['%PDF-1.7 fixture private'],{type:'application/pdf'}));
 for(const route of ['view','dl'])assert.equal((await ordinaryRequest('/api/tests/'+route+'/'+id)).status,409);
 assert.equal((await paperList()).some(t=>t.id===id),false);
 const before=tables.test_submissions.length,storageBefore=stored.size;
 assert.equal((await submitOrdinary(id)).status,409);
 assert.equal(tables.test_submissions.length,before);assert.equal(stored.size,storageBefore);
 row.status='live';row.setup_status='live';row.starts_at=new Date(Date.now()+60000).toISOString();
 assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,409);
 assert.equal((await submitOrdinary(id)).status,409);
 row.starts_at=starts;row.stream='Medical';
 assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,409);
 row.stream='Pre-Engineering';
 const view=await ordinaryRequest('/api/tests/view/'+id),download=await ordinaryRequest('/api/tests/dl/'+id);
 assert.equal(view.status,200);assert.equal(download.status,200);
 assert.equal(await view.text(),'%PDF-1.7 fixture private');assert.equal(await download.text(),'%PDF-1.7 fixture private');
 assert.match(download.headers.get('content-disposition'),/^attachment/);
 assert.equal((await paperList()).find(t=>t.id===id).paper_access,'open');
 row.paper_file_path=scheduleId+'/other.pdf';
 assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,503);
 row.paper_file_path=path;
 // A schedule-specific assignee can review independently from their ordinary
 // offering, and the former offering teacher cannot bypass explicit assignment.
 row.teacher_id='other-teacher-row';row.teacher_user_id=ids.other;
 assert.equal((await ordinaryRequest('/api/tests/view/'+id,'teacher')).status,403);
 assert.equal((await ordinaryRequest('/api/tests/view/'+id,'other')).status,200);
 row.teacher_id=teacherRow;row.teacher_user_id=ids.teacher;
 afterPut=()=>{row.status='closed';row.setup_status='closed';afterPut=null;};
 assert.equal((await submitOrdinary(id)).status,409);
 assert.equal(tables.test_submissions.length,before);assert.equal(stored.size,storageBefore);
 row.status='live';row.setup_status='live';
 const response=await submitOrdinary(id);assert.equal(response.status,200);
 const saved=(await response.json()).submission;
 assert.equal(saved.student_id,ids.student);assert.equal(saved.student_name,'Synthetic student');
 assert.notEqual(saved.student_email,'forged@invalid.test');
 assert.ok(stored.has(saved.file_path));
 row.status='closed';row.setup_status='closed';
 assert.equal((await ordinaryRequest('/api/tests/view/'+id)).status,409);
 assert.equal((await submitOrdinary(id)).status,409);
 const history=(await paperList()).find(t=>t.id===id);
 assert.equal(history.paper_access,'closed');assert.equal(history.file_url,'');assert.equal(history.instructions,null);
 assert.equal(history.history_only,true);assert.equal(history.can_submit,false);assert.equal(history.has_submission,true);
 assert.equal((await ordinaryRequest('/api/submissions/view/'+saved.id,'student')).status,200);
 assert.equal((await ordinaryRequest('/api/submissions/dl/'+saved.id,'other')).status,403);
 assert.equal((await ordinaryRequest('/api/submissions/dl/'+saved.id,'teacher')).status,200);
 const review=Object.fromEntries(['id','test_id','student_id','file_path','file_type','submitted_at','status','graded_at'].map(k=>[k,saved[k]??null]));
 const body=JSON.stringify({submission_id:saved.id,review,marks_obtained:8,max_marks:10});
 const grade=(role)=>ordinaryRequest('/api/submissions/grade',role,{method:'POST',headers:{'Content-Type':'application/json'},body});
 assert.equal((await grade('other')).status,403);
 // Fixture database nulls mirror Postgres nullable graded_at.
 tables.test_submissions.find(s=>s.id===saved.id).graded_at=null;
 const graded=await grade('teacher');assert.equal(graded.status,200);
 assert.equal((await graded.json()).submission.marks_obtained,8);
});

test('actual worker fee-settings route reads defaults and persists only authorized shared settings',async()=>{
 const configObjects=new Map();
 const bucket={get:async key=>configObjects.has(key)?{json:async()=>JSON.parse(configObjects.get(key))}:null,
 put:async(key,value)=>{configObjects.set(key,value);return {key};}};
 const isolatedEnv={...env,NOTES_BUCKET:bucket};
 const call=(method='GET',token)=>worker.fetch(new Request('https://scholario-fixture.invalid/api/fee-settings',{
   method,headers:{...(token?{Authorization:'Bearer '+token}:{})},...(method==='POST'?{body:JSON.stringify({per_subject_fee:1800,auto_upgrade_threshold:4})}:{})
 }),isolatedEnv,{waitUntil(){}});
 assert.deepEqual(await (await call()).json(),{per_subject_fee:1000,auto_upgrade_threshold:3});
 assert.equal((await call('POST')).status,401);
 assert.equal((await call('POST','student')).status,403);
 assert.equal(configObjects.size,0);
 assert.equal((await call('POST','admin')).status,200);
 assert.deepEqual(await (await call()).json(),{per_subject_fee:1800,auto_upgrade_threshold:4});
 assert.equal(configObjects.size,1);
 assert.deepEqual([...configObjects.keys()],['system-config/subject-pricing-v1.json']);
});


test('student assessment countdown flag is own-history only even during an open paper',async()=>{
 const id='countdown-projection-'+randomUUID();
 const paper=ordinaryPaper(id,{status:'published',duration_minutes:30,due_date:new Date(Date.now()+15*60000).toISOString()});
 tables.tests.push(paper);
 try {
   const first=(await paperList()).find(t=>t.id===id);
   assert.equal(first.has_submission,false);assert.equal(first.paper_access,'open');
   tables.test_submissions.push({id:'other-history-'+id,test_id:id,student_id:ids.other,file_type:'pdf'});
   assert.equal((await paperList()).find(t=>t.id===id).has_submission,false);
   tables.test_submissions.push({id:'own-history-'+id,test_id:id,student_id:ids.student,file_type:'pdf'});
   const submitted=(await paperList()).find(t=>t.id===id);
   assert.equal(submitted.has_submission,true);assert.equal(submitted.paper_access,'open');
   assert.equal(submitted.history_only,false);
   assert.equal('student_id' in submitted,false);assert.equal('file_path' in submitted,false);
 } finally {
   tables.tests.splice(tables.tests.indexOf(paper),1);
   tables.test_submissions=tables.test_submissions.filter(x=>x.test_id!==id);
 }
});

test('direct timed PDF answer uploaded through actual browser helper and Worker, persists, appears for admin and teacher',async()=>{
 const id='direct-test-audit-'+randomUUID();
 const clock=Date.now();
 const paper=ordinaryPaper(id,{title:'ENGLISH T1 synthetic reproduction',status:'published',stream:'all',
  published_at:new Date(clock-15*60000).toISOString(),duration_minutes:50,due_date:new Date(clock+35*60000).toISOString()});
 tables.tests.push(paper);
 const db=await bundled('src/lib/db.ts');
 class IsolatedXHR {
   constructor(){this.upload={};this.headers={};}
   open(method,path){this.method=method;this.path=path;}
   setRequestHeader(key,val){this.headers[key]=val;}
   send(form){
     assert.equal(this.timeout,5*60*1000);
     Promise.resolve().then(async()=>{
       const response=await worker.fetch(new Request('https://scholario-fixture.invalid'+this.path,{method:this.method,headers:this.headers,body:form}),env,{waitUntil(){}});
       this.status=response.status;this.responseText=await response.text();this.onload();
     }).catch(err=>{console.error('synthetic XHR error',err);this.onerror();});
   }
 }
 globalThis.XMLHttpRequest=IsolatedXHR;
 fakeRole='student';
 const found=(await paperList()).find(x=>x.id===id);
 assert.equal(found.can_submit,true);
 await assert.rejects(db.uploadTestSubmissionToR2(new File([], 'empty.pdf'),{test_id:id}),/non-empty answer sheet/);
 await assert.rejects(db.uploadTestSubmissionToR2(new File(['x'], 'wrong.exe'),{test_id:id}),/Unsupported answer format/);
 assert.equal(tables.test_submissions.filter(x=>x.test_id===id).length,0);
 for(const [ext,mime] of [['pdf','application/pdf'],['jpg','image/jpeg'],['png','image/png']]){
  const file=new File(['synthetic answer only'], 'answer.'+ext,{type:mime});
  const result=await db.uploadTestSubmissionToR2(file,{test_id:id,file_type:ext==='pdf'?'pdf':'image'});
  assert.equal(result.success,true);
  assert.equal(result.submission.student_id,ids.student);
  assert.equal(result.submission.status,'submitted');
  assert.ok(stored.has(result.submission.file_path));
 }
 assert.equal(tables.test_submissions.filter(x=>x.test_id===id).length,1);
 const own=await db.getSubmissionsForStudent(ids.student,true);
 assert.ok(own.some(x=>x.test_id===id));
 fakeRole='admin';
 const foundForGrading=(await db.getAllTests(true)).find(x=>x.id===id);
 assert.equal(foundForGrading.submissions_count,1);
 assert.equal(foundForGrading.graded_count,0);
 const staffRows=await db.getSubmissionsForTest(id,undefined,true);
 assert.equal(staffRows.length,1);
 assert.equal(staffRows[0].file_type,'image');
 fakeRole='teacher';
 assert.equal((await ordinaryRequest('/api/submissions/view/'+staffRows[0].id,'teacher')).status,200);
 const expired=new Date(Date.now()-1).toISOString();paper.due_date=expired;
 fakeRole='student';
 await assert.rejects(db.uploadTestSubmissionToR2(new File(['another synthetic file'],'answer.pdf'),{test_id:id,file_type:'pdf'}),/window is not open or has closed/);
 assert.equal(tables.test_submissions.filter(x=>x.test_id===id).length,1);
 fakeRole='admin';
 assert.equal((await db.getAllTests(true)).find(x=>x.id===id).submissions_count,1);
});

test('actual combined assessment queue includes pending online tests and excludes fully graded tests',()=>{
 const source=readFileSync('src/components/tests/AssessmentCentre.tsx','utf8');
 const pending=source.slice(source.indexOf('const pending='),source.indexOf('export default function AssessmentCentre'));
 const listing=source.slice(source.indexOf('  const items=['),source.indexOf('  const open='));
 const code=transformSync(pending+listing+'\nreturn matches.map(({test,count})=>({id:test.id,count}));',{loader:'ts'}).code;
 const run=new Function('tests','writtenTests','failed','onlineFailed','query','filter',code);
 const paper=(id,submissions_count,graded_count)=>({id,title:id,subject:'Physics',grade:'11',created_at:'2026-12-29T00:00:00Z',submissions_count,graded_count});
 const standard=[paper('pdf-pending',3,2),paper('pdf-done',2,2)];
 const online=[paper('online-pending',2,1),paper('online-done',3,3),paper('online-empty',0,0)];
 assert.deepEqual(run(standard,online,false,false,'','pending'),[{id:'pdf-pending',count:1},{id:'online-pending',count:1}]);
 assert.deepEqual(run(standard,online,false,false,'','online').map(x=>x.id),online.map(x=>x.id));
 assert.deepEqual(run(standard,online,false,true,'','pending'),[{id:'pdf-pending',count:1}]);
 assert.match(source,/filter==='pending'&&\(failed\|\|onlineFailed\)\?'Grading queue could not be verified'/);
});

test('actual written review effect refreshes with parent revision and grade success refreshes queue',()=>{
 const parent=readFileSync('src/components/tests/AssessmentCentre.tsx','utf8');
 const child=readFileSync('src/components/teacher/WrittenTestSubmissionsList.tsx','utf8');
 assert.match(parent,/<WrittenTestSubmissionsList[^>]+revision=\{revision\} onQueueChanged=\{\(\)=>void fetchData\(\)\}/);
 assert.match(parent,/setRevision\(n=>n\+1\);void fetchData\(\)/);
 // Execute the actual refresh effect using a tiny dependency-aware hook fixture.
 const begin=child.indexOf('  useEffect(() => {\n    void fetchData();');
 const end=child.indexOf('\n\n  useEffect(',begin);
 assert.ok(begin>=0&&end>begin);
 const run=new Function('useEffect','fetchData','request','userRole','filterTestId','teacherScope','profile','effIsTeacher','revision',child.slice(begin,end));
 let previous,cleanup,loads=0;const request={current:0};
 const useEffect=(effect,deps)=>{if(previous&&deps.every((v,i)=>Object.is(v,previous[i])))return;cleanup?.();previous=deps;cleanup=effect();};
 const scope={},profile={id:'synthetic-admin'};
 for(const revision of [0,0,1,1,2])run(useEffect,async()=>{loads++;},request,'admin','fixture-paper',scope,profile,false,revision);
 assert.equal(loads,3);assert.equal(request.current,2);
 assert.match(child,/onQueueChanged\?\.\(\);\s+void fetchData\(\);/);
});


test('regular staff queue and selected paper read beyond capped history, never reporting truncated totals',async()=>{
 const db=await bundled('src/lib/db.ts');
 const oldTests=tables.tests,oldSubs=tables.test_submissions,oldRole=fakeRole;
 const paper=ordinaryPaper('regular-target',{title:'Synthetic selected paper'});
 const history=Array.from({length:1001},(_,i)=>ordinaryPaper('regular-history-'+i,{title:'Synthetic history'}));
 const others=history.map((t,i)=>({id:'history-sub-'+i,test_id:t.id,student_id:ids.student,file_type:'pdf',status:'graded'}));
 const selected=Array.from({length:1002},(_,i)=>({id:'selected-sub-'+i,test_id:paper.id,student_id:ids.student,file_type:'pdf',status:i===1001?'submitted':'graded',student_name:'Fixture student'}));
 try {
  fakeRole='admin';fixtureRowCap=1000;tables.tests=[...history,paper];tables.test_submissions=[...others,...selected];
  const all=await db.getAllTests(true);
  assert.equal(all.length,1002);
  const target=all.find(t=>t.id===paper.id);
  assert.equal(target.submissions_count,1002);assert.equal(target.graded_count,1001);
  const exact=await db.getSubmissionsForTest(paper.id,undefined,true);
  assert.equal(exact.length,1002);assert.ok(exact.every(s=>s.test_id===paper.id));
  assert.equal(exact.filter(s=>s.status==='submitted').length,1);
  rejectGradingCounts=true;
  await assert.rejects(db.getAllTests(true));
  await assert.rejects(db.getSubmissionsForTest(paper.id,undefined,true));
 }finally{fixtureRowCap=null;rejectGradingCounts=false;fakeRole=oldRole;tables.tests=oldTests;tables.test_submissions=oldSubs;}
});

test('student listing remains available past the global paper cap and only returns eligible papers and own history',async()=>{
 const db=await bundled('src/lib/db.ts');
 const oldTests=tables.tests,oldSubs=tables.test_submissions,oldRole=fakeRole;
 const eligible=ordinaryPaper('student-new-paper');
 const prior=ordinaryPaper('student-prior-paper',{subject:'Chemistry'});
 const foreignPaper=ordinaryPaper('student-foreign-paper',{subject:'Chemistry'});
 const unrelated=Array.from({length:1001},(_,i)=>ordinaryPaper('student-unrelated-'+i,{subject:'Chemistry'}));
 const attempts=Array.from({length:1001},(_,i)=>({id:'student-old-attempt-'+i,test_id:'student-unrelated-'+i,student_id:ids.student,file_type:'pdf',status:'graded'}));
 const last={id:'student-last-attempt',test_id:prior.id,student_id:ids.student,file_type:'pdf',status:'graded'};
 const foreign={id:'student-foreign-attempt',test_id:eligible.id,student_id:ids.other,file_type:'pdf',status:'graded'};
 const foreignHistory={...foreign,id:'student-foreign-history',test_id:foreignPaper.id};
 try{
  fakeRole='student';fixtureRowCap=1000;tables.tests=[...unrelated,eligible,prior,foreignPaper];tables.test_submissions=[...attempts,last,foreign,foreignHistory];
  const papers=await paperList();
  assert.equal(papers.length,1003);assert.equal(papers.find(p=>p.id===eligible.id).has_submission,false);assert.equal(papers.some(p=>p.id===foreignPaper.id),false);
  assert.equal(papers.find(p=>p.id===prior.id).paper_access,'closed');assert.equal(papers.find(p=>p.id===prior.id).has_submission,true);
  assert.ok(papers.every(p=>!('answer_key_path' in p)&&!('file_path' in p)));
  const receipts=await db.getSubmissionsForStudent(ids.student,true);
  assert.equal(receipts.length,1002);assert.ok(receipts.every(r=>r.student_id===ids.student));assert.ok(receipts.some(r=>r.id===last.id));
  rejectGradingCounts=true;assert.equal((await ordinaryRequest('/api/student-class-tests')).status,503);await assert.rejects(db.getSubmissionsForStudent(ids.student,true));
 }finally{fixtureRowCap=null;rejectGradingCounts=false;fakeRole=oldRole;tables.tests=oldTests;tables.test_submissions=oldSubs;}
});
