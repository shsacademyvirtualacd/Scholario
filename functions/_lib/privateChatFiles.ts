import type {Env} from '../env';
import {createClient} from '@supabase/supabase-js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE=15*1024*1024,MAX_REQUEST=MAX_FILE+128*1024;
const safeHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:safeHeaders});
function validId(value:unknown):value is string{return typeof value==='string'&&UUID.test(value);}
function parseKey(key:string){
 const parts=key.split('/');
 if(parts.length!==3||!validId(parts[0])||!validId(parts[1])||!/^[0-9]{10,15}_[A-Za-z0-9._-]{1,220}$/.test(parts[2]))return null;
 return {threadId:parts[0],senderId:parts[1],filename:parts[2].slice(parts[2].indexOf('_')+1)};
}
function verifiedMime(bytes:Uint8Array,name:string){
 const ext=name.split('.').pop()?.toLowerCase()||'';
 const at=(start:number,sig:number[])=>sig.every((n,i)=>bytes[start+i]===n);
 if((ext==='jpg'||ext==='jpeg')&&at(0,[255,216,255]))return 'image/jpeg';
 if(ext==='png'&&at(0,[137,80,78,71,13,10,26,10]))return 'image/png';
 if(ext==='webp'&&at(0,[82,73,70,70])&&at(8,[87,69,66,80]))return 'image/webp';
 if(ext==='gif'&&at(0,[71,73,70,56])&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97)return 'image/gif';
 if(ext==='bmp'&&at(0,[66,77]))return 'image/bmp';
 if((ext==='heic'||ext==='heif')&&at(4,[102,116,121,112]))return 'image/'+ext;
 if(ext==='pdf'&&at(0,[37,80,68,70,45]))return 'application/pdf';
 if(ext==='docx'&&at(0,[80,75,3,4]))return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 if(ext==='doc'&&at(0,[208,207,17,224,161,177,26,225]))return 'application/msword';
 return null;
}
const inlineTypes=new Set(['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/heic','image/heif']);
const safeTypes=new Set([...inlineTypes,'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
async function boundedBody(request:Request):Promise<Uint8Array|null>{
 const length=request.headers.get('content-length');if(length&&Number(length)>MAX_REQUEST)return null;
 const reader=request.body?.getReader();if(!reader)return null;const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_REQUEST){void reader.cancel().catch(()=>{});return null;}chunks.push(value);}}
 catch{return null;}
 const out=new Uint8Array(size);let offset=0;for(const item of chunks){out.set(item,offset);offset+=item.byteLength;}return out;
}
/** Runtime configuration only: never accept a project/issuer/key from a request. */
function resolveTrustedAuth(request:Request,env:Env){
 const runtime=env as any;
 const base=runtime.SCHOLARIO_PROVISIONING_SUPABASE_URL||runtime.SUPABASE_URL||runtime.VITE_SUPABASE_URL||runtime.VITE_DATABASE_URL;
 const key=runtime.SUPABASE_ANON_KEY||runtime.VITE_SUPABASE_ANON_KEY||runtime.VITE_DATABASE_ANON_KEY||runtime.SCHOLARIO_PROVISIONING_SERVICE_KEY||runtime.SUPABASE_SERVICE_ROLE_KEY;
 const header=request.headers.get('Authorization'),token=header?/^Bearer (\S+)$/i.exec(header)?.[1]:request.method==='GET'?new URL(request.url).searchParams.get('token'):null;
 if(!base||!key||!token)return null;
 try{const url=new URL(base);if(url.protocol!=='https:'||url.pathname!=='/'||url.username||url.password||url.search||url.hash)return null;
  return {token,supabase:createClient(url.origin,key,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})};
 }catch{return null;}
}
export function createPrivateChatFiles(resolveAuth:(request:Request,env:Env)=>any=resolveTrustedAuth){
 async function identity(request:Request,env:Env){
  const auth=resolveAuth(request,env);if(!auth)return null;
  const result=await auth.supabase.auth.getUser(auth.token);if(result.error||!validId(result.data?.user?.id))return null;
  return {db:auth.supabase,owner:result.data.user.id as string};
 }
 async function member(db:any,owner:string,threadId:string){
  const r=await db.from('chat_threads').select('id,participant_one_id,participant_two_id').eq('id',threadId).maybeSingle();
  if(r.error)return 'unavailable';
  if(r.data?.id!==threadId||![r.data.participant_one_id,r.data.participant_two_id].includes(owner))return 'denied';
  return 'allowed';
 }
 async function upload(request:Request,env:Env){
  try{
   const account=await identity(request,env);if(!account)return json({error:'Sign in to continue'},401);
   const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'Forbidden'},403);
   const bucket=env.CHAT_ATTACHMENTS;if(!bucket)return json({error:'Private chat storage is unavailable'},503);
   const body=await boundedBody(request);if(!body)return json({error:'Attachment exceeds the 15 MB limit'},413);
   let form:FormData;try{form=await new Response(body,{headers:{'Content-Type':request.headers.get('Content-Type')||''}}).formData();}catch{return json({error:'Invalid attachment form'},400);}
   const file=form.get('file'),threadId=form.get('conversation_id')||form.get('thread_id');
   if(!validId(threadId)||!file||typeof file==='string')return json({error:'Select a valid conversation and attachment'},400);
   const access=await member(account.db,account.owner,threadId);if(access!=='allowed')return json({error:'Conversation access could not be verified'},access==='denied'?403:503);
   if(!file.size||file.size>MAX_FILE)return json({error:'Attachment must be between 1 byte and 15 MB'},413);
   const bytes=new Uint8Array(await file.arrayBuffer()),mime=verifiedMime(bytes,file.name);
   if(!mime)return json({error:'Attachment content or file type is unsupported'},415);
   const originalName=file.name.slice(0,200),filename=(originalName||'attachment').replace(/[^A-Za-z0-9._-]/g,'_').slice(-150);
   const now=Date.now(),key=threadId+'/'+account.owner+'/'+now+'_'+crypto.randomUUID()+'_'+filename;
   const saved=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:mime,cacheControl:'private, no-store'},customMetadata:{originalFilename:originalName,conversationId:threadId,senderId:account.owner,uploadedAt:String(now)}});
   if(!saved||saved.key!==key||saved.size!==file.size)return json({error:'Attachment storage was not confirmed'},503);
   return json({success:true,key,filename:originalName,size:file.size,mime_type:mime});
  }catch{return json({error:'Private attachment service could not complete the request'},503);}
 }
 async function download(request:Request,env:Env,key:string){
  try{
   const account=await identity(request,env);if(!account)return json({error:'Sign in to continue'},401);
   const parsed=parseKey(key);if(!parsed)return json({error:'Invalid attachment reference'},404);
   const access=await member(account.db,account.owner,parsed.threadId);if(access!=='allowed')return json({error:'Conversation access could not be verified'},access==='denied'?403:503);
   const result=await account.db.from('chat_messages').select('id,thread_id,sender_id,attachment_key').eq('thread_id',parsed.threadId).eq('sender_id',parsed.senderId).eq('attachment_key',key).limit(1);
   if(result.error)return json({error:'Attachment access could not be verified'},503);
   if(!Array.isArray(result.data)||!result.data.some((row:any)=>row.thread_id===parsed.threadId&&row.sender_id===parsed.senderId&&row.attachment_key===key))return json({error:'Attachment reference not found'},404);
   if(!env.CHAT_ATTACHMENTS)return json({error:'Private chat storage unavailable'},503);
   let object=await env.CHAT_ATTACHMENTS.get(key);let legacy=false;
   // Existing historical chat uploads in shared storage may be read only if
   // their exact persisted reference AND original chat ownership metadata match.
   if(!object&&env.NOTES_BUCKET){object=await env.NOTES_BUCKET.get(key);legacy=true;}
   if(!object||!object.body||object.key!==key)return json({error:'Attachment unavailable'},404);
   const metadata=object.customMetadata||{};
   if(legacy&&(metadata.conversationId!==parsed.threadId||metadata.senderId!==parsed.senderId))return json({error:'Legacy attachment could not be verified'},404);
   if((metadata.conversationId&&metadata.conversationId!==parsed.threadId)||(metadata.senderId&&metadata.senderId!==parsed.senderId))return json({error:'Attachment unavailable'},404);
   const rawType=object.httpMetadata?.contentType||'',type=safeTypes.has(rawType)?rawType:'application/octet-stream';
   const filename=(metadata.originalFilename||parsed.filename||'attachment').replace(/[\r\n\x00-\x1f"\\/]/g,'_').slice(0,200);
   const attachment=new URL(request.url).searchParams.get('download')==='1'||!inlineTypes.has(type);
   return new Response(object.body as any,{headers:{...safeHeaders,'Content-Type':type,'Content-Length':String(object.size),'Content-Disposition':(attachment?'attachment':'inline')+'; filename*=UTF-8\'\''+encodeURIComponent(filename)}});
  }catch{return json({error:'Attachment could not be verified'},503);}
 }
 return {upload,download};
}
export const privateChatFiles=createPrivateChatFiles();
