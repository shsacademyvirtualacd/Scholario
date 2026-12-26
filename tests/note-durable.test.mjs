import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';

const id='fixture-note';
let queryCalls=[], storageCalls=[], denied=false, receipt, rejectQuery=false, requests=[];
globalThis.__noteServerAuth={ token:'fixture-admin', supabase:{
  auth:{getUser:async()=>denied?{data:{user:null},error:{message:'denied'}}:{data:{user:{id:'fixture-admin'}},error:null}},
  from(table){queryCalls.push(['from',table]);let q={
    delete(){queryCalls.push(['delete']);return q;},eq(...x){queryCalls.push(['eq',...x]);return q;},select(...x){queryCalls.push(['select',...x]);return q;},
    async maybeSingle(){if(rejectQuery)throw Error('offline');return receipt;}
  };return q;}
}};
globalThis.__noteClientDb={auth:{getSession:async()=>({data:{session:{access_token:'fixture-admin'}}})}};
const fixture={name:'note-fixture',setup(b){
  b.onResolve({filter:/supabaseAuth$/},()=>({path:'server',namespace:'fixture'}));
  b.onResolve({filter:/^\.\/supabase$/},()=>({path:'client',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='server'?'export const getAuthenticatedSupabaseClient=()=>globalThis.__noteServerAuth;':'export const supabase=globalThis.__noteClientDb; export const isSupabaseConfigured=true;export const supabaseUrl="";export const supabaseAnonKey="";',loader:'js'}));
}};
async function bundled(path){const r=await build({entryPoints:[path],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent',plugins:[fixture]});return import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));}
const handler=await bundled('functions/api/notes/del/[noteId].ts');
const client=await bundled('src/lib/db.ts');
const files=await bundled('src/lib/noteDownloadName.ts');
function invoke(auth=true){return handler.onRequestDelete({request:new Request('https://fixture.invalid/api/notes/del/'+id,{method:'DELETE',headers:auth?{Authorization:'Bearer fixture-admin'}:{}}),env:{NOTES_BUCKET:{delete:async k=>storageCalls.push(k)}},params:{noteId:id}});}
const reset=(r)=>{receipt=r;queryCalls=[];storageCalls=[];denied=false;rejectQuery=false;};
test('missing and invalid bearer authentication cause no database or storage writes',async()=>{
 reset(null);assert.equal((await invoke(false)).status,401);denied=true;assert.equal((await invoke()).status,401);assert.deepEqual(queryCalls,[]);assert.deepEqual(storageCalls,[]);
});
test('rejected, null, wrong-row and failed deletion never remove bytes or report success',async()=>{
 for(const r of [{data:null,error:{message:'policy'}},{data:null,error:null},{data:{id:'other',file_path:'teacher_notes/shared.pdf'},error:null}]){
  reset(r);assert.equal((await invoke()).status,409);assert.deepEqual(storageCalls,[]);assert.deepEqual(queryCalls,[['from','notes'],['delete'],['eq','id',id],['select','id,file_path']]);
 }
 reset(null);rejectQuery=true;assert.equal((await invoke()).status,503);assert.deepEqual(storageCalls,[]);
});
test('exact deletion receipt removes only metadata, retains shared file and exposes cleanup state',async()=>{
 reset({data:{id,file_path:'teacher_notes/shared.pdf'},error:null});const res=await invoke();assert.equal(res.status,200);assert.deepEqual(await res.json(),{success:true,id,storageCleanupPending:true});assert.deepEqual(storageCalls,[]);
 reset({data:{id,file_path:null},error:null});assert.equal((await (await invoke()).json()).storageCleanupPending,false);
});
test('actual client requires a matching durable server receipt',async()=>{
 globalThis.fetch=async(url,init)=>{requests.push([url,init]);return new Response(JSON.stringify({success:true,id:'wrong',storageCleanupPending:true}),{status:200});};
 await assert.rejects(client.deleteNote(id),/not confirmed/);
 globalThis.fetch=async()=>new Response(JSON.stringify({success:true,id}),{status:200});
 await assert.rejects(client.deleteNote(id),/not confirmed/);
 globalThis.fetch=async()=>{reset({data:{id,file_path:'teacher_notes/file.png'},error:null});return invoke();};
 assert.deepEqual(await client.deleteNote(id),{storageCleanupPending:true});
 assert.equal(requests[0][0],'/api/notes/del/'+id);assert.equal(requests[0][1].headers.Authorization,'Bearer fixture-admin');
});
test('note filename preserves server-provided extensions and safe MIME/path fallbacks',()=>{
 const note={title:'Physics Notes.pdf',file_type:'image'};
 for(const ext of ['pdf','png','jpeg','docx','pptx','xlsx','txt']) assert.equal(files.noteDownloadName(note,'attachment; filename="Notes.'+ext+'"','application/octet-stream'),'Notes.'+ext);
 assert.equal(files.noteDownloadName(note,null,'image/png'),'Physics_Notes.png');
 assert.equal(files.noteDownloadName({title:'Lesson',file_path:'teacher_notes/lesson.docx'},null,'application/octet-stream'),'Lesson.docx');
 assert.equal(files.noteDownloadName({title:'Lesson'},'attachment; filename="../bad.pdf"','application/octet-stream'),'Lesson.bin');
});
