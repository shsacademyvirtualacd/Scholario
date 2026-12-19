import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { handleScholarshipIntake, type IntakeEnv } from '../functions/api/scholarship-intake';
import { handleTeacherScholarshipExam } from '../functions/api/teacher/scholarship-exam';
import { handleStudentSections } from '../functions/api/admin/student-sections';
import { canOpenStudentPath, unpaidStudentHome } from '../src/lib/studentSections';

const SUPABASE_URL = 'https://fixture.supabase.co';
const ADMIN_ID = '61b575eb-c130-436b-8786-ab9a9b60a502';
const TEACHER_ID = '71b575eb-c130-436b-8786-ab9a9b60a509';
const STUDENT_ID = '40ec2422-5476-45ae-bd35-01af2a2a51da';
const NEW_STUDENT_ID = '88ec2422-5476-45ae-bd35-01af2a2a51dc';
const CLASS_ID = '22222222-2222-4333-8444-555555555555';
const OFFERING_ID = '44444444-2222-4333-8444-555555555555';
const INTAKE_ID = '99999999-2222-4333-8444-555555555555';
const PASSWORD_KEY = randomBytes(32).toString('base64');

const baseEnv: IntakeEnv = {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
  SCHOLARIO_PROVISIONING_PASSWORD_KEY: PASSWORD_KEY,
  SCHOLARIO_PROVISIONING_OWNER_IDS: ADMIN_ID,
  RESEND_API_KEY: 'resend-fixture-key',
  RESEND_FROM: 'Scholario <no-reply@scholario.me>',
  SCHOLARSHIP_ADMIN_EMAIL: 'shsvirtualadmin@gmail.com',
};

function signIntakeValue(context: string, value: string): string {
  const key = Buffer.from(PASSWORD_KEY, 'base64');
  return createHmac('sha256', key)
    .update(`scholarship-intake/${context}:${value}`)
    .digest('hex');
}

interface WorkflowMockState {
  actorId?: string;
  actorRole?: 'admin' | 'teacher' | 'student';
  actorSuspended?: boolean;
  hasAccount?: boolean;
  publicApp?: Record<string, any> | null;
  paperCloses?: string;
  attemptRow?: Record<string, any> | null;
  unapprovedCount?: number;
  resendFailsOnce?: boolean;
  rejectAwardUnapproved?: boolean;
  rejectTeacherLocked?: boolean;
  winner?: boolean;
}

