import test from 'node:test';
import assert from 'node:assert/strict';
import { submitWritten, applyMarks, matchesOffering, paperDeadline, withinPublishedSession, handleWrittenTestsRequest } from '../functions/_lib/writtenTestsHandler';
const user='11111111-1111-1111-1111-111111111111';
const key='written-answers/aaaa1111-bbbb-cccc-dddd-eeeeeeeeeeee';
const q={id:'q',question:'Explain acceleration',marks:4};
const future=new Date(Date.now()+86400000).toISOString();
const paper={id:'paper',title:'Physics',grade:'11',board:'fbise',subject:'Physics',stream:'all',file_type:'short_question_proctored',status:'published',published_at:new Date(Date.now()-1000).toISOString(),due_date:future,duration_minutes:30,total_marks:4,instructions:JSON.stringify({questions:[q],test_type:'short_question'})};
const offering={class_id:'cls',class:{id:'cls',board_id:'fbise',grade:'11'},stream_id:'s',stream:{name:'Science'},subject:{name:'Physics'}};
function fixture(opts:{deadline?:string;photoOwner?:string;insertError?:boolean;sessions?:any[]}={}){
 let stored:any=null,writes=0;
 const db={from:(table:string)=>{let insertion:any=null;const response=()=>{
   if(table==='tests')return {data:{...paper,due_date:opts.deadline??future}};
   if(table==='enrollments')return {data:[{offering}]};
   if(table==='test_sessions')return {data:(opts.sessions??[]).map(s=>({test_id:'paper',...s}))};
   if(table==='test_schedule_entries'||table==='fbise_schedule_entries')return {data:[]};
   if(table==='profiles')return {data:{full_name:'Test Student'}};
   if(table==='test_submissions'){if(insertion){if(opts.insertError)return {error:Error('refused')};stored={...insertion};return {data:stored};}return {data:stored};}
   throw Error('Unexpected table '+table);
 };const chain:any={select:()=>chain,eq:()=>chain,in:()=>chain,single:()=>Promise.resolve(response()),maybeSingle:()=>Promise.resolve(response()),insert:(r:any)=>{writes++;insertion=r;return chain;},then:(r:any)=>Promise.resolve(response()).then(r)};return chain;}};
 const actor={db,userId:user,role:'student',isAdmin:false};
 const env={NOTES_BUCKET:{head:async()=>({customMetadata:{owner:opts.photoOwner??user,testId:'paper',question:'q'}})}};
 return {actor,env,get stored(){return stored;},get writes(){return writes;}};
}
const request=(overrides:Record<string,unknown>={})=>new Request('https://example.test/api/written-submissions/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'attempt',test_id:'paper',answers:[{question_id:'q',r2_key:key}],...overrides})});
test('written submission uses actual database field names, retains photo, confirms durable write, and retries idempotently',async()=>{
 const f=fixture();const res=await submitWritten(request(),f.actor,f.env);assert.equal(res.status,200);assert.equal(f.stored.file_url,'');assert.equal(f.stored.max_marks,4);assert.equal(f.stored.student_id,user);assert.equal(f.stored.grade,undefined);assert.equal(JSON.parse(f.stored.feedback).answers[0].r2_key,key);assert.equal(f.writes,1);
 const again=await submitWritten(request(),f.actor,f.env);assert.equal(again.status,200);assert.equal(f.writes,1);
 const bad=await submitWritten(request({answers:[]}),f.actor,f.env);assert.equal(bad.status,400);assert.equal(f.writes,1);
});
test('written submission refuses failed write, expired paper, wrong photo owner, and closed session',async()=>{
 for(const [opts,status] of [[{insertError:true},503],[{deadline:'2001-01-01'},409],[{photoOwner:'other'},403],[{sessions:[{status:'closed',board:'fbise',grade:'11',subject:'Physics',stream:'all'}]},409]] as const){const f=fixture(opts as any);const res=await submitWritten(request(),f.actor,f.env);assert.equal(res.status,status);assert.equal(f.stored,null);}
});
test('exam scope, PKT date-only deadline, and explicit session bounds',()=>{
 assert.equal(paperDeadline('2026-12-28'),Date.parse('2026-12-28T23:59:59.999+05:00'));
 assert.ok(matchesOffering(paper,offering));assert.ok(matchesOffering(paper,{...offering,class:{...offering.class,board_id:'another-id',board:{name:'Federal Board (FBISE)'}}}));assert.equal(matchesOffering({...paper,grade:'10'},offering),false);
 const s={status:'live',board:'fbise',grade:'11',subject:'Physics',stream:'all',starts_at:'2026-12-28T08:00:00+05:00',ends_at:'2026-12-28T09:00:00+05:00'};
 assert.equal(withinPublishedSession([s],paper,Date.parse('2026-12-28T07:59:59+05:00')),false);assert.equal(withinPublishedSession([s],paper,Date.parse('2026-12-28T08:30:00+05:00')),true);assert.equal(withinPublishedSession([s],paper,Date.parse('2026-12-28T09:00:01+05:00')),false);
});
test('grading keeps stored original photos and checks the 24/48 hour bounds',()=>{
 const started='2026-12-26T03:00:00Z', row={status:'submitted',submitted_at:started,feedback:JSON.stringify({answers:[{question_id:'q',r2_key:key}]})};const grades=[{question_id:'q',marks_awarded:3}];const ts=Date.parse(started);
 const graded=applyMarks(row,paper,grades,ts+1000);assert.equal(graded?.score,3);assert.equal(JSON.parse(graded!.feedback).answers[0].r2_key,key);assert.equal(applyMarks(row,paper,grades,ts+86400000),null);assert.ok(applyMarks({...row,auto_extended:true},paper,grades,ts+86400000));assert.equal(applyMarks(row,paper,[{question_id:'q',marks_awarded:99}],ts+1000),null);
});
test('unauthenticated written API routes reject before database access',async()=>{for(const p of ['/api/written-tests','/api/written-submissions','/api/written-submissions/submit','/api/written-submissions/grade']){const req=new Request('https://example.test'+p);const res=await handleWrittenTestsRequest(req,{},p);assert.equal(res.status,401);}});
