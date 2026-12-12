import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEmailLink, resolveEmailLink } from './emailLinkResult';
import { mapAuthError } from '../../utils/authErrors';

const session = { user: { id: 'fixture-user' }, access_token: 'fixture-session-token' };
const fixtureAuth = {
  verifyOtp: async () => ({ data: { session }, error: null }),
  getSession: async () => ({ data: { session }, error: null }),
};
const callback = (path: string) => parseEmailLink(new URL(`https://scholario.me${path}`));

test('signup and recovery fragments establish sessions with the designated OTP type', async () => {
  for (const [type, path] of [['signup', '/auth/confirm'], ['recovery', '/reset-password']] as const) {
    let calls = 0;
    const result = await resolveEmailLink(type, callback(`${path}#token_hash=fixture&type=${type}`), {
      ...fixtureAuth,
      verifyOtp: async (params) => {
        calls++;
        assert.deepEqual(params, { token_hash: 'fixture', type });
        return fixtureAuth.verifyOtp();
      },
    });
    assert.deepEqual(result, { userId: session.user.id });
    assert.equal(calls, 1);
  }
});

test('unrelated sessions, missing token, wrong action, and provider callback errors cannot enable recovery', async () => {
  for (const path of [
    '/reset-password',
    '/reset-password#access_token=another-session&type=recovery',
    '/reset-password#token_hash=fixture&type=signup',
    '/reset-password#error=access_denied&error_code=otp_expired',
  ]) {
    const result = await resolveEmailLink('recovery', callback(path), fixtureAuth);
    assert.equal(result.userId, undefined);
    assert.match(result.error ?? '', /invalid, expired, or already used/);
  }
});

test('an already-established matching legacy callback session remains supported', async () => {
  const link = callback('/reset-password#access_token=fixture-session-token&type=recovery');
  assert.equal((await resolveEmailLink('recovery', link, fixtureAuth)).userId, session.user.id);
});

test('expired or sessionless OTP responses never produce success', async () => {
  const link = callback('/auth/confirm#token_hash=fixture&type=signup');
  const expired = await resolveEmailLink('signup', link, {
    ...fixtureAuth,
    verifyOtp: async () => ({ data: { session: null }, error: { code: 'otp_expired' } }),
  });
  assert.match(expired.error ?? '', /expired/);

  const sessionless = await resolveEmailLink('signup', link, {
    ...fixtureAuth,
    verifyOtp: async () => ({ data: { session: null }, error: null }),
  });
  assert.equal(sessionless.userId, undefined);
});

test('rate limit, network, delivery, unconfirmed and existing-account errors are distinct', () => {
  assert.equal(mapAuthError({ status: 429 }).isRateLimited, true);
  assert.equal(mapAuthError({ code: 'email_not_confirmed' }).isUnconfirmedEmail, true);
  assert.match(mapAuthError({ code: 'email_exists' }).message, /already exists/);
  assert.match(mapAuthError({ code: 'invalid_credentials' }).message, /Invalid email or password/);
  assert.match(mapAuthError(new TypeError('Failed to fetch')).message, /Network connection/);
  assert.match(mapAuthError({ code: 'hook_timeout' }).message, /couldn’t send the email/);
  assert.match(mapAuthError({ name: 'AuthRetryableFetchError', status: 500, message: 'hook_timeout' }).message, /couldn’t send the email/);
  assert.match(mapAuthError({ name: 'AuthRetryableFetchError', status: 503 }).message, /service is temporarily unavailable/);
});
