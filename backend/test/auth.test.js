import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createAuthRouter, createAuthLimiter } from '../src/auth.js';

function memoryStore() {
  const users = [];
  const sessions = new Map();
  return {
    users, sessions,
    async createUser(user) {
      if (users.some((item) => item.email === user.email)) throw Object.assign(new Error('duplicate'), { code: 11000 });
      user._id = String(users.length + 1);
      users.push(user);
      return user._id;
    },
    async findUserByEmail(email) { return users.find((user) => user.email === email); },
    async findUserById(id) { return users.find((user) => user._id === id); },
    async createSession(session) { sessions.set(session.tokenHash, session); },
    async findSession(hash, now) {
      const session = sessions.get(hash);
      return session?.expiresAt > now ? session : null;
    },
    async deleteSession(hash) { sessions.delete(hash); },
  };
}

async function setup(t, options = {}) {
  const store = memoryStore();
  const authRouter = await createAuthRouter({ store, limiter: createAuthLimiter({ max: 100, ...options }) });
  const server = createApp({ pingDatabase: async () => {}, authRouter }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/auth`;
  const request = (path, body, token, method = body === undefined ? 'GET' : 'POST') => fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { store, request, url };
}

const account = { name: 'Test User', email: 'Test@Example.com', password: 'a-long-test-password' };

test('registration, login, protected profile and logout', async (t) => {
  const { store, request } = await setup(t);
  const registration = await request('/register', account);
  assert.equal(registration.status, 201);
  const { user } = await registration.json();
  assert.equal(user.email, 'test@example.com');
  assert.equal(user.passwordHash, undefined);
  assert.equal(user.password, undefined);
  assert.match(store.users[0].passwordHash, /^scrypt\$/);
  assert.ok(!store.users[0].passwordHash.includes(account.password));
  assert.equal((await request('/register', { ...account, email: ' test@example.com ' })).status, 409);
  assert.equal((await request('/me')).status, 401);
  assert.equal((await request('/me', undefined, '0'.repeat(64))).status, 401);
  const wrong = await request('/login', { ...account, password: 'incorrect-password' });
  const unknown = await request('/login', { ...account, email: 'missing@example.com' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());

  const login = await request('/login', account);
  assert.equal(login.status, 200);
  const { token } = await login.json();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify([...store.sessions.values()]).includes(token));
  const profile = await request('/me', undefined, token);
  assert.equal(profile.status, 200);
  assert.equal(profile.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await profile.json()).user, user);
  assert.equal((await request('/logout', {}, token)).status, 204);
  assert.equal(store.sessions.size, 0);
  assert.equal((await request('/me', undefined, token)).status, 401);
});

test('expired sessions and cross-user identity', async (t) => {
  const { store, request } = await setup(t);
  await request('/register', account);
  const second = { ...account, name: 'Second User', email: 'second@example.com' };
  await request('/register', second);
  const firstLogin = await (await request('/login', account)).json();
  const secondLogin = await (await request('/login', second)).json();
  const secondProfile = await (await request('/me', undefined, secondLogin.token)).json();
  assert.equal(secondProfile.user.email, second.email);
  const firstSession = [...store.sessions.values()].find((session) => session.userId === firstLogin.user.id);
  firstSession.expiresAt = new Date(Date.now() - 1);
  assert.equal((await request('/me', undefined, firstLogin.token)).status, 401);
  assert.equal((await request('/me', undefined, secondLogin.token)).status, 200);
});

test('validation rejects malformed input and oversized JSON', async (t) => {
  const { request, url } = await setup(t);
  for (const body of [null, [], {}, { ...account, name: ' ' }, { ...account, email: { $ne: null } }, { ...account, password: 'short' }, { ...account, password: 'x'.repeat(129) }]) {
    assert.equal((await request('/register', body)).status, 400);
  }
  const malformed = await fetch(url + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: 'Invalid JSON body.' });
  assert.equal((await request('/register', { ...account, name: 'x'.repeat(17000) })).status, 413);
});

test('registration and login share an IP limit that expires', async (t) => {
  let time = 0;
  const { request } = await setup(t, { max: 2, windowMs: 1000, now: () => time });
  assert.equal((await request('/register', {})).status, 400);
  assert.equal((await request('/login', {})).status, 400);
  const blocked = await request('/login', {});
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '1');
  time = 1001;
  assert.equal((await request('/login', {})).status, 400);
});

test('unexpected store failures do not expose internal details', async (t) => {
  const { store, request } = await setup(t);
  store.findUserByEmail = async () => { throw new Error('secret database details'); };
  const response = await request('/login', account);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'An internal error occurred.' });
});
