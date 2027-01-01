import { createClient } from '@supabase/supabase-js';
import { storeApi } from './storeApi';
import { onRequestPost as uploadHandler } from '../functions/api/notes/upload';
import { onRequestGet as viewHandler } from '../functions/api/notes/view/[noteId]';
import { onRequestGet as dlHandler } from '../functions/api/notes/dl/[noteId]';
import { onRequestDelete as delHandler } from '../functions/api/notes/del/[noteId]';
import { onRequestGet as auditR2Handler } from '../functions/api/admin/audit-r2';
import { onRequestPost as sageChatPostHandler, onRequestOptions as sageChatOptionsHandler } from '../functions/api/sage/chat';
import { onRequestPost as sageTranscribePostHandler, onRequestOptions as sageTranscribeOptionsHandler } from '../functions/api/sage/transcribe';
import { onRequestPost as sageTtsPostHandler, onRequestOptions as sageTtsOptionsHandler } from '../functions/api/sage/tts';
import { onRequestPost as testUploadHandler } from '../functions/api/tests/upload';
import { onRequestGet as testViewHandler } from '../functions/api/tests/view/[testId]';
import { onRequestGet as studentClassTestsHandler } from '../functions/api/student-class-tests';
import { onRequestGet as testDlHandler } from '../functions/api/tests/dl/[testId]';
import { onRequestDelete as testDelHandler } from '../functions/api/tests/del/[testId]';
import { onRequestPost as submissionUploadHandler } from '../functions/api/submissions/upload';
import { onRequestGet as submissionViewHandler } from '../functions/api/submissions/view/[submissionId]';
import { onRequestGet as submissionDlHandler } from '../functions/api/submissions/dl/[submissionId]';
import { onRequestPost as submissionGradeHandler } from '../functions/api/submissions/grade';
import { onRequestPost as avatarUploadHandler } from '../functions/api/profiles/avatar/upload';
import { onRequestDelete as avatarDeleteHandler, onRequestPost as avatarDeletePostHandler } from '../functions/api/profiles/avatar/delete';
import { onRequestGet as avatarViewHandler } from '../functions/api/profiles/avatar/view/[...key]';
import { onRequestPost as chatUploadHandler } from '../functions/api/chat/upload';
import { onRequestGet as chatAttachmentHandler } from '../functions/api/chat/attachment/[...key]';
import {
  onRequestPost as apkUploadPostHandler,
  onRequestOptions as apkUploadOptionsHandler,
} from '../functions/api/admin/upload-apk';
import {
  onRequestGet as apkFileGetHandler,
  onRequestOptions as apkFileOptionsHandler,
} from '../functions/apk/[filename]';
import { handleManualStudent } from '../functions/api/admin/manual-student';
import { handleAuthEmail } from '../functions/api/auth-email';
import {
  onRequestPost as syncNotesPostHandler,
  onRequestOptions as syncNotesOptionsHandler,
} from '../functions/api/knowledge-base/sync-notes';
import { handleWrittenTestsRequest, scopeFor, paperDeadline, withinPublishedSession } from '../functions/_lib/writtenTestsHandler';
import { readWrittenExamSchedules, withinWrittenSchedule } from '../functions/_lib/writtenScheduleAccess';
import { handleStudentSections } from '../functions/api/admin/student-sections';
import { handleClassClock } from '../functions/api/class-clock';
import { handleStudentClassMeeting } from '../functions/api/student-class-meeting';
import { handleFirstRegistration } from '../functions/api/first-registration';
import { handleStudentDataRights } from '../functions/api/student-data-rights';
import { handleFeeSettings } from '../functions/api/fee-settings';
import { handleFeeReceipt } from '../functions/api/fee-receipts';

export interface Env {
  NOTES_BUCKET: any;
  RECEIPTS_BUCKET?: any;
  AVATARS_BUCKET?: any;
  CHAT_ATTACHMENTS?: any;
  APK_BUCKET?: any;
  R2_APK_BUCKET?: any;
  BUCKET?: any;
  ASSETS: any;
  PUBLIC_DOMAIN?: string;
  APK_PUBLIC_DOMAIN?: string;
  VITE_APK_PUBLIC_DOMAIN?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_DATABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  VITE_GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  VAPID_PUBLIC_KEY?: string;
  VITE_VAPID_PUBLIC_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
  SEND_EMAIL_HOOK_SECRET?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
}

