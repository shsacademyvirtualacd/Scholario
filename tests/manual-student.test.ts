import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { handleManualStudent } from '../functions/api/admin/manual-student';

const owner = '61b575eb-c130-436b-8786-ab9a9b60a502';
const student = '40ec2422-5476-45ae-bd35-01af2a2a51da';
const email = 'sample@example.invalid';
const offering = '2ff0eea2-9295-4342-8f1f-e679398b2cdc';
const classId = '4372ec24-3a94-489c-90a8-328ca636406a';
const temp = randomUUID();
const fixtureBearer = ['Bearer', randomUUID()].join(' ');
const secret = randomBytes(32);
const env = {
  SCHOLARIO_PROVISIONING_SUPABASE_URL: 'https://fixture.supabase.co',
  SCHOLARIO_PROVISIONING_SERVICE_KEY: randomUUID(),
  SCHOLARIO_PROVISIONING_OWNER_IDS: owner,
  SCHOLARIO_PROVISIONING_PASSWORD_KEY: secret.toString('base64'),
};
const fixture = { email, fullName: 'Synthetic Student', offeringIds: [offering], password: temp, verifiedAddress: true };
function request(data?: unknown, init?: { auth?: string; origin?: string }) {
  return new Request('https://scholario.me/api/fixture', {
    ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }),
    headers: {
      Authorization: init?.auth ?? fixtureBearer,
      Origin: init?.origin ?? 'https://scholario.me',
      'Content-Type': 'application/json',
      'X-Supabase-Url': 'https://untrusted.example.invalid',
    },
  });
}
function mock(t: TestContext, settings: {
  id?: string; role?: string; rosterRole?: string; suspended?: boolean;
  duplicate?: boolean; unauthorized?: boolean; hasTemporaryPassword?: boolean; badCourse?: boolean; assignmentFails?: boolean;
} = {}) {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, 'fetch', async (arg: string | URL | Request, init?: RequestInit) => {
    const url = new URL(arg instanceof Request ? arg.url : String(arg));
    assert.equal(url.origin, env.SCHOLARIO_PROVISIONING_SUPABASE_URL);
    const method = init?.method || 'GET';
    calls.push({ path: url.pathname, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    switch (url.pathname) {
      case '/auth/v1/user':
        assert.equal(new Headers(init?.headers).get('Authorization'), fixtureBearer);
        if (settings.unauthorized) return Response.json({ code: 'bad_jwt', msg: 'Rejected' }, { status: 401 });
        return Response.json({ id: settings.id || owner, email,
          app_metadata: settings.hasTemporaryPassword ? {
            scholario_must_change_password: true,
            scholario_temporary_password_tag: createHmac('sha256', secret).update(JSON.stringify([email, temp])).digest('base64'),
          } : {}, user_metadata: { role: 'admin' } });
      case '/rest/v1/profiles':
        return Response.json({ role: settings.role || 'admin' });
      case '/rest/v1/roster':
        return Response.json(settings.rosterRole ? { role: settings.rosterRole, suspended: settings.suspended || false } : null);
      case '/rest/v1/class_offerings':
        return Response.json(settings.badCourse ? [] : [{ id: offering, class_id: classId, stream_id: null, subject: { name: 'Physics' }, class: { board_id: 'fbise' } }]);
      case '/rest/v1/rpc/scholario_assign_manual_student':
        return settings.assignmentFails ? Response.json({ code: 'P0001' }, { status: 400 }) : new Response(null, { status: 204 });
      case '/auth/v1/admin/users':
        if (settings.duplicate) return Response.json({ code: 'email_exists', msg: 'Already exists' }, { status: 422 });
        return Response.json({ id: student });
      case '/auth/v1/admin/users/' + student:
        return Response.json({ id: student });
      default: throw new Error('Unexpected synthetic request');
    }
  });
  return calls;
}

test('rejects missing binding, cross-origin request and missing Authorization without network', async t => {
  const calls = mock(t);
  assert.equal((await handleManualStudent(request(fixture), { ...env, SCHOLARIO_PROVISIONING_SUPABASE_URL: undefined }, 'create')).status, 503);
  assert.equal((await handleManualStudent(request(fixture, { origin: 'https://other.example.invalid' }), env, 'create')).status, 403);
  assert.equal((await handleManualStudent(request(fixture, { auth: '' }), env, 'create')).status, 401);
  assert.equal(calls.length, 0);
});
test('a bad token cannot create accounts', async t => {
  const calls = mock(t, { unauthorized: true });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 401);
  assert.deepEqual(calls.map(x => x.path), ['/auth/v1/user']);
});
test('user-editable admin metadata cannot grant owner rights', async t => {
  const calls = mock(t, { id: student });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 403);
  assert.deepEqual(calls.map(x => x.path), ['/auth/v1/user']);
});
test('allowlisted identity must still have server-verified administrator role', async t => {
  const calls = mock(t, { role: 'teacher' });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 403);
  assert.equal(calls.length, 2);
});
test('availability check is read-only', async t => {
  const calls = mock(t);
  assert.deepEqual(await (await handleManualStudent(request(), env, 'create')).json(), { enabled: true });
  assert.equal(calls.length, 2);
});
test('student email confirmation is mandatory', async t => {
  const calls = mock(t);
  assert.equal((await handleManualStudent(request({ ...fixture, verifiedAddress: false }), env, 'create')).status, 400);
  assert.equal(calls.length, 2);
});
test('privileged and suspended roster entries are rejected', async t => {
  const calls = mock(t, { rosterRole: 'teacher', suspended: true });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 409);
  assert.equal(calls.some(x => x.method === 'POST'), false);
});
test('duplicate address does not update or reset an existing account', async t => {
  const calls = mock(t, { duplicate: true });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 409);
  assert.equal(calls.some(x => x.method === 'PUT' || x.method === 'PATCH'), false);
});
test('creation stores only a server-owned marker and tag and does not echo the passphrase', async t => {
  const calls = mock(t);
  const r = await handleManualStudent(request({ ...fixture, role: 'admin' }), env, 'create');
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { ok: true });
  const created = calls.find(c => c.path === '/auth/v1/admin/users')?.body;
  assert.equal(created?.email_confirm, false);
  assert.notEqual(created?.password, temp);
  assert.deepEqual(calls.at(-2)?.body?.p_offering_ids, [offering]);
  assert.deepEqual(calls.at(-1)?.body, { password: temp, email_confirm: true });
  assert.deepEqual(created?.user_metadata, { full_name: 'Synthetic Student' });
  assert.equal((created?.app_metadata as Record<string, unknown>).scholario_must_change_password, true);
  assert.equal(JSON.stringify(created?.app_metadata).includes(temp), false);
});
test('temporary password cannot be reused; rotation modifies only current signed-in account', async t => {
  const calls = mock(t, { id: student, hasTemporaryPassword: true });
  assert.equal((await handleManualStudent(request({ password: temp }), env, 'rotate')).status, 400);
  assert.equal((await handleManualStudent(request({ password: randomUUID(), userId: owner }), env, 'rotate')).status, 200);
  const last = calls.at(-1);
  assert.equal(last?.path, '/auth/v1/admin/users/' + student);
  assert.deepEqual(last?.body?.app_metadata, { scholario_must_change_password: false, scholario_temporary_password_tag: null });
});

