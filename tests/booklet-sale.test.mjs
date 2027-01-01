import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
const out=await build({stdin:{contents:"export {storeApi} from './src/storeApi.ts'; export * from './src/components/store/bookletPolicy.ts'; export {books} from './src/components/store/catalog.ts';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.url':JSON.stringify('https://fixture.invalid/catalog.ts')}});
const {storeApi,books,ACADEMY_BOOKLET_SKUS,saleEligible,bookletQuote,pdfPrice,physicalPrice,physicalListPrice,verifiedBookletQuote,recordedBookletAmount,isPremiumBooklet}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const prefix='private-bookstore/v1/';
const secret='b'.repeat(64);
test('all 33 booklets receive 10% off and original creator prices are preserved',()=>{
 assert.equal(books.length,33);assert.equal(new Set(ACADEMY_BOOKLET_SKUS).size,30);
 assert.equal(books.filter(b=>saleEligible(b.sku)).length,33);assert.equal(books.filter(b=>isPremiumBooklet(b.sku)).length,3);
 for(const b of books){
  const owned=!isPremiumBooklet(b.sku);
  assert.equal(saleEligible(b.sku),true);
  assert.deepEqual(bookletQuote(b.sku),{pdf:899,physical:owned?3599:989,originalPdf:999,originalPhysical:owned?3999:1099,discountPercent:10});
  assert.equal(pdfPrice(b.sku),899);assert.equal(physicalPrice(b.sku),owned?3599:989);
  assert.equal(physicalListPrice(b.sku),owned?3999:1099);
  assert.equal(verifiedBookletQuote(b.sku,bookletQuote(b.sku)),true);
  assert.equal(verifiedBookletQuote(b.sku,{...bookletQuote(b.sku),pdf:1}),false);
 }
 assert.equal(saleEligible('new-unverified-book'),false);
 assert.equal(verifiedBookletQuote('physics',undefined),false);
 assert.equal(recordedBookletAmount('999'),999);assert.equal(recordedBookletAmount('899'),899);assert.equal(recordedBookletAmount('1'),null);
});
function fixture(){
 const storage=new Map();let seq=0,orderWrites=0,markerWrites=0;
 for(const b of books) storage.set(prefix+'files/'+b.sku+'.pdf',{etag:'file',bytes:new Uint8Array([37,80,68,70,45]),customMetadata:{}});
 const bucket={
  async list({prefix:p,include}){return {objects:[...storage].filter(([k])=>k.startsWith(p)).map(([key,row])=>({key,customMetadata:include?row.customMetadata:undefined})),truncated:false}},
  async head(k){const item=storage.get(k);return item?{etag:item.etag,customMetadata:item.customMetadata}:null},
  async get(k){const item=storage.get(k);return item?{...item,body:item.bytes,arrayBuffer:async()=>item.bytes.buffer.slice(item.bytes.byteOffset,item.bytes.byteOffset+item.bytes.byteLength),json:async()=>JSON.parse(item.raw)}:null},
  async put(k,value,o={}){
   const old=storage.get(k);if(o.onlyIf?.etagMatches&&o.onlyIf.etagMatches!==old?.etag)return null;if(o.onlyIf?.etagDoesNotMatch==='*'&&old)return null;
   if(k.startsWith(prefix+'orders/'))orderWrites++;if(k.startsWith(prefix+'owned/'))markerWrites++;
   const bytes=typeof value==='string'?new TextEncoder().encode(value):new Uint8Array(value);
   storage.set(k,{etag:'etag-'+(++seq),bytes,raw:typeof value==='string'?value:JSON.stringify(value),customMetadata:o.customMetadata,httpMetadata:o.httpMetadata});return {};
  }
 };
 const env={CHAT_ATTACHMENTS:bucket,SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};
 const req=(action,book='',body={},signed=false)=>storeApi(new Request('https://scholario.me/api/store/'+action+(book?'?book='+book:''),{method:'POST',headers:{'content-type':'application/json',...(signed?{Authorization:'Bearer fixture'}:{})},body:JSON.stringify(body)}),env);
 const order=(sku,tx,amount)=>{const data=new FormData();for(const [k,v]of Object.entries({wallet:'easypaisa',tx,name:'Fixture User',phone:'03001234567',secret}))data.set(k,v);if(amount!==undefined)data.set('quotedAmount',String(amount));const bytes=new Uint8Array(160);bytes.set([37,80,68,70,45]);data.set('proof',new Blob([bytes],{type:'application/pdf'}),'fixture.pdf');
 return storeApi(new Request('https://scholario.me/api/store/order?book='+sku,{method:'POST',headers:{'content-length':'1200','CF-Connecting-IP':'fixture-'+tx},body:data}),env)};
 return {storage,env,order,req,writes:()=>({orderWrites,markerWrites})}
}
test('live catalog contract supplies current authoritative price for every title',async()=>{
 const f=fixture();
 const r=await storeApi(new Request('https://scholario.me/api/store/catalog'),f.env);
 const catalog=await r.json();
 assert.equal(r.status,200);assert.equal(catalog.available.length,33);assert.equal(Object.keys(catalog.prices).length,33);
 for(const sku of catalog.available)assert.deepEqual(catalog.prices[sku],bookletQuote(sku));
});
test('all 33 guest checkout orders record exact server-computed prices; forged quote refused',async()=>{
 const f=fixture();
 for(const [i,b]of books.entries()){
  const r=await f.order(b.sku,'SALE'+String(i).padStart(4,'0'),pdfPrice(b.sku));assert.equal(r.status,200,b.sku);
  const v=await r.json();assert.equal(v.amount,pdfPrice(b.sku),b.sku);assert.equal(f.storage.get(prefix+'orders/'+v.ref).customMetadata.amount,String(pdfPrice(b.sku)));
  const status=await f.req('status','',{ref:v.ref,secret});assert.equal((await status.json()).amount,pdfPrice(b.sku));
 }
 const before=f.writes().orderWrites;
 const tamper=await f.order('physics','FORGED001',1);assert.equal(tamper.status,409);assert.equal(f.writes().orderWrites,before);
 const forged=await f.order('english-grammar-composition-2027','FORGED002',999);assert.equal(forged.status,409);assert.equal(f.writes().orderWrites,before);
 // Old clients without a quote still receive the authoritative current price.
 const legacy=await f.order('physics','LEGACY01');assert.equal((await legacy.json()).amount,899);
});
test('legacy pending academy and creator orders keep frozen PKR 999 and retries never reprice',async()=>{
 const f=fixture();for(const [i,sku] of ['physics','english-grammar-composition-2027'].entries()){
 const tx='LEGACY0'+(i+2),first=await (await f.order(sku,tx,899)).json(),key=prefix+'orders/'+first.ref;
 f.storage.get(key).customMetadata.amount='999';const before=f.writes().orderWrites;
 const again=await f.order(sku,tx,899);assert.equal(again.status,200);assert.equal((await again.json()).amount,999);assert.equal(f.writes().orderWrites,before);
 const status=await f.req('status','',{ref:first.ref,secret});assert.equal((await status.json()).amount,999);
 }
});
test('discounted admin approval requires confirmation of exact recorded amount, legacy still valid',async()=>{
 const f=fixture();
 const a=await (await f.order('physics','APPROVE001',899)).json();
 const b=await (await f.order('english-grammar-composition-2027','APPROVE002',899)).json();
 const c=await (await f.order('g10-english-literature-2027','APPROVE003',899)).json();
 // Simulate a real third-party order created before this expanded sale.
 f.storage.get(prefix+'orders/'+c.ref).customMetadata.amount='999';
 const original=globalThis.fetch;
 globalThis.fetch=async u=>String(u).includes('/auth/v1/user')?Response.json({id:'admin-fixture'}):String(u).includes('/profiles?')?Response.json([{role:'admin'}]):Promise.reject(Error('unexpected'));
 try{
  for(const amount of [undefined,1,999]){
   const meta=f.storage.get(prefix+'orders/'+a.ref).customMetadata;const r=await f.req('review','',{ref:a.ref,status:'approved',created:meta.created,confirmedAmount:amount},true);assert.equal(r.status,409);assert.equal(f.storage.get(prefix+'orders/'+a.ref).customMetadata.status,'pending');
  }
  for(const [order,amount]of [[a,899],[b,899],[c,999]]){
   const meta=f.storage.get(prefix+'orders/'+order.ref).customMetadata;
   const r=await f.req('review','',{ref:order.ref,status:'approved',created:meta.created,confirmedAmount:amount},true);assert.equal(r.status,200);assert.equal(f.storage.get(prefix+'orders/'+order.ref).customMetadata.amount,String(amount));assert.equal(f.storage.get(prefix+'orders/'+order.ref).customMetadata.status,'approved');
  }
 }finally{globalThis.fetch=original;}
});
test('store displays offer, verifies price before purchase, and review uses recorded amount',()=>{
 const page=readFileSync('src/components/store/StorePage.tsx','utf8'),preview=readFileSync('src/components/store/StorePreview.tsx','utf8');
 assert.match(page,/verifiedBookletQuote\(b.sku, access\?\.prices\?\.\[b.sku\]\)/);
 assert.match(page,/data.set\('quotedAmount', String\(price\)\)/);
 assert.match(page,/confirmedAmount: orderAmount/);
 assert.match(page,/recordedPriceLabel\(o.amount\)/);
 assert.match(page,/recordedPriceLabel\(c.amount\)/);
 assert.match(preview,/On all booklets, including independently published creator titles/);
 assert.match(preview,/physicalPrice\(ENGLISH_GRAMMAR_SKU\)/);
 assert.match(page,/<BookletSaleOffer premiumOnly=\{premiumOnly\} \/>/);
 assert.match(page,/physicalPriceLabel\(b.sku\)/);assert.doesNotMatch(page,/Transfer PKR 999|Verified PKR 999/);
});
