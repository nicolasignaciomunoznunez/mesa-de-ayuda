import { Router } from 'express';
import { z } from 'zod';
import { isDuplicate } from '../db.js';
import { record } from '../lib/audit.js';
import { conflict, notFound } from '../lib/errors.js';
import { clearAttempts } from '../lib/login-guard.js';
import { hashPassword, temporaryPassword } from '../lib/passwords.js';
import { requireRole } from '../middleware/auth.js';
import { idParams, text, validate } from '../middleware/validate.js';

const COLUMNS = 'id, email, name, role, active, must_change_password AS mustChangePassword, created_at AS createdAt';

const role = z.enum(['admin', 'agent', 'requester']);
const createBody = z.strictObject({ email: z.email().max(254).toLowerCase(), name: text(120), role });
const updateBody = z
  .strictObject({ name: text(120), role, active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'No hay cambios');

export function usersRouter({ sessions }) {
  const router = Router();

  /** Nombres para asignar y para registrar por otra persona: es lo único de las cuentas que ve el equipo. */
  router.get('/directory', requireRole('admin', 'agent'), async (req, res) => {
    res.json({ items: await req.db.all('SELECT id, name, role FROM users WHERE active = 1 ORDER BY name') });
  });

  router.use(requireRole('admin'));

  router.get('/', async (req, res) => {
    res.json({ items: await req.db.all(`SELECT ${COLUMNS} FROM users ORDER BY active DESC, name`) });
  });

  router.post('/', validate({ body: createBody }), async (req, res) => {
    const { email, name, role } = req.valid.body;
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    try {
      const user = await req.db.transaction(async (tx) => {
        const created = await tx.one(
          `INSERT INTO users (company_id, email, name, role, password_hash)
           VALUES (@companyId, @email, @name, @role, @passwordHash);
           SELECT ${COLUMNS} FROM users WHERE id = SCOPE_IDENTITY()`,
          { companyId: tx.companyId, email, name, role, passwordHash },
        );
        await record(tx, {
          actorId: req.user.id, action: 'user.created', entity: 'user', entityId: created.id, details: { email, role }, ip: req.ip,
        });
        return created;
      });
      res.status(201).json({ user, temporaryPassword: password });
    } catch (error) {
      if (isDuplicate(error)) throw conflict('Ya existe una cuenta con ese correo', 'duplicate');
      throw error;
    }
  });

  router.patch('/:id', validate({ params: idParams, body: updateBody }), async (req, res) => {
    const { id } = req.valid.params;
    const changes = req.valid.body;
    if (id === req.user.id && (changes.role || changes.active === false)) {
      throw conflict('No puedes quitarte tu propio acceso. Pídeselo a otra persona administradora.');
    }
    const user = await req.db.transaction(async (tx) => {
      // Ordena los cambios de cuentas de la empresa: dos personas que se quitan el permiso a la vez
      // no pueden dejarla sin administración.
      await tx.run('SELECT id FROM companies WITH (UPDLOCK) WHERE id = @companyId', { companyId: tx.companyId });
      const updated = await tx.one(
        `UPDATE users SET name = COALESCE(@name, name), role = COALESCE(@role, role), active = COALESCE(@active, active)
          WHERE id = @id;
         SELECT ${COLUMNS} FROM users WHERE id = @id`,
        { id, name: changes.name ?? null, role: changes.role ?? null, active: changes.active ?? null },
      );
      if (!updated) throw notFound('No existe esa cuenta');
      const { admins } = await tx.one("SELECT COUNT(*) AS admins FROM users WHERE role = 'admin' AND active = 1");
      if (admins === 0) throw conflict('La empresa debe conservar al menos una persona administradora');
      if (changes.active === false) await sessions.destroyAll(tx, id);
      await record(tx, {
        actorId: req.user.id, action: 'user.updated', entity: 'user', entityId: id, details: changes, ip: req.ip,
      });
      return updated;
    });
    res.json({ user });
  });

  router.post('/:id/reset-password', validate({ params: idParams }), async (req, res) => {
    const { id } = req.valid.params;
    if (id === req.user.id) throw conflict('Para tu cuenta usa «Cambiar contraseña»');
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    await req.db.transaction(async (tx) => {
      const { affected } = await tx.run(
        `UPDATE users SET password_hash = @passwordHash, must_change_password = 1
          WHERE id = @id`,
        { id, passwordHash },
      );
      // Antes de tocar sesiones, que no tienen empresa: la cuenta debe ser de esta.
      if (affected === 0) throw notFound('No existe esa cuenta');
      await sessions.destroyAll(tx, id);
      await clearAttempts(tx, id);
      await record(tx, { actorId: req.user.id, action: 'user.password_reset', entity: 'user', entityId: id, ip: req.ip });
    });
    res.json({ temporaryPassword: password });
  });

  return router;
}
