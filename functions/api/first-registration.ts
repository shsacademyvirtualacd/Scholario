import { createSafeSupabaseClient, extractBearerToken } from '../_lib/supabaseAuth';
import { validatePakistaniPhoneNumber } from '../../src/lib/phoneValidation';
import { REFERRAL_SOURCE_OPTIONS, JOINING_GOAL_OPTIONS, SURVEY_OTHER_VALUE } from '../../src/config/registrationSurvey';
const response=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export async function handleFirstRegistration(request:Request,env:Record<string,any>){
 if(request.method!=='POST')return response({error:'Method not allowed'},405);
 const token=extractBearerToken(request);
 if(!token||!request.headers.get('Authorization'))return response({error:'Sign in again'},401);
 const svc=createSafeSupabaseClient(env,undefined,{useServiceRole:true,forwardAuthHeader:false});
 if(!svc.supabase||!svc.usingServiceRole)return response({error:'Registration service unavailable'},503);
 try{
  const {data:account,error:authError}=await svc.supabase.auth.getUser(token);
  const uid=account?.user?.id;
  if(authError||!uid)return response({error:'Sign in again'},401);
  const body=await request.json().catch(()=>null) as any;
  if(!body||typeof body!=='object'||body.student_id!=null||body.user_id!=null)return response({error:'Invalid registration request'},400);
  const trim=(v:unknown)=>typeof v==='string'?v.trim():'';
  const board=trim(body.board),cls=trim(body.class_id),stream=trim(body.stream_id)||null,name=trim(body.full_name),plan=trim(body.plan);
  const subjects=Array.isArray(body.subjects)?body.subjects.map(trim):[];
  const phone=validatePakistaniPhoneNumber(trim(body.phone),true);
  const referral=trim(body.referral_source),goals=Array.isArray(body.joining_goals)?body.joining_goals.map(trim):[];
  const other=trim(body.referral_source_other),goalsOther=trim(body.joining_goals_other);
  if(!board||!uuid.test(cls)||(stream&&!uuid.test(stream))||!name||name.length>160||!['custom','all'].includes(plan)||
     subjects.length>30||subjects.some((s:string)=>!s||s.length>100)||!phone.isValid||body.consent!==true||
     !REFERRAL_SOURCE_OPTIONS.some(x=>x.value===referral)||!goals.length||goals.length>JOINING_GOAL_OPTIONS.length||
     goals.some((g:string)=>!JOINING_GOAL_OPTIONS.some(x=>x.value===g))||other.length>300||goalsOther.length>300||
     (referral===SURVEY_OTHER_VALUE&&!other)||(goals.includes(SURVEY_OTHER_VALUE)&&!goalsOther))return response({error:'Please verify your class, contact and required registration details.'},400);
  const {data,error}=await svc.supabase.rpc('sch_complete_assigned_first_registration',{p_student_id:uid,p_name:name,p_board_id:board,p_class_id:cls,p_stream_id:stream,p_plan_type:plan,p_subjects:plan==='all'?[]:subjects,p_personal:{phone:phone.normalized,consent:true,referral_source:referral,referral_source_other:other,joining_goals:goals,joining_goals_other:goalsOther}});
  if(error){const message=String(error.message||'');if(/paid subject package/.test(message))return response({error:'Choose within your existing paid subject package, or ask administration to approve a larger plan.'},409);if(/Registration already complete/.test(message))return response({error:'Registration is already complete. Ask administration to change academic details.'},409);return response({error:'Could not verify the chosen class and subjects. Please check your selection or contact administration.'},409);}
  if(data?.saved!==true||data?.profile_id!==uid||data?.class_id!==cls)return response({error:'Registration save could not be confirmed. Refresh before retrying.'},503);
  return response({saved:true});
 }catch{return response({error:'Registration unavailable. Please retry.'},503);}
}
