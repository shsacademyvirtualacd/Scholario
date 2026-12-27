import {supabase} from './supabase';
import type {Announcement,Role} from '../types';
import {isDashboardNoticeDismissed,rememberDashboardNoticeDismissal} from './dashboardNoticeDismissal';

type ClassScope={classId:string;streamId:string|null;allStreams?:boolean};
export type NoticeScope={owner:string;role:Role;classes:ClassScope[];scopeLimited:boolean};
export type NoticeInbox={notices:Announcement[];readIds:string[];readStateVerified:boolean;scopeLimited:boolean;limited:boolean};
const safeId=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(value);
const NOTICE_LIMIT=200;
const noticeColumns='id,title,body,announcement_type,target_roles,is_active,starts_at,ends_at,action_label,action_url,badge_label,severity,scope,class_id,stream_id,created_at,updated_at';
const knownRole=(r:unknown):r is Role=>r==='student'||r==='teacher'||r==='admin';

export function isLiveNotice(row:Announcement,now=Date.now()){
 const start=Date.parse(row.starts_at||row.created_at),end=row.ends_at?Date.parse(row.ends_at):Infinity;
 return row.is_active===true&&Number.isFinite(start)&&start<=now&&end>now;
}
export function scopeAllowsNotice(row:Announcement,scope:NoticeScope){
 if(row.announcement_type!=='dashboard'||!Array.isArray(row.target_roles)||!(row.target_roles.includes('all')||row.target_roles.includes(scope.role)))return false;
 if(row.scope==='system')return true;
 if(row.scope!=='class'||!row.class_id)return false;
 if(scope.role==='admin')return true;
 return scope.classes.some(c=>c.classId===row.class_id&&(!row.stream_id||c.allStreams||c.streamId===row.stream_id));
}
export function noticeLocalDateInput(value:string|number|Date){
 const d=value instanceof Date?value:new Date(value);
 if(!Number.isFinite(d.getTime()))return '';
 return new Date(d.getTime()+5*3600000).toISOString().slice(0,16);
}
export function parseNoticeDateInput(value:string){
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw Error('Enter a valid Pakistan date and time.');
 const d=new Date(value+'+05:00');
 if(!Number.isFinite(d.getTime())||noticeLocalDateInput(d)!==value)throw Error('Enter a valid Pakistan date and time.');
 return d.toISOString();
}
export function noticeDateLabel(value:string|undefined){
 if(!value)return 'Date unavailable';
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return 'Date unavailable';
 return new Intl.DateTimeFormat('en-PK',{timeZone:'Asia/Karachi',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}).format(d);
}
export function noticeActionTarget(url:string|null|undefined,role:Role){
 if(!url)return null;
 try{
  const internal=url.startsWith('/')&&!url.startsWith('//')&&!url.includes('\\');
  if(internal){
    const target=new URL(url,'https://scholario.me');
    if(target.origin==='https://scholario.me'&&target.pathname==='/test-sessions')return {kind:'internal' as const,url:'/'+role+'/tests?tab=test-sessions'};
    if(target.origin==='https://scholario.me'&&target.pathname==='/notifications')return {kind:'internal' as const,url:'/'+role+'/notifications'};
    if(target.origin==='https://scholario.me'&&(target.pathname==='/'+role||target.pathname.startsWith('/'+role+'/')))return {kind:'internal' as const,url:target.pathname+target.search+target.hash};
  }else{
    const target=new URL(url);
    if(target.protocol==='https:'&&!target.username&&!target.password){
      if(target.origin==='https://scholario.me')return noticeActionTarget(target.pathname+target.search+target.hash,role);
      return {kind:'external' as const,url:target.href};
    }
  }
 }catch{}
 return null;
}

