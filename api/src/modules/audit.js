import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { PAGE, pageParams, pagination, validate } from '../middleware/validate.js';

const query = z.strictObject({ ...pagination, action: z.string().regex(/^[a-z_]+\.[a-z_]+$/).max(50).optional() });

export function auditRouter() {
  const router = Router();

  router.get('/', requireRole('admin'), validate({ query }), async (req, res) => {
    const { action = null } = req.valid.query;
    const rows = await req.db.all(
      // El nombre falta si actuó la plataforma: sus cuentas no son visibles para la empresa.
      `SELECT a.id, a.action, a.entity, a.entity_id AS entityId, a.details, a.ip, a.created_at AS createdAt,
              u.name AS actorName, IIF(a.actor_id IS NOT NULL AND u.id IS NULL, 1, 0) AS byPlatform
         FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
        WHERE (@action IS NULL OR a.action = @action)
        ORDER BY a.id DESC ${PAGE}`,
      { action, ...pageParams(req.valid.query) },
    );
    const { total } = await req.db.one(
      'SELECT COUNT(*) AS total FROM audit_log WHERE (@action IS NULL OR action = @action)', { action },
    );
    res.json({
      items: rows.map((r) => ({ ...r, details: JSON.parse(r.details), byPlatform: Boolean(r.byPlatform) })),
      total,
    });
  });

  return router;
}
