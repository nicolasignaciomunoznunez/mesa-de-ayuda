import { forbidden, unauthorized } from '../lib/errors.js';

/** Exige sesión. Con contraseña temporal solo se permite cambiarla. */
export const requireAuth = (sessions, { allowTemporaryPassword = false } = {}) => async (req, _res, next) => {
  const user = await sessions.resolve(req);
  if (!user) throw unauthorized();
  if (user.mustChangePassword && !allowTemporaryPassword) {
    throw forbidden('Primero cambia tu contraseña temporal', 'password_change_required');
  }
  req.user = user;
  next();
};

export const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};

/** Deja en `req.db` el único acceso a datos que usan los módulos: el de la empresa de la sesión. */
export const companyScope = (db) => (req, _res, next) => {
  if (req.user.role === 'platform') throw forbidden();
  req.db = db.forCompany(req.user.companyId);
  next();
};
