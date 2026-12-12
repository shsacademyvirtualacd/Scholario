import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { handleAuthEmail } from '../functions/api/auth-email.ts';

const secret = Buffer.from('local-fixture-only-not-a-production-key').toString('base64');
const testEnv = {
  SEND_EMAIL_HOOK_SECRET: 'v1,whsec_' + secret,
  RESEND_API_KEY: 'fixture-key',
  RESEND_FROM: 'Scholario <no-reply@scholario.me>',
  SUPABASE_URL: 'https://example.supabase.co',
};
const id = 'ff8bb89d-2e86-4f31-80b6-c1890d93f3b5';
const hash = 'synthetic-token-hash-fixture';
const hook = 'https://scholario.me/api/auth-email';

const event = (action = 'signup') => ({
  user: { email: 'test@example.invalid', new_email: 'new@example.invalid', user_metadata: { full_name: '<Fake Student>' } },
  email_data: { email_action_type: action, token: '012345', token_hash: hash, token_new: '', token_hash_new: '', redirect_to: 'https://example.invalid/', site_url: 'https://example.invalid/' },
});
function request(body: string, { ts = String(Math.floor(Date.now() / 1000)), version = 'v1', messageId = 'test-hook-1', key = secret } = {}) {
  const mac = createHmac('sha256', Buffer.from(key, 'base64')).update(`${messageId}.${ts}.${body}`).digest('base64');
  return new Request(hook, { method: 'POST', headers: {
    'webhook-id': messageId, 'webhook-timestamp': ts, 'webhook-signature': `${version},${mac}`,
  }, body });
}
const ok = () => Response.json({ id });
function mockProvider(t: TestContext, respond: () => Response = ok) {
  const calls: { payload: Record<string, unknown>; key: string | null }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(input, 'https://api.resend.com/emails');
    assert.equal(init.method, 'POST');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fixture-key');
    calls.push({ payload: JSON.parse(String(init.body)), key: new Headers(init.headers).get('Idempotency-Key') });
    return respond();
  });
  return calls;
}
test('method routing never invokes the email provider', async t => {
  const calls = mockProvider(t);
  const response = await handleAuthEmail(new Request(hook), testEnv);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Allow'), 'POST');
  assert.equal(calls.length, 0);
});
test('Supabase signed signup is accepted only with provider id; fragments stay on production', async t => {
  const calls = mockProvider(t);
  const response = await handleAuthEmail(request(JSON.stringify(event())), testEnv);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});
  assert.equal(calls.length, 1);
  const payload = calls[0].payload;
  assert.deepEqual(payload.to, ['test@example.invalid']);
  assert.match(String(payload.text), /https:\/\/scholario\.me\/auth\/confirm#token_hash=.*&type=signup/);
  assert.match(String(payload.text), /One-time email verification code: 012345/);
  assert.match(String(payload.html), /One-time email verification code/);
  assert.doesNotMatch(String(payload.text), /One-time reset code:/);
  assert.match(String(payload.html), /&lt;Fake Student&gt;/);
  assert.doesNotMatch(String(payload.html), /<Fake Student>/);
  assert.equal(payload.from, testEnv.RESEND_FROM);
});
test('recovery goes to reset-password with its own type, no external redirect', async t => {
  const calls = mockProvider(t);
  assert.equal((await handleAuthEmail(request(JSON.stringify(event('recovery'))), testEnv)).status, 200);
  assert.match(String(calls[0].payload.text), /https:\/\/scholario\.me\/reset-password#token_hash=.*&type=recovery/);
  assert.match(String(calls[0].payload.text), /One-time reset code: 012345/);
  assert.match(String(calls[0].payload.html), /One-time reset code/);
});
test('retries stay idempotent, a freshly issued resend uses a different key', async t => {
  const calls = mockProvider(t);
  const original = event();
  const regenerated = event();
  regenerated.email_data.token_hash += '-regenerated';
  for (const [pos, value] of [original, original, regenerated].entries()) {
    assert.equal((await handleAuthEmail(request(JSON.stringify(value), { messageId: `test-hook-${pos}` }), testEnv)).status, 200);
  }
  assert.equal(calls[0].key, calls[1].key);
  assert.notEqual(calls[0].key, calls[2].key);
});
test('fails shut on missing or malformed secrets, wrong signature, version and timestamp', async t => {
  const calls = mockProvider(t);
  const body = JSON.stringify(event());
  for (const config of ['', 'bad']) {
    assert.equal((await handleAuthEmail(request(body), { ...testEnv, SEND_EMAIL_HOOK_SECRET: config })).status, 503);
  }
  for (const headers of [{ version: 'v2' }, { ts: '0' }, { ts: String(Date.now()) }, { key: Buffer.alloc(32, 9).toString('base64') }]) {
    assert.equal((await handleAuthEmail(request(body, headers), testEnv)).status, 401);
  }
  const unsigned = new Request(hook, { method: 'POST', body });
  assert.equal((await handleAuthEmail(unsigned, testEnv)).status, 401);
  assert.equal(calls.length, 0);
});
test('bad payload or missing sender/key never reaches the provider', async t => {
  const calls = mockProvider(t);
  const invalid = event();
  invalid.email_data.token_hash = '';
  assert.equal((await handleAuthEmail(request(JSON.stringify(invalid)), testEnv)).status, 400);
  assert.equal((await handleAuthEmail(request('{'), testEnv)).status, 400);
  const body = JSON.stringify(event());
  for (const config of [{ RESEND_API_KEY: '' }, { RESEND_FROM: 'fake@scholario.me.example.invalid' }]) {
    assert.equal((await handleAuthEmail(request(body), { ...testEnv, ...config })).status, 503);
  }
  assert.equal(calls.length, 0);
});
test('accepts a rotated signing secret without logging the credentials', async t => {
  const calls = mockProvider(t);
  const old = Buffer.alloc(32, 7).toString('base64');
  const response = await handleAuthEmail(request(JSON.stringify(event()), { key: old }), {
    ...testEnv, SEND_EMAIL_HOOK_SECRET: `${testEnv.SEND_EMAIL_HOOK_SECRET}|v1,whsec_${old}`,
  });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
});
test('provider rejection, throttling and malformed acceptance are not success', async t => {
  const responses = [
    Response.json({ name: 'restricted_api_key', message: 'sensitive provider details' }, { status: 403 }),
    Response.json({ name: 'rate_limit_exceeded' }, { status: 429, headers: { 'Retry-After': '5' } }),
    Response.json({ name: 'application_error' }, { status: 500 }),
    Response.json({}),
  ];
  mockProvider(t, () => responses.shift()!);
  const body = JSON.stringify(event());
  for (const expected of [502, 429, 503, 502]) {
    const response = await handleAuthEmail(request(body), testEnv);
    assert.equal(response.status, expected);
    assert.doesNotMatch(await response.text(), /sensitive provider details/);
    if (expected === 429) assert.equal(response.headers.get('Retry-After'), '5');
  }
});
test('Supabase secure email change sends each token hash to the documented recipient', async t => {
  const calls = mockProvider(t);
  const value = event('email_change');
  value.email_data.token_new = '123456';
  value.email_data.token_hash_new = 'synthetic-current-token-hash';
  assert.equal((await handleAuthEmail(request(JSON.stringify(value)), testEnv)).status, 200);
  assert.deepEqual(calls.map(call => call.payload.to), [['test@example.invalid'], ['new@example.invalid']]);
  const tokens = calls.map(call => String(call.payload.text).match(/token=([^&]+)/)?.[1]);
  assert.deepEqual(tokens, ['synthetic-current-token-hash', hash]);
});
