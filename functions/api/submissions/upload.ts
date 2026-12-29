import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveStandardActor, readStandardPaper, StandardAccessError, standardAccessError } from '../../_lib/standardTestAccess';

const formats:Record<string,string>={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const fail=(status:number,error:string)=>Response.json({error},{status,headers:{'Cache-Control':'no-store'}});

export async function onRequestPost({request,env}:EventContext<Env,any,any>):Promise<Response>{
  try{
    const actor=await resolveStandardActor(request,env);
    if(actor.role!=='student')throw new StandardAccessError(403,'Student access required.');
    let form:FormData;
    try{form=await request.formData();}catch{return fail(400,'Invalid form data payload.');}
    const file=form.get('file'),testId=form.get('test_id');
    if(!file||typeof file==='string'||!file.size||typeof testId!=='string'||!testId)return fail(400,'Select a non-empty answer file.');
    if(file.size>25*1024*1024)return fail(413,'Maximum file size is 25 MB.');
    const ext=file.name.split('.').pop()?.toLowerCase()||'';
    if(!Object.prototype.hasOwnProperty.call(formats,ext))return fail(415,'Unsupported answer format.');
    const fileType=ext==='pdf'?'pdf':ext.startsWith('doc')?'doc':'image';
    const access=await readStandardPaper(actor,testId);
    if(!access.canSubmit)return fail(409,'Submission window is not open or has closed.');
    if(!env.NOTES_BUCKET)return fail(503,'Answer storage unavailable. Please retry.');
    const {data:old,error:lookupError}=await actor.db.from('test_submissions').select('id,status,file_path,file_type,submitted_at').eq('test_id',testId).eq('student_id',actor.userId).maybeSingle();
    if(lookupError||old?.status==='graded'||(old&&!['pdf','image','doc'].includes(String(old.file_type))))return fail(409,'Cannot replace this submission. Refresh and retry.');
    const id=old?.id||crypto.randomUUID();
    const key='submissions/'+actor.userId+'/'+crypto.randomUUID()+'.'+ext;
    const bucket=env.NOTES_BUCKET;
    try{
      const receipt=await bucket.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:formats[ext]},customMetadata:{studentId:actor.userId,testId}});
      if(!receipt)return fail(503,'File storage did not confirm the upload.');
    }catch{return fail(503,'File could not be stored. Please retry.');}
    const discard=async(path:string)=>{try{await bucket.delete(path);}catch{console.warn('Submission storage cleanup pending');}};
    // Storage can take long enough for an administrator to close the paper.
    // Revalidate current identity/scope, schedule and exact paper before the
    // database CAS. The database's own write-time window guard is complementary.
    let latest;
    try{
      const freshActor=await resolveStandardActor(request,env);
      if(freshActor.userId!==actor.userId||freshActor.role!=='student')throw new StandardAccessError(403,'Student access changed.');
      latest=await readStandardPaper(freshActor,testId);
      if(!latest.canSubmit||latest.paper.file_path!==access.paper.file_path||latest.paper.due_date!==access.paper.due_date||
        latest.paper.total_marks!==access.paper.total_marks||latest.paper.duration_minutes!==access.paper.duration_minutes||Date.now()>latest.deadline)throw new StandardAccessError(409,'Assessment changed or closed during the upload.');
    }catch(err){await discard(key);return standardAccessError(err);}
    const record={test_id:testId,student_id:actor.userId,student_name:actor.profile.full_name||'Student',
      student_email:actor.email,file_url:'/api/submissions/view/'+id,file_path:key,file_type:fileType,
      file_size_bytes:file.size,submitted_at:new Date().toISOString(),status:'submitted'};
    try{
      const table=actor.db.from('test_submissions');
      let guarded=old?table.update(record).eq('id',id).eq('test_id',testId).eq('student_id',actor.userId)
        .eq('status',old.status).eq('file_type',old.file_type).eq('submitted_at',old.submitted_at):table.insert({...record,id});
      if(old)guarded=old.file_path==null?guarded.is('file_path',null):guarded.eq('file_path',old.file_path);
      const {data,error}=await guarded.select('*').single();
      if(error||data?.id!==id||data?.test_id!==testId||data?.student_id!==actor.userId||data?.file_path!==key||data?.status!=='submitted'){
        // Only clean up a definitely rejected write. A disconnected response
        // may actually have committed; never delete the acknowledged file.
        if(error?.code&&/^[A-Z0-9]{5}$/.test(error.code))await discard(key);
        return fail(409,'Submission not confirmed. Refresh before retrying.');
      }
      if(old?.file_path?.startsWith('submissions/')&&old.file_path!==key){
        const prior=await bucket.head(old.file_path).catch(()=>null);
        if(prior?.customMetadata?.studentId===actor.userId&&prior.customMetadata.testId===testId)await discard(old.file_path);
      }
      return Response.json({success:true,submission:data},{headers:{'Cache-Control':'no-store'}});
    }catch{return fail(503,'Submission not confirmed. Refresh before retrying.');}
  }catch(err){return standardAccessError(err);}
}
