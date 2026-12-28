import { Router } from 'express';
import { z } from 'zod';
import { record } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { allowedTransitions, dueDates, isStaff, moveClock, needsMessage, PRIORITIES, STATUSES } from '../lib/workflow.js';
import { requireRole } from '../middleware/auth.js';
import { id as idSchema, idParam, PAGE, pageParams, pagination, text, validate } from '../middleware/validate.js';

/** Vencida: el reloj sigue corriendo, o se detuvo, después del plazo. */
export const OVERDUE = 'COALESCE(t.stopped_at, SYSUTCDATETIME()) > t.resolve_due_at';
const ORDER = {
  due: 'IIF(t.stopped_at IS NULL, 0, 1), t.resolve_due_at',
  recent: 't.created_at DESC',
  updated: 't.updated_at DESC',
};

const numberParams = z.object({ number: idParam });
const flag = z.literal('true').optional();
const listQuery = z.strictObject({
  ...pagination,
  search: z.string().trim().max(100).optional(),
  status: z.enum([...STATUSES, 'active']).optional(),
  priority: z.enum(PRIORITIES).optional(),
  categoryId: idParam.optional(),
  assignee: z.union([z.enum(['me', 'none']), idParam]).optional(),
  overdue: flag,
  sort: z.enum(Object.keys(ORDER)).default('due'),
});
const createBody = z.strictObject({
  subject: text(200),
  description: text(10_000),
  priority: z.enum(PRIORITIES).default('normal'),
  categoryId: idSchema.nullable().default(null),
  // Solo el equipo puede registrar en nombre de otra persona.
  requesterId: idSchema.optional(),
});
const updateBody = z.strictObject({
  revision: idSchema,
  priority: z.enum(PRIORITIES).optional(),
  categoryId: idSchema.nullable().optional(),
  assigneeId: idSchema.nullable().optional(),
});
const statusBody = z.strictObject({
  revision: idSchema,
  status: z.enum(STATUSES),
  message: text(10_000).optional(),
});
const messageBody = z.strictObject({ body: text(10_000), internal: z.boolean().default(false) });

const COLUMNS = `t.id, t.number, t.subject, t.status, t.priority, t.revision,
  t.category_id AS categoryId, c.name AS categoryName,
  t.requester_id AS requesterId, r.name AS requesterName,
  t.assignee_id AS assigneeId, a.name AS assigneeName,
  t.created_at AS createdAt, t.updated_at AS updatedAt, t.resolved_at AS resolvedAt,
  t.response_due_at AS responseDueAt, t.first_response_at AS firstResponseAt,
  t.resolve_due_at AS resolveDueAt, t.stopped_at AS stoppedAt,
  CAST(IIF(${OVERDUE}, 1, 0) AS BIT) AS overdue`;
const FROM = `FROM tickets t
  JOIN users r ON r.id = t.requester_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN categories c ON c.id = t.category_id`;

/**
 * Segundo nivel de aislamiento, dentro de la empresa: quien solicita solo ve lo suyo. Una
 * solicitud ajena responde 404, igual que una inexistente.
 */
const visible = (user) => (isStaff(user) ? '1 = 1' : 't.requester_id = @viewerId');

/** El identificador interno no sale de la API: hacia afuera existe solo el número por empresa. */
const present = ({ id, ...ticket }) => ticket;