function setupWorkflowFetch(t: TestContext, state: WorkflowMockState) {
  const emailsSent: Array<{ to: string[]; subject: string; text: string }> = [];
  const createUserCalls: Array<Record<string, any>> = [];
  const updateUserCalls: Array<Record<string, any>> = [];
  const rpcCalls: Array<{ fn: string; body: Record<string, any> }> = [];
  let resendAttempts = 0;

  t.mock.method(globalThis, 'fetch', async (arg: string | URL | Request, init?: RequestInit) => {
    const rawUrl = arg instanceof Request ? arg.url : String(arg);
    const url = new URL(rawUrl);
    const method = (init?.method || (arg instanceof Request ? arg.method : 'GET')).toUpperCase();
    const rawBody = init?.body ? String(init.body) : '';
    const body = rawBody ? JSON.parse(rawBody) : undefined;
    const accept = new Headers(init?.headers).get('Accept') || '';

    if (url.origin === 'https://api.resend.com' && url.pathname === '/emails') {
      resendAttempts += 1;
      if (state.resendFailsOnce) {
        state.resendFailsOnce = false;
        return Response.json({ message: 'Temporary Resend failure' }, { status: 500 });
      }
      emailsSent.push({
        to: body.to,
        subject: body.subject,
        text: body.text,
      });
      return Response.json({ id: randomUUID() }, { status: 200 });
    }

    assert.equal(url.origin, SUPABASE_URL);

    if (url.pathname === '/auth/v1/user') {
      const uid = state.actorId || ADMIN_ID;
      return Response.json(
        {
          id: uid,
          email: `${state.actorRole || 'admin'}@scholario.me`,
          email_confirmed_at: new Date().toISOString(),
          app_metadata: uid === ADMIN_ID ? { scholario_access_admin: true } : {},
          user_metadata: {},
        },
        { status: 200 }
      );
    }

    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      createUserCalls.push(body);
      return Response.json({ user: { id: NEW_STUDENT_ID, email: body.email } }, { status: 200 });
    }

    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      if (method === 'GET') {
        return Response.json(
          {
            user: {
              id: state.actorId || ADMIN_ID,
              email: 'owner@scholario.me',
              email_confirmed_at: new Date().toISOString(),
            },
          },
          { status: 200 }
        );
      }
      if (method === 'PUT') {
        updateUserCalls.push(body);
        return Response.json({ user: { id: NEW_STUDENT_ID } }, { status: 200 });
      }
    }

    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.slice('/rest/v1/rpc/'.length);
      rpcCalls.push({ fn, body });

      if (fn === 'scholario_email_has_account') {
        return Response.json(Boolean(state.hasAccount), { status: 200 });
      }
      if (fn === 'scholario_find_user_id_by_email') {
        return Response.json(state.hasAccount ? NEW_STUDENT_ID : null, { status: 200 });
      }
      if (fn === 'sch_intake_limit') {
        return Response.json(true, { status: 200 });
      }
      if (fn === 'sch_intake_submit') {
        state.publicApp = {
          id: INTAKE_ID,
          email: body.address,
          full_name: body.name,
          class_id: body.chosen_class,
          grade: '11',
          stream_key: body.chosen_stream,
          motivation: body.reason,
          status: 'unverified',
        };
        return Response.json(INTAKE_ID, { status: 200 });
      }
      if (fn === 'sch_intake_verify') {
        if (state.publicApp) {
          state.publicApp.status = 'pending';
          state.publicApp.verified_at = new Date().toISOString();
        }
        return Response.json(Boolean(state.publicApp), { status: 200 });
      }
      if (fn === 'sch_intake_account') {
        return Response.json(state.publicApp?.student_id || null, { status: 200 });
      }
      if (fn === 'sch_intake_review') {
        if (state.publicApp) {
          state.publicApp.status = body.decision;
          if (body.decision === 'approved') {
            state.publicApp.student_id = NEW_STUDENT_ID;
            state.publicApp.provisioned_student_id = NEW_STUDENT_ID;
          }
        }
        return Response.json(body.decision === 'approved' ? NEW_STUDENT_ID : null, { status: 200 });
      }
      if (fn === 'scholario_assign_manual_student') {
        return new Response(null, { status: 204 });
      }
      if (fn === 'sch_live_teacher_check') {
        if (state.rejectTeacherLocked) {
          return Response.json(
            { code: 'P0001', message: 'Admin has already approved this submission score.' },
            { status: 400 }
          );
        }
        return Response.json(
          {
            student_id: body.target_student,
            teacher_score: body.checked_score,
            teacher_notes: body.notes,
            review_status: 'teacher_checked',
          },
          { status: 200 }
        );
      }
      if (fn === 'sch_live_manage') {
        if (body.operation === 'award' && state.rejectAwardUnapproved) {
          return Response.json(
            { code: 'P0001', message: 'Every submission must be reviewed and approved by admin before awarding the top 10.' },
            { status: 400 }
          );
        }
        if (body.operation === 'award') {
          return Response.json({ awarded: 10 }, { status: 200 });
        }
        return Response.json({ ok: true, score: body.args?.score ?? 88 }, { status: 200 });
      }
      return Response.json(null, { status: 200 });
    }

    if (url.pathname === '/rest/v1/profiles') {
      const idFilter = url.searchParams.get('id');
      if (idFilter?.startsWith('in.(')) {
        const list = [
          { id: STUDENT_ID, full_name: 'Ayesha Student' },
          { id: TEACHER_ID, full_name: 'Prof. Tariq' },
        ];
        return Response.json(list, { status: 200 });
      }
      if (idFilter === `eq.${STUDENT_ID}`) {
        const studentRow = { id: STUDENT_ID, role: 'student', full_name: 'Ayesha Student' };
        return Response.json(accept.includes('vnd.pgrst.object') ? studentRow : [studentRow], { status: 200 });
      }
      const role = state.actorRole || 'admin';
      const row = {
        id: state.actorId || ADMIN_ID,
        role,
        full_name: role === 'teacher' ? 'Prof. Tariq' : 'Admin User',
      };
      return Response.json(accept.includes('vnd.pgrst.object') ? row : [row], { status: 200 });
    }

    if (url.pathname === '/rest/v1/roster') {
      const emailParam = url.searchParams.get('email');
      if (emailParam && emailParam.includes('ilike') && !emailParam.includes('scholario.me') && !state.hasAccount) {
        return Response.json(accept.includes('vnd.pgrst.object') ? null : [], { status: 200 });
      }
      const role = state.actorRole || 'admin';
      const row = {
        id: 'r1',
        role,
        suspended: Boolean(state.actorSuspended),
        profile_id: state.actorId || (role === 'teacher' ? TEACHER_ID : ADMIN_ID),
      };
      return Response.json(accept.includes('vnd.pgrst.object') ? row : [row], { status: 200 });
    }

    if (url.pathname === '/rest/v1/classes') {
      const row = { id: CLASS_ID, board_id: 'fbise', grade: '11' };
      return Response.json(accept.includes('vnd.pgrst.object') ? row : [row], { status: 200 });
    }

    if (url.pathname === '/rest/v1/sch_intake_tracks') {
      const row = {
        class_id: CLASS_ID,
        board: 'fbise',
        grade: '11',
        stream_key: 'pre-medical',
        label: 'Pre-Medical',
      };
      return Response.json(accept.includes('vnd.pgrst.object') ? row : [row], { status: 200 });
    }

    if (url.pathname === '/rest/v1/sch_live_stream_catalog') {
      const row = {
        grade: '11',
        stream_key: 'pre-medical',
        label: 'Pre-Medical',
      };
      return Response.json([row], { status: 200 });
    }

    if (url.pathname === '/rest/v1/class_offerings') {
      return Response.json(
        [{ id: OFFERING_ID, class_id: CLASS_ID, stream_id: null, subject: { name: 'Biology' } }],
        { status: 200 }
      );
    }

    if (url.pathname === '/rest/v1/sch_public_applications') {
      if (method === 'PATCH') {
        state.publicApp = { ...(state.publicApp || {}), ...body };
        return Response.json(state.publicApp, { status: 200 });
      }
      return Response.json(
        accept.includes('vnd.pgrst.object') ? state.publicApp || null : state.publicApp ? [state.publicApp] : [],
        { status: 200 }
      );
    }

    if (url.pathname === '/rest/v1/sch_live_papers') {
      const paper = {
        grade: '11',
        stream_key: 'pre-medical',
        title: 'Grade 11 Pre-Medical Scholarship Test',
        questions: ['Explain osmosis.', 'Define mitosis.'],
        seconds_per_question: 120,
        opens: new Date(Date.now() - 3600_000).toISOString(),
        closes: state.paperCloses || new Date(Date.now() - 60_000).toISOString(),
      };
      return Response.json(accept.includes('vnd.pgrst.object') ? paper : [paper], { status: 200 });
    }

    if (url.pathname === '/rest/v1/sch_live_attempts') {
      const headPrefer = new Headers(init?.headers).get('Prefer') || '';
      if (headPrefer.includes('count=exact') && method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'Content-Range': `0-0/${state.unapprovedCount ?? 0}` },
        });
      }
      const row = state.attemptRow || {
        student_id: STUDENT_ID,
        started_at: new Date(Date.now() - 1800_000).toISOString(),
        finished_at: new Date(Date.now() - 1200_000).toISOString(),
        reason: 'student',
        score: null,
        winner: Boolean(state.winner),
        teacher_score: 88,
        teacher_notes: 'Clear diagram and strong biology definitions.',
        teacher_checked_by: TEACHER_ID,
        teacher_checked_at: new Date().toISOString(),
        review_status: 'teacher_checked',
        admin_review_note: null,
        answers: { '1': 'Osmosis moves water across semi-permeable membranes.', '2': 'Mitosis produces two identical cells.' },
      };
      const rangeHeader = `0-0/${state.unapprovedCount ?? 1}`;
      return Response.json(accept.includes('vnd.pgrst.object') ? row : [row], {
        status: 200,
        headers: { 'Content-Range': rangeHeader },
      });
    }

    if (url.pathname === '/rest/v1/sch_live_state') {
      return Response.json({ awarded_at: null }, { status: 200 });
    }

    if (url.pathname === '/rest/v1/fee_statuses') {
      return Response.json({ status: 'unpaid' }, { status: 200 });
    }

    if (url.pathname === '/rest/v1/student_section_grants') {
      if (method === 'POST') return Response.json(body || {}, { status: 201 });
      return Response.json(accept.includes('vnd.pgrst.object') ? { sections: [] } : [], { status: 200 });
    }

    return Response.json([], { status: 200 });
  });

  return { emailsSent, createUserCalls, updateUserCalls, rpcCalls };
}

