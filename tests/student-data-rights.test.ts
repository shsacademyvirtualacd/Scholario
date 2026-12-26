import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleStudentDataRights} from '../functions/api/student-data-rights';
const env={SUPABASE_URL:'https://example.invalid',SUPABASE_ANON_KEY:'anon-example'};
const uid='student-owned';
const request=(body:any={},token:string|null='valid')=>new Request('https://scholario.me/api/account/export-data',{
  method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
function fixture(opts:{role?:string, invalid?:boolean, failing?:string, foreign?:boolean, total?:number}={}){
  const reads:any[]=[]; const count=opts.total??2;
  const factory=(base:string,key:string,config:any)=>{
    assert.equal(base,env.SUPABASE_URL);assert.equal(key,env.SUPABASE_ANON_KEY);
    assert.equal(config.global.headers.Authorization,'Bearer valid');
    return {auth:{getUser:async()=>opts.invalid?{error:{message:'invalid'}}:{data:{user:{id:uid,email:'student@example.invalid'}}}},
      from(table:string){
        reads.push(table);
        return { select(columns:string){assert.doesNotMatch(columns,/\*|file_url|feedback|attachment/); return {eq(col:string,value:string){
          assert.equal(value,uid);assert.equal(col,table==='profiles'?'id':'student_id');
          return {maybeSingle:async()=>({data:{id:uid,role:opts.role??'student'}}),order(column:string){
            assert.equal(column,'id');
            return {range:async(from:number,to:number)=>{
              if(opts.failing===table)return {error:{message:'failed'},data:null,count:null};
              return {count,data:Array.from({length:Math.max(0,Math.min(count-from,to-from+1))},(_,i)=>({id:table+'-'+(from+i),student_id:opts.foreign?'other':uid}))};
            }};
          }};
        }};}};
      }};
  };
  return {factory:factory as any,reads};
}
test('data export requires verified token, role and own id',async()=>{
  let f=fixture();
  assert.equal((await handleStudentDataRights(request({},null),env,'export',f.factory)).status,401);
  assert.equal(f.reads.length,0);
  f=fixture({invalid:true});assert.equal((await handleStudentDataRights(request(),env,'export',f.factory)).status,401);
  assert.equal(f.reads.length,0);
  f=fixture({role:'teacher'});assert.equal((await handleStudentDataRights(request(),env,'export',f.factory)).status,403);
  f=fixture();assert.equal((await handleStudentDataRights(request({user_id:'another'}),env,'export',f.factory)).status,400);
  assert.deepEqual(f.reads,['profiles']);
});
test('export returns verified scoped rows, paginated and noncacheable',async()=>{
  const f=fixture({total:501});
  const r=await handleStudentDataRights(request(),env,'export',f.factory);
  assert.equal(r.status,200);assert.match(r.headers.get('cache-control')||'',/no-store/);
  const j=await r.json();assert.equal(j.success,true);assert.equal(j.student_profile.id,uid);
  for(const name of ['enrollments','test_history','attendance']) assert.equal(j[name].length,501);
});
test('failure, foreign rows and deletion requests fail without claiming success or mutating anything',async()=>{
  for(const opts of [{failing:'attendance'},{foreign:true},{total:20001}]){
    const f=fixture(opts);const r=await handleStudentDataRights(request(),env,'export',f.factory);
    assert.equal(r.status,503);assert.notEqual((await r.json()).success,true);
  }
  const f=fixture(); const r=await handleStudentDataRights(request(),env,'deletion',f.factory);
  assert.equal(r.status,503);assert.deepEqual(f.reads,['profiles']);
  const server=readFileSync('server.ts','utf8'),worker=readFileSync('src/worker.ts','utf8');
  assert.match(server,/handleStudentDataRights\(request, process.env, operation\)/);
  assert.match(worker,/handleStudentDataRights\(request, env,/);
  assert.doesNotMatch(server,/R2 attachments purged|Initiating deletion workflow for user/);
  const ui=readFileSync('src/components/student/StudentDataRightsCard.tsx','utf8');
  assert.match(ui,/Open email draft/);assert.doesNotMatch(ui,/Parent & administration notified|Deletion Request Logged|student@scholario.pk/);
});
