import type { Teacher, RosterEntry, Profile, ClassOffering, ClassSlot, Enrollment } from '../types';
type DirectoryProfile = Pick<Profile,'id'|'role'|'phone'>;
const norm=(s:unknown)=>String(s??'').trim().toLowerCase();

export function registeredStudentCount(profiles: readonly Pick<Profile,'id'|'role'>[]): number {
  return new Set(profiles.filter(p=>p.role==='student'&&p.id).map(p=>p.id)).size;
}
/** An explicit link is authoritative. Never substitute a matching name or email. */
export function linkedRosterProfile<T extends {id:string;role:string}>(entry:Pick<RosterEntry,'profile_id'|'role'>, profiles:Record<string,T>):T|null{
  const id=entry.profile_id;
  if(!id)return null;
  const profile=profiles[id];
  return profile?.id===id&&profile.role===entry.role?profile:null;
}
export function teacherIdentity(t:Teacher,roster:RosterEntry[],profiles:DirectoryProfile[]){
  const email=norm(t.email);
  const candidates=roster.filter(r=>r.role==='teacher'&&((t.user_id&&r.profile_id===t.user_id)||(email&&norm(r.email)===email)));
  const linked=candidates.filter(r=>!!r.profile_id&&(!t.user_id||r.profile_id===t.user_id));
  const ids=[...new Set(linked.map(r=>r.profile_id!))];
  // A teacher record already linked to an account cannot be remapped by email.
  const p=profiles.find(p=>p.role==='teacher'&&p.id===(t.user_id||(ids.length===1?ids[0]:undefined)));
  const verified=p?candidates.filter(r=>r.profile_id===p.id):candidates.length===1&&!candidates[0].profile_id?candidates:[];
  const emailOptions=[...new Set(verified.map(r=>r.email?.trim()).filter(Boolean))];
  return {status:t.is_active===false||verified.some(r=>r.suspended)?'suspended' as const:p?'active' as const:'not_signed_in' as const,email:t.email||(emailOptions.length===1?emailOptions[0]:null),phone:p?.phone||null,profileId:p?.id||null};
}
export function teacherWorkload(teacher:Teacher,offerings:readonly ClassOffering[],slots:readonly ClassSlot[],enrollments:readonly Enrollment[],profiles:readonly Pick<Profile,'id'|'role'>[],roster:readonly RosterEntry[]=[]){
  // Existing installations use both the verified auth UUID and teacher table ID.
  const validLinks=new Set<string>([teacher.id]);
  if(teacher.user_id&&profiles.some(p=>p.id===teacher.user_id&&p.role==='teacher'))validLinks.add(teacher.user_id);
  const linked=teacher.user_id&&profiles.some(p=>p.id===teacher.user_id&&p.role==='teacher')?roster.filter(r=>r.role==='teacher'&&r.profile_id===teacher.user_id&&!r.suspended):[];
  const rosterOfferingIds=new Set(linked.flatMap(r=>Array.isArray(r.class_ids)?r.class_ids:[]));
  const assigned=offerings.filter(o=>validLinks.has(o.teacher_id||o.teacher?.id||'')||rosterOfferingIds.has(o.id));
  const offeringIds=new Set(assigned.map(o=>o.id));
  const realStudentIds=new Set(profiles.filter(p=>p.role==='student').map(p=>p.id));
  const teacherSlots=slots.filter(s=>(s as ClassSlot & {is_deleted?:boolean}).is_deleted!==true&&offeringIds.has(s.offering_id||''));
  const studentCount=new Set(enrollments.filter(e=>offeringIds.has(e.offering_id)&&realStudentIds.has(e.student_id)).map(e=>e.student_id)).size;
  const uniqueSubjects=[...new Set(assigned.map(o=>o.subject_name||o.subject||'').filter(Boolean))];
  return {classesCount:new Set(teacherSlots.map(s=>s.id)).size,studentCount,uniqueSubjects,offerings:assigned,slots:teacherSlots};
}

/**
 * Merge directory presentation without inventing a roster link, date, or role.
 * Multiple rows claiming one account remain visible and marked for review.
 */
