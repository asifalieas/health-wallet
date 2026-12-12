import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { Wallet } from 'ethers';
import { SignJWT } from 'jose';
import { createSessions } from '../src/sessions.js';
import { createWalletAuth } from '../src/wallet.js';
import { memoryStore } from './helpers/memory-store.js';

test('JWT validates signature, audience, issuer, expiration, session identity and revocation', async () => {
  const store = memoryStore();
  const user = { name: 'Test', role: 'patient' };
  await store.createUser(user);
  const jwtKey = randomBytes(32);
  let time = Date.now();
  const sessions = createSessions({ store, jwtKey, now: () => time });
  const { token } = await sessions.issue(user);
  assert.equal((await sessions.authenticate(token)).user._id, user._id);
  const parts = token.split('.');
  parts[1] = Buffer.from(JSON.stringify({ sub: 'attacker' })).toString('base64url');
  assert.equal(await sessions.authenticate(parts.join('.')), null);
  assert.equal(await createSessions({ store, jwtKey: randomBytes(32) }).authenticate(token), null);
  for (const claims of [{ iss: 'other', aud: 'medchain-api' }, { iss: 'medchain-ai', aud: 'other' }]) {
    const forged = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).setSubject(user._id).setJti('test').setIssuedAt().setExpirationTime('1h').sign(jwtKey);
    await store.createSession({ tokenHash: createHash('sha256').update(forged).digest('hex'), userId: user._id, expiresAt: new Date(time + 3600000) });
    assert.equal(await sessions.authenticate(forged), null);
  }
  const auth = await sessions.authenticate(token);
  const saved = store.sessions.get(auth.tokenHash);
  saved.userId = 'wrong-user';
  assert.equal(await sessions.authenticate(token), null);
  saved.userId = user._id;
  time += 8 * 24 * 60 * 60 * 1000;
  assert.equal(await sessions.authenticate(token), null);
  time = Date.now();
  await sessions.revoke(auth.tokenHash);
  assert.equal(await sessions.authenticate(token), null);
});

test('wallet proof rejects wrong signers, altered messages, expiry and replay', async () => {
  const store = memoryStore();
  let time = Date.now();
  const service = createWalletAuth({ store, origin: 'http://localhost:3000', chainId: 31337, now: () => time });
  const wallet = Wallet.createRandom();
  const attacker = Wallet.createRandom();
  const challenge = await service.challenge(wallet.address.toLowerCase());
  assert.match(challenge.message, /localhost:3000 wants you to sign in/);
  assert.match(challenge.message, /Chain ID: 31337/);
  assert.equal(await service.verify({ nonce: challenge.nonce, signature: await attacker.signMessage(challenge.message) }), null);
  assert.equal(await service.verify({ nonce: challenge.nonce, signature: await wallet.signMessage(challenge.message + ' changed') }), null);
  const proof = { nonce: challenge.nonce, signature: await wallet.signMessage(challenge.message) };
  const otherOrigin = createWalletAuth({ store, origin: 'http://localhost:4000', chainId: 31337 });
  const otherChain = createWalletAuth({ store, origin: 'http://localhost:3000', chainId: 1 });
  assert.equal(await otherOrigin.verify(proof), null);
  assert.equal(await otherChain.verify(proof), null);
  const results = await Promise.all([service.verify(proof), service.verify(proof)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await service.verify(proof), null);
  const expired = await service.challenge(wallet.address.toLowerCase());
  time += 5 * 60 * 1000;
  assert.equal(await service.verify({ nonce: expired.nonce, signature: await wallet.signMessage(expired.message) }), null);
});

test('wallet link proof is bound to the account and purpose', async () => {
  const service = createWalletAuth({ store: memoryStore(), origin: 'http://localhost:3000', chainId: 31337 });
  const wallet = Wallet.createRandom();
  const challenge = await service.challenge(wallet.address.toLowerCase(), 'link', 'account-one');
  const proof = { nonce: challenge.nonce, signature: await wallet.signMessage(challenge.message) };
  assert.equal(await service.verify(proof), null);
  assert.equal(await service.verify({ ...proof, purpose: 'link', userId: 'account-two' }), null);
  assert.equal(await service.verify({ ...proof, purpose: 'link', userId: 'account-one' }), wallet.address.toLowerCase());
});
