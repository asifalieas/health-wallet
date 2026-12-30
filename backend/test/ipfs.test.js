import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, unlink, rmdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createIpfsClient, StorageUnavailable, MAX_ENCRYPTED_BYTES } from '../src/ipfs.js';
import { createRecordRepository, migrateLocalRecords } from '../src/record-repository.js';
import { createEncryptedStorage } from '../src/record-storage.js';
import { createRecordService, createRecordsRouter } from '../src/records.js';
import { createApp } from '../src/app.js';

const cid = 'b' + 'a'.repeat(58);
const id = '1'.repeat(24);
const owner = { _id: 'owner', role: 'patient' };
const pdf = Buffer.from('%PDF-1.4\nFictional IPFS fixture\n%%EOF');
const input = { fileName: 'private-name.pdf', recordType: 'lab_report', description: 'private description', contentBase64: pdf.toString('base64') };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'health-wallet-ipfs-'));
  t.after(async () => { for (const name of await readdir(directory)) await unlink(join(directory, name)); await rmdir(directory); });
  const key = randomBytes(32);
  const pinned = new Map();
  let available = true;
  const ipfs = {
    async add(bytes) { if (!available) throw new StorageUnavailable(); pinned.set(cid, Buffer.from(bytes)); return cid; },
    async get(value) { if (!available || !pinned.has(value)) throw new StorageUnavailable(); return pinned.get(value); },
  };
  const storage = await createRecordRepository({ directory, key, ipfsClient: ipfs });
  return { directory, key, pinned, ipfs, storage, offline() { available = false; } };
}

test('Kubo client sends pinned ciphertext only, validates CID and retrieves binary bytes', async () => {
  const bytes = randomBytes(100);
  const calls = [];
  const client = createIpfsClient({ url: 'http://ipfs:5001', fetcher: async (url, options) => {
    calls.push(url.pathname);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (url.pathname.endsWith('/add')) {
      assert.equal(url.searchParams.get('pin'), 'true');
      assert.equal(url.searchParams.get('cid-version'), '1');
      const file = options.body.get('file');
      assert.equal(file.name, 'record.enc');
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
      return Response.json({ Name: 'record.enc', Hash: cid, Size: '100' });
    }
    assert.equal(url.searchParams.get('arg'), cid);
    return new Response(bytes);
  } });
  assert.equal(await client.add(bytes), cid);
  assert.deepEqual(await client.get(cid), bytes);
  assert.deepEqual(calls, ['/api/v0/add', '/api/v0/cat']);
});

test('client masks RPC errors, timeouts, invalid JSON/CIDs and excessive responses', async () => {
  for (const fetcher of [
    async () => { throw new Error('private endpoint and connection details'); },
    async () => new Response('private failure', { status: 500 }),
    async () => new Response('not json'),
    async () => Response.json({ Hash: '../../private' }),
    async () => new Response('a'.repeat(8193)),
  ]) {
    const client = createIpfsClient({ url: 'http://ipfs:5001', fetcher });
    await assert.rejects(client.add(randomBytes(32)), error => error instanceof StorageUnavailable && !error.message.includes('private'));
  }
  let calls = 0;
  const client = createIpfsClient({ url: 'http://ipfs:5001', fetcher: async () => { calls++; return new Response(Buffer.alloc(MAX_ENCRYPTED_BYTES + 1)); } });
  await assert.rejects(client.get('../path'), StorageUnavailable);
  assert.equal(calls, 0);
  await assert.rejects(client.get(cid), StorageUnavailable);
  assert.throws(() => createIpfsClient({ url: 'http://user:password@ipfs:5001' }));
});

test('new uploads store a CID, keep plaintext out of IPFS and deny other owners before retrieval', async t => {
  const { storage, directory, pinned } = await fixture(t);
  let saved;
  const store = { insert: async record => { saved = record; }, findOwned: async (value, ownerId) => String(saved._id) === value && saved.ownerId === ownerId ? saved : null };
  const service = createRecordService({ store, storage });
  const record = await service.upload(owner, input);
  assert.equal(record.storage, 'ipfs-encrypted-v1');
  assert.equal(saved.cid, cid);
  assert.equal(record.cid, undefined);
  assert.equal(pinned.get(cid).includes(pdf), false);
  assert.equal(pinned.get(cid).includes(Buffer.from(input.fileName)), false);
  assert.deepEqual(await readdir(directory), []);
  assert.deepEqual((await service.download(owner, record.id)).bytes, pdf);
  await assert.rejects(service.download({ _id: 'other' }, record.id), error => error.status === 404);
});

