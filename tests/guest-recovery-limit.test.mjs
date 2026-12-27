import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import {readFile} from 'node:fs/promises';
const out=await build({stdin:{contents:"export {storeApi} from './src/storeApi.ts'; export * from './src/components/store/bookletPolicy.ts'",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const {storeApi,GUEST_RECOVERY_DOWNLOAD_LIMIT:limit,ENGLISH_GRAMMAR_SKU:sku,URDU_GRAMMAR_SKU:urdu}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const prefix='private-bookstore/v1/';
const ref='a'.repeat(64), secret='b'.repeat(64), ref2='c'.repeat(64);
const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))).toString('hex');
const payload=new Uint8Array([37,80,68,70,45,49,46,55]);
const markerKey=id=>prefix+'guest-downloads/'+id;
function fixture() {
  const objects=new Map(), attempts=[];
  const orders=new Map([[ref,{owner:'',digest,status:'approved',sku}],[ref2,{owner:'',digest,status:'approved',sku:urdu}]]);
  let failure=false,missing=false,seq=0;
  const bucket={
    async head(key){
      if(key.startsWith(prefix+'orders/')) {
        const m=orders.get(key.slice((prefix+'orders/').length));
        return m?{customMetadata:{...m}}:null;
      }
      if(key===prefix+'owned/fixture-user/'+sku) return {customMetadata:{}};
      return null;
    },
    async get(key){
      if(key.startsWith(prefix+'files/')) return missing?null:{body:payload};
      if(key.startsWith(prefix+'guest-downloads/')) {
        if(failure)throw Error('storage unavailable');
        const row=objects.get(key);
        return row?{etag:row.etag,json:async()=>JSON.parse(row.raw)}:null;
      }
      return null;
    },
    async put(key,raw,options){
      attempts.push(key);
      assert.ok(key.startsWith(prefix+'guest-downloads/'),'download must not write orders or payments');
      const old=objects.get(key);
      // Real R2 CAS compares the latest ETag, not an earlier read.
      if(options.onlyIf.etagDoesNotMatch==='*' && old)return null;
      if(options.onlyIf.etagMatches && (!old||old.etag!==options.onlyIf.etagMatches))return null;
      assert.ok(options.onlyIf.etagDoesNotMatch==='*'||options.onlyIf.etagMatches);
      const next={raw,etag:String(++seq)};objects.set(key,next);return next;
    }
  };
  const env={CHAT_ATTACHMENTS:bucket,SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};
  const request=(action='download',body={ref,secret},book=sku,signed=false)=>storeApi(new Request('https://scholario.me/api/store/'+action+'?book='+book,{method:'POST',headers:{'Content-Type':'application/json',...(signed?{Authorization:'Bearer synthetic'}:{})},body:JSON.stringify(body)}),env);
  return {request,objects,orders,attempts,setFailure:v=>failure=v,setMissing:v=>missing=v,used:id=>Number(objects.get(markerKey(id))?.raw||0)};
}
test('five successful guest downloads; sixth denied; status checks never consume a slot',async()=>{
  const f=fixture();assert.equal(limit,5);
  for(let i=0;i<10;i++){assert.equal((await f.request('status')).status,200);}
  assert.equal(f.used(ref),0);
  for(let i=1;i<=5;i++){
    const response=await f.request();assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.deepEqual(new Uint8Array(await response.arrayBuffer()),payload);assert.equal(f.used(ref),i);
  }
  const sixth=await f.request();assert.equal(sixth.status,403);assert.match((await sixth.json()).error,/5-download limit/);
  assert.equal(f.used(ref),5);assert.equal((await f.request('status')).status,200);
  assert.equal((await f.request('download',{ref:ref2,secret},urdu)).status,200);assert.equal(f.used(ref2),1);
});
test('concurrent requests across devices cannot exceed five issued PDF responses',async()=>{
  const f=fixture();
  const responses=await Promise.all(Array.from({length:16},()=>f.request()));
  assert.equal(responses.filter(r=>r.status===200).length,5);
  assert.equal(responses.filter(r=>r.status===403).length,11);
  assert.equal(f.used(ref),5);
});
test('wrong or pending codes, wrong book, and missing file never consume downloads',async()=>{
  const f=fixture();
  assert.equal((await f.request('download',{ref,secret:'d'.repeat(64)})).status,403);
  assert.equal((await f.request('download',{ref,secret},urdu)).status,403);
  f.orders.get(ref).status='pending';assert.equal((await f.request()).status,403);f.orders.get(ref).status='rejected';assert.equal((await f.request()).status,403);
  f.orders.get(ref).status='approved';f.setMissing(true);assert.equal((await f.request()).status,404);
  assert.equal(f.attempts.length,0);assert.equal(f.used(ref),0);
});
test('uncertain or corrupt counter fails closed without serving PDF',async()=>{
  const f=fixture();
  f.setFailure(true);assert.equal((await f.request()).status,503);assert.equal(f.used(ref),0);
  f.setFailure(false);f.objects.set(markerKey(ref),{etag:'broken',raw:'"bad"'});
  assert.equal((await f.request()).status,503);assert.equal(f.attempts.length,0);
});
test('signed-in order owner and administrator do not consume guest counter',async()=>{
  const f=fixture();const originalFetch=globalThis.fetch;let role='student';
  globalThis.fetch=async input=>{
    const url=String(input);
    if(url.includes('/auth/v1/user'))return Response.json({id:'fixture-user'});
    if(url.includes('/profiles?'))return Response.json([{role}]);
    if(url.includes('/fee_statuses?')||url.includes('/roster?')||url.includes('/class_offerings?')||url.includes('/classes?'))return Response.json([]);
    throw Error('unexpected fetch '+url);
  };
  try{
    for(let i=0;i<7;i++)assert.equal((await f.request('download',{},sku,true)).status,200);
    role='admin';for(let i=0;i<7;i++)assert.equal((await f.request('download',{},sku,true)).status,200);
    assert.equal(f.attempts.length,0);
  }finally{globalThis.fetch=originalFetch;}
});
test('guest limit is visible before payment and in My orders',async()=>{
  const page=await readFile('src/components/store/StorePage.tsx','utf8');
  assert.match(page,/Guest recovery codes permit \$\{GUEST_RECOVERY_DOWNLOAD_LIMIT\} PDF downloads/);
  assert.match(page,/Each code allows \$\{GUEST_RECOVERY_DOWNLOAD_LIMIT\} PDF downloads after approval; order-status checks do not count/);
});
