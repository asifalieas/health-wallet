export async function createMongoAuthStore(db) {
  const users = db.collection('users');
  const sessions = db.collection('sessions');
  await users.createIndex({ email: 1 }, { unique: true });
  await sessions.createIndex({ tokenHash: 1 }, { unique: true });
  await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  return {
    async createUser(user) { return (await users.insertOne(user)).insertedId; },
    findUserByEmail: (email) => users.findOne({ email }),
    findUserById: (_id) => users.findOne({ _id }),
    createSession: (session) => sessions.insertOne(session),
    // Enforce expiry on access; MongoDB TTL deletion runs asynchronously.
    findSession: (hash, now) => sessions.findOne({ tokenHash: hash, expiresAt: { $gt: now } }),
    deleteSession: (hash) => sessions.deleteOne({ tokenHash: hash }),
  };
}