test('IPFS failure creates no metadata and never silently falls back to local uploads', async t => {
  const f = await fixture(t); f.offline();
  let inserts = 0;
  const service = createRecordService({ storage: f.storage, store: { insert: async () => { inserts++; } } });
  await assert.rejects(service.upload(owner, input), StorageUnavailable);
  assert.equal(inserts, 0);
  assert.deepEqual(await readdir(f.directory), []);
});

test('local records survive upgrade and remain downloadable while IPFS is offline', async t => {
  const f = await fixture(t);
  const old = await createEncryptedStorage(f);
  await old.put(id, owner._id, pdf);
  f.offline();
  assert.deepEqual(await f.storage.get(id, owner._id, { storage: 'local-encrypted-v1' }), pdf);
  await assert.rejects(f.storage.get(id, owner._id, { storage: 'ipfs-encrypted-v1', cid }), StorageUnavailable);
});

test('migration verifies unchanged ciphertext, retains original and skips migrated rows on rerun', async t => {
  const f = await fixture(t);
  const local = await createEncryptedStorage(f);
  await local.put(id, owner._id, pdf);
  const original = await readFile(join(f.directory, `${id}.enc`));
  const record = { _id: id, ownerId: owner._id, storage: 'local-encrypted-v1' };
  const update = async (row, location) => { Object.assign(row, location); return true; };
  assert.deepEqual(await migrateLocalRecords({ records: [record], storage: f.storage, update }), { migrated: 1, skipped: 0 });
  assert.equal(record.cid, cid);
  assert.deepEqual(f.pinned.get(cid), original);
  assert.deepEqual(await readFile(join(f.directory, `${id}.enc`)), original);
  assert.deepEqual(await f.storage.get(id, owner._id, record), pdf);
  assert.deepEqual(await migrateLocalRecords({ records: [record], storage: f.storage, update }), { migrated: 0, skipped: 1 });
});

test('migration stops before metadata update when IPFS readback fails', async t => {
  const f = await fixture(t);
  const local = await createEncryptedStorage(f);
  await local.put(id, owner._id, pdf);
  f.ipfs.get = async () => Buffer.from('incomplete storage response');
  let updates = 0;
  await assert.rejects(migrateLocalRecords({ records: [{ _id: id, ownerId: owner._id, storage: 'local-encrypted-v1' }], storage: f.storage, update: async () => { updates++; } }), StorageUnavailable);
  assert.equal(updates, 0);
  assert.deepEqual(await local.get(id, owner._id), pdf);
});

test('HTTP storage outage returns a useful 503 without leaking internal errors', async t => {
  const f = await fixture(t); f.offline();
  const service = createRecordService({ store: { insert: async () => assert.fail('No insert during outage') }, storage: f.storage });
  const authenticate = (req, _res, next) => { req.auth = { user: owner }; next(); };
  const server = createApp({ pingDatabase: async () => {}, recordsRouter: createRecordsRouter({ authenticate, service }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/records`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /temporarily unavailable/);
});

test('real Kubo pins and retrieves multi-block encrypted data', {
  skip: !process.env.IPFS_TEST_URL && 'Set IPFS_TEST_URL to test a real local Kubo node.',
}, async () => {
  const url = process.env.IPFS_TEST_URL;
  const client = createIpfsClient({ url });
  await client.ping();
  // Random synthetic bytes, no patient data. Larger than Kubo default chunk size.
  const bytes = randomBytes(1024 * 1024);
  let value;
  try {
    value = await client.add(bytes);
    assert.deepEqual(await client.get(value), bytes);
    const endpoint = new URL('/api/v0/pin/ls', url); endpoint.searchParams.set('arg', value);
    const result = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(10000) });
    assert.equal(result.status, 200);
    assert.ok((await result.json()).Keys[value]);
  } finally {
    if (value) {
      const endpoint = new URL('/api/v0/pin/rm', url); endpoint.searchParams.set('arg', value);
      const result = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(10000) });
      assert.equal(result.status, 200);
      await result.arrayBuffer();
    }
  }
});
