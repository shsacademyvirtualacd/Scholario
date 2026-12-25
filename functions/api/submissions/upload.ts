import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { getAuthenticatedSupabaseClient } from '../../_lib/supabaseAuth';

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env } = context;
  const auth = getAuthenticatedSupabaseClient(request, env);
  if (!auth) {
    return new Response(JSON.stringify({ error: 'Unauthorized: Missing or invalid token' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const { supabase, token } = auth;

  let userId: string;
  try {
    const payloadBase64 = token.split('.')[1];
    const payload = JSON.parse(atob(payloadBase64));
    userId = payload.sub;
    if (!userId) throw new Error('No sub claim');
  } catch {
    return new Response(JSON.stringify({ error: 'Unauthorized: Invalid token payload' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let formData: any;
  try {
    formData = await request.formData();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid form data payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const file = formData.get('file') as File | null;
  const test_id = formData.get('test_id') as string | null;
  const student_name = formData.get('student_name') as string | null;
  const student_email = formData.get('student_email') as string | null;

  const fail = (status:number,error:string) => Response.json({error},{status});
  if (!env.NOTES_BUCKET) return fail(503,'Answer storage unavailable. Please retry.');
  if (!file?.size || !test_id) return fail(400,'Select a non-empty answer file.');
  if (file.size > 25*1024*1024) return fail(413,'Maximum file size is 25 MB.');
  const formats: Record<string,string> = {pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', doc:'application/msword', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!Object.prototype.hasOwnProperty.call(formats,ext)) return fail(415,'Unsupported answer format.');
  const file_type = ext === 'pdf' ? 'pdf' : ext.startsWith('doc') ? 'doc' : 'image';
  const db = supabase as any;
  const {data:account,error:authError} = await db.auth.getUser(token);
  if (authError || account?.user?.id !== userId) return fail(401,'Please sign in again.');
  const {data:paper,error:paperError} = await db.from('tests').select('id,due_date,file_type').eq('id',test_id).single();
  if (paperError || !paper) return fail(403,'Paper unavailable.');
  if (String(paper.file_type).endsWith('_proctored')) return fail(409,'Use the timed exam screen.');
  const deadline = (raw: string) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw + 'T23:59:59.999+05:00' : raw);
  const cutoff = deadline(paper.due_date);
  if (!Number.isFinite(cutoff) || Date.now() > cutoff) return fail(409,'Submission deadline has passed or is unavailable.');
  const {data:old,error:lookupError} = await db.from('test_submissions').select('id,status,file_path').eq('test_id',test_id).eq('student_id',userId).maybeSingle();
  if (lookupError || old?.status === 'graded') return fail(409,'Cannot replace this submission. Refresh and retry.');
  const id = old?.id || crypto.randomUUID();
  const key = 'submissions/' + userId + '/' + crypto.randomUUID() + '.' + ext;
  const bucket = env.NOTES_BUCKET;
  try {
    const receipt = await bucket.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:formats[ext]},customMetadata:{studentId:userId,testId:test_id}});
    if (!receipt) return fail(503,'File storage did not confirm the upload.');
  } catch { return fail(503,'File could not be stored. Please retry.'); }
  const discard = async (path:string) => {
    try { await bucket.delete(path); } catch { console.warn('Submission storage cleanup pending'); }
  };
  const record = {test_id,student_id:userId,student_name:student_name || 'Student',student_email:student_email || null,
    file_url:'/api/submissions/view/'+id,file_path:key,file_type,file_size_bytes:file.size,submitted_at:new Date().toISOString(),status:'submitted'};
  try {
    const table = db.from('test_submissions');
    const write = old ? table.update(record).eq('id',id).eq('student_id',userId).eq('status',old.status) : table.insert({...record,id});
    const guarded = old ? (old.file_path == null ? write.is('file_path',null) : write.eq('file_path',old.file_path)) : write;
    const {data,error} = await guarded.select('*').single();
    if (error || data?.file_path !== key) {
      if (error?.code && /^[A-Z0-9]{5}$/.test(error.code)) await discard(key);
      return fail(409,'Submission not confirmed. Refresh before retrying.');
    }
    if (old?.file_path?.startsWith('submissions/') && old.file_path !== key) {
      const prior = await bucket.head(old.file_path).catch(() => null);
      if (prior?.customMetadata?.studentId === userId && prior.customMetadata.testId === test_id) await discard(old.file_path);
    }
    return Response.json({success:true,submission:data});
  } catch { return fail(503,'Submission not confirmed. Refresh before retrying.'); }
}
