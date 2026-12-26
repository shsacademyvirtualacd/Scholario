import { createClient } from '@supabase/supabase-js';

type DataRightsEnv = {
  SUPABASE_URL?: string; VITE_SUPABASE_URL?: string; VITE_DATABASE_URL?: string;
  SUPABASE_ANON_KEY?: string; VITE_SUPABASE_ANON_KEY?: string; VITE_DATABASE_ANON_KEY?: string;
};
const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: {'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff'},
});

/** Own-account academic export only. No service-role reads, caller-selected identity,
 * file URLs, grades belonging to others, or mutations. */
export async function handleStudentDataRights(
  request: Request, env: DataRightsEnv, operation: 'export' | 'deletion',
  clientFactory: typeof createClient = createClient,
): Promise<Response> {
  if (request.method !== 'POST') return reply({error:'Method not allowed'},405);
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return reply({error:'Sign in to continue'},401);
  const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_DATABASE_URL;
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || env.VITE_DATABASE_ANON_KEY;
  if (!base || !key) return reply({error:'Account service unavailable'},503);
  try {
    const db = clientFactory(base,key,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:auth,error:authError} = await db.auth.getUser(token);
    if (authError || !auth?.user?.id) return reply({error:'Sign in to continue'},401);
    const uid = auth.user.id;
    const {data:profile,error:profileError} = await db.from('profiles')
      .select('id,role,full_name,phone,board_id,class_id,stream_id,subjects,created_at')
      .eq('id',uid).maybeSingle();
    if (profileError) return reply({error:'Account service unavailable'},503);
    if (!profile || profile.id !== uid || profile.role !== 'student') return reply({error:'Student account required'},403);
    // No deletion/termination/notification operation until a dedicated reviewed request workflow exists.
    if (operation === 'deletion') return reply({error:'Automatic deletion requests are unavailable. Contact administration for review.'},503);
    const body = await request.json().catch(()=>null);
    if (!body || typeof body !== 'object' || (body.user_id != null && body.user_id !== uid)) return reply({error:'Invalid account request'},400);
    const readOwn = async (table: string, columns: string) => {
      const records: any[] = [];
      const pageSize=250;
      for (let offset=0; offset<20000; offset+=pageSize) {
        const {data,error,count}=await db.from(table).select(columns,{count:'exact'})
          .eq('student_id',uid).order('id').range(offset,offset+pageSize-1);
        if (error || !Array.isArray(data) || count==null || count>20000 || data.some((r:any)=>r.student_id!==uid)) throw new Error('Export unavailable');
        records.push(...data);
        if (records.length===count) return records;
        if (records.length>count || !data.length || new Set(records.map(r=>r.id)).size!==records.length) throw new Error('Export unavailable');
      }
      throw new Error('Export unavailable');
    };
    const [enrollments,test_history,attendance] = await Promise.all([
      readOwn('enrollments','id,student_id,offering_id,total_classes,enrolled_at'),
      readOwn('test_submissions','id,student_id,test_id,marks_obtained,max_marks,status,submitted_at,graded_at'),
      readOwn('attendance','id,student_id,slot_id,session_date,status,marked_at'),
    ]);
    return reply({success:true,institution:'SHS Virtual Academy',exported_at:new Date().toISOString(),
      student_profile: {...profile,email:auth.user.email || null},enrollments,test_history,attendance,
      scope:'Available account, enrollment, test history and attendance records; not a certified record or a full data-erasure report.',
      data_policy:'https://scholario.me/privacy',contact_email:'shs.academy.virtual@gmail.com'});
  } catch { return reply({error:'Could not export academic records. Please contact administration.'},503); }
}
