import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveStandardActor, readOrdinarySubmission, readStandardPaper, standardAccessError } from '../../_lib/standardTestAccess';
import { captureSubmissionReview, submissionFileReviewKey } from '../../../src/lib/submissionReview';

const json = (body: Record<string,unknown>, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env } = context;
  let actor;
  try {actor=await resolveStandardActor(request,env);}
  catch(err){return standardAccessError(err);}
  const {db,userId}=actor;
  if(!['teacher','admin','super_admin'].includes(actor.role)) return json({error:'Teacher or administrator required.'},403);

  let body:any;
  try {body=await request.json();} catch {return json({error:'Invalid grading request.'},400);}
  const review=captureSubmissionReview(body?.review);
  if(!review || review.id!==body?.submission_id) return json({error:'Answer-sheet version missing. Refresh, reopen, and review the sheet before grading.'},409);
  // Do not accept written-exam grades here; they have their own rubric and revision guard.
  const marks=body.marks_obtained,max=body.max_marks;
  if(typeof marks!=='number'||!Number.isFinite(marks)||marks<0||
     typeof max!=='number'||!Number.isFinite(max)||max<=0||marks>max) return json({error:'Invalid marks.'},400);

  let actualPaper,actualSubmission;
  try{
    actualSubmission=await readOrdinarySubmission(actor,review.id);
    actualPaper=(await readStandardPaper(actor,actualSubmission.test_id)).paper;
  }catch(err){return standardAccessError(err);}
  if(actualSubmission.test_id!==review.test_id||actualSubmission.student_id!==review.student_id||
     Number(actualPaper.total_marks)!==max) return json({error:'Review or permitted mark range changed. Refresh and review again.'},409);

  const updateData={marks_obtained:marks,max_marks:max,teacher_feedback:body.teacher_feedback||null,
    status:'graded',graded_at:new Date().toISOString(),graded_by:userId};
  // The upload route guards its UPDATE by the existing file_path and status. This UPDATE
  // guards by the teacher's reviewed values in the same atomic statement, so either grading
  // or replacement can win, never grading a different file.
  let guarded=db.from('test_submissions').update(updateData)
    .eq('id',review.id).eq('test_id',review.test_id).eq('student_id',review.student_id)
    .eq('file_type',review.file_type).eq('submitted_at',review.submitted_at).eq('status',review.status);
  guarded=review.file_path===null?guarded.is('file_path',null):guarded.eq('file_path',review.file_path);
  guarded=review.graded_at===null?guarded.is('graded_at',null):guarded.eq('graded_at',review.graded_at);
  const {data,error}=await guarded.select('*').single();
  if(error || data?.id!==review.id || data.test_id!==review.test_id || data.student_id!==review.student_id ||
    data.file_type!==review.file_type || submissionFileReviewKey(data)!==submissionFileReviewKey(review) ||
    data.status!=='graded'||Number(data.marks_obtained)!==marks||Number(data.max_marks)!==max||data.graded_by!==userId) {
    return json({error:'Grade not confirmed. The answer sheet or grade may have changed. Refresh and review again.'},409);
  }
  return json({success:true,submission:data});
}
