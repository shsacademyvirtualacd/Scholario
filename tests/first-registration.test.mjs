import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const state=globalThis.__firstRegistrationFixture={calls:[],authorized:true,saved:true};
const plugin={name:'account-verification-fixture',setup(b){
 b.onResolve({filter:/supabaseAuth$/},()=>({namespace:'mock',path:'auth'}));
 b.onLoad({namespace:'mock',filter:/.*/},()=>({loader:'js',contents:`
 const s=globalThis.__firstRegistrationFixture;
 export const extractBearerToken=r=>r.headers.get('Authorization')?.replace(/^Bearer /,'')||'';
 export const createSafeSupabaseClient=()=>({usingServiceRole:true,supabase:{auth:{getUser:async()=>s.authorized?{data:{user:{id:'verified-student'}}}:{data:null,error:{message:'invalid'}}},rpc:async(name,args)=>{s.calls.push({name,args});return s.saved?{data:{saved:true,profile_id:'verified-student',class_id:args.p_class_id}}:{error:{message:'Registration already complete'}};}}});
 `}));
}};
const compiled=await build({entryPoints:['functions/api/first-registration.ts'],plugins:[plugin],bundle:true,platform:'node',format:'esm',write:false});
const {handleFirstRegistration}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const payload={board:'punjab',class_id:'00000000-0000-0000-0000-000000000009',stream_id:'00000000-0000-0000-0000-000000000019',full_name:'Fixture',plan:'custom',subjects:['Chemistry','Mathematics'],phone:'+92 3001234567',consent:true,referral_source:'instagram',joining_goals:['live_classes']};
function req(body=payload,bearer=true){return new Request('https://example.invalid/api/first-registration',{method:'POST',headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer fixture'}:{})},body:JSON.stringify(body)});}
test('first-registration route rejects anonymous, forged identity, invalid consent and unauthorized accounts',async()=>{
 state.calls=[];state.authorized=true;
 assert.equal((await handleFirstRegistration(req(payload,false),{})).status,401);
 assert.equal((await handleFirstRegistration(req({...payload,user_id:'other'}),{})).status,400);
 assert.equal((await handleFirstRegistration(req({...payload,consent:false}),{})).status,400);
 state.authorized=false;assert.equal((await handleFirstRegistration(req(),{})).status,401);assert.deepEqual(state.calls,[]);
});
test('route passes only verified user and exact chosen class to one-time service transaction',async()=>{
 state.calls=[];state.authorized=true;state.saved=true;
 const res=await handleFirstRegistration(req(),{});assert.equal(res.status,200);assert.deepEqual(await res.json(),{saved:true});
 assert.equal(state.calls[0].name,'sch_complete_assigned_first_registration');
 assert.equal(state.calls[0].args.p_student_id,'verified-student');
 assert.equal(state.calls[0].args.p_class_id,payload.class_id);
 state.saved=false;assert.equal((await handleFirstRegistration(req(),{})).status,409);
});
