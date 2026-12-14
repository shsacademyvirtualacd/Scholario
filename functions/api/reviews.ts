import { createClient } from '@supabase/supabase-js';

export interface ReviewEnv {
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_REVIEW_ADMIN_IDS?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

type ReviewRole = 'student' | 'teacher';
type ReviewSource = 'self' | 'whatsapp';
type ReviewRow = {
  id: string;
  reviewer_role: ReviewRole;
  display_name: string;
  rating: number | null;
  body: string;
  created_at: string;
  source?: ReviewSource;
};

const publicColumns = 'id,reviewer_role,display_name,rating,body,created_at';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const contact = /[\p{L}\p{N}_+.%'-]+\s*@\s*[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+|(?:\p{Nd}[\s().+\-]*){7,}\p{Nd}|(?:https?:\/\/|www\.|wa\.me\/|mailto:)/iu;
const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function json(data: unknown, status = 200, headers: HeadersInit = {}) {
  const out = new Headers(headers);
  out.set('Cache-Control', 'no-store');
  out.set('X-Content-Type-Options', 'nosniff');
  return Response.json(data, { status, headers: out });
}

function dto(row: ReviewRow, privileged = false) {
  return {
    id: row.id,
    role: row.reviewer_role,
    displayName: row.display_name,
    rating: row.rating,
    body: row.body,
    createdAt: row.created_at,
    ...(privileged ? { source: row.source } : {}),
  };
}

function pagination(raw: string | null, defaultValue: number, min: number, max: number) {
  if (raw === null) return defaultValue;
  if (!/^\d{1,6}$/.test(raw)) return null;
  const n = Number(raw);
  if (n < min || n > max) return null;
  return n;
}

async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) return null;
  const stream = request.body?.getReader();
  if (!stream) return null;
  let size = 0;
  let raw = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await stream.cancel();
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}

export async function handleReviews(request: Request, env: ReviewEnv): Promise<Response> {
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) {
    return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, POST, DELETE' });
  }
  const url = new URL(request.url);
  const adminList = request.method === 'GET' && url.searchParams.get('admin') === '1';
  const publicList = request.method === 'GET' && !adminList;
  const bearer = request.headers.get('Authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!publicList && !bearer) return json({ error: 'Sign in to continue.' }, 401);

  const dbUrl = env.SCHOLARIO_PROVISIONING_SUPABASE_URL || env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_DATABASE_URL;
  const serviceKey = env.SCHOLARIO_PROVISIONING_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dbUrl || !serviceKey) return json({ error: 'Reviews are temporarily unavailable.' }, 503);

  try {
    const db = createClient(dbUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    let actorId = '';
    let role: string | undefined;
    let admin = false;

    if (!publicList) {
      const { data: { user }, error: authError } = await db.auth.getUser(bearer);
      if (authError || !user || !uuid.test(user.id)) return json({ error: 'Sign in to continue.' }, 401);
      actorId = user.id;
      const { data: profile, error: profileError } = await db.from('profiles').select('role').eq('id', actorId).maybeSingle();
      if (profileError) return json({ error: 'Could not verify dashboard access.' }, 503);
      role = profile?.role;
      const allowedIds = (env.SCHOLARIO_REVIEW_ADMIN_IDS ?? env.SCHOLARIO_PROVISIONING_OWNER_IDS ?? '')
        .split(',').map(id => id.trim().toLowerCase());
      admin = role === 'admin' && (
        allowedIds.includes(actorId.toLowerCase()) || user.app_metadata?.scholario_review_admin === true
      );
      if ((adminList || request.method === 'DELETE') && !admin) {
        return json({ error: 'Administrator access is required.' }, 403);
      }
    }

    if (request.method === 'GET') {
      const limit = pagination(url.searchParams.get('limit'), adminList ? 100 : 24, 1, 100);
      const offset = pagination(url.searchParams.get('offset'), 0, 0, 50000);
      if (limit === null || offset === null) return json({ error: 'Invalid review page.' }, 400);
      const { data, error } = await db.from('scholario_reviews')
        .select(adminList ? publicColumns + ',source' : publicColumns)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) return json({ error: 'Could not load reviews.' }, 503);
      return json({ reviews: ((data || []) as unknown as ReviewRow[]).map(row => dto(row, adminList)) });
    }

    if (request.method === 'DELETE') {
      const id = url.searchParams.get('id');
      if (!id || !uuid.test(id)) return json({ error: 'Choose a valid review.' }, 400);
      const { data, error } = await db.from('scholario_reviews').delete().eq('id', id).select('id').maybeSingle();
      if (error) return json({ error: 'Could not remove the review.' }, 503);
      if (!data) return json({ error: 'This review has already been removed.' }, 404);
      return json({ ok: true });
    }

    const input = await readJson(request);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return json({ error: 'Enter a valid review.' }, 400);
    const { displayName: nameInput, body: bodyInput, rating, consent, source } = input as Record<string, unknown>;
    if (source !== 'self' && source !== 'whatsapp') return json({ error: 'Choose a valid review source.' }, 400);
    if (source === 'whatsapp' && !admin) return json({ error: 'Administrator access is required.' }, 403);
    if (source === 'self' && role !== 'student' && role !== 'teacher') {
      return json({ error: 'Use a student or teacher account to write a review.' }, 403);
    }

    const displayName = typeof nameInput === 'string' ? nameInput.trim().replace(/\s+/g, ' ') : '';
    const body = typeof bodyInput === 'string' ? bodyInput.trim().replace(/\r\n?/g, '\n') : '';
    const validRating = (source === 'whatsapp' && rating === null) ||
      (typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5);
    if (consent !== true || [...displayName].length < 2 || [...displayName].length > 40 ||
        [...body].length < 20 || [...body].length > 1000 ||
        !validRating ||
        control.test(displayName) || control.test(body)) {
      return json({ error: 'Enter a public alias (2–40 characters), a review (20–1000 characters), a 1–5 rating when applicable, and confirm permission to publish.' }, 400);
    }
    if (contact.test(displayName) || contact.test(body)) {
      return json({ error: 'Remove names with contact details, email addresses, phone numbers, and links before publishing.' }, 400);
    }
    if (source === 'self') {
      // Match the academy’s dashboard roster gate. The profile alone is not proof
      // that a person is an active, enrolled student or academy teacher.
      const { data: roster, error } = await db.from('roster')
        .select('suspended,fee_suspended').eq('profile_id', actorId).eq('role', role!);
      if (error) return json({ error: 'Could not verify your roster access.' }, 503);
      if (!roster?.some(entry => !entry.suspended && !entry.fee_suspended)) {
        return json({ error: 'An active academy roster entry is required to publish a review.' }, 403);
      }
    }
    const reviewRole = source === 'whatsapp' ? 'student' : role as ReviewRole;
    const { data, error } = await db.from('scholario_reviews').insert({
      reviewer_role: reviewRole,
      display_name: displayName,
      body,
      rating,
      source,
      recorded_by: actorId,
      consent_confirmed: true,
    }).select(publicColumns + ',source').single();
    if (error || !data) return json({ error: 'Could not publish the review. Please try again.' }, 503);
    return json({ review: dto(data as unknown as ReviewRow, source === 'whatsapp') }, 201);
  } catch {
    return json({ error: 'Reviews are temporarily unavailable.' }, 503);
  }
}

export const onRequest = ({ request, env }: { request: Request; env: ReviewEnv }) => handleReviews(request, env);
