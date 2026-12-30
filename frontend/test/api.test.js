import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, request } from '../src/api.js';

test('binary downloads keep bytes intact and still handle unauthorised responses', async () => {
  const blob = await request('/records/id/download', { responseType: 'blob', fetcher: async () => new Response(new Uint8Array([0, 255, 17])) });
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array([0, 255, 17]));
  await assert.rejects(request('/records/id/download', { responseType: 'blob', fetcher: async () => Response.json({ error: 'Session expired.' }, { status: 401 }) }), err => err.status === 401);
});

test('authenticated requests send the token only in the header and disable caching', async () => {
  const result = await request('/auth/me', { token: 'test-token', fetcher: async (url, options) => {
    assert.equal(url, '/api/auth/me');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.body, undefined);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ user: { id: 'one' } });
  } });
  assert.equal(result.user.id, 'one');
});

test('registration sends JSON without an authentication header', async () => {
  await request('/auth/register', { method: 'POST', body: { name: 'Test' }, fetcher: async (_url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(options.body), { name: 'Test' });
    return Response.json({ user: {} }, { status: 201 });
  } });
});

test('logout accepts an empty 204 response', async () => {
  assert.equal(await request('/auth/logout', { method: 'POST', fetcher: async () => new Response(null, { status: 204 }) }), null);
});

test('expired sessions preserve the 401 status for the UI to clear its session', async () => {
  await assert.rejects(request('/auth/me', { fetcher: async () => Response.json({ error: 'Session expired.' }, { status: 401 }) }),
    err => err instanceof ApiError && err.status === 401 && err.message === 'Session expired.');
});

test('rate limiting surfaces the server message', async () => {
  await assert.rejects(request('/auth/login', { fetcher: async () => Response.json({ error: 'Too many attempts. Try again later.' }, { status: 429 }) }),
    err => err.status === 429 && err.message.includes('Too many attempts'));
});

test('proxy HTML and invalid success responses become useful errors', async () => {
  await assert.rejects(request('/health', { fetcher: async () => new Response('<html>bad gateway</html>', { status: 502 }) }),
    err => err.status === 502 && !err.message.includes('<html>'));
  await assert.rejects(request('/health', { fetcher: async () => new Response('not json') }), /unexpected response/);
});

test('connection failures and timeouts do not expose internal exceptions', async () => {
  await assert.rejects(request('/health', { fetcher: async () => { throw new Error('internal connection detail'); } }),
    err => err.status === 0 && err.message.startsWith('Cannot reach Health Wallet'));
});
