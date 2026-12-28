import { Router } from 'express';
import { z } from 'zod';
import { isDuplicate } from '../db.js';
import { record } from '../lib/audit.js';
import { conflict, notFound } from '../lib/errors.js';
import { requireRole } from '../middleware/auth.js';
import { idParams, text, validate } from '../middleware/validate.js';

const createBody = z.strictObject({ name: text(80) });
const updateBody = z
  .strictObject({ name: text(80), active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'No hay cambios');

const rejectDuplicate = (error) => {
  if (isDuplicate(error)) throw conflict('Ya existe una categoría con ese nombre', 'duplicate');
  throw error;
};

export function categoriesRouter() {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json({ items: await req.db.all('SELECT id, name, active FROM categories ORDER BY name') });
  });

  router.post('/', requireRole('admin'), validate({ body: createBody }), async (req, res) => {
    const { name } = req.valid.body;
    const category = await req.db.transaction(async (tx) => {
      const created = await tx.one(
        `INSERT INTO categories (company_id, name)
         OUTPUT inserted.id, inserted.name, inserted.active VALUES (@companyId, @name)`,
        { companyId: tx.companyId, name },
      );
      await record(tx, {
        actorId: req.user.id, action: 'category.created', entity: 'category', entityId: created.id, details: { name }, ip: req.ip,
      });
      return created;
    }).catch(rejectDuplicate);
    res.status(201).json({ category });
  });

  // No se borran: las solicitudes antiguas conservan su categoría.
  router.patch('/:id', requireRole('admin'), validate({ params: idParams, body: updateBody }), async (req, res) => {
    const { id } = req.valid.params;
    const changes = req.valid.body;
    const category = await req.db.transaction(async (tx) => {
      const updated = await tx.one(
        `UPDATE categories SET name = COALESCE(@name, name), active = COALESCE(@active, active)
         OUTPUT inserted.id, inserted.name, inserted.active WHERE id = @id`,
        { id, name: changes.name ?? null, active: changes.active ?? null },
      );
      if (!updated) throw notFound('No existe esa categoría');
      await record(tx, {
        actorId: req.user.id, action: 'category.updated', entity: 'category', entityId: id, details: changes, ip: req.ip,
      });
      return updated;
    }).catch(rejectDuplicate);
    res.json({ category });
  });

  return router;
}
