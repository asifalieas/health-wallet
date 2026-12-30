import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

// Stable token identifiers from the original release; preserve existing sessions
// across the CareVault branding change.
const issuer = 'medchain-ai';
const audience = 'medchain-api';
export const sessionLifetimeSeconds = 7 * 24 * 60 * 60;
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

export function createSessions({ store, jwtKey, now = Date.now }) {
  if (!(jwtKey instanceof Uint8Array) || jwtKey.byteLength < 32) throw new Error('A 32-byte JWT key is required.');
  return {
    async issue(user) {
      const issuedAt = Math.floor(now() / 1000);
      const expiry = issuedAt + sessionLifetimeSeconds;
      const token = await new SignJWT({})
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(String(user._id)).setIssuer(issuer).setAudience(audience)
        .setJti(randomUUID()).setIssuedAt(issuedAt).setExpirationTime(expiry).sign(jwtKey);
      const expiresAt = new Date(expiry * 1000);
      await store.createSession({ tokenHash: tokenHash(token), userId: user._id, expiresAt });
      return { token, tokenType: 'Bearer', expiresAt };
    },
    async authenticate(token) {
      let payload;
      try {
        ({ payload } = await jwtVerify(token, jwtKey, {
          algorithms: ['HS256'], issuer, audience, typ: 'JWT',
          requiredClaims: ['sub', 'iat', 'exp', 'jti'], currentDate: new Date(now()),
        }));
      } catch { return null; }
      const hash = tokenHash(token);
      const session = await store.findSession(hash, new Date(now()));
      if (!session || String(session.userId) !== payload.sub) return null;
      const user = await store.findUserById(session.userId);
      // Read roles from MongoDB, so role changes take effect on existing sessions.
      return user ? { user, tokenHash: hash } : null;
    },
    revoke: (hash) => store.deleteSession(hash),
  };
}
