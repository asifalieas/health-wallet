export function memoryStore() {
  const users = [];
  const sessions = new Map();
  const challenges = new Map();
  const duplicate = () => Object.assign(new Error('duplicate'), { code: 11000 });
  const findChallenge = (nonce, purpose, userId, now) => {
    const challenge = challenges.get(nonce);
    return challenge?.expiresAt > now && challenge.purpose === purpose && challenge.userId === userId ? challenge : null;
  };
  return {
    users, sessions, challenges,
    async createUser(user) {
      if (users.some((item) => (user.email && item.email === user.email) || (user.walletAddress && item.walletAddress === user.walletAddress))) throw duplicate();
      user._id = String(users.length + 1);
      users.push(user);
      return user._id;
    },
    async findUserByEmail(email) { return users.find((user) => user.email === email); },
    async findUserById(id) { return users.find((user) => user._id === id); },
    async findUserByWallet(walletAddress) { return users.find((user) => user.walletAddress === walletAddress); },
    async linkWallet(id, walletAddress) {
      const user = users.find((item) => item._id === id);
      if (!user || user.walletAddress) return false;
      if (users.some((item) => item.walletAddress === walletAddress)) throw duplicate();
      user.walletAddress = walletAddress;
      return true;
    },
    async createSession(session) { sessions.set(session.tokenHash, session); },
    async findSession(hash, now) {
      const session = sessions.get(hash);
      return session?.expiresAt > now ? session : null;
    },
    async deleteSession(hash) { sessions.delete(hash); },
    async createChallenge(challenge) { challenges.set(challenge.nonce, challenge); },
    async findChallenge(...args) { return findChallenge(...args); },
    async consumeChallenge(nonce, purpose, userId, now) {
      if (!findChallenge(nonce, purpose, userId, now)) return false;
      return challenges.delete(nonce);
    },
  };
}
