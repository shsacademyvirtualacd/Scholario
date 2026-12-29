import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import {readFile} from 'node:fs/promises';
const bundled=await build({stdin:{contents:"export {storeApi} from './src/storeApi.ts'; export * from './src/components/store/bookletPolicy.ts'; export {books} from './src/components/store/catalog.ts'; export {storeFetch} from './src/components/store/storeTransport.ts'",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.url':JSON.stringify('https://fixture.invalid/catalog.ts')}});
const {storeApi,books,tuitionIncludes,physicalPrice,isPremiumBooklet,PDF_PRICE,storeFetch}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const prefix='private-bookstore/v1/';
const bytes=new Uint8Array([37,80,68,70,45,49,46,55]);
test('33 real titles, no tuition entitlements, owner pricing separate from Muhammad Sohaib Ulfat titles',()=>{
 assert.equal(books.length,33);assert.equal(new Set(books.map(b=>b.sku)).size,33);assert.equal(PDF_PRICE,999);
 for(const b of books){assert.equal(tuitionIncludes(b.sku,[9,10,11,12]),false);assert.equal(physicalPrice(b.sku),isPremiumBooklet(b.sku)?1099:3999);}
 for(const grade of [9,10,11])assert.equal(books.find(b=>b.sku==='g'+grade+'-toppers-study-notes-2027')?.pages,18);
});
test('every catalog item refuses anonymous and tuition-only downloads, verified ownership works without academic queries',async()=>{
 let ownerSku='',role='student', ownReads=0,requests=[];
 const prior=globalThis.fetch;
 globalThis.fetch=async input=>{const u=String(input);requests.push(u);if(u.includes('/auth/v1/user'))return Response.json({id:'student-fixture'});if(u.includes('/profiles?'))return Response.json([{role}]);throw Error('Unnecessary academic lookup');};
 const bucket={async list({prefix:p}){return {objects:p.startsWith(prefix+'owned/')&&ownerSku?[{key:prefix+'owned/student-fixture/'+ownerSku}]:[]};},async head(key){if(key.startsWith(prefix+'files/'))return {};if(key===prefix+'owned/student-fixture/'+ownerSku&&ownerSku)return {};return null;},async get(key){if(key.startsWith(prefix+'files/')){ownReads++;return {body:bytes};}return null;}};
 const env={CHAT_ATTACHMENTS:bucket,SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'fixture'};
 const req=(action,sku='',signed=true)=>storeApi(new Request('https://fixture.invalid/api/store/'+action+'?book='+sku,{method:'POST',headers:{...(signed?{Authorization:'Bearer fixture'}:{}),'Content-Type':'application/json'},body:'{}'}),env);
 try {
 for(const b of books){assert.equal((await req('download',b.sku,false)).status,403);assert.equal((await req('download',b.sku,true)).status,403);const order=await req('order',b.sku);assert.match((await order.json()).error,/receipt under 3 MB/);}
 assert.equal(ownReads,0);let access=await (await req('access')).json();assert.deepEqual(access,{included:false,grades:[],admin:false,purchases:[]});
 ownerSku='g9-toppers-study-notes-2027';access=await (await req('access')).json();assert.deepEqual(access.purchases,[ownerSku]);assert.equal((await req('download',ownerSku)).status,200);assert.equal((await req('download','g10-english')).status,403);
 role='admin';assert.equal((await req('download','g10-english')).status,200);
 assert.ok(requests.every(u=>u.includes('/auth/v1/user')||u.includes('/profiles?')));assert.equal(ownReads,2);
 } finally {globalThis.fetch=prior;}
});
test('only read requests retry transient connection failure; writes and downloads never retry',async()=>{
 for(const path of ['catalog','access','mine','status','download?book=x','order?book=x','review']){
  let calls=0;const fetcher=async()=>{calls++;if(calls===1)throw new TypeError('Failed to fetch');return new Response('{}');};
  const result=storeFetch(path,{},fetcher,async()=>{});
  if(['catalog','access','mine','status'].includes(path)){assert.equal((await result).status,200);assert.equal(calls,2);}else{await assert.rejects(result,/connection interrupted/);assert.equal(calls,1);}
 }
 let calls=0;const response=await storeFetch('access',{},async()=>{calls++;return new Response('{}',{status:401});},async()=>{});assert.equal(response.status,401);assert.equal(calls,1);
});
test('former public guides no longer have public download links; purchased view uses verified orders',async()=>{
 const preview=await readFile('src/components/store/StorePreview.tsx','utf8'); const page=await readFile('src/components/store/StorePage.tsx','utf8');
 assert.doesNotMatch(preview,/Grade_\$\{grade\}_Notes_Mobile|Download free PDF|FreeNotes/);
 assert.doesNotMatch(page,/FreeNotes|tuitionIncludes|PDF included/);
 assert.match(page,/My purchased PDFs/);assert.match(page,/Could not verify purchases. Retry above/);
});