test('forged course identifiers and failed assignments never activate a password', async t => {
  const calls = mock(t, { badCourse: true });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 400);
  assert.equal(calls.some(c => c.path.startsWith('/auth/v1/admin/users')), false);
  t.mock.restoreAll();
  const failed = mock(t, { assignmentFails: true });
  assert.equal((await handleManualStudent(request(fixture), env, 'create')).status, 503);
  assert.equal(failed.some(c => c.method === 'PUT'), false);
});

test('new and rotated passwords accept eight characters without a character-mix requirement', async t => {
  for (const password of ['abcdefgh', '12345678', 'a12b34c5', '!@#$%^&*']) {
    const calls = mock(t);
    assert.equal((await handleManualStudent(request({ ...fixture, password }), env, 'create')).status, 201);
    assert.equal(calls.at(-1)?.body?.password, password);
    t.mock.restoreAll();
    const rotated = mock(t, { id: student, hasTemporaryPassword: true });
    assert.equal((await handleManualStudent(request({ password }), env, 'rotate')).status, 200);
    assert.equal(rotated.at(-1)?.body?.password, password);
    t.mock.restoreAll();
  }
  const calls = mock(t, { id: student, hasTemporaryPassword: true });
  assert.equal((await handleManualStudent(request({ password: 'abcdefg' }), env, 'rotate')).status, 400);
  assert.equal(calls.some(c => c.method === 'PUT'), false);
  t.mock.restoreAll();
  const created = mock(t);
  assert.equal((await handleManualStudent(request({ ...fixture, password: 'abcdefg' }), env, 'create')).status, 400);
  assert.equal(created.some(c => c.path.startsWith('/auth/v1/admin/users')), false);
});
