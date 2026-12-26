import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../../env';
import { resolveStandardActor, readOrdinarySubmission, standardAccessError } from '../../../_lib/standardTestAccess';
import { submissionFileReviewKey } from '../../../../src/lib/submissionReview';

export async function onRequestGet(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env, params } = context;
  const submissionId = Array.isArray(params.submissionId) ? params.submissionId[0] : params.submissionId;
  if (!submissionId) {
    return new Response('Submission ID missing', { status: 400 });
  }

  let submission,actor;
  try{
    actor=await resolveStandardActor(request,env);
    submission=await readOrdinarySubmission(actor,submissionId);
  }catch(err){return standardAccessError(err);}
  if(!submission.file_path||!String(submission.file_path).startsWith('submissions/')||String(submission.file_path).split('/').some((part:string)=>part==='.'||part==='..')){
    return new Response('Submission not found',{status:404,headers:{'Cache-Control':'no-store'}});
  }

  const expected = new URL(request.url).searchParams.get('review');
  if (expected !== null && expected !== submissionFileReviewKey(submission)) {
    return new Response('Answer sheet changed. Refresh and review again.', {status:409,headers:{'Cache-Control':'no-store'}});
  }

  if (!env.NOTES_BUCKET) {
    return new Response('Storage bucket unavailable', { status: 503 });
  }

  const object = await env.NOTES_BUCKET.get(submission.file_path);
  if (!object) {
    return new Response('Submission file not found in storage', { status: 404 });
  }

  const cleanName = (submission.student_name || 'student_submission').replace(/[^a-zA-Z0-9_\-\.]/g, '_');


  const metadata=object.customMetadata;
  if((metadata?.studentId&&metadata.studentId!==submission.student_id)||
    (metadata?.testId&&metadata.testId!==submission.test_id)) {
    return new Response('Submission file unavailable',{status:404,headers:{'Cache-Control':'no-store'}});
  }

  // Legacy R2 answer paths pre-date the student-prefixed key layout. The
  // verified submission row is authoritative; require an unambiguous pointer
  // if old storage has no identity metadata.
  if(!metadata?.studentId||!metadata?.testId){
    const result=await actor.db.from('test_submissions').select('id').eq('file_path',submission.file_path);
    if(result.error||!Array.isArray(result.data)||result.data.length!==1||result.data[0].id!==submissionId){
      return new Response('Submission file unavailable',{status:404,headers:{'Cache-Control':'no-store'}});
    }
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers as any);
  const formats: Record<string,string> = {pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', doc:'application/msword', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
  const suffix = String(submission.file_path).split('.').pop()?.toLowerCase() || '';
  const ext = Object.prototype.hasOwnProperty.call(formats,suffix) ? suffix : submission.file_type === 'pdf' ? 'pdf' : submission.file_type === 'doc' ? 'doc' : 'jpg';
  headers.set('Content-Type',formats[ext]);
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Cache-Control','private, no-store');
  headers.set('Content-Disposition', `attachment; filename="${cleanName}_answer_sheet.${ext}"`);

  headers.set('Content-Length', `${object.size}`);

  return new Response(object.body as any, {
    status: 200,
    headers: headers as any,
  });
}
