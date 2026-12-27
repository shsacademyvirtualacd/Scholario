import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createChatInbox} from '../src/lib/chatInbox';
import {createPrivateChatFiles} from '../functions/_lib/privateChatFiles';
const uid=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uid(1),teacher=uid(2),other=uid(3),thread=uid(10),foreignThread=uid(11);
const msg=(id:number,t:string,sender:string,created:string,read:string|null=null)=>({id:uid(id),thread_id:t,sender_id:sender,sender_role:sender===owner?'student':'teacher',content:'synthetic',created_at:created,read_at:read});
const profile=(id:string,role:string)=>({id,role,full_name:'Fixture '+role,avatar_url:null,phone:null,created_at:'2026-12-26T00:00:00Z'});
const baseThread={id:thread,participant_one_id:owner,participant_two_id:teacher,participant_one_role:'student',participant_two_role:'teacher',created_at:'2026-12-26T00:00:00Z'};
const foreign={...baseThread,id:foreignThread,participant_one_id:uid(40),participant_two_id:other};
type Opts={wrongAuth?:boolean;threadError?:boolean;previewError?:boolean;countError?:boolean;readError?:boolean;readUnconfirmed?:boolean;injectForeign?:boolean;paginationDrift?:boolean;many?:boolean};
function fixture(opts:Opts={}){
 const calls:any[]=[];
 const threads=opts.many?Array.from({length:202},(_,i)=>({...baseThread,id:uid(1000+i)})):[baseThread,foreign];
 const messages=Array.from({length:450},(_,i)=>msg(2000+i,thread,i%2?teacher:owner,new Date(Date.parse('2026-12-26T00:00:00Z')+i*1000).toISOString()));
 messages.push(msg(9999,foreignThread,other,'2026-12-27T00:00:00Z'));
 const db={auth:{getUser:async()=>({data:{user:{id:opts.wrongAuth?other:owner}},error:null})},from(table:string){
  const filters:Record<string,any>={};let mode='select',fields='',optsSelect:any={},orders:any[]=[],lim:number|undefined,range:number[]|undefined,updates:any;
  const q:any={select(f:string,o:any={}){fields=f;optsSelect=o;return q},eq(k:string,v:any){filters[k]=v;return q},neq(k:string,v:any){filters.neq=[k,v];return q},is(k:string,v:any){filters[k]=v;return q},in(k:string,v:any){filters[k]=v;return q},or(v:string){filters.or=v;return q},order(k:string,o:any){orders.push([k,o]);return q},limit(v:number){lim=v;return q},range(a:number,b:number){range=[a,b];return q},update(v:any){mode='update';updates=v;return q},
   maybeSingle:async()=>{calls.push({table,filters,fields,mode});if(table==='chat_threads'){const row=threads.find(t=>t.id===filters.id&&(!filters.or||t.participant_one_id===owner||t.participant_two_id===owner));return{data:row||null,error:null};}throw Error('unexpected maybeSingle')},
   then(resolve:any,reject:any){return Promise.resolve().then(()=>{
    calls.push({table,filters,fields,mode,optsSelect,orders,lim,range});
    if(table==='chat_threads'){if(opts.threadError)return {error:{message:'failed'}};let data=threads.filter(t=>opts.injectForeign||t.participant_one_id===owner||t.participant_two_id===owner);let count=data.length+(opts.paginationDrift&&range?.[0]?1:0);if(range)data=data.slice(range[0],range[1]+1);return {data,count};}
    if(table==='profiles')return {data:[profile(teacher,'teacher'),profile(other,'teacher')].filter(x=>filters.id.includes(x.id))};
    if(table==='teachers'||table==='class_offerings')return{data:[]};
    if(table==='chat_messages'){
      const data=messages.filter(m=>(typeof filters.thread_id==='string'?m.thread_id===filters.thread_id:Array.isArray(filters.thread_id)?filters.thread_id.includes(m.thread_id):true)&&(!filters.neq||m.sender_id!==filters.neq[1])&&(!('read_at' in filters)||m.read_at===filters.read_at));
      if(mode==='update'){if(opts.readError)return {error:{message:'denied'}};if(!opts.readUnconfirmed)for(const m of data)m.read_at=updates.read_at;return {error:null};}
      if(optsSelect.head)return opts.countError?{error:{message:'failed'}}:{count:data.length};
      if(opts.previewError&&lim===1)return {error:{message:'failed'}};
      if(orders[0]?.[1]?.ascending===false)data.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
      const count=data.length;return {count,data:range?data.slice(range[0],range[1]+1):lim?data.slice(0,lim):data};
    }
    throw Error(table);
   }).then(resolve,reject)}
  };return q;
 }};
 return {svc:createChatInbox(db),calls,messages};
}
test('only confirmed conversations; exact latest and unread for histories larger than global cap',async()=>{
 const f=fixture();const list=await f.svc.load(owner);assert.equal(list.length,1);assert.equal(list[0].latest_message?.id,uid(2449));assert.equal(list[0].unread_count,225);assert.equal(await f.svc.total(owner),225);
 assert.ok(f.calls.some(x=>x.table==='chat_messages'&&x.lim===1&&x.filters.thread_id===thread&&x.orders[0][1].ascending===false));assert.ok(f.calls.some(x=>x.table==='profiles'&&x.filters.id.length===1&&x.filters.id[0]===teacher));assert.ok(!f.calls.some(x=>x.table==='chat_messages'&&x.filters.thread_id===foreignThread));
 const m=await f.svc.messages(owner,thread);assert.equal(m.length,450);assert.equal(new Set(m.map(x=>x.id)).size,450);
 await assert.rejects(f.svc.messages(owner,foreignThread));
});
test('conversation pagination, owner mismatch and rejected count never become a false empty inbox',async()=>{
 assert.equal((await fixture({many:true}).svc.load(owner)).length,202);
 for(const opts of [{wrongAuth:true},{threadError:true},{previewError:true},{countError:true},{injectForeign:true},{many:true,paginationDrift:true}])await assert.rejects(fixture(opts).svc.load(owner));
 await assert.rejects(fixture({countError:true}).svc.total(owner));
});
test('mark read confirms remaining exact count; failed writes cannot report zero',async()=>{
 const f=fixture();assert.equal(await f.svc.read(owner,thread),0);assert.equal(await f.svc.total(owner),0);
 await assert.rejects(fixture({readError:true}).svc.read(owner,thread));
 assert.equal(await fixture({readUnconfirmed:true}).svc.read(owner,thread),225);
});
const key=thread+'/'+owner+'/1798337000000_photo.png';
const bytes=Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3]);
function files(opts:{badAuth?:boolean;foreign?:boolean;missingReference?:boolean;failedPut?:boolean;noBucket?:boolean;legacy?:boolean;legacyMismatch?:boolean}={}){
 const calls:string[]=[];const bucket={put:async(k:string,b:Uint8Array,options:any)=>{calls.push('put');assert.equal(options.onlyIf.etagDoesNotMatch,'*');return opts.failedPut?null:{key:k,size:b.byteLength}},get:async(k:string)=>{calls.push('get');return opts.legacy?null:{key:k,body:bytes,size:bytes.length,httpMetadata:{contentType:'image/png'},customMetadata:{senderId:owner,conversationId:thread,originalFilename:'photo.png'}};}};
 const legacy={get:async(k:string)=>{calls.push('legacy:get');return{key:k,body:bytes,size:bytes.length,httpMetadata:{contentType:'image/png'},customMetadata:{senderId:opts.legacyMismatch?other:owner,conversationId:thread}};}};
 const db={auth:{getUser:async()=>({data:{user:opts.badAuth?null:{id:owner}},error:opts.badAuth?{message:'bad'}:null})},from(t:string){const q:any={select(){return q},eq(){return q},maybeSingle:async()=>({data:opts.foreign?foreign:baseThread,error:null}),limit:async()=>({data:opts.missingReference?[]:[{id:uid(90),sender_id:owner,thread_id:thread,attachment_key:key}],error:null})};return q;}};
 const service=createPrivateChatFiles(()=>({supabase:db,token:'synthetic-not-real'}));
 const env={CHAT_ATTACHMENTS:opts.noBucket?undefined:bucket,NOTES_BUCKET:legacy} as any;
 const upload=async(name='photo.png',data=bytes)=>{const form=new FormData();form.append('conversation_id',thread);form.append('file',new Blob([data],{type:'image/png'}),name);return service.upload(new Request('https://example.invalid/api/chat/upload',{method:'POST',body:form}),env)};
 const download=async(requested=key)=>service.download(new Request('https://example.invalid/api/chat/attachment/'+requested),env,requested);
 return {calls,upload,download};
}
test('chat upload verifies identity and membership before private storage; rejects fake type or unconfirmed write',async()=>{
 const f=files();const good=await f.upload();assert.equal(good.status,200);assert.ok((await good.json()).key.startsWith(thread+'/'+owner+'/'));
 for(const [opts,status] of [[{badAuth:true},401],[{foreign:true},403],[{failedPut:true},503],[{noBucket:true},503]] as const){const x=files(opts);assert.equal((await x.upload()).status,status); if(!('failedPut'in opts))assert.ok(!x.calls.includes('put'))}
 assert.equal((await f.upload('photo.png',Uint8Array.of(60,104,116,109,108))).status,415);
 assert.equal((await f.upload('image.svg')).status,415);
});
test('chat download requires exact persisted reference and membership; legacy metadata cannot authorize shared notes',async()=>{
 const f=files();const res=await f.download();assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'private, no-store');assert.equal(res.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(new Uint8Array(await res.arrayBuffer()),bytes);
 for(const [opts,status] of [[{badAuth:true},401],[{foreign:true},403],[{missingReference:true},404],[{noBucket:true},503]] as const){const x=files(opts);assert.equal((await x.download()).status,status);assert.equal(x.calls.length,0);}
 assert.equal((await f.download('notes/private-file')).status,404);
 assert.equal((await files({legacy:true,legacyMismatch:true}).download()).status,404);
 assert.equal((await files({legacy:true}).download()).status,200);
});
test('chat view account isolation and legacy file routes fail closed',()=>{
 const page=readFileSync('src/components/chat/ChatView.tsx','utf8');assert.ok(page.includes("ChatViewAccount key={owner+':'+props.role}"));assert.match(page,/threadGeneration/);assert.match(page,/attachmentThreadRef\.current!==activeThreadId/);assert.match(page,/Messages unavailable\. Retry/);
 const server=readFileSync('server.ts','utf8');assert.match(server,/Legacy chat deletion is unavailable/);assert.match(server,/Private chat upload is unavailable in this environment/);
 const auth=readFileSync('functions/_lib/privateChatFiles.ts','utf8');assert.doesNotMatch(auth,/X-Supabase-Url|decodeJwtPayload|atob\(/);assert.match(auth,/auth\.getUser\(auth\.token\)/);
});
test('focused preview only reads one authorized thread and exact count',async()=>{
 const f=fixture();const result=await f.svc.threadPreview(owner,thread);
 assert.equal(result.latest_message?.id,uid(2449));assert.equal(result.unread_count,225);
 assert.ok(!f.calls.some(c=>c.table==='profiles'));await assert.rejects(f.svc.threadPreview(owner,foreignThread));
});
test('no fabricated directory identities or unverified deletion receipts remain',()=>{
 const service=readFileSync('src/lib/chatService.ts','utf8');
 const directory=service.slice(service.indexOf('export async function getStudentChatContacts'),service.indexOf('export async function getPrimaryAdminProfile'));
 assert.doesNotMatch(directory,/00000000-0000-0000-0000-000000000001|localStorage|\.select\('\*'\)/);assert.match(directory,/linkedTeacherIds/);
 const deleteFlow=service.slice(service.indexOf('export async function deleteChatMessage'),service.indexOf('export async function markChatThreadMessagesAsRead'));
 assert.match(deleteFlow,/message\.data\.sender_id!==owner/);assert.match(deleteFlow,/result\.data\?\.id!==messageId/);
 assert.doesNotMatch(deleteFlow,/\.from\('messages'\)|x-user-id|channel\.send/);
});