export function ticketsRouter() {
  const router = Router();

  router.get('/', validate({ query: listQuery }), async (req, res) => {
    const q = req.valid.query;
    const where = [visible(req.user)];
    const params = { viewerId: req.user.id };
    const filter = (condition, values) => {
      where.push(condition);
      Object.assign(params, values);
    };
    if (q.status === 'active') filter("t.status NOT IN ('resolved', 'closed')");
    else if (q.status) filter('t.status = @status', { status: q.status });
    if (q.priority) filter('t.priority = @priority', { priority: q.priority });
    if (q.categoryId) filter('t.category_id = @categoryId', { categoryId: q.categoryId });
    if (q.assignee === 'none') filter('t.assignee_id IS NULL');
    else if (q.assignee) filter('t.assignee_id = @assigneeId', { assigneeId: q.assignee === 'me' ? req.user.id : q.assignee });
    if (q.overdue) filter(OVERDUE);
    if (q.search) {
      const number = /^#?(\d{1,9})$/.exec(q.search)?.[1];
      filter("(t.subject LIKE @like ESCAPE '\\' OR r.name LIKE @like ESCAPE '\\' OR t.number = @number)", {
        // % _ y [ son comodines en LIKE: se buscan como texto.
        like: `%${q.search.replace(/[\\%_[]/g, '\\$&')}%`,
        number: number ? Number(number) : null,
      });
    }

    const condition = where.join(' AND ');
    const items = await req.db.all(
      `SELECT ${COLUMNS} ${FROM} WHERE ${condition} ORDER BY ${ORDER[q.sort]}, t.id ${PAGE}`,
      { ...params, ...pageParams(q) },
    );
    const { total } = await req.db.one(`SELECT COUNT(*) AS total ${FROM} WHERE ${condition}`, params);
    res.json({ items: items.map(present), total });
  });

  router.post('/', validate({ body: createBody }), async (req, res) => {
    const { requesterId = req.user.id, ...fields } = req.valid.body;
    if (requesterId !== req.user.id && !isStaff(req.user)) throw forbidden();
    const number = await req.db.transaction(async (tx) => {
      if (requesterId !== req.user.id) {
        const requester = await tx.one('SELECT id FROM users WHERE id = @requesterId AND active = 1', { requesterId });
        if (!requester) throw badRequest('No existe la persona indicada');
      }
      if (fields.categoryId) await requireCategory(tx, fields.categoryId);
      const ticket = await createTicket(tx, { ...fields, requesterId });
      await record(tx, {
        actorId: req.user.id, action: 'ticket.created', entity: 'ticket', entityId: ticket.id,
        details: { number: ticket.number, priority: fields.priority }, ip: req.ip,
      });
      return ticket.number;
    });
    res.status(201).json({ ticket: await detail(req, number) });
  });

  router.get('/:number', validate({ params: numberParams }), async (req, res) => {
    res.json({ ticket: await detail(req, req.valid.params.number) });
  });

  router.patch('/:number', requireRole('admin', 'agent'), validate({ params: numberParams, body: updateBody }), async (req, res) => {
    const { number } = req.valid.params;
    const { revision, ...changes } = req.valid.body;
    await req.db.transaction(async (tx) => {
      const ticket = await lock(tx, req.user, number, revision);
      if (ticket.status === 'closed') throw conflict('La solicitud está cerrada', 'closed');
      const changed = Object.keys(changes).filter((key) => changes[key] !== ticket[key]);
      if (changed.length === 0) return;

      const next = { ...ticket, ...changes, revision: ticket.revision + 1 };
      if (changed.includes('categoryId') && next.categoryId) await requireCategory(tx, next.categoryId);
      if (changed.includes('assigneeId') && next.assigneeId) await requireAgent(tx, next.assigneeId);
      if (changed.includes('priority')) Object.assign(next, dueDates(next, await policyFor(tx, next.priority)));
      await save(tx, next);

      const names = await tx.one(
        `SELECT (SELECT name FROM users WHERE id = @assigneeId) AS assigneeId,
                (SELECT name FROM categories WHERE id = @categoryId) AS categoryId`,
        { assigneeId: next.assigneeId, categoryId: next.categoryId },
      );
      for (const field of changed) {
        const to = field === 'priority' ? next.priority : names[field];
        await addMessage(tx, { ticketId: ticket.id, authorId: req.user.id, kind: 'event', data: { field, to } });
      }
      await record(tx, {
        actorId: req.user.id, action: 'ticket.updated', entity: 'ticket', entityId: ticket.id,
        details: { number, ...Object.fromEntries(changed.map((k) => [k, changes[k]])) }, ip: req.ip,
      });
    });
    res.json({ ticket: await detail(req, number) });
  });

  router.post('/:number/status', validate({ params: numberParams, body: statusBody }), async (req, res) => {
    const { number } = req.valid.params;
    const { revision, status, message } = req.valid.body;
    await req.db.transaction(async (tx) => {
      const ticket = await lock(tx, req.user, number, revision);
      if (!allowedTransitions(req.user, ticket.status).includes(status)) {
        throw conflict('La solicitud no admite ese cambio de estado', 'bad_transition');
      }
      if (needsMessage(req.user, status) && !message) throw badRequest('Escribe un mensaje para quien hizo la solicitud');

      const now = new Date();
      if (message) await reply(tx, req.user, ticket, message, now);
      // Quien empieza a atender una solicitud sin responsable queda a cargo.
      if (isStaff(req.user) && status === 'in_progress') ticket.assigneeId ??= req.user.id;
      await changeStatus(tx, req, ticket, status, now);
    });
    res.json({ ticket: await detail(req, number) });
  });

  router.post('/:number/messages', validate({ params: numberParams, body: messageBody }), async (req, res) => {
    const { number } = req.valid.params;
    const { body, internal } = req.valid.body;
    if (internal && !isStaff(req.user)) throw forbidden();
    await req.db.transaction(async (tx) => {
      const ticket = await lock(tx, req.user, number);
      if (ticket.status === 'closed') throw conflict('La solicitud está cerrada. Crea una nueva si lo necesitas.', 'closed');
      const now = new Date();
      if (internal) {
        await addMessage(tx, { ticketId: ticket.id, authorId: req.user.id, kind: 'note', body });
        await save(tx, ticket);
        return;
      }
      await reply(tx, req.user, ticket, body, now);
      // Si quien solicitó responde, la solicitud vuelve a la cola del equipo.
      if (ticket.requesterId === req.user.id && ['waiting', 'resolved'].includes(ticket.status)) {
        await changeStatus(tx, req, ticket, ticket.assigneeId ? 'in_progress' : 'open', now);
      } else {
        await save(tx, ticket);
      }
    });
    res.status(201).json({ ticket: await detail(req, number) });
  });

  return router;
}

