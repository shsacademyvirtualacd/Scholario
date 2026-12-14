import { handleScholarshipIntake, handleDashboardScholarshipApplication } from '../functions/api/scholarship-intake';
import { handleStudentSections } from '../functions/api/admin/student-sections';
import { createClient } from '@supabase/supabase-js';
import {storeApi} from './storeApi';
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
import { handleReviews } from '../functions/api/reviews';
import {
  onRequestPost as syncNotesPostHandler,
  onRequestOptions as syncNotesOptionsHandler,
} from '../functions/api/knowledge-base/sync-notes';

export interface Env {
  NOTES_BUCKET: any;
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
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
  SEND_EMAIL_HOOK_SECRET?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_REVIEW_ADMIN_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: any): Promise<Response> {
    const url = new URL(request.url);

    // Normalize path by stripping trailing slashes for routing checks
    const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';

    if (['/api/admin/student-sections','/api/admin/scholarship-exam'].includes(normalizedPath))
      return handleStudentSections(request, env);
    if (normalizedPath === '/api/scholarship/dashboard-application') return handleDashboardScholarshipApplication(request, env);
    if (normalizedPath === '/api/scholarship/apply') return handleScholarshipIntake(request, env);
    if (normalizedPath === '/api/admin/scholarship-intake') return handleScholarshipIntake(request, env, true);
    if (normalizedPath === '/api/reviews') return handleReviews(request, env);
    if (normalizedPath === '/api/my-timetable') return ownTimetable(request,env);
    if (normalizedPath.startsWith('/api/store/')) return storeApi(request,env);
    if (normalizedPath === '/api/admin/manual-student') return handleManualStudent(request, env, 'create');
    if (normalizedPath === '/api/auth/change-temporary-password') return handleManualStudent(request, env, 'rotate');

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
      const isApi = false;
      const hasFileExt = /\.[a-zA-Z0-9]+$/.test(url.pathname);

      const assetResponse = await env.ASSETS.fetch(request);
      
      // If index.html or root navigation, enforce no-cache header
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const headers = new Headers(assetResponse.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        return new Response(assetResponse.body, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }

      // If not-found (status 404 or >= 400) and the request is for a web page (not an API or static file with extension)
      if (
        (assetResponse.status === 404 || assetResponse.status >= 400) && 
        !isApi && 
        !hasFileExt
      ) {
        // SPA Fallback: serve /index.html for React client-side routing with no-cache
        const indexUrl = new URL('/index.html', request.url);
        const indexRequest = new Request(indexUrl, request);
        const indexResponse = await env.ASSETS.fetch(indexRequest);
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

// Resolve identities on the server. Never accept a profile ID or a role from the caller.
async function ownTimetable(request: Request, env: Env): Promise<Response> {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
  if (request.method !== 'GET') return reply({}, 405);
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return reply({}, 401);
  const url = env.SCHOLARIO_PROVISIONING_SUPABASE_URL;
  const key = env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  if (!url || !key) return reply({}, 503);
  try {
    const db = createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const {data:{user},error} = await db.auth.getUser(token);
    if (error || !user?.email || !user.email_confirmed_at) return reply({}, 401);
    const read = async (query: any) => {
      const result = await query;
      if (result.error) throw result.error;
      return result.data;
    };
    const email = user.email.toLowerCase();
    const [profile, roster] = await Promise.all([
      read(db.from('profiles').select('*').eq('id',user.id).maybeSingle()),
      read(db.from('roster').select('id,profile_id,role,class_ids,suspended,fee_suspended').eq('email',email).maybeSingle())
    ]);
    if (!profile || !roster || roster.suspended || roster.fee_suspended ||
        roster.role !== profile.role || !['student','teacher'].includes(roster.role) ||
        (roster.profile_id && roster.profile_id !== user.id)) return reply({},403);

    const teacher = roster.role === 'teacher';
    // Roster class IDs can be user-editable. Never elevate them to privileged access.
    const teacherIds = new Set<string>();
    const explicit = new Set<string>();
    if (teacher) {
      teacherIds.add(user.id);
      const records = await read(db.from('teachers').select('*').eq('email',email));
      for (const row of records) {
        if (row.is_active !== false && (!row.user_id || row.user_id === user.id)) teacherIds.add(row.id);
      }
    } else {
      const fee = await read(db.from('fee_statuses').select('status').eq('student_id', user.id).maybeSingle());
      if (fee?.status !== 'paid') return reply({},403);
      const enrolled = await read(db.from('enrollments').select('offering_id').eq('student_id',user.id));
      for (const entry of enrolled) explicit.add(entry.offering_id);
    }
    const filters = [];
    const safe = (ids: Set<string>) => [...ids].filter(id => typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id)).join(',');
    if (safe(explicit)) filters.push('id.in.(' + safe(explicit) + ')');
    if (teacher) filters.push('teacher_id.in.(' + safe(teacherIds) + ')');
    // Class-only membership can show timetable details, never private meeting URLs.
    const cohort = !teacher && /^[a-f0-9-]{36}$/i.test(profile.class_id || '') ? profile.class_id : null;
    if (cohort) filters.push('class_id.eq.'+cohort);
    const offerings = filters.length ? await read(db.from('class_offerings')
      .select('id,class_id,stream_id,teacher_id,subject_id,subject:subjects(name),class:classes(id,grade,board_id),teacher:teachers(id,full_name)')
      .or(filters.join(','))) : [];
    const normalize = (s: unknown) => String(s || '').toLowerCase().trim();
    const subjects = new Set((Array.isArray(profile.subjects) ? profile.subjects : []).map(normalize));
    const courses = new Map<string,any>();
    for (const o of offerings) {
      if (teacher && !teacherIds.has(o.teacher_id)) continue;
      if (!teacher && ((!explicit.has(o.id) && (!cohort || o.class_id !== cohort ||
          (o.stream_id && o.stream_id !== profile.stream_id))) ||
          (profile.plan_type === 'custom' && !subjects.has(normalize(o.subject?.name))))) continue;
      courses.set(o.id,o);
    }
    const conditions = [];
    if (courses.size) conditions.push('offering_id.in.(' + [...courses.keys()].join(',') + ')');
    if (cohort && profile.plan_type !== 'custom') conditions.push('class_id.eq.'+cohort);
    const rows = conditions.length ? await read(db.from('class_slots')
      .select('id,offering_id,class_id,stream_id,custom_title,day_of_week,start_time,end_time,room_or_link,is_cancelled')
      .or(conditions.join(',')).order('day_of_week').order('start_time')) : [];
    const slots = rows.filter((s:any) => (courses.has(s.offering_id) ||
      (!s.offering_id && cohort && s.class_id === cohort && profile.plan_type !== 'custom')) &&
      (teacher || !s.stream_id || s.stream_id === 'all' || s.stream_id === profile.stream_id ||
        (explicit.has(s.offering_id) && courses.get(s.offering_id)?.stream_id === s.stream_id))).map((s:any) => ({...s,room_or_link:teacher || explicit.has(s.offering_id) ? s.room_or_link : null,day_of_week:Number(s.day_of_week),offering:courses.get(s.offering_id)}));
    const today = new Date(Date.now()+5*3600000);
    const end = new Date(today.getTime()+6*86400000);
    const links = slots.length ? await db.from('class_session_links')
      .select('slot_id,session_date,offering_id,link_url,substitute_teacher_name')
      .in('slot_id', slots.filter((s:any)=>!s.is_cancelled && (teacher || explicit.has(s.offering_id))).map((s:any)=>s.id))
      .gte('session_date',today.toISOString().slice(0,10)).lte('session_date',end.toISOString().slice(0,10)) : null;
    for (const slot of slots) {
      slot.sessionLinks = (links?.data || []).filter(row => row.slot_id === slot.id &&
        (!row.offering_id || row.offering_id === slot.offering_id) &&
        (new Date(row.session_date+'T00:00:00Z').getUTCDay()+6)%7 === slot.day_of_week);
    }
    return reply({id:user.id,role:roster.role,slots});
  } catch {
    return reply({error:'Timetable lookup failed'},503);
  }
}
