import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import {
  checkScholarshipTestAccess,
  handleApproveScholarship,
  handlePublicScholarshipApply,
  handlePublicScholarshipConfirm,
  handleScholarshipTestsGet,
  handleStudentScholarshipApply,
  type ScholarshipEnv,
} from '../functions/_lib/scholarshipHandlers';

const SUPABASE_URL = 'https://fixture.supabase.co';
const ADMIN_ID = '61b575eb-c130-436b-8786-ab9a9b60a502';
const STUDENT_ID = '40ec2422-5476-45ae-bd35-01af2a2a51da';
const NEW_STUDENT_ID = '88ec2422-5476-45ae-bd35-01af2a2a51dc';
const APP_ID = '11111111-2222-4333-8444-555555555555';
const CLASS_ID = '22222222-2222-4333-8444-555555555555';
const STREAM_ID = '33333333-2222-4333-8444-555555555555';
const OFFERING_ID = '44444444-2222-4333-8444-555555555555';
const TEST_UNLOCKED_ID = '55555555-2222-4333-8444-555555555555';
const TEST_LOCKED_ID = '66666666-2222-4333-8444-555555555555';
const PASSWORD_KEY = randomBytes(32).toString('base64');

const baseEnv: ScholarshipEnv = {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-fixture',
  SCHOLARIO_PROVISIONING_PASSWORD_KEY: PASSWORD_KEY,
  RESEND_API_KEY: 'resend-fixture-key',
  RESEND_FROM: 'Scholario <no-reply@scholario.me>',
  SCHOLARSHIP_ADMIN_EMAIL: 'shsvirtualadmin@gmail.com',
};

interface MockState {
  accountExists?: boolean;
  duplicatePending?: boolean;
  appRow?: Record<string, any> | null;
  feeRow?: Record<string, any> | null;
  resendFailsOnce?: boolean;
  userRole?: string;
  studentApps?: Record<string, any>[];
  scholarshipTests?: Record<string, any>[];
  singleTestRow?: Record<string, any> | null;
  authUserId?: string;
  authUserEmail?: string;
}