test('unified public intake rejects existing account, sends verify email, confirms to applicant + admin, and approves once with temp password retry safety', async (t) => {
  // 1. Existing registered account rejected
  const existingSpy = setupWorkflowFetch(t, { hasAccount: true });
  const existingRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'apply',
        name: 'Already Registered',
        email: 'registered@example.invalid',
        motivation: 'I would like to compete in the scholarship exam this season.',
        accept: true,
        classId: CLASS_ID,
        stream: 'pre-medical',
      }),
    }),
    baseEnv,
    false
  );
  assert.equal(existingRes.status, 409);
  assert.equal(
    ((await existingRes.json()) as any).error,
    'This email is already registered. Please log in and apply from your dashboard.'
  );
  assert.equal(existingSpy.emailsSent.length, 0);

  // 2. Duplicate pending public application rejected
  const dupSpy = setupWorkflowFetch(t, {
    hasAccount: false,
    publicApp: { id: INTAKE_ID, status: 'pending' },
  });
  const dupRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'apply',
        name: 'Repeat Applicant',
        email: 'repeat@example.invalid',
        motivation: 'Submitting again while my application is already pending.',
        accept: true,
        classId: CLASS_ID,
        stream: 'pre-medical',
      }),
    }),
    baseEnv,
    false
  );
  assert.equal(dupRes.status, 409);
  assert.equal(dupSpy.emailsSent.length, 0);

  // 3. Apply -> Verify -> Admin Approve with Resend glitch -> Retry without duplicate account
  const state: WorkflowMockState = {
    actorId: ADMIN_ID,
    actorRole: 'admin',
    hasAccount: false,
    publicApp: null,
  };
  const spy = setupWorkflowFetch(t, state);

  const applyRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: JSON.stringify({
        action: 'apply',
        name: 'Hina Fatima',
        email: 'hina@example.invalid',
        motivation: 'Preparing for medical board exams and seeking scholarship support.',
        accept: true,
        classId: CLASS_ID,
        stream: 'pre-medical',
      }),
    }),
    baseEnv,
    false
  );
  assert.equal(applyRes.status, 200);
  assert.equal(spy.emailsSent.length, 1);
  assert.match(spy.emailsSent[0].text, /\/scholarship\/apply#/);

  const token = signIntakeValue('verify', INTAKE_ID);
  const verifyRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify', id: INTAKE_ID, token }),
    }),
    baseEnv,
    false
  );
  assert.equal(verifyRes.status, 200);
  assert.equal(spy.emailsSent.length, 4);
  assert.equal(spy.emailsSent[1].subject, 'Application received — Scholario Scholarship Test');
  assert.deepEqual(spy.emailsSent[2].to, ['shsvirtualadmin@gmail.com']);
  assert.deepEqual(spy.emailsSent[3].to, ['owner@scholario.me']);

  // Simulate transient Resend failure during first approval
  state.resendFailsOnce = true;
  const approveFailRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/admin/scholarship-intake', {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: INTAKE_ID, decision: 'approved' }),
    }),
    baseEnv,
    true
  );
  assert.equal(approveFailRes.status, 200);
  const failBody = (await approveFailRes.json()) as any;
  assert.equal(failBody.emailAccepted, false);
  assert.equal(spy.createUserCalls.length, 1);
  assert.equal(spy.createUserCalls[0].app_metadata.scholario_must_change_password, true);

  // Admin retries approval email: must rotate password & resend WITHOUT creating a second user
  const approveRetryRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/admin/scholarship-intake', {
      method: 'POST',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: INTAKE_ID, decision: 'approved' }),
    }),
    baseEnv,
    true
  );
  assert.equal(approveRetryRes.status, 200);
  const retryBody = (await approveRetryRes.json()) as any;
  assert.equal(retryBody.emailAccepted, true);
  assert.equal(spy.createUserCalls.length, 1);
  assert.equal(spy.updateUserCalls.length, 1);
  const studentApprovalEmails = spy.emailsSent.filter((e) => e.to.includes('hina@example.invalid'));
  assert.equal(studentApprovalEmails.length, 3); // confirmation link + receipt + retry approval
  const lastStudentEmail = studentApprovalEmails[studentApprovalEmails.length - 1];
  assert.match(lastStudentEmail.text, /Temporary Password:/);
  assert.match(lastStudentEmail.text, /https:\/\/scholario\.me\/login/);
  assert.match(lastStudentEmail.text, /Scheduled Exam Window \(Pakistan Time\)/);
});

