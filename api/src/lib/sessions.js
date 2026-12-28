import { createHash, randomBytes } from 'node:crypto';

const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const IDLE_MINUTES = 60;

const sha256 = (value) => createHash('sha256').update(value).digest();

/** Sesiones opacas en base de datos: se revocan al instante, a diferencia de un JWT. */
export function createSessions({ db, secure }) {
  // El prefijo __Host- impide que un subdominio fije la cookie, pero exige HTTPS.
  const cookieName = secure ? '__Host-sid' : 'sid';
  const cookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  const identity = db.forIdentity();

  return {
    async create(tx, res, userId) {
      const token = randomBytes(32).toString('base64url');
      await tx.run(
        `DELETE FROM sessions WHERE expires_at < SYSUTCDATETIME();
         INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (@hash, @userId, @expiresAt)`,
        { hash: sha256(token), userId, expiresAt: new Date(Date.now() + ABSOLUTE_MS) },
      );
      res.cookie(cookieName, token, { ...cookieOptions, maxAge: ABSOLUTE_MS });
    },

    /** La empresa sale siempre de aquí, nunca de un dato que envíe el navegador. */
    async resolve(req) {
      const token = req.cookies[cookieName];
      if (typeof token !== 'string' || token.length !== 43) return null;
      const hash = sha256(token);
      const user = await identity.one(
        `SELECT u.id, u.email, u.name, u.role, u.must_change_password AS mustChangePassword,
                u.company_id AS companyId, c.name AS companyName, c.slug AS companySlug,
                IIF(s.last_seen_at < DATEADD(MINUTE, -1, SYSUTCDATETIME()), 1, 0) AS stale
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN companies c ON c.id = u.company_id
          WHERE s.token_hash = @hash AND u.active = 1
            AND (u.company_id IS NULL OR c.active = 1)
            AND s.expires_at > SYSUTCDATETIME()
            AND s.last_seen_at > DATEADD(MINUTE, ${-IDLE_MINUTES}, SYSUTCDATETIME())`,
        { hash },
      );
      if (!user) return null;
      const { stale, ...rest } = user;
      // Como máximo una escritura por minuto y sesión.
      if (stale) {
        await identity.run('UPDATE sessions SET last_seen_at = SYSUTCDATETIME() WHERE token_hash = @hash', { hash });
      }
      return rest;
    },

    async destroy(req, res) {
      const token = req.cookies[cookieName];
      if (typeof token === 'string') {
        await identity.run('DELETE FROM sessions WHERE token_hash = @hash', { hash: sha256(token) });
      }
      res.clearCookie(cookieName, cookieOptions);
    },

    destroyAll: (tx, userId) => tx.run('DELETE FROM sessions WHERE user_id = @userId', { userId }),
  };
}
