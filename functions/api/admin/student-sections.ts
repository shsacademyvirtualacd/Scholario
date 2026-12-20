import { createClient } from '@supabase/supabase-js';
import { isStudentSection } from '../../../src/lib/studentSections';

export interface StudentSectionsEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_DATABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function verifyAdminActor(
  db: any,
  token: string
): Promise<{ user: any } | { response: Response }> {
  const { data: userData, error: userErr } = await db.auth.getUser(token);
  if (userErr || !userData?.user) {
    return { response: reply({ error: 'Sign in again to continue.' }, 401) };
  }
  const { data: profile, error: profErr } = await db
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (profErr) {
    return { response: reply({ error: 'Could not verify admin role.' }, 500) };
  }
  const role = String(profile?.role || '').trim().toLowerCase();
  if (role !== 'admin' && role !== 'super_admin') {
    return { response: reply({ error: 'Admin access required.' }, 403) };
  }
  return { user: userData.user };
}

export async function handleStudentSections(
  request: Request,
  env: StudentSectionsEnv
): Promise<Response> {
  if (!['GET', 'PUT'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Sign in to continue.' }, 401);

  const studentId = new URL(request.url).searchParams.get('student') || '';
  if (!uuid.test(studentId)) return reply({ error: 'Choose a valid student.' }, 400);

  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  const dbUrl = (
    env.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.VITE_DATABASE_URL ||
    p.SCHOLARIO_PROVISIONING_SUPABASE_URL ||
    p.SUPABASE_URL ||
    p.VITE_SUPABASE_URL ||
    p.VITE_DATABASE_URL ||
    ''
  ).trim();
  const serviceKey = (
    env.SCHOLARIO_PROVISIONING_SERVICE_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    p.SCHOLARIO_PROVISIONING_SERVICE_KEY ||
    p.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (!dbUrl || !serviceKey) return reply({ error: 'Access settings are temporarily unavailable.' }, 503);

  try {
    const db = createClient(dbUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const actorCheck = await verifyAdminActor(db, token);
    if ('response' in actorCheck) return actorCheck.response;
    const { user } = actorCheck;

    const { data: student, error: studentError } = await db
      .from('profiles')
      .select('role')
      .eq('id', studentId)
      .maybeSingle();
    if (studentError) throw studentError;
    if (student?.role !== 'student') return reply({ error: 'Student account not found.' }, 404);

    const { data: fee, error: feeError } = await db
      .from('fee_statuses')
      .select('status')
      .eq('student_id', studentId)
      .maybeSingle();
    if (feeError) throw feeError;

    if (request.method === 'GET') {
      const { data, error: grantError } = await db
        .from('student_section_grants')
        .select('sections')
        .eq('student_id', studentId)
        .maybeSingle();
      if (grantError) throw grantError;
      return reply({
        sections: data?.sections ?? [],
        paid: fee?.status === 'paid',
      });
    }

    const body = await readBody(request, 1024);
    if (body instanceof Response) return body;
    const sections = body.sections;
    if (!Array.isArray(sections) || sections.length > 2 || !sections.every(isStudentSection)) {
      return reply({ error: 'Choose valid dashboard sections.' }, 400);
    }

    const uniqueSections = [...new Set(sections)];
    const { error: saveError } = await db.from('student_section_grants').upsert(
      {
        student_id: studentId,
        sections: uniqueSections,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'student_id' }
    );
    if (saveError) throw saveError;
    return reply({ sections: uniqueSections, paid: fee?.status === 'paid' });
  } catch {
    return reply({ error: 'Could not load or save dashboard access. Try again.' }, 503);
  }
}

async function readBody(request: Request, limit: number): Promise<Record<string, unknown> | Response> {
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: 'Choose valid request settings.' }, 400);
  let raw = '';
  let bytes = 0;
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      return reply({ error: 'Request payload is too large.' }, 413);
    }
    raw += decoder.decode(value, { stream: true });
  }
  try {
    const result = JSON.parse(raw + decoder.decode());
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch {}
  return reply({ error: 'Invalid request.' }, 400);
}

export function onRequest({ request, env }: { request: Request; env: StudentSectionsEnv }) {
  return handleStudentSections(request, env);
}
