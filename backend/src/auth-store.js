export async function createMongoAuthStore(db) {
  const users = db.collection('users');
  const sessions = db.collection('sessions');
  const challenges = db.collection('wallet_challenges');
  // Wallet-only users have no email. Build the new constraint before dropping
  // the original index, so email uniqueness is never left unprotected.
  await users.createIndex({ email: 1 }, { name: 'email_unique_present', unique: true, partialFilterExpression: { email: { $type: 'string' } } });
  const indexes = await users.listIndexes().toArray();
  if (indexes.some((index) => index.name === 'email_1' && index.unique && !index.partialFilterExpression)) await users.dropIndex('email_1');
  await users.createIndex({ walletAddress: 1 }, { unique: true, partialFilterExpression: { walletAddress: { $type: 'string' } } });
  await users.updateMany({ role: { $exists: false } }, { $set: { role: 'patient' } });
  await sessions.createIndex({ tokenHash: 1 }, { unique: true });
  await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await challenges.createIndex({ nonce: 1 }, { unique: true });
  await challenges.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  return {
    async createUser(user) { return (await users.insertOne(user)).insertedId; },
    findUserByEmail: (email) => users.findOne({ email }),
    findUserById: (_id) => users.findOne({ _id }),
    findUserByWallet: (walletAddress) => users.findOne({ walletAddress }),
    async linkWallet(_id, walletAddress) {
      // One wallet per account for this milestone. No implicit replacement.
      const result = await users.updateOne({ _id, walletAddress: { $exists: false } }, { $set: { walletAddress } });
      return result.modifiedCount === 1;
    },
    createSession: (session) => sessions.insertOne(session),
    // Enforce expiry on access; MongoDB TTL deletion runs asynchronously.
    findSession: (hash, now) => sessions.findOne({ tokenHash: hash, expiresAt: { $gt: now } }),
    deleteSession: (hash) => sessions.deleteOne({ tokenHash: hash }),
    createChallenge: (challenge) => challenges.insertOne(challenge),
    findChallenge: (nonce, purpose, userId, now) => challenges.findOne({ nonce, purpose, userId, expiresAt: { $gt: now } }),
    async consumeChallenge(nonce, purpose, userId, now) {
      return (await challenges.deleteOne({ nonce, purpose, userId, expiresAt: { $gt: now } })).deletedCount === 1;
    },
  };
}
