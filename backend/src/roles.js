export const roles = Object.freeze(['patient', 'doctor', 'emergency_provider']);
export function userRole(user) { return user.role ?? 'patient'; }
export function requireRole(...allowed) {
  if (!allowed.length || allowed.some((role) => !roles.includes(role))) throw new Error('Invalid role policy.');
  return (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Authentication required.' });
    if (!allowed.includes(userRole(req.auth.user))) return res.status(403).json({ error: 'This role cannot access this endpoint.' });
    next();
  };
}