function setupMockFetch(t: TestContext, state: MockState) {
  const emailsSent: Array<{ to: string[]; subject: string; html: string; text: string }> = [];
  const createUserCalls: Array<Record<string, any>> = [];
  const updateUserCalls: Array<Record<string, any>> = [];
  const rpcCalls: Array<{ fn: string; body: Record<string, any> }> = [];
  const insertedApps: Array<Record<string, any>> = [];
  const updatedApps: Array<Record<string, any>> = [];
  let resendAttempts = 0;

  t.mock.method(globalThis, 'fetch', async (arg: string | URL | Request, init?: RequestInit) => {
    const rawUrl = arg instanceof Request ? arg.url : String(arg);
    const url = new URL(rawUrl);
    const method = (init?.method || (arg instanceof Request ? arg.method : 'GET')).toUpperCase();
    const rawBody = init?.body ? String(init.body) : '';
    const body = rawBody ? JSON.parse(rawBody) : undefined;

    if (url.origin === 'https://api.resend.com' && url.pathname === '/emails') {
      resendAttempts += 1;
      if (state.resendFailsOnce && resendAttempts === 1) {
        return Response.json({ message: 'Transient Resend outage' }, { status: 500 });
      }
      emailsSent.push({
        to: body.to,
        subject: body.subject,
        html: body.html,
        text: body.text,
      });
      return Response.json({ id: randomUUID() }, { status: 200 });
    }

    assert.equal(url.origin, SUPABASE_URL);

    // Supabase Auth getUser (from auth.getUser(token))
    if (url.pathname === '/auth/v1/user') {
      return Response.json(
        {
          id: state.authUserId || ADMIN_ID,
          email: state.authUserEmail || 'admin@scholario.me',
          app_metadata: {},
          user_metadata: {},
        },
        { status: 200 }
      );
    }

    // Supabase Auth admin createUser
    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      createUserCalls.push(body);
      return Response.json({ user: { id: NEW_STUDENT_ID, email: body.email } }, { status: 200 });
    }

    // Supabase Auth admin getUserById / updateUserById
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      if (method === 'GET') {
        return Response.json(
          {
            user: {
              id: NEW_STUDENT_ID,
              email: state.appRow?.applicant_email || 'applicant@example.invalid',
              app_metadata: { scholario_must_change_password: true },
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

    // RPC calls
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.slice('/rest/v1/rpc/'.length);
      rpcCalls.push({ fn, body });

      if (fn === 'scholario_find_user_id_by_email') {
        return Response.json(state.accountExists ? NEW_STUDENT_ID : null, { status: 200 });
      }
      if (fn === 'scholario_email_has_account' || fn === 'scholario_auth_account_exists') {
        return Response.json(Boolean(state.accountExists), { status: 200 });
      }
      if (fn === 'scholario_assign_manual_student') {
        return new Response(null, { status: 204 });
      }
      return Response.json(null, { status: 200 });
    }

    // REST tables
    if (url.pathname === '/rest/v1/profiles') {
      const role = state.userRole || 'admin';
      const accept = new Headers(init?.headers).get('Accept') || '';
      const obj = {
        id: state.authUserId || ADMIN_ID,
        role,
        board_id: 'fbise',
        class_id: CLASS_ID,
        stream: 'Pre-Medical',
        class: { grade: '11' },
      };
      return Response.json(accept.includes('vnd.pgrst.object') ? obj : [obj], { status: 200 });
    }

    if (url.pathname === '/rest/v1/roster') {
      const accept = new Headers(init?.headers).get('Accept') || '';
      const row = state.accountExists ? { id: '123', profile_id: NEW_STUDENT_ID, email: 'existing@example.invalid' } : null;
      return Response.json(accept.includes('vnd.pgrst.object') ? row : row ? [row] : [], { status: 200 });
    }

    if (url.pathname === '/rest/v1/classes') {
      return Response.json([{ id: CLASS_ID, board_id: 'fbise', grade: '11' }], { status: 200 });
    }

    if (url.pathname === '/rest/v1/streams') {
      return Response.json([{ id: STREAM_ID, class_id: CLASS_ID, name: 'Pre-Medical' }], { status: 200 });
    }

    if (url.pathname === '/rest/v1/class_offerings') {
      return Response.json(
        [{ id: OFFERING_ID, class_id: CLASS_ID, stream_id: STREAM_ID, subject: { name: 'Biology' } }],
        { status: 200 }
      );
    }

    if (url.pathname === '/rest/v1/fee_configs') {
      return Response.json([{ amount: 3000 }], { status: 200 });
    }

    if (url.pathname === '/rest/v1/fee_statuses') {
      const accept = new Headers(init?.headers).get('Accept') || '';
      if (method === 'GET') {
        return Response.json(accept.includes('vnd.pgrst.object') ? state.feeRow || null : state.feeRow ? [state.feeRow] : [], { status: 200 });
      }
      return Response.json(body || {}, { status: 200 });
    }

    if (url.pathname === '/rest/v1/scholarship_applications') {
      const accept = new Headers(init?.headers).get('Accept') || '';
      if (method === 'GET') {
        if (state.studentApps) {
          const statusParam = url.searchParams.get('status');
          const filtered = statusParam?.startsWith('eq.')
            ? state.studentApps.filter((a) => a.status === statusParam.slice(3))
            : state.studentApps;
          return Response.json(
            accept.includes('vnd.pgrst.object') ? filtered[0] || null : filtered,
            { status: 200 }
          );
        }
        // Duplicate pending check uses .limit(1) without .single()
        if (url.searchParams.get('email_confirmed') === 'eq.true') {
          return Response.json(state.duplicatePending ? [{ id: APP_ID, status: 'pending', email_confirmed: true }] : [], { status: 200 });
        }
        return Response.json(
          accept.includes('vnd.pgrst.object') ? state.appRow || null : state.appRow ? [state.appRow] : [],
          { status: 200 }
        );
      }
      if (method === 'POST') {
        const created = { id: APP_ID, ...body };
        insertedApps.push(created);
        state.appRow = created;
        return Response.json(accept.includes('vnd.pgrst.object') ? created : [created], { status: 201 });
      }
      if (method === 'PATCH') {
        updatedApps.push(body);
        state.appRow = { ...(state.appRow || { id: APP_ID }), ...body };
        return Response.json(
          accept.includes('vnd.pgrst.object') ? state.appRow : [state.appRow],
          { status: 200 }
        );
      }
      if (method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
    }

    if (url.pathname === '/rest/v1/tests') {
      const accept = new Headers(init?.headers).get('Accept') || '';
      const idParam = url.searchParams.get('id');
      const allTests = state.scholarshipTests || [];
      if (idParam?.startsWith('eq.')) {
        const targetId = idParam.slice(3);
        const matched =
          (state.singleTestRow && state.singleTestRow.id === targetId ? state.singleTestRow : null) ||
          allTests.find((row) => row.id === targetId) ||
          null;
        return Response.json(
          accept.includes('vnd.pgrst.object') ? matched : matched ? [matched] : [],
          { status: 200 }
        );
      }
      if (accept.includes('vnd.pgrst.object')) {
        return Response.json(state.singleTestRow || null, { status: 200 });
      }
      return Response.json(allTests, { status: 200 });
    }

    if (url.pathname === '/rest/v1/fee_audit_trail' || url.pathname === '/rest/v1/notifications') {
      return Response.json({}, { status: 201 });
    }

    return Response.json([], { status: 200 });
  });

  return { emailsSent, createUserCalls, updateUserCalls, rpcCalls, insertedApps, updatedApps };
}

test('public apply rejects email already belonging to an account without sending confirmation email', async (t) => {
  const spy = setupMockFetch(t, { accountExists: true });
  const req = new Request('https://scholario.me/api/scholarships/public-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      applicant_name: 'Registered Student',
      applicant_email: 'existing@example.invalid',
      board: 'fbise',
      class_grade: '11',
      stream: 'Pre-Medical',
      claimed_marks_percentage: 91,
    }),
  });

  const res = await handlePublicScholarshipApply(req, baseEnv);
  assert.equal(res.status, 409);
  const data: any = await res.json();
  assert.equal(data.error, 'This email is already registered. Please log in and apply from your dashboard.');
  assert.equal(spy.emailsSent.length, 0);
});

