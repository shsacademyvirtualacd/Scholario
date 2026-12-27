import test from 'node:test';
import assert from 'node:assert/strict';
import { getSageNoteContext } from '../functions/_lib/sageNoteContext';
import { validateSageTranscription,validateSageTts,boundedSageJson } from '../functions/_lib/sageVoiceInput';
import { onRequestPost as transcribe } from '../functions/api/sage/transcribe';
import { onRequestPost as tts } from '../functions/api/sage/tts';
import { onRequestPost as sync } from '../functions/api/knowledge-base/sync-notes';
import { SageAccessError } from '../functions/_lib/sageAccess';
import { readFileSync } from 'node:fs';
const A='20000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000002',N='30000000-0000-4000-8000-000000000001';
const note=(offering_id:string)=>({id:N,offering_id,title:'حرکت کی وضاحت Physics motion',chapter_name:'Kinematics',file_type:'pdf',offering:{class:{name:'9th'},subject:{name:'Physics'}}});
function fixture(role:'admin'|'student'|'teacher',rows=[note(A)],allow=true,error=false){
 const calls:any[]=[];
 const actor:any={id:N,role,fullName:'Fixture',db:{
  rpc:async(name:string,args:any)=>{calls.push(['rpc',name,args]);return error?{error:'unavailable'}:{data:name==='sch_student_section_allowed'?allow:[A]};},
  from:(table:string)=>{calls.push(['from',table]);const builder:any={select:(fields:string)=>{calls.push(['fields',fields]);return builder;},in:(field:string,ids:string[])=>{calls.push(['in',field,ids]);return builder;},order:(field:string)=>{calls.push(['order',field]);return builder;},limit:async(n:number)=>{calls.push(['limit',n]);return {data:rows};}};return builder;}
 }};
 return {actor,calls};
}
test('Sage voice and note sync reject anonymous requests before processing any body, model, DB or embedding',async()=>{
 for(const fn of [transcribe,tts,sync]){
  const response=await fn({request:new Request('https://scholario.me/api/sage/fixture',{method:'POST',body:'not JSON'}),env:{}} as any);
  assert.equal(response.status,401);assert.equal(response.headers.get('cache-control'),'private, no-store');
 }
});
test('voice inputs are bounded and typed; valid audio and TTS preserved',async()=>{
 assert.deepEqual(validateSageTranscription({audio_base64:'data:audio/webm;base64,YQ==',mime_type:'audio/webm;codecs=opus'}),{audio_base64:'YQ==',mime_type:'audio/webm'});
 assert.deepEqual(validateSageTts({text:' Hello ',voiceName:'Kore'}),{text:'Hello',voiceName:'Kore'});
 for(const body of [{audio_base64:'invalid_',mime_type:'audio/webm'},{audio_base64:'YQ==',mime_type:'image/png'},{audio_base64:'a'.repeat(15*1024*1024)}]) assert.throws(()=>validateSageTranscription(body),SageAccessError);
 assert.throws(()=>validateSageTts({text:'a'.repeat(3201)}),e=>e instanceof SageAccessError&&e.status===413);
 assert.throws(()=>validateSageTts({text:{nested:true}}),SageAccessError);
 await assert.rejects(boundedSageJson(new Request('https://example.test',{method:'POST',body:'123456789'}),4),e=>e instanceof SageAccessError&&e.status===413);
 assert.deepEqual(await boundedSageJson(new Request('https://example.test',{method:'POST',body:'{"text":"ok"}'}),100),{text:'ok'});
});
test('student catalogue verifies entitlement and specific enrollment and never returns a foreign offering',async()=>{
 const f=fixture('student');const out=await getSageNoteContext(f.actor,'Physics motion');assert.equal(out.length,1);assert.match(out[0].content_chunk,/Catalogue metadata only/);
 assert.deepEqual(f.calls[0],['rpc','sch_student_section_allowed',{section:'notes'}]);
 assert.deepEqual(f.calls[1],['rpc','my_enrolled_offering_ids',undefined]);
 assert.deepEqual(f.calls.find(c=>c[0]==='in'),['in','offering_id',[A]]);
 const denied=fixture('student',[note(A)],false);assert.deepEqual(await getSageNoteContext(denied.actor,'Physics'),[]);assert.equal(denied.calls.length,1);
 const foreign=fixture('student',[note(A),note(B)]);assert.deepEqual(await getSageNoteContext(foreign.actor,'Physics'),[]);
 const error=fixture('student',[note(A)],true,true);assert.deepEqual(await getSageNoteContext(error.actor,'Physics'),[]);
});
test('teacher catalogue scopes to assigned offerings, handles Urdu terms, and does not read irrelevant notes',async()=>{
 const f=fixture('teacher');assert.equal((await getSageNoteContext(f.actor,'حرکت')).length,1);assert.equal(f.calls[0][1],'my_teacher_offering_ids');assert.deepEqual(f.calls.find(c=>c[0]==='in'),['in','offering_id',[A]]);
 assert.equal((await getSageNoteContext(f.actor,'unrelated')).length,0);
 const blank=fixture('teacher');assert.deepEqual(await getSageNoteContext(blank.actor,'!  '),[]);assert.deepEqual(blank.calls,[]);
});
test('admin catalogue uses own verified admin actor but labels actual metadata instead of claiming document contents',async()=>{
 const f=fixture('admin',[note(A),note(B)]);assert.equal((await getSageNoteContext(f.actor,'motion')).length,2);
 assert.equal(f.calls.some(c=>c[0]==='rpc'||c[0]==='in'),false);
 assert.equal(f.calls.some(c=>c[0]==='fields'&&/file_url|file_path|uploaded_by|\*/.test(c[1])),false);
});
test('server and Worker do not invoke vector index until schema privacy validated, and voice client sends bound token',()=>{
 const worker=readFileSync('functions/api/sage/chat.ts','utf8'),server=readFileSync('server.ts','utf8'),speech=readFileSync('src/lib/sageSpeech.ts','utf8'),syncSource=readFileSync('functions/api/knowledge-base/sync-notes.ts','utf8');
 assert.doesNotMatch(worker,/models\.embedContent|\.rpc\(\s*['"]match_knowledge_base/);
 assert.doesNotMatch(syncSource,/\.insert\(|models\.embedContent/);
 assert.match(syncSource,/resolveSageActor\(context\.request,context\.env,undefined,false\)/);
 assert.match(server,/legacySageAccount\(req,res\)/);assert.match(speech,/session\?\.user\?\.id!==owner/);assert.match(speech,/Authorization:'Bearer '\+session\.access_token/);
 assert.match(speech,/playbackGeneration!==generation/);
});