async function detail(req, number) {
  const params = { number, viewerId: req.user.id };
  const ticket = await req.db.one(
    `SELECT ${COLUMNS}, t.description ${FROM} WHERE t.number = @number AND ${visible(req.user)}`, params,
  );
  if (!ticket) throw notFound('No existe esa solicitud');
  const messages = await req.db.all(
    `SELECT m.id, m.kind, m.body, m.data, m.created_at AS createdAt, u.name AS authorName,
            CAST(IIF(m.author_id = @requesterId, 1, 0) AS BIT) AS fromRequester
       FROM ticket_messages m JOIN users u ON u.id = m.author_id
      WHERE m.ticket_id = @ticketId ${isStaff(req.user) ? '' : "AND m.kind <> 'note'"}
      ORDER BY m.id`,
    { ticketId: ticket.id, requesterId: ticket.requesterId },
  );
  return {
    ...present(ticket),
    messages: messages.map((m) => ({ ...m, data: m.data && JSON.parse(m.data) })),
    transitions: allowedTransitions(req.user, ticket.status),
  };
}

/** Lee la solicitud y la reserva hasta el fin de la transacción. */
async function lock(tx, user, number, revision) {
  const row = await tx.one(
    `SELECT t.id, t.number, t.status, t.priority, t.category_id AS categoryId, t.assignee_id AS assigneeId,
            t.requester_id AS requesterId, t.created_at AS createdAt, t.first_response_at AS firstResponseAt,
            t.response_due_at AS responseDueAt, t.resolve_due_at AS resolveDueAt, t.stopped_at AS stoppedAt,
            t.paused_ms AS pausedMs, t.resolved_at AS resolvedAt, t.revision
       FROM tickets t WITH (UPDLOCK) WHERE t.number = @number AND ${visible(user)}`,
    { number, viewerId: user.id },
  );
  if (!row) throw notFound('No existe esa solicitud');
  if (revision !== undefined && revision !== row.revision) {
    throw conflict('Otra persona modificó esta solicitud. Revisa los cambios e inténtalo de nuevo.', 'stale');
  }
  // BIGINT llega como texto.
  return { ...row, pausedMs: Number(row.pausedMs) };
}

