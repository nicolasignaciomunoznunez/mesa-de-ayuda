import { Router } from 'express';
import { z } from 'zod';
import { record } from '../lib/audit.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { hashPassword, newPasswordSchema, verifyPassword } from '../lib/passwords.js';
import { requireAuth } from '../middleware/auth.js';
import { limiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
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
              IIF(u.active = 1 AND (u.company_id IS NULL OR c.active = 1), 1, 0) AS enabled,
              IIF(u.locked_until > SYSUTCDATETIME(), 1, 0) AS locked
         FROM users u LEFT JOIN companies c ON c.id = u.company_id
        WHERE u.email = @email AND COALESCE(c.slug, '${PLATFORM_SLUG}') = @company`,
      { email, company },
    );
    // Se verifica siempre, también sin cuenta o bloqueada, para no revelar cuál es el caso.
    const matches = await verifyPassword(user?.passwordHash, password);

    if (!matches || !user.enabled || user.locked) {
      if (user) await registerFailure(user, req.ip);
      throw unauthorized('Empresa, correo o contraseña incorrectos');
    }

    await db.forIdentity(user.companyId).transaction(async (tx) => {
      await tx.run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = @id', { id: user.id });
      await sessions.create(tx, res, user.id);
      await record(tx, { actorId: user.id, action: 'auth.login', entity: 'user', entityId: user.id, ip: req.ip });
    });
    res.json({ user: publicUser(user) });
  });

  async function registerFailure(user, ip) {
    await db.forIdentity(user.companyId).transaction(async (tx) => {
      // Estando bloqueada no se suma: si no, un atacante podría extender el bloqueo sin fin.
      if (!user.locked) {
        await tx.run(
          `UPDATE users
              SET failed_logins = IIF(failed_logins + 1 >= ${MAX_FAILURES}, 0, failed_logins + 1),
                  locked_until = IIF(failed_logins + 1 >= ${MAX_FAILURES},
                                     DATEADD(MINUTE, ${LOCK_MINUTES}, SYSUTCDATETIME()), locked_until)
            WHERE id = @id`,
          { id: user.id },
        );
      }
      await record(tx, { action: 'auth.login_failed', entity: 'user', entityId: user.id, ip });
    });
  }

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
