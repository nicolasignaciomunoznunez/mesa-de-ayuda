import { Router } from 'express';
import { z } from 'zod';
import { record } from '../lib/audit.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { PRIORITIES } from '../lib/workflow.js';

const MAX_MINUTES = 365 * 24 * 60;
const policy = z
  .strictObject({
    responseMinutes: z.number().int().positive().max(MAX_MINUTES),
    resolveMinutes: z.number().int().positive().max(MAX_MINUTES),
  })
  .refine((v) => v.resolveMinutes >= v.responseMinutes, 'La solución no puede vencer antes que la respuesta');
const updateBody = z.strictObject(Object.fromEntries(PRIORITIES.map((p) => [p, policy])));

const readPolicies = async (db) => {
  const rows = await db.all(
    'SELECT priority, response_minutes AS responseMinutes, resolve_minutes AS resolveMinutes FROM sla_policies',
  );
  return Object.fromEntries(rows.map(({ priority, ...minutes }) => [priority, minutes]));
};

export function slaRouter() {
  const router = Router();
  router.use(requireRole('admin', 'agent'));

  router.get('/', async (req, res) => res.json({ policies: await readPolicies(req.db) }));

  // Rige para las solicitudes nuevas: las abiertas conservan el plazo que se les prometió.
  router.put('/', requireRole('admin'), validate({ body: updateBody }), async (req, res) => {
    const policies = req.valid.body;
    await req.db.transaction(async (tx) => {
      for (const [priority, minutes] of Object.entries(policies)) {
        await tx.run(
          `UPDATE sla_policies SET response_minutes = @responseMinutes, resolve_minutes = @resolveMinutes
            WHERE priority = @priority`,
          { priority, ...minutes },
        );
      }
      await record(tx, { actorId: req.user.id, action: 'sla.updated', entity: 'sla', details: policies, ip: req.ip });
    });
    res.json({ policies });
  });

  return router;
}
