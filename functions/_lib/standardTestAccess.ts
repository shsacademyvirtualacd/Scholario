import type { Env } from '../env';
import { createSafeSupabaseClient, extractBearerToken, resolveAuthenticatedSupabaseClient, resolveSupabaseRuntimeConfig } from './supabaseAuth';
import { normalizeBoardKey, normalizeGradeKey } from '../../src/lib/taxonomy';
import { normalizeStream } from '../../src/lib/streamUtils';
import { readCompleteDirectory } from '../../src/lib/adminDirectory';
import { importedExamBounds, isImportedExamOpen } from '../../src/lib/importedExamWindow';
import { readWrittenExamSchedules } from './writtenScheduleAccess';
import { parseTestDeadline, directTestWindow } from '../../src/lib/testDeadline';

type Row = Record<string, any>;
const trim=(value:unknown)=>String(value??'').trim();
const norm=(value:unknown)=>trim(value).toLowerCase();
const ordinaryTypes=['pdf','image','doc'];
const boardOf=(row:Row)=>normalizeBoardKey(row.board_id||row.board);
const paperStream=(row:Row)=>normalizeStream(row.stream);
const scopeFields='*,class:classes(*,board:boards(*)),subject:subjects(*),stream:streams(*)';
const sameScope=(row:Row,paper:Row)=>!!boardOf(row)&&boardOf(row)===boardOf(paper)&&
  !!normalizeGradeKey(row.grade)&&normalizeGradeKey(row.grade)===normalizeGradeKey(paper.grade)&&
  !!norm(row.subject)&&norm(row.subject)===norm(paper.subject)&&
  (paperStream(paper)==='general'||paperStream(row)===paperStream(paper))&&
  (!row.class_id||!paper.class_id||row.class_id===paper.class_id);
export class StandardAccessError extends Error {
  constructor(public status:number,message:string){super(message);}
}
export function standardAccessError(err:unknown):Response {
  const error=err instanceof StandardAccessError?err:new StandardAccessError(503,'Assessment temporarily unavailable. Please retry.');
  return Response.json({error:error.message},{status:error.status,headers:{'Cache-Control':'no-store'}});
}
const unavailable=()=>new StandardAccessError(503,'Assessment access could not be verified. Please retry.');
const forbidden=()=>new StandardAccessError(403,'Assessment unavailable for this account.');

export interface StandardActor {
  db:any; userClient:any; userId:string; role:string; isAdmin:boolean; profile:Row; email:string|null;
  teacherIds:string[]; offerings:Row[];
}
export function isOrdinaryTest(row:Row|null|undefined):row is Row {
  return !!row&&ordinaryTypes.includes(norm(row.file_type));
}
export function isOrdinaryPublished(paper:Row):boolean {
  // Ordinary legacy uploader sets published_at but leaves status nullable.
  // Explicit draft or otherwise nonpublished states never count as legacy.
  const status=norm(paper.status);
  return (!status||status==='published'||status==='live')&&Number.isFinite(Date.parse(trim(paper.published_at)));
}
export const standardPaperDeadline = parseTestDeadline;
async function checkedRows(result:any):Promise<Row[]> {
  if(result.error||!Array.isArray(result.data)||result.data.length>=1000)throw unavailable();
  return result.data;
}