export function mergeRosterDirectory(rosterEntries:readonly RosterEntry[], profiles:readonly Profile[], teachers:readonly Teacher[], rawOfferings:readonly {id:string;teacher_id:string|null}[]):RosterEntry[]{
 const all:RosterEntry[]=rosterEntries.map(r=>({...r,class_ids:Array.isArray(r.class_ids)?[...r.class_ids]:[]}));
 const byProfile=new Map<string,RosterEntry>();
 const conflictingProfiles=new Set<string>();
 for(const entry of all){
   if(!entry.profile_id)continue;
   const previous=byProfile.get(entry.profile_id);
   if(previous){previous.directory_conflict=true;entry.directory_conflict=true;conflictingProfiles.add(entry.profile_id);}
   else byProfile.set(entry.profile_id,entry);
 }
 for(const p of profiles){
  if(conflictingProfiles.has(p.id))continue;
  const entry=byProfile.get(p.id);
  if(entry){
   if(entry.role!==p.role){entry.directory_conflict=true;continue;}
   entry.full_name=p.full_name||entry.full_name;
   if(p.class_id&&!entry.class_ids.includes(p.class_id))entry.class_ids=[...entry.class_ids,p.class_id];
  }else{
   const x:RosterEntry={id:p.id,email:'No linked roster email',full_name:p.full_name||'Unnamed Account',role:p.role||'student',class_ids:p.class_id?[p.class_id]:[],profile_id:p.id,suspended:false,created_at:p.created_at||'',directory_only:true,unlinked_teacher_profile:p.role==='teacher'};
   all.push(x);byProfile.set(p.id,x);
  }
 }
 const staffLinks=new Map<string,number>();
 for(const t of teachers)if(!t.directory_archived_at&&t.user_id)staffLinks.set(t.user_id,(staffLinks.get(t.user_id)||0)+1);
 for(const t of teachers){
  if(t.directory_archived_at)continue;
  const email=norm(t.email);
  const candidates=all.filter(r=>r.role==='teacher'&&email&&norm(r.email)===email&&(!t.user_id||!r.profile_id||r.profile_id===t.user_id));
  const conflicting=Boolean(t.user_id&&(conflictingProfiles.has(t.user_id)||(staffLinks.get(t.user_id)||0)>1));
  const byId=t.user_id&&!conflicting?byProfile.get(t.user_id):!t.user_id&&profiles.some(p=>p.id===t.id&&p.role==='teacher')&&!conflictingProfiles.has(t.id)?byProfile.get(t.id):undefined;
  const pendingLink=!conflicting&&Boolean(t.user_id)&&profiles.some(p=>p.id===t.user_id&&p.role==='teacher')&&candidates.length===1&&!candidates[0].profile_id&&!candidates[0].directory_conflict;
  const e=(byId?.role==='teacher'&&!byId.directory_conflict?byId:undefined)||((!t.user_id||pendingLink)&&candidates.length===1&&!candidates[0].directory_conflict?candidates[0]:undefined);
  const assigned=rawOfferings.filter(o=>o.teacher_id===t.id).map(o=>o.id);
  if(e){
   e.full_name=t.full_name||e.full_name;e.unlinked_teacher_profile=false;
   if(email&&e.email==='No linked roster email')e.email=email;
   // Never convert a verified teaching record's user_id into a roster claim.
   if(t.user_id&&!e.profile_id)e.directory_conflict=true;
   e.class_ids=[...new Set([...e.class_ids,...assigned])];
  }else{
   if(conflicting&&t.user_id){const row=byProfile.get(t.user_id);if(row)row.directory_conflict=true;}
   const existing=all.find(r=>r.id===t.id);
   if(existing){existing.directory_conflict=true;continue;}
   all.push({id:t.id,email:email||'No linked roster email',full_name:t.full_name||'Teacher',role:'teacher',class_ids:assigned,profile_id:t.user_id||null,suspended:t.is_active===false,created_at:t.created_at||'',directory_only:true,directory_conflict:conflicting||Boolean(t.user_id&&!profiles.some(p=>p.id===t.user_id&&p.role==='teacher')),unlinked_teacher_directory:!t.user_id&&!email&&!profiles.some(p=>p.id===t.id)});
  }
 }
 return all;
}

/** Offset pages are accepted only if total count and unique IDs stay stable. */
export async function readCompleteDirectory<T>(read:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown;count:number|null}>,rowKey:(row:T)=>unknown=(row:any)=>row?.id??row?.student_id):Promise<T[]>{
 const out:T[]=[];const seen=new Set<string>();let expected:number|undefined;
 for(;;){
  const {data,error,count}=await read(out.length,out.length+249);
  if(error)throw error;
  if(!Array.isArray(data)||!Number.isSafeInteger(count)||Number(count)<0)throw new Error('Directory data unavailable.');
  if(expected===undefined)expected=Number(count);
  if(expected!==count||data.length>250||out.length+data.length>expected||(!data.length&&out.length<expected))throw new Error('Directory changed while loading. Please retry.');
  for(const row of data){const key=rowKey(row);if(typeof key!=='string'||!key||seen.has(key))throw new Error('Directory records could not be verified. Please retry.');seen.add(key);out.push(row);}
  if(out.length===expected)return out;
 }
}