test('public apply blocks duplicate confirmed pending applications for the same email', async (t) => {
  const spy = setupMockFetch(t, { accountExists: false, duplicatePending: true });
  const req = new Request('https://scholario.me/api/scholarships/public-apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      applicant_name: 'Repeat Applicant',
      applicant_email: 'pending@example.invalid',
      board: 'fbise',
      class_grade: '11',
      stream: 'Pre-Medical',
      claimed_marks_percentage: 86,
    }),
  });

  const res = await handlePublicScholarshipApply(req, baseEnv);
  assert.equal(res.status, 409);
  const data: any = await res.json();
  assert.match(String(data.error), /pending scholarship application already exists/i);
  assert.equal(spy.emailsSent.length, 0);
});

test('public confirm verifies token, marks confirmed, emails applicant receipt and shsvirtualadmin@gmail.com', async (t) => {
  const rawToken = 'abcdef1234567890abcdef1234567890';
  const tokenHash = createHash('sha256').update(rawToken).digest('hex');

  const spy = setupMockFetch(t, {
    accountExists: false,
    duplicatePending: false,
    appRow: {
      id: APP_ID,
      student_id: null,
      applicant_name: 'Ayesha Khan',
      applicant_email: 'ayesha@example.invalid',
      phone: '+92 3001234567',
      board: 'fbise',
      class_grade: '11',
      stream: 'Pre-Medical',
      claimed_marks_percentage: 92,
      status: 'pending',
      email_confirmed: false,
      confirmation_token_hash: tokenHash,
      confirmation_expires_at: new Date(Date.now() + 60_000).toISOString(),
    },
  });

  const req = new Request('https://scholario.me/api/scholarships/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: rawToken }),
  });

  const res = await handlePublicScholarshipConfirm(req, baseEnv);
  assert.equal(res.status, 200);
  const data: any = await res.json();
  assert.equal(data.ok, true);
  assert.equal(spy.emailsSent.length, 2);
  assert.deepEqual(spy.emailsSent[0].to, ['ayesha@example.invalid']);
  assert.match(spy.emailsSent[0].subject, /Application received/i);
  assert.deepEqual(spy.emailsSent[1].to, ['shsvirtualadmin@gmail.com']);
  assert.match(spy.emailsSent[1].text, /Pre-Medical/);
});