async function writtenPhoto(request: Request, env: Env, url: URL) {
  const fail = (status:number) => Response.json({error:'Answer photo unavailable'}, {status});
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return fail(401);
  const base = env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_DATABASE_URL;
  const anon = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || env.VITE_DATABASE_ANON_KEY;
  const serviceKey=env.SUPABASE_SERVICE_ROLE_KEY||env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  if (!base || !anon || !serviceKey || !env.NOTES_BUCKET) return fail(503);
  const db = createClient(base, anon, {global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user}} = await db.auth.getUser(auth.slice(7));
  if (!user) return fail(401);
  const {data:profile} = await db.from('profiles').select('role').eq('id',user.id).single();
  if (!profile) return fail(403);
  if (url.pathname.endsWith('/upload-photo') && request.method === 'POST') {
    if (profile.role !== 'student') return fail(403);
    if (Number(request.headers.get('content-length')) > 11000000) return fail(413);
    const form = await request.formData();
    const photo = form.get('photo');
    const testId = String(form.get('test_id') || '');
    const question = String(form.get('question_id') || '');
    if (!testId || !question || !(photo instanceof File) || !photo.size || photo.size > 10485760) return fail(400);
    if (!['image/jpeg','image/png','image/webp'].includes(photo.type)) return fail(415);
    const elevated = createClient(base,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:test,error}=await elevated.from('tests').select('*').eq('id',testId).maybeSingle();
    const allowed=await scopeFor({db:elevated,userId:user.id,isAdmin:false,role:'student'});
    if(error||!test||!allowed(test)||!['short_question_proctored','long_question_proctored'].includes(test.file_type)) return fail(403);
    let schedules;
    try { schedules=await readWrittenExamSchedules(elevated,[test]); } catch { return fail(503); }
    if(!(Date.now()<=paperDeadline(test.due_date))||!withinWrittenSchedule(schedules,test,Date.now(),withinPublishedSession))return fail(409);
    const paperMeta=JSON.parse(test.instructions||'{}');
    if(!paperMeta.questions?.some((q:any)=>String(q.id)===question)) return fail(403);
    const id = crypto.randomUUID();
    const key = 'written-answers/' + id;
    const stored = await env.NOTES_BUCKET.put(key, await photo.arrayBuffer(), {
      httpMetadata:{contentType:photo.type}, customMetadata:{owner:user.id,testId,question}
    });
    if (!stored) return fail(503);
    return Response.json({success:true,key,photo_url:'/api/exam-submissions/photo/' + id});
  }
  const id = url.pathname.split('/').pop() || '';
  if (request.method !== 'GET' || !/^[a-f0-9-]{36}$/.test(id)) return fail(400);
  const key = 'written-answers/' + id;
  const item = await env.NOTES_BUCKET.get(key);
  if (!item || !item.customMetadata?.owner) return fail(404);
  const meta = item.customMetadata;
  const submissionId = url.searchParams.get('submission');
  if (!submissionId && meta.owner === user.id) {
    if (Date.now() - item.uploaded.getTime() > 86400000) return fail(404);
  } else {
    if (!submissionId || (meta.owner !== user.id && !['teacher','admin'].includes(profile.role))) return fail(403);
    const elevated = createClient(base,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:row} = await elevated.from('test_submissions').select('*')
      .eq('id',submissionId).eq('student_id',meta.owner).eq('test_id',meta.testId).maybeSingle();
    if (!row || row.status === 'graded') return fail(403);
    if(profile.role==='teacher'){const allowed=await scopeFor({db:elevated,userId:user.id,isAdmin:false,role:'teacher'}); const {data:paper}=await elevated.from('tests').select('*').eq('id',row.test_id).maybeSingle();if(!paper||!allowed(paper))return fail(403);}
    const submitted = Date.parse(row.submitted_at);
    const windowMs = row.auto_extended === true ? 172800000 : 86400000;
    if (!Number.isFinite(submitted) || Date.now() - submitted > windowMs) return fail(404);
    const payload = typeof row.feedback === 'string' ? JSON.parse(row.feedback) : row.feedback;
    if (!payload?.answers?.some((a:any) => a.r2_key === key && String(a.question_id) === meta.question)) return fail(403);
  }
  return new Response(item.body,{headers:{'Content-Type':item.httpMetadata.contentType,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

export default {
  async scheduled(_event:unknown, env:Env, ctx:{waitUntil:(task:Promise<unknown>)=>void}) {
    // Fixed Scholario origin, never supplied by a request.
    const key=env.SUPABASE_SERVICE_ROLE_KEY||env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
    if(!key)return;
    ctx.waitUntil(fetch('https://rxgrxjlyrfzojvirkhdc.supabase.co/functions/v1/assessment-start-notify',{
      method:'POST',headers:{Authorization:'Bearer '+key,apikey:key,'Content-Type':'application/json'},body:'{}'
    }).then(response=>{if(!response.ok)console.warn('Assessment start notification dispatch unavailable',response.status);}).catch(()=>console.warn('Assessment start notification dispatch failed')));
  },
  async fetch(request: Request, env: Env, ctx: any): Promise<Response> {
    const url = new URL(request.url);

    // Normalize path by stripping trailing slashes for routing checks
    const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
    if (normalizedPath === '/api/exam-submissions/upload-photo' || normalizedPath.startsWith('/api/exam-submissions/photo/')) {
      try { return await writtenPhoto(request,env,url); } catch { return Response.json({error:'Photo request failed'}, {status:500}); }
    }
    if (normalizedPath === '/api/push/vapid-public-key') {
      const headers = { 'Cache-Control': 'no-store' };
      if (request.method !== 'GET') return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
      const publicKey = (env.VAPID_PUBLIC_KEY || env.VITE_VAPID_PUBLIC_KEY || '').trim();
      let valid = false;
      try {
        const raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '=');
        valid = /^[A-Za-z0-9_-]{87}$/.test(publicKey) && raw.length === 65 && raw.charCodeAt(0) === 4;
      } catch { /* Configuration unavailable */ }
      if (!valid) return Response.json({ error: 'Push notifications are not configured' }, { status: 503, headers });
      return Response.json({ publicKey }, { headers });
    }
    if (normalizedPath === '/api/fee-settings') return handleFeeSettings(request, env);
    if (normalizedPath.startsWith('/api/fees/receipt/')) return handleFeeReceipt(request,env);
    if (normalizedPath.startsWith('/api/store/')) return storeApi(request, env);
    if (normalizedPath === '/api/account/export-data' || normalizedPath === '/api/account/request-deletion') {
      return handleStudentDataRights(request, env, normalizedPath.endsWith('export-data') ? 'export' : 'deletion');
    }
    if (normalizedPath === '/api/first-registration') return handleFirstRegistration(request,env);
    if (normalizedPath === '/api/class-clock') return handleClassClock(request);
    if (normalizedPath === '/api/student-class-meeting') return handleStudentClassMeeting(request, env);

    if (normalizedPath === '/api/admin/manual-student') return handleManualStudent(request, env, 'create');
    if (normalizedPath === '/api/auth/change-temporary-password') {
      return handleManualStudent(
        request,
        {
          ...env,
          SCHOLARIO_PROVISIONING_SUPABASE_URL:
            env.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
            env.SUPABASE_URL ||
            env.VITE_SUPABASE_URL ||
            env.VITE_DATABASE_URL,
          SCHOLARIO_PROVISIONING_SERVICE_KEY:
            env.SCHOLARIO_PROVISIONING_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY,
        },
        'rotate'
      );
    }

    // ── Supabase Send Email Auth Hook (/api/auth-email) ──
    if (normalizedPath === '/api/auth-email') {
      try {
        return await handleAuthEmail(request, env);
      } catch {
        console.error('auth_email.unhandled');
        return Response.json({ error: { http_code: 500, message: 'Email sending failed.' } }, {
          status: 500,
          headers: { 'Cache-Control': 'no-store' },
        });
      }
    }

    // ── Written Proctored Tests (/api/written-tests*) ──
    if (normalizedPath.startsWith('/api/written-submissions') || normalizedPath === '/api/written-tests' || normalizedPath.startsWith('/api/written-tests/')) {
      return await handleWrittenTestsRequest(request, env, normalizedPath);
    }

    // ── Student Section Access ──
    if (normalizedPath === '/api/admin/student-sections') {
      return await handleStudentSections(request, env);
    }

    // ── Android APK Upload & Distribution Endpoints ──
    if (normalizedPath === '/api/admin/upload-apk' || normalizedPath === '/api/admin/apk/upload') {
      const contextObj = {
        request,
        env,
        params: {},
        waitUntil: ctx?.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
        next: () => Promise.resolve(new Response('')),
        data: {},
      } as any;

      if (request.method === 'OPTIONS') {
        return await apkUploadOptionsHandler(contextObj);
      }
      if (request.method === 'POST') {
        try {
          return await apkUploadPostHandler(contextObj);
        } catch (err: any) {
          return new Response(
            JSON.stringify({ error: err?.message || 'Internal APK upload error' }),
            {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
      }
      return new Response(
        JSON.stringify({ error: `Method ${request.method} not allowed, expected POST` }),
        {
          status: 405,
          headers: {
            'Content-Type': 'application/json',
            Allow: 'POST, OPTIONS',
          },
        }
      );
    }

    if (normalizedPath === '/api/apk/latest' || url.pathname.startsWith('/apk/')) {
      const filename =
        normalizedPath === '/api/apk/latest'
          ? 'latest.json'
          : decodeURIComponent(url.pathname.slice('/apk/'.length).replace(/\/+$/, ''));

      const fallbackNext = () =>
        env.ASSETS
          ? env.ASSETS.fetch(request)
          : Promise.resolve(new Response('Not Found', { status: 404 }));

      const contextObj = {
        request,
        env,
        params: { filename },
        waitUntil: ctx?.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
        next: fallbackNext,
        data: {},
      } as any;

      if (request.method === 'OPTIONS') {
        return await apkFileOptionsHandler(contextObj);
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        return await apkFileGetHandler(contextObj);
      }
      return new Response(
        JSON.stringify({ error: `Method ${request.method} not allowed, expected GET` }),
        {
          status: 405,
          headers: {
            'Content-Type': 'application/json',
            Allow: 'GET, HEAD, OPTIONS',
          },
        }
      );
    }

    // Handle Sage AI Chat Route
    if (normalizedPath === '/api/sage/chat') {
      if (request.method === 'OPTIONS') {
        return await sageChatOptionsHandler();
      }
      if (request.method === 'POST') {
        try {
          return await sageChatPostHandler({
            request,
            env,
            params: {},
            waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
            next: () => Promise.resolve(new Response('')),
            data: {}
          } as any);
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err.message || 'Internal Sage AI error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Handle Sage AI Audio Transcription Route
    if (normalizedPath === '/api/sage/transcribe') {
      if (request.method === 'OPTIONS') {
        return await sageTranscribeOptionsHandler();
      }
      if (request.method === 'POST') {
        try {
          return await sageTranscribePostHandler({
            request,
            env,
            params: {},
            waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
            next: () => Promise.resolve(new Response('')),
            data: {}
          } as any);
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err.message || 'Audio transcription error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Handle Sage AI Server-Side TTS Route
    if (normalizedPath === '/api/sage/tts') {
      if (request.method === 'OPTIONS') {
        return await sageTtsOptionsHandler();
      }
      if (request.method === 'POST') {
        try {
          return await sageTtsPostHandler({
            request,
            env,
            params: {},
            waitUntil: ctx?.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
            next: () => Promise.resolve(new Response('')),
            data: {},
          } as any);
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err?.message || 'TTS synthesis error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Handle Sage RAG Note Vault Sync Route
    if (normalizedPath === '/api/knowledge-base/sync-notes') {
      if (request.method === 'OPTIONS') {
        return await syncNotesOptionsHandler();
      }
      if (request.method === 'POST') {
        try {
          return await syncNotesPostHandler({
            request,
            env,
            params: {},
            waitUntil: ctx?.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
            next: () => Promise.resolve(new Response('')),
            data: {},
          } as any);
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err?.message || 'Note Vault sync error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Handle Audit R2 Route
    if (url.pathname === '/api/admin/audit-r2' && request.method === 'GET') {
      try {
        return await auditR2Handler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil.bind(ctx),
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // Handle Upload Route
    if (url.pathname === '/api/notes/upload' && request.method === 'POST') {
      try {
        return await uploadHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil.bind(ctx),
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // Handle View Route
    if (url.pathname.startsWith('/api/notes/view/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const noteId = parts[parts.length - 1];
      try {
        return await viewHandler({
          request,
          env,
          params: { noteId },
          waitUntil: ctx.waitUntil.bind(ctx),
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // Handle Download Route
    if (url.pathname.startsWith('/api/notes/dl/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const noteId = parts[parts.length - 1];
      try {
        return await dlHandler({
          request,
          env,
          params: { noteId },
          waitUntil: ctx.waitUntil.bind(ctx),
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // Handle Delete Route
    if (url.pathname.startsWith('/api/notes/del/') && request.method === 'DELETE') {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const noteId = parts[parts.length - 1];
      try {
        return await delHandler({
          request,
          env,
          params: { noteId },
          waitUntil: ctx.waitUntil.bind(ctx),
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // ── Test Endpoints ────────────────────────────────
    if (url.pathname === '/api/student-class-tests' && request.method === 'GET') {
      return await studentClassTestsHandler({request,env,params:{},waitUntil:ctx.waitUntil?ctx.waitUntil.bind(ctx):()=>{},next:()=>Promise.resolve(new Response('')),data:{}} as any);
    }

    if (url.pathname === '/api/tests/upload' && request.method === 'POST') {
      try {
        return await testUploadHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/tests/view/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const testId = parts[parts.length - 1];
      try {
        return await testViewHandler({
          request,
          env,
          params: { testId },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/tests/dl/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const testId = parts[parts.length - 1];
      try {
        return await testDlHandler({
          request,
          env,
          params: { testId },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/tests/del/') && request.method === 'DELETE') {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const testId = parts[parts.length - 1];
      try {
        return await testDelHandler({
          request,
          env,
          params: { testId },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // ── Submission Endpoints ──────────────────────────
    if (url.pathname === '/api/submissions/upload' && request.method === 'POST') {
      try {
        return await submissionUploadHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/submissions/view/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const submissionId = parts[parts.length - 1];
      try {
        return await submissionViewHandler({
          request,
          env,
          params: { submissionId },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/submissions/dl/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const parts = cleanPath.split('/');
      const submissionId = parts[parts.length - 1];
      try {
        return await submissionDlHandler({
          request,
          env,
          params: { submissionId },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname === '/api/submissions/grade' && request.method === 'POST') {
      try {
        return await submissionGradeHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // ── Profile Picture (Avatar) Endpoints ──────────
    if (url.pathname === '/api/profiles/avatar/upload' && request.method === 'POST') {
      try {
        return await avatarUploadHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname === '/api/profiles/avatar/delete' && (request.method === 'DELETE' || request.method === 'POST')) {
      try {
        const handler = request.method === 'DELETE' ? avatarDeleteHandler : avatarDeletePostHandler;
        return await handler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/profiles/avatar/view/') || url.pathname.startsWith('/api/profiles/avatar/')) {
      const cleanPath = url.pathname.replace(/\/+$/, '');
      const prefix = cleanPath.startsWith('/api/profiles/avatar/view/') ? '/api/profiles/avatar/view/' : '/api/profiles/avatar/';
      const rawKey = cleanPath.slice(prefix.length);
      try {
        return await avatarViewHandler({
          request,
          env,
          params: { key: rawKey },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // ── Chat Attachment Endpoints ──────────
    if (url.pathname === '/api/chat/upload' && request.method === 'POST') {
      try {
        return await chatUploadHandler({
          request,
          env,
          params: {},
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    if (url.pathname.startsWith('/api/chat/attachment/') && request.method === 'GET') {
      const rawKey = url.pathname.slice('/api/chat/attachment/'.length);
      try { if (decodeURIComponent(rawKey).startsWith('private-bookstore/')) return new Response(null,{status:404}); }
      catch { return new Response(null,{status:400}); }
      try {
        return await chatAttachmentHandler({
          request,
          env,
          params: { key: rawKey },
          waitUntil: ctx.waitUntil ? ctx.waitUntil.bind(ctx) : () => {},
          next: () => Promise.resolve(new Response('')),
          data: {}
        } as any);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500 });
      }
    }

    // Never let unmatched /api/* requests fall through to static assets (which returns 405 on POST/PUT)
    if (url.pathname.startsWith('/api/')) {
      return new Response(
        JSON.stringify({
          error: `API route not found: ${request.method} ${url.pathname}`,
          code: 'API_ROUTE_NOT_FOUND',
        }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    // Serve Static Assets for all other routes
    if (env.ASSETS) {
      const hasFileExt = /\.[a-zA-Z0-9]+$/.test(url.pathname);
      const assetResponse = await env.ASSETS.fetch(request);

      if (url.pathname === '/' || url.pathname === '/index.html') {
        const headers = new Headers(assetResponse.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        return new Response(assetResponse.body, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }

      if (assetResponse.status === 404) {
        if (hasFileExt || url.pathname.startsWith('/assets/')) {
          return new Response('Not Found', { status: 404, headers: {
            'Cache-Control': 'no-store',
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          } });
        }
        // Only navigation paths use SPA fallback. Fetch "/" rather than
        // "/index.html", which the asset service canonicalizes with a redirect.
        const indexUrl = new URL('/', request.url);
        const indexResponse = await env.ASSETS.fetch(new Request(indexUrl, request));
        const headers = new Headers(indexResponse.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        return new Response(indexResponse.body, {
          status: indexResponse.status,
          statusText: indexResponse.statusText,
          headers,
        });
      }

      return assetResponse;
    }

    return new Response('Not Found', { status: 404 });
  }
};

export { handleStudentClassMeeting as ownStudentMeeting };
