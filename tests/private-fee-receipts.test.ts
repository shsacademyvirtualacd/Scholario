import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleFeeReceipt} from '../functions/api/fee-receipts';
import {isPrivateReceiptUrlForStudent} from '../src/lib/privateReceipt';

const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const admin='10000000-0000-4000-8000-000000000003',day='2026-12-27';
const proof=(who=owner,slot=1)=>'/api/fees/receipt/view/'+who+'/'+day+'/'+slot;
const now=()=>new Date(day+'T01:00:00Z');
const uploadPath='/api/fees/receipt/upload';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=','base64');
const pdf=Buffer.from('%PDF-1.4\n% synthetic PDF fixture\n%%EOF\n');
const jpeg=Buffer.from([255,216,255,224,0,4,0,0,255,217]);
const webp=Buffer.from([82,73,70,70,8,0,0,0,87,69,66,80,0,0,0,0]);
type Options={role?:string;uid?:string;status?:string;rowOwner?:string;currentProof?:string|null;missingFee?:boolean;suspended?:boolean;badAuth?:boolean;dbError?:string;missingRoster?:boolean;putFail?:boolean;falseReceipt?:boolean;listFail?:boolean;max?:boolean;noBucket?:boolean;fullBudget?:boolean;truncatedBudget?:boolean;unknownBudget?:boolean};
function fixture(opts:Options={}){
 const calls:string[]=[];const objects=new Map<string,any>();
 const uid=opts.uid||owner;
 const dbFactory=(base:string,key:string,config:any)=>{
  assert.equal(base,'https://example.invalid');assert.equal(key,'synthetic-service-key');assert.equal(config.auth.persistSession,false);
  return {auth:{getUser:async(token:string)=>{calls.push('auth');return token==='valid'&&!opts.badAuth?{data:{user:{id:uid}}}:{data:{user:null},error:{message:'invalid'}};}},
   from(table:string){return{select(columns:string){assert.doesNotMatch(columns,/\*/);return{eq(col:string,value:string){calls.push(table+':'+value);return{maybeSingle:async()=>{
    if(opts.dbError===table)return{error:{message:'failed'}};
    if(table==='profiles'){assert.equal(col,'id');assert.equal(value,uid);return{data:{id:uid,role:opts.role||'student'}};}
    if(table==='roster'){assert.equal(col,'profile_id');return{data:opts.missingRoster?null:{profile_id:uid,role:'student',suspended:opts.suspended??false}};}
    assert.equal(table,'fee_statuses');assert.equal(col,'student_id');
    return{data:opts.missingFee?null:{student_id:opts.rowOwner||value,status:opts.status||'unpaid',proof_url:opts.currentProof??null}};
   }}}}}};}
  }
 };
 const bucket={
  list:async({prefix,limit}:any)=>{calls.push('list:'+(prefix||'global'));if(opts.listFail)throw Error('list failed');
   if(prefix){assert.equal(limit,36);return{objects:opts.max?Array(36).fill({}):[...objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),truncated:false};}
   assert.equal(limit,500);return{objects:opts.fullBudget?[{size:512*1024*1024}]:opts.unknownBudget?[{}]:[...objects.values()].map(x=>({size:x.size})),truncated:!!opts.truncatedBudget};
  },
  put:async(key:string,bytes:Uint8Array,config:any)=>{calls.push('put:'+key);assert.equal(config.onlyIf.etagDoesNotMatch,'*');if(opts.putFail)throw Error('storage failed');if(objects.has(key))return null;
   const x={key,size:bytes.byteLength,body:new Uint8Array(bytes),customMetadata:config.customMetadata,httpMetadata:config.httpMetadata};objects.set(key,x);
   return opts.falseReceipt?{key,size:0}:x;},
  get:async(key:string)=>{calls.push('get:'+key);return objects.get(key)||null;}
 };
 const env={SCHOLARIO_PROVISIONING_SUPABASE_URL:'https://example.invalid',SCHOLARIO_PROVISIONING_SERVICE_KEY:'synthetic-service-key',RECEIPTS_BUCKET:opts.noBucket?undefined:bucket};
 const invoke=(path:string,method='GET',bytes?:Uint8Array,mime='image/png',token:string|null='valid',extraHeaders={})=>handleFeeReceipt(new Request('https://scholario.me'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(bytes?{'Content-Type':mime,'X-Receipt-Filename':encodeURIComponent('test receipt.png')}:{}),...extraHeaders},...(bytes?{body:bytes}:{}),}),env,dbFactory as any,now);
 return{invoke,objects,calls};
}
test('private receipt authentication and role/roster gates fail before storage access',async()=>{
 for(const [options,expected,token] of [[{},401,null],[{badAuth:true},401,'valid'],[{role:'teacher'},403,'valid'],[{role:'admin'},403,'valid'],[{missingRoster:true},403,'valid'],[{suspended:true},403,'valid'],[{dbError:'profiles'},503,'valid'],[{dbError:'roster'},503,'valid'],[{noBucket:true},503,'valid']] as const){
  const f=fixture(options);const r=await f.invoke(uploadPath,'POST',png,'image/png',token);assert.equal(r.status,expected);assert.ok(!f.calls.some(c=>c.startsWith('put:')));
 }
 const f=fixture();
 assert.equal((await f.invoke(uploadPath,'POST',png,'image/png','valid',{Origin:'https://unknown.invalid'})).status,403);
 assert.equal((await f.invoke(proof()+'?token=forged','GET',undefined,'image/png',null)).status,404);
 assert.equal((await f.invoke('/api/fees/receipt/view/rcpt_old?token=legacy')).status,404);
 assert.equal(f.calls.length,0);
});
test('valid bytes receive durable exact confirmation, no fee writes and no replacement overwrite',async()=>{
 const f=fixture();
 for(const [i,[bytes,mime]] of [[png,'image/png'],[pdf,'application/pdf'],[jpeg,'image/jpeg']].entries()){
  const r=await f.invoke(uploadPath,'POST',bytes as Buffer,mime as string);assert.equal(r.status,200);
  const data=await r.json();assert.equal(data.success,true);assert.equal(data.url,proof(owner,i+1));assert.equal(data.file_type,mime);assert.equal(data.uploaded_at,now().toISOString());
  assert.ok(isPrivateReceiptUrlForStudent(data.url,owner));assert.ok(!data.url.includes('?'));
  const obj=f.objects.get(owner+'/'+day+'/'+(i+1));assert.deepEqual(Buffer.from(obj.body),bytes);assert.equal(obj.customMetadata.owner,owner);
 }
 const again=await f.invoke(uploadPath,'POST',png);assert.equal(again.status,429);assert.equal(f.objects.size,3);
 const f2=fixture({missingFee:true});assert.equal((await f2.invoke(uploadPath,'POST',webp,'image/webp')).status,200);
});
test('uploads reject mismatched MIME, oversize/empty, paid/pending and unconfirmed durable writes',async()=>{
 const f=fixture();assert.equal((await f.invoke(uploadPath,'POST',png,'application/pdf')).status,415);
 assert.equal((await f.invoke(uploadPath,'POST',png,'text/html')).status,415);
 assert.equal((await f.invoke(uploadPath,'POST',new Uint8Array(0))).status,413);
 assert.equal((await f.invoke(uploadPath,'POST',new Uint8Array(5*1024*1024+1))).status,413);
 assert.equal(f.objects.size,0);
 for(const [opts,code] of [[{status:'paid'},409],[{status:'pending'},409],[{dbError:'fee_statuses'},503],[{rowOwner:other},503],[{putFail:true},503],[{falseReceipt:true},503],[{listFail:true},503],[{max:true},429]] as const){
  const x=fixture(opts);const r=await x.invoke(uploadPath,'POST',png);assert.equal(r.status,code);assert.notEqual((await r.json()).success,true);
 }
});
test('conservative dedicated-bucket budget blocks writes without deleting evidence',async()=>{
 for(const opts of [{fullBudget:true},{truncatedBudget:true},{unknownBudget:true}]){
  const f=fixture(opts);assert.equal((await f.invoke(uploadPath,'POST',png)).status,429);assert.ok(!f.calls.some(c=>c.startsWith('put:')));
 }
});
test('only current reference for the exact student or verified reviewing admin returns original bytes',async()=>{
 for(const [bytes,mime] of [[png,'image/png'],[pdf,'application/pdf'],[jpeg,'image/jpeg'],[webp,'image/webp']] as const){
  const uploaded=fixture();assert.equal((await uploaded.invoke(uploadPath,'POST',bytes,mime)).status,200);
  for(const opts of [{role:'admin',uid:admin,status:'pending',currentProof:proof()},{role:'student',uid:owner,status:'paid',currentProof:proof()}]){
   const f=fixture(opts);for(const [k,v] of uploaded.objects)f.objects.set(k,v);
   const r=await f.invoke(proof());assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),mime);
   assert.match(r.headers.get('cache-control')||'',/private, no-store/);
   assert.match(r.headers.get('content-disposition')||'',/^attachment;/);
   assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);
   const d=await f.invoke(proof().replace('/view/','/dl/'));assert.equal(d.status,200);assert.deepEqual(Buffer.from(await d.arrayBuffer()),bytes);
  }
 }
 const upload=fixture();await upload.invoke(uploadPath,'POST',png);
 for(const [opts,status] of [[{uid:other,currentProof:proof()},404],[{role:'teacher',currentProof:proof()},403],[{role:'admin',uid:admin,status:'pending',currentProof:proof(owner,2)},404],[{role:'admin',uid:admin,status:'paid',currentProof:proof()},404],[{role:'admin',uid:admin,status:'pending',currentProof:proof(),dbError:'fee_statuses'},503]] as const){
  const f=fixture(opts);for(const[k,v]of upload.objects)f.objects.set(k,v);
  assert.equal((await f.invoke(proof())).status,status);assert.ok(!f.calls.some(c=>c.startsWith('get:')));
 }
 const corrupted=fixture({role:'admin',uid:admin,status:'pending',currentProof:proof()});
 const [key,obj]=Array.from(upload.objects.entries())[0];corrupted.objects.set(key,{...obj,customMetadata:{...obj.customMetadata,owner:other}});
 assert.equal((await corrupted.invoke(proof())).status,404);
});
test('UI only fetches canonical same-account receipts and legacy Express routes cannot expose proof',()=>{
 assert.ok(isPrivateReceiptUrlForStudent(proof(),owner));
 for(const url of ['https://example.invalid'+proof(),'//example.invalid'+proof(),proof()+'?token=anything',proof(other),proof()+'/','/api/fees/receipt/view/rcpt_123'])assert.ok(!isPrivateReceiptUrlForStudent(url,owner));
 const checkout=readFileSync('src/pages/student/StudentCheckoutPage.tsx','utf8'),viewer=readFileSync('src/components/admin/ReceiptViewerModal.tsx','utf8'),card=readFileSync('src/components/admin/fees/AdminPendingCard.tsx','utf8');
 assert.match(checkout,/session.user.id!==studentId/);assert.match(checkout,/data.success!==true/);assert.match(checkout,/xhr.send\(file\)/);
 assert.match(viewer,/isPrivateReceiptUrlForStudent\(data.url,data.studentId\)/);assert.match(viewer,/URL.revokeObjectURL/);assert.match(viewer,/redirect:'error'/);assert.doesNotMatch(viewer,/src=\{data.url\}|href=\{data.url\}/);
 assert.doesNotMatch(card,/src=\{item.proof_url\}|href=\{item.proof_url/);
 const server=readFileSync('server.ts','utf8'),worker=readFileSync('src/worker.ts','utf8'),config=readFileSync('wrangler.toml','utf8');
 assert.match(server,/app.use\('\/api\/fees\/receipt'/);assert.doesNotMatch(server,/generateReceiptToken|verifyReceiptToken|RECEIPT_SIGN_SECRET/);
 assert.match(worker,/return handleFeeReceipt\(request,env\)/);assert.match(config,/binding = "RECEIPTS_BUCKET"\nbucket_name = "scholario-private-fee-receipts"/);
});
