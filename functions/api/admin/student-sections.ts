import { createClient } from '@supabase/supabase-js';
import { isStudentSection } from '../../../src/lib/studentSections';
import { notifyDashboardDecision, verifyAdminActor, type IntakeEnv } from '../scholarship-intake';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handleStudentSections(request: Request, env: IntakeEnv): Promise<Response> {
  if (!['GET', 'PUT'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Sign in to continue.' }, 401);

  const scholarship = new URL(request.url).pathname.replace(/\/+$/, '') === '/api/admin/scholarship-exam';
  const studentId = new URL(request.url).searchParams.get('student') || '';
  if (!scholarship && !uuid.test(studentId)) return reply({ error: 'Choose a valid student.' }, 400);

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

    const actorCheck = await verifyAdminActor(db, env, token);
    if ('response' in actorCheck) return actorCheck.response;
    const { user } = actorCheck;

    if (scholarship) {
      const options = new URL(request.url).searchParams;
      if (options.get('applications') === '1') {
        if (request.method === 'GET') {
          const status = options.get('status') || 'pending';
          const offset = Number(options.get('offset') || '0');
          if (
            !['pending', 'approved', 'declined'].includes(status) ||
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            offset > 100000
          ) {
            return reply({ error: 'Invalid application list.' }, 400);
          }
          const { data, count, error } = await db
            .from('sch_exam_applications')
            .select('student_id,grade,stream_key,motivation,status,submitted_at,decided_at,review_note,profiles(full_name)', {
              count: 'exact',
            })
            .eq('status', status)
            .order('submitted_at')
            .order('student_id')
            .range(offset, offset + 24);
          if (error) throw error;
          return reply({ applications: data, count });
        }

        const body = await readBody(request, 4096);
        if (body instanceof Response) return body;
        if (
          typeof body.student !== 'string' ||
          !uuid.test(body.student) ||
          !['approved', 'declined'].includes(String(body.decision)) ||
          typeof body.submittedAt !== 'string' ||
          !Number.isFinite(Date.parse(body.submittedAt)) ||
          typeof body.note !== 'string' ||
          body.note.length > 240
        ) {
          return reply({ error: 'Choose an application and a valid decision.' }, 400);
        }
        const { data, error } = await db.rpc('sch_exam_application_review', {
          target: body.student,
          decision: body.decision,
          note: body.note,
          reviewer: user.id,
          expected_time: body.submittedAt,
        });
        if (error?.code === 'P0001') return reply({ error: error.message }, 409);
        if (error) throw error;

        const { data: reviewed } = await db
          .from('sch_exam_applications')
          .select('status,decided_at')
          .eq('student_id', body.student)
          .maybeSingle();
        const email =
          reviewed?.status === body.decision && reviewed?.decided_at
            ? await notifyDashboardDecision(env, db, body.student, reviewed.decided_at, String(body.decision)).catch(() => ({
                emailAccepted: false,
                adminEmailAccepted: false,
              }))
            : { emailAccepted: false, adminEmailAccepted: false };
        return reply({ ...data, ...email });
      }

      const grade = options.get('grade') ?? '9';
      if (!['9', '10', '11', '12', 'IELTS'].includes(grade)) {
        return reply({ error: 'Choose an offered grade or IELTS.' }, 400);
      }

      const { data: tracks, error: trackError } = await db
        .from('sch_live_stream_catalog')
        .select('grade,stream_key,label')
        .order('grade')
        .order('label');
      if (trackError) throw trackError;

      const forGrade = tracks?.filter((track) => track.grade === grade) ?? [];
      const stream = options.get('stream') || forGrade[0]?.stream_key;
      if (!stream || !forGrade.some((track) => track.stream_key === stream)) {
        return reply({ error: 'Choose an offered stream for this grade.' }, 400);
      }

      if (request.method === 'GET') {
        const student = options.get('student');
        if (student) {
          if (!uuid.test(student)) return reply({ error: 'Invalid student.' }, 400);
          const { data, error } = await db
            .from('sch_live_attempts')
            .select('answers,teacher_score,teacher_notes,teacher_checked_by,teacher_checked_at,review_status,score,admin_review_note,admin_reviewed_at')
            .eq('grade', grade)
            .eq('stream_key', stream)
            .eq('student_id', student)
            .maybeSingle();
          if (error) throw error;
          if (!data) return reply({ error: 'Submission not found.' }, 404);

          let teacherName: string | null = null;
          if (data.teacher_checked_by) {
            const { data: checker } = await db
              .from('profiles')
              .select('full_name')
              .eq('id', data.teacher_checked_by)
              .maybeSingle();
            teacherName = checker?.full_name || null;
          }

          const answer = Object.entries(data.answers || {})
            .sort(([a], [b]) => Number(a) - Number(b))
            .map(([n, v]) => `Question ${n}\n${String(v)}`)
            .join('\n\n');

          return reply({
            answer,
            teacherScore: data.teacher_score ?? null,
            teacherNotes: data.teacher_notes ?? null,
            teacherName,
            teacherCheckedAt: data.teacher_checked_at ?? null,
            reviewStatus: data.review_status || (data.score !== null ? 'admin_approved' : 'pending'),
            score: data.score ?? null,
            adminReviewNote: data.admin_review_note ?? null,
          });
        }

        const offset = Number(options.get('offset') ?? '0');
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
          return reply({ error: 'Invalid page.' }, 400);
        }

        const [exam, entriesRes, state, pendingApprovalCountRes] = await Promise.all([
          db
            .from('sch_live_papers')
            .select('title,questions,seconds_per_question,opens,closes')
            .eq('grade', grade)
            .eq('stream_key', stream)
            .maybeSingle(),
          db
            .from('sch_live_attempts')
            .select(
              'student_id,started_at,finished_at,reason,score,winner,teacher_score,teacher_notes,teacher_checked_by,teacher_checked_at,review_status,admin_review_note,admin_reviewed_at',
              { count: 'exact' }
            )
            .eq('grade', grade)
            .eq('stream_key', stream)
            .order('score', { ascending: false, nullsFirst: false })
            .order('teacher_score', { ascending: false, nullsFirst: false })
            .order('started_at')
            .order('student_id')
            .range(offset, offset + 24),
          db.from('sch_live_state').select('awarded_at').eq('id', true).single(),
          db
            .from('sch_live_attempts')
            .select('student_id', { count: 'exact', head: true })
            .neq('review_status', 'admin_approved'),
        ]);

        if (exam.error || entriesRes.error || state.error) {
          throw exam.error || entriesRes.error || state.error;
        }

        const profileIds = [
          ...new Set(
            (entriesRes.data || [])
              .flatMap((e: any) => [e.student_id, e.teacher_checked_by])
              .filter(Boolean)
          ),
        ];

        const profileMap = new Map<string, string>();
        if (profileIds.length > 0) {
          const { data: profs } = await db.from('profiles').select('id,full_name').in('id', profileIds);
          (profs || []).forEach((p: any) => profileMap.set(p.id, p.full_name));
        }

        const entries = (entriesRes.data || []).map((e: any) => ({
          ...e,
          review_status: e.review_status || (e.score !== null ? 'admin_approved' : 'pending'),
          profiles: { full_name: profileMap.get(e.student_id) || 'Student' },
          teacher_name: e.teacher_checked_by ? profileMap.get(e.teacher_checked_by) || 'Teacher' : null,
        }));

        return reply({
          tracks,
          stream,
          exam: exam.data,
          awardedAt: state.data?.awarded_at,
          entries,
          count: entriesRes.count,
          unapprovedCount: pendingApprovalCountRes.count ?? 0,
          now: new Date().toISOString(),
        });
      }

      const body = await readBody(request, 131072);
      if (body instanceof Response) return body;

      if (
        body.action === 'publish' &&
        (typeof body.title !== 'string' ||
          !body.title.trim() ||
          body.title.length > 120 ||
          !Array.isArray(body.questions) ||
          body.questions.length < 2 ||
          body.questions.length > 20 ||
          body.questions.some((q) => typeof q !== 'string' || !q.trim() || q.length > 1500) ||
          typeof body.seconds !== 'number' ||
          !Number.isInteger(body.seconds) ||
          body.seconds < 30 ||
          body.seconds > 900 ||
          typeof body.opens !== 'string' ||
          typeof body.closes !== 'string' ||
          !Number.isFinite(Date.parse(body.opens)) ||
          !Number.isFinite(Date.parse(body.closes)) ||
          Date.parse(body.closes) - Date.parse(body.opens) < body.seconds * body.questions.length * 1000)
      ) {
        return reply(
          { error: 'Set a title, 2–20 questions, 30–900 seconds each, and a window long enough for every question.' },
          400
        );
      }

      if (body.action === 'score') {
        const hasScore = body.score !== undefined && body.score !== null;
        const approveTeacher = body.approveTeacher === true;
        if (
          typeof body.student !== 'string' ||
          !uuid.test(body.student) ||
          (!approveTeacher && (!hasScore || typeof body.score !== 'number' || !Number.isInteger(body.score) || body.score < 0 || body.score > 100)) ||
          (hasScore && (typeof body.score !== 'number' || !Number.isInteger(body.score) || body.score < 0 || body.score > 100)) ||
          (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500))
        ) {
          return reply({ error: 'Enter a whole score from 0 to 100 (and an optional review note up to 500 chars).' }, 400);
        }
      }

      if (!['publish', 'score', 'award'].includes(String(body.action))) {
        return reply({ error: 'Unknown action.' }, 400);
      }

      const { data, error } = await db.rpc('sch_live_manage', {
        operation: body.action,
        args: { ...body, grade, stream },
        admin_id: user.id,
      });
      if (error?.code === 'P0001') return reply({ error: error.message }, 409);
      if (error) throw error;
      return reply(data);
    }

    // ── Student Section Grants (/api/admin/student-sections) ──
    const { data: student, error: studentError } = await db.from('profiles').select('role').eq('id', studentId).maybeSingle();
    if (studentError) throw studentError;
    if (student?.role !== 'student') return reply({ error: 'Student account not found.' }, 404);

    const { data: fee, error: feeError } = await db.from('fee_statuses').select('status').eq('student_id', studentId).maybeSingle();
    if (feeError) throw feeError;

    if (request.method === 'GET') {
      const { data, error: grantError } = await db
        .from('student_section_grants')
        .select('sections')
        .eq('student_id', studentId)
        .maybeSingle();
      if (grantError) throw grantError;
      const { data: entry, error: entryError } = await db
        .from('sch_live_attempts')
        .select('winner')
        .eq('student_id', studentId)
        .maybeSingle();
      if (entryError) throw entryError;
      return reply({
        sections: data?.sections ?? [],
        paid: fee?.status === 'paid',
        winner: entry?.winner === true,
      });
    }

    const body = await readBody(request, 1024);
    if (body instanceof Response) return body;
    const sections = body.sections;
    if (!Array.isArray(sections) || sections.length > 2 || !sections.every(isStudentSection)) {
      return reply({ error: 'Choose valid dashboard sections.' }, 400);
    }
    if (sections.includes('tests')) {
      const { data: entry, error: entryError } = await db
        .from('sch_live_attempts')
        .select('winner')
        .eq('student_id', studentId)
        .maybeSingle();
      if (entryError) throw entryError;
      if (!entry?.winner) {
        return reply({ error: 'Free Testing Center access is reserved for scholarship winners.' }, 409);
      }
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

export function onRequest({ request, env }: { request: Request; env: IntakeEnv }) {
  return handleStudentSections(request, env);
}
