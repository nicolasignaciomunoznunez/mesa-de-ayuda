import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startApp } from './helpers.js';

let t, company;
beforeAll(async () => {
  t = await startApp();
  company = await t.addCompany();
});
afterAll(() => t?.stop());

const tryLogin = (user, password = PASSWORD) =>
  t.client().post('/api/auth/login').send({ company: user.company, email: user.email, password });

describe('ingreso', () => {
  it('entrega una cookie HttpOnly y SameSite=Strict, y no guarda el token en la base', async () => {
    const res = await tryLogin(await t.addUser(company, 'agent')).expect(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(res.body.user).toMatchObject({ role: 'agent', company: { slug: company.slug } });
    expect(JSON.stringify(res.body)).not.toMatch(/hash/i);

    const token = Buffer.from(/sid=([^;]+)/.exec(cookie)[1]);
    const found = await t.root.forIdentity().one('SELECT COUNT(*) AS n FROM sessions WHERE token_hash = @token', { token: token.subarray(0, 32) });
    expect(found.n).toBe(0);
  });

  it('responde igual si falla la empresa, el correo o la contraseña', async () => {
    const user = await t.addUser(company, 'agent');
    const other = await t.addCompany();
    const answers = await Promise.all([
      tryLogin(user, 'otra-clave-larga'),
      tryLogin({ ...user, email: 'nadie@ejemplo.cl' }),
      tryLogin({ ...user, company: other.slug }),
      tryLogin({ ...user, company: 'plataforma' }),
    ]);
    for (const res of answers) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(answers[0].body);
    }
  });

  it('bloquea tras cinco fallos y no revela el bloqueo', async () => {
    const user = await t.addUser(company, 'agent');
    for (let i = 0; i < 5; i++) await tryLogin(user, 'otra-clave-larga').expect(401);
    const res = await tryLogin(user).expect(401);
    expect(res.body.error.message).toBe('Empresa, correo o contraseña incorrectos');
  });

  it('suspender la empresa corta el acceso de inmediato', async () => {
    const suspended = await t.addCompany();
    const agent = await t.loginAs(suspended, 'agent');
    const platform = await t.loginAs(null, 'platform');
    await platform.patch(`/api/companies/${suspended.id}`).send({ active: false }).expect(200);
    await agent.get('/api/auth/me').expect(401);
    await tryLogin(agent.user).expect(401);
    await platform.patch(`/api/companies/${suspended.id}`).send({ active: true }).expect(200);
    await tryLogin(agent.user).expect(200);
  });

  it('cambiar la contraseña cierra las demás sesiones', async () => {
    const user = await t.addUser(company, 'agent');
    const [first, second] = [await t.login(user), await t.login(user)];
    await first.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'otra-frase-bien-larga' }).expect(200);
    await second.get('/api/auth/me').expect(401);
    await first.get('/api/auth/me').expect(200);
  });

  it('con contraseña temporal solo se puede cambiarla', async () => {
    const agent = await t.loginAs(company, 'agent', { mustChangePassword: true });
    const res = await agent.get('/api/tickets').expect(403);
    expect(res.body.error.code).toBe('password_change_required');
    await agent.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'otra-frase-bien-larga' }).expect(200);
    await agent.get('/api/tickets').expect(200);
  });

  it('rechaza escrituras desde otro origen', async () => {
    const agent = await t.loginAs(company, 'agent');
    await agent.post('/api/tickets').set('Origin', 'https://malicioso.example').send({ subject: 'a', description: 'b' }).expect(403);
  });

  it('limita los intentos por dirección', async () => {
    const limited = await startApp({ LOGIN_RATE_LIMIT: '2' });
    try {
      const attempt = () => limited.client().post('/api/auth/login').send({ company: 'x', email: 'a@b.cl', password: 'x' });
      await attempt().expect(401);
      await attempt().expect(401);
      await attempt().expect(429);
    } finally {
      await limited.stop();
    }
  });
});

describe('plataforma', () => {
  it('crea una empresa cuya administración puede ingresar y tiene todo listo', async () => {
    const platform = await t.loginAs(null, 'platform');
    const admin = { name: 'Rosa Díaz', email: 'rosa@nueva.cl' };
    const { body } = await platform.post('/api/companies').send({ name: 'Nueva', slug: 'nueva', admin }).expect(201);
    await platform.post('/api/companies').send({ name: 'Otra', slug: 'nueva', admin }).expect(409);
    await platform.post('/api/companies').send({ name: 'Otra', slug: 'plataforma', admin }).expect(400);

    const agent = t.client();
    await agent.post('/api/auth/login').send({ company: 'nueva', email: admin.email, password: body.temporaryPassword }).expect(200);
    await agent.post('/api/auth/password')
      .send({ currentPassword: body.temporaryPassword, newPassword: 'otra-frase-bien-larga' }).expect(200);
    expect((await agent.get('/api/categories')).body.items.length).toBeGreaterThan(0);
    expect(Object.keys((await agent.get('/api/sla')).body.policies)).toHaveLength(4);
    await t.addTicket(agent);
    const audit = (await agent.get('/api/audit')).body.items;
    expect(audit.at(-1)).toMatchObject({ action: 'user.created', byPlatform: true, actorName: null });
  });

  it('no puede entrar a los datos de ninguna empresa', async () => {
    const platform = await t.loginAs(null, 'platform');
    for (const path of ['tickets', 'tickets/1', 'users', 'reports', 'audit', 'categories']) {
      await platform.get(`/api/${path}`).expect(403);
    }
  });

  it('una empresa no puede administrar empresas', async () => {
    const admin = await t.loginAs(company, 'admin');
    await admin.get('/api/companies').expect(403);
    await admin.patch(`/api/companies/${company.id}`).send({ active: true }).expect(403);
  });
});

describe('cuentas', () => {
  it('desactivar una cuenta cierra su sesión, y nadie se quita su propio acceso', async () => {
    const admin = await t.loginAs(company, 'admin');
    const agent = await t.loginAs(company, 'agent');
    await admin.patch(`/api/users/${agent.user.id}`).send({ active: false }).expect(200);
    await agent.get('/api/auth/me').expect(401);
    await admin.patch(`/api/users/${admin.user.id}`).send({ role: 'agent' }).expect(409);
  });

  it('no acepta el rol de plataforma ni campos no declarados', async () => {
    const admin = await t.loginAs(company, 'admin');
    const base = { email: 'z@ejemplo.cl', name: 'Z' };
    await admin.post('/api/users').send({ ...base, role: 'platform' }).expect(400);
    await admin.post('/api/users').send({ ...base, role: 'agent', companyId: 99 }).expect(400);
  });
});
