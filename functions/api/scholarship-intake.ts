import { createClient } from '@supabase/supabase-js';

export interface IntakeEnv {
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
}

const base = 'https://scholario.me';
const siteOrigin = (url: URL) => url.origin===base || url.origin==='https://www.scholario.me';
const queue = base+'/admin/scholarship-test?view=public-applications';
const student = base+'/student/scholarship-test';
const dashboardQueue = base+'/admin/scholarship-test?view=applications';
const opt = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const reply = (data: unknown, status = 200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const ownerIds = (env:IntakeEnv) => [...new Set((env.SCHOLARIO_PROVISIONING_OWNER_IDS || '').split(',').map(v=>v.trim().toLowerCase()).filter(v=>idPattern.test(v)))];
const text = new TextEncoder();
const mailFrom = (env:IntakeEnv) => env.RESEND_FROM?.trim() || 'Scholario <no-reply@scholario.me>';

type Db = ReturnType<typeof createClient<any>>;
type Intake = {id:string;email:string;full_name:string;class_id:string;grade:string;stream_key:string;status:string};
function getDb(env:IntakeEnv):Db | null {
  const url=env.SCHOLARIO_PROVISIONING_SUPABASE_URL;
  const service=env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  if (!url || !service) return null;
  return createClient(url,service,opt);
}
async function boundedBody(req:Request):Promise<Record<string,unknown>|null> {
  if (!req.headers.get('content-type')?.startsWith('application/json')) return null;
  const reader=req.body?.getReader();
  if (!reader) return null;
  let n=0,s='';
  const dec=new TextDecoder();
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    n+=value.byteLength;
    if (n>4096) { void reader.cancel().catch(()=>{}); return null; }
    s+=dec.decode(value,{stream:true});
  }
  try {
    const obj:unknown=JSON.parse(s+dec.decode());
    return obj && typeof obj==='object' && !Array.isArray(obj) ? obj as Record<string,unknown> : null;
  } catch { return null; }
}