export function createNoticeInboxService(db:any){
 async function loadScope(owner:string,role:Role):Promise<NoticeScope>{
  if(!safeId(owner)||!knownRole(role))throw Error('Notice account unavailable.');
  const auth=await db.auth.getUser();
  if(auth.error||auth.data?.user?.id!==owner)throw Error('Sign in to your account again.');
  const {data:profile,error}=await db.from('profiles').select('id,role,class_id,stream_id').eq('id',owner).maybeSingle();
  if(error||profile?.id!==owner||profile.role!==role)throw Error('Notice account could not be verified.');
  const result:NoticeScope={owner,role,classes:[],scopeLimited:false};
  if(role==='admin')return result;
  try{
    if(role==='student'){
      if(safeId(profile.class_id))result.classes.push({classId:profile.class_id,streamId:safeId(profile.stream_id)?profile.stream_id:null});
      const en=await db.from('enrollments').select('offering:class_offerings(class_id,stream_id)').eq('student_id',owner);
      if(en.error||!Array.isArray(en.data))throw Error('Class scope unavailable');
      for(const row of en.data){
        const offer=row.offering;
        if(!offer||!safeId(offer.class_id))continue;
        result.classes.push({classId:offer.class_id,streamId:safeId(offer.stream_id)?offer.stream_id:null});
      }
    }else{
      const [teachers,roster]=await Promise.all([
        db.from('teachers').select('id,user_id,is_active,directory_archived_at').eq('user_id',owner),
        db.from('roster').select('profile_id,class_ids,suspended,role').eq('profile_id',owner).eq('role','teacher')
      ]);
      if(teachers.error||roster.error||!Array.isArray(teachers.data)||!Array.isArray(roster.data))throw Error('Teacher scope unavailable');
      if(roster.data.some((r:any)=>r.suspended===true))throw Error('Teacher scope unavailable');
      if(teachers.data.length&&!teachers.data.some((r:any)=>r.user_id===owner&&r.is_active===true&&!r.directory_archived_at))throw Error('Teacher account is not active');
      if(!teachers.data.length&&!roster.data.some((r:any)=>r.profile_id===owner&&r.role==='teacher'&&r.suspended===false))throw Error('Teacher scope not verified');
      const ids=[...new Set([owner,...teachers.data.filter((r:any)=>r.user_id===owner&&r.is_active===true&&!r.directory_archived_at).map((r:any)=>r.id)])].filter(safeId);
      const assigned=[...new Set(roster.data.filter((r:any)=>r.profile_id===owner&&r.role==='teacher'&&r.suspended===false).flatMap((r:any)=>Array.isArray(r.class_ids)?r.class_ids:[]))].filter(safeId);
      const [direct,linked]=await Promise.all([
        db.from('class_offerings').select('id,class_id,stream_id,teacher_id').in('teacher_id',ids),
        assigned.length?db.from('class_offerings').select('id,class_id,stream_id,teacher_id').in('id',assigned):Promise.resolve({data:[],error:null})
      ]);
      if(direct.error||linked.error||!Array.isArray(direct.data)||!Array.isArray(linked.data))throw Error('Teacher classes unavailable');
      const verified=[...direct.data.filter((r:any)=>ids.includes(r.teacher_id)),...linked.data.filter((r:any)=>assigned.includes(r.id))];
      for(const offer of verified)if(safeId(offer.class_id))result.classes.push({classId:offer.class_id,streamId:safeId(offer.stream_id)?offer.stream_id:null,allStreams:offer.stream_id===null});
    }
  }catch{result.scopeLimited=true;result.classes=[];}
  return result;
 }
 function queryNotices(scope:NoticeScope,now:number){
  let query=db.from('announcements').select(noticeColumns).eq('announcement_type','dashboard').lte('starts_at',new Date(now).toISOString());
  if(scope.role!=='admin'){
    const ids=[...new Set(scope.classes.map(c=>c.classId))].filter(safeId);
    query=ids.length?query.or('scope.eq.system,and(scope.eq.class,class_id.in.('+ids.join(',')+'))'):query.eq('scope','system');
  }
  return query;
 }
 async function loadRead(owner:string,ids:string[]){
   const read=new Set<string>();
   for(let i=0;i<ids.length;i+=50){
     const chunk=ids.slice(i,i+50);
     const {data,error}=await db.from('announcement_dismissals').select('announcement_id,user_id,dismissed_at').eq('user_id',owner).in('announcement_id',chunk);
     if(error||!Array.isArray(data)||data.some((r:any)=>r.user_id!==owner||!chunk.includes(r.announcement_id)||!Number.isFinite(Date.parse(r.dismissed_at))))throw Error('Account read state unavailable.');
     for(const row of data)read.add(row.announcement_id);
   }
   return [...read];
 }
 async function load(owner:string,role:Role,now=Date.now()):Promise<NoticeInbox>{
   const scope=await loadScope(owner,role);
   const {data,error}=await queryNotices(scope,now).order('created_at',{ascending:false}).limit(NOTICE_LIMIT);
   if(error||!Array.isArray(data))throw Error('Announcements could not be verified.');
   const rows=data.filter((r:Announcement)=>scopeAllowsNotice(r,scope)&&safeId(r.id)&&Date.parse(r.starts_at||r.created_at)<=now) as Announcement[];
   let readIds:string[]=[],readStateVerified=false;
   try{readIds=await loadRead(owner,rows.map(r=>r.id));readStateVerified=true;}catch{/* fail closed on unknown read state */}
   const readSet=new Set(readIds);
   // Archive only notices the current RLS permits and the account has read,
   // or notices still active. Do not show withdrawn/future unread material.
   const notices=rows.filter(r=>isLiveNotice(r,now)||readSet.has(r.id));
   return {notices,readIds,readStateVerified,scopeLimited:scope.scopeLimited,limited:data.length===NOTICE_LIMIT};
 }
 async function acknowledge(owner:string,role:Role,noticeIds:string[],now=Date.now()){
   const ids=[...new Set(noticeIds)];
   if(!ids.length||ids.length>NOTICE_LIMIT||ids.some(id=>!safeId(id)))throw Error('Select valid notices.');
   const scope=await loadScope(owner,role);
   const verified:Announcement[]=[];
   for(let i=0;i<ids.length;i+=50){const chunk=ids.slice(i,i+50);const result=await queryNotices(scope,now).in('id',chunk);
     if(result.error||!Array.isArray(result.data))throw Error('Notice access could not be verified.');
     verified.push(...result.data.filter((row:Announcement)=>chunk.includes(row.id)&&scopeAllowsNotice(row,scope)&&isLiveNotice(row,now)));
   }
   if(new Set(verified.map((r:Announcement)=>r.id)).size!==ids.length)throw Error('Some notices changed. Refresh before marking read.');
   const already=new Set(await loadRead(owner,ids));
   const pending=ids.filter(id=>!already.has(id));
   if(pending.length){
     // Own INSERT and SELECT are the existing policies. Ignore a duplicate
     // created by another device rather than requiring an unauthorized UPDATE.
     const {error}=await db.from('announcement_dismissals').upsert(pending.map(id=>({announcement_id:id,user_id:owner,dismissed_at:new Date(now).toISOString()})),{onConflict:'announcement_id,user_id',ignoreDuplicates:true});
     if(error)throw Error('Notice read status could not be saved.');
   }
   const confirmed=new Set(await loadRead(owner,ids));
   if(ids.some(id=>!confirmed.has(id)))throw Error('Notice read status was not confirmed.');
   for(const row of verified)rememberDashboardNoticeDismissal(owner,row);
   return ids;
 }
 async function active(owner:string,role:Role,now=Date.now()){
   const result=await load(owner,role,now);
   if(!result.readStateVerified)return [];
   const read=new Set(result.readIds);
   return result.notices.filter(row=>isLiveNotice(row,now)&&!read.has(row.id)&&!isDashboardNoticeDismissed(owner,row)).sort((a,b)=>Date.parse(b.starts_at||b.created_at)-Date.parse(a.starts_at||a.created_at));
 }
 return {load,acknowledge,active};
}
export const noticeInboxService=createNoticeInboxService(supabase);
