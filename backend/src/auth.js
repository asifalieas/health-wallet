import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64, scryptOptions);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [algorithm, salt, hex] = encoded.split('$');
  if (algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hex)) return false;
  const key = await deriveKey(password, salt, 64, scryptOptions);
  return timingSafeEqual(key, Buffer.from(hex, 'hex'));
}

function credentials(body, registering) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { email, password, name } = body;
  if (typeof email !== 'string' || typeof password !== 'string') return null;
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return null;
  if (password.length < 12 || password.length > 128) return null;
  if (registering && (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 100)) return null;
  return { email: normalizedEmail, password, ...(registering ? { name: name.trim() } : {}) };
}

// Single-process limiter for the local Compose service; use shared storage before scaling.
export function createAuthLimiter({ max = 10, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const buckets = new Map();
  return (req, res, next) => {
    const time = now();
    for (const [ip, bucket] of buckets) if (bucket.resetAt <= time) buckets.delete(ip);
    const key = req.ip;
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size >= 10000) return res.status(429).json({ error: 'Too many requests. Try again later.' });
      bucket = { count: 0, resetAt: time + windowMs };
      buckets.set(key, bucket);
    }
    if (++bucket.count > max) {
      res.set('Retry-After', String(Math.ceil((bucket.resetAt - time) / 1000)));
      return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    }
    next();
  };
}

function publicUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, createdAt: user.createdAt };
}

export async function createAuthRouter({ store, limiter = createAuthLimiter() }) {
  const router = Router();
  // Unknown accounts still perform a password hash check to reduce timing differences.
  const dummyHash = await hashPassword(randomBytes(32).toString('hex'));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.post('/register', limiter, async (req, res) => {
    const input = credentials(req.body, true);
    if (!input) return res.status(400).json({ error: 'Provide a name (1-100 characters), valid email, and password (12-128 characters).' });
    const user = { name: input.name, email: input.email, passwordHash: await hashPassword(input.password), createdAt: new Date() };
    try {
      user._id = await store.createUser(user);
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'Unable to register with this email.' });
      throw error;
    }
    res.status(201).json({ user: publicUser(user) });
  });

  router.post('/login', limiter, async (req, res) => {
    const input = credentials(req.body, false);
    if (!input) return res.status(400).json({ error: 'Provide a valid email and password (12-128 characters).' });
    const user = await store.findUserByEmail(input.email);
    const valid = await verifyPassword(input.password, user?.passwordHash ?? dummyHash);
    if (!user || !valid) return res.status(401).json({ error: 'Invalid email or password.' });
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + sessionLifetimeMs);
    await store.createSession({ tokenHash: tokenHash(token), userId: user._id, expiresAt });
    res.json({ token, tokenType: 'Bearer', expiresAt, user: publicUser(user) });
  });

  async function authenticate(req, res, next) {
    const match = /^Bearer ([a-f0-9]{64})$/i.exec(req.get('Authorization') ?? '');
    if (!match) return res.status(401).json({ error: 'Authentication required.' });
    const hash = tokenHash(match[1]);
    const session = await store.findSession(hash, new Date());
    if (!session) return res.status(401).json({ error: 'Session is invalid or expired.' });
    const user = await store.findUserById(session.userId);
    if (!user) return res.status(401).json({ error: 'Session is invalid or expired.' });
    req.auth = { user, tokenHash: hash };
    next();
  }

  router.get('/me', authenticate, (req, res) => res.json({ user: publicUser(req.auth.user) }));
  router.post('/logout', authenticate, async (req, res) => {
    await store.deleteSession(req.auth.tokenHash);
    res.status(204).end();
  });
  return router;
}
