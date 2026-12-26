import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
let calls=[], responses=[];
globalThis.__staffFixture={from(table){
  const ops=[]; let query=new Proxy({}, {get(_,k){
    if(k==='then')return (ok,fail)=>Promise.resolve().then(()=>{
      calls.push({table,ops});
      if(!responses.length) throw Error('Unexpected query');
      return responses.shift();
    }).then(ok,fail);
    return (...args)=>{ops.push([k,args]);return query;};
  }});return query;
}};
globalThis.localStorage={getItem(){throw Error('No local attendance');},setItem(){throw Error('Must never write fake attendance');}};
const result=await build({entryPoints:['src/lib/staffAttendanceService.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^\.\/supabase$/},()=>({path:'fixture',namespace:'fixture'})); b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase=globalThis.__staffFixture;',loader:'js'}));}}]});
const api=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const ok=data=>({data,error:null});
const bad={data:null,error:{message:'RLS rejected'}};
const reset=(...items)=>{calls=[];responses=items;};
const punch={id:'fixture-log',staff_id:'fixture-staff',clock_in_at:'2026-01-01T04:00:00Z',clock_out_at:null,notes:'previous'};
test('staff shift and attendance reads distinguish empty rows from failures',async()=>{
  reset(ok([]),ok(null),bad,bad);
  assert.deepEqual(await api.getStaffShifts(),[]);
  assert.equal(await api.getActiveStaffAttendanceLog('fixture-staff'),null);
  await assert.rejects(api.getStaffAttendanceLogs(),/RLS rejected/);
  await assert.rejects(api.getActiveStaffAttendanceLog('fixture-staff'),/RLS rejected/);
});
test('clock in never returns synthetic log on failed or missing insert receipt',async()=>{
  for(const response of [bad,ok(null)]){
    reset(ok(null),response);
    await assert.rejects(api.clockInStaff({staff_id:'fixture-staff'}),/Clock in was not confirmed/);
    assert.equal(calls.length,2);
  }
  reset(ok(punch));
  assert.deepEqual(await api.clockInStaff({staff_id:'fixture-staff'}),punch);
  assert.equal(calls.length,1);
});
test('clock out preserves original record on failed update and never overwrites an already closed session',async()=>{
  reset(ok(punch),bad);
  await assert.rejects(api.clockOutStaff({log_id:punch.id,client_time:'2026-01-01T05:00:00Z'}),/Clock out was not confirmed/);
  assert.ok(calls[1].ops.some(([k,args])=>k==='is'&&args[0]==='clock_out_at'&&args[1]===null));
  reset(ok({...punch,clock_out_at:'2026-01-01T05:00:00Z'}));
  await assert.rejects(api.clockOutStaff({log_id:punch.id}),/already closed/);
  assert.equal(calls.length,1);
  reset(ok(punch),ok({...punch,clock_out_at:'2026-01-01T05:00:00Z',total_active_seconds:3600}));
  assert.equal((await api.clockOutStaff({log_id:punch.id,client_time:'2026-01-01T05:00:00Z'})).total_active_seconds,3600);
});
test('shift save and delete need returned data even when server reports no error',async()=>{
  reset(bad,ok(null),bad,ok({id:'fixture-shift'}));
  await assert.rejects(api.upsertStaffShift({staff_id:'fixture-staff'}),/RLS rejected/);
  await assert.rejects(api.deleteStaffShift('fixture-shift'),/No database receipt/);
  await assert.rejects(api.deleteStaffShift('fixture-shift'),/RLS rejected/);
  assert.equal(await api.deleteStaffShift('fixture-shift'),true);
});
test('heartbeat and admin close require remote receipt, audit only after actual save',async()=>{
  reset(bad,ok(punch),bad);
  await assert.rejects(api.sendStaffHeartbeat({log_id:punch.id}),/not confirmed/);
  await assert.rejects(api.adminCloseStaffSession({log_id:punch.id,clock_out_at:'2026-01-01T05:00:00Z',notes:'fixture'}),/not confirmed/);
  assert.equal(calls.length,3);
});
