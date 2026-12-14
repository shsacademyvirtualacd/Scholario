import { createClient } from '@supabase/supabase-js';
import { isStudentSection } from '../../../src/lib/studentSections';
import type { ReviewEnv } from '../reviews';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handleStudentSections(request: Request, env: ReviewEnv): Promise<Response> {
  if (!['GET', 'PUT'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Sign in to continue.' }, 401);
  const scholarship = new URL(request.url).pathname.replace(/\/$/, '') === '/api/admin/scholarship-exam';
  const studentId = new URL(request.url).searchParams.get('student') || '';
  if (!scholarship && !uuid.test(studentId)) return reply({ error: 'Choose a valid student.' }, 400);
  const dbUrl = env.SCHOLARIO_PROVISIONING_SUPABASE_URL || env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_DATABASE_URL;
  const serviceKey = env.SCHOLARIO_PROVISIONING_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dbUrl || !serviceKey) return reply({ error: 'Access settings are temporarily unavailable.' }, 503);

  try {
    const db = createClient(dbUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user || !uuid.test(user.id)) return reply({ error: 'Sign in to continue.' }, 401);
    const trustedIds = (env.SCHOLARIO_PROVISIONING_OWNER_IDS || '').split(',').map(id => id.trim().toLowerCase());
    if (!trustedIds.includes(user.id.toLowerCase()) && user.app_metadata?.scholario_access_admin !== true)
      return reply({ error: 'Access-management permission is required.' }, 403);
    const { data: actor, error: actorError } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (actorError) throw actorError;
    if (actor?.role !== 'admin') return reply({ error: 'Administrator access is required.' }, 403);
    if (scholarship) {
      if (request.method === 'GET') {
        const student = new URL(request.url).searchParams.get('student');
        if (student) {
          if (!uuid.test(student)) return reply({ error: 'Invalid student.' }, 400);
          const { data, error } = await db.from('sch_scholarship_entries').select('answer')
            .eq('student_id', student).maybeSingle();
          if (error) throw error;
          return data ? reply({ answer: data.answer }) : reply({ error: 'Submission not found.' }, 404);
        }
        const url = new URL(request.url);
        const offset = Number(url.searchParams.get('offset') ?? '0');
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
          return reply({ error: 'Invalid page.' }, 400);
        const [exam, entries] = await Promise.all([
          db.from('sch_scholarship_exam').select('title,paper,opens,closes,awarded_at').maybeSingle(),
          db.from('sch_scholarship_entries').select('student_id,submitted_at,score,winner,profiles(full_name)', { count: 'exact' })
            .order('score', { ascending: false, nullsFirst: false }).order('submitted_at')
            .order('student_id').range(offset, offset + 24),
        ]);
        if (exam.error || entries.error) throw exam.error || entries.error;
        return reply({ exam: exam.data, entries: entries.data, count: entries.count, now: new Date().toISOString() });
      }
      const body = await readBody(request, 131072);
      if (body instanceof Response) return body;
      if (body.action === 'publish' && (
        typeof body.title !== 'string' || !body.title.trim() || body.title.length > 120 ||
        typeof body.paper !== 'string' || !body.paper.trim() || body.paper.length > 20000 ||
        typeof body.opens !== 'string' || typeof body.closes !== 'string' ||
        !Number.isFinite(Date.parse(body.opens)) || !Number.isFinite(Date.parse(body.closes)) ||
        Date.parse(body.closes) <= Date.parse(body.opens)
      )) return reply({ error: 'Enter a title, questions, and a valid opening and closing time.' }, 400);
      if (body.action === 'score' && (
        typeof body.student !== 'string' || !uuid.test(body.student) ||
        typeof body.score !== 'number' || !Number.isInteger(body.score) || body.score < 0 || body.score > 100
      )) return reply({ error: 'Enter a whole score from 0 to 100.' }, 400);
      if (!['publish','score','award'].includes(String(body.action))) return reply({ error: 'Unknown action.' }, 400);
      const { data, error } = await db.rpc('sch_scholarship_manage', {
        operation: body.action, args: body, admin_id: user.id,
      });
      if (error?.code === 'P0001') return reply({ error: error.message }, 409);
      if (error) throw error;
      return reply(data);
    }
    const { data: student, error: studentError } = await db.from('profiles').select('role').eq('id', studentId).maybeSingle();
    if (studentError) throw studentError;
    if (student?.role !== 'student') return reply({ error: 'Student account not found.' }, 404);
    const { data: fee, error: feeError } = await db.from('fee_statuses').select('status').eq('student_id', studentId).maybeSingle();
    if (feeError) throw feeError;

    if (request.method === 'GET') {
      const { data, error: grantError } = await db.from('student_section_grants').select('sections').eq('student_id', studentId).maybeSingle();
      if (grantError) throw grantError;
      const { data: entry, error: entryError } = await db.from('sch_scholarship_entries')
        .select('winner').eq('student_id', studentId).maybeSingle();
      if (entryError) throw entryError;
      return reply({ sections: data?.sections ?? [], paid: fee?.status === 'paid', winner: entry?.winner === true });
    }

    const body = await readBody(request, 1024);
    if (body instanceof Response) return body;
    const sections = body.sections;
    if (!Array.isArray(sections) || sections.length > 2 || !sections.every(isStudentSection))
      return reply({ error: 'Choose valid dashboard sections.' }, 400);
    if (sections.includes('tests')) {
      const { data: entry, error: entryError } = await db.from('sch_scholarship_entries')
        .select('winner').eq('student_id', studentId).maybeSingle();
      if (entryError) throw entryError;
      if (!entry?.winner) return reply({ error: 'Free Testing Center access is reserved for scholarship winners.' }, 409);
    }
    const uniqueSections = [...new Set(sections)];
    const { error: saveError } = await db.from('student_section_grants').upsert({
      student_id: studentId,
      sections: uniqueSections,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'student_id' });
    if (saveError) throw saveError;
    return reply({ sections: uniqueSections, paid: fee?.status === 'paid' });
  } catch {
    return reply({ error: 'Could not load or save dashboard access. Try again.' }, 503);
  }
}

async function readBody(request: Request, limit: number): Promise<Record<string, unknown> | Response> {
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: 'Choose valid dashboard sections.' }, 400);
    let raw = '', bytes = 0;
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return reply({ error: 'Access settings are too large.' }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    try {
      const result = JSON.parse(raw + decoder.decode());
      if (result && typeof result === 'object' && !Array.isArray(result)) return result;
    } catch {}
    return reply({ error: 'Invalid request.' }, 400);
}

export function onRequest({ request, env }: { request: Request; env: ReviewEnv }) {
  return handleStudentSections(request, env);
}
