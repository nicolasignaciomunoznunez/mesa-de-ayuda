import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import sql from 'mssql';
import { pino } from 'pino';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db.js';
import { hashPassword } from '../src/lib/passwords.js';
import { migrate } from '../src/migrate.js';
import { createCompany } from '../src/modules/companies.js';

export const ORIGIN = 'http://localhost:5173';
// Al azar en cada ejecución: así no hay contraseñas escritas en el código, ni siquiera de prueba.
export const PASSWORD = randomBytes(12).toString('hex');
export const NEW_PASSWORD = randomBytes(12).toString('hex');

// Con un .env completo, las pruebas usan su misma cuenta administradora.
if (existsSync('.env')) process.loadEnvFile('.env');
const { env } = process;
const adminPassword = env.TEST_DB_ADMIN_PASSWORD ?? env.DB_ADMIN_PASSWORD;
if (!adminPassword) throw new Error('Define TEST_DB_ADMIN_PASSWORD, o DB_ADMIN_PASSWORD en .env');

const passwordHash = await hashPassword(PASSWORD);
const random = () => randomBytes(4).toString('hex');

/**
 * Levanta la app sobre una base propia, con la cuenta de permisos mínimos. Cada archivo de pruebas
 * usa la suya, así corren en paralelo sin pisarse.
 */
export async function startApp(overrides = {}) {
  const suffix = random();
  const admin = {
    server: env.TEST_DB_HOST ?? env.DB_HOST ?? '127.0.0.1',
    port: Number(env.TEST_DB_PORT ?? env.DB_PORT ?? 1433),
    user: env.TEST_DB_ADMIN_USER ?? env.DB_ADMIN_USER ?? 'sa',
    password: adminPassword,
    options: { encrypt: true, trustServerCertificate: true },
  };
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DB_HOST: admin.server,
    DB_PORT: String(admin.port),
    DB_NAME: `mesa_test_${suffix}`,
    DB_USER: `mesa_${suffix}`,
    DB_PASSWORD: `Aa1-${randomBytes(16).toString('hex')}`,
    LOGIN_RATE_LIMIT: '1000',
    API_RATE_LIMIT: '100000',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
  await migrate({ admin, app: config.db });

  const db = await createDb(config.db);
  // Conexión administradora: prepara escenarios que la app, por diseño, no puede crear. También
  // está sujeta a la política de aislamiento.
  const root = await createDb({ ...admin, database: config.db.database });
  const app = createApp({ db, config, logger: pino({ level: 'silent' }) });
  const client = () => request.agent(app).set('Origin', ORIGIN);

  const addCompany = (name = 'Empresa') =>
    root.forPlatform().transaction((tx) => createCompany(tx, { name, slug: `empresa-${random()}` }));

  async function addUser(company, role, overrides = {}) {
    const user = { email: `${role}-${random()}@ejemplo.cl`, name: `Persona ${role}`, mustChangePassword: false, ...overrides };
    const scope = company ? root.forCompany(company.id) : root.forIdentity();
    const { id } = await scope.one(
      `INSERT INTO users (company_id, email, name, role, password_hash, must_change_password)
       OUTPUT inserted.id VALUES (@companyId, @email, @name, @role, @passwordHash, @mustChangePassword)`,
      { companyId: company?.id ?? null, ...user, role, passwordHash },
    );
    return { ...user, id, role, company: company?.slug ?? 'plataforma' };
  }

  async function login(user) {
    const agent = client();
    const { company, email } = user;
    await agent.post('/api/auth/login').send({ company, email, password: PASSWORD }).expect(200);
    return Object.assign(agent, { user });
  }
  /** Crea una persona con ese rol y devuelve un cliente con la sesión iniciada. */
  const loginAs = async (company, role, overrides) => login(await addUser(company, role, overrides));

  async function addTicket(agent, fields = {}) {
    const res = await agent
      .post('/api/tickets')
      .send({ subject: 'No puedo entrar al correo', description: 'Me pide la clave cada vez', ...fields })
      .expect(201);
    return res.body.ticket;
  }

  async function stop() {
    await db.close();
    await root.close();
    const master = await new sql.ConnectionPool({ ...admin, database: 'master' }).connect();
    await master.request().batch(`DROP DATABASE ${config.db.database}; DROP LOGIN ${config.db.user};`);
    await master.close();
  }

  return { app, db, root, admin, config, client, addCompany, addUser, login, loginAs, addTicket, stop };
}
