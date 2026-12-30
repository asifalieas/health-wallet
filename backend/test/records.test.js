import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createEncryptedStorage } from '../src/record-storage.js';
import { createRecordService, createRecordsRouter, validateRecord, MAX_FILE_BYTES } from '../src/records.js';
import { createAuthenticate } from '../src/authenticate.js';
import { createSessions } from '../src/sessions.js';
import { createApp } from '../src/app.js';
import { memoryStore } from './helpers/memory-store.js';

const sample = Buffer.from('%PDF-1.4\nSynthetic test document only\n%%EOF');
const upload = overrides => ({ fileName: 'report.pdf', recordType: 'lab_report', description: 'Test only', contentBase64: sample.toString('base64'), ...overrides });
const owner = { _id: 'patient-a', role: 'patient' };
const stranger = { _id: 'patient-b', role: 'patient' };

function recordStore() {
  const rows = [];
  return {
    rows,
    async insert(record) { rows.push(record); },
    async findOwned(id, ownerId) { return rows.find(row => String(row._id) === id && row.ownerId === ownerId); },
    async listOwned(ownerId, before, limit) { return rows.filter(row => row.ownerId === ownerId && (!before || String(row._id) < before)).sort((a, b) => String(b._id).localeCompare(String(a._id))).slice(0, limit); },
  };
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'health-wallet-records-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = randomBytes(32);
  const storage = await createEncryptedStorage({ directory, key });
  const store = recordStore();
  return { directory, key, storage, store, service: createRecordService({ store, storage }) };
}

test('upload stores encrypted bytes outside metadata and survives reopening storage', async t => {
  const { directory, key, store, service } = await fixture(t);
  const record = await service.upload(owner, upload({ ownerId: stranger._id, status: 'shared' }));
  assert.equal(record.status, 'stored');
  assert.equal(store.rows[0].ownerId, owner._id);
  assert.equal(record.ownerId, undefined);
  assert.equal(store.rows[0].bytes, undefined);
  assert.equal(store.rows[0].contentBase64, undefined);
  const files = await readdir(directory);
  assert.deepEqual(files, [`${record.id}.enc`]);
  assert.equal((await readFile(join(directory, files[0]))).includes(sample), false);
  const reopened = createRecordService({ store, storage: await createEncryptedStorage({ directory, key }) });
  assert.deepEqual((await reopened.download(owner, record.id)).bytes, sample);
  assert.equal((await reopened.list(owner)).records[0].fileName, 'report.pdf');
});

test('owner isolation blocks listing and downloading another patient record', async t => {
  const { service } = await fixture(t);
  const record = await service.upload(owner, upload());
  assert.deepEqual((await service.list(stranger)).records, []);
  await assert.rejects(service.download(stranger, record.id), error => error.status === 404);
  await assert.rejects(service.download(owner, '../private'), error => error.status === 404);
});

test('pagination returns all records without duplicates and rejects malformed cursors', async t => {
  const { service } = await fixture(t);
  for (let i = 0; i < 21; i++) await service.upload(owner, upload());
  const first = await service.list(owner);
  const second = await service.list(owner, first.nextCursor);
  assert.equal(first.records.length, 20);
  assert.equal(second.records.length, 1);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.records, ...second.records].map(r => r.id)).size, 21);
  await assert.rejects(service.list(owner, { $ne: null }), error => error.status === 400);
});

test('validation rejects fake types, path names, invalid base64 and oversized files', () => {
  for (const body of [null, [], upload({ fileName: '../report.pdf' }), upload({ fileName: 'bad\r\n.pdf' }), upload({ fileName: 'report.png' }), upload({ recordType: 'unknown' }), upload({ description: 'a'.repeat(2001) }), upload({ contentBase64: '' }), upload({ contentBase64: '!!!!' }), upload({ contentBase64: Buffer.from('not a PDF').toString('base64') })]) {
    assert.throws(() => validateRecord(body), error => error.status === 400);
  }
  assert.throws(() => validateRecord(upload({ contentBase64: Buffer.alloc(MAX_FILE_BYTES + 1).toString('base64') })), error => error.status === 413);
  const exact = Buffer.alloc(MAX_FILE_BYTES); sample.copy(exact);
  assert.equal(validateRecord(upload({ contentBase64: exact.toString('base64') })).sizeBytes, MAX_FILE_BYTES);
});

test('PNG and JPEG signatures match their extensions without trusting browser MIME', () => {
  const png = Buffer.from([137,80,78,71,13,10,26,10,0]);
  assert.equal(validateRecord(upload({ fileName: 'scan.PNG', contentBase64: png.toString('base64') })).mimeType, 'image/png');
  assert.equal(validateRecord(upload({ fileName: 'scan.jpeg', contentBase64: Buffer.from([255,216,255,0]).toString('base64') })).mimeType, 'image/jpeg');
});

test('an uncertain metadata insert failure keeps encrypted bytes for recovery', async t => {
  const { directory, storage } = await fixture(t);
  const service = createRecordService({ storage, store: { insert: async () => { throw new Error('database unavailable'); } } });
  await assert.rejects(service.upload(owner, upload()), /database unavailable/);
  assert.equal((await readdir(directory)).length, 1);
});

test('record routes enforce live sessions/roles, owner access, download headers and body limits', async t => {
  const { service } = await fixture(t);
  const store = memoryStore();
  const jwtKey = randomBytes(32);
  const patient = { name: 'Test', role: 'patient' };
  const other = { name: 'Other', role: 'patient' };
  await store.createUser(patient); await store.createUser(other);
  const sessions = createSessions({ store, jwtKey });
  const session = await sessions.issue(patient);
  const otherSession = await sessions.issue(other);
  const server = createApp({ pingDatabase: async () => {}, recordsRouter: createRecordsRouter({ authenticate: createAuthenticate({ store, jwtKey }), service }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/records`;
  const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' })).status, 401);
  const saved = await fetch(url, { method: 'POST', headers, body: JSON.stringify(upload()) });
  assert.equal(saved.status, 201);
  const { record } = await saved.json();
  const download = await fetch(`${url}/${record.id}/download`, { headers });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), sample);
  assert.equal((await fetch(`${url}/${record.id}/download`, { headers: { Authorization: `Bearer ${otherSession.token}` } })).status, 404);
  for (const role of ['doctor', 'emergency_provider']) {
    patient.role = role;
    assert.equal((await fetch(url, { headers })).status, 403);
    assert.equal((await fetch(`${url}/${record.id}/download`, { headers })).status, 403);
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify(upload()) })).status, 403);
  }
  patient.role = 'patient';
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{broken' })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ data: 'a'.repeat(7 * 1024 * 1024) }) })).status, 413);
  assert.equal((await fetch(url, { method: 'POST', headers: { Authorization: headers.Authorization, 'Content-Type': 'text/plain' }, body: 'test' })).status, 415);
  await sessions.revoke((await sessions.authenticate(session.token)).tokenHash);
  assert.equal((await fetch(`${url}/${record.id}/download`, { headers })).status, 401);
});
