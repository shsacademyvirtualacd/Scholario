import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled=await build({entryPoints:['src/storeApi.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {storeApi}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const originalFetch=globalThis.fetch;
const ref='a'.repeat(64), created='2026-12-26T12:00:00Z', sku='urdu-grammar-composition-2027';
const base='private-bookstore/v1/', orderKey=base+'orders/'+ref, markerKey=base+'owned/buyer/'+sku;
let role='admin', id='staff';
globalThis.fetch=async (url)=>{
 if(url.includes('/auth/v1/user'))return Response.json({id});
 if(url.includes('/profiles?'))return Response.json([{role}]);
 if(url.includes('/fee_statuses?')||url.includes('/roster?'))return Response.json([]);
 throw Error('unexpected '+url);
};
function fixture(){
 let meta={ref,created,sku,owner:'buyer',status:'pending',proofSize:'3',name:'Fixture'};
 let etag='old', marker=null, orderWrites=0, markerWrites=0, failMarker='throw';
 const bucket={
  async list(){return {objects:marker?[{key:markerKey}]:[]}},
  async head(k){if(k===orderKey)return {etag,customMetadata:{...meta}};if(k===markerKey)return marker?{}:null;return null},
  async get(k){if(k===orderKey)return {arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer,httpMetadata:{contentType:'image/png'},customMetadata:{...meta}};if(k===base+'files/'+sku+'.pdf')return {body:'%PDF-fixture'};return null},
  async put(k,v,opt){
   if(k===orderKey){assert.equal(opt.onlyIf.etagMatches,etag);orderWrites++;meta={...opt.customMetadata};etag='reviewed';return {}}
   if(k===markerKey){markerWrites++;assert.equal(opt.onlyIf.etagDoesNotMatch,'*');if(failMarker==='throw')throw Error('storage unavailable');if(failMarker==='null')return null;marker=v;return {}}
   throw Error('unexpected write '+k);
  }
 };
 const env={CHAT_ATTACHMENTS:bucket,SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};
 const request=(action='review',body={ref,created,status:'approved'})=>storeApi(new Request('https://scholario.me/api/store/'+action+'?book='+sku,{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json'},body:JSON.stringify(body)}),env);
 return {request, allow:()=>{failMarker=''}, setFail:(v)=>{failMarker=v}, snapshot:()=>({meta,marker,orderWrites,markerWrites})};
}
test('marker outage preserves recorded approval; exact retry restores access without rewriting receipt',async()=>{
 role='admin';id='staff';const f=fixture();let r=await f.request();assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'approved',entitlementPending:true});assert.equal(f.snapshot().orderWrites,1);assert.equal(f.snapshot().meta.status,'approved');assert.equal(f.snapshot().marker,null);
 f.allow();r=await f.request();assert.deepEqual(await r.json(),{status:'approved',entitlementPending:false});assert.equal(f.snapshot().marker,ref);assert.equal(f.snapshot().orderWrites,1);
 const saved=f.snapshot();r=await f.request();assert.equal(r.status,200);assert.equal(f.snapshot().markerWrites,saved.markerWrites);
 role='student';id='buyer';assert.equal((await f.request('download',{})).status,200);role='admin';id='staff';
});
test('null marker write is not falsely confirmed; wrong version/opposite decision rejected',async()=>{
 const f=fixture();f.setFail('null');let r=await f.request();assert.deepEqual(await r.json(),{status:'approved',entitlementPending:true});
 assert.equal((await f.request('review',{ref,created:'stale',status:'approved'})).status,409);
 assert.equal((await f.request('review',{ref,created,status:'rejected'})).status,409);
 assert.equal(f.snapshot().orderWrites,1);f.allow();assert.equal((await f.request()).status,200);
});
test('same approved decision is not an authorization bypass; a rejected order cannot unlock',async()=>{
 const f=fixture();let r=await f.request('review',{ref,created,status:'rejected'});assert.deepEqual(await r.json(),{status:'rejected',entitlementPending:false});
 assert.equal((await f.request()).status,409);assert.equal(f.snapshot().markerWrites,0);
 role='student';id='buyer';assert.equal((await f.request()).status,403);assert.equal((await f.request('download',{ref})).status,403);role='admin';id='staff';
});
test.after(()=>{globalThis.fetch=originalFetch});