test('teacher checking endpoint enforces teacher role, closed window, checking-only permissions, and admin lock', async (t) => {
  // 1. Non-teacher blocked (403)
  setupWorkflowFetch(t, { actorId: STUDENT_ID, actorRole: 'student' });
  const studentBlocked = await handleTeacherScholarshipExam(
    new Request('https://scholario.me/api/teacher/scholarship-exam?grade=11&stream=pre-medical', {
      headers: { Authorization: 'Bearer student-jwt' },
    }),
    baseEnv
  );
  assert.equal(studentBlocked.status, 403);

  // 2. Teacher cannot view answers before scheduled exam close
  setupWorkflowFetch(t, {
    actorId: TEACHER_ID,
    actorRole: 'teacher',
    paperCloses: new Date(Date.now() + 3600_000).toISOString(),
  });
  const earlyRead = await handleTeacherScholarshipExam(
    new Request(`https://scholario.me/api/teacher/scholarship-exam?grade=11&stream=pre-medical&student=${STUDENT_ID}`, {
      headers: { Authorization: 'Bearer teacher-jwt' },
    }),
    baseEnv
  );
  assert.equal(earlyRead.status, 403);

  // 3. Teacher cannot perform admin actions (score officially / award / publish) -> 403
  setupWorkflowFetch(t, { actorId: TEACHER_ID, actorRole: 'teacher' });
  const teacherAwardAttempt = await handleTeacherScholarshipExam(
    new Request('https://scholario.me/api/teacher/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer teacher-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'award' }),
    }),
    baseEnv
  );
  assert.equal(teacherAwardAttempt.status, 403);

  // 4. Teacher can read answers and submit checking score + remarks once closed
  const spy = setupWorkflowFetch(t, { actorId: TEACHER_ID, actorRole: 'teacher' });
  const checkRes = await handleTeacherScholarshipExam(
    new Request('https://scholario.me/api/teacher/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer teacher-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'check',
        student: STUDENT_ID,
        score: 91,
        notes: 'Accurate steps and clear explanations.',
      }),
    }),
    baseEnv
  );
  assert.equal(checkRes.status, 200);
  const rpcCall = spy.rpcCalls.find((c) => c.fn === 'sch_live_teacher_check');
  assert.ok(rpcCall);
  assert.equal(rpcCall.body.checked_score, 91);
  assert.equal(rpcCall.body.teacher_id, TEACHER_ID);

  // 5. Locked once admin approves -> 409 conflict surfaced cleanly
  setupWorkflowFetch(t, { actorId: TEACHER_ID, actorRole: 'teacher', rejectTeacherLocked: true });
  const lockedRes = await handleTeacherScholarshipExam(
    new Request('https://scholario.me/api/teacher/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer teacher-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check', student: STUDENT_ID, score: 92, notes: 'Updated' }),
    }),
    baseEnv
  );
  assert.equal(lockedRes.status, 409);
});