async function signed(env:IntakeEnv, context:string, value:string) {
  const input=Uint8Array.from(atob(env.SCHOLARIO_PROVISIONING_PASSWORD_KEY || ''),c=>c.charCodeAt(0));
  if(input.length!==32) throw new Error('missing intake key');
  const key=await crypto.subtle.importKey('raw',input,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const out=await crypto.subtle.sign('HMAC',key,text.encode('scholarship-intake/'+context+':'+value));
  return Array.from(new Uint8Array(out),b=>b.toString(16).padStart(2,'0')).join('');
}
function validSignature(expected:string,provided:string) {
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  let diff=0;
  for(let i=0;i<64;i++) diff|=expected.charCodeAt(i)^provided.charCodeAt(i);
  return diff===0;
}

export async function sendIntakeMail(env:IntakeEnv, to:string, id:string, subject:string, message:string) {
  if (!env.RESEND_API_KEY || !emailPattern.test(to)) return false;
  try {
    const res=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':id},
      body:JSON.stringify({from:mailFrom(env),to:[to],subject,text:message}),
      signal:AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch { return false; }
}

export async function notifyIntakeOwners(env:IntakeEnv, db:Db, key:string, subject:string, message:string) {
  const ids=ownerIds(env);
  if (!ids.length) return false;
  const outcomes=await Promise.all(ids.map(async id=>{
    try {
      const {data,error}=await db.auth.admin.getUserById(id);
      if (error || !data.user?.email || !data.user.email_confirmed_at) return false;
      return await sendIntakeMail(env,data.user.email,key+'/'+id,subject,message);
    } catch { return false; }
  }));
  return outcomes.every(Boolean);
}

export async function handleDashboardScholarshipApplication(req:Request,env:IntakeEnv):Promise<Response>{
  const url = new URL(req.url);
  if(!siteOrigin(url) || (req.headers.get('origin') && req.headers.get('origin')!==url.origin))
    return reply({error:'Use the application on scholario.me.'},403);
  if(req.method!=='POST') return reply({error:'Method not allowed.'},405);
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token) return reply({error:'Sign in first.'},401);
  const db=getDb(env);
  const dbUrl=env.SCHOLARIO_PROVISIONING_SUPABASE_URL, key=env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  if(!db || !dbUrl || !key) return reply({error:'Scholarship applications are temporarily unavailable.'},503);
  try {
    const {data:{user},error}=await db.auth.getUser(token);
    if(error || !user || !user.email || !user.email_confirmed_at) return reply({error:'Sign in with a verified email address.'},401);
    const form=await boundedBody(req);
    const motivation=str(form?.motivation);
    if(motivation.length<20 || motivation.length>600 || form?.accept!==true)
      return reply({error:'Enter 20 to 600 characters and accept the exam rules.'},400);
    // PostgREST authorizes the request with the student’s JWT, not the service identity.
    const studentDb=createClient(dbUrl,key,{...opt,global:{headers:{Authorization:'Bearer '+token}}});
    const result=await studentDb.rpc('sch_exam_application',{statement:motivation,accept_rules:true});
    if(result.error?.code==='P0001') return reply({error:result.error.message},409);
    if(result.error) throw result.error;
    if(result.data?.status!=='pending') return reply({error:'This application is not available.'},409);
    const id='dashboard-intake/'+user.id+'/'+result.data.submittedAt;
    const [emailAccepted,adminEmailAccepted]=await Promise.all([
      sendIntakeMail(env,user.email,id+'/received','Scholario scholarship application received',
        'We received your application. The academy will review it. You can check your status here: '+student),
      notifyIntakeOwners(env,db,id+'/staff/received','New Scholario scholarship application',
        'A student submitted a scholarship application from their dashboard. Review it here: '+dashboardQueue),
    ]);
    return reply({ok:true,emailAccepted,adminEmailAccepted});
  } catch { return reply({error:'Could not submit the scholarship application. Try again.'},503); }
}

export async function notifyDashboardDecision(env:IntakeEnv,db:Db,id:string,decidedAt:string,decision:string){
  const key='dashboard-intake/'+id+'/'+decidedAt+'/'+decision;
  const owner=notifyIntakeOwners(env,db,key+'/staff','Scholario scholarship application '+decision,
    'A dashboard scholarship application was '+decision+'. Review decisions: '+dashboardQueue);
  const {data,error}=await db.auth.admin.getUserById(id);
  const approved=decision==='approved';
  const emailAccepted=!!(!error && data.user?.email && data.user.email_confirmed_at &&
    await sendIntakeMail(env,data.user.email,key,approved?'Your Scholario scholarship application is approved':'Update on your Scholario scholarship application',
      approved?'The academy approved your application to sit the scholarship test. Open '+student+' during the scheduled exam window. This is not a scholarship award.':
        'Your application to sit the Scholario scholarship test was not approved. Sign in to view the update: '+student));
  return {emailAccepted,adminEmailAccepted:await owner};
}

export async function handleScholarshipIntake(req:Request, env:IntakeEnv, admin=false):Promise<Response> {
  const url=new URL(req.url);
  // An unauthenticated preview must never send real mail or create real records.
  if(!siteOrigin(url) || (req.headers.get('origin') && req.headers.get('origin')!==url.origin))
    return reply({error:'Use the application on scholario.me.'},403);
  const db=getDb(env);
  if (!db) return reply({error:'Scholarship applications are temporarily unavailable.'},503);
  try {
    if (admin) {
      const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return reply({error:'Sign in first.'},401);
      const {data:{user},error}=await db.auth.getUser(token);
      if(error || !user) return reply({error:'Sign in first.'},401);
      if (!ownerIds(env).includes(user.id.toLowerCase()) && user.app_metadata?.scholario_access_admin!==true)
        return reply({error:'Scholarship-management permission is required.'},403);
      const actor=await db.from('profiles').select('role').eq('id',user.id).maybeSingle();
      if (actor.error || actor.data?.role!=='admin') return reply({error:'Administrator access is required.'},403);
      if(req.method==='GET'){
        const status=url.searchParams.get('status') || 'pending';
        const offset=Number(url.searchParams.get('offset') || 0);
        if(!['pending','approved','declined'].includes(status) || !Number.isSafeInteger(offset) || offset<0 || offset>100000)
          return reply({error:'Invalid list.'},400);
        const {data,count,error}=await db.from('sch_public_applications')
          .select('id,full_name,email,grade,stream_key,motivation,verified_at,status',{count:'exact'}).eq('status',status)
          .order('verified_at').order('id').range(offset,offset+24);
        if(error) throw error;
        return reply({applications:data,count});
      }
      if(req.method!=='POST') return reply({error:'Method not allowed.'},405);
      const body=await boundedBody(req);
      const id=str(body?.id),decision=str(body?.decision);
      if(!idPattern.test(id) || !['approved','declined'].includes(decision)) return reply({error:'Choose a valid decision.'},400);
      const item=await db.from('sch_public_applications').select('id,email,full_name,class_id,grade,stream_key,status').eq('id',id).maybeSingle();
      const a=item.data as Intake|null;
      if(item.error) throw item.error;
      if(!a || (a.status!=='pending' && a.status!==decision)) return reply({error:'This application is not awaiting that decision.'},409);
      if(decision==='approved' && a.status==='pending'){
        const track=await db.from('sch_intake_tracks').select('class_id').eq('class_id',a.class_id).eq('stream_key',a.stream_key).maybeSingle();
        const roster=await db.from('roster').select('id').ilike('email',a.email.replace(/([%_\\])/g,'\\$1')).maybeSingle();
        if(track.error || roster.error) throw track.error || roster.error;
        if(!track.data) return reply({error:'This exam is no longer accepting applications.'},409);
        if(roster.data) return reply({error:'This email already has a roster entry. Ask the student to apply from their existing dashboard.'},409);
        const created=await db.auth.admin.createUser({email:a.email,email_confirm:true,
          password:crypto.randomUUID()+crypto.randomUUID()+'A9!',user_metadata:{full_name:a.full_name},
          app_metadata:{scholarship_intake:a.id}});
        if(created.error || !created.data.user){
          const {data,error}=await db.rpc('sch_intake_account',{application_id:id});
          if(error) throw error;
          if(!data) return reply({error:'A login could not be created. If this email already has an account, use the existing dashboard application.'},409);
        }
      }
      const result=await db.rpc('sch_intake_review',{application_id:id,reviewer:user.id,decision});
      if(result.error?.code==='P0001') return reply({error:result.error.message},409);
      if(result.error) throw result.error;
      const approved=decision==='approved';
      const emailAccepted=await sendIntakeMail(env,a.email,'public-intake/'+id+'/'+decision,
        approved?'Your Scholario scholarship application is approved':'Update on your Scholario scholarship application',
        approved?
          'The academy approved your application to sit the scholarship test.\n\nSet your own password: '+base+'/forgot-password\nUse the same email address, then follow the reset link we send you. Sign in and open '+student+' during the scheduled exam window.\n\nApproval is not a scholarship award and does not unlock paid classes or booklets.':
          'Your application to sit the Scholario scholarship test was not approved. Contact the academy if you have questions.');
      const adminEmailAccepted=await notifyIntakeOwners(env,db,'public-intake/'+id+'/staff/'+decision,
        'Scholario scholarship application '+decision,
        'A front-page scholarship application was '+decision+'. Review decisions: '+queue);
      return reply({ok:true,emailAccepted,adminEmailAccepted});
    }

    if (req.method==='GET') {
      const {data,error}=await db.from('sch_intake_tracks').select('class_id,board,grade,stream_key,label').order('board').order('grade').order('label').limit(200);
      if (error) throw error;
      return reply({tracks:data});
    }
    if (req.method!=='POST') return reply({error:'Method not allowed.'},405);
    const body=await boundedBody(req);
    if(!body) return reply({error:'Invalid application.'},400);
    if(!env.RESEND_API_KEY) return reply({error:'Application email is temporarily unavailable.'},503);
    if(body.action==='verify'){
      const id=str(body.id),token=str(body.token);
      if(!idPattern.test(id) || !validSignature(await signed(env,'verify',id),token)) return reply({error:'Invalid email confirmation link.'},400);
      const {data,error}=await db.rpc('sch_intake_verify',{application_id:id});
      if(error) throw error;
      if(!data) return reply({error:'This link is expired or the application has already been reviewed.'},409);
      const item=await db.from('sch_public_applications').select('email').eq('id',id).single();
      if(item.error) throw item.error;
      const [emailAccepted,adminEmailAccepted]=await Promise.all([
        sendIntakeMail(env,item.data.email,'public-intake/'+id+'/received','Scholario scholarship application received',
          'We received your application. The academy will review it. Please wait for an approval or decision email before attempting the scholarship test.'),
        notifyIntakeOwners(env,db,'public-intake/'+id+'/staff/received','New Scholario scholarship application',
          'A verified front-page scholarship application is ready for review: '+queue),
      ]);
      return reply({ok:true,emailAccepted,adminEmailAccepted});
    }
    if(body.action!=='apply') return reply({error:'Invalid application.'},400);
    const email=str(body.email).toLowerCase(),name=str(body.name),motivation=str(body.motivation),
      classId=str(body.classId),stream=str(body.stream);
    if(!emailPattern.test(email) || email.length>254 || name.length<2 || name.length>100 ||
      motivation.length<20 || motivation.length>600 || !idPattern.test(classId) || !/^[a-z-]{2,32}$/.test(stream) ||
      body.accept!==true) return reply({error:'Complete all fields and accept the exam rules.'},400);
    const address=req.headers.get('cf-connecting-ip');
    if (!address) return reply({error:'Application verification is temporarily unavailable.'},503);
    const rate=await db.rpc('sch_intake_limit',{bucket_key:await signed(env,'ip',address),max_hits:12});
    if(rate.error) throw rate.error;
    if(!rate.data) return reply({error:'Too many requests. Try again later.'},429);
    const global=await db.rpc('sch_intake_limit',{bucket_key:'global-public-intake',max_hits:120});
    if(global.error) throw global.error;
    if(!global.data) return reply({error:'Too many requests. Try again later.'},429);
    const recipient=await db.rpc('sch_intake_limit',{bucket_key:await signed(env,'recipient',email),max_hits:3});
    if(recipient.error) throw recipient.error;
    if(!recipient.data) return reply({ok:true});
    const result=await db.rpc('sch_intake_submit',{address:email,name,chosen_class:classId,chosen_stream:stream,reason:motivation});
    if(result.error?.code==='P0001') return reply({error:result.error.message},409);
    if(result.error) throw result.error;
    const id=result.data;
    if(id){
      const token=await signed(env,'verify',id);
      const link=base+'/scholarship/apply#'+new URLSearchParams({id,token});
      const accepted=await sendIntakeMail(env,email,'public-intake/'+id+'/verify','Confirm your Scholario scholarship application',
        'Confirm your email to submit your application for review: '+link+'\n\nThis link expires in 24 hours or when applications close, whichever comes first. If you did not request this, ignore this email.');
      if(!accepted) return reply({error:'We could not send the confirmation email. Retry with the same details shortly.'},502);
    }
    return reply({ok:true});
  } catch {
    return reply({error:'Could not complete the scholarship request. Please try again.'},503);
  }
}
