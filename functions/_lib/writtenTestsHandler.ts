import { readWrittenExamSchedules, withinWrittenSchedule } from './writtenScheduleAccess';
import type { Env } from '../env';
import { normalizeBoardKey, normalizeGradeKey } from '../../src/lib/taxonomy';
import {
  createSafeSupabaseClient,
  extractBearerToken,
  resolveAuthenticatedSupabaseClient,
} from './supabaseAuth';

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function resolveAdminActor(
  request: Request,
  env: Env | Record<string, any>
): Promise<{ db: any; userId: string; role: string; isAdmin: boolean } | { response: Response }> {
  const token = extractBearerToken(request);
  if (!token) {
    return { response: json({ error: 'Unauthorized: Missing sign-in token. Please sign in again.' }, 401) };
  }

  const authResolution = resolveAuthenticatedSupabaseClient(request, env as Env);
  if (!authResolution.auth) {
    return {
      response: json(
        {
          error:
            authResolution.errorMessage ||
            'Server database configuration is incomplete. Unable to verify session.',
          missingVars: authResolution.missingVars,
        },
        500
      ),
    };
  }

  const { supabase: userClient } = authResolution.auth;
  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { response: json({ error: 'Unauthorized: Session expired or invalid. Please sign in again.' }, 401) };
  }
  const userId = userData.user.id;

  const serviceRes = createSafeSupabaseClient(env as Env, request, {
    useServiceRole: true,
    forwardAuthHeader: false,
  });
  if (!serviceRes.supabase || !serviceRes.usingServiceRole) return {response:json({error:'Written exam service unavailable'},503)};
  const db: any = serviceRes.supabase;

  const { data: profile, error: profErr } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  if (profErr) {
    return { response: json({ error: `Unable to verify account role: ${profErr.message}` }, 500) };
  }

  const role = String(profile?.role || '').trim().toLowerCase();
  const isAdmin = role === 'admin' || role === 'super_admin';
  return { db, userId, role, isAdmin };
}