test('admin approval provisions student once, emails temp password, blocks double approval, and retries cleanly on email failure', async (t) => {
  const appState: MockState = {
    authUserId: ADMIN_ID,
    userRole: 'admin',
    accountExists: false,
    resendFailsOnce: true,
    appRow: {
      id: APP_ID,
      student_id: null,
      provisioned_student_id: null,
      applicant_name: 'Public Applicant',
      applicant_email: 'newapplicant@example.invalid',
      phone: '+92 3001112233',
      board: 'fbise',
      class_grade: '11',
      stream: 'Pre-Medical',
      claimed_marks_percentage: 93,
      status: 'pending',
      email_confirmed: true,
    },
  };

  const spy = setupMockFetch(t, appState);
  const makeApproveReq = () =>
    new Request(`https://scholario.me/api/scholarships/applications/${APP_ID}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        application_id: APP_ID,
        verified_marks_percentage: 93,
        discount_percentage: 60,
      }),
    });

  // First attempt: user created & provisioned, Resend fails -> 502 retryable, status stays pending
  const firstRes = await handleApproveScholarship(makeApproveReq(), baseEnv, APP_ID);
  assert.equal(firstRes.status, 502);
  const firstBody: any = await firstRes.json();
  assert.equal(firstBody.retryable, true);
  assert.equal(spy.createUserCalls.length, 1);
  assert.equal(spy.createUserCalls[0].app_metadata.scholario_must_change_password, true);
  assert.equal(typeof spy.createUserCalls[0].app_metadata.scholario_temporary_password_tag, 'string');
  assert.equal(appState.appRow?.provisioned_student_id, NEW_STUDENT_ID);
  assert.equal(appState.appRow?.status, 'pending');

  // Retry attempt: reuses provisioned_student_id, does NOT call createUser again, emails fresh temp password
  const retryRes = await handleApproveScholarship(makeApproveReq(), baseEnv, APP_ID);
  assert.equal(retryRes.status, 200);
  assert.equal(spy.createUserCalls.length, 1);
  assert.equal(spy.emailsSent.length, 1);
  assert.deepEqual(spy.emailsSent[0].to, ['newapplicant@example.invalid']);
  assert.match(spy.emailsSent[0].subject, /approved/i);
  assert.match(spy.emailsSent[0].text, /Temporary Password:/);
  assert.equal(appState.appRow?.status, 'verified');

  // Double approval must fail with 409 and zero new users/emails
  const doubleRes = await handleApproveScholarship(makeApproveReq(), baseEnv, APP_ID);
  assert.equal(doubleRes.status, 409);
  assert.equal(spy.createUserCalls.length, 1);
  assert.equal(spy.emailsSent.length, 1);
});

test('logged-in student apply and approve send receipt/admin/approval emails without creating an account', async (t) => {
  const state: MockState = {
    authUserId: STUDENT_ID,
    authUserEmail: 'enrolled@example.invalid',
    userRole: 'student',
    appRow: null,
  };
  const spy = setupMockFetch(t, state);

  const applyReq = new Request('https://scholario.me/api/scholarships/apply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer student-jwt',
    },
    body: JSON.stringify({
      applicant_name: 'Enrolled Student',
      applicant_email: 'enrolled@example.invalid',
      board: 'fbise',
      class_grade: '11',
      stream: 'Pre-Medical',
      claimed_marks_percentage: 85,
      proof_document_url: '/api/scholarships/document/proof.pdf',
    }),
  });

  const applyRes = await handleStudentScholarshipApply(applyReq, baseEnv);
  assert.equal(applyRes.status, 201);
  assert.equal(spy.emailsSent.length, 2);
  assert.match(spy.emailsSent[0].subject, /Application received/i);
  assert.deepEqual(spy.emailsSent[1].to, ['shsvirtualadmin@gmail.com']);

  // Now admin approves this existing student application
  state.authUserId = ADMIN_ID;
  state.userRole = 'admin';
  const approveRes = await handleApproveScholarship(
    new Request(`https://scholario.me/api/scholarships/applications/${APP_ID}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-jwt',
      },
      body: JSON.stringify({
        application_id: APP_ID,
        verified_marks_percentage: 85,
        discount_percentage: 40,
      }),
    }),
    baseEnv,
    APP_ID
  );

  assert.equal(approveRes.status, 200);
  assert.equal(spy.createUserCalls.length, 0);
  assert.equal(spy.emailsSent.length, 3);
  assert.doesNotMatch(spy.emailsSent[2].text, /Temporary Password:/);
  assert.match(spy.emailsSent[2].text, /approved/i);
});

