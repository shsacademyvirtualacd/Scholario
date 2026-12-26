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
 assert.match(roster,/onAny: fetchEnrichmentData/);
 assert.match(roster,/requireRosterStudentProfile\(entry\)/);
 assert.match(roster,/clearPaidStudentFeeLock\(studentId\)/);
 assert.doesNotMatch(fees,/getPendingFeeStatuses\(\)\.catch\(\(\) => \[\]\)/);
 assert.match(fees,/handleApprovePayment\(sId,note\)/);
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
