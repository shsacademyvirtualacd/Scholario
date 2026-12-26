import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build, transform } from 'esbuild';

let queryResult = () => ({data:null,error:{message:'fixture query failure'}});
let queryCalls=[];
let rpcResult = {data:null,error:{message:'fixture reserve failure'}};
globalThis.__auditMock = {
  from(table) {
    const calls=[];
    let q=new Proxy({}, { get(_, key) {
      if (key==='then') return resolve=>Promise.resolve(queryResult(table,calls)).then(resolve);
      return (...args)=>{calls.push([key,args]);queryCalls.push([table,key,args]);return q;};
    }});
    return q;
  },
  rpc: async (name,args)=>{queryCalls.push(['rpc',name,args]);return rpcResult;},
  auth:{getSession:async()=>({data:{session:null}})},
};
async function bundled(path) {
  const out=await build({entryPoints:[path],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',
    plugins:[{name:'synthetic',setup(b){
      b.onResolve({filter:/^\.\/supabase$/},()=>({path:'fixture',namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__auditMock;export const isSupabaseConfigured=true;export const supabaseUrl="";export const supabaseAnonKey="";',loader:'js'}));
    }}]});
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
}
const db=await bundled('src/lib/db.ts');
const comments=await bundled('src/lib/commentsService.ts');
const id='12345678-1234-4321-9876-123456789abc';

test('86 authoritative roster lookup; failures cannot invent another ID',async()=>{
  queryResult=(t,c)=>({data:{id:'47328'},error:null});
  assert.equal(await db.getStudentIdForProfile(id,'fixture@example.invalid'),'47328');
  assert.equal(queryCalls.at(-1)[1],'maybeSingle');
  queryResult=()=>({data:null,error:{message:'synthetic read failed'}});
  await assert.rejects(db.getStudentIdForProfile(id,'fixture@example.invalid'));
  queryResult=()=>({data:null,error:null});
  assert.equal(await db.getStudentIdForProfile(id,'fixture@example.invalid'),'');
});

test('89 complete and date-scoped attendance reports; abort on later page failure',async()=>{
  const fixtures=Array.from({length:1500},(_,i)=>({id:String(i+1).padStart(6,'0'),status:i<1000?'present':'absent'}));
  const paginate=(t,c)=>{const cursor=c.find(x=>x[0]==='gt')?.[1]?.[1]||'';const limit=c.find(x=>x[0]==='limit')?.[1]?.[0];return {data:fixtures.filter(r=>r.id>cursor).slice(0,Math.min(limit,300)),error:null};};
  queryCalls=[];queryResult=paginate;
  const logs=await db.getAllAttendance(true,{from:'2026-12-01',to:'2026-12-31'});
  assert.equal(logs.length,1500);
  assert.equal(logs.filter(x=>x.status==='absent').length,500);
  assert.ok(queryCalls.some(c=>c[1]==='gte'&&c[2][0]==='session_date'));
  assert.ok(queryCalls.some(c=>c[1]==='lte'&&c[2][0]==='session_date'));
  queryResult=(t,c)=>c.some(x=>x[0]==='gt')?{error:Error('second page failed')}:paginate(t,c);
  await assert.rejects(db.getAllAttendance(true),/second page failed/);
});

test('92/93 all own comments fetched, newest first; server failure propagates',async()=>{
  const fixtures=Array.from({length:12},(_,i)=>({id:String(i+1).padStart(3,'0'),user_id:id,author_name:'Synthetic',author_role:'student',comment_text:'Fixture',status:i===2?'hidden':'pending',created_at:new Date(1000*i).toISOString()}));
  queryResult=(t,c)=>{const cursor=c.find(x=>x[0]==='gt')?.[1]?.[1]||'';return {data:fixtures.filter(r=>r.id>cursor).slice(0,3),error:null};};
  const rows=await comments.fetchMyComments(id);
  assert.equal(rows.length,12);
  assert.equal(rows[0].id,'012');
  assert.equal(rows.at(-1).id,'001');
  assert.ok(rows.some(r=>r.status==='hidden'));
  queryResult=()=>({error:Error('own history failed')});
  await assert.rejects(comments.fetchMyComments(id));
  const screen=fs.readFileSync('src/components/home/ShsCommentsSection.tsx','utf8');
  assert.match(screen,/key=\{\x60\$\{owner\}:\$\{profile\?\.role/);
  assert.match(screen,/Your comment history could not be refreshed/);
  assert.match(screen,/Submitted comments pages/);
});

test('85,87,88,94 no fabricated status/dates or early clipboard success',()=>{
  const source=fs.readFileSync('src/pages/student/ProfilePage.tsx','utf8');
  assert.doesNotMatch(source,/getFeeStatus\(.*\)\.catch\(\(\) => \(\{ status: 'unpaid'/);
  assert.match(source,/statusResult\.status === 'rejected'/);
  assert.match(source,/Payment status unavailable/);
  assert.doesNotMatch(source,/expiryDate\.setFullYear|nextDueDate\.setDate/);
  assert.match(source,/Next Due Date[\s\S]{0,200}Not available/);
  assert.match(source,/Access Expiry[\s\S]{0,200}Not available/);
  for(const role of ['student','teacher','admin']){
    const src=fs.readFileSync('src/pages/'+role+'/ProfilePage.tsx','utf8');
    assert.match(src,/await navigator\.clipboard\.writeText\(/);
    assert.match(src,/Could not copy/);
  }
});

let handler;
const edge=fs.readFileSync('supabase/functions/send-contact-email/index.ts','utf8').replace(/^import .*?;\s*$/gm,'');
globalThis.Deno={env:{get:()=> 'synthetic-placeholder'}};
globalThis.__auditServe=h=>{handler=h;globalThis.__edgeHandler=h;};
globalThis.__auditCreate=()=>globalThis.__auditMock;
const transpile=await transform('const serve=globalThis.__auditServe,createClient=globalThis.__auditCreate;'+edge,{loader:'ts',format:'esm'});
await import('data:text/javascript;base64,'+Buffer.from(transpile.code).toString('base64'));
const body={name:'Synthetic Fixture',email:'fixture@example.invalid',message:'Synthetic only, never delivered',request_id:id};
const request=()=>new Request('https://synthetic.invalid',{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}});

test('90/91 contact reserve failure stops mail; durable delivery/retry truthfulness',async()=>{
  const oldFetch=globalThis.fetch;let sends=0;
  globalThis.fetch=async()=>{sends++;assert.ok(queryCalls.some(c=>c[0]==='rpc'&&c[1]==='reserve_contact_message'));return new Response(JSON.stringify({id:'fake-mailer-id'}),{status:200});};
  try{
    rpcResult={error:Error('database unavailable')};queryCalls=[];
    let response=await handler(request());
    assert.equal(response.status,503);assert.equal(sends,0);
    rpcResult={data:{state:'rate_limit'}};
    response=await handler(request());assert.equal(response.status,429);assert.equal(sends,0);
    rpcResult={data:{state:'reserved'}};queryResult=()=>({error:Error('confirmation write failed')});
    response=await handler(request());const result=await response.json();
    assert.equal(response.status,200);assert.equal(result.delivery_status,'sent');assert.equal(result.reference,id);assert.equal(sends,1);
    rpcResult={data:{state:'duplicate',delivery_state:'pending'}};
    response=await handler(request());assert.equal((await response.json()).delivery_status,'unconfirmed');assert.equal(sends,1);
    rpcResult={data:{state:'reserved'}};
    globalThis.fetch=async()=>{sends++;return new Response('{}',{status:503});};
    response=await handler(request());assert.equal((await response.json()).delivery_status,'unconfirmed');assert.equal(sends,2);
    rpcResult={data:{state:'duplicate',delivery_state:'sent',delivery_id:'fake-mailer-id'}};
    response=await handler(request());assert.equal((await response.json()).delivery_status,'sent');assert.equal(sends,2);
  }finally{globalThis.fetch=oldFetch;}
});
