import { supabase } from './supabase';
export type UnlinkedTeacherProfileArchive = { profile_id: string; archived_at: string };
export async function listUnlinkedTeacherProfileArchives(): Promise<UnlinkedTeacherProfileArchive[]> {
  const {data,error}=await (supabase as any).rpc('list_unlinked_teacher_profile_archives');
  if(error || !Array.isArray(data)) throw new Error(error?.message || 'Teacher archive status unavailable.');
  return data.map((row:any)=>{
    if(typeof row.profile_id!=='string' || typeof row.archived_at!=='string') throw new Error('Invalid teacher archive status response.');
    return {profile_id:row.profile_id,archived_at:row.archived_at};
  });
}
export async function setUnlinkedTeacherProfileArchive(profileId:string,archive:boolean):Promise<string|null> {
  const {data,error}=await (supabase as any).rpc('set_unlinked_teacher_profile_archive',{p_profile_id:profileId,p_archive:archive});
  if(error) throw new Error(error.message || 'Profile directory action unavailable.');
  if(data?.saved!==true || data.profile_id!==profileId || Boolean(data.archived_at)!==archive) throw new Error('Profile directory change was not confirmed.');
  return data.archived_at || null;
}
