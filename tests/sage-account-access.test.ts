import test from 'node:test';
import assert from 'node:assert/strict';
import { createSageAccess, SageAccessError, sageAccessResponse } from '../functions/_lib/sageAccess';
import { onRequestPost } from '../functions/api/sage/chat';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const id='20000000-0000-4000-8000-000000000001';
const runtime={SUPABASE_URL:'https://trusted.example',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service'};
const request=(token?:string)=>new Request('https://scholario.me/api/sage/chat?token=query-only',{method:'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),'X-Supabase-Url':'https://foreign.example','X-Supabase-Anon-Key':'foreign-key'}});
function fixture(role:string, opts:{authError?:boolean,profileError?:boolean,foreign?:boolean}={}) {
  const calls:any[]=[];
  const user={
    auth:{getUser:async (token:string)=>{calls.push(['getUser',token]);return opts.authError?{error:{message:'bad'}}:{data:{user:{id}}};}},
    from(table:string){calls.push(['table',table]);return {select(fields:string){calls.push(['select',fields]);return {eq(field:string,value:string){calls.push(['eq',field,value]);return {maybeSingle:async()=>opts.profileError?{error:{message:'temporary'}}:{data:{id:opts.foreign?'unrelated':id,role,full_name:'Fixture'}}};}};}};},
  };
  const admin={type:'service'};
  const resolve=createSageAccess((url,key,options)=>{calls.push(['connect',url,key,options?.global?.headers?.Authorization]);return key==='fixture-service'&&!options?.global?.headers?.Authorization?admin:user;});
  return {resolve,calls,user,admin};
}
const rejectsStatus=async(p:Promise<unknown>,status:number)=>assert.rejects(p,e=>e instanceof SageAccessError&&e.status===status);
test('Sage rejects missing bearer before client creation and ignores query token',async()=>{
 const f=fixture('admin'); await rejectsStatus(f.resolve(request(),runtime,'admin'),401);assert.deepEqual(f.calls,[]);
 const empty=await onRequestPost({request:request(),env:runtime} as any);
 assert.equal(empty.status,401);assert.equal(empty.headers.get('cache-control'),'private, no-store');
});
test('Sage authenticates actual identity against trusted project and preserves user RLS',async()=>{
 const f=fixture('student'); const actor=await f.resolve(request('verified'),runtime);
 assert.equal(actor.role,'student');assert.equal(actor.db,f.user);
 assert.deepEqual(f.calls[0],['connect','https://trusted.example','fixture-anon','Bearer verified']);
 assert.deepEqual(f.calls.slice(1),[['getUser','verified'],['table','profiles'],['select','id,role,full_name'],['eq','id',id]]);
 await rejectsStatus(f.resolve(request('verified'),runtime,'admin'),403);
 assert.equal(f.calls.some(c=>c.includes('fixture-service')),false);
});
test('Sage creates service client only after actual own admin profile; super_admin maps to admin',async()=>{
 for(const role of ['admin','super_admin']){
  const f=fixture(role);const actor=await f.resolve(request('verified'),runtime,'admin');
  assert.equal(actor.role,'admin');assert.equal(actor.db,f.admin);assert.deepEqual(f.calls.at(-1),['connect','https://trusted.example','fixture-service',undefined]);
  assert.equal(f.calls[1][0],'getUser');assert.equal(f.calls[4][0],'eq');
 }
});
test('Sage fails closed on invalid credential, unknown or foreign role, storage errors and missing configuration',async()=>{
 for(const [role,opts,status] of [['admin',{authError:true},401],['admin',{profileError:true},503],['admin',{foreign:true},403],['parent',{},403]] as const){
  const f=fixture(role,opts);await rejectsStatus(f.resolve(request('failed'),runtime),status);
  assert.equal(f.calls.some(c=>c.includes('fixture-service')),false);
 }
 const f=fixture('admin');await rejectsStatus(f.resolve(request('verified'),{SUPABASE_SERVICE_ROLE_KEY:'fixture-service'}),503);
 assert.equal(f.calls.length,0);
 assert.equal(sageAccessResponse(new Error('safe generic')).status,503);
});
test('Sage supports production service-key-only config with explicit verified user bearer (no privileged client for ordinary users)',async()=>{
 const f=fixture('teacher');const production={SUPABASE_URL:'https://trusted.example',SCHOLARIO_PROVISIONING_SERVICE_KEY:'fixture-service'};
 const actor=await f.resolve(request('verified-identity'),production,'teacher');
 assert.equal(actor.db,f.user);assert.equal(actor.role,'teacher');
 assert.deepEqual(f.calls[0],['connect','https://trusted.example','fixture-service','Bearer verified-identity']);
 assert.equal(f.calls.filter(c=>c[0]==='connect').length,1);
 await rejectsStatus(f.resolve(request('fixture-service'),production),401);
 assert.equal(f.calls.filter(c=>c[0]==='connect').length,1);
});
test('real Supabase client preserves user Authorization on both auth and RLS profile reads with production key-only config',async()=>{
 const observed:string[][]=[];
 const fetcher:typeof fetch=async(input,init)=>{
  const url=String(input instanceof Request?input.url:input);
  const h=new Headers(init?.headers||(input instanceof Request?input.headers:undefined));
  observed.push([url,h.get('Authorization')||'',h.get('apikey')||'']);
  if(url.includes('/auth/v1/user'))return Response.json({id,aud:'authenticated',role:'authenticated'});
  if(url.includes('/rest/v1/profiles'))return Response.json([{id,role:'student',full_name:'Fixture'}]);
  throw Error('Unexpected outbound request');
 };
 const resolver=createSageAccess((url,key,options)=>createClient(url,key,{...options,global:{...options.global,fetch:fetcher}}));
 const actor=await resolver(request('verified-user-bearer'),{SUPABASE_URL:'https://trusted.example',SCHOLARIO_PROVISIONING_SERVICE_KEY:'fixture-service'},'student');
 assert.equal(actor.role,'student');assert.equal(observed.length,2);
 for(const [url,authorization,apikey] of observed){assert.ok(url.startsWith('https://trusted.example/'));assert.equal(authorization,'Bearer verified-user-bearer');assert.equal(apikey,'fixture-service');}
});
test('Sage routes verify actor before enabling admin tools, old history keys and upload channel are not read by the chat UI',()=>{
 const worker=readFileSync('functions/api/sage/chat.ts','utf8');
 const legacy=readFileSync('server.ts','utf8');
 const sage=readFileSync('src/components/sage/SageChatView.tsx','utf8');
 assert.match(worker,/actor = await resolveSageActor\(request, env\)/);
 assert.match(worker,/const userRole = actor\.role/);
 assert.match(worker,/body\.userRole !== userRole/);
 assert.match(legacy,/actor = await resolveSageActor\(request, process\.env, req\.body\?\.userRole\)/);
 assert.match(sage,/SageChatAccount key=\{owner \+ ':' \+ props\.role\}/);
 assert.match(sage,/sage_chat_v2_\$\{owner\}_\$\{role\}/);
 assert.doesNotMatch(sage,/fetch\('\/api\/chat\/upload'|sessionStorage\.getItem\(\x60sage_chat_\$\{role\}/);
});
