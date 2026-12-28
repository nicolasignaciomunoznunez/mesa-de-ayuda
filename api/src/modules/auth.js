import { Router } from 'express';
import { z } from 'zod';
import { record } from '../lib/audit.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { lockAccount, returnAttempt, takeAttempt } from '../lib/login-guard.js';
import { hashPassword, newPasswordSchema, verifyPassword } from '../lib/passwords.js';
import { requireAuth } from '../middleware/auth.js';
import { limiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';

/** Código con el que ingresan quienes operan la plataforma. Ninguna empresa puede usarlo. */
export const PLATFORM_SLUG = 'plataforma';

const loginBody = z.strictObject({
  company: z.string().trim().toLowerCase().min(1).max(40),
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(1).max(128),
});
const passwordBody = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: newPasswordSchema,
});

const publicUser = ({ id, email, name, role, mustChangePassword, companyName, companySlug }) => ({
  id,
  email,
  name,
  role,
  mustChangePassword,
  company: companySlug ? { name: companyName, slug: companySlug } : null,
});

export function authRouter({ db, sessions, config }) {
  const router = Router();
  const throttle = limiter(config.loginRateLimit, 15 * 60 * 1000);
  const authenticated = requireAuth(sessions, { allowTemporaryPassword: true });

  router.post('/login', throttle, validate({ body: loginBody }), async (req, res) => {
    const { company, email, password } = req.valid.body;
    const user = await db.forIdentity().one(
      `SELECT u.id, u.email, u.name, u.role, u.password_hash AS passwordHash,
              u.must_change_password AS mustChangePassword, u.company_id AS companyId,
              c.name AS companyName, c.slug AS companySlug,
              IIF(u.active = 1 AND (u.company_id IS NULL OR c.active = 1), 1, 0) AS enabled
         FROM users u LEFT JOIN companies c ON c.id = u.company_id
        WHERE u.email = @email AND COALESCE(c.slug, '${PLATFORM_SLUG}') = @company`,
      { email, company },
    );
    const failed = () => unauthorized('Empresa, correo o contraseña incorrectos');
    const identity = db.forIdentity(user?.companyId);
    const attempt = { userId: user?.id, ip: req.ip };
    const allowed = user ? await takeAttempt(identity, attempt) : false;
    // Se verifica siempre, también sin cuenta o sin intentos, para no revelar cuál es el caso.
    const matches = await verifyPassword(user?.passwordHash, password);

    if (!matches || !allowed || !user.enabled) {
      if (user) await record(identity, { action: 'auth.login_failed', entity: 'user', entityId: user.id, ip: req.ip });
      throw failed();
    }

    await identity.transaction(async (tx) => {
      // La contraseña o el acceso pudieron cambiar mientras se verificaba. Sin esta comprobación
      // la sesión nacería después del cierre general y quedaría abierta.
      const current = await lockAccount(tx, user.id);
      if (!current.active || current.passwordHash !== user.passwordHash) throw failed();
      await returnAttempt(tx, attempt);
      await sessions.create(tx, res, user.id);
      await record(tx, { actorId: user.id, action: 'auth.login', entity: 'user', entityId: user.id, ip: req.ip });
    });
    res.json({ user: publicUser(user) });
  });

  router.get('/me', authenticated, (req, res) => res.json({ user: publicUser(req.user) }));

  router.post('/logout', async (req, res) => {
    await sessions.destroy(req, res);
    res.status(204).end();
  });

  router.post('/password', throttle, authenticated, validate({ body: passwordBody }), async (req, res) => {
    const { currentPassword, newPassword } = req.valid.body;
    const { id, companyId } = req.user;
    const identity = db.forIdentity(companyId);
    const { passwordHash } = await identity.one(
      'SELECT password_hash AS passwordHash FROM users WHERE id = @id', { id },
    );
    if (!(await verifyPassword(passwordHash, currentPassword))) {
      throw badRequest('La contraseña actual no es correcta');
    }
    if (currentPassword === newPassword) throw badRequest('La contraseña nueva debe ser distinta');

    const newHash = await hashPassword(newPassword);
    await identity.transaction(async (tx) => {
      // Si alguien la reinició entretanto, ese cambio manda.
      const current = await lockAccount(tx, id);
      if (current.passwordHash !== passwordHash) throw badRequest('La contraseña actual no es correcta');
      await tx.run('UPDATE users SET password_hash = @newHash, must_change_password = 0 WHERE id = @id', { newHash, id });
      // Cierra las demás sesiones, por si el cambio se debe a una cuenta comprometida.
      await sessions.destroyAll(tx, id);
      await sessions.create(tx, res, id);
      await record(tx, { actorId: id, action: 'auth.password_changed', entity: 'user', entityId: id, ip: req.ip });
    });
    res.json({ user: publicUser({ ...req.user, mustChangePassword: false }) });
  });

  return router;
}
