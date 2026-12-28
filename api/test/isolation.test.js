import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertIsolation, createDb } from '../src/db.js';
import { startApp } from './helpers.js';

let t, north, south, adminNorth, adminSouth, ticketSouth;

beforeAll(async () => {
  t = await startApp();
  north = await t.addCompany('Norte');
  south = await t.addCompany('Sur');
  adminNorth = await t.loginAs(north, 'admin');
  adminSouth = await t.loginAs(south, 'admin');
  await t.addTicket(adminNorth, { subject: 'Del norte' });
  await t.addTicket(adminSouth, { subject: 'Del sur' });
  ticketSouth = await t.addTicket(adminSouth, { subject: 'Segunda del sur' });
});
afterAll(() => t?.stop());

describe('en la base de datos', () => {
  it('toda tabla con company_id está cubierta al leer y al insertar', async () => {
    const uncovered = await t.root.forIdentity().all(`
      SELECT tb.name FROM sys.tables tb
        JOIN sys.columns c ON c.object_id = tb.object_id AND c.name = 'company_id'
       WHERE 2 <> (SELECT COUNT(*) FROM sys.security_predicates p
                    WHERE p.target_object_id = tb.object_id
                      AND (p.predicate_type_desc = 'FILTER' OR p.operation_desc = 'AFTER INSERT'))`);
    expect(uncovered).toEqual([]);
  });

  it('una consulta sin WHERE solo devuelve filas de la empresa', async () => {
    for (const table of ['users', 'categories', 'sla_policies', 'tickets', 'ticket_messages', 'audit_log']) {
      const rows = await t.db.forCompany(north.id).all(`SELECT company_id AS companyId FROM ${table}`);
      expect(rows.every((r) => r.companyId === north.id), table).toBe(true);
    }
    expect(await t.db.forCompany(north.id).all('SELECT subject FROM tickets')).toEqual([{ subject: 'Del norte' }]);
  });

  it('una conexión reutilizada no arrastra la empresa anterior', async () => {
    const counts = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        t.db.forCompany(i % 2 ? north.id : south.id).one('SELECT COUNT(*) AS n FROM tickets').then((r) => [i % 2, r.n])),
    );
    for (const [isNorth, n] of counts) expect(n).toBe(isNorth ? 1 : 2);
  });

  it('modificar sin WHERE no toca las filas ajenas', async () => {
    const { affected } = await t.db.forCompany(north.id).run("UPDATE tickets SET priority = 'low'");
    expect(affected).toBe(1);
    const others = await t.db.forCompany(south.id).all('SELECT DISTINCT priority FROM tickets');
    expect(others).toEqual([{ priority: 'normal' }]);
  });

  it('no se puede insertar para otra empresa', async () => {
    await expect(
      t.db.forCompany(north.id).run("INSERT INTO categories (company_id, name) VALUES (@id, 'Intrusa')", { id: south.id }),
    ).rejects.toThrow(/block predicate/);
  });

  it('la cuenta de la API no puede trasladar filas ni desactivar la política', async () => {
    const db = t.db.forCompany(north.id);
    await expect(db.run('UPDATE tickets SET company_id = @id', { id: south.id })).rejects.toThrow(/permission/i);
    await expect(db.run('ALTER SECURITY POLICY security.company_isolation WITH (STATE = OFF)')).rejects.toThrow();
    await expect(db.run('UPDATE audit_log SET ip = NULL')).rejects.toThrow();
    await expect(db.run('DELETE FROM ticket_messages')).rejects.toThrow(/permission/i);
  });

  it('la cuenta de la API no puede crear cuentas de plataforma', async () => {
    await expect(
      t.db.forIdentity().run("INSERT INTO users (email, name, role, password_hash) VALUES ('x@x.cl', 'X', 'platform', 'x')"),
    ).rejects.toThrow(/block predicate/);
  });

  it('el alcance de ingreso no puede modificar cuentas de una empresa', async () => {
    await expect(
      t.db.forIdentity().run('UPDATE users SET active = 0 WHERE company_id IS NOT NULL'),
    ).rejects.toThrow(/block predicate/);
  });

  it('las claves foráneas rechazan mezclar empresas aunque la política no actúe', async () => {
    const { id: foreign } = await t.db.forCompany(south.id).one('SELECT TOP 1 id FROM categories');
    await expect(
      t.db.forCompany(north.id).run('UPDATE tickets SET category_id = @foreign', { foreign }),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it('el alcance de plataforma ve las empresas, no su contenido', async () => {
    const platform = t.db.forPlatform();
    expect((await platform.all('SELECT id FROM companies')).length).toBe(2);
    for (const table of ['users', 'categories', 'tickets', 'ticket_messages']) {
      expect(await platform.all(`SELECT * FROM ${table}`), table).toEqual([]);
    }
  });

  it('exige indicar la empresa y no arranca con la política desactivada', async () => {
    expect(() => t.db.forCompany(undefined)).toThrow();
    await assertIsolation(t.db);

    const other = await startApp();
    try {
      await other.root.forIdentity().run('ALTER SECURITY POLICY security.company_isolation WITH (STATE = OFF)');
      await expect(assertIsolation(other.db)).rejects.toThrow(/aislamiento/);
    } finally {
      await other.stop();
    }
  });

  it('el libro mayor rechaza cambios incluso de la cuenta administradora', async () => {
    const root = await createDb({ ...t.admin, database: t.config.db.database });
    try {
      await expect(root.forCompany(north.id).run('DELETE FROM audit_log')).rejects.toThrow();
      await expect(root.forCompany(north.id).run("UPDATE audit_log SET action = 'x.y'")).rejects.toThrow();
    } finally {
      await root.close();
    }
  });
});

describe('en la API', () => {
  it('cada empresa lleva su propia numeración', () => expect(ticketSouth.number).toBe(2));

  it('una solicitud de otra empresa no existe', async () => {
    await adminNorth.get('/api/tickets/2').expect(404);
    await adminNorth.patch('/api/tickets/2').send({ revision: 1, priority: 'low' }).expect(404);
    await adminNorth.post('/api/tickets/2/messages').send({ body: 'Hola' }).expect(404);
    const { body } = await adminNorth.get('/api/tickets?search=sur').expect(200);
    expect(body).toEqual({ items: [], total: 0 });
  });

  it('no se puede asignar a una persona ni usar una categoría de otra empresa', async () => {
    const { body } = await adminSouth.get('/api/categories');
    await adminNorth.patch('/api/tickets/1').send({ revision: 1, assigneeId: adminSouth.user.id }).expect(400);
    await adminNorth.patch('/api/tickets/1').send({ revision: 1, categoryId: body.items[0].id }).expect(400);
    await adminNorth.post('/api/tickets')
      .send({ subject: 'a', description: 'b', requesterId: adminSouth.user.id }).expect(400);
  });

  it('no se pueden administrar cuentas ni categorías de otra empresa', async () => {
    const { body } = await adminSouth.get('/api/categories');
    await adminNorth.patch(`/api/categories/${body.items[0].id}`).send({ active: false }).expect(404);
    await adminNorth.patch(`/api/users/${adminSouth.user.id}`).send({ active: false }).expect(404);
    await adminNorth.post(`/api/users/${adminSouth.user.id}/reset-password`).expect(404);
    await adminSouth.get('/api/auth/me').expect(200);
  });

  it('usuarios, auditoría, reportes y CSV muestran solo lo propio', async () => {
    const users = await adminNorth.get('/api/users').expect(200);
    expect(users.body.items.map((u) => u.id)).toEqual([adminNorth.user.id]);
    const audit = await adminNorth.get('/api/audit?pageSize=100').expect(200);
    expect(audit.body.items.every((a) => a.actorName === adminNorth.user.name && a.entityId !== adminSouth.user.id)).toBe(true);
    const reports = await adminNorth.get('/api/reports').expect(200);
    expect(reports.body.period.created).toBe(1);
    const csv = await adminNorth.get('/api/reports/tickets.csv').expect(200);
    expect(csv.text).toContain('Del norte');
    expect(csv.text).not.toContain('sur');
  });

  it('el mismo correo puede existir en dos empresas sin que una lo sepa de la otra', async () => {
    const person = { email: 'ana@ejemplo.cl', name: 'Ana', role: 'agent' };
    await adminNorth.post('/api/users').send(person).expect(201);
    await adminSouth.post('/api/users').send(person).expect(201);
    await adminSouth.post('/api/users').send(person).expect(409);
  });
});
