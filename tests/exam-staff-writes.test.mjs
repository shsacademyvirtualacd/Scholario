import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
const root=process.cwd();
const prefix='data:text/javascript;base64,';
let actor,scope,paper,denyPaper,queryFailure,gets,writes,deletes,dbWrites;
const state=globalThis.__examStaffFixture={};
const helper=`
const state=globalThis.__examStaffFixture;
export const resolveStandardActor=async()=>{if(!state.actor) throw new Error('sign in');return state.actor};
export const readStandardPaper=async(_actor,id)=>{if(state.denyPaper || id!==state.paper?.id) {const e=new Error('denied');e.status=403;throw e} return {paper:state.paper}};
export const standardPaperScopeMatches=()=>state.scope;
export const standardAccessError=e=>Response.json({error:e.message},{status:e.status||503});
`;
const plugin={name:'verified-actor-fixture',setup(b){
 b.onResolve({filter:/standardTestAccess$/},()=>({namespace:'mock',path:'standard'}));
 b.onLoad({namespace:'mock',filter:/.*/},()=>({contents:helper,loader:'js'}));
}};
async function load(entry){ const r=await build({entryPoints:[entry],plugins:[plugin],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});return import(prefix+Buffer.from(r.outputFiles[0].text).toString('base64')); }
const view=(await load('functions/api/tests/answer-key/view/[testId].ts')).onRequestGet;
const dl=(await load('functions/api/tests/answer-key/dl/[testId].ts')).onRequestGet;
const akUpload=(await load('functions/api/tests/answer-key/upload/[testId].ts')).onRequestPost;
const testUpload=(await load('functions/api/tests/upload.ts')).onRequestPost;
function reset(role='teacher'){
 gets=[];writes=[];deletes=[];dbWrites=[];
 state.actor={userId:'teacher-own',role,isAdmin:role==='admin',teacherIds:['teacher-own','directory-own'],profile:{full_name:'Teacher fixture'},db:{from(){let payload;const q={update(r){payload=r;dbWrites.push(r);return q},insert(r){payload=r;dbWrites.push(r);return q},eq(){return q},is(){return q},select(){return q},single:async()=>state.queryFailure?{data:null,error:{code:'23514'}}:{data:{...state.paper,...payload},error:null}};return q}}};
 state.scope=true;state.denyPaper=false;state.queryFailure=false;
 state.paper={id:'test-fixture',title:'Fixture',published_at:new Date().toISOString(),answer_key_path:'tests/test-fixture/answer-key.pdf',answer_key_name:'answer.pdf',has_answer_key:true};
}
const bucket={get:async(k)=>{gets.push(k);return {body:'%PDF-fixture',size:12,writeHttpMetadata(h){h.set('Content-Type','application/pdf')}}},put:async(k)=>{writes.push(k);return {}},delete:async(k)=>{deletes.push(k)}};
const ctx=(body)=>({env:{NOTES_BUCKET:bucket},params:{testId:'test-fixture'},request:new Request('https://example.invalid',{...(body?{method:'POST',body}:{method:'GET'})})});
test('answer-key routes exclusively use verified staff scope, no guessed fallback on access denial',async()=>{
 reset();state.denyPaper=true;
 assert.equal((await view(ctx())).status,403);assert.equal((await dl(ctx())).status,403);assert.deepEqual(gets,[]);
 reset('student');assert.equal((await view(ctx())).status,403);assert.equal((await dl(ctx())).status,403);assert.deepEqual(gets,[]);
 reset();state.paper.answer_key_path='tests/someone-else/answer-key.pdf';assert.equal((await view(ctx())).status,404);assert.deepEqual(gets,[]);
 reset();assert.equal((await view(ctx())).status,200);assert.equal((await dl(ctx())).status,200);assert.equal(gets.length,2);
});
function answerForm(){const f=new FormData();f.set('answer_key',new File(['%PDF-fixture'],'answer.pdf',{type:'application/pdf'}));return f}
test('answer-key upload keeps old bytes, uses unique key, preserves on failed CAS, blocks denied roles',async()=>{
 reset();const res=await akUpload(ctx(answerForm()));assert.equal(res.status,200);assert.equal(writes.length,1);assert.notEqual(writes[0],state.paper.answer_key_path);assert.notEqual(writes[0],'tests/test-fixture/answer-key.pdf');assert.deepEqual(deletes,[]);
 reset();state.queryFailure=true;assert.equal((await akUpload(ctx(answerForm()))).status,409);assert.deepEqual(deletes,writes);assert.ok(!deletes.includes(state.paper.answer_key_path));
 reset();state.denyPaper=true;assert.equal((await akUpload(ctx(answerForm()))).status,403);assert.deepEqual(writes,[]);
});
function testForm(teacher='directory-own'){const f=new FormData();for(const[k,v] of Object.entries({title:'Fixture',grade:'9',board:'fbise',stream:'all',subject:'Mathematics',teacher_id:teacher,teacher_name:'Fixture',starts_at:'2099-01-01T21:00:00+05:00',due_date:'2099-01-01T21:30:00+05:00',total_marks:'20',uploaded_by:'forged'}))f.set(k,v);f.set('file',new File(['%PDF-fixture'],'fixture.pdf',{type:'application/pdf'}));return f}
test('ordinary paper upload staff verifies scope, does not trust uploader identity, requires durable record',async()=>{
 reset('student');assert.equal((await testUpload(ctx(testForm()))).status,403);assert.deepEqual(writes,[]);
 reset();state.scope=false;assert.equal((await testUpload(ctx(testForm()))).status,403);assert.deepEqual(writes,[]);
 reset();assert.equal((await testUpload(ctx(testForm('directory-other')))).status,403);assert.deepEqual(writes,[]);
 reset();assert.equal((await testUpload(ctx(testForm()))).status,200);assert.equal(dbWrites[0].uploaded_by,'teacher-own');assert.equal(dbWrites[0].status,'published');assert.equal(dbWrites[0].duration_minutes,30);assert.equal(writes.length,1);
 reset();state.queryFailure=true;assert.equal((await testUpload(ctx(testForm()))).status,409);assert.deepEqual(deletes,writes);
});
