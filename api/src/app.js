import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { pinoHttp } from 'pino-http';
import { createSessions } from './lib/sessions.js';
import { companyScope, requireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { csrfGuard, limiter, securityHeaders } from './middleware/security.js';
import { auditRouter } from './modules/audit.js';
import { authRouter } from './modules/auth.js';
import { categoriesRouter } from './modules/categories.js';
import { companiesRouter } from './modules/companies.js';
import { reportsRouter } from './modules/reports.js';
import { slaRouter } from './modules/sla.js';
import { ticketsRouter } from './modules/tickets.js';
import { usersRouter } from './modules/users.js';

const WEB_DIST = join(import.meta.dirname, '../../web/dist');

export function createApp({ db, config, logger }) {
  const sessions = createSessions({ db, secure: config.cookieSecure });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    pinoHttp({
      logger,
      genReqId: () => randomUUID(),
      // Lista cerrada de campos: así una cookie o contraseña no puede llegar al registro.
      serializers: { req: ({ id, method, url }) => ({ id, method, url: url.split('?')[0] }), res: ({ statusCode }) => ({ statusCode }) },
    }),
  );
  app.use(securityHeaders(config));

  app.get('/api/health', async (_req, res) => {
    await db.forIdentity().one('SELECT 1 AS ok');
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(limiter(config.apiRateLimit, 60_000));
  api.use(csrfGuard(config.origin));
  api.use(cookieParser());
  api.use(express.json({ limit: '100kb' }));

  api.use('/auth', authRouter({ db, sessions, config }));
  api.use(requireAuth(sessions));
  api.use('/companies', companiesRouter({ db }));

  // Desde aquí los módulos no reciben `db`: solo tienen el acceso ya limitado a su empresa.
  api.use(companyScope(db));
  api.use('/tickets', ticketsRouter());
  api.use('/categories', categoriesRouter());
  api.use('/sla', slaRouter());
  api.use('/users', usersRouter({ sessions }));
  api.use('/reports', reportsRouter());
  api.use('/audit', auditRouter());
  api.use(notFoundHandler);
  app.use('/api', api);

  if (existsSync(WEB_DIST)) {
    app.use(express.static(WEB_DIST, { index: false }));
    // Las rutas de la web las resuelve React.
    app.get('/{*path}', (_req, res) => res.sendFile(join(WEB_DIST, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
