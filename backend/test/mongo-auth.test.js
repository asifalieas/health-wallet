import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { createMongoAuthStore } from '../src/auth-store.js';

test('MongoDB migration, uniqueness, wallet links and atomic challenge consumption', {
  skip: !process.env.MONGODB_TEST_URI && 'Set MONGODB_TEST_URI to run the real database integration test.',
}, async () => {
  const client = new MongoClient(process.env.MONGODB_TEST_URI, { serverSelectionTimeoutMS: 3000 });
  // Only this randomly named test database is dropped, never the application's DB.
  const databaseName = `health_wallet_test_${randomUUID().replaceAll('-', '')}`;
  const db = client.db(databaseName);
  try {
    await client.connect();
    await db.collection('users').createIndex({ email: 1 }, { unique: true });
    await db.collection('users').insertOne({ email: 'legacy@example.com', passwordHash: 'preserved' });
    const store = await createMongoAuthStore(db);
    const legacy = await store.findUserByEmail('legacy@example.com');
    assert.equal(legacy.role, 'patient');
    assert.equal(legacy.passwordHash, 'preserved');
    await createMongoAuthStore(db); // Migration is safe to repeat.
    await assert.rejects(store.createUser({ email: legacy.email }), { code: 11000 });
    const first = await store.createUser({ walletAddress: '0x' + '1'.repeat(40), role: 'patient' });
    await store.createUser({ walletAddress: '0x' + '2'.repeat(40), role: 'patient' });
    await assert.rejects(store.createUser({ walletAddress: '0x' + '1'.repeat(40) }), { code: 11000 });
    await assert.rejects(store.linkWallet(legacy._id, '0x' + '1'.repeat(40)), { code: 11000 });
    assert.equal(await store.linkWallet(legacy._id, '0x' + '3'.repeat(40)), true);
    assert.equal(await store.linkWallet(legacy._id, '0x' + '4'.repeat(40)), false);
    const now = new Date();
    await store.createChallenge({ nonce: 'one-use', purpose: 'link', userId: first, expiresAt: new Date(now.getTime() + 60000) });
    assert.equal(await store.findChallenge('one-use', 'login', null, now), null);
    const results = await Promise.all([
      store.consumeChallenge('one-use', 'link', first, now),
      store.consumeChallenge('one-use', 'link', first, now),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    await store.createSession({ tokenHash: 'expired', userId: first, expiresAt: new Date(now.getTime() - 1) });
    assert.equal(await store.findSession('expired', now), null);
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
});
