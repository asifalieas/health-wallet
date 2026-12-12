import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import { createSessions } from './sessions.js';
import { createWalletAuth, normalizeAddress } from './wallet.js';
import { roles, userRole, requireRole } from './roles.js';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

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
  return { id: String(user._id), name: user.name, email: user.email ?? null, walletAddress: user.walletAddress ?? null, role: userRole(user), createdAt: user.createdAt };
}

export async function createAuthRouter({ store, jwtKey, origin = 'http://localhost:3000', chainId = 31337, limiter = createAuthLimiter() }) {
  const router = Router();
  const sessions = createSessions({ store, jwtKey });
  const wallet = createWalletAuth({ store, origin, chainId });
  // Unknown accounts still perform a password hash check to reduce timing differences.
  const dummyHash = await hashPassword(randomBytes(32).toString('hex'));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.post('/register', limiter, async (req, res) => {
    if (req.body?.role !== undefined && req.body.role !== 'patient') return res.status(403).json({ error: 'Public registration creates patient accounts only.' });
    const input = credentials(req.body, true);
    if (!input) return res.status(400).json({ error: 'Provide a name (1-100 characters), valid email, and password (12-128 characters).' });
    const user = { name: input.name, email: input.email, passwordHash: await hashPassword(input.password), role: 'patient', createdAt: new Date() };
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
    if (!user?.passwordHash || !valid) return res.status(401).json({ error: 'Invalid email or password.' });
    res.json({ ...await sessions.issue(user), user: publicUser(user) });
  });

  async function authenticate(req, res, next) {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('Authorization') ?? '');
    if (!match) return res.status(401).json({ error: 'Authentication required.' });
    const auth = await sessions.authenticate(match[1]);
    if (!auth) return res.status(401).json({ error: 'Session is invalid or expired.' });
    req.auth = auth;
    next();
  }

  router.post('/wallet/challenge', limiter, async (req, res) => {
    const address = normalizeAddress(req.body?.address);
    if (!address) return res.status(400).json({ error: 'Provide a valid Ethereum wallet address.' });
    res.json(await wallet.challenge(address));
  });

  router.post('/wallet/verify', limiter, async (req, res) => {
    const address = await wallet.verify({ nonce: req.body?.nonce, signature: req.body?.signature });
    if (!address) return res.status(401).json({ error: 'Invalid, expired, or already used wallet challenge.' });
    let user = await store.findUserByWallet(address);
    if (!user) {
      user = { name: 'Wallet user', walletAddress: address, role: 'patient', createdAt: new Date() };
      try { user._id = await store.createUser(user); }
      catch (error) {
        if (error.code !== 11000) throw error;
        // Two different valid challenges can create the same wallet concurrently.
        user = await store.findUserByWallet(address);
        if (!user) throw error;
      }
    }
    res.json({ ...await sessions.issue(user), user: publicUser(user) });
  });

  router.post('/wallet/link/challenge', authenticate, limiter, async (req, res) => {
    const address = normalizeAddress(req.body?.address);
    if (!address) return res.status(400).json({ error: 'Provide a valid Ethereum wallet address.' });
    if (req.auth.user.walletAddress) return res.status(409).json({ error: 'This account already has a linked wallet.' });
    res.json(await wallet.challenge(address, 'link', req.auth.user._id));
  });

  router.post('/wallet/link/verify', authenticate, limiter, async (req, res) => {
    const address = await wallet.verify({ nonce: req.body?.nonce, signature: req.body?.signature, purpose: 'link', userId: req.auth.user._id });
    if (!address) return res.status(401).json({ error: 'Invalid, expired, or already used wallet challenge.' });
    try {
      if (!await store.linkWallet(req.auth.user._id, address)) return res.status(409).json({ error: 'This account already has a linked wallet.' });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'Wallet is already linked to another account.' });
      throw error;
    }
    res.json({ user: publicUser(await store.findUserById(req.auth.user._id)) });
  });

  router.get('/me', authenticate, (req, res) => res.json({ user: publicUser(req.auth.user) }));
  router.post('/logout', authenticate, async (req, res) => {
    await sessions.revoke(req.auth.tokenHash);
    res.status(204).end();
  });
  for (const role of roles) {
    // Permission probes for the upcoming dashboards; no medical data exposed here.
    router.get(`/access/${role}`, authenticate, requireRole(role), (_req, res) => res.json({ role, allowed: true }));
  }
  return router;
}