async function loadOfferings(db:any,userId:string,role:string,profile:Row):Promise<{offerings:Row[];teacherIds:string[]}> {
  if(role==='student'){
    const rows=await checkedRows(await db.from('enrollments').select('offering:class_offerings('+scopeFields+')').eq('student_id',userId).is('retired_at',null));
    const enrolled=rows.map(row=>row.offering).filter(Boolean).map(offering=>({...offering,_verifiedEnrollment:true}));
    const plan=norm(profile.plan_type);
    // Legacy paid all-subject profiles may not yet have individual enrollment
    // rows. Keep the current authoritative class/stream/subject access without
    // trusting browser caches. Unknown plans receive only verified enrollments.
    if(profile.class_id&&!profile.admin_academic_plan_managed_at&&['all','all_subjects','custom'].includes(plan)){
      const extras=await checkedRows(await db.from('class_offerings').select(scopeFields).eq('class_id',profile.class_id));
      const known=new Set(enrolled.map(o=>o.id));
      enrolled.push(...extras.filter(o=>!known.has(o.id)).map(o=>({...o,_verifiedEnrollment:false})));
    }
    return {offerings:enrolled,teacherIds:[]};
  }
  if(role==='teacher'){
    const teachers=await checkedRows(await db.from('teachers').select('id,user_id,is_active,directory_archived_at').eq('user_id',userId));
    const active=teachers.filter(t=>t.is_active!==false&&!t.directory_archived_at);
    if(teachers.length&&!active.length)throw forbidden();
    const teacherIds=[...new Set([userId,...active.map(t=>trim(t.id)).filter(Boolean)])];
    const offerings=await checkedRows(await db.from('class_offerings').select(scopeFields).in('teacher_id',teacherIds));
    return {offerings,teacherIds};
  }
  return {offerings:[],teacherIds:[]};
}

export async function resolveStandardActor(request:Request,env:Env|Record<string,any>):Promise<StandardActor> {
  const token=extractBearerToken(request);
  if(!token)throw new StandardAccessError(401,'Please sign in again.');
  // Privileged database URL and key must come from trusted server config,
  // never a client-provided issuer or X-Supabase-Url header.
  const trusted=resolveSupabaseRuntimeConfig(env,undefined);
  if(!trusted.supabaseUrl||trusted.missingVars.length)throw unavailable();
  const auth=resolveAuthenticatedSupabaseClient(request,env as Env).auth;
  if(!auth)throw unavailable();
  const userClient:any=auth.supabase;
  const {data:account,error:userError}=await userClient.auth.getUser(token);
  const userId=account?.user?.id;
  if(userError||!userId)throw new StandardAccessError(401,'Please sign in again.');
  const service=createSafeSupabaseClient(env as Env,undefined,{useServiceRole:true,forwardAuthHeader:false});
  if(!service.supabase||!service.usingServiceRole)throw unavailable();
  const db:any=service.supabase;
  const {data:profile,error:profileError}=await db.from('profiles').select('id,role,full_name,board_id,class_id,stream_id,stream,subjects,plan_type,admin_academic_plan_managed_at,stream_obj:streams(name)').eq('id',userId).maybeSingle();
  if(profileError)throw unavailable();
  const role=norm(profile?.role),isAdmin=['admin','super_admin'].includes(role);
  if(!profile||!['student','teacher','admin','super_admin'].includes(role))throw forbidden();
  if(role==='student'){
    // Preserve the existing paid/scholarship/suspension section policy even
    // though trusted server reads are necessary to detect hidden schedules.
    const entitlement=await userClient.rpc('sch_student_section_allowed',{section:'tests'});
    if(entitlement.error)throw unavailable();
    if(entitlement.data!==true)throw forbidden();
  }
  const scope=await loadOfferings(db,userId,role,profile);
  return {db,userClient,userId,role,isAdmin,profile,email:typeof account.user.email==='string'?account.user.email:null,...scope};
}