test('admin review approves teacher score, blocks top-10 award until all approved, and unlocks Testing Center only for winners', async (t) => {
  // 1. Admin list returns teacher_score, teacher_name, and unapprovedCount
  setupWorkflowFetch(t, { actorId: ADMIN_ID, actorRole: 'admin', unapprovedCount: 1 });
  const listRes = await handleStudentSections(
    new Request('https://scholario.me/api/admin/scholarship-exam?grade=11&stream=pre-medical', {
      headers: { Authorization: 'Bearer admin-jwt' },
    }),
    baseEnv
  );
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as any;
  assert.equal(listBody.unapprovedCount, 1);
  assert.equal(listBody.entries[0].teacher_score, 88);
  assert.equal(listBody.entries[0].teacher_name, 'Prof. Tariq');
  assert.equal(listBody.entries[0].review_status, 'teacher_checked');

  // 2. Award fails with 409 while unapproved submissions remain
  setupWorkflowFetch(t, { actorId: ADMIN_ID, actorRole: 'admin', rejectAwardUnapproved: true });
  const blockedAward = await handleStudentSections(
    new Request('https://scholario.me/api/admin/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'award' }),
    }),
    baseEnv
  );
  assert.equal(blockedAward.status, 409);

  // 3. Admin approves teacher score, then finalizes top-10 award
  const approveSpy = setupWorkflowFetch(t, { actorId: ADMIN_ID, actorRole: 'admin', rejectAwardUnapproved: false });
  const approveScoreRes = await handleStudentSections(
    new Request('https://scholario.me/api/admin/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'score',
        student: STUDENT_ID,
        approveTeacher: true,
        note: 'Verified against rubric.',
      }),
    }),
    baseEnv
  );
  assert.equal(approveScoreRes.status, 200);
  assert.ok(approveSpy.rpcCalls.some((c) => c.fn === 'sch_live_manage' && c.body.operation === 'score'));

  const awardRes = await handleStudentSections(
    new Request('https://scholario.me/api/admin/scholarship-exam?grade=11&stream=pre-medical', {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'award' }),
    }),
    baseEnv
  );
  assert.equal(awardRes.status, 200);
  assert.equal(((await awardRes.json()) as any).awarded, 10);

  // 4. Student section grants: non-winner cannot be granted 'tests', winner gets Testing Center only
  setupWorkflowFetch(t, { actorId: ADMIN_ID, actorRole: 'admin', winner: false });
  const nonWinnerRes = await handleStudentSections(
    new Request(`https://scholario.me/api/admin/student-sections?student=${STUDENT_ID}`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sections: ['tests'] }),
    }),
    baseEnv
  );
  assert.equal(nonWinnerRes.status, 409);

  setupWorkflowFetch(t, { actorId: ADMIN_ID, actorRole: 'admin', winner: true });
  const winnerRes = await handleStudentSections(
    new Request(`https://scholario.me/api/admin/student-sections?student=${STUDENT_ID}`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sections: ['tests'] }),
    }),
    baseEnv
  );
  assert.equal(winnerRes.status, 200);

  // Route guard verification for top-10 winner vs unpaid student
  assert.equal(canOpenStudentPath('/student/tests', false, ['tests']), true);
  assert.equal(canOpenStudentPath('/student/scholarship-test', false, []), true);
  assert.equal(canOpenStudentPath('/student/notes', false, ['tests']), false);
  assert.equal(canOpenStudentPath('/student/store', false, []), true);
  assert.equal(unpaidStudentHome(['tests']), '/student/tests?tab=timed');
});

