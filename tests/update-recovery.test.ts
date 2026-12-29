import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import worker from '../src/worker';
import { isChunkLoadError, recoverChunkOnce, canManuallyRecoverChunk } from '../src/utils/lazyWithRetry';

test('missing asset cannot return SPA HTML or immutable cache', async () => {
  const seen: string[] = [];
  const env = { ASSETS: { fetch: async (req: Request) => {
    const path = new URL(req.url).pathname; seen.push(path);
    return new Response('missing', {status:404,headers:{'cache-control':'public,max-age=31536000'}});
  } } } as any;
  const result = await worker.fetch(new Request('https://fixture.test/assets/missing.js'), env, {});
  assert.equal(result.status,404);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.match(result.headers.get('content-type')!, /text\/plain/);
  assert.deepEqual(seen,['/assets/missing.js']);
});

test('deep links and query parameters receive fresh shell from root', async () => {
  const seen:string[]=[];
  const env={ASSETS:{fetch:async(req:Request)=>{
    const path=new URL(req.url).pathname; seen.push(path);
    return path==='/' ? new Response('<html>App</html>',{headers:{'content-type':'text/html'}}) : new Response('missing',{status:404});
  }}} as any;
  for(const route of ['/student?__scholario_recovery=auto','/admin/tests','/teacher','/store']) {
    const result=await worker.fetch(new Request('https://fixture.test'+route),env,{});
    assert.equal(result.status,200);
    assert.equal(await result.text(),'<html>App</html>');
    assert.match(result.headers.get('cache-control')!,/no-store/);
  }
  assert.equal(seen.filter(x=>x==='/').length,4);
  assert.ok(!seen.includes('/index.html'));
});

test('valid JS remains JavaScript with original cache policy', async()=>{
  const response=new Response('export {};',{headers:{'content-type':'text/javascript','cache-control':'public,max-age=31536000,immutable'}});
  const result=await worker.fetch(new Request('https://fixture.test/assets/chunk.js'),{ASSETS:{fetch:async()=>response}} as any,{});
  assert.equal(result.status,200);
  assert.equal(result.headers.get('content-type'),'text/javascript');
  assert.match(result.headers.get('cache-control')!,/immutable/);
});

test('only actual chunk errors trigger recovery, one automatic and one manual maximum',async()=>{
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch')),false);
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/old.js')),true);
  assert.equal(isChunkLoadError(new Error('Loading CSS chunk failed')),true);
  const session=new Map<string,string>(); const local=new Map<string,string>([['auth-key','keep']]); const moves:string[]=[];
  let current=new URL('https://fixture.test/student?tab=tests#today');
  Object.assign(globalThis,{window:{location:{get pathname(){return current.pathname},get href(){return current.href}, replace:(url:string)=>{moves.push(url);current=new URL(url);}}},sessionStorage:{getItem:(k:string)=>session.get(k)??null,setItem:(k:string,v:string)=>session.set(k,v)},localStorage:{getItem:(k:string)=>local.get(k)??null,setItem:(k:string,v:string)=>local.set(k,v)}});
  assert.equal(await recoverChunkOnce(),true);
  assert.equal(await recoverChunkOnce(),false);
  assert.equal(current.searchParams.get('tab'),'tests');
  assert.equal(current.hash,'#today');
  assert.equal(current.searchParams.get('__scholario_recovery'),'auto');
  assert.equal(canManuallyRecoverChunk(),true);
  assert.equal(await recoverChunkOnce(true),true);
  assert.equal(await recoverChunkOnce(true),false);
  assert.equal(await recoverChunkOnce(),false);
  assert.equal(canManuallyRecoverChunk(),false);
  assert.equal(moves.length,2);
  assert.equal(local.get('auth-key'),'keep');
});

test('service worker rejects HTML for JS and refuses poisoned offline fallback',async()=>{
  let handler:any; let cacheWrites=0; let network:Response|Error=new Response('<html>stale</html>',{headers:{'content-type':'text/html'}}); let cached=new Response('<html>cached</html>',{headers:{'content-type':'text/html'}});
  vm.runInNewContext(readFileSync('public/sw.js','utf8'),{URL,Response,console,self:{location:{origin:'https://fixture.test'},addEventListener:(name:string,fn:any)=>{if(name==='fetch')handler=fn;}},fetch:async()=>{if(network instanceof Error)throw network;return network.clone();},caches:{open:async()=>({put:async()=>{cacheWrites++}}),match:async()=>cached.clone()}});
  const request=()=>{let out:Promise<Response>;handler({request:new Request('https://fixture.test/assets/chunk.js'),respondWith:(v:Promise<Response>)=>out=v});return out!;};
  assert.equal((await request()).status,404);
  assert.equal(cacheWrites,0);
  network=new Response('export {};',{headers:{'content-type':'text/javascript'}});
  assert.equal((await request()).status,200);
  assert.equal(cacheWrites,1);
  network=new Error('offline');
  assert.equal((await request()).type,'error');
  cached=new Response('export {};',{headers:{'content-type':'text/javascript'}});
  assert.equal((await request()).status,200);
});

test('asset configuration disables HTML fallback for missing scripts',()=>{
  const config=readFileSync('wrangler.toml','utf8');
  assert.match(config,/not_found_handling = "none"/);
  assert.match(config,/run_worker_first = \["\/api\/\*", "\/apk\/\*"\]/);
});