function offeringMatches(actor:StandardActor,paper:Row,o:Row):boolean {
  if(!o?.class||trim(o.class.id)!==trim(o.class_id)||!boardOf(paper)||!normalizeGradeKey(paper.grade)||!norm(paper.subject))return false;
  if(boardOf(paper)!==normalizeBoardKey(o.class.board_id||o.class.board?.id||o.class.board?.name)||
    normalizeGradeKey(paper.grade)!==normalizeGradeKey(o.class.grade)||
    norm(paper.subject)!==norm(o.subject?.name||o.subject_name))return false;
  if(paper.offering_id&&paper.offering_id!==o.id)return false;
  if(paper.class_id&&paper.class_id!==o.class_id)return false;
  const wanted=paperStream(paper),offeringStream=normalizeStream(o.stream?.name||o.stream_id);
  const profileStream=normalizeStream(actor.profile.stream||actor.profile.stream_obj?.name||actor.profile.stream_id);
  if(actor.role==='student'){
    if(!actor.profile.class_id||actor.profile.class_id!==o.class_id)return false;
    if(actor.profile.board_id&&normalizeBoardKey(actor.profile.board_id)!==boardOf(paper))return false;
    if(norm(actor.profile.plan_type)==='custom'){
      const named=Array.isArray(actor.profile.subjects)?actor.profile.subjects.map(norm):[];
      if(!named.includes(norm(paper.subject)))return false;
    }
    if(!o._verifiedEnrollment&&offeringStream!=='general'&&
      !(o.stream_id&&o.stream_id===actor.profile.stream_id)&&offeringStream!==profileStream)return false;
    if(wanted!=='general' && wanted!==offeringStream && wanted!==profileStream)return false;
    if(wanted!=='general' && offeringStream!=='general' && wanted!==offeringStream)return false;
  } else if(wanted!=='general'&&wanted!==offeringStream)return false;
  return true;
}
export function standardPaperScopeMatches(actor:StandardActor,paper:Row):boolean {
  if(actor.isAdmin)return true;
  if(actor.role==='teacher'){
    const assigned=[trim(paper.teacher_id),trim(paper.subject_teacher_id)].filter(Boolean);
    if(assigned.length&&!assigned.some(id=>actor.teacherIds.includes(id)))return false;
  }
  return actor.offerings.some(o=>offeringMatches(actor,paper,o));
}
function exactImportedRows(paper:Row, rows:Row[]):Row[] {
  const declared=trim(paper.schedule_entry_id),id=trim(paper.id);
  return rows.filter(row=>{
    if(declared&&trim(row.id)!==declared)return false;
    const links=[trim(row.linked_test_id),trim(row.test_id)].filter(Boolean);
    return !links.some(link=>link!==id)&&(links.length>0||!!declared)&&sameScope(row,paper);
  });
}
function assignedTeacher(actor:StandardActor,row:Row):boolean {
  if(actor.role!=='teacher')return false;
  const user=trim(row.teacher_user_id),teacher=trim(row.teacher_id);
  if(user&&user!==actor.userId)return false;
  if(teacher&&!actor.teacherIds.includes(teacher))return false;
  return user===actor.userId||(!!teacher&&actor.teacherIds.includes(teacher));
}
function scheduleStudentScope(actor:StandardActor,row:Row,paper:Row):boolean {
  if(actor.role!=='student')return true;
  // A linked row may narrow a general ordinary paper to a particular class or
  // stream. Verify that narrower assignment, not merely the paper metadata.
  if(row.class_id&&row.class_id!==actor.profile.class_id)return false;
  const wanted=paperStream(row);
  if(wanted==='general')return true;
  return normalizeStream(actor.profile.stream||actor.profile.stream_obj?.name||actor.profile.stream_id)===wanted||
    actor.offerings.some(o=>offeringMatches(actor,paper,o)&&normalizeStream(o.stream?.name||o.stream_id)===wanted);
}
function legacyOpen(row:Row,now:number):boolean {
  const bounds=importedExamBounds(row);
  return ['published','live'].includes(norm(row.status))&&!!bounds&&now>=bounds.start&&now<=bounds.end;
}
type ScheduleMap=Awaited<ReturnType<typeof readWrittenExamSchedules>>;
export interface StandardPaperAccess {
  paper:Row; scheduled:boolean; directTimed:boolean; startsAt:number|null; studentOpen:boolean; deadline:number;
  canSubmit:boolean; validUntil:number; importedRows:Row[]; legacyRows:Row[];
}
export function resolveStandardPaperAccess(actor:StandardActor,paper:Row,schedules:ScheduleMap,now=Date.now()):StandardPaperAccess {
  if(!isOrdinaryTest(paper))throw forbidden();
  const allImported=schedules.imported.get(trim(paper.id))??[];
  const allLegacy=schedules.standard.get(trim(paper.id))??[];
  const isImported=!!trim(paper.schedule_entry_id)||allImported.length>0;
  const linkedSchedule=isImported||allLegacy.length>0;
  const timedField=paper.duration_minutes!==null&&paper.duration_minutes!==undefined;
  const directTimed=!linkedSchedule&&timedField;
  const direct=directTimed?directTestWindow(paper.due_date,paper.duration_minutes):null;
  const scheduled=linkedSchedule||directTimed;
  const importedRows=exactImportedRows(paper,allImported);
  const legacyRows=allLegacy.filter(row=>sameScope(row,paper));
  const applicableRows=isImported?importedRows:legacyRows;
  const explicitAssignments=applicableRows.filter(row=>trim(row.teacher_user_id)||trim(row.teacher_id));
  const assigned=actor.role==='teacher'&&explicitAssignments.some(row=>assignedTeacher(actor,row));
  // Imported schedules explicitly assigned to a teacher override the ordinary
  // offering fallback. An unassigned schedule may still use exact offering scope.
  if(actor.role==='teacher'&&isImported&&explicitAssignments.length){
    if(!assigned)throw forbidden();
  }else if(!standardPaperScopeMatches(actor,paper)&&!assigned)throw forbidden();
  const published=isOrdinaryPublished(paper);
  const baseDeadline=standardPaperDeadline(paper.due_date);
  const relevant=(isImported?importedRows:legacyRows).filter(row=>scheduleStudentScope(actor,row,paper));
  const openRows=relevant.filter(row=>isImported?isImportedExamOpen(row,now):legacyOpen(row,now));
  const endOfWindow=openRows.length?Math.max(...openRows.map(row=>importedExamBounds(row)!.end)):NaN;
  // Unlinked ordinary homework remains reviewable after its due date. Imported
  // or legacy scheduled papers do not reveal questions outside the exact time.
  const deadline=linkedSchedule?Math.min(baseDeadline,endOfWindow):baseDeadline;
  const studentOpen=published&&(directTimed?!!direct&&now>=direct.start&&now<direct.end:!linkedSchedule||(openRows.length>0&&Number.isFinite(deadline)&&now<=deadline));
  return {paper,scheduled,directTimed,startsAt:direct?.start??null,studentOpen,deadline,canSubmit:studentOpen&&Number.isFinite(deadline)&&now<=deadline,
    validUntil:scheduled?deadline:Infinity,importedRows,legacyRows};
}

