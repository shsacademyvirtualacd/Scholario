import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

let queryResult = () => ({data:null,error:{message:'fixture query failure'}});
let queryCalls=[];
globalThis.__auditBatch2Mock = {
  from(table) {
    const calls=[];
    let q=new Proxy({}, {get(_, key){
      if(key==='then')return resolve=>Promise.resolve(queryResult(table,calls)).then(resolve);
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
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__auditBatch2Mock;export const isSupabaseConfigured=true;export const supabaseUrl="";export const supabaseAnonKey="";',loader:'js'}));
    }}]});
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
}
const db=await bundled('src/lib/db.ts');
const reminders=await bundled('src/lib/teacherReminderService.ts');
const checkout=await bundled('src/lib/checkoutPresentation.ts');
const streams=await bundled('src/lib/sageStream.ts');
const guest=await bundled('src/components/store/guestClaims.ts');

test('paid/pending and unknown statuses do not offer payment; WhatsApp uses valid configured phone only',()=>{
  for(const status of ['paid','pending','unknown',null,undefined])assert.equal(checkout.canSubmitTuitionProof(status),false);
  for(const status of ['unpaid','rejected'])assert.equal(checkout.canSubmitTuitionProof(status),true);
  for(const raw of ['0300 5551234','+92 300-5551234','00923005551234','923005551234'])assert.equal(checkout.checkoutWhatsAppNumber(raw),'923005551234');
  for(const raw of ['9230586969050','123','',null,'bad+923005551234'])assert.equal(checkout.checkoutWhatsAppNumber(raw),null);
  const screen=readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8');
  assert.match(screen, /maySubmit && <div id="tuition-proof-entry"/);
  assert.match(screen,/Enter Classroom Dashboard/);
  assert.doesNotMatch(screen,/Grade \$\{formatGradeDisplay/);
});

test('old rejected proof cannot be submitted as new and cannot downgrade a paid student',()=>{
  assert.equal(checkout.needsReplacementProof({status:'unpaid'}),false);
  for(const fee of [{status:'rejected'},{status:'unpaid',rejection_reason:'previous'},{status:'unpaid',proof_url:'old'}])assert.equal(checkout.needsReplacementProof(fee),true);
  const src=readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8');
  assert.match(src,/!receiptFile && needsReplacementProof\(feeStatus\)/);
  const handle=src.slice(src.indexOf('const handleResubmitProof'),src.indexOf('// Build WhatsApp Message Link'));
  assert.doesNotMatch(handle,/updateFeeStatus/);
  assert.match(src,/uploadedReceiptData\.url === feeStatus\.proof_url/);
  assert.match(src,/rejection_reason: null/);
});

test('notes strict lookup distinguishes unavailable from a genuinely empty list; legacy caller unaffected',async()=>{
  queryResult=()=>({data:null,error:{message:'synthetic unavailable'}});
  await assert.rejects(db.getNotesForOfferings(['fixture'],true));
  assert.deepEqual(await db.getNotesForOfferings(['fixture']),[]);
  queryResult=()=>({data:[],error:null});
  assert.deepEqual(await db.getNotesForOfferings(['fixture'],true),[]);
  const screen=readFileSync('src/pages/student/NotesPage.tsx','utf8');
  assert.match(screen,/StudentNotesContent key=\{profile\?\.id/);
  assert.match(screen,/getNotesForOfferings\(ids, true\)/);
  assert.match(screen,/Retry notes/);
});

test('Sage stream handles split UTF-8 frames, terminal DONE and errors; no false completion on cutoff',async()=>{
  const enc=new TextEncoder();
  const bytes=enc.encode('data: {"model":"fixture"}\n\ndata: {"text":"السلام"}\n\ndata: {"text":" world"}\n\ndata: [DONE]\n\n');
  const make=(parts)=>new ReadableStream({start(controller){parts.forEach(b=>controller.enqueue(typeof b==='string'?enc.encode(b):b));controller.close();}});
  let text='',model='';
  assert.equal(await streams.consumeSageStream(make(Array.from(bytes,b=>new Uint8Array([b]))),t=>text=t,m=>model=m),'السلام world');
  assert.equal(model,'fixture');assert.equal(text,'السلام world');
  text='';
  await assert.rejects(streams.consumeSageStream(make(['data: {"text":"partial"}\n\n']),t=>text=t,()=>{}),/interrupted/);
  assert.equal(text,'partial');
  await assert.rejects(streams.consumeSageStream(make(['data: {"error":"quota"}\n\ndata: [DONE]\n\n']),()=>{},()=>{}),/quota/);
  await assert.rejects(streams.consumeSageStream(make(['data: [DONE]']),()=>{},()=>{}),/interrupted/);
  assert.equal(await streams.consumeSageStream(make(['data: {"text":"ok"}\n\ndata: [DONE]']),()=>{},()=>{}),'ok');
});

test('Sage attachment gate cancels replaced/removed reads and uploads',()=>{
  const gate=new streams.LatestSageAttachment();
  const fake=()=>({readyState:1,aborted:false,abort(){this.aborted=true;}});
  const first=fake(), second=fake();
  const a=gate.begin(first), b=gate.begin(second);
  assert.equal(a.controller.signal.aborted,true);assert.equal(first.aborted,true);assert.equal(gate.isCurrent(a),false);
  assert.equal(gate.isCurrent(b),true);
  gate.clear();
  assert.equal(second.aborted,true);assert.equal(b.controller.signal.aborted,true);assert.equal(gate.isCurrent(b),false);
});

test('teacher reminders ignore old ended sessions, verify exact date, and fail safely on read error',async()=>{
  queryCalls=[];
  queryResult=(t,c)=>({data:t==='live_sessions' ? [{status:'ended',session_date:'2026-12-20',class_link:'old'}]:[],error:null});
  assert.equal(await reminders.checkIsLinkPosted('slot','2026-12-26'),false);
  assert.ok(queryCalls.some(x=>x[0]==='live_sessions'&&x[1]==='eq'&&x[2][0]==='session_date'&&x[2][1]==='2026-12-26'));
  assert.ok(queryCalls.some(x=>x[0]==='live_sessions'&&x[1]==='eq'&&x[2][0]==='status'&&x[2][1]==='live'));
  queryResult=()=>({data:null,error:{message:'db offline'}});
  assert.equal(await reminders.checkIsLinkPosted('slot','2026-12-26'),null);
});

test('teacher periodic sync preserves same-time timers and removes changed/canceled/deleted slots',async()=>{
  const originalDate=Date, oldTimeout=globalThis.setTimeout, oldClearTimeout=globalThis.clearTimeout;
  let counter=0, cleared=[];
  globalThis.Date=class extends originalDate{constructor(...args){super(...(args.length?args:['2026-12-26T05:00:00Z']));}static now(){return Date.parse('2026-12-26T05:00:00Z');}};
  globalThis.setTimeout=()=>++counter;globalThis.clearTimeout=id=>cleared.push(id);
  try {
    queryResult=()=>({data:[],error:null});
    const slot={id:'fixture',day_of_week:5,start_time:'15:00:00',end_time:'16:00:00'};
    await reminders.syncTeacherClassReminders('teacher',[slot]);
    await reminders.syncTeacherClassReminders('teacher',[slot]);
    assert.equal(counter,1);
    await reminders.syncTeacherClassReminders('teacher',[{...slot,start_time:'16:00:00'}]);
    assert.equal(counter,2);assert.deepEqual(cleared,[1]);
    await reminders.syncTeacherClassReminders('teacher',[]);
    assert.deepEqual(cleared,[1,2]);
  } finally {
    reminders.clearAllTeacherReminders();globalThis.Date=originalDate;globalThis.setTimeout=oldTimeout;globalThis.clearTimeout=oldClearTimeout;
  }
});

test('guest order failures preserve successful and matching last verified orders only',()=>{
  const keys=[{ref:'a',secret:'sa',status:'approved',sku:'g9'},{ref:'b',secret:'sb',status:'approved',sku:'g10'},{ref:'c',secret:'sc',status:'approved',sku:'g11'}];
  const results=[{status:'fulfilled',value:{...keys[0],status:'pending'}},{status:'rejected',reason:Error('offline')},{status:'rejected',reason:Error('offline')}];
  const prior=[{...keys[1],status:'verified-before'},{...keys[2],secret:'wrong'},{ref:'unrelated',secret:'x',sku:'y',status:'approved'}];
  assert.deepEqual(guest.mergeGuestClaimRefresh(keys,results,prior),[{...keys[0],status:'pending'},{...keys[1],status:'verified-before'}]);
});
