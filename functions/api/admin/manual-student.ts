import { normalizeExaminationBoard } from '../../../src/lib/examinationBoards';
import { createClient } from '@supabase/supabase-js';

export interface ManualStudentEnv {
  SCHOLARIO_PROVISIONING_SUPABASE_URL?: string;
  SCHOLARIO_PROVISIONING_SERVICE_KEY?: string;
  SCHOLARIO_PROVISIONING_OWNER_IDS?: string;
  SCHOLARIO_PROVISIONING_PASSWORD_KEY?: string;
}

const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const headers = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function trustedUrl(value: string | undefined) {
  try {
    const u = new URL(value || '');
    // Only runtime configuration defines the Supabase service destination;
    // never use a request header, Origin, or a token claim to derive it.
    return u.protocol === 'https:' && !u.username && !u.password &&
      u.pathname === '/' && !u.search && !u.hash ? u.origin : null;
  } catch { return null; }
}

async function getKey(env: ManualStudentEnv) {
  try {
    const v = env.SCHOLARIO_PROVISIONING_PASSWORD_KEY?.trim() || '';
    const bytes = Uint8Array.from(atob(v), c => c.charCodeAt(0));
    if (bytes.length !== 32) return null;
    return await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  } catch { return null; }
}

function getPassword(value: unknown) {
  return typeof value === 'string' && value.length >= 12 && encoder.encode(value).length <= 72 &&
    !/[\r\n\x00]/.test(value) && value.trim() === value ? value : null;
}

async function body(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let size = 0;
  let text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4096) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const v: unknown = JSON.parse(text + decoder.decode());
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
}