export async function handleWrittenTestsRequest(
  request: Request,
  env: Env | Record<string, any>,
  normalizedPath: string,
  memoryStore?: Map<string, any>
): Promise<Response> {
  const method = request.method.toUpperCase();

  if (normalizedPath.startsWith('/api/written-submissions')) {
    const actor = await resolveAdminActor(request,env);
    if ('response' in actor) return actor.response;
    try { return await submissions(request,normalizedPath,actor,env); }
    catch {return json({error:'Could not verify written submissions'},503);}
  }

  // GET /api/written-tests
  if (method === 'GET' && normalizedPath === '/api/written-tests') {
    const actor = await resolveAdminActor(request,env);
    if ('response' in actor) return actor.response;
    try {
      const allowed = await scopeFor(actor);
      const {data: rows,error} = await actor.db.from('tests').select('*')
        .in('file_type',['short_question_proctored','long_question_proctored']);
      if(error || !rows) throw Error();
      const scoped=rows.filter(allowed);
      const includeCounts=new URL(request.url).searchParams.get('grading_counts')==='1'&&
        (actor.isAdmin||actor.role==='teacher');
      // Written answers are deliberately API-only. Read only staff-authorized
      // grading metadata, in bounded pages rather than loading answer content.
      // Verify exact count and unique IDs so a capped or incomplete response
      // cannot make the queue look empty. Never expose staff counts to students.
      const counts=new Map<string,{submissions_count:number;graded_count:number}>();
      if(includeCounts){
        for(const row of scoped)counts.set(row.id,{submissions_count:0,graded_count:0});
        const ids=[...counts.keys()];
        const pageSize=500;
        for(let chunk=0;chunk<ids.length;chunk+=80){
          const testIds=ids.slice(chunk,chunk+80);
          const allowedIds=new Set(testIds);
          const seen=new Set<string>();
          let expected:number|null=null;
          for(let offset=0;;offset+=pageSize){
            const result=await actor.db.from('test_submissions').select('id,test_id,status',{count:'exact'})
              .in('test_id',testIds).in('file_type',['short_written','long_written'])
              .in('status',['submitted','graded']).order('id',{ascending:true}).range(offset,offset+pageSize-1);
            if(result.error||!Array.isArray(result.data)||!Number.isSafeInteger(result.count)||result.count<0||
              (expected!==null&&result.count!==expected))throw Error('Grading counts unavailable');
            expected=Number(result.count);
            if(result.data.length!==Math.min(pageSize,expected-offset))throw Error('Grading counts incomplete');
            for(const row of result.data){
              if(typeof row.id!=='string'||seen.has(row.id)||!allowedIds.has(row.test_id)||
                !['submitted','graded'].includes(row.status))throw Error('Grading counts invalid');
              seen.add(row.id);
              const count=counts.get(row.test_id)!;
              count.submissions_count++;
              if(row.status==='graded')count.graded_count++;
            }
            if(seen.size===expected)break;
          }
        }
      }
      const schedules=actor.role==='student'?await readWrittenExamSchedules(actor.db,scoped):null;
      const map = new Map();
      for(const row of scoped) {
        const canView=actor.role!=='student'||(Date.now()<=paperDeadline(row.due_date)&&!!schedules&&withinWrittenSchedule(schedules,row,Date.now(),withinPublishedSession));
        const parsed = decode(row.instructions);
              map.set(row.id, {
                id: row.id,
                title: row.title,
                type: parsed.test_type || (row.file_type === 'short_question_proctored' ? 'short_question' : 'long_question'),
                test_type:parsed.test_type,
                subject: row.subject,
                grade: String(row.grade || '9'),
                stream: row.stream || 'all',
                board: row.board || 'fbise',
                due_date: row.due_date || new Date().toISOString(),
                duration_minutes: row.duration_minutes || 45,
                total_marks: row.total_marks || 25,
                pass_marks: row.pass_marks || 10,
                questions: actor.isAdmin ? parsed.questions : canView ? (parsed.questions || []).map(({id,type,question,question_text,marks}:any)=>({id,type,question,question_text,marks})) : [],
                instructions: canView ? parsed.user_instructions || '' : '',
                status: row.status === 'published' && row.published_at ? 'published' : 'draft',
                created_at: row.created_at || new Date().toISOString(),
                published_at: row.published_at || null,
                created_by: row.uploaded_by || '',
                created_by_name: 'Admin',
                is_proctored: true,
                file_type: row.file_type,
                ...(includeCounts?counts.get(row.id):{}),
              });
      }
      return json({tests:Array.from(map.values())});
    } catch {return json({error:'Tests unavailable'},503);}
  }

  // POST /api/written-tests
  if (method === 'POST' && normalizedPath === '/api/written-tests') {
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can create or modify written tests.' }, 403);
    }

    let body: any = null;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'Invalid JSON payload.' }, 400);
    }

    if (!body?.id || !body?.title || !body?.subject) {
      return json({ error: 'id, title, and subject are required.' }, 400);
    }

    const prior = await actor.db.from('tests').select('id,file_type').eq('id',body.id).maybeSingle();
    if(prior.error || (prior.data && !['short_question_proctored','long_question_proctored'].includes(prior.data.file_type))) return json({error:'Existing paper preserved'},409);
    if (!['draft','published'].includes(body.status)) return json({error:'Invalid status'},400);
    if (body.status === 'published' && !validPaper(body)) return json({error:'Incomplete or invalid paper'},400);
    try {
      const { data: saved, error } = await actor.db.from('tests').upsert(
        {
          id: body.id,
          title: body.title,
          subject: body.subject,
          grade: body.grade || '9',
          stream: body.stream || null,
          board: body.board || 'fbise',
          due_date: body.due_date || new Date().toISOString(),
          duration_minutes: body.duration_minutes || 45,
          total_marks: body.total_marks || 25,
          pass_marks: body.pass_marks || 10,
          file_type: body.type === 'short_question' ? 'short_question_proctored' : 'long_question_proctored',
          file_url: '',
          published_at: body.status === 'published' ? new Date().toISOString() : null,
          status: body.status || 'draft',
          instructions: JSON.stringify({
            test_type: body.type,
            is_proctored: true,
            is_written_camera: true,
            questions: body.questions || [],
            user_instructions: body.instructions || '',
          }),
          uploaded_by: actor.userId,
          created_at: body.created_at || new Date().toISOString(),
        },
        { onConflict: 'id' }
      ).select('*').single();
      if (error || saved?.id !== body.id || saved.status !== (body.status || 'draft') ||
          JSON.stringify(JSON.parse(saved.instructions).questions) !== JSON.stringify(body.questions || [])) {
        return json({error:'Paper save not confirmed'},502);
      }
      return json({success:true,test:body});
    } catch { return json({error:'Could not save paper'},503); }
  }

  // POST /api/written-tests/publish/:id
  const publishMatch = /^\/api\/written-tests\/publish\/([^/]+)$/.exec(normalizedPath);
  if (method === 'POST' && publishMatch?.[1]) {
    const testId = decodeURIComponent(publishMatch[1]);
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can publish written tests.' }, 403);
    }

    const {data: paper,error: readError} = await actor.db.from('tests').select('*').eq('id',testId).single();
    if(readError || !paper || !['short_question_proctored','long_question_proctored'].includes(paper.file_type)) return json({error:'Paper unavailable'},503);
    if (!validPaper({...paper,questions:decode(paper.instructions).questions})) return json({error:'Invalid paper'},400);
    const {data: receipt,error} = await actor.db.from('tests')
      .update({status:'published',published_at:new Date().toISOString()})
      .eq('id',testId).eq('instructions',paper.instructions).select('id,status,published_at').single();
    if(error || receipt?.id !== testId || receipt.status !== 'published' || !receipt.published_at) return json({error:'Publication unconfirmed'},409);
    return json({ success: true, id: testId, status: 'published' });
  }

  // DELETE /api/written-tests/:id
  const deleteMatch = /^\/api\/written-tests\/([^/]+)$/.exec(normalizedPath);
  if (method === 'DELETE' && deleteMatch?.[1]) {
    const testId = decodeURIComponent(deleteMatch[1]);
    const actor = await resolveAdminActor(request, env);
    if ('response' in actor) return actor.response;
    if (!actor.isAdmin) {
      return json({ error: 'Forbidden: Only administrators can delete tests.' }, 403);
    }

    const url = new URL(request.url);
    const forceDelete =
      url.searchParams.get('force') === 'true' || url.searchParams.get('confirmed') === 'true';

    const target = await actor.db.from('tests').select('id,file_type').eq('id',testId).maybeSingle();
    if(target.error || !target.data || !['short_question_proctored','long_question_proctored'].includes(target.data.file_type)) return json({error:'Written paper unavailable'},404);
    const subCountRes = await actor.db
      .from('test_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('test_id', testId);

    if (subCountRes.error || subCountRes.count == null) {
      return json({ error: 'Could not verify existing student submissions.' }, 500);
    }
    const submissionCount = Number(subCountRes.count || 0);

    if (submissionCount > 0 || forceDelete) return json({error:'Paper has submissions or requires administrative review; no existing answers were deleted.',code:'HAS_SUBMISSIONS',submissionCount,canForceDelete:false},409);
    const receipt=await actor.db.rpc('delete_empty_written_test',{p_test_id:testId});
    if(receipt.error || receipt.data!==true) return json({error:'Deletion not confirmed; existing records retained'},409);
    const answerCount=0;

    if (memoryStore) {
      memoryStore.delete(testId);
    }

    return json({
      success: true,
      deletedId: testId,
      removedSubmissions: forceDelete ? submissionCount : 0,
      removedAnswers: forceDelete ? answerCount : 0,
    });
  }

  return json({ error: 'Method or route not found.' }, 404);
}

