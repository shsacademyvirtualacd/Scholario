import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
const out=await build({stdin:{contents:"export {storeApi} from './src/storeApi.ts'; export * from './src/components/store/bookletPolicy.ts'",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const {storeApi, ENGLISH_LITERATURE_SKU:sku, tuitionIncludes, bookletGrades, bookletGradeLabel, PDF_PRICE, physicalPrice, physicalPriceLabel, bookletDownloadName}=mod;
const prefix='private-bookstore/v1/';
const paidStudent='synthetic-paid';
let role='student',grade=9,owned=false;
const originalFetch=globalThis.fetch;
const payload=new Uint8Array([37,80,68,70,45,49,46,55]);
const bucket={
 async list(){return {objects:[]}},
 async head(key){return key===prefix+'files/'+sku+'.pdf'||key===prefix+'files/urdu.pdf'||(owned&&key===prefix+'owned/'+paidStudent+'/'+sku)?{customMetadata:{}}:null},
 async get(key){return key.startsWith(prefix+'files/')?{body:payload}:null},
};
const env={CHAT_ATTACHMENTS:bucket,SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};
globalThis.fetch=async input=>{
 const url=String(input);
 if(url.includes('/auth/v1/user'))return Response.json({id:paidStudent});
 if(url.includes('/profiles?'))return Response.json([{role,class_id:'12345678-1234-1234-1234-123456789012'}]);
 if(url.includes('/fee_statuses?'))return Response.json([{status:'paid'}]);
 if(url.includes('/roster?'))return Response.json([{suspended:false,fee_suspended:false,class_ids:['12345678-1234-1234-1234-123456789012']}]);
 if(url.includes('/class_offerings?'))return Response.json([]);
 if(url.includes('/classes?'))return Response.json([{grade}]);
 throw Error('unexpected request: '+url);
};
const request=(action,book=sku,signed=true,body={})=>storeApi(new Request('https://scholario.me/api/store/'+action+'?book='+book,{method:'POST',headers:{...(signed?{Authorization:'Bearer synthetic'}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('separate purchase: no grade receives premium booklet, grade 10 filter, physical including delivery, names and prices',()=>{
 assert.deepEqual(bookletGrades(sku),[10]);assert.equal(bookletGradeLabel(sku),'Grade 10');assert.equal(PDF_PRICE,999);assert.deepEqual(bookletGrades('english-grammar-composition-2027'),[9,10]);assert.equal(physicalPrice(sku),1099);assert.match(physicalPriceLabel(sku),/1,099 including delivery/);
 assert.equal(physicalPrice('urdu'),3499);assert.equal(physicalPrice('urdu-grammar-composition-2027'),1099);assert.match(bookletDownloadName(sku),/Class 10 English Literature/);
 assert.equal(tuitionIncludes(sku,[9,10,11,12]),false);assert.equal(tuitionIncludes('urdu-grammar-composition-2027',[9,10]),false);assert.equal(tuitionIncludes('urdu',[9]),true);assert.equal(tuitionIncludes('g10-urdu',[10]),true);
});
test('actual Worker refuses unauthorized guest and paid tuition students in both grades; normal booklet unaffected',async()=>{
 owned=false;role='student';assert.equal((await request('download',sku,false)).status,403);
 for(grade of [9,10,11,12])assert.equal((await request('download')).status,403);
 grade=9;assert.equal((await request('download','urdu')).status,200);
 const order=await request('order');assert.equal(order.status,400);assert.match((await order.json()).error,/receipt under 3 MB/); // reaches normal paid checkout, not "included"
});
test('purchase entitlement permits exact original download; admin inspection not tuition access',async()=>{
 owned=true;role='student';const res=await request('download');assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'private, no-store');assert.match(res.headers.get('content-disposition'),/Muhammad Sohaib Ulfat\.pdf/);assert.deepEqual(new Uint8Array(await res.arrayBuffer()),payload);
 owned=false;role='admin';assert.equal((await request('download')).status,200);
 role='student';
});
test('store page applies shared inclusion policy to both list and actions',async()=>{
 const catalog=await readFile('src/components/store/catalog.ts','utf8');assert.match(catalog,/sku: ENGLISH_LITERATURE_SKU, name: 'English Literature Notes', pages: 100/);assert.match(catalog,/Grade 10 · English Literature Notes/);const page=await readFile('src/components/store/StorePage.tsx','utf8');assert.match(page,/books\.filter\(b => tuitionIncludes\(b.sku, access\?\.grades\)/);assert.match(page,/tuitionIncludes\(b.sku, access\?\.grades\) \|\|/);assert.match(page,/physicalPriceLabel\(b.sku\)/);
});
test.after(()=>{globalThis.fetch=originalFetch});