const save = (tx, ticket) =>
  tx.run(
    `UPDATE tickets
        SET status = @status, priority = @priority, category_id = @categoryId, assignee_id = @assigneeId,
            first_response_at = @firstResponseAt, response_due_at = @responseDueAt, resolve_due_at = @resolveDueAt,
            stopped_at = @stoppedAt, paused_ms = @pausedMs, resolved_at = @resolvedAt,
            updated_at = SYSUTCDATETIME(), revision = @revision
      WHERE id = @id`,
    {
      id: ticket.id, status: ticket.status, priority: ticket.priority, categoryId: ticket.categoryId,
      assigneeId: ticket.assigneeId, firstResponseAt: ticket.firstResponseAt, responseDueAt: ticket.responseDueAt,
      resolveDueAt: ticket.resolveDueAt, stoppedAt: ticket.stoppedAt, pausedMs: ticket.pausedMs, resolvedAt: ticket.resolvedAt,
      revision: ticket.revision,
    },
  );

async function changeStatus(tx, req, ticket, to, now) {
  const next = { ...moveClock(ticket, to, now), status: to, revision: ticket.revision + 1 };
  if (to === 'resolved') next.resolvedAt = now;
  else if (to !== 'closed') next.resolvedAt = null;
  await save(tx, next);
  await addMessage(tx, { ticketId: ticket.id, authorId: req.user.id, kind: 'event', data: { field: 'status', to } });
  await record(tx, {
    actorId: req.user.id, action: 'ticket.status_changed', entity: 'ticket', entityId: ticket.id,
    details: { number: ticket.number, from: ticket.status, to }, ip: req.ip,
  });
}

/** La primera respuesta del equipo detiene el plazo de respuesta. */
async function reply(tx, user, ticket, body, now) {
  await addMessage(tx, { ticketId: ticket.id, authorId: user.id, kind: 'reply', body });
  if (isStaff(user) && user.id !== ticket.requesterId) ticket.firstResponseAt ??= now;
}

const addMessage = (tx, { ticketId, authorId, kind, body = null, data = null }) =>
  tx.run(
    `INSERT INTO ticket_messages (company_id, ticket_id, author_id, kind, body, data)
     VALUES (@companyId, @ticketId, @authorId, @kind, @body, @data)`,
    { companyId: tx.companyId, ticketId, authorId, kind, body, data: data && JSON.stringify(data) },
  );

async function createTicket(tx, { subject, description, priority, categoryId, requesterId }) {
  // El incremento bloquea la fila de la empresa, así dos solicitudes no toman el mismo número.
  const { number } = await tx.one(
    `DECLARE @number INT;
     UPDATE companies SET @number = next_ticket_number, next_ticket_number = next_ticket_number + 1 WHERE id = @companyId;
     SELECT @number AS number`,
    { companyId: tx.companyId },
  );
  const createdAt = new Date();
  const { id: ticketId } = await tx.one(
    `INSERT INTO tickets (company_id, number, subject, description, priority, category_id, requester_id,
                          created_at, updated_at, response_due_at, resolve_due_at)
     OUTPUT inserted.id
     VALUES (@companyId, @number, @subject, @description, @priority, @categoryId, @requesterId,
             @createdAt, @createdAt, @responseDueAt, @resolveDueAt)`,
    {
      companyId: tx.companyId, number, subject, description, priority, categoryId, requesterId, createdAt,
      ...dueDates({ createdAt }, await policyFor(tx, priority)),
    },
  );
  return { id: ticketId, number };
}

const policyFor = (tx, priority) =>
  tx.one(
    `SELECT response_minutes AS responseMinutes, resolve_minutes AS resolveMinutes
       FROM sla_policies WHERE priority = @priority`,
    { priority },
  );

async function requireCategory(tx, categoryId) {
  const found = await tx.one('SELECT id FROM categories WHERE id = @categoryId AND active = 1', { categoryId });
  if (!found) throw badRequest('No existe esa categoría');
}

async function requireAgent(tx, assigneeId) {
  const found = await tx.one(
    "SELECT id FROM users WHERE id = @assigneeId AND active = 1 AND role IN ('admin', 'agent')", { assigneeId },
  );
  if (!found) throw badRequest('Esa persona no puede atender solicitudes');
}
