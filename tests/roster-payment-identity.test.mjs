import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
let responses={}, calls=[];
globalThis.__rosterPaymentTest={
 rpc(name,payload){calls.push(['rpc',name,payload]);return Promise.resolve(responses.rpc?.(name,payload)??{data:null,error:Error('fixture no RPC')});},
 from(table){
 const ops=[];let q=new Proxy({}, {get(_,key){
 if(key==='then')return resolve=>Promise.resolve(responses[table]?.(ops)??{data:[],error:null}).then(resolve);
 return (...args)=>{ops.push([key,args]);calls.push([table,key,args]);return q;};
 }});return q;
 }
};
const out=await build({entryPoints:['src/lib/db.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',plugins:[{name:'synthetic',setup(b){
 b.onResolve({filter:/^\.\/supabase$/},()=>({path:'fixture',namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__rosterPaymentTest;export const isSupabaseConfigured=true;export const supabaseUrl="";export const supabaseAnonKey="";',loader:'js'}));
}}]});
const db=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const id='11111111-2222-4333-8444-555555555555';
const entry={id:'r-1',profile_id:id,role:'student'};
const profile={id,role:'student'};
const data=(data)=>({data,error:null});
const has=(ops,key)=>ops.some(x=>x[0]===key);
const hasWrite=()=>calls.some(x=>['update','insert','upsert','delete'].includes(x[1]));
test('suspension requires exact existing identity and a matching write receipt; no upsert or OR',async()=>{
 calls=[];responses={roster:()=>data(null)};
 await assert.rejects(db.toggleRosterAccess(entry.id,true,entry),/identity/);assert.equal(hasWrite(),false);
 responses={roster:()=>data({...entry,role:'admin'})};
 await assert.rejects(db.toggleRosterAccess(entry.id,true),/identity/);assert.equal(hasWrite(),false);
 responses={roster:()=>data(entry),profiles:()=>data({...profile,role:'admin'})};
 await assert.rejects(db.toggleRosterAccess(entry.id,true,entry),/role/);assert.equal(hasWrite(),false);
 responses={roster:ops=>has(ops,'update')?{data:null,error:Error('blocked')}:data(entry),profiles:()=>data(profile)};
 await assert.rejects(db.toggleRosterAccess(entry.id,true,entry),/not confirmed/);
 responses.roster=ops=>has(ops,'update')?data({id:entry.id,suspended:true}):data(entry);
 await db.toggleRosterAccess(entry.id,true,entry);
 assert.equal(calls.some(x=>x[1]==='or'||x[1]==='upsert'),false);
 assert.ok(calls.some(x=>x[1]==='eq'&&x[2][0]==='profile_id'&&x[2][1]===id));
});
test('termination refuses zero/multiple matching rows and failed writes, accepts proper receipt',async()=>{
 for(const rows of [[],[entry,{...entry,id:'other'}]]){
 calls=[];responses={roster:()=>data(rows)};
 await assert.rejects(db.requestAccountTermination(id),/verified/);assert.equal(hasWrite(),false);
 }
 responses={roster:ops=>has(ops,'update')?data(null):data([entry])};
 await assert.rejects(db.requestAccountTermination(id),/not saved/);
 responses.roster=ops=>has(ops,'update')?data({id:entry.id,awaiting_termination:true}):data([entry]);
 await db.requestAccountTermination(id);
});
test('payment actions require current student role, exact unique roster mapping, never guess email or create profile',async()=>{
 calls=[];responses={profiles:()=>data(profile),roster:()=>data([entry])};
 assert.equal(await db.requireRosterStudentProfile(entry),id);
 await assert.rejects(db.requireRosterStudentProfile({...entry,profile_id:null}),/not linked/);
 responses.roster=()=>data([entry,{...entry,id:'second'}]);
 await assert.rejects(db.requireRosterStudentProfile(entry),/ambiguous/);
 responses.roster=()=>data([{...entry,id:'changed'}]);
 await assert.rejects(db.requireRosterStudentProfile(entry),/ambiguous/);
 assert.equal(hasWrite(),false);
});
test('stale payment action rejects and failure to save optional note is explicitly returned',async()=>{
 calls=[];responses={fee_statuses:()=>data({status:'paid'})};
 await assert.rejects(db.updateFeeStatus(id,'paid','note',undefined,'pending'),/status changed/);
 assert.equal(hasWrite(),false);
 responses={fee_statuses:ops=>data({status:has(ops,'update')?'paid':'pending'}),fee_audit_trail:()=>({data:null,error:Error('fixture failure')})};
 assert.deepEqual(await db.updateFeeStatus(id,'paid','note',undefined,'pending'),{auditNoteSaved:false});
 responses.fee_audit_trail=()=>data(null);
 assert.deepEqual(await db.updateFeeStatus(id,'paid','note',undefined,'pending'),{auditNoteSaved:true});
});
test('roster and fee pages preserve last review data, mark unverified, include deletes and use exact student helper',()=>{
 const roster=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');
 const fees=readFileSync('src/pages/admin/AdminFeesPage.tsx','utf8');
 assert.match(roster,/feeDataVerified/);
 assert.match(roster,/table:'fee_statuses',onAny:loadData/);
 assert.match(roster,/setFeeDataVerified\(false\)/);
 assert.match(roster,/seq!==directorySequence\.current/);
 assert.match(roster,/requireRosterStudentProfile\(entry\)/);
 assert.match(roster,/clearPaidStudentFeeLock\(studentId\)/);
 assert.doesNotMatch(fees,/getPendingFeeStatuses\(\)\.catch\(\(\) => \[\]\)/);
 assert.match(fees,/handleApprovePayment\(sId,note,item.review_snapshot\)/);
});

test('teacher directory suspension uses verified user_id/roster only, blocks cross-role matches',async()=>{
 const t={id:'teacher-row',user_id:id,directory_archived_at:null};
 const staff={...entry,role:'teacher'};
 calls=[];responses={teachers:()=>data(t),roster:()=>data([entry])};
 await assert.rejects(db.setTeacherAccountAccess(t.id,id,true),/missing or ambiguous/);assert.equal(hasWrite(),false);
 responses={teachers:ops=>has(ops,'update')?data({id:t.id,is_active:false}):data(t),roster:ops=>has(ops,'update')?data({id:staff.id,suspended:true}):has(ops,'maybeSingle')?data(staff):data([staff]),profiles:()=>data({...profile,role:'teacher'})};
 await db.setTeacherAccountAccess(t.id,id,true);
 assert.equal(calls.some(x=>x[1]==='ilike'||x[1]==='or'),false);
 assert.ok(calls.some(x=>x[0]==='teachers'&&x[1]==='eq'&&x[2][0]==='user_id'));
 const teacher=readFileSync('src/pages/admin/TeachersPage.tsx','utf8');
 assert.match(teacher,/await setTeacherAccountAccess\(actionTeacher.id/);
});

test('roster removal has a single exact receipt, verifies typed name and never falls back to client deletion',async()=>{
 const target={id:'unused',role:'student',profile_id:null,email:'unused@fixture.invalid',full_name:'Unused Fixture'};
 calls=[];responses={rpc:()=>({data:null,error:Error('protected')})};
 await assert.rejects(db.deleteRosterEntry(target,'wrong'),/confirmed names/);assert.equal(calls.length,0);
 await assert.rejects(db.deleteRosterEntry({...target,profile_id:id},target.full_name),/unlinked/);assert.equal(calls.length,0);
 await assert.rejects(db.deleteRosterEntry(target,target.full_name),/protected/);
 assert.deepEqual(calls.map(c=>c.slice(0,2)),[['rpc','remove_empty_roster_entry']]);
 responses.rpc=()=>data({removed:true,roster_id:'another',role:'student'});
 await assert.rejects(db.deleteRosterEntry(target,target.full_name),/not confirmed/);
 responses.rpc=()=>data({removed:true,roster_id:'unused',role:'student'});
 await db.deleteRosterEntry(target,target.full_name);
 assert.ok(calls.every(c=>c[0]==='rpc'));
 const page=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');
 assert.match(page,/await setTeacherDirectoryArchive\(entryToDelete.id,true\)/);
 assert.match(page,/await deleteRosterEntry\(entryToDelete,deleteConfirmNameInput\)/);
 assert.doesNotMatch(page,/Permanent cascading removal|was completely removed/);
});

test('pending review requires exact raw receipt and status; stale paid or replaced receipt never writes',async()=>{
 const pending={student_id:id,status:'pending',updated_at:'2026-12-26T10:00:00Z',proof_url:'fixture-old',proof_uploaded_at:'2026-12-26T10:00:00Z'};
 const snapshot=db.captureFeeReview(pending);
 calls=[];responses={fee_statuses:()=>data({...pending,status:'paid'})};
 await assert.rejects(db.adminRejectPayment(id,'stale decision',snapshot),/status changed/);assert.equal(hasWrite(),false);
 calls=[];responses={fee_statuses:()=>data({...pending,updated_at:'2026-12-26T11:00:00Z',proof_url:'fixture-new'})};
 await assert.rejects(db.reviewPendingPayment(id,'paid','review',snapshot),/Receipt changed/);assert.equal(hasWrite(),false);
 await assert.rejects(db.reviewPendingPayment(id,'paid','review',null),/identity unavailable/);
 calls=[];responses={fee_statuses:ops=>has(ops,'update')?{data:null,error:Error('concurrent change')}:data(pending)};
 await assert.rejects(db.reviewPendingPayment(id,'paid','review',snapshot),/not confirmed/);
 assert.ok(calls.some(x=>x[1]==='eq'&&x[2][0]==='updated_at'&&x[2][1]===snapshot.updated_at));
 assert.ok(calls.some(x=>x[1]==='eq'&&x[2][0]==='proof_url'&&x[2][1]===snapshot.proof_url));
 assert.ok(calls.some(x=>x[1]==='eq'&&x[2][0]==='status'&&x[2][1]==='pending'));
 assert.equal(calls.some(x=>x[0]==='notifications'),false);
});
test('rejection result reports durable status separately from failed notification and audit note',async()=>{
 const pending={student_id:id,status:'pending',updated_at:'2026-12-26T10:00:00Z',proof_url:null,proof_uploaded_at:null};
 const snapshot=db.captureFeeReview(pending);
 calls=[];responses={fee_statuses:ops=>has(ops,'update')?data({...pending,status:'unpaid'}):data(pending),fee_audit_trail:()=>({data:null,error:Error('audit unavailable')}),notifications:()=>({data:null,error:Error('delivery unavailable')})};
 assert.deepEqual(await db.adminRejectPayment(id,'reviewed',snapshot),{auditNoteSaved:false,notificationSaved:false});
 assert.ok(calls.some(x=>x[1]==='is'&&x[2][0]==='proof_url'&&x[2][1]===null));
 responses.fee_audit_trail=()=>data(null);responses.notifications=()=>data({id:'fixture-notice',recipient_id:id});
 assert.deepEqual(await db.adminRejectPayment(id,'reviewed',snapshot),{auditNoteSaved:true,notificationSaved:true});
 const server=readFileSync('server.ts','utf8');assert.match(server,/app\.post\('\/api\/fees\/reject'[\s\S]{0,200}status\(410\)/);
});
test('configured universal payment details win; conflicting class legacy and failed reads fail closed; tuition amount preserved',async()=>{
 const stable={id:'class-fee',class_id:'c',amount:3000,payment_instructions:'Easypaisa: Number: 03335292094 Name: Sadia Fatima JazzCash: Number: 03058969050 Name: Haseena Bibi',whatsapp_number:'03222314436'};
 const universal={id:'global',class_id:null,payment_instructions:'Fixture authorized recipient',whatsapp_number:'03001234567',amount:0};
 const conflicting={...stable,payment_instructions:'Old conflicting recipient',whatsapp_number:'03001230000'};
 let universalState=[],classState=[stable];
 responses={fee_configs:ops=>data(has(ops,'is')?universalState:classState)};
 let v=await db.resolveGradeFeeConfig('9','c','fbise');
 assert.equal(v.paymentDetailsVerified,true);assert.equal(v.payment_instructions,stable.payment_instructions);assert.equal(v.amount,3000);
 classState=[conflicting];v=await db.resolveGradeFeeConfig('9','c','fbise');
 assert.equal(v.paymentDetailsVerified,false);assert.equal(v.payment_instructions,'');assert.equal(v.whatsapp_number,'');assert.equal(v.amount,3000);
 universalState=[universal];v=await db.resolveGradeFeeConfig('9','c','fbise');
 assert.equal(v.paymentDetailsVerified,true);assert.equal(v.payment_instructions,universal.payment_instructions);assert.equal(v.whatsapp_number,'923001234567');assert.equal(v.amount,3000);
 responses={fee_configs:ops=>has(ops,'is')?{data:null,error:Error('read failed')}:data([stable])};
 v=await db.resolveGradeFeeConfig('9','c','fbise');assert.equal(v.paymentDetailsVerified,false);assert.equal(v.payment_instructions,'');assert.equal(v.amount,3000);
 responses={fee_configs:ops=>data(has(ops,'is')?[universal,universal]:[stable])};
 v=await db.resolveGradeFeeConfig('9','c','fbise');assert.equal(v.paymentDetailsVerified,false);
});
test('rate saves preserve existing destinations and do not insert hardcoded wallet data',async()=>{
 let writes=[];
 const config={id:'f',class_id:'c',amount:3000,payment_instructions:'existing',whatsapp_number:'existing'};
 responses={fee_configs:ops=>{
 const update=ops.find(x=>x[0]==='update'),insert=ops.find(x=>x[0]==='insert');
 if(update||insert){writes.push((update||insert)[1][0]);return data({id:'f',class_id:'c',amount:4000});}
 return data(config);
 }};
 await db.syncPricingToFeeConfigs('c',4000);
 assert.deepEqual(Object.keys(writes[0]).sort(),['amount','updated_at']);
 responses.fee_configs=ops=>{const insert=ops.find(x=>x[0]==='insert');if(insert){writes.push(insert[1][0]);return data({id:'f',class_id:'c',amount:4000});}return data(has(ops,'is')?[]:null);};
 await db.syncPricingToFeeConfigs('c',4000);assert.equal(writes[1].payment_instructions,'');assert.equal(writes[1].whatsapp_number,'');
 const checkout=readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8');
 assert.doesNotMatch(checkout,/config\.paymentAccounts/);assert.match(checkout,/feeConfig\.payment_instructions/);
 assert.match(checkout,/If already paid, you can still submit proof below/);
});

test('profile subject plan overrides stale browser cache; verified per-subject pricing is required for payment instructions',async()=>{
 const originalFetch=globalThis.fetch;
 const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const storedPlan={subjects:['Physics'],plan_type:'custom'};
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify({[id]:storedPlan}),setItem(){}}});
 const config={id:'class-fee',class_id:'c',amount:3000,payment_instructions:'Fixture account',whatsapp_number:'03001234567'};
 responses={fee_configs:ops=>data(has(ops,'is')?[{...config,class_id:null,amount:0}]:[config]),profiles:()=>data({subjects:['Physics','Biology'],plan_type:'all'})};
 try{
  globalThis.fetch=async()=>Response.json({per_subject_fee:1000,auto_upgrade_threshold:3});
  let result=await db.resolveGradeFeeConfig('9','c','fbise',undefined,id);
  assert.equal(result.amount,3000);assert.equal(result.plan_type,'all');
  responses.profiles=()=>data({subjects:['Physics','Biology'],plan_type:'custom'});
  result=await db.resolveGradeFeeConfig('9','c','fbise',undefined,id);
  assert.equal(result.amount,2000);assert.equal(result.paymentDetailsVerified,true);
  globalThis.fetch=async()=>new Response('{}',{status:503});
  result=await db.resolveGradeFeeConfig('9','c','fbise',undefined,id);
  assert.equal(result.paymentDetailsVerified,false);assert.equal(result.payment_instructions,'');
  responses.profiles=()=>({data:null,error:Error('fixture failed')});
  result=await db.resolveGradeFeeConfig('9','c','fbise',undefined,id);
  assert.equal(result.paymentDetailsVerified,false);
 }finally{globalThis.fetch=originalFetch;if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;}
});

test('Punjab Wednesday schedule uses server plan even when a stale browser draft excludes both saved classes',async()=>{
 const classId='punjab-grade-9';
 const clazz={id:classId,grade:'9',board_id:'punjab',board:{id:'punjab',name:'Punjab Board'}};
 const chemistry={id:'chemistry',class_id:classId,class:clazz,subject:{name:'Chemistry'}};
 const math={id:'mathematics',class_id:classId,class:clazz,subject:{name:'Mathematics'}};
 const slots=[{id:'chem-slot',class_id:classId,offering_id:chemistry.id,offering:chemistry,day_of_week:2,start_time:'20:30:00',end_time:'21:00:00',is_deleted:false},
 {id:'math-slot',class_id:classId,offering_id:math.id,offering:math,day_of_week:2,start_time:'21:00:00',end_time:'21:30:00',is_deleted:false}];
 const oldStorage=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
 Object.defineProperty(globalThis,'window',{configurable:true,value:{}});
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify({[id]:{plan_type:'custom',subjects:['English']}})}});
 let plan={id,class_id:classId,class:clazz,stream:'Computer Science',plan_type:'all',subjects:null};
 responses={profiles:ops=>{
  const requested=ops.find(x=>x[0]==='select')?.[1][0]||'';
  return data(Object.fromEntries(Object.entries(plan).filter(([k])=>requested.includes(k))));
 },enrollments:()=>data([{offering:chemistry},{offering:math}]),classes:()=>data([clazz]),streams:()=>data([]),class_slots:()=>data(slots)};
 try{
  assert.deepEqual((await db.getSlotsForStudent(id)).map(s=>s.id),['chem-slot','math-slot']);
  plan={...plan,plan_type:'custom',subjects:['Chemistry']};
  assert.deepEqual((await db.getSlotsForStudent(id)).map(s=>s.id),['chem-slot']);
  responses.profiles=ops=>has(ops,'maybeSingle')?{data:null,error:Error('schedule profile read failed')}:data(plan);
  await assert.rejects(db.getSlotsForStudent(id),/schedule profile read failed/);
 }finally{
  if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete globalThis.localStorage;
  if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;
 }
});
