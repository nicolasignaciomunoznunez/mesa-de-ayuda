import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dueDates, moveClock } from '../src/lib/workflow.js';
import { startApp } from './helpers.js';

let t, company, admin, agent, requester, outsider;
beforeAll(async () => {
  t = await startApp();
  company = await t.addCompany();
  admin = await t.loginAs(company, 'admin', { name: 'Admin' });
  agent = await t.loginAs(company, 'agent', { name: 'Agente' });
  requester = await t.loginAs(company, 'requester', { name: 'Solicitante' });
  outsider = await t.loginAs(company, 'requester', { name: 'Colega' });
});
afterAll(() => t?.stop());

const setStatus = (who, ticket, status, message) =>
  who.post(`/api/tickets/${ticket.number}/status`).send({ revision: ticket.revision, status, message });
const say = (who, ticket, body, internal) => who.post(`/api/tickets/${ticket.number}/messages`).send({ body, internal });

describe('permisos dentro de la empresa', () => {
  it('quien solicita no ve lo de sus colegas', async () => {
    const ticket = await t.addTicket(requester, { subject: 'Privada' });
    await outsider.get(`/api/tickets/${ticket.number}`).expect(404);
    await say(outsider, ticket, 'Hola').expect(404);
    await setStatus(outsider, ticket, 'closed').expect(404);
    const { body } = await outsider.get('/api/tickets?search=Privada').expect(200);
    expect(body.total).toBe(0);
    await agent.get(`/api/tickets/${ticket.number}`).expect(200);
  });

  it('las notas internas no llegan a quien solicita', async () => {
    const ticket = await t.addTicket(requester);
    await say(agent, ticket, 'Sospecho de su equipo', true).expect(201);
    await say(requester, ticket, 'Nota', true).expect(403);
    const seen = (who) => who.get(`/api/tickets/${ticket.number}`).then((r) => JSON.stringify(r.body));
    expect(await seen(agent)).toContain('Sospecho');
    expect(await seen(requester)).not.toContain('Sospecho');
  });

  it('una nota interna no cuenta como primera respuesta; un mensaje sí', async () => {
    const ticket = await t.addTicket(requester);
    const noted = await say(agent, ticket, 'Nota', true);
    expect(noted.body.ticket.firstResponseAt).toBeNull();
    const own = await say(requester, ticket, '¿Hola?');
    expect(own.body.ticket.firstResponseAt).toBeNull();
    const replied = await say(agent, ticket, 'Lo reviso');
    expect(replied.body.ticket.firstResponseAt).not.toBeNull();
  });

  it('quien solicita no puede cambiar prioridad, resolver ni registrar por otra persona', async () => {
    const ticket = await t.addTicket(requester);
    await requester.patch(`/api/tickets/${ticket.number}`).send({ revision: 1, priority: 'urgent' }).expect(403);
    await setStatus(requester, ticket, 'resolved', 'Ya está').expect(409);
    await requester.post('/api/tickets').send({ subject: 'a', description: 'b', requesterId: outsider.user.id }).expect(403);
  });

  it('reportes, cuentas y auditoría son solo de administración', async () => {
    for (const path of ['reports', 'reports/tickets.csv', 'users', 'audit']) {
      await agent.get(`/api/${path}`).expect(403);
      await requester.get(`/api/${path}`).expect(403);
    }
    await requester.get('/api/users/directory').expect(403);
    await agent.put('/api/sla').send({}).expect(403);
  });
});

describe('flujo', () => {
  it('se atiende, se espera, se responde, se resuelve y se cierra', async () => {
    let ticket = await t.addTicket(requester);
    ticket = (await setStatus(agent, ticket, 'in_progress').expect(200)).body.ticket;
    expect(ticket.assigneeId).toBe(agent.user.id);
    await setStatus(agent, ticket, 'waiting').expect(400);
    ticket = (await setStatus(agent, ticket, 'waiting', '¿Desde cuándo?').expect(200)).body.ticket;
    ticket = (await say(requester, ticket, 'Desde ayer').expect(201)).body.ticket;
    expect(ticket.status).toBe('in_progress');
    ticket = (await setStatus(agent, ticket, 'resolved', 'Listo').expect(200)).body.ticket;
    expect(ticket.resolvedAt).not.toBeNull();
    ticket = (await setStatus(requester, ticket, 'closed').expect(200)).body.ticket;
    expect(ticket.transitions).toEqual([]);
    await say(requester, ticket, 'Otra cosa').expect(409);
    await agent.patch(`/api/tickets/${ticket.number}`).send({ revision: ticket.revision, priority: 'low' }).expect(409);
  });

  it('avisa si otra persona modificó la solicitud, pero un mensaje no estorba', async () => {
    const ticket = await t.addTicket(requester);
    await say(requester, ticket, 'Más datos').expect(201);
    const patch = (who, body) => who.patch(`/api/tickets/${ticket.number}`).send({ revision: ticket.revision, ...body });
    await patch(agent, { priority: 'high' }).expect(200);
    const res = await patch(admin, { priority: 'low' }).expect(409);
    expect(res.body.error.code).toBe('stale');
  });

  it('dos solicitudes simultáneas nunca comparten número', async () => {
    const created = await Promise.all(Array.from({ length: 12 }, () => t.addTicket(requester)));
    expect(new Set(created.map((c) => c.number)).size).toBe(12);
  });

  it('solo se asigna a quien puede atender', async () => {
    const ticket = await t.addTicket(requester);
    await agent.patch(`/api/tickets/${ticket.number}`).send({ revision: 1, assigneeId: outsider.user.id }).expect(400);
    const { body } = await agent.patch(`/api/tickets/${ticket.number}`).send({ revision: 1, assigneeId: admin.user.id }).expect(200);
    expect(body.ticket.messages.at(-1).data).toEqual({ field: 'assigneeId', to: 'Admin' });
  });
});

