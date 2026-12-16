import { createClient } from '@supabase/supabase-js';
import type { IntakeEnv } from '../scholarship-intake';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readJson(request: Request, limit: number): Promise<Record<string, unknown> | Response> {
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: 'Invalid request body.' }, 400);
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
    const parsed = JSON.parse(raw + decoder.decode());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {}
  return reply({ error: 'Invalid JSON request.' }, 400);
}

export async function handleTeacherScholarshipExam(request: Request, env: IntakeEnv): Promise<Response> {
  if (!['GET', 'PUT'].includes(request.method)) {
    return reply({ error: 'Method not allowed.' }, 405);
  }

  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Sign in to continue.' }, 401);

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

  if (!dbUrl || !serviceKey) {
    return reply({ error: 'Scholarship checking is temporarily unavailable.' }, 503);
  }

  try {
    const db = createClient(dbUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: { user }, error: authErr } = await db.auth.getUser(token);
    if (authErr || !user || !uuid.test(user.id)) {
      return reply({ error: 'Sign in to continue.' }, 401);
    }

    const { data: actor, error: actorErr } = await db
      .from('profiles')
      .select('role,full_name')
      .eq('id', user.id)
      .maybeSingle();
    if (actorErr) throw actorErr;
    if (actor?.role !== 'teacher') {
      return reply({ error: 'Active teacher access is required.' }, 403);
    }

    if (user.email) {
      const { data: rosterRow, error: rosterErr } = await db
        .from('roster')
        .select('role,suspended,profile_id')
        .ilike('email', user.email.trim().toLowerCase().replace(/([%_\\])/g, '\\$1'))
        .maybeSingle();
      if (rosterErr) throw rosterErr;
      if (
        !rosterRow ||
        rosterRow.role !== 'teacher' ||
        rosterRow.suspended ||
        (rosterRow.profile_id && rosterRow.profile_id !== user.id)
      ) {
        return reply({ error: 'Active teacher roster access is required.' }, 403);
      }
    }

    const options = new URL(request.url).searchParams;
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

    const forGrade = tracks?.filter((t) => t.grade === grade) ?? [];
    const stream = options.get('stream') || forGrade[0]?.stream_key;
    if (!stream || !forGrade.some((t) => t.stream_key === stream)) {
      return reply({ error: 'Choose an offered stream for this grade.' }, 400);
    }

    if (request.method === 'GET') {
      const { data: exam, error: examErr } = await db
        .from('sch_live_papers')
        .select('title,questions,seconds_per_question,opens,closes')
        .eq('grade', grade)
        .eq('stream_key', stream)
        .maybeSingle();
      if (examErr) throw examErr;

      const now = new Date().toISOString();
      const isClosed = Boolean(exam?.closes && Date.parse(now) >= Date.parse(exam.closes));

      const student = options.get('student');
      if (student) {
        if (!uuid.test(student)) return reply({ error: 'Invalid student.' }, 400);
        if (!isClosed) {
          return reply({ error: 'Student answers become available to check only after the exam window closes.' }, 403);
        }
        const { data: attempt, error: attemptErr } = await db
          .from('sch_live_attempts')
          .select('answers,teacher_score,teacher_notes,review_status,score,admin_review_note')
          .eq('grade', grade)
          .eq('stream_key', stream)
          .eq('student_id', student)
          .maybeSingle();
        if (attemptErr) throw attemptErr;
        if (!attempt) return reply({ error: 'Submission not found.' }, 404);

        const answer = Object.entries(attempt.answers || {})
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([n, v]) => `Question ${n}\n${String(v)}`)
          .join('\n\n');

        return reply({
          answer,
          teacherScore: attempt.teacher_score ?? null,
          teacherNotes: attempt.teacher_notes ?? null,
          reviewStatus: attempt.review_status || (attempt.score !== null ? 'admin_approved' : 'pending'),
          score: attempt.score ?? null,
          adminReviewNote: attempt.admin_review_note ?? null,
        });
      }

      const offset = Number(options.get('offset') ?? '0');
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
        return reply({ error: 'Invalid page.' }, 400);
      }

      const [{ data: state, error: stateErr }, entriesRes] = await Promise.all([
        db.from('sch_live_state').select('awarded_at').eq('id', true).single(),
        isClosed
          ? db
              .from('sch_live_attempts')
              .select(
                'student_id,started_at,finished_at,reason,teacher_score,teacher_notes,teacher_checked_by,teacher_checked_at,review_status,score,admin_review_note,winner',
                { count: 'exact' }
              )
              .eq('grade', grade)
              .eq('stream_key', stream)
              .order('review_status')
              .order('started_at')
              .order('student_id')
              .range(offset, offset + 24)
          : Promise.resolve({ data: [], count: 0, error: null }),
      ]);
      if (stateErr || entriesRes.error) throw stateErr || entriesRes.error;

      const studentIds = [...new Set((entriesRes.data || []).map((e: any) => e.student_id).filter(Boolean))];
      const nameMap = new Map<string, string>();
      if (studentIds.length > 0) {
        const { data: profs } = await db.from('profiles').select('id,full_name').in('id', studentIds);
        (profs || []).forEach((pr: any) => nameMap.set(pr.id, pr.full_name));
      }

      const entries = (entriesRes.data || []).map((e: any) => ({
        ...e,
        review_status: e.review_status || (e.score !== null ? 'admin_approved' : 'pending'),
        profiles: { full_name: nameMap.get(e.student_id) || 'Student' },
      }));

      // Hide private unpublished/open exam questions until the window closes
      const safeExam = exam
        ? {
            title: exam.title,
            seconds_per_question: exam.seconds_per_question,
            opens: exam.opens,
            closes: exam.closes,
            questions: isClosed ? exam.questions : [],
            questionCount: Array.isArray(exam.questions) ? exam.questions.length : 0,
          }
        : null;

      return reply({
        tracks,
        stream,
        exam: safeExam,
        awardedAt: state?.awarded_at,
        entries,
        count: entriesRes.count ?? 0,
        now,
      });
    }

    // PUT: only allow teacher checking (`action: 'check'`)
    const body = await readJson(request, 8192);
    if (body instanceof Response) return body;

    if (body.action && body.action !== 'check') {
      return reply(
        { error: 'Teachers can submit checking scores only. Admin approval is required to publish papers, finalize scores, or award top 10.' },
        403
      );
    }

    const targetStudent = typeof body.student === 'string' ? body.student.trim() : '';
    const checkedScore = body.teacherScore !== undefined ? body.teacherScore : body.score;
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

    if (
      !uuid.test(targetStudent) ||
      typeof checkedScore !== 'number' ||
      !Number.isInteger(checkedScore) ||
      checkedScore < 0 ||
      checkedScore > 100 ||
      notes.length > 500
    ) {
      return reply(
        { error: 'Choose a valid student, a whole score from 0 to 100, and notes up to 500 characters.' },
        400
      );
    }

    const { data, error } = await db.rpc('sch_live_teacher_check', {
      target_student: targetStudent,
      target_grade: grade,
      target_stream: stream,
      checked_score: checkedScore,
      notes,
      teacher_id: user.id,
    });

    if (error?.code === 'P0001') return reply({ error: error.message }, 409);
    if (error?.code === '42501') return reply({ error: error.message }, 403);
    if (error) throw error;

    return reply(data);
  } catch {
    return reply({ error: 'Could not load or save scholarship checking. Try again.' }, 503);
  }
}

export function onRequest({ request, env }: { request: Request; env: IntakeEnv }) {
  return handleTeacherScholarshipExam(request, env);
}
