import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireRole } from '../src/roles.js';

test('role guard denies unauthenticated and cross-role requests', () => {
  function check(user) {
    let status;
    const res = { status(value) { status = value; return this; }, json() {} };
    requireRole('doctor')({ ...(user ? { auth: { user } } : {}) }, res, () => { status = 200; });
    return status;
  }
  assert.equal(check(), 401);
  assert.equal(check({}), 403);
  assert.equal(check({ role: 'patient' }), 403);
  assert.equal(check({ role: 'emergency_provider' }), 403);
  assert.equal(check({ role: 'doctor' }), 200);
  assert.throws(() => requireRole('admin'));
});
