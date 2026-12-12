import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, verifyPassword, createAuthLimiter } from '../src/auth.js';

test('password hashes have unique salts and verify only the correct password', async () => {
  const password = 'a-long-test-password';
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword('a-different-password', first), false);
  assert.equal(await verifyPassword(password, 'invalid$hash'), false);
});

test('request limiter isolates IPs and releases limits after the window', () => {
  let time = 0;
  const limiter = createAuthLimiter({ max: 2, windowMs: 1000, now: () => time });
  function attempt(ip) {
    const result = { status: 200, headers: {} };
    const response = {
      set(name, value) { result.headers[name] = value; return this; },
      status(value) { result.status = value; return this; },
      json(value) { result.body = value; return this; },
    };
    limiter({ ip }, response, () => { result.allowed = true; });
    return result;
  }
  assert.equal(attempt('first').allowed, true);
  assert.equal(attempt('first').allowed, true);
  const blocked = attempt('first');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers['Retry-After'], '1');
  assert.equal(attempt('second').allowed, true);
  time = 1000;
  assert.equal(attempt('first').allowed, true);
});
