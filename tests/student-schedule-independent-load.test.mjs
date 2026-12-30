import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const root='src/pages/student/';
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject};};
function fixture(page,overrides={}){
 const source=readFileSync(root+page+'.tsx','utf8');
 const extract=name=>source.slice(source.indexOf('  const '+name+' = async () => {'),source.indexOf('\n  };',source.indexOf('  const '+name+' = async () => {'))+5);
 const slotsFn=page==='SchedulePage'?'fetchSlots':'fetchSchedule';
 const state={slots:[],attendance:[],offerings:[],notes:[],loading:true,attendanceLoading:true,offeringsLoading:true,scheduleError:false,attendanceError:false,offeringsError:false};
 const context={studentId:'fixture',loadOwner:{current:'fixture'},scheduleRequest:{current:0},attendanceRequest:{current:0},offeringsRequest:{current:0},
  getSlotsForStudent:async()=>[{id:'chemistry'}],getAttendanceForStudent:async()=>[{id:'att'}],getOfferingsForStudent:async()=>[{id:'course'}],getNotesForOfferings:async()=>[{id:'note'}],
  setScheduleSlots:x=>state.slots=x,setAttendanceRecords:x=>state.attendance=x,setOfferings:x=>state.offerings=x,setRecentNotes:x=>state.notes=x,
  setLoading:x=>state.loading=x,setAttendanceLoading:x=>state.attendanceLoading=x,setOfferingsLoading:x=>state.offeringsLoading=x,
  setScheduleError:x=>state.scheduleError=x,setFetchError:x=>state.scheduleError=x,setAttendanceError:x=>state.attendanceError=x,setOfferingsError:x=>state.offeringsError=x,
  console:{warn(){},error(){}},...overrides};
 const functions=[slotsFn,'fetchAttendance',...(page==='StudentDashboardPage'?['fetchOfferings']:[])];
 const run=vm.runInNewContext(functions.map(extract).join('\n')+'\n({'+functions.join(',')+'})',context);
 return {state,context,source,schedule:run[slotsFn],attendance:run.fetchAttendance,offerings:run.fetchOfferings};
}
for(const page of ['SchedulePage','StudentDashboardPage']){
 test(page+' shows valid classes even while attendance is pending or fails',async()=>{
  const att=deferred();const f=fixture(page,{getAttendanceForStudent:()=>att.promise});
  const pending=f.attendance();
  await f.schedule();
  assert.equal(f.state.loading,false);assert.equal(f.state.slots[0].id,'chemistry');assert.equal(f.state.scheduleError,false);
  att.reject(Error('synthetic attendance timeout'));await pending;
  assert.equal(f.state.attendanceError,true);assert.equal(f.state.slots[0].id,'chemistry');assert.equal(f.state.scheduleError,false);
  assert.match(f.source,/attendanceError/);assert.match(f.source,/temporarily unavailable/);
 });
 test(page+' never reports a failed schedule as a confirmed empty timetable and recovers',async()=>{
  let fail=true;const f=fixture(page,{getSlotsForStudent:async()=>{if(fail)throw Error('synthetic slot failure');return [{id:'chemistry'}]}});
  await f.schedule();assert.equal(f.state.scheduleError,true);assert.equal(f.state.loading,false);
  fail=false;await f.schedule();assert.equal(f.state.scheduleError,false);assert.equal(f.state.slots[0].id,'chemistry');
  assert.match(f.source,/Could not load your schedule/);
 });
 test(page+' suppresses old owner and superseded schedule response',async()=>{
  const first=deferred();let calls=0;const f=fixture(page,{getSlotsForStudent:()=>++calls===1?first.promise:Promise.resolve([{id:'new'}])});
  const old=f.schedule();await f.schedule();first.resolve([{id:'old'}]);await old;assert.equal(f.state.slots[0].id,'new');
  const later=deferred();f.context.getSlotsForStudent=()=>later.promise;
  const prior=f.schedule();f.context.loadOwner.current='other';later.resolve([{id:'foreign'}]);await prior;assert.equal(f.state.slots[0].id,'new');
 });
}
test('dashboard progress failure and notes timeout cannot hold the schedule',async()=>{
 const courses=deferred();const notes=deferred();const f=fixture('StudentDashboardPage',{getOfferingsForStudent:()=>courses.promise,getNotesForOfferings:()=>notes.promise});
 const pending=f.offerings();await f.schedule();assert.equal(f.state.slots[0].id,'chemistry');assert.equal(f.state.loading,false);
 courses.resolve([{id:'own'}]);await new Promise(r=>setImmediate(r));assert.equal(f.state.offeringsLoading,false);
 notes.reject(Error('synthetic notes timeout'));await pending;assert.equal(f.state.offeringsError,false);
 f.context.getOfferingsForStudent=async()=>{throw Error('synthetic enrollment timeout')};await f.offerings();assert.equal(f.state.offeringsError,true);assert.equal(f.state.slots[0].id,'chemistry');
 assert.match(f.source,/attendanceError \|\| offeringsError/);assert.match(f.source,/scheduleError \?/);
});
