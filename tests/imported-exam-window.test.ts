import test from 'node:test';
import assert from 'node:assert/strict';
import {importedExamBounds,isImportedExamOpen,importedExamLinkSeconds} from '../src/lib/importedExamWindow';
import {readWrittenExamSchedules,withinWrittenSchedule} from '../functions/_lib/writtenScheduleAccess';
import {withinPublishedSession} from '../functions/_lib/writtenTestsHandler';
const start=Date.parse('2026-12-28T16:00:00+05:00'),end=Date.parse('2026-12-28T17:30:00+05:00');
const id='c457deaf-d22b-4587-bea0-18874945d609';
const paper={id:'fixture-paper',board:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',schedule_entry_id:id};
const schedule={id,linked_test_id:paper.id,test_id:null,board_id:'fbise',grade:'11',subject:'Physics',stream:'Pre-Engineering',test_date:'2026-12-28',start_time:'16:00:00',end_time:'17:30:00',starts_at:new Date(start).toISOString(),ends_at:new Date(end).toISOString(),status:'live',setup_status:'live'};
test('exact PKT imported bounds, manual publication, stale completed flags and bounded PDF URL lifetime',()=>{
 assert.deepEqual(importedExamBounds(schedule),{start,end});
 assert.equal(isImportedExamOpen(schedule,start-1),false);assert.equal(isImportedExamOpen(schedule,start),true);assert.equal(isImportedExamOpen(schedule,end+1),false);
 assert.equal(isImportedExamOpen({...schedule,status:'closed'},start+1),false);
 assert.equal(isImportedExamOpen({...schedule,status:'published',setup_status:'ready'},start+1),false);
 assert.equal(isImportedExamOpen({...schedule,status:'live',setup_status:'completed'},start+1),false);
 assert.equal(isImportedExamOpen({...schedule,start_time:'15:00:00'},start+1),false);
 assert.equal(isImportedExamOpen({...schedule,starts_at:null,ends_at:null,start_time:null},start+1),false);
 assert.equal(importedExamLinkSeconds(schedule,start),300);assert.equal(importedExamLinkSeconds(schedule,end-5000),5);
});
function db(tables:Record<string,any[]>,fail?:string){
 return {from(table:string){let key='',values:string[]=[];const chain={select(){return chain},in(k:string,v:string[]){key=k;values=v;return chain},then(resolve:(r:any)=>void){return Promise.resolve(fail===table?{error:Error('fixture unavailable')}:{data:(tables[table]??[]).filter(r=>values.includes(r[key]))}).then(resolve)}};return chain}};
}
test('declared imported reference, exact link lookup in both directions, legacy fallback only without imported relation',async()=>{
 const legacy={...schedule,status:'published',test_id:paper.id,board:'fbise'};
 const rows={test_sessions:[legacy],test_schedule_entries:[schedule],fbise_schedule_entries:[]};
 const get=(p:any,changes:any={})=>readWrittenExamSchedules(db({...rows,...changes}),[p]);
 assert.equal(withinWrittenSchedule(await get(paper),paper,start+1,withinPublishedSession),true);
 for(const changes of [{status:'closed'},{setup_status:'ready',status:'published'},{grade:'10'},{board_id:'punjab'},{subject:'Math'},{linked_test_id:'another'}]){
   const entry={...schedule,...changes};assert.equal(withinWrittenSchedule(await get(paper,{test_schedule_entries:[entry]}),paper,start+1,withinPublishedSession),false);
 }
 assert.equal(withinWrittenSchedule(await get(paper,{test_schedule_entries:[]}),paper,start+1,withinPublishedSession),false);
 const p2={...paper,schedule_entry_id:undefined};assert.equal(withinWrittenSchedule(await get(p2,{test_schedule_entries:[{...schedule,linked_test_id:null,test_id:paper.id}]}),p2,start+1,withinPublishedSession),true);
 assert.equal(withinWrittenSchedule(await get(p2,{test_schedule_entries:[]}),p2,start+1,withinPublishedSession),true);
 await assert.rejects(readWrittenExamSchedules(db(rows,'test_schedule_entries'),[paper]),/schedule unavailable/);
});
