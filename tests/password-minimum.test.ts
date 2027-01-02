import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluatePasswordStrength } from '../src/utils/authErrors';
test('password strength is advisory and eight characters is sufficient', () => {
  for (const password of ['abcdefgh', '12345678', '!@#$%^&*', 'a1!b2@c3']) {
    assert.equal(evaluatePasswordStrength(password).isValid, true);
  }
  for (const password of ['', '1234567', 'a1!b2@c']) {
    assert.equal(evaluatePasswordStrength(password).isValid, false);
  }
});