test('PKT scheduled scholarship tests enforce approved status and unlock timestamp on the server', async (t) => {
  const pastIso = new Date(Date.now() - 10 * 60_000).toISOString();
  const futureIso = new Date(Date.now() + 60 * 60_000).toISOString();

  // 1. Unapproved student receives eligible: false and 403 on test view check
  setupMockFetch(t, {
    authUserId: STUDENT_ID,
    userRole: 'student',
    studentApps: [{ id: APP_ID, status: 'pending', board: 'fbise', class_grade: '11' }],
    scholarshipTests: [
      { id: TEST_UNLOCKED_ID, title: 'Unlocked Paper', board: 'fbise', grade: '11', is_scholarship_test: true, scheduled_at: pastIso, file_type: 'pdf' },
    ],
    singleTestRow: { id: TEST_UNLOCKED_ID, is_scholarship_test: true, scheduled_at: pastIso },
  });

  const pendingTestsRes = await handleScholarshipTestsGet(
    new Request('https://scholario.me/api/scholarships/tests', {
      headers: { Authorization: 'Bearer student-jwt' },
    }),
    baseEnv
  );
  assert.equal(pendingTestsRes.status, 200);
  const pendingPayload: any = await pendingTestsRes.json();
  assert.equal(pendingPayload.eligible, false);
  assert.equal(pendingPayload.tests.length, 0);

  const unapprovedAccess = await checkScholarshipTestAccess(baseEnv, STUDENT_ID, TEST_UNLOCKED_ID);
  assert.equal(unapprovedAccess.allowed, false);
  assert.equal(unapprovedAccess.status, 403);

  // 2. Approved student gets only unlocked test (future test hidden & 403 on direct access)
  setupMockFetch(t, {
    authUserId: STUDENT_ID,
    userRole: 'student',
    studentApps: [{ id: APP_ID, status: 'verified', applied_discount_percentage: 60, board: 'fbise', class_grade: '11' }],
    scholarshipTests: [
      { id: TEST_UNLOCKED_ID, title: 'Unlocked Paper', board: 'fbise', grade: '11', is_scholarship_test: true, scheduled_at: pastIso, file_type: 'pdf' },
      { id: TEST_LOCKED_ID, title: 'Future Paper', board: 'fbise', grade: '11', is_scholarship_test: true, scheduled_at: futureIso, file_type: 'pdf' },
    ],
    singleTestRow: { id: TEST_LOCKED_ID, is_scholarship_test: true, scheduled_at: futureIso },
  });

  const approvedTestsRes = await handleScholarshipTestsGet(
    new Request('https://scholario.me/api/scholarships/tests', {
      headers: { Authorization: 'Bearer student-jwt' },
    }),
    baseEnv
  );
  assert.equal(approvedTestsRes.status, 200);
  const approvedPayload: any = await approvedTestsRes.json();
  assert.equal(approvedPayload.eligible, true);
  assert.equal(approvedPayload.tests.length, 1);
  assert.equal(approvedPayload.tests[0].id, TEST_UNLOCKED_ID);
  assert.equal(approvedPayload.upcomingCount, 1);
  assert.match(String(approvedPayload.nextUnlockPkt), /PKT/);

  const lockedAccess = await checkScholarshipTestAccess(baseEnv, STUDENT_ID, TEST_LOCKED_ID);
  assert.equal(lockedAccess.allowed, false);
  assert.equal(lockedAccess.status, 403);
  assert.match(String(lockedAccess.error), /PKT/);
});
