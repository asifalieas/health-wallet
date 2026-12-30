import { createSessions } from './sessions.js';

export function createAuthenticate({ store, jwtKey }) {
  const sessions = createSessions({ store, jwtKey });
  return async (req, res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('Authorization') ?? '');
    if (!match) return res.status(401).json({ error: 'Authentication required.' });
    const auth = await sessions.authenticate(match[1]);
    if (!auth) return res.status(401).json({ error: 'Session is invalid or expired.' });
    req.auth = auth;
    next();
  };
}
