import { Router } from 'express';
import { z } from 'zod';
import { isDuplicate } from '../db.js';
import { record } from '../lib/audit.js';
import { conflict, notFound } from '../lib/errors.js';
import { hashPassword, temporaryPassword } from '../lib/passwords.js';
import { requireRole } from '../middleware/auth.js';
import { idParams, text, validate } from '../middleware/validate.js';
import { PLATFORM_SLUG } from './auth.js';

export const DEFAULT_CATEGORIES = ['Accesos y cuentas', 'Equipos', 'Programas', 'Red y conexión', 'Otras consultas'];
/** Minutos para la primera respuesta y para la solución. */
export const DEFAULT_SLA = {
  urgent: [30, 4 * 60],
  high: [2 * 60, 8 * 60],
  normal: [8 * 60, 3 * 24 * 60],
  low: [24 * 60, 7 * 24 * 60],
};

const COLUMNS = 'id, slug, name, active, created_at AS createdAt';

const createBody = z.strictObject({
  name: text(120),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Usa minúsculas, números y guiones')
    .min(3).max(40)
    .refine((v) => v !== PLATFORM_SLUG, 'Ese código está reservado'),
  admin: z.strictObject({ name: text(120), email: z.email().max(254).toLowerCase() }),
});
const updateBody = z
  .strictObject({ name: text(120), active: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'No hay cambios');

/** Quien opera la plataforma administra las empresas, pero no puede leer sus solicitudes. */
export function companiesRouter({ db }) {
  const router = Router();
  const platform = db.forPlatform();
  router.use(requireRole('platform'));

  router.get('/', async (_req, res) => {
    res.json({ items: await platform.all(`SELECT ${COLUMNS} FROM companies ORDER BY name`) });
  });

  router.post('/', validate({ body: createBody }), async (req, res) => {
    const { name, slug, admin } = req.valid.body;
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    try {
      const company = await platform.transaction(async (tx) => {
        const created = await createCompany(tx, { name, slug });
        const { id: adminId } = await tx.asCompany(created.id).one(
          `INSERT INTO users (company_id, email, name, role, password_hash)
           OUTPUT inserted.id VALUES (@companyId, @email, @name, 'admin', @passwordHash)`,
          { companyId: created.id, ...admin, passwordHash },
        );
        const actor = { actorId: req.user.id, ip: req.ip };
        await record(tx, { ...actor, action: 'company.created', entity: 'company', entityId: created.id, details: { slug } });
        await record(tx.asCompany(created.id), {
          ...actor, action: 'user.created', entity: 'user', entityId: adminId, details: { email: admin.email, role: 'admin' },
        });
        return created;
      });
      res.status(201).json({ company, temporaryPassword: password });
    } catch (error) {
      if (isDuplicate(error)) throw conflict('Ya existe una empresa con ese código', 'duplicate');
      throw error;
    }
  });

  router.patch('/:id', validate({ params: idParams, body: updateBody }), async (req, res) => {
    const { id } = req.valid.params;
    const changes = req.valid.body;
    const company = await platform.transaction(async (tx) => {
      const updated = await tx.one(
        `UPDATE companies SET name = COALESCE(@name, name), active = COALESCE(@active, active) WHERE id = @id;
         SELECT ${COLUMNS} FROM companies WHERE id = @id`,
        { id, name: changes.name ?? null, active: changes.active ?? null },
      );
      if (!updated) throw notFound('No existe esa empresa');
      await record(tx, {
        actorId: req.user.id, action: 'company.updated', entity: 'company', entityId: id, details: changes, ip: req.ip,
      });
      return updated;
    });
    res.json({ company });
  });

  return router;
}

/** Crea una empresa lista para usar, con categorías y plazos iniciales. */
export async function createCompany(tx, { name, slug }) {
  const company = await tx.one(
    `INSERT INTO companies (slug, name) VALUES (@slug, @name);
     SELECT ${COLUMNS} FROM companies WHERE id = SCOPE_IDENTITY()`,
    { slug, name },
  );
  const inside = tx.asCompany(company.id);
  await inside.run(
    'INSERT INTO categories (company_id, name) SELECT @companyId, value FROM OPENJSON(@names)',
    { companyId: company.id, names: JSON.stringify(DEFAULT_CATEGORIES) },
  );
  await inside.run(
    `INSERT INTO sla_policies (company_id, priority, response_minutes, resolve_minutes)
     SELECT @companyId, [key], JSON_VALUE(value, '$[0]'), JSON_VALUE(value, '$[1]') FROM OPENJSON(@policies)`,
    { companyId: company.id, policies: JSON.stringify(DEFAULT_SLA) },
  );
  return company;
}
