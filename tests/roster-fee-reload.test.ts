import test from 'node:test';
import assert from 'node:assert/strict';
import { readRosterFeeDirectory, rosterFeeReadFailure, getRosterFeeStatus, rosterFeeStatusLabel } from '../src/lib/rosterFeeDirectory';
import { readCompleteDirectory } from '../src/lib/adminDirectory';
import { readFileSync } from 'node:fs';
const row=(student_id:string|null,status='paid')=>({student_id,status,updated_at:'2026-12-27T12:00:00Z',proof_url:null,proof_uploaded_at:null});
const build=(rows:any[],response?:(calls:number,from:number,to:number)=>any)=>{
  let filtered=false,calls=0;const used:string[]=[];
  const client={from(table:string){assert.equal(table,'fee_statuses');return {
   select(projection:string,opts:any){assert.equal(projection,'student_id,status,updated_at,proof_url,proof_uploaded_at');assert.deepEqual(opts,{count:'exact'});return this;},
   not(column:string,operator:string,value:null){assert.equal(column,'student_id');assert.equal(operator,'is');assert.equal(value,null);filtered=true;return this;},
   order(column:string){assert.equal(column,'student_id');return this;},
   range(from:number,to:number){assert.equal(filtered,true);used.push(`${from}-${to}`);calls++;if(response)return Promise.resolve(response(calls,from,to));const linked=rows.filter(r=>r.student_id!==null);return Promise.resolve({data:linked.slice(from,to+1),count:linked.length,error:null});}
  };}};
  return {client,used};
};
test('exact original reader fails entire fee directory on a legally nullable orphan; new DB filter retains all linked statuses',async()=>{
 const source=[row('s1','paid'),row('s2','pending'),row(null,'unpaid')];
 await assert.rejects(readCompleteDirectory(async()=>({data:source,error:null,count:3}),r=>r.student_id),/could not be verified/);
 const mock=build(source);assert.deepEqual(await readRosterFeeDirectory(mock.client),source.slice(0,2));assert.deepEqual(mock.used,['0-249']);
});
test('strict pagination remains complete (no 1000 limit), orphan row excluded before count',async()=>{
 const rows=Array.from({length:1007},(_,i)=>row(`s${i}`));const mock=build([...rows,row(null)]);
 assert.equal((await readRosterFeeDirectory(mock.client)).length,1007);assert.deepEqual(mock.used,['0-249','250-499','500-749','750-999','1000-1249']);
});
test('bad response, duplicate identity, invalid status and permission denial remain blocked',async()=>{
 for(const rows of [[row('s1'),row('s1')],[row('s1','unknown')]])await assert.rejects(readRosterFeeDirectory(build(rows).client));
 const denied=build([],()=>({error:{code:'42501',message:'private payload must not be logged'},data:null,count:null}));await assert.rejects(readRosterFeeDirectory(denied.client),e=>rosterFeeReadFailure(e)==='42501');assert.equal(denied.used.length,1);
 const countMissing=build([],()=>({error:null,data:[],count:null}));await assert.rejects(readRosterFeeDirectory(countMissing.client));
});
test('count drift retries from zero exactly once; second drift stays blocked',async()=>{
 const rows=Array.from({length:251},(_,i)=>row(`s${i}`));const mock=build(rows,(call,from,to)=>({error:null,data:rows.slice(from,to+1),count:call===2?252:251}));
 assert.equal((await readRosterFeeDirectory(mock.client)).length,251);assert.deepEqual(mock.used,['0-249','250-499','0-249','250-499']);
 const bad=build(rows,(call,from,to)=>({error:null,data:rows.slice(from,to+1),count:call%2===0?252:251}));await assert.rejects(readRosterFeeDirectory(bad.client));assert.equal(bad.used.length,4);
});
test('actual roster read uses helper; status controls and review mutations still require verified snapshot',()=>{
 const src=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');
 assert.match(src,/readRosterFeeDirectory\(supabase\)/);assert.match(src,/setFeeDataVerified\(fees\.ok\)/);assert.match(src,/disabled=\{!originalFee\.current\|\|!feeDataVerified\|\|!directoryUsable\}/);assert.match(src,/if\(!feeDataVerified\)throw new Error/);assert.match(src,/reviewPendingPayment\(profile\.id,editStudentFeeStatus/);
 assert.match(src,/originalFee\.current && feeDataVerified && editStudentFeeStatus === 'unpaid'/);
});

test('status labels distinguish in-flight reloading, finished failure, no record, and confirmed status without stale paid or unpaid values',()=>{
 const prior={status:'paid' as const};
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,false,true,prior)),'Checking status');
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,true,true,prior)),'Checking status');
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,false,false,prior)),'Status unavailable');
 assert.equal(rosterFeeStatusLabel(getRosterFeeStatus(true,true,false)),'No fee record');
 assert.equal(getRosterFeeStatus(true,true,false,prior),'paid');
 assert.equal(getRosterFeeStatus(false,true,false,prior),'unknown');
 const src=readFileSync('src/pages/admin/RosterManagerPage.tsx','utf8');
 assert.match(src,/expected==='unknown'\|\|expected==='checking'/);assert.match(src,/getRosterFeeStatus\(Boolean\(entry.profile_id/);
});
