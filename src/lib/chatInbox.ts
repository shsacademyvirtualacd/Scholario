import type {ChatMessage,ChatThread,ChatThreadWithDetails,Profile} from '../types';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const THREAD_LIMIT=200, PROFILE_LIMIT=50, PREVIEW_BATCH=6;
const threadFields='id,student_id,staff_id,thread_type,participant_one_id,participant_one_role,participant_two_id,participant_two_role,created_at';
const messageFields='id,thread_id,sender_id,sender_role,content,message_type,audio_url,audio_duration_seconds,attachment_key,attachment_name,attachment_size,mime_type,created_at,read_at';
const profileFields='id,role,full_name,avatar_url,phone,created_at,stream,board_id,class_id,stream_id,is_online,last_seen,show_online_status,class:classes(id,display_name,grade,board_id),stream_obj:streams(id,name,class_id)';
function fail(message:string):never{throw Error(message);}
const validId=(id:unknown):id is string=>typeof id==='string'&&uuid.test(id);
const chunks=<T>(items:T[],n:number)=>Array.from({length:Math.ceil(items.length/n)},(_,i)=>items.slice(i*n,(i+1)*n));
const participant=(thread:ChatThread,owner:string)=>thread.participant_one_id===owner||thread.participant_two_id===owner;
const otherId=(thread:ChatThread,owner:string)=>thread.participant_one_id===owner?thread.participant_two_id:thread.participant_one_id;
const otherRole=(thread:ChatThread,owner:string)=>thread.participant_one_id===owner?thread.participant_two_role:thread.participant_one_role;
const confirmedCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
export function createChatInbox(db:any){
 async function verify(owner:string){
  if(!validId(owner))fail('Conversation account unavailable.');
  const auth=await db.auth.getUser();
  if(auth.error||auth.data?.user?.id!==owner)fail('Sign in to your own account again.');
 }
 async function allThreads(owner:string){
  const rows:ChatThread[]=[];let expected:number|undefined;
  for(let offset=0;;offset+=THREAD_LIMIT){
   const r=await db.from('chat_threads').select(threadFields,{count:'exact'}).or('participant_one_id.eq.'+owner+',participant_two_id.eq.'+owner).order('id',{ascending:true}).range(offset,offset+THREAD_LIMIT-1);
   if(r.error||!Array.isArray(r.data)||!confirmedCount(r.count))fail('Conversation list could not be verified.');
   if(expected===undefined)expected=r.count;else if(expected!==r.count)fail('Conversation list changed; try again.');
   if(r.data.some((t:ChatThread)=>!validId(t.id)||!participant(t,owner)||!validId(otherId(t,owner))))fail('Conversation access could not be verified.');
   rows.push(...r.data);
   if(rows.length===expected){if(new Set(rows.map(t=>t.id)).size!==rows.length)fail('Conversation list changed; try again.');return rows;}
   if(rows.length>r.count||r.data.length!==THREAD_LIMIT)fail('Conversation list was incomplete.');
  }
 }
 async function verifyThread(owner:string,threadId:string){
  if(!validId(threadId))fail('Conversation unavailable.');
  await verify(owner);
  const r=await db.from('chat_threads').select(threadFields).eq('id',threadId).or('participant_one_id.eq.'+owner+',participant_two_id.eq.'+owner).maybeSingle();
  if(r.error||r.data?.id!==threadId||!participant(r.data,owner))fail('Conversation access could not be verified.');
  return r.data as ChatThread;
 }
 async function preview(owner:string,thread:ChatThread){
  const [latest,count]=await Promise.all([
   db.from('chat_messages').select(messageFields).eq('thread_id',thread.id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1),
   db.from('chat_messages').select('id',{head:true,count:'exact'}).eq('thread_id',thread.id).neq('sender_id',owner).is('read_at',null)
  ]);
  if(latest.error||!Array.isArray(latest.data)||latest.data.length>1||latest.data.some((m:ChatMessage)=>m.thread_id!==thread.id)||count.error||!confirmedCount(count.count))fail('Message previews could not be verified.');
  return {latest_message:(latest.data[0] as ChatMessage|undefined)||null,unread_count:count.count};
 }
 async function load(owner:string){
  await verify(owner);const threads=await allThreads(owner);const identities=[...new Set(threads.map(t=>otherId(t,owner)))];
  const profiles=new Map<string,Profile>();
  for(const ids of chunks(identities,PROFILE_LIMIT)){
   const r=await db.from('profiles').select(profileFields).in('id',ids);
   if(r.error||!Array.isArray(r.data)||r.data.some((p:Profile)=>!ids.includes(p.id)))fail('Conversation contacts could not be verified.');
   for(const profile of r.data)profiles.set(profile.id,profile);
  }
  // Optional subject labels: only participants' linked teacher records/offerings.
  const teacherIds=identities.filter(id=>profiles.get(id)?.role==='teacher');
  const subjectMap=new Map<string,Set<string>>();
  for(const ids of chunks(teacherIds,PROFILE_LIMIT)){
   const link=await db.from('teachers').select('id,user_id').in('user_id',ids);
   if(link.error||!Array.isArray(link.data))continue;
   const map=new Map<string,string>(ids.map(id=>[id,id]));
   for(const row of link.data)if(validId(row.id)&&ids.includes(row.user_id))map.set(row.id,row.user_id);
   const actual=[...map.keys()];
   for(const group of chunks(actual,PROFILE_LIMIT)){
    const result=await db.from('class_offerings').select('teacher_id,subject:subjects(name)').in('teacher_id',group);
    if(result.error||!Array.isArray(result.data))continue;
    for(const row of result.data){const who=map.get(row.teacher_id),name=row.subject?.name;if(who&&typeof name==='string'&&name.trim()){const names=subjectMap.get(who)||new Set<string>();names.add(name);subjectMap.set(who,names);}}
   }
  }
  const enriched:ChatThreadWithDetails[]=[];
  for(const batch of chunks(threads,PREVIEW_BATCH)){
   const rows=await Promise.all(batch.map(async thread=>{
    const id=otherId(thread,owner),role=otherRole(thread,owner),record=profiles.get(id);
    const contact:Profile=record?{...record,full_name:record.full_name?.trim()||'Unnamed contact'}:{id,role,full_name:'Contact unavailable',avatar_url:null,phone:null,created_at:thread.created_at,show_online_status:false};
    if(role==='teacher'&&subjectMap.has(id))(contact as any).teacher_subjects=[...subjectMap.get(id)!];
    return {...thread,other_participant:contact,...await preview(owner,thread)};
   }));
   enriched.push(...rows);
  }
  return enriched.sort((a,b)=>Date.parse(b.latest_message?.created_at||b.created_at)-Date.parse(a.latest_message?.created_at||a.created_at)||a.id.localeCompare(b.id));
 }
 async function messages(owner:string,threadId:string){
  await verifyThread(owner,threadId);
  const rows:ChatMessage[]=[];let count:number|undefined;
  for(let offset=0;;offset+=THREAD_LIMIT){
   const r=await db.from('chat_messages').select(messageFields,{count:'exact'}).eq('thread_id',threadId).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+THREAD_LIMIT-1);
   if(r.error||!Array.isArray(r.data)||!confirmedCount(r.count)||r.data.some((m:ChatMessage)=>m.thread_id!==threadId))fail('Messages could not be verified.');
   if(count===undefined)count=r.count;else if(count!==r.count)fail('Messages changed while loading; try again.');
   rows.push(...r.data);
   if(rows.length===count){if(new Set(rows.map(m=>m.id)).size!==rows.length)fail('Messages changed while loading; try again.');return rows;}
   if(rows.length>r.count||r.data.length!==THREAD_LIMIT)fail('Messages were incomplete.');
  }
 }
 async function read(owner:string,threadId:string){
  await verifyThread(owner,threadId);
  const result=await db.from('chat_messages').update({read_at:new Date().toISOString()}).eq('thread_id',threadId).neq('sender_id',owner).is('read_at',null);
  if(result.error)fail('Read status could not be saved.');
  const r=await db.from('chat_messages').select('id',{count:'exact',head:true}).eq('thread_id',threadId).neq('sender_id',owner).is('read_at',null);
  if(r.error||!confirmedCount(r.count))fail('Read status could not be verified.');
  return r.count;
 }
 async function total(owner:string){
  await verify(owner);const threads=await allThreads(owner);let total=0;
  for(const ids of chunks(threads.map(t=>t.id),PROFILE_LIMIT)){
   const r=await db.from('chat_messages').select('id',{count:'exact',head:true}).in('thread_id',ids).neq('sender_id',owner).is('read_at',null);
   if(r.error||!confirmedCount(r.count))fail('Unread messages could not be verified.');
   total+=r.count;
  }
  return total;
 }
 return {load,messages,read,total,verifyThread,threadPreview:async(owner:string,threadId:string)=>preview(owner,await verifyThread(owner,threadId))};
}