describe('plazos', () => {
  const at = (minutes) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000);
  const policy = { responseMinutes: 30, resolveMinutes: 240 };

  it('el reloj se detiene en espera y corre el plazo al reanudarse', () => {
    const ticket = { createdAt: at(0), stoppedAt: null, pausedMs: 0, ...dueDates({ createdAt: at(0) }, policy) };
    const waiting = moveClock(ticket, 'waiting', at(60));
    const resolved = moveClock(waiting, 'resolved', at(90));
    expect(resolved.stoppedAt).toEqual(at(60));
    const resumed = moveClock(resolved, 'in_progress', at(160));
    expect(resumed).toMatchObject({ stoppedAt: null, pausedMs: 100 * 60_000, resolveDueAt: at(340) });
    // Cambiar la prioridad después conserva la pausa ya otorgada.
    expect(dueDates(resumed, policy).resolveDueAt).toEqual(at(340));
  });

  it('cambiar la prioridad recalcula el plazo desde la creación', async () => {
    const ticket = await t.addTicket(requester);
    const { body } = await agent.patch(`/api/tickets/${ticket.number}`).send({ revision: 1, priority: 'urgent' }).expect(200);
    expect(new Date(body.ticket.resolveDueAt) - new Date(body.ticket.createdAt)).toBe(4 * 3_600_000);
  });

  it('una política nueva rige solo para solicitudes nuevas', async () => {
    const before = await t.addTicket(requester, { priority: 'low' });
    const { body: { policies } } = await admin.get('/api/sla');
    policies.low = { responseMinutes: 10, resolveMinutes: 20 };
    await admin.put('/api/sla').send({ policies }).expect(400);
    await admin.put('/api/sla').send(policies).expect(200);
    const after = await t.addTicket(requester, { priority: 'low' });
    const minutes = (x) => (new Date(x.resolveDueAt) - new Date(x.createdAt)) / 60_000;
    expect(minutes(after)).toBe(20);
    expect(minutes((await agent.get(`/api/tickets/${before.number}`)).body.ticket)).toBe(7 * 24 * 60);
    policies.low = { responseMinutes: 20, resolveMinutes: 10 };
    await admin.put('/api/sla').send(policies).expect(400);
  });
});

describe('búsqueda y reportes', () => {
  it('busca sin tildes, por número, y trata los comodines como texto', async () => {
    const ticket = await t.addTicket(requester, { subject: 'Conexión caída al 100%' });
    const search = (q) => agent.get('/api/tickets').query({ search: q }).then((r) => r.body.items.map((i) => i.number));
    expect(await search('conexion caida')).toEqual([ticket.number]);
    expect(await search('100%')).toEqual([ticket.number]);
    expect(await search('%caída%')).toEqual([]);
    expect(await search(`#${ticket.number}`)).toContain(ticket.number);
    expect(await search("' OR 1=1 --")).toEqual([]);
  });

  it('calcula cumplimiento y tiempos sin contar las pausas', async () => {
    const other = await t.addCompany();
    const boss = await t.loginAs(other, 'admin', { name: 'Jefa' });
    const person = await t.loginAs(other, 'requester');
    const [onTime, late, open] = [await t.addTicket(person), await t.addTicket(person), await t.addTicket(person)];
    for (const x of [onTime, late]) await setStatus(boss, x, 'resolved', 'Listo').expect(200);
    const db = t.root.forCompany(other.id);
    // 3 horas en total, una de ellas en pausa.
    await db.run(
      `UPDATE tickets SET assignee_id = @boss, created_at = DATEADD(HOUR, -3, stopped_at), paused_ms = 3600000 WHERE number < 3;
       UPDATE tickets SET resolve_due_at = DATEADD(MINUTE, -1, stopped_at) WHERE number = @late;
       UPDATE tickets SET resolve_due_at = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE number = @open`,
      { boss: boss.user.id, late: late.number, open: open.number },
    );
    const { body } = await boss.get('/api/reports?days=30').expect(200);
    expect(body.now).toEqual({ active: 1, unassigned: 1, waiting: 0, overdue: 1 });
    expect(body.period).toMatchObject({ created: 3, resolved: 2, resolvedOnTime: 0.5, respondedOnTime: 1 });
    expect(body.period.averageMinutes).toBeCloseTo(120, 0);
    expect(body.byAgent[0]).toMatchObject({ name: 'Jefa', active: 0, resolved: 2, onTime: 0.5 });
    expect(body.trend).toHaveLength(12);
    expect(body.trend.at(-1)).toMatchObject({ created: 3, resolved: 2 });
    const overdue = await boss.get('/api/tickets?overdue=true').expect(200);
    expect(overdue.body.items.map((i) => i.number).sort()).toEqual([late.number, open.number]);
  });

  it('el CSV neutraliza fórmulas y la exportación queda registrada', async () => {
    await t.addTicket(requester, { subject: '=HYPERLINK("http://malo")' });
    await t.addTicket(requester, { subject: 'Falla;=1+41;x' });
    const res = await admin.get('/api/reports/tickets.csv').expect(200);
    expect(res.text).toContain(`"'=HYPERLINK(""http://malo"")"`);
    // Con punto y coma como separador, lo que sigue a cada uno también inicia una celda.
    expect(res.text).toContain(`"Falla;'=1+41;x"`);
    const audit = await admin.get('/api/audit?action=report.exported').expect(200);
    expect(audit.body.total).toBe(1);
  });
});