export async function handleManualStudent(request: Request, env: ManualStudentEnv, mode: 'create' | 'rotate') {
  if (request.method !== 'POST' && !(mode === 'create' && request.method === 'GET')) {
    return json({ error: 'Method not allowed.' }, 405);
  }
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Forbidden.' }, 403);
  const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!bearer) return json({ error: 'Sign in first.' }, 401);

  const url = trustedUrl(env.SCHOLARIO_PROVISIONING_SUPABASE_URL);
  const serviceKey = env.SCHOLARIO_PROVISIONING_SERVICE_KEY?.trim();
  const key = await getKey(env);
  const allowed = new Set((env.SCHOLARIO_PROVISIONING_OWNER_IDS || '').split(',')
    .map(id => id.trim().toLowerCase()).filter(id => uuid.test(id)));
  if (!url || !serviceKey || !key || (mode === 'create' && !allowed.size)) {
    return json({ error: 'Manual account setup is not enabled.' }, 503);
  }

  try {
    const service = createClient(url, serviceKey, opts);
    const { data: { user }, error: identityError } = await service.auth.getUser(bearer);
    if (identityError || !user) return json({ error: 'Your sign-in expired. Sign in again.' }, 401);

    if (mode === 'rotate') {
      if (user.app_metadata.scholario_must_change_password !== true || !user.email) {
        return json({ error: 'No temporary password is active for this account.' }, 409);
      }
      const data = await body(request);
      const password = getPassword(data?.password);
      if (!password) return json({ error: 'Use at least 12 characters (at most 72 bytes), without leading or trailing spaces.' }, 400);
      const encoded = user.app_metadata.scholario_temporary_password_tag;
      if (typeof encoded !== 'string') return json({ error: 'Ask the site owner for help updating your password.' }, 409);
      const signature = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      if (await crypto.subtle.verify('HMAC', key, signature, encoder.encode(JSON.stringify([user.email.toLowerCase(), password])))) {
        return json({ error: 'Choose a different password from the temporary one.' }, 400);
      }
      const { error } = await service.auth.admin.updateUserById(user.id, {
        password,
        app_metadata: { scholario_must_change_password: false, scholario_temporary_password_tag: null },
      });
      if (error) {
        console.warn('scholario.student_password_change_failed', { status: error.status });
        return json({ error: 'Could not change the password. Try a different, stronger password or contact the site owner.' }, 422);
      }
      return json({ ok: true });
    }

    if (!allowed.has(user.id.toLowerCase())) return json({ error: 'Only an authorized site owner may create accounts.' }, 403);
    const { data: profile, error: profileError } = await service.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (profileError) return json({ error: 'Could not check administrator access.' }, 503);
    if (profile?.role !== 'admin') return json({ error: 'Only an authorized site owner may create accounts.' }, 403);
    if (request.method === 'GET') return json({ enabled: true });

    const data = await body(request);
    const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
    const fullName = typeof data?.fullName === 'string' ? data.fullName.trim() : '';
    const offeringIds = Array.isArray(data?.offeringIds) ? data.offeringIds : [];
    const password = getPassword(data?.password);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        fullName.length < 2 || fullName.length > 100 || !password || data?.verifiedAddress !== true ||
        offeringIds.length < 1 || offeringIds.length > 24 ||
        new Set(offeringIds).size !== offeringIds.length || offeringIds.some(x => typeof x !== 'string' || !uuid.test(x))) {
      return json({ error: 'Enter the student’s name and verified email, select courses, and set a temporary password.' }, 400);
    }
    const { data: roster, error: rosterError } = await service.from('roster').select('role,suspended,fee_suspended,profile_id')
      .eq('email', email).maybeSingle();
    if (rosterError) return json({ error: 'Could not check the roster.' }, 503);
    if (roster && (roster.role !== 'student' || roster.suspended || roster.fee_suspended || roster.profile_id)) {
      return json({ error: 'That roster entry is already linked or restricted. Nothing was changed.' }, 409);
    }
    const { data: courses, error: courseError } = await service.from('class_offerings')
      .select('id,class_id,stream_id, subject:subjects(name), class:classes(board_id,grade)').in('id', offeringIds);
    if (courseError) return json({ error: 'Could not check the selected courses.' }, 503);
    if (!courses || courses.length !== offeringIds.length || new Set(courses.map(c => c.class_id)).size !== 1) {
      return json({ error: 'Choose available courses from the same class.' }, 400);
    }
    const subjectNames = courses.flatMap(c => {
      const subject = Array.isArray(c.subject) ? c.subject[0] : c.subject;
      return subject?.name ? [subject.name] : [];
    });
    const courseClass = Array.isArray(courses[0].class) ? courses[0].class[0] : courses[0].class;
    const streams = [...new Set(courses.flatMap(c => c.stream_id ? [c.stream_id] : []))];
    if (subjectNames.length !== courses.length || !courseClass?.board_id || streams.length > 1) {
      return json({ error: 'Choose current courses from one class and one stream.' }, 400);
    }

    const tag = await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([email, password])));
    const examinationBoard=normalizeExaminationBoard(courseClass.board_id,data?.examinationBoard,String(courseClass.grade||''));
    if(data?.examinationBoard && !examinationBoard)return json({error:'Examination board does not match the assigned curriculum or grade.'},400);
    const manualPlan = { classId: courses[0].class_id, boardId: courseClass.board_id, streamId: streams[0] || null, subjectNames, offeringIds };
    const inactivePassword = ['S', '9', '!', crypto.randomUUID(), crypto.randomUUID().slice(0, 12)].join('');
    const { data: created, error } = await service.auth.admin.createUser({
      email,
      // The admin's password is not activated until the roster/course transaction
      // has finished. No auth email or known credential is sent while pending.
      password: inactivePassword,
      email_confirm: false,
      user_metadata: { full_name: fullName },
      app_metadata: {
        scholario_must_change_password: true,
        scholario_temporary_password_tag: btoa(String.fromCharCode(...new Uint8Array(tag))),
        scholario_manual_student_plan: manualPlan,
      },
    });
    if (error?.code === 'email_exists' || error?.code === 'user_already_exists' ||
        /already (?:exists|registered|been registered)/i.test(error?.message || '')) {
      return json({ error: 'That login already exists. No account or password was changed.' }, 409);
    }
    if (error || !created.user) {
      console.warn('scholario.manual_student_create_failed', { status: error?.status });
      return json({ error: 'Could not create the student login.' }, 422);
    }
    const studentId = created.user.id;
    const { error: assignError } = await service.rpc('scholario_assign_manual_student', {
      p_student_id: studentId, p_name: fullName, p_offering_ids: offeringIds,
    });
    if (assignError) {
      console.warn('scholario.manual_student_assignment_failed', { studentId, code: assignError.code });
      return json({ error: 'The login is not ready. Course setup failed. Do not share the password; ask the site owner to finish setup.' }, 503);
    }
    if(examinationBoard){
      const {data:tagged,error:tagError}=await service.from('profiles').update({examination_board:examinationBoard}).eq('id',studentId).eq('board_id',courseClass.board_id).eq('role','student').select('id,examination_board').maybeSingle();
      if(tagError||tagged?.examination_board!==examinationBoard)return json({error:'Roster and courses saved, but the examination board could not be saved. Login not activated.'},503);
    }
    const { error: activateError } = await service.auth.admin.updateUserById(studentId, { password, email_confirm: true });
    if (activateError) {
      console.warn('scholario.manual_student_activation_failed', { studentId, status: activateError.status });
      return json({ error: 'The roster and courses were saved, but the login was not activated. Do not share the password yet.' }, 503);
    }
    console.info('scholario.manual_student_created', { actorId: user.id, studentId });
    return json({ ok: true }, 201);
  } catch {
    console.error('scholario.manual_student_request_failed', { action: mode });
    return json({ error: 'Manual account setup is temporarily unavailable.' }, 503);
  }
}
