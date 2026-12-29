import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveStandardActor, standardPaperScopeMatches, standardAccessError } from '../../_lib/standardTestAccess';
import { parseAssessmentWindow } from '../../../src/lib/testDeadline';
const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env } = context;
  try {
    const actor = await resolveStandardActor(request, env);
    if (!actor.isAdmin && actor.role !== 'teacher') return fail(403,'Only authorized staff can create tests.');
    if (!env.NOTES_BUCKET) return fail(503, 'Paper storage unavailable.');
    let form: FormData;
    try { form = await request.formData(); } catch { return fail(400,'Invalid form data payload'); }
    const file = form.get('file'), answer = form.get('answer_key_file') || form.get('answerKeyFile');
    const read = (name:string) => String(form.get(name) ?? '').trim();
    const title=read('title'), subject=read('subject'), grade=read('grade'), stream=read('stream')||'all', board=read('board')||'fbise';
    const due_date=read('due_date'), starts_at=read('starts_at'), teacher_name=read('teacher_name'), marks=Number(read('total_marks')||'100'), teacher_id=read('teacher_id')||null;
    if (!(file instanceof File) || file.size === 0 || !title || !subject || !grade || !due_date || !teacher_name ||
        !Number.isInteger(marks) || marks <= 0 ||
        !Number.isFinite(Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(due_date) ? due_date+'T23:59:59.999+05:00' : due_date))) return fail(400,'Incomplete or invalid test details.');
    const window=parseAssessmentWindow(starts_at,due_date);
    if(!window)return fail(400,'Select a future start time and a later closing time (PKT). Refresh the Assessment Centre if start time is missing.');
    if (file.size > 25*1024*1024) return fail(413,'Maximum file size is 25 MB.');
    const formats: Record<string,string>={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
    const ext=file.name.split('.').pop()?.toLowerCase()||'';
    if (!Object.hasOwn(formats,ext)) return fail(415,'Unsupported paper format.');
    const type = ext==='pdf'?'pdf':ext.startsWith('doc')?'doc':'image';
    if (type==='pdf' && new TextDecoder().decode(await file.slice(0,5).arrayBuffer())!=='%PDF-') return fail(415,'Invalid PDF file.');
    if (answer != null && (!(answer instanceof File)||answer.size<5||answer.size>25*1024*1024||
        new TextDecoder().decode(await answer.slice(0,5).arrayBuffer())!=='%PDF-')) return fail(415,'Select a valid answer key PDF.');
    if (!actor.isAdmin && (!standardPaperScopeMatches(actor,{board,board_id:board,grade,subject,stream}) ||
        (teacher_id && !actor.teacherIds.includes(teacher_id)))) return fail(403,'Test subject, class or teacher assignment is outside your scope.');
    const requestId=read('request_id');
    if(requestId&&!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId))return fail(400,'Invalid upload request. Refresh and retry.');
    const testId=requestId||crypto.randomUUID();
    const responseHeaders={'Cache-Control':'no-store'};
    const sameReceipt=(prior:any)=>prior?.id===testId&&prior.uploaded_by===actor.userId&&prior.title===title&&prior.subject===subject&&prior.grade===grade&&prior.stream===stream&&prior.board_id===board&&prior.due_date===due_date&&prior.duration_minutes===window.minutes&&prior.total_marks===marks&&(prior.teacher_id||null)===teacher_id&&prior.teacher_name===teacher_name&&prior.file_size_bytes===file.size&&prior.file_type===type&&(prior.instructions||null)===(read('instructions')||null)&&!!prior.has_answer_key===(answer instanceof File)&&prior.status==='published';
    const receipt=async()=>{const q=await actor.db.from('tests').select('*').eq('id',testId).maybeSingle();if(q.error)throw new Error('Receipt unavailable');return q.data;};
    if(requestId){const prior=await receipt();if(prior)return sameReceipt(prior)?Response.json({success:true,test:prior},{headers:responseHeaders}):fail(409,'Upload request conflicts with a previous test. Refresh your tests before trying again.');}

    const sanitize=(s:string)=>s.replace(/[^a-zA-Z0-9_.-]/g,'_').slice(0,160);
    const storageKey=`tests/${sanitize(grade)}/${sanitize(stream)}/${sanitize(subject)}/${testId}_${crypto.randomUUID()}_${sanitize(file.name)}`;
    const answerKey=answer instanceof File?`tests/${testId}/answer-key-${crypto.randomUUID()}.pdf`:null;
    const bucket=env.NOTES_BUCKET;
    const discard=async()=>{await Promise.all([storageKey,answerKey].filter((p):p is string=>!!p).map(p=>bucket.delete(p).catch(()=>{})));};
    try {
      if (!await bucket.put(storageKey,await file.arrayBuffer(),{httpMetadata:{contentType:formats[ext],contentDisposition:`inline; filename="${sanitize(file.name)}"`},customMetadata:{uploadedBy:actor.userId,testId,grade,stream,subject}})) throw new Error('Missing storage receipt');
      if (answer instanceof File && answerKey && !await bucket.put(answerKey,await answer.arrayBuffer(),{httpMetadata:{contentType:'application/pdf'},customMetadata:{uploadedBy:actor.userId,testId,type:'answer_key'}})) throw new Error('Missing answer-key receipt');
    } catch { await discard(); return fail(503,'Paper or answer-key upload failed. Please retry.'); }
    const now=new Date().toISOString();
    const record={
      id:testId,title,instructions:read('instructions')||null,board,board_id:board,subject,grade,stream,teacher_id,teacher_name,
      uploaded_by:actor.userId,uploaded_by_name:actor.profile.full_name||null,
      file_url:`/api/tests/view/${testId}`,file_path:storageKey,file_type:type,file_size_bytes:file.size,total_marks:marks,due_date,duration_minutes:window.minutes,
      published_at:now,created_at:now,status:'published',
      answer_key_url:answerKey?`/api/tests/answer-key/view/${testId}`:null,answer_key_path:answerKey,
      answer_key_name:answer instanceof File?answer.name.slice(0,180):null,has_answer_key:!!answerKey,
    };
    try {
      const {data,error}=await actor.db.from('tests').insert(record).select('*').single();
      if(error || data?.id!==testId || data.file_path!==storageKey){
        if(error?.code && /^[0-9A-Z]{5}$/.test(error.code)) await discard();
        if(requestId&&error?.code==='23505'){const prior=await receipt();if(sameReceipt(prior))return Response.json({success:true,test:prior},{headers:responseHeaders});}
        return fail(409,'Paper save not confirmed. Refresh before retrying.');
      }
      return Response.json({success:true,test:data},{headers:{'Cache-Control':'no-store'}});
    } catch { return fail(503,'Paper save not confirmed. Refresh before retrying.'); }
  } catch(error){return standardAccessError(error);}
}