test('public intake validates RESEND_API_KEY, RESEND_FROM (@scholario.me), and SCHOLARIO_PROVISIONING_PASSWORD_KEY cleanly', async (t) => {
  const spy = setupWorkflowFetch(t, { hasAccount: false, publicApp: null });

  const applyPayload = JSON.stringify({
    action: 'apply',
    name: 'Test Applicant',
    email: 'applicant@example.invalid',
    motivation: 'Preparing for board exams and applying for the merit scholarship.',
    accept: true,
    classId: CLASS_ID,
    stream: 'pre-medical',
  });

  // 1. Missing RESEND_API_KEY -> 503 Application email is temporarily unavailable.
  const noKeyRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: applyPayload,
    }),
    { ...baseEnv, RESEND_API_KEY: '' },
    false
  );
  assert.equal(noKeyRes.status, 503);
  assert.equal(((await noKeyRes.json()) as any).error, 'Application email is temporarily unavailable.');

  // 2. Non-@scholario.me RESEND_FROM -> 503 before touching DB or Resend
  const badFromRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: applyPayload,
    }),
    { ...baseEnv, RESEND_FROM: 'Scholario <no-reply@gmail.com>' },
    false
  );
  assert.equal(badFromRes.status, 503);
  assert.equal(((await badFromRes.json()) as any).error, 'Application email is temporarily unavailable.');
  assert.equal(spy.emailsSent.length, 0);

  // 3. Missing SCHOLARIO_PROVISIONING_PASSWORD_KEY on verify -> 503 verification config error
  const noSignKeyRes = await handleScholarshipIntake(
    new Request('https://scholario.me/api/scholarship/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify', id: INTAKE_ID, token: 'a'.repeat(64) }),
    }),
    { ...baseEnv, SCHOLARIO_PROVISIONING_PASSWORD_KEY: '' },
    false
  );
  assert.equal(noSignKeyRes.status, 503);
  assert.equal(((await noSignKeyRes.json()) as any).error, 'Application verification is not configured on the server.');
});