export async function readStandardPaper(actor:StandardActor,testId:string):Promise<StandardPaperAccess> {
  if(!testId||testId.length>180)throw new StandardAccessError(400,'Invalid assessment.');
  const {data:paper,error}=await actor.db.from('tests').select('*').eq('id',testId).maybeSingle();
  if(error)throw unavailable();
  if(!isOrdinaryTest(paper))throw new StandardAccessError(404,'Assessment not found.');
  const schedules=await readWrittenExamSchedules(actor.db,[paper]);
  return resolveStandardPaperAccess(actor,paper,schedules);
}

function safeObjectPath(path:unknown):string|null {
  const raw=trim(path).replace(/^test-papers\//,'');
  return raw&&raw.endsWith('.pdf')&&raw.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/[\\\\?%#]/.test(part))?raw:null;
}
export function standardPrivatePdfPath(access:StandardPaperAccess):string|null {
  const pointer=trim(access.paper.file_path);
  if(!pointer.startsWith('test-papers/'))return null;
  const path=safeObjectPath(pointer);
  if(!path||!trim(access.paper.schedule_entry_id))throw unavailable();
  const matching=access.importedRows.some(row=>trim(row.id)===trim(access.paper.schedule_entry_id)&&
    path.startsWith(trim(row.id)+'/')&&safeObjectPath(row.paper_file_path)===path);
  if(!matching)throw unavailable();
  return path;
}

export async function readOrdinarySubmission(actor:StandardActor,submissionId:string):Promise<Row> {
  if(!submissionId||submissionId.length>180)throw new StandardAccessError(400,'Invalid submission.');
  const {data:submission,error}=await actor.db.from('test_submissions').select('*').eq('id',submissionId).maybeSingle();
  if(error)throw unavailable();
  if(!submission||!ordinaryTypes.includes(norm(submission.file_type)))throw new StandardAccessError(404,'Submission not found.');
  if(actor.role==='student'){
    if(submission.student_id!==actor.userId)throw forbidden();
    // A student's own historical file remains available after a class change.
  }else{
    await readStandardPaper(actor,submission.test_id);
  }
  return submission;
}

function paperDto(paper:Row,access:StandardPaperAccess|null,ownHistory:boolean) {
  const open=!!access?.studentOpen;
  const valid=!!access?.canSubmit;
  return {
    id:paper.id,title:paper.title,subject:paper.subject,grade:paper.grade,stream:paper.stream,
    board:paper.board,board_id:paper.board_id,teacher_name:paper.teacher_name,total_marks:paper.total_marks,
    file_type:paper.file_type,file_size_bytes:open?paper.file_size_bytes:undefined,
    instructions:open?(paper.instructions||null):null,
    file_url:open?'/api/tests/view/'+encodeURIComponent(paper.id):'',
    due_date:access?.scheduled&&Number.isFinite(access.deadline)?new Date(access.deadline).toISOString():paper.due_date,
    starts_at:access?.directTimed&&access.startsAt!==null?new Date(access.startsAt).toISOString():null,
    paper_access:open?'open':'closed',can_submit:valid,scheduled:access?.scheduled??true,has_submission:ownHistory,
    published_at:paper.published_at,created_at:paper.created_at,history_only:ownHistory&&!valid,
  };
}
export async function listStudentStandardPapers(actor:StandardActor):Promise<Row[]> {
  if(actor.role!=='student')throw forbidden();
  const [papers,history]=await Promise.all([
    readCompleteDirectory<Row>((from,to)=>actor.db.from('tests').select('*',{count:'exact'}).in('file_type',ordinaryTypes).order('id').range(from,to)),
    readCompleteDirectory<Row>((from,to)=>actor.db.from('test_submissions').select('id,test_id,student_id,file_type',{count:'exact'}).eq('student_id',actor.userId).in('file_type',ordinaryTypes).order('id').range(from,to)),
  ]);
  if(history.some(r=>r.student_id!==actor.userId))throw unavailable();
  const own=new Set(history.map(r=>r.test_id));
  const candidates=papers.filter(p=>own.has(p.id)||standardPaperScopeMatches(actor,p));
  const schedules=await readWrittenExamSchedules(actor.db,candidates);
  const now=Date.now();
  const out:Row[]=[];
  for(const paper of candidates){
    let access:StandardPaperAccess|null=null;
    try{access=resolveStandardPaperAccess(actor,paper,schedules,now);}
    catch(err){if(!(err instanceof StandardAccessError&&err.status===403))throw err;}
    // Hidden schedules must not leak even the ordinary paper title in Class
    // Tests before opening. Keep redacted metadata for previously submitted work.
    if(access?.studentOpen&&!trim(paper.file_path))access={...access,studentOpen:false,canSubmit:false};
    if((access?.studentOpen&&isOrdinaryPublished(paper))||(access?.directTimed&&access.startsAt!==null&&isOrdinaryPublished(paper))||own.has(paper.id)){
      if(access?.studentOpen)standardPrivatePdfPath(access);
      out.push(paperDto(paper,access,own.has(paper.id)));
    }
  }
  return out.sort((a,b)=>standardPaperDeadline(a.due_date)-standardPaperDeadline(b.due_date));
}
