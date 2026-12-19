import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { computePayableFee } from '../../src/lib/feeCalculation';
import { buildScholarioEmailLayout, escapeHtml, normalizeEmailAddress, sendTransactionalEmail } from './email';

export interface ScholarshipEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_DATABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  FROM_EMAIL?: string;
  SCHOLARSHIP_ADMIN_EMAIL?: string;
  NOTES_BUCKET?: any;
}

export interface LocalFileEntry {
  buffer: Uint8Array;
  mimeType: string;
  filename: string;
}

const ADMIN_NOTIFICATION_EMAIL = 'shsvirtualadmin@gmail.com';
const PRODUCTION_SITE = 'https://scholario.me';
const PKT_TIMEZONE = 'Asia/Karachi';
const CONFIRM_TTL_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();

const supabaseOpts = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function getProcEnv(): Record<string, string | undefined> {
  return typeof process !== 'undefined' && process.env ? process.env : {};
}

function sanitizeHttpOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes('placeholder') ||
    trimmed.includes('YOUR_') ||
    trimmed.includes('example.com')
  ) {
    return null;
  }
  try {
    const u = new URL(trimmed);
    const isLocalHttp = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    if ((u.protocol === 'https:' || isLocalHttp) && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash) {
      return u.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeSecret(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('your_') || trimmed.includes('your-') || trimmed.includes('placeholder') || trimmed.includes('[')) {
    return '';
  }
  return trimmed;
}

export function resolveScholarshipConfig(env: ScholarshipEnv = {}) {
  const p = getProcEnv();
  const supabaseUrl =
    sanitizeHttpOrigin(env.SUPABASE_URL) ||
    sanitizeHttpOrigin(env.SCHOLARIO_PROVISIONING_SUPABASE_URL) ||
    sanitizeHttpOrigin(env.VITE_SUPABASE_URL) ||
    sanitizeHttpOrigin(env.VITE_DATABASE_URL) ||
    sanitizeHttpOrigin(p.SUPABASE_URL) ||
    sanitizeHttpOrigin(p.SCHOLARIO_PROVISIONING_SUPABASE_URL) ||
    sanitizeHttpOrigin(p.VITE_SUPABASE_URL) ||
    sanitizeHttpOrigin(p.VITE_DATABASE_URL) ||
    '';

  const serviceKey =
    sanitizeSecret(env.SUPABASE_SERVICE_ROLE_KEY) ||
    sanitizeSecret(env.SCHOLARIO_PROVISIONING_SERVICE_KEY) ||
    sanitizeSecret(p.SUPABASE_SERVICE_ROLE_KEY) ||
    sanitizeSecret(p.SCHOLARIO_PROVISIONING_SERVICE_KEY);

  const anonKey =
    sanitizeSecret(env.SUPABASE_ANON_KEY) ||
    sanitizeSecret(env.VITE_SUPABASE_ANON_KEY) ||
    sanitizeSecret(env.VITE_DATABASE_ANON_KEY) ||
    sanitizeSecret(p.SUPABASE_ANON_KEY) ||
    sanitizeSecret(p.VITE_SUPABASE_ANON_KEY) ||
    sanitizeSecret(p.VITE_DATABASE_ANON_KEY);

  const passwordKeyRaw =
    sanitizeSecret(env.SCHOLARIO_PROVISIONING_PASSWORD_KEY) ||
    sanitizeSecret(p.SCHOLARIO_PROVISIONING_PASSWORD_KEY);

  const emailEnv: ScholarshipEnv = {
    RESEND_API_KEY: sanitizeSecret(env.RESEND_API_KEY) || sanitizeSecret(p.RESEND_API_KEY),
    RESEND_FROM: (env.RESEND_FROM || p.RESEND_FROM || '').trim(),
    FROM_EMAIL: (env.FROM_EMAIL || p.FROM_EMAIL || '').trim(),
  };

  const adminEmail =
    normalizeEmailAddress(env.SCHOLARSHIP_ADMIN_EMAIL || p.SCHOLARSHIP_ADMIN_EMAIL) || ADMIN_NOTIFICATION_EMAIL;

  return { supabaseUrl, serviceKey, anonKey, passwordKeyRaw, emailEnv, adminEmail };
}

function getServiceClient(env: ScholarshipEnv): { client: SupabaseClient | null; cfg: ReturnType<typeof resolveScholarshipConfig> } {
  const cfg = resolveScholarshipConfig(env);
  if (!cfg.supabaseUrl || !cfg.serviceKey) {
    return { client: null, cfg };
  }
  return {
    client: createClient(cfg.supabaseUrl, cfg.serviceKey, supabaseOpts),
    cfg,
  };
}

async function importPasswordHmacKey(rawBase64: string): Promise<CryptoKey | null> {
  try {
    if (!rawBase64) return null;
    const bytes = Uint8Array.from(atob(rawBase64.trim()), (c) => c.charCodeAt(0));
    if (bytes.length !== 32) return null;
    return await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  } catch {
    return null;
  }
}

function extractBearer(request: Request): string {
  const header = request.headers.get('Authorization') || request.headers.get('authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  if (match?.[1]) return match[1];
  try {
    const url = new URL(request.url);
    return (url.searchParams.get('token') || '').trim();
  } catch {
    return '';
  }
}

async function readJsonBody(request: Request, maxBytes = 64 * 1024): Promise<Record<string, unknown> | null> {
  const rawLen = Number(request.headers.get('content-length'));
  if (!Number.isNaN(rawLen) && rawLen > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const parsed: unknown = JSON.parse(text + decoder.decode());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function getAppOrigin(request: Request): string {
  try {
    const url = new URL(request.url);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      return url.origin;
    }
  } catch {
    // ignore
  }
  return PRODUCTION_SITE;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generateRandomTokenHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateTemporaryPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*_-';
  const all = upper + lower + digits + symbols;

  const pickChar = (charset: string): string => {
    const buf = new Uint32Array(1);
    const maxValid = Math.floor(0xffffffff / charset.length) * charset.length;
    for (;;) {
      crypto.getRandomValues(buf);
      if (buf[0] < maxValid) return charset[buf[0] % charset.length];
    }
  };

  const chars = [pickChar(upper), pickChar(lower), pickChar(digits), pickChar(symbols)];
  while (chars.length < length) {
    chars.push(pickChar(all));
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export function formatServerPktTimestamp(input?: Date | string | number | null): string {
  if (!input) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  return (
    new Intl.DateTimeFormat('en-US', {
      timeZone: PKT_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d) + ' PKT'
  );
}

async function checkEmailHasAccount(service: SupabaseClient, emailLower: string): Promise<{ exists: boolean; userId: string | null }> {
  // 1. Authoritative Postgres RPC against auth.users + public.roster
  try {
    const { data: userIdData, error: rpcErr } = await service.rpc('scholario_find_user_id_by_email', {
      p_email: emailLower,
    });
    if (!rpcErr && typeof userIdData === 'string' && UUID_RE.test(userIdData)) {
      return { exists: true, userId: userIdData };
    }
    const { data: boolData, error: boolErr } = await service.rpc('scholario_email_has_account', {
      p_email: emailLower,
    });
    if (!boolErr && typeof boolData === 'boolean') {
      return { exists: boolData, userId: null };
    }
  } catch {
    // Fall through to REST/Admin checks if RPC is unavailable
  }

  // 2. Fallback: check linked roster row
  try {
    const { data: rosterRow } = await service
      .from('roster')
      .select('profile_id')
      .ilike('email', emailLower)
      .maybeSingle();
    if (rosterRow?.profile_id) {
      return { exists: true, userId: String(rosterRow.profile_id) };
    }
  } catch {
    // ignore
  }

  // 3. Fallback: scan auth.admin.listUsers
  try {
    for (let page = 1; page <= 10; page++) {
      const { data: listed, error: listErr } = await service.auth.admin.listUsers({ page, perPage: 200 });
      if (listErr || !listed?.users?.length) break;
      const hit = listed.users.find((u) => (u.email || '').trim().toLowerCase() === emailLower);
      if (hit) return { exists: true, userId: hit.id };
      if (listed.users.length < 200) break;
    }
  } catch {
    // ignore
  }

  return { exists: false, userId: null };
}

async function resolveBoardBaseFee(
  service: SupabaseClient,
  boardId: string,
  classId: string | null,
  grade: string
): Promise<number> {
  try {
    if (classId) {
      const { data } = await service
        .from('fee_configs')
        .select('amount')
        .eq('class_id', classId)
        .maybeSingle();
      if (data && Number(data.amount) > 0) return Number(data.amount);
    }
  } catch {
    // ignore
  }

  const b = boardId.toLowerCase();
  if (b === 'ielts') return 5000;
  if (b === 'olevel' || b === 'alevel') return 6000;
  if (grade === '11' || grade === '12') return 3500;
  return 3000;
}

async function resolveClassAndOfferings(
  service: SupabaseClient,
  board: string,
  grade: string,
  streamName?: string | null
): Promise<{
  boardId: string;
  classId: string | null;
  streamId: string | null;
  offeringIds: string[];
  subjectNames: string[];
}> {
  const boardId = (board || 'fbise').trim().toLowerCase();
  const cleanGrade = String(grade || '').trim();
  const cleanStream = (streamName || '').trim().toLowerCase();

  let classId: string | null = null;
  let streamId: string | null = null;

  try {
    const { data: classRows } = await service
      .from('classes')
      .select('id, board_id, grade, display_name')
      .eq('board_id', boardId);

    const matchedClass = (classRows || []).find((c: any) => {
      const g = String(c.grade || '').trim().toLowerCase();
      return g === cleanGrade.toLowerCase() || (boardId === 'ielts' && g.includes('ielts'));
    }) || (classRows || [])[0];

    if (matchedClass?.id) {
      classId = matchedClass.id;
    }
  } catch {
    // ignore
  }

  if (classId && cleanStream) {
    try {
      const { data: streamRows } = await service
        .from('streams')
        .select('id, name')
        .eq('class_id', classId);
      const matchedStream = (streamRows || []).find((s: any) => {
        const sName = String(s.name || '').trim().toLowerCase();
        return sName === cleanStream || sName.includes(cleanStream) || cleanStream.includes(sName);
      });
      if (matchedStream?.id) {
        streamId = matchedStream.id;
      }
    } catch {
      // ignore
    }
  }

  const offeringIds: string[] = [];
  const subjectNames: string[] = [];
  if (classId) {
    try {
      const { data: offeringRows } = await service
        .from('class_offerings')
        .select('id, stream_id, subject:subjects(name)')
        .eq('class_id', classId);

      const scoped = (offeringRows || []).filter((o: any) => {
        if (!streamId) return true;
        return !o.stream_id || o.stream_id === streamId;
      });

      const finalRows = (scoped.length > 0 ? scoped : offeringRows || []).slice(0, 24);
      for (const row of finalRows) {
        if (row.id && UUID_RE.test(row.id)) {
          offeringIds.push(row.id);
          const sub = Array.isArray(row.subject) ? row.subject[0] : row.subject;
          if (sub?.name) subjectNames.push(sub.name);
        }
      }
    } catch {
      // ignore
    }
  }

  return { boardId, classId, streamId, offeringIds, subjectNames };
}

function generateNumericId(): string {
  const bytes = new Uint32Array(2);
  crypto.getRandomValues(bytes);
  const num = ((bytes[0] % 9) + 1) * 1000000 + (bytes[1] % 1000000);
  return String(num);
}

// =============================================================================
// 1. MARKSHEET PROOF UPLOAD & PROTECTED DOCUMENT ACCESS
// =============================================================================

export async function handleScholarshipProofUpload(
  request: Request,
  env: ScholarshipEnv,
  localStore?: Map<string, LocalFileEntry>
): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: 'Invalid form upload payload.' }, 400);
  }

  const file = formData.get('file') as File | null;
  if (!file || typeof file.arrayBuffer !== 'function') {
    return json({ error: 'Please select a marksheet or result card file.' }, 400);
  }

  const maxBytes = 10 * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) {
    return json({ error: 'File must be between 1 byte and 10 MB.' }, 413);
  }

  const allowedTypes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
  const extMatch = /\.([a-zA-Z0-9]+)$/.exec(file.name || '');
  const ext = (extMatch?.[1] || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();
  const extAllowed = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']).has(ext);
  if (!allowedTypes.has(mime) && !extAllowed) {
    return json({ error: 'Unsupported format. Please upload PDF, PNG, JPG, or WEBP.' }, 400);
  }

  const safeName = (file.name || `proof.${ext || 'pdf'}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  const key = `scholarships/proofs/${crypto.randomUUID()}_${safeName}`;
  const buffer = new Uint8Array(await file.arrayBuffer());
  const contentType =
    mime && allowedTypes.has(mime)
      ? mime
      : ext === 'pdf'
      ? 'application/pdf'
      : ext === 'png'
      ? 'image/png'
      : ext === 'webp'
      ? 'image/webp'
      : 'image/jpeg';

  if (env.NOTES_BUCKET) {
    await env.NOTES_BUCKET.put(key, buffer, {
      httpMetadata: {
        contentType,
        contentDisposition: `inline; filename="${safeName}"`,
      },
      customMetadata: {
        category: 'scholarship_proof',
      },
    });
  } else if (localStore) {
    localStore.set(key, { buffer, mimeType: contentType, filename: safeName });
  } else {
    return json({ error: 'Document storage is temporarily unavailable.' }, 503);
  }

  return json({
    ok: true,
    key,
    url: `/api/scholarships/document/${key}`,
  });
}

export async function handleScholarshipDocumentGet(
  request: Request,
  env: ScholarshipEnv,
  rawKey: string,
  localStore?: Map<string, LocalFileEntry>
): Promise<Response> {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const bearer = extractBearer(request);
  if (!bearer) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { client: service } = getServiceClient(env);
  if (!service) {
    return new Response('Server database is not configured.', { status: 503 });
  }

  const { data: { user }, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !user) {
    return new Response('Unauthorized', { status: 401 });
  }

  const cleanKey = decodeURIComponent(rawKey || '').replace(/^\/+/, '');
  if (!cleanKey.startsWith('scholarships/proofs/') || cleanKey.includes('..')) {
    return new Response('Invalid document path', { status: 400 });
  }

  const { data: callerProfile } = await service
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  const isAdmin = callerProfile?.role === 'admin';
  if (!isAdmin) {
    const expectedPath = `/api/scholarships/document/${cleanKey}`;
    const { data: ownApps } = await service
      .from('scholarship_applications')
      .select('id, proof_document_url')
      .eq('student_id', user.id);

    const ownsDoc = (ownApps || []).some((a: any) =>
      typeof a.proof_document_url === 'string' &&
      (a.proof_document_url === expectedPath || a.proof_document_url.includes(cleanKey))
    );
    if (!ownsDoc) {
      return new Response('Forbidden', { status: 403 });
    }
  }

  if (env.NOTES_BUCKET) {
    const obj = await env.NOTES_BUCKET.get(cleanKey);
    if (!obj) return new Response('Document not found', { status: 404 });
    const headers = new Headers();
    obj.writeHttpMetadata(headers as any);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'private, no-store');
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', cleanKey.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    }
    return new Response(obj.body as any, { status: 200, headers });
  }

  const localEntry = localStore?.get(cleanKey);
  if (localEntry) {
    return new Response(Buffer.from(localEntry.buffer), {
      status: 200,
      headers: {
        'Content-Type': localEntry.mimeType,
        'Content-Disposition': `inline; filename="${localEntry.filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  }

  return new Response('Document not found', { status: 404 });
}

// =============================================================================
// 2. PUBLIC SCHOLARSHIP APPLY (LOGGED OUT) + EMAIL CONFIRMATION
// =============================================================================

export async function handlePublicScholarshipApply(request: Request, env: ScholarshipEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const body = await readJsonBody(request);
  if (!body) {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const applicantName = typeof body.applicant_name === 'string' ? body.applicant_name.trim() : '';
  const applicantEmail = normalizeEmailAddress(body.applicant_email).toLowerCase();
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
  const board = typeof body.board === 'string' ? body.board.trim().toLowerCase() : '';
  const classGrade = typeof body.class_grade === 'string' || typeof body.class_grade === 'number'
    ? String(body.class_grade).trim()
    : '';
  const stream = typeof body.stream === 'string' ? body.stream.trim().slice(0, 120) : '';
  const isImprovement = Boolean(body.is_improvement);
  const rawMarks = Number(body.claimed_marks_percentage);
  const claimedMarks = Number.isFinite(rawMarks) ? Math.max(0, Math.min(100, rawMarks)) : (isImprovement ? 75 : NaN);
  const proofDocUrl = typeof body.proof_document_url === 'string' ? body.proof_document_url.trim().slice(0, 500) : '';

  if (applicantName.length < 2 || applicantName.length > 120) {
    return json({ error: 'Please enter your full name (2–120 characters).' }, 400);
  }
  if (!applicantEmail) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }
  if (!board || !classGrade || !stream) {
    return json({ error: 'Please select your board, grade, and stream.' }, 400);
  }
  if (!isImprovement && (Number.isNaN(claimedMarks) || claimedMarks < 70 || claimedMarks > 100)) {
    return json({ error: 'Please enter a valid marks percentage between 70% and 100% (or select Improvement Student).' }, 400);
  }

  const { client: service, cfg } = getServiceClient(env);
  if (!service) {
    return json({ error: 'Scholarship service is temporarily unavailable.' }, 503);
  }

  // 1. Reject if email already belongs to an existing account
  const accountCheck = await checkEmailHasAccount(service, applicantEmail);
  if (accountCheck.exists) {
    return json(
      { error: 'This email is already registered. Please log in and apply from your dashboard.' },
      409
    );
  }

  // 2. Block duplicate confirmed pending applications for the same email
  const { data: existingPending, error: dupCheckErr } = await service
    .from('scholarship_applications')
    .select('id, status, email_confirmed')
    .ilike('applicant_email', applicantEmail)
    .eq('status', 'pending')
    .eq('email_confirmed', true)
    .limit(1);

  if (dupCheckErr) {
    return json({ error: 'Could not verify application status. Please try again.' }, 503);
  }
  if (existingPending && existingPending.length > 0) {
    return json(
      { error: 'A pending scholarship application already exists for this email address. Please wait for our review.' },
      409
    );
  }

  // Clean up any stale unconfirmed drafts for this email before creating a fresh confirmation token
  await service
    .from('scholarship_applications')
    .delete()
    .ilike('applicant_email', applicantEmail)
    .eq('status', 'pending')
    .eq('email_confirmed', false);

  const rawToken = generateRandomTokenHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + CONFIRM_TTL_MS).toISOString();

  const insertPayload = {
    student_id: null,
    applicant_name: applicantName,
    applicant_email: applicantEmail,
    phone: phone || null,
    board,
    class_grade: classGrade,
    stream,
    claimed_marks_percentage: Number.isNaN(claimedMarks) ? 75 : claimedMarks,
    is_improvement: isImprovement,
    proof_document_url: proofDocUrl || '',
    status: 'pending',
    applied_discount_percentage: 0,
    academic_term: 'Current Term',
    email_confirmed: false,
    confirmation_token_hash: tokenHash,
    confirmation_expires_at: expiresIso,
    admin_notes: isImprovement
      ? 'Public application — Improvement student (50% scholarship candidate)'
      : 'Public scholarship application',
    created_at: nowIso,
    updated_at: nowIso,
  };

  const { data: inserted, error: insertErr } = await service
    .from('scholarship_applications')
    .insert(insertPayload)
    .select('id')
    .single();

  if (insertErr || !inserted?.id) {
    return json({ error: 'Could not save your scholarship application. Please try again.' }, 503);
  }

  const confirmUrl = `${getAppOrigin(request)}/scholarship/confirm?token=${encodeURIComponent(rawToken)}`;
  const bodyHtml = `
    <p style="margin:0 0 12px 0;">Please confirm your email address to complete your Scholario merit scholarship application.</p>
    <div style="background:#FAFAFA;border:1px solid #E5E5E5;border-radius:10px;padding:14px 16px;margin:0 0 18px 0;font-size:13px;">
      <div><strong>Board:</strong> ${escapeHtml(board.toUpperCase())}</div>
      <div><strong>Grade:</strong> ${escapeHtml(classGrade)}</div>
      <div><strong>Stream:</strong> ${escapeHtml(stream)}</div>
      <div><strong>Marks / Track:</strong> ${escapeHtml(isImprovement ? 'Improvement Student (50% Merit Track)' : `${claimedMarks}%`)}</div>
    </div>
    <p style="margin:0;">Once you click the button below, your application will be submitted for review by our administration team.</p>
  `;

  const emailRes = await sendTransactionalEmail(cfg.emailEnv, {
    to: applicantEmail,
    subject: 'Confirm your Scholario scholarship application',
    html: buildScholarioEmailLayout({
      heading: 'Confirm Your Scholarship Application',
      greetingName: applicantName,
      bodyHtml,
      ctaLabel: 'Confirm Scholarship Application',
      ctaUrl: confirmUrl,
      footerNote: 'This confirmation link expires in 24 hours. If you did not submit this application, you can ignore this email.',
    }),
    text: `Confirm your Scholario scholarship application\n\nBoard: ${board.toUpperCase()}\nGrade: ${classGrade}\nStream: ${stream}\n\nOpen this link within 24 hours to submit your application:\n${confirmUrl}\n`,
    idempotencyKey: `scholarship-confirm-req/${inserted.id}`,
  });

  if (!emailRes.ok) {
    // Roll back unconfirmed draft so the applicant isn't stuck
    await service.from('scholarship_applications').delete().eq('id', inserted.id);
    return json(
      { error: emailRes.message || 'Application email is temporarily unavailable. Please try again shortly.' },
      emailRes.status >= 400 ? emailRes.status : 503
    );
  }

  return json(
    {
      ok: true,
      id: inserted.id,
      message: 'Please check your inbox and click the confirmation link to complete your scholarship application.',
    },
    201
  );
}

// =============================================================================
// 3. PUBLIC SCHOLARSHIP CONFIRMATION LINK HANDLER
// =============================================================================

async function sendApplicationReceiptAndAdminEmails(params: {
  service: SupabaseClient;
  cfg: ReturnType<typeof resolveScholarshipConfig>;
  app: Record<string, any>;
  siteOrigin: string;
}) {
  const { service, cfg, app, siteOrigin } = params;
  const nowIso = new Date().toISOString();
  const marksLabel = app.is_improvement
    ? 'Improvement Student (50% Merit Track)'
    : `${app.claimed_marks_percentage}%`;

  const receiptHtml = `
    <p style="margin:0 0 14px 0;"><strong>Application received.</strong> We have received your merit scholarship application and forwarded it to our administration team for review.</p>
    <div style="background:#FAFAFA;border:1px solid #E5E5E5;border-radius:10px;padding:14px 16px;margin:0 0 18px 0;font-size:13px;line-height:1.6;">
      <div><strong>Applicant:</strong> ${escapeHtml(app.applicant_name)}</div>
      <div><strong>Email:</strong> ${escapeHtml(app.applicant_email)}</div>
      <div><strong>Board:</strong> ${escapeHtml(String(app.board || '').toUpperCase())}</div>
      <div><strong>Grade / Class:</strong> ${escapeHtml(app.class_grade)}</div>
      <div><strong>Stream:</strong> ${escapeHtml(app.stream || 'Standard')}</div>
      <div><strong>Submitted Marks / Track:</strong> ${escapeHtml(marksLabel)}</div>
    </div>
    <p style="margin:0;">We will email you again as soon as your scholarship decision is ready.</p>
  `;

  const receiptRes = await sendTransactionalEmail(cfg.emailEnv, {
    to: app.applicant_email,
    subject: 'Application received — Scholario Scholarship',
    html: buildScholarioEmailLayout({
      heading: 'Scholarship Application Received',
      greetingName: app.applicant_name,
      bodyHtml: receiptHtml,
      footerNote: 'Thank you for applying to Scholario · SHS Virtual Academy.',
    }),
    text: `Application received.\n\nWe have received your Scholario scholarship application.\nApplicant: ${app.applicant_name}\nBoard: ${String(app.board || '').toUpperCase()}\nGrade: ${app.class_grade}\nStream: ${app.stream || 'Standard'}\nMarks / Track: ${marksLabel}\n\nWe will email you again once your application has been reviewed.`,
    idempotencyKey: `scholarship-receipt/${app.id}`,
  });

  const adminReviewUrl = `${siteOrigin}/admin/fees?tab=scholarships`;
  const adminHtml = `
    <p style="margin:0 0 14px 0;">A confirmed scholarship application has been received and is ready for review.</p>
    <table role="presentation" cellspacing="0" cellpadding="6" border="0" style="width:100%;background:#FAFAFA;border:1px solid #E5E5E5;border-radius:10px;font-size:13px;margin:0 0 18px 0;">
      <tr><td style="font-weight:700;width:150px;">Applicant Name</td><td>${escapeHtml(app.applicant_name)}</td></tr>
      <tr><td style="font-weight:700;">Email</td><td>${escapeHtml(app.applicant_email)}</td></tr>
      <tr><td style="font-weight:700;">Phone / WhatsApp</td><td>${escapeHtml(app.phone || 'Not provided')}</td></tr>
      <tr><td style="font-weight:700;">Board</td><td>${escapeHtml(String(app.board || '').toUpperCase())}</td></tr>
      <tr><td style="font-weight:700;">Grade / Class</td><td>${escapeHtml(app.class_grade)}</td></tr>
      <tr><td style="font-weight:700;">Stream</td><td>${escapeHtml(app.stream || 'Not specified')}</td></tr>
      <tr><td style="font-weight:700;">Claimed Marks</td><td>${escapeHtml(marksLabel)}</td></tr>
      <tr><td style="font-weight:700;">Account Type</td><td>${app.student_id ? 'Existing logged-in student' : 'New applicant (account will be created on approval)'}</td></tr>
      <tr><td style="font-weight:700;">Marksheet Proof</td><td>${app.proof_document_url ? 'Attached in admin queue' : 'Not attached'}</td></tr>
      <tr><td style="font-weight:700;">Submitted At</td><td>${escapeHtml(formatServerPktTimestamp(app.created_at || nowIso))}</td></tr>
    </table>
  `;

  const adminRes = await sendTransactionalEmail(cfg.emailEnv, {
    to: cfg.adminEmail,
    subject: `New Scholarship Application — ${app.applicant_name} (${String(app.board || '').toUpperCase()} Grade ${app.class_grade})`,
    html: buildScholarioEmailLayout({
      heading: 'New Scholarship Application Details',
      greetingName: 'Scholario Administration',
      bodyHtml: adminHtml,
      ctaLabel: 'Review in Admin Scholarship Queue',
      ctaUrl: adminReviewUrl,
      footerNote: `Sent automatically by Scholario · ${formatServerPktTimestamp(nowIso)}`,
    }),
    text: `New Scholarship Application\n\nApplicant: ${app.applicant_name}\nEmail: ${app.applicant_email}\nPhone: ${app.phone || 'Not provided'}\nBoard: ${String(app.board || '').toUpperCase()}\nGrade: ${app.class_grade}\nStream: ${app.stream || 'Not specified'}\nMarks: ${marksLabel}\nAccount Type: ${app.student_id ? 'Existing student' : 'New applicant (provisioned on approval)'}\n\nReview in admin dashboard: ${adminReviewUrl}`,
    idempotencyKey: `scholarship-admin-notify/${app.id}`,
  });

  const patch: Record<string, any> = { updated_at: nowIso };
  if (receiptRes.ok) patch.receipt_email_sent_at = nowIso;
  if (adminRes.ok) patch.admin_notified_at = nowIso;
  if (receiptRes.ok || adminRes.ok) {
    await service.from('scholarship_applications').update(patch).eq('id', app.id);
  }

  return { receiptRes, adminRes };
}

export async function handlePublicScholarshipConfirm(request: Request, env: ScholarshipEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const body = await readJsonBody(request);
  const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
    return json({ error: 'Missing or invalid confirmation token.' }, 400);
  }

  const { client: service, cfg } = getServiceClient(env);
  if (!service) {
    return json({ error: 'Scholarship service is temporarily unavailable.' }, 503);
  }

  const tokenHash = await sha256Hex(rawToken);
  const { data: app, error: lookupErr } = await service
    .from('scholarship_applications')
    .select('*')
    .eq('confirmation_token_hash', tokenHash)
    .maybeSingle();

  if (lookupErr || !app) {
    return json({ error: 'This confirmation link is invalid or has already been used.' }, 404);
  }

  if (app.email_confirmed) {
    return json({
      ok: true,
      alreadyConfirmed: true,
      application: {
        applicant_name: app.applicant_name,
        applicant_email: app.applicant_email,
        board: app.board,
        class_grade: app.class_grade,
        stream: app.stream,
      },
      message: 'Your scholarship application is already confirmed and in review.',
    });
  }

  if (app.confirmation_expires_at && Date.now() > Date.parse(app.confirmation_expires_at)) {
    return json({ error: 'This confirmation link has expired. Please submit the scholarship form again.' }, 410);
  }

  const emailLower = normalizeEmailAddress(app.applicant_email).toLowerCase();
  const accountCheck = await checkEmailHasAccount(service, emailLower);
  if (accountCheck.exists) {
    return json(
      { error: 'This email is already registered. Please log in and apply from your dashboard.' },
      409
    );
  }

  const { data: dupPending } = await service
    .from('scholarship_applications')
    .select('id')
    .ilike('applicant_email', emailLower)
    .eq('status', 'pending')
    .eq('email_confirmed', true)
    .neq('id', app.id)
    .limit(1);

  if (dupPending && dupPending.length > 0) {
    return json(
      { error: 'You already have a pending scholarship application for this email address.' },
      409
    );
  }

  const nowIso = new Date().toISOString();
  const { data: confirmedApp, error: updateErr } = await service
    .from('scholarship_applications')
    .update({
      email_confirmed: true,
      email_confirmed_at: nowIso,
      confirmation_token_hash: null,
      confirmation_expires_at: null,
      updated_at: nowIso,
    })
    .eq('id', app.id)
    .select('*')
    .single();

  if (updateErr || !confirmedApp) {
    return json({ error: 'Could not confirm your application right now. Please try again.' }, 503);
  }

  const { receiptRes, adminRes } = await sendApplicationReceiptAndAdminEmails({
    service,
    cfg,
    app: confirmedApp,
    siteOrigin: getAppOrigin(request),
  });

  return json({
    ok: true,
    applicationId: confirmedApp.id,
    receiptEmailSent: receiptRes.ok,
    adminEmailSent: adminRes.ok,
    application: {
      applicant_name: confirmedApp.applicant_name,
      applicant_email: confirmedApp.applicant_email,
      board: confirmedApp.board,
      class_grade: confirmedApp.class_grade,
      stream: confirmedApp.stream,
      claimed_marks_percentage: confirmedApp.claimed_marks_percentage,
    },
    message: 'Application received! We have emailed you a confirmation and notified our admissions team.',
  });
}

// =============================================================================
// 4. LOGGED-IN STUDENT APPLY (NO NEW ACCOUNT OR PASSWORD)
// =============================================================================

export async function handleStudentScholarshipApply(request: Request, env: ScholarshipEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const bearer = extractBearer(request);
  if (!bearer) {
    return json({ error: 'Sign in required.' }, 401);
  }

  const { client: service, cfg } = getServiceClient(env);
  if (!service) {
    return json({ error: 'Scholarship service is temporarily unavailable.' }, 503);
  }

  const { data: { user }, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !user) {
    return json({ error: 'Your sign-in session has expired. Please sign in again.' }, 401);
  }

  const body = await readJsonBody(request);
  if (!body) {
    return json({ error: 'Invalid request body.' }, 400);
  }

  const { data: callerProfile } = await service
    .from('profiles')
    .select('id, role, full_name, phone, board_id, stream, class_id')
    .eq('id', user.id)
    .maybeSingle();

  const isAdmin = callerProfile?.role === 'admin';
  const requestedStudentId = typeof body.student_id === 'string' && UUID_RE.test(body.student_id)
    ? body.student_id
    : user.id;

  if (!isAdmin && requestedStudentId !== user.id) {
    return json({ error: 'Forbidden.' }, 403);
  }

  const term = typeof body.academic_term === 'string' && body.academic_term.trim()
    ? body.academic_term.trim().slice(0, 80)
    : 'Current Term';

  // Block duplicate active application for student + term
  const { data: existingApps } = await service
    .from('scholarship_applications')
    .select('id, status')
    .eq('student_id', requestedStudentId)
    .eq('academic_term', term)
    .in('status', ['pending', 'verified'])
    .limit(1);

  if (existingApps && existingApps.length > 0) {
    return json(
      { error: `You already have an active scholarship application (${existingApps[0].status}) for ${term}.` },
      409
    );
  }

  const targetEmail = normalizeEmailAddress(
    (isAdmin ? body.applicant_email : user.email) || user.email || body.applicant_email
  ).toLowerCase();

  if (!targetEmail) {
    return json({ error: 'A valid student email is required.' }, 400);
  }

  const applicantName =
    (typeof body.applicant_name === 'string' && body.applicant_name.trim()) ||
    callerProfile?.full_name ||
    'Student';
  const board = (typeof body.board === 'string' && body.board.trim()) || callerProfile?.board_id || 'fbise';
  const classGrade = String(body.class_grade || '10').trim();
  const stream =
    (typeof body.stream === 'string' && body.stream.trim()) ||
    callerProfile?.stream ||
    'Standard';
  const phone =
    (typeof body.phone === 'string' && body.phone.trim()) ||
    callerProfile?.phone ||
    null;
  const isImprovement = Boolean(body.is_improvement);
  const marks = Math.max(0, Math.min(100, Number(body.claimed_marks_percentage) || 0));
  const proofUrl = typeof body.proof_document_url === 'string' ? body.proof_document_url.trim() : '';
  const baseFee = Math.max(0, Math.round(Number(body.base_fee) || 3000));
  const recommendedDiscount = isImprovement ? 50 : marks >= 90 ? 60 : marks >= 80 ? 40 : marks >= 70 ? 20 : 0;

  const nowIso = new Date().toISOString();
  const { data: inserted, error: insertErr } = await service
    .from('scholarship_applications')
    .insert({
      student_id: requestedStudentId,
      applicant_name: applicantName,
      applicant_email: targetEmail,
      phone,
      board: board.toLowerCase(),
      class_grade: classGrade,
      stream,
      claimed_marks_percentage: marks,
      is_improvement: isImprovement,
      matched_tier_id: typeof body.matched_tier_id === 'string' && UUID_RE.test(body.matched_tier_id)
        ? body.matched_tier_id
        : null,
      verified_marks_percentage: null,
      proof_document_url: proofUrl,
      status: 'pending',
      applied_discount_percentage: 0,
      academic_term: term,
      admin_notes: typeof body.admin_notes === 'string' ? body.admin_notes.slice(0, 500) : null,
      email_confirmed: true,
      email_confirmed_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .single();

  if (insertErr || !inserted) {
    return json({ error: insertErr?.message || 'Could not submit scholarship application.' }, 400);
  }

  // Update fee_statuses provisional discount
  const feeCalc = computePayableFee({
    base_fee: baseFee,
    discount_percent: recommendedDiscount,
    discount_status: 'pending',
  });

  try {
    const { data: existingFee } = await service
      .from('fee_statuses')
      .select('id, status')
      .eq('student_id', requestedStudentId)
      .maybeSingle();

    const feePayload = {
      student_id: requestedStudentId,
      status: existingFee?.status || 'unpaid',
      scholarship_status: 'pending',
      scholarship_discount_percentage: recommendedDiscount,
      scholarship_application_id: inserted.id,
      base_fee: feeCalc.base_fee,
      discount_percent: feeCalc.discount_percent,
      discount_status: 'pending',
      payable_amount: feeCalc.payable_amount,
      updated_at: nowIso,
    };

    if (existingFee) {
      await service.from('fee_statuses').update(feePayload).eq('student_id', requestedStudentId);
    } else {
      await service.from('fee_statuses').insert(feePayload);
    }
  } catch {
    // non-fatal
  }

  const { receiptRes, adminRes } = await sendApplicationReceiptAndAdminEmails({
    service,
    cfg,
    app: inserted,
    siteOrigin: getAppOrigin(request),
  });

  return json(
    {
      ok: true,
      application: inserted,
      receiptEmailSent: receiptRes.ok,
      adminEmailSent: adminRes.ok,
    },
    201
  );
}

// =============================================================================
// 5. ADMIN APPROVAL (IDEMPOTENT, PROVISION + RANDOM TEMP PASSWORD + RETRY)
// =============================================================================

export async function handleApproveScholarship(
  request: Request,
  env: ScholarshipEnv,
  applicationId: string
): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed.' }, 405);
  }
  if (!applicationId || !UUID_RE.test(applicationId)) {
    return json({ error: 'Invalid scholarship application ID.' }, 400);
  }

  const bearer = extractBearer(request);
  if (!bearer) {
    return json({ error: 'Sign in required.' }, 401);
  }

  const { client: service, cfg } = getServiceClient(env);
  if (!service) {
    return json({ error: 'Server database is not configured.' }, 503);
  }

  const { data: { user: adminUser }, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !adminUser) {
    return json({ error: 'Your sign-in expired. Please sign in again.' }, 401);
  }

  const { data: adminProfile, error: profErr } = await service
    .from('profiles')
    .select('role')
    .eq('id', adminUser.id)
    .maybeSingle();
  if (profErr) {
    return json({ error: 'Could not verify administrator permissions.' }, 503);
  }
  if (adminProfile?.role !== 'admin') {
    return json({ error: 'Administrator permission required.' }, 403);
  }

  const body = (await readJsonBody(request)) || {};
  const { data: appData, error: appErr } = await service
    .from('scholarship_applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();

  if (appErr || !appData) {
    return json({ error: 'Scholarship application not found.' }, 404);
  }

  // Never allow double approval / second account creation
  if (appData.status === 'verified') {
    return json(
      { error: 'This scholarship application has already been approved.', alreadyApproved: true },
      409
    );
  }

  if (!appData.student_id && !appData.provisioned_student_id && appData.email_confirmed === false) {
    return json(
      { error: 'The applicant has not confirmed their email address yet.' },
      409
    );
  }

  const verifiedMarks = Number.isFinite(Number(body.verified_marks_percentage))
    ? Math.max(0, Math.min(100, Number(body.verified_marks_percentage)))
    : Number(appData.claimed_marks_percentage) || 0;
  const discountPct = Number.isFinite(Number(body.discount_percentage))
    ? Math.max(0, Math.min(100, Math.round(Number(body.discount_percentage))))
    : verifiedMarks >= 90
    ? 60
    : verifiedMarks >= 80
    ? 40
    : 20;
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : appData.admin_notes || null;

  const isPublicProvisionFlow = !appData.student_id || Boolean(appData.provisioned_student_id);
  const applicantEmail = normalizeEmailAddress(appData.applicant_email).toLowerCase();
  if (!applicantEmail) {
    return json({ error: 'Application is missing a valid applicant email.' }, 400);
  }

  let studentId: string | null = appData.provisioned_student_id || appData.student_id || null;
  let temporaryPassword: string | null = null;
  let resolvedPlan: Awaited<ReturnType<typeof resolveClassAndOfferings>> | null = null;

  const nowIso = new Date().toISOString();

  if (isPublicProvisionFlow) {
    const passwordHmacKey = await importPasswordHmacKey(cfg.passwordKeyRaw);
    if (!passwordHmacKey) {
      return json(
        { error: 'SCHOLARIO_PROVISIONING_PASSWORD_KEY must be configured (32-byte base64) to generate temporary student passwords.' },
        503
      );
    }

    resolvedPlan = await resolveClassAndOfferings(
      service,
      appData.board || 'fbise',
      appData.class_grade || '10',
      appData.stream
    );

    temporaryPassword = generateTemporaryPassword(16);
    const hmacSig = await crypto.subtle.sign(
      'HMAC',
      passwordHmacKey,
      encoder.encode(JSON.stringify([applicantEmail, temporaryPassword]))
    );
    const tagB64 = btoa(String.fromCharCode(...new Uint8Array(hmacSig)));

    const manualPlan = {
      classId: resolvedPlan.classId,
      boardId: resolvedPlan.boardId,
      streamId: resolvedPlan.streamId,
      subjectNames: resolvedPlan.subjectNames,
      offeringIds: resolvedPlan.offeringIds,
    };

    if (!appData.provisioned_student_id) {
      // Fresh provisioning for a logged-out applicant (reuse manual-student logic)
      const existingCheck = await checkEmailHasAccount(service, applicantEmail);
      if (existingCheck.exists) {
        return json(
          { error: 'An account with this email already exists. Ask the student to sign in and apply from their dashboard.' },
          409
        );
      }

      const inactivePassword = ['S', '9', '!', crypto.randomUUID(), crypto.randomUUID().slice(0, 12)].join('');
      const { data: created, error: createErr } = await service.auth.admin.createUser({
        email: applicantEmail,
        password: inactivePassword,
        email_confirm: false,
        user_metadata: {
          full_name: appData.applicant_name,
        },
        app_metadata: {
          scholario_must_change_password: true,
          scholario_temporary_password_tag: tagB64,
          scholario_manual_student_plan: manualPlan,
        },
      });

      if (
        createErr?.code === 'email_exists' ||
        createErr?.code === 'user_already_exists' ||
        /already (?:exists|registered|been registered)/i.test(createErr?.message || '')
      ) {
        return json(
          { error: 'An account with this email already exists. No duplicate account was created.' },
          409
        );
      }
      if (createErr || !created?.user?.id) {
        return json({ error: 'Could not create the student user account.' }, 502);
      }

      studentId = created.user.id;

      // Provision roster, enrollments, profile & fee_statuses via existing manual-student RPC when offerings exist
      if (resolvedPlan.offeringIds.length > 0) {
        const { error: assignErr } = await service.rpc('scholario_assign_manual_student', {
          p_student_id: studentId,
          p_name: appData.applicant_name,
          p_offering_ids: resolvedPlan.offeringIds,
        });
        if (assignErr) {
          await service.auth.admin.deleteUser(studentId).catch(() => {});
          return json(
            { error: `Account assignment failed (${assignErr.message || assignErr.code || 'RPC error'}). You can safely retry approval.` },
            503
          );
        }
      } else {
        // Fallback when class_offerings hasn't been populated yet for that stream/board
        const { error: profileUpsertErr } = await service.from('profiles').upsert(
          {
            id: studentId,
            role: 'student',
            full_name: appData.applicant_name,
            phone: appData.phone || null,
            board_id: resolvedPlan.boardId,
            class_id: resolvedPlan.classId,
            stream_id: resolvedPlan.streamId,
            stream: appData.stream || 'General',
            onboarding_complete: true,
          },
          { onConflict: 'id' }
        );
        if (profileUpsertErr) {
          await service.auth.admin.deleteUser(studentId).catch(() => {});
          return json({ error: 'Could not create student profile row. Please retry.' }, 503);
        }

        await service.from('roster').upsert(
          {
            id: generateNumericId(),
            email: applicantEmail,
            full_name: appData.applicant_name,
            role: 'student',
            class_ids: resolvedPlan.classId ? [resolvedPlan.classId] : [],
            profile_id: studentId,
          },
          { onConflict: 'email' }
        );
      }

      // Persist board, grade (class_id), stream, phone, and onboarding_complete so student lands on dashboard
      await service
        .from('profiles')
        .update({
          full_name: appData.applicant_name,
          phone: appData.phone || null,
          board_id: resolvedPlan.boardId,
          class_id: resolvedPlan.classId,
          stream_id: resolvedPlan.streamId,
          stream: appData.stream || null,
          onboarding_complete: true,
        })
        .eq('id', studentId);

      // Activate temporary password and confirm email on Auth user
      const { error: activateErr } = await service.auth.admin.updateUserById(studentId, {
        password: temporaryPassword,
        email_confirm: true,
      });
      if (activateErr) {
        return json(
          { error: 'Student record was created, but activating the temporary password failed. Click Retry to complete.', retryable: true },
          503
        );
      }

      // Immediately store provisioned_student_id so any retry after email failure never creates a duplicate user
      await service
        .from('scholarship_applications')
        .update({
          student_id: studentId,
          provisioned_student_id: studentId,
          account_provisioned_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', applicationId);
    } else {
      // Retry path: student account already created on earlier attempt; rotate fresh temporary password cleanly
      const { data: existingAuthUser } = await service.auth.admin.getUserById(studentId!);
      const prevMeta = (existingAuthUser?.user?.app_metadata || {}) as Record<string, unknown>;
      const { error: rotateErr } = await service.auth.admin.updateUserById(studentId!, {
        password: temporaryPassword,
        email_confirm: true,
        app_metadata: {
          ...prevMeta,
          scholario_must_change_password: true,
          scholario_temporary_password_tag: tagB64,
        },
      });
      if (rotateErr) {
        return json(
          { error: 'Could not prepare a fresh temporary password for retry. Please try again.', retryable: true },
          503
        );
      }
    }
  }

  // Compute fee waiver and update fee_statuses + audit + notification
  let payableAmount = 0;
  let baseFee = 3000;
  if (studentId) {
    const { data: existingFee } = await service
      .from('fee_statuses')
      .select('*')
      .eq('student_id', studentId)
      .maybeSingle();

    const defaultBoardFee = await resolveBoardBaseFee(
      service,
      resolvedPlan?.boardId || appData.board || 'fbise',
      resolvedPlan?.classId || null,
      String(appData.class_grade || '10')
    );
    baseFee = Number(existingFee?.base_fee) || defaultBoardFee;

    const feeCalc = computePayableFee({
      base_fee: baseFee,
      discount_percent: discountPct,
      discount_status: 'verified',
    });
    payableAmount = feeCalc.payable_amount;

    const feeUpdateData = {
      scholarship_status: 'verified',
      scholarship_discount_percentage: discountPct,
      scholarship_application_id: applicationId,
      base_fee: feeCalc.base_fee,
      discount_percent: feeCalc.discount_percent,
      discount_status: 'verified',
      payable_amount: feeCalc.payable_amount,
      updated_at: nowIso,
    };

    if (existingFee) {
      await service.from('fee_statuses').update(feeUpdateData).eq('student_id', studentId);
    } else {
      await service.from('fee_statuses').insert({
        student_id: studentId,
        status: 'unpaid',
        ...feeUpdateData,
      });
    }

    try {
      await service.from('fee_audit_trail').insert({
        student_id: studentId,
        status_from: 'scholarship_review',
        status_to: 'scholarship_verified',
        changed_by: adminUser.id,
        notes: `Merit Scholarship Approved: ${discountPct}% tuition waiver (${verifiedMarks}% verified marks). Payable: PKR ${feeCalc.payable_amount.toLocaleString()} (base: PKR ${feeCalc.base_fee.toLocaleString()}).`,
        changed_at: nowIso,
      });
    } catch {
      // non-fatal
    }

    try {
      await service.from('notifications').insert({
        recipient_id: studentId,
        type: 'announcement',
        title: 'Merit Scholarship Approved',
        message: `Your scholarship application is approved! A ${discountPct}% tuition discount has been applied and you can now access the Scholarship area.`,
        severity: 'crucial',
        is_read: false,
        created_at: nowIso,
      });
    } catch {
      // non-fatal
    }
  }

  // Send approval email (with login email + temporary password + login link if newly provisioned)
  const siteOrigin = getAppOrigin(request);
  const loginUrl = `${siteOrigin}/login`;
  const scholarshipAreaUrl = `${siteOrigin}/student/scholarship`;

  const emailSubject = isPublicProvisionFlow
    ? 'Your Scholario scholarship application is approved — Login details inside'
    : 'Your Scholario scholarship application is approved';

  const approvalBodyHtml = isPublicProvisionFlow && temporaryPassword
    ? `
      <p style="margin:0 0 14px 0;">Congratulations! Your Scholario merit scholarship application has been <strong>approved</strong> with a <strong>${discountPct}%</strong> tuition discount.</p>
      <div style="background:#FAFAFA;border:1px solid #E5E5E5;border-radius:10px;padding:14px 16px;margin:0 0 18px 0;font-size:13px;line-height:1.7;">
        <div><strong>Board:</strong> ${escapeHtml(String(appData.board || '').toUpperCase())}</div>
        <div><strong>Grade:</strong> ${escapeHtml(appData.class_grade)}</div>
        <div><strong>Stream:</strong> ${escapeHtml(appData.stream || 'Standard')}</div>
        <div><strong>Approved Waiver:</strong> ${discountPct}% (Monthly Tuition: PKR ${payableAmount.toLocaleString()})</div>
      </div>
      <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:14px 16px;margin:0 0 18px 0;font-size:13px;line-height:1.7;">
        <div style="font-weight:800;margin-bottom:6px;color:#111111;">Your Student Account Credentials</div>
        <div><strong>Login Email:</strong> ${escapeHtml(applicantEmail)}</div>
        <div><strong>Temporary Password:</strong> <code style="background:#FFFFFF;padding:2px 8px;border-radius:6px;border:1px solid #E5E5E5;font-family:monospace;font-weight:700;">${escapeHtml(temporaryPassword)}</code></div>
        <div style="margin-top:8px;font-size:12px;color:#737373;">You will be asked to set a new password as soon as you sign in for the first time.</div>
      </div>
    `
    : `
      <p style="margin:0 0 14px 0;">Congratulations! Your Scholario merit scholarship application has been <strong>approved</strong>.</p>
      <div style="background:#FAFAFA;border:1px solid #E5E5E5;border-radius:10px;padding:14px 16px;margin:0 0 18px 0;font-size:13px;line-height:1.7;">
        <div><strong>Verified Marks:</strong> ${verifiedMarks}%</div>
        <div><strong>Approved Waiver:</strong> ${discountPct}%</div>
        <div><strong>Updated Tuition Payable:</strong> PKR ${payableAmount.toLocaleString()} (from PKR ${baseFee.toLocaleString()})</div>
      </div>
      <p style="margin:0;">You can view your scholarship status and scheduled scholarship assessments inside the Scholarship section of your dashboard.</p>
    `;

  const approvalText = isPublicProvisionFlow && temporaryPassword
    ? `Congratulations! Your Scholario scholarship application is approved (${discountPct}% waiver).\n\nBoard: ${String(appData.board || '').toUpperCase()}\nGrade: ${appData.class_grade}\nStream: ${appData.stream || 'Standard'}\n\nLogin Email: ${applicantEmail}\nTemporary Password: ${temporaryPassword}\nLogin Link: ${loginUrl}\n\nYou will be required to change this temporary password on your first sign-in.`
    : `Congratulations! Your Scholario scholarship application is approved.\n\nVerified Marks: ${verifiedMarks}%\nApproved Waiver: ${discountPct}%\nUpdated Tuition Payable: PKR ${payableAmount.toLocaleString()}\n\nOpen your Scholarship area: ${scholarshipAreaUrl}`;

  const emailRes = await sendTransactionalEmail(cfg.emailEnv, {
    to: applicantEmail,
    subject: emailSubject,
    html: buildScholarioEmailLayout({
      heading: 'Scholarship Application Approved',
      greetingName: appData.applicant_name,
      bodyHtml: approvalBodyHtml,
      ctaLabel: isPublicProvisionFlow ? 'Sign In to Scholario' : 'Open Scholarship Area',
      ctaUrl: isPublicProvisionFlow ? loginUrl : scholarshipAreaUrl,
      footerNote: isPublicProvisionFlow
        ? 'For security, never share your temporary password. You will set your own password immediately after signing in.'
        : 'Scholario · SHS Virtual Academy',
    }),
    text: approvalText,
    idempotencyKey: `scholarship-approve/${applicationId}/${crypto.randomUUID()}`,
  });

  if (!emailRes.ok) {
    // Do NOT mark status = 'verified' yet so admin sees the error clearly and can retry sending cleanly
    return json(
      {
        error: isPublicProvisionFlow
          ? `Student account was created, but the approval email failed to send (${emailRes.message}). Click Retry to generate a fresh temporary password and resend.`
          : `Discount was applied, but the approval email failed to send (${emailRes.message}). Click Retry to send the approval email.`,
        retryable: true,
        accountProvisioned: Boolean(studentId),
      },
      502
    );
  }

  const { error: finalErr } = await service
    .from('scholarship_applications')
    .update({
      status: 'verified',
      student_id: studentId,
      verified_marks_percentage: verifiedMarks,
      applied_discount_percentage: discountPct,
      reviewed_by: adminUser.id,
      reviewed_at: nowIso,
      approval_email_sent_at: nowIso,
      admin_notes: notes,
      updated_at: nowIso,
    })
    .eq('id', applicationId);

  if (finalErr) {
    return json(
      { error: 'Approval email was sent, but updating the application record failed. Please refresh and verify.' },
      500
    );
  }

  return json({
    ok: true,
    applicationId,
    studentId,
    accountProvisioned: isPublicProvisionFlow,
    discountPercentage: discountPct,
    payableAmount,
  });
}

// =============================================================================
// 6. ADMIN REJECT & REVOKE (SERVER-SIDE AUTHORIZATION)
// =============================================================================

async function requireAdmin(request: Request, env: ScholarshipEnv) {
  const bearer = extractBearer(request);
  if (!bearer) return { errorResponse: json({ error: 'Sign in required.' }, 401), service: null, adminUser: null };
  const { client: service, cfg } = getServiceClient(env);
  if (!service) return { errorResponse: json({ error: 'Server database is not configured.' }, 503), service: null, adminUser: null };
  const { data: { user }, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !user) return { errorResponse: json({ error: 'Your sign-in expired.' }, 401), service: null, adminUser: null };
  const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (prof?.role !== 'admin') return { errorResponse: json({ error: 'Administrator permission required.' }, 403), service: null, adminUser: null };
  return { errorResponse: null, service, cfg, adminUser: user };
}

export async function handleRejectScholarship(
  request: Request,
  env: ScholarshipEnv,
  applicationId: string
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!UUID_RE.test(applicationId)) return json({ error: 'Invalid application ID.' }, 400);

  const auth = await requireAdmin(request, env);
  if (auth.errorResponse || !auth.service || !auth.adminUser) return auth.errorResponse!;

  const body = (await readJsonBody(request)) || {};
  const reason = typeof body.rejection_reason === 'string' && body.rejection_reason.trim()
    ? body.rejection_reason.trim().slice(0, 500)
    : 'Eligibility criteria not met or marksheet could not be verified.';

  const { data: appData } = await auth.service
    .from('scholarship_applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();
  if (!appData) return json({ error: 'Application not found.' }, 404);

  const nowIso = new Date().toISOString();
  await auth.service
    .from('scholarship_applications')
    .update({
      status: 'rejected',
      rejection_reason: reason,
      reviewed_by: auth.adminUser.id,
      reviewed_at: nowIso,
      applied_discount_percentage: 0,
      updated_at: nowIso,
    })
    .eq('id', applicationId);

  if (appData.student_id) {
    const { data: existingFee } = await auth.service
      .from('fee_statuses')
      .select('base_fee')
      .eq('student_id', appData.student_id)
      .maybeSingle();
    const baseFee = Number(existingFee?.base_fee) || 3000;
    const feeCalc = computePayableFee({ base_fee: baseFee, discount_percent: 0, discount_status: 'rejected' });
    await auth.service
      .from('fee_statuses')
      .update({
        scholarship_status: 'rejected',
        scholarship_discount_percentage: 0,
        base_fee: feeCalc.base_fee,
        discount_percent: 0,
        discount_status: 'rejected',
        payable_amount: feeCalc.payable_amount,
        updated_at: nowIso,
      })
      .eq('student_id', appData.student_id);
  }

  return json({ ok: true });
}

export async function handleRevokeScholarship(
  request: Request,
  env: ScholarshipEnv,
  applicationId: string
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!UUID_RE.test(applicationId)) return json({ error: 'Invalid application ID.' }, 400);

  const auth = await requireAdmin(request, env);
  if (auth.errorResponse || !auth.service || !auth.adminUser) return auth.errorResponse!;

  const body = (await readJsonBody(request)) || {};
  const reason = typeof body.revocation_reason === 'string' && body.revocation_reason.trim()
    ? body.revocation_reason.trim().slice(0, 500)
    : 'Revoked by administrator';

  const { data: appData } = await auth.service
    .from('scholarship_applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();
  if (!appData) return json({ error: 'Application not found.' }, 404);

  const nowIso = new Date().toISOString();
  await auth.service
    .from('scholarship_applications')
    .update({
      status: 'revoked',
      revocation_reason: reason,
      reviewed_by: auth.adminUser.id,
      reviewed_at: nowIso,
      applied_discount_percentage: 0,
      updated_at: nowIso,
    })
    .eq('id', applicationId);

  if (appData.student_id) {
    const { data: existingFee } = await auth.service
      .from('fee_statuses')
      .select('base_fee')
      .eq('student_id', appData.student_id)
      .maybeSingle();
    const baseFee = Number(existingFee?.base_fee) || 3000;
    const feeCalc = computePayableFee({ base_fee: baseFee, discount_percent: 0, discount_status: 'revoked' });
    await auth.service
      .from('fee_statuses')
      .update({
        scholarship_status: 'revoked',
        scholarship_discount_percentage: 0,
        base_fee: feeCalc.base_fee,
        discount_percent: 0,
        discount_status: 'revoked',
        payable_amount: feeCalc.payable_amount,
        updated_at: nowIso,
      })
      .eq('student_id', appData.student_id);
  }

  return json({ ok: true });
}

// =============================================================================
// 7. PKT-GATED SCHOLARSHIP TEST VISIBILITY & ACCESS ENFORCEMENT
// =============================================================================

function mapRowToWrittenTest(row: any) {
  let parsed: Record<string, any> = {};
  try {
    parsed = row.instructions ? JSON.parse(row.instructions) : {};
  } catch {
    parsed = {};
  }
  return {
    id: row.id,
    title: row.title,
    type: parsed.test_type || (row.file_type === 'short_question_proctored' ? 'short_question' : 'long_question'),
    subject: row.subject,
    grade: String(row.grade || ''),
    stream: row.stream || 'all',
    board: row.board || row.board_id || 'fbise',
    due_date: row.due_date || row.created_at,
    duration_minutes: row.duration_minutes || 45,
    total_marks: row.total_marks || 25,
    pass_marks: row.pass_marks || 10,
    questions: parsed.questions || [],
    instructions: parsed.user_instructions || '',
    status: row.status || 'published',
    created_at: row.created_at,
    published_at: row.published_at || row.created_at,
    created_by: row.created_by || '',
    created_by_name: 'Admin',
    is_proctored: true,
    file_type: row.file_type,
    is_scholarship_test: Boolean(row.is_scholarship_test),
    scheduled_at: row.scheduled_at || null,
  };
}

export async function handleScholarshipTestsGet(request: Request, env: ScholarshipEnv): Promise<Response> {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const bearer = extractBearer(request);
  if (!bearer) {
    return json({ error: 'Sign in required.' }, 401);
  }

  const { client: service } = getServiceClient(env);
  if (!service) {
    return json({ error: 'Server database is not configured.' }, 503);
  }

  const { data: { user }, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !user) {
    return json({ error: 'Your sign-in expired.' }, 401);
  }

  const { data: profile } = await service
    .from('profiles')
    .select('id, role, board_id, class_id, stream, class:classes(grade)')
    .eq('id', user.id)
    .maybeSingle();

  const nowMs = Date.now();
  const serverNowUtc = new Date(nowMs).toISOString();
  const serverNowPkt = formatServerPktTimestamp(nowMs);
  const isStaff = profile?.role === 'admin' || profile?.role === 'teacher';

  const { data: rows, error: testsErr } = await service
    .from('tests')
    .select('*')
    .eq('is_scholarship_test', true)
    .order('scheduled_at', { ascending: true });

  if (testsErr) {
    return json({ error: 'Could not load scholarship tests.' }, 503);
  }

  const allSchTests = rows || [];

  if (isStaff) {
    const writtenTests = allSchTests
      .filter((r: any) => r.file_type === 'short_question_proctored' || r.file_type === 'long_question_proctored')
      .map(mapRowToWrittenTest);
    const paperTests = allSchTests
      .filter((r: any) => r.file_type !== 'short_question_proctored' && r.file_type !== 'long_question_proctored')
      .map((r: any) => ({
        ...r,
        file_url: `/api/tests/view/${r.id}?token=${encodeURIComponent(bearer)}`,
      }));

    return json({
      eligible: true,
      isStaff: true,
      applicationStatus: 'verified',
      tests: paperTests,
      writtenTests,
      upcomingCount: 0,
      nextUnlockAt: null,
      nextUnlockPkt: null,
      serverNowUtc,
      serverNowPkt,
    });
  }

  // Student check: must have verified scholarship application
  const { data: studentApps } = await service
    .from('scholarship_applications')
    .select('id, status, applied_discount_percentage, board, class_grade, created_at')
    .eq('student_id', user.id)
    .order('created_at', { ascending: false });

  const verifiedApp = (studentApps || []).find((a: any) => a.status === 'verified');
  const latestApp = (studentApps || [])[0];

  if (!verifiedApp) {
    return json({
      eligible: false,
      applicationStatus: latestApp?.status || 'none',
      tests: [],
      writtenTests: [],
      upcomingCount: 0,
      nextUnlockAt: null,
      nextUnlockPkt: null,
      serverNowUtc,
      serverNowPkt,
    });
  }

  const studentClass: any = Array.isArray(profile?.class) ? profile.class[0] : profile?.class;
  const studentGrade = String(studentClass?.grade || verifiedApp.class_grade || '').trim().toLowerCase();
  const studentBoard = String(profile?.board_id || verifiedApp.board || '').trim().toLowerCase();

  const matchingTests = allSchTests.filter((t: any) => {
    const tGrade = String(t.grade || '').trim().toLowerCase();
    const tBoard = String(t.board || t.board_id || '').trim().toLowerCase();
    const gradeMatch = !tGrade || tGrade === 'all' || !studentGrade || tGrade === studentGrade;
    const boardMatch = !tBoard || tBoard === 'all' || !studentBoard || tBoard === studentBoard;
    return gradeMatch && boardMatch;
  });

  const unlocked: any[] = [];
  const upcoming: any[] = [];
  for (const t of matchingTests) {
    const schedMs = t.scheduled_at ? Date.parse(t.scheduled_at) : 0;
    if (!t.scheduled_at || Number.isNaN(schedMs) || schedMs <= nowMs) {
      unlocked.push(t);
    } else {
      upcoming.push({ scheduled_at: t.scheduled_at, ms: schedMs });
    }
  }

  upcoming.sort((a, b) => a.ms - b.ms);
  const nextUnlockAt = upcoming[0]?.scheduled_at || null;
  const nextUnlockPkt = nextUnlockAt ? formatServerPktTimestamp(nextUnlockAt) : null;

  const writtenTests = unlocked
    .filter((r: any) => r.file_type === 'short_question_proctored' || r.file_type === 'long_question_proctored')
    .map(mapRowToWrittenTest);

  const paperTests = unlocked
    .filter((r: any) => r.file_type !== 'short_question_proctored' && r.file_type !== 'long_question_proctored')
    .map((r: any) => ({
      ...r,
      file_url: `/api/tests/view/${r.id}?token=${encodeURIComponent(bearer)}`,
    }));

  return json({
    eligible: true,
    applicationStatus: 'verified',
    discountPercentage: Number(verifiedApp.applied_discount_percentage) || 0,
    tests: paperTests,
    writtenTests,
    upcomingCount: upcoming.length,
    nextUnlockAt,
    nextUnlockPkt,
    serverNowUtc,
    serverNowPkt,
  });
}

export async function checkScholarshipTestAccess(
  env: ScholarshipEnv,
  userId: string,
  testId: string,
  fallbackClient?: SupabaseClient
): Promise<{ allowed: boolean; status?: number; error?: string }> {
  const { client: service } = getServiceClient(env);
  const db = service || fallbackClient;
  if (!db) return { allowed: true };

  const { data: testRow } = await db
    .from('tests')
    .select('id, is_scholarship_test, scheduled_at')
    .eq('id', testId)
    .maybeSingle();

  if (!testRow || !testRow.is_scholarship_test) {
    return { allowed: true };
  }

  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();

  if (profile?.role === 'admin' || profile?.role === 'teacher') {
    return { allowed: true };
  }

  const { data: verifiedApp } = await db
    .from('scholarship_applications')
    .select('id, status')
    .eq('student_id', userId)
    .eq('status', 'verified')
    .limit(1);

  if (!verifiedApp || verifiedApp.length === 0) {
    return {
      allowed: false,
      status: 403,
      error: 'An approved scholarship is required to access this scholarship test.',
    };
  }

  if (testRow.scheduled_at) {
    const unlockMs = Date.parse(testRow.scheduled_at);
    if (!Number.isNaN(unlockMs) && Date.now() < unlockMs) {
      return {
        allowed: false,
        status: 403,
        error: `This scholarship test opens on ${formatServerPktTimestamp(unlockMs)}.`,
      };
    }
  }

  return { allowed: true };
}

// =============================================================================
// 8. WRITTEN TESTS ROUTE HANDLER FOR WORKER + EXPRESS
// =============================================================================

export async function handleWrittenTestsRequest(
  request: Request,
  env: ScholarshipEnv,
  normalizedPath: string,
  memoryStore?: Map<string, any>
): Promise<Response> {
  const { client: service } = getServiceClient(env);

  if (request.method === 'GET' && normalizedPath === '/api/written-tests') {
    const bearer = extractBearer(request);
    let role = 'student';
    if (service && bearer) {
      const { data: { user } } = await service.auth.getUser(bearer);
      if (user) {
        const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
        role = prof?.role || 'student';
      }
    }

    const isStaff = role === 'admin' || role === 'teacher';
    if (service) {
      const { data: rows } = await service
        .from('tests')
        .select('*')
        .in('file_type', ['short_question_proctored', 'long_question_proctored']);

      const filtered = (rows || []).filter((r: any) => isStaff || !r.is_scholarship_test);
      return json({ tests: filtered.map(mapRowToWrittenTest) });
    }

    const list = Array.from(memoryStore?.values() || []).filter((t: any) => isStaff || !t.is_scholarship_test);
    return json({ tests: list });
  }

  if (request.method === 'POST' && normalizedPath === '/api/written-tests') {
    const body = await readJsonBody(request, 512 * 1024);
    if (!body || typeof body.id !== 'string') {
      return json({ error: 'Invalid test payload.' }, 400);
    }

    const bearer = extractBearer(request);
    if (service) {
      if (!bearer) return json({ error: 'Sign in required.' }, 401);
      const { data: { user } } = await service.auth.getUser(bearer);
      if (!user) return json({ error: 'Invalid session.' }, 401);
      const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (prof?.role !== 'admin') return json({ error: 'Only administrators can save tests.' }, 403);
    }

    const scheduledAtRaw = typeof body.scheduled_at === 'string' && body.scheduled_at.trim()
      ? body.scheduled_at.trim()
      : null;

    if (memoryStore) {
      memoryStore.set(body.id, { ...body, scheduled_at: scheduledAtRaw });
    }

    if (service) {
      const row = {
        id: body.id,
        title: String(body.title || 'Assessment'),
        subject: String(body.subject || ''),
        grade: String(body.grade || '10'),
        stream: body.stream ? String(body.stream) : null,
        board: String(body.board || 'fbise'),
        board_id: String(body.board || 'fbise'),
        due_date: String(body.due_date || new Date().toISOString()),
        duration_minutes: Number(body.duration_minutes) || 45,
        total_marks: Number(body.total_marks) || 25,
        pass_marks: Number(body.pass_marks) || 10,
        file_type: body.type === 'short_question' ? 'short_question_proctored' : 'long_question_proctored',
        status: String(body.status || 'published'),
        is_scholarship_test: Boolean(body.is_scholarship_test),
        scheduled_at: Boolean(body.is_scholarship_test) ? scheduledAtRaw : null,
        instructions: JSON.stringify({
          test_type: body.type,
          is_proctored: true,
          is_written_camera: true,
          questions: body.questions || [],
          user_instructions: body.instructions || '',
        }),
        created_by: typeof body.created_by === 'string' && UUID_RE.test(body.created_by) ? body.created_by : null,
        created_at: String(body.created_at || new Date().toISOString()),
        published_at: body.status === 'published' ? String(body.published_at || new Date().toISOString()) : null,
      };
      await service.from('tests').upsert(row, { onConflict: 'id' });
    }

    return json({ success: true, test: body });
  }

  if (request.method === 'POST' && normalizedPath.startsWith('/api/written-tests/publish/')) {
    const id = normalizedPath.slice('/api/written-tests/publish/'.length);
    if (!id) return json({ error: 'Missing test ID.' }, 400);

    if (service) {
      const bearer = extractBearer(request);
      if (!bearer) return json({ error: 'Sign in required.' }, 401);
      const { data: { user } } = await service.auth.getUser(bearer);
      if (!user) return json({ error: 'Invalid session.' }, 401);
      const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (prof?.role !== 'admin') return json({ error: 'Only administrators can publish tests.' }, 403);

      const nowIso = new Date().toISOString();
      const { data: updated } = await service
        .from('tests')
        .update({ status: 'published', published_at: nowIso })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (updated) return json({ success: true, test: mapRowToWrittenTest(updated) });
    }

    const memTest = memoryStore?.get(id);
    if (!memTest) return json({ error: 'Test not found.' }, 404);
    memTest.status = 'published';
    memTest.published_at = new Date().toISOString();
    return json({ success: true, test: memTest });
  }

  if (request.method === 'DELETE' && normalizedPath.startsWith('/api/written-tests/')) {
    const id = normalizedPath.slice('/api/written-tests/'.length);
    if (!id) return json({ error: 'Missing test ID.' }, 400);

    if (service) {
      const bearer = extractBearer(request);
      if (!bearer) return json({ error: 'Sign in required.' }, 401);
      const { data: { user } } = await service.auth.getUser(bearer);
      if (!user) return json({ error: 'Invalid session.' }, 401);
      const { data: prof } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
      const role = String(prof?.role || '').toLowerCase();
      if (role !== 'admin' && role !== 'super_admin') {
        return json({ error: 'Only administrators can delete written tests.' }, 403);
      }

      const reqUrl = new URL(request.url);
      const forceDelete =
        reqUrl.searchParams.get('force') === 'true' ||
        reqUrl.searchParams.get('confirmed') === 'true';
      const { count: subCount, error: subErr } = await service
        .from('test_submissions')
        .select('id', { count: 'exact', head: true })
        .eq('test_id', id);
      if (!subErr && Number(subCount || 0) > 0 && !forceDelete) {
        return json(
          {
            error: `This test has ${subCount} student submission(s). Confirm permanent deletion to remove them.`,
            code: 'HAS_SUBMISSIONS',
            submissionCount: Number(subCount),
            canForceDelete: true,
          },
          409
        );
      }

      let deletedViaRpc = false;
      if (forceDelete) {
        const rpcRes = await service.rpc('admin_force_delete_test', { p_test_id: id });
        if (!rpcRes.error) {
          deletedViaRpc = true;
        } else {
          const rpcCode = String(rpcRes.error?.code || '');
          const rpcMsg = String(rpcRes.error?.message || '');
          const missingRpc =
            rpcCode === '42883' ||
            rpcCode === 'PGRST202' ||
            /could not find the function|function .* does not exist/i.test(rpcMsg);
          if (!missingRpc) {
            console.error('[written-tests/del] RPC error:', rpcRes.error);
            return json({ error: 'Could not permanently delete this test and its submissions.' }, 500);
          }
          for (const childTable of ['test_grades', 'test_answers', 'test_submission_files', 'test_submissions']) {
            await service.from(childTable).delete().eq('test_id', id);
          }
          await service.from('test_sessions').update({ test_id: null }).eq('test_id', id);
          await service.from('test_schedule_entries').update({ linked_test_id: null }).eq('linked_test_id', id);
        }
      }

      if (!deletedViaRpc) {
        const { data: deletedRows, error: delErr } = await service
          .from('tests')
          .delete()
          .eq('id', id)
          .select('id');
        if (delErr) {
          console.error('[written-tests/del] delete error:', delErr);
          return json({ error: 'Could not delete test. Please try again.' }, 500);
        }
        if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
          return json({ error: 'Delete blocked by database permissions.' }, 403);
        }
      }
    }

    memoryStore?.delete(id);
    return json({ success: true, deletedId: id });
  }

  return json({ error: 'Method or route not supported.' }, 405);
}
