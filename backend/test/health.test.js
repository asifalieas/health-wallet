import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';

async function serve(t, pingDatabase) {
  const server = createApp({ pingDatabase }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('health checks MongoDB and reports success', async (t) => {
  let calls = 0;
  const url = await serve(t, async () => { calls++; });
  const response = await fetch(`${url}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    status: 'ok', service: 'health-wallet-backend', database: 'connected',
  });
  assert.equal(calls, 1);
});

test('health reports failure without leaking errors and recovers', async (t) => {
  let available = false;
  const url = await serve(t, async () => {
    if (!available) throw new Error('private database details');
  });
  const response = await fetch(`${url}/api/health`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    status: 'unhealthy', service: 'health-wallet-backend', database: 'unavailable',
  });
  available = true;
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
});

test('unknown routes return JSON 404', async (t) => {
  const url = await serve(t, async () => {});
  const response = await fetch(`${url}/missing`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Not found' });
});