type Actor = {db:any;userId:string;isAdmin:boolean;role:string};
const decode = (value:any) => typeof value==='string' ? JSON.parse(value) : value || {};
const norm = (v:unknown) => String(v ?? '').trim().toLowerCase();
const grade = normalizeGradeKey;
const board = normalizeBoardKey;
export function validPaper(t:any) {
  const q=t.questions;
  return Boolean(t.board && t.grade && t.subject && t.title && Number.isFinite(Date.parse(t.due_date)) &&
    Number(t.duration_minutes)>0 && Array.isArray(q) && q.length &&
    q.every((x:any)=>x?.id && norm(x.question || x.question_text) && Number(x.marks)>0) &&
    new Set(q.map((x:any)=>x.id)).size===q.length &&
    q.reduce((sum:number,x:any)=>sum+Number(x.marks),0)===Number(t.total_marks));
}
export function matchesOffering(t:any,o:any) {
  return Boolean(o?.class?.id && o.class.id===o.class_id && t.board && t.grade && t.subject &&
    (!t.class_id || t.class_id===o.class_id) &&
    [o.class.board?.name,o.class.board_id].some(b=>board(b)===board(t.board)) &&
    grade(t.grade)===grade(o.class.grade) && norm(t.subject)===norm(o.subject?.name) &&
    ((!t.stream || ['all','general'].includes(norm(t.stream))) || (o.stream_id && [o.stream_id,o.stream?.name].some(v=>norm(v) && norm(v)===norm(t.stream)))));
}
export async function scopeFor(actor:Actor) {
  if(actor.isAdmin) return () => true;
  const fields='*,class:classes(*,board:boards(*)),subject:subjects(*),stream:streams(*)';
  let offerings:any[];
  if(actor.role==='teacher'){
    const teacher=await actor.db.from('teachers').select('id,user_id').eq('user_id',actor.userId);
    if(teacher.error || !Array.isArray(teacher.data)) throw Error('Teacher not linked');
    const ids=[...new Set([actor.userId,...teacher.data.map((t:any)=>t.id)])];
    const result=await actor.db.from('class_offerings').select(fields).in('teacher_id',ids);
    if(result.error) throw result.error;
    offerings=result.data;
  } else if(actor.role==='student'){
    const result=await actor.db.from('enrollments').select('offering:class_offerings('+fields+')').eq('student_id',actor.userId);
    if(result.error) throw result.error;
    offerings=result.data.map((r:any)=>r.offering);
  } else return () => false;
  return (t:any)=>t.status==='published' && !!t.published_at && offerings.some(o=>matchesOffering(t,o));
}
export function applyMarks(row:any,paper:any,grades:any,now:number) {
  const feedback=decode(row.feedback);
  const answers=feedback.answers;
  const questions=decode(paper.instructions).questions;
  const start=Date.parse(row.submitted_at);
  if(row.status!=='submitted'||!Number.isFinite(start)||now<start||now-start>=(row.auto_extended===true?2:1)*86400000 ||
     !Array.isArray(answers)||!answers.length||!Array.isArray(grades)||grades.length!==answers.length||
     new Set(answers.map(a=>a.question_id)).size!==answers.length) return null;
  let score=0;
  const marked=[];
  for(const a of answers) {
    const g=grades.find(x=>x?.question_id===a.question_id);
    const q=questions?.find((x:any)=>x.id===a.question_id);
    if(!q||!Number.isFinite(Number(q.marks))||!Number.isFinite(g?.marks_awarded)||g.marks_awarded<0||g.marks_awarded>Number(q.marks)) return null;
    score+=g.marks_awarded;
    marked.push({...a,marks_awarded:g.marks_awarded,remarks:String(g.remarks??'')});
  }
  if(!(score<=Number(paper.total_marks))) return null;
  return {score,feedback:JSON.stringify({...feedback,answers:marked})};
}
export async function writtenAnswerRevision(row:any):Promise<string>{
  // Bind to the exact persisted feedback (including immutable answer-photo keys),
  // submission identity, time, and grade state. Never send a bulky feedback snapshot
  // back in the grade request just to compare it.
  const bytes=new TextEncoder().encode(JSON.stringify([row.id,row.test_id,row.student_id,row.submitted_at,row.status,row.feedback]));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
async function present(row:any,paper:any){
  const f=decode(row.feedback);
  return {...row,answer_revision:await writtenAnswerRevision(row),board:paper.board,grade:String(paper.grade),stream:paper.stream,subject:paper.subject,total_marks:row.max_marks,answers:f.answers,test_title:paper.title,test_type:f.test_type,final_score:row.marks_obtained};
}
async function submissions(req:Request,path:string,actor:Actor,env:any){
  const db=actor.db;
  if(path==='/api/written-submissions/audit-logs' && req.method==='GET'){
    if(!actor.isAdmin) return json({error:'Admin only'},403);
    const {data,error}=await db.from('exam_purge_audit_logs').select('*').order('purged_at',{ascending:false});
    if(error) throw error;
    return json({audit_logs:data});
  }
  if(path==='/api/written-submissions/submit' && req.method==='POST'){
    if(actor.role!=='student') return json({error:'Student access required'},403);
    return submitWritten(req,actor,env);
  }
  const grading=path==='/api/written-submissions/grade' && req.method==='POST';
  if(!grading && !(path==='/api/written-submissions' && req.method==='GET')) return json({error:'Unknown request'},404);
  if(!actor.isAdmin && actor.role!=='teacher' && (grading || actor.role!=='student')) return json({error:'Forbidden'},403);
  const allowed=await scopeFor(actor);
  const selectedId=!grading?new URL(req.url).searchParams.get('test_id'):null;
  if(selectedId!==null){
    if(!selectedId||selectedId.length>180)return json({error:'Invalid assessment'},400);
    // A selected paper is verified before loading any answer body. The former
    // all-history query could be capped before the selected paper was reached.
    const paper=await db.from('tests').select('*').eq('id',selectedId)
      .in('file_type',['short_question_proctored','long_question_proctored']).maybeSingle();
    if(paper.error)throw paper.error;
    if(!paper.data||!allowed(paper.data))return json({submissions:[]});
    const rows:any[]=[];
    const seen=new Set<string>();
    const pageSize=250;
    let expected:number|null=null;
    for(let offset=0;;offset+=pageSize){
      let page=db.from('test_submissions').select('*',{count:'exact'}).eq('test_id',selectedId)
        .in('file_type',['short_written','long_written']);
      if(!actor.isAdmin&&actor.role==='student')page=page.eq('student_id',actor.userId);
      const result=await page.order('id',{ascending:true}).range(offset,offset+pageSize-1);
      if(result.error||!Array.isArray(result.data)||!Number.isSafeInteger(result.count)||result.count<0||
        (expected!==null&&result.count!==expected))throw Error('Selected submissions unavailable');
      expected=Number(result.count);
      if(result.data.length!==Math.min(pageSize,expected-offset))throw Error('Selected submissions incomplete');
      for(const row of result.data){
        if(typeof row.id!=='string'||seen.has(row.id)||row.test_id!==selectedId||
          (!actor.isAdmin&&actor.role==='student'&&row.student_id!==actor.userId))
          throw Error('Selected submissions invalid');
        seen.add(row.id);rows.push(row);
      }
      if(seen.size===expected)break;
    }
    return json({submissions:await Promise.all(rows.map(row=>present(row,paper.data)))});
  }
  const body:any=grading?await req.json():null;
  let query=db.from('test_submissions').select('*').in('file_type',['short_written','long_written']);
  if(grading) query=query.eq('id',body.submission_id);
  if(!actor.isAdmin && actor.role==='student') query=query.eq('student_id',actor.userId);
  const {data:rows,error}=await query;
  if(error) throw error;
  if(!rows.length) return grading?json({error:'Unavailable'},404):json({submissions:[]});
  const tests=await db.from('tests').select('*').in('id',Array.from(new Set(rows.map((r:any)=>r.test_id))));
  if(tests.error) throw tests.error;
  const papers=new Map<string,any>(tests.data.filter(allowed).map((p:any)=>[p.id,p]));
  const scoped=rows.filter((r:any)=>papers.has(r.test_id));
  if(!grading) return json({submissions:await Promise.all(scoped.map((row:any)=>present(row,papers.get(row.test_id))))});
  const row=scoped[0];
  if(!row) return json({error:'Outside assigned class'},403);
  if(typeof body.answer_revision!=='string' || body.answer_revision!==await writtenAnswerRevision(row))
    return json({error:'Answer sheet changed or review expired. Refresh and review the latest answers before grading.'},409);
  const marks=applyMarks(row,papers.get(row.test_id),body.per_question_grades,Date.now());
  if(!marks) return json({error:'Invalid grades or grading window closed'},409);
  const {data:saved,error:writeError}=await db.from('test_submissions')
    .update({marks_obtained:marks.score,feedback:marks.feedback,status:'graded',graded_at:new Date().toISOString(),graded_by:actor.userId,teacher_feedback:String(body.teacher_feedback??'')})
    .eq('id',row.id).eq('status','submitted').eq('test_id',row.test_id).eq('student_id',row.student_id).eq('submitted_at',row.submitted_at).eq('feedback',row.feedback)
    .select('*').single();
  if(writeError || saved?.id!==row.id || saved.status!=='graded' || Number(saved.marks_obtained)!==marks.score || saved.feedback!==marks.feedback)
    return json({error:'Grade unconfirmed. Refresh before retrying.'},409);
  return json({submission:await present(saved,papers.get(saved.test_id))});
}

export function paperDeadline(value:unknown){
  const text=String(value??'');
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text)?text+'T23:59:59.999+05:00':text);
}
export async function submitWritten(req:Request,actor:Actor,env:any){
  const db=actor.db, body:any=await req.json();
  if(typeof body.id!=='string'||body.id.length>150||typeof body.test_id!=='string'||!Array.isArray(body.answers)) return json({error:'Invalid submission'},400);
  const paper=await db.from('tests').select('*').eq('id',body.test_id).maybeSingle();
  const allowed=await scopeFor(actor);
  if(paper.error||!paper.data||!['short_question_proctored','long_question_proctored'].includes(paper.data.file_type)||!allowed(paper.data)) return json({error:'Paper unavailable'},403);
  const row=paper.data, meta=decode(row.instructions), questions=meta.questions;
  if(!Array.isArray(questions)||!questions.length||body.answers.length!==questions.length||!env.NOTES_BUCKET) return json({error:'Incomplete submission'},400);
  const answers=[];
  for(const q of questions){
    const matches=body.answers.filter((a:any)=>a?.question_id===q.id);
    if(matches.length!==1) return json({error:'Incomplete answer sheet'},400);
    const a=matches[0], key=String(a.r2_key??'');
    if(!/^written-answers\/[a-f0-9-]{36}$/.test(key)) return json({error:'Answer photo unavailable'},400);
    const object=await env.NOTES_BUCKET.head(key);
    if(!object||object.customMetadata?.owner!==actor.userId||object.customMetadata?.testId!==row.id||object.customMetadata?.question!==String(q.id)) return json({error:'Answer photo unavailable'},403);
    answers.push({question_id:q.id,question_text:q.question||q.question_text,max_marks:Number(q.marks),question_type:q.type,photo_url:'/api/exam-submissions/photo/'+key.split('/').at(-1),r2_key:key});
  }
  const feedback=JSON.stringify({answers,test_type:meta.test_type||'long_question',test_title:row.title});
  const prior=await db.from('test_submissions').select('*').eq('id',body.id).maybeSingle();
  if(prior.error)return json({error:'Submission status unavailable'},503);
  if(prior.data){
    if(prior.data.student_id!==actor.userId||prior.data.test_id!==row.id||prior.data.feedback!==feedback) return json({error:'Existing submission preserved'},409);
    return json({submission:await present(prior.data,row)});
  }
  const existing=await db.from('test_submissions').select('id').eq('test_id',row.id).eq('student_id',actor.userId).in('file_type',['short_written','long_written']).maybeSingle();
  if(existing.error)return json({error:'Submission status unavailable'},503);
  if(existing.data)return json({error:'A submission already exists for this paper'},409);
  let schedules;
  try { schedules=await readWrittenExamSchedules(db,[row]); } catch { return json({error:'Exam schedule unavailable'},503); }
  const now=Date.now();
  const deadline=paperDeadline(row.due_date);
  if(!Number.isFinite(deadline)||now>deadline||!withinWrittenSchedule(schedules,row,now,withinPublishedSession)) return json({error:'Submission deadline passed'},409);
  const profile=await db.from('profiles').select('full_name').eq('id',actor.userId).single();
  if(profile.error||!profile.data)return json({error:'Student record unavailable'},503);
  const {data,error}=await db.from('test_submissions').insert({id:body.id,test_id:row.id,student_id:actor.userId,student_name:profile.data.full_name,file_url:'',file_type:row.file_type==='short_question_proctored'?'short_written':'long_written',status:'submitted',max_marks:row.total_marks,submitted_at:new Date().toISOString(),time_spent_seconds:Math.max(0,Math.min(Number(row.duration_minutes)*60||0,Number(body.time_spent_seconds)||0)),feedback}).select('*').single();
  if(error||data?.id!==body.id||data.student_id!==actor.userId||data.feedback!==feedback||data.status!=='submitted')return json({error:'Submission not confirmed; please retry the same attempt'},503);
  return json({submission:await present(data,row)});
}

export function withinPublishedSession(sessions:any[],paper:any,now:number){
  if(!sessions.length)return true;
  const matching=sessions.filter(s=>board(s.board_id||s.board)===board(paper.board)&&grade(s.grade)===grade(paper.grade)&&norm(s.subject)===norm(paper.subject)&&[norm(paper.stream),'all','general',''].includes(norm(s.stream)));
  return matching.some(s=>{if(!['published','live'].includes(s.status))return false;const start=Date.parse(s.starts_at||(s.session_date&&s.start_time?`${s.session_date}T${s.start_time}+05:00`:''));const end=Date.parse(s.ends_at||(s.session_date&&s.end_time?`${s.session_date}T${s.end_time}+05:00`:''));return Number.isFinite(start)&&Number.isFinite(end)&&start<=now&&now<=end;});
}
