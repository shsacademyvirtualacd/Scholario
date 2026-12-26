import type { Teacher, RosterEntry, Profile } from '../types';
type DirectoryProfile = Pick<Profile,'id'|'role'|'phone'>;
const norm=(s:unknown)=>String(s??'').trim().toLowerCase();
export function registeredStudentCount(profiles: readonly Pick<Profile,'id'|'role'>[]): number {
  return new Set(profiles.filter(p=>p.role==='student'&&p.id).map(p=>p.id)).size;
}
export function teacherIdentity(t:Teacher,roster:RosterEntry[],profiles:DirectoryProfile[]){
  const email=norm(t.email);
  const candidates=roster.filter(r=>r.role==='teacher'&&((t.user_id&&r.profile_id===t.user_id)||(email&&norm(r.email)===email)));
  const linked=candidates.filter(r=>!!r.profile_id&&(!t.user_id||r.profile_id===t.user_id));
  const ids=[...new Set(linked.map(r=>r.profile_id!))];
  const p=profiles.find(p=>p.role==='teacher'&&p.id===(t.user_id||(ids.length===1?ids[0]:undefined)));
  const verified=p?candidates.filter(r=>r.profile_id===p.id):candidates.length===1&&!candidates[0].profile_id?candidates:[];
  const emailOptions=[...new Set(verified.map(r=>r.email?.trim()).filter(Boolean))];
  return {status:t.is_active===false||verified.some(r=>r.suspended)?'suspended' as const:p?'active' as const:'not_signed_in' as const,email:t.email||(emailOptions.length===1?emailOptions[0]:null),phone:p?.phone||null};
}

export async function readCompleteDirectory<T>(read:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:unknown;count:number|null}>):Promise<T[]>{
 const out:T[]=[];
 for(;;){
  const {data,error,count}=await read(out.length,out.length+249);
  if(error||!data||count==null||(!data.length&&out.length<count))throw error||new Error('Directory data unavailable.');
  out.push(...data);
  if(out.length>=count)return out;
 }
}
