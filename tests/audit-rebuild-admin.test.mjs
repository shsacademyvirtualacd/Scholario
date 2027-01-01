import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';

let queryResult = () => ({data:null,error:{message:'fixture query failure'}});
let queryCalls=[];
globalThis.__auditMock = {
  async rpc(name,args) { queryCalls.push(['rpc',name,args]); return queryResult('rpc',[[name,args]]); },
  from(table) {
    const calls=[];
    let q=new Proxy({}, { get(_, key) {
      if (key==='then') return resolve=>Promise.resolve(queryResult(table,calls)).then(resolve);
      return (...args)=>{calls.push([key,args]);queryCalls.push([table,key,args]);return q;};
    }});
    return q;
  },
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
const archive=await bundled('src/lib/unlinkedTeacherProfileArchive.ts');
const fixture=(student,slot)=>({student_id:student,slot_id:slot,session_date:'2026-12-28',status:'present',marked_by:'teacher'});
test('bulk attendance requires transactional server receipts with correct actor and no client-supplied marker',async()=>{
 const rows=[fixture('a','x'),fixture('b','y')];queryCalls=[];
 queryResult=()=>({error:Error('write failed')});
 await assert.rejects(db.upsertAttendanceBatch(rows),/write failed/);
 assert.equal(queryCalls.filter(x=>x[1]==='sch_record_attendance_batch').length,1);
 const confirmed=rows.map((r,i)=>({...r,id:'saved-'+i,marked_at:'2026-12-28T10:00:00Z'}));
 queryResult=()=>({data:[confirmed[0]],error:null});
 await assert.rejects(db.upsertAttendanceBatch(rows),/incomplete/);
 queryResult=()=>({data:confirmed.map(r=>({...r,marked_by:'admin'})),error:null});
 await assert.rejects(db.upsertAttendanceBatch(rows),/incomplete/);
 queryResult=()=>({data:confirmed,error:null});
 await db.upsertAttendanceBatch(rows);
 assert.equal(queryCalls.at(-1)[1],'sch_record_attendance_batch');
 assert.ok(queryCalls.at(-1)[2].p_records.every(r=>!('marked_by' in r)&&!('marked_at' in r)));
 const initial=queryCalls.length;
 await assert.rejects(db.upsertAttendanceBatch([rows[0],rows[0]]),/Duplicate/);
 assert.equal(queryCalls.length,initial);
});
test('student attendance requires persisted exact claim and final record overrides pending',async()=>{
 const record={id:'confirmed-claim',student_id:'student',slot_id:'slot',session_date:'2026-12-28',status:'pending',marked_by:'student',marked_at:'2026-12-28T10:00:00Z'};
 queryResult=()=>({error:Error('RLS rejected')});
 await assert.rejects(db.markStudentSelfAttendance('student','slot','2026-12-28'),/RLS rejected/);
 queryResult=()=>({data:{...record,student_id:'other'},error:null});
 await assert.rejects(db.markStudentSelfAttendance('student','slot','2026-12-28'),/not confirmed/);
 queryResult=()=>({data:record,error:null});
 assert.equal((await db.markStudentSelfAttendance('student','slot','2026-12-28')).id,record.id);
 assert.deepEqual(queryCalls.at(-1),['rpc','sch_claim_attendance',{p_slot_id:'slot',p_session_date:'2026-12-28'}]);
 const final={...record,id:'final',status:'present',marked_by:'teacher'};
 const second={...record,id:'other-claim',slot_id:'other-slot'};
 assert.deepEqual(db.mergeAttendanceClaims([final],[record,second,second]),[final,second]);
 for (const file of ['src/components/student/ClassSlotCard.tsx','src/components/student/MultiClassLiveCard.tsx','src/components/student/shared/StudentClassCard.tsx']){
   const src=fs.readFileSync(file,'utf8');assert.doesNotMatch(src,/fallbackRec/);if(file.includes('/shared/'))assert.match(src,/toast.error/);else assert.match(src,/<StudentClassCard/);
 }
});
test('bulk schedule and notifications reject partial confirmations',async()=>{
 queryResult=(table,calls)=>table==='class_slots'?{data:[{id:'a'}],error:null}:calls.some(x=>x[0]==='eq'&&x[1][0]==='user_id')?{error:Error('write error')}:{error:null};
 await assert.rejects(db.deleteSlots(['a','b']),/Removed 1 of 2/);await assert.rejects(db.markAllNotificationsRead('u'),/Not all/);
});
test('dashboard counts fail rather than fabricate totals',async()=>{
 queryResult=()=>({count:null,error:Error('count unavailable')});
 await assert.rejects(db.getDashboardCounts(),/count unavailable/);
});
test('teacher assignment RPC exact verified roster, student academics uses transaction',async()=>{
 queryCalls=[];queryResult=()=>({data:{saved:true,teacher_id:'teacher-row',offering_ids:['new']},error:null});
 await db.updateRosterEntry('r',['new'],'auth');
 assert.deepEqual(queryCalls.at(-1),['rpc','save_teacher_roster_assignments',{p_roster_id:'r',p_offering_ids:['new']}]);
 queryResult=()=>({data:{saved:true,teacher_id:'teacher-row',offering_ids:[]},error:null});
 await assert.rejects(db.updateRosterEntry('r',['new'],'auth'),/not confirmed/);
 const input={rosterId:'r',profileId:'s',name:'Student',boardId:'fbise',classId:'c',streamId:'st',planType:'custom',subjects:['Physics']};
 queryResult=()=>({data:{saved:true,profile_id:'s',offering_ids:['o']},error:null});
 await db.saveStudentRosterAcademics(input);
 queryResult=()=>({error:{message:'Enrollment removal is blocked'}});
 await assert.rejects(db.saveStudentRosterAcademics(input),/Enrollment removal is blocked/);
});
test('paid fee lock only confirmed paid, exact matching student row',async()=>{
 queryCalls=[];queryResult=(table,calls)=>table==='fee_statuses'?{data:[{status:'paid'}],error:null}:{data:calls.some(c=>c[0]==='update')?{id:'r',fee_suspended:false,awaiting_termination:false}:[{id:'r',fee_suspended:true}],error:null};
 await db.clearPaidStudentFeeLock('student');
 assert.ok(queryCalls.some(c=>c[0]==='roster'&&c[1]==='eq'&&c[2][0]==='profile_id'&&c[2][1]==='student'));
 queryResult=()=>({data:[{status:'pending'}],error:null});
 await assert.rejects(db.clearPaidStudentFeeLock('student'),/not confirmed/);
});
test('ghost archive RPC requires confirmed exact identity, separate restore, no delete',async()=>{
 const id='10000000-0000-4000-8000-000000000001';
 queryResult=()=>({data:{saved:true,teacher_id:id,archived_at:'2026-12-26T00:00:00Z'},error:null});
 assert.equal(await db.setTeacherDirectoryArchive(id,true),'2026-12-26T00:00:00Z');
 queryResult=()=>({data:{saved:true,profile_id:id,archived_at:'2026-12-26T00:00:00Z'},error:null});
 assert.equal(await archive.setUnlinkedTeacherProfileArchive(id,true),'2026-12-26T00:00:00Z');
 queryResult=()=>({data:[{profile_id:id,archived_at:'2026-12-26T00:00:00Z'}],error:null});
 assert.equal((await archive.listUnlinkedTeacherProfileArchives())[0].profile_id,id);
 queryResult=()=>({data:{saved:true,profile_id:id,archived_at:null},error:null});
 await assert.rejects(archive.setUnlinkedTeacherProfileArchive(id,true),/not confirmed/);
 assert.equal(await archive.setUnlinkedTeacherProfileArchive(id,false),null);
 const page=fs.readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');
 assert.match(page,/entryToDelete.unlinked_teacher_profile[\s\S]{0,1400}return;[\s\S]{0,100}await deleteRosterEntry/);
 assert.match(page,/Archived teacher profiles/);assert.match(page,/Unlinked teacher profiles/);
});
