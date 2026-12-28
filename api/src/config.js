import { readFileSync } from 'node:fs';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    APP_ORIGIN: z.url().default('http://localhost:5173').transform((v) => new URL(v).origin),
    DB_HOST: z.string().default('127.0.0.1'),
    DB_PORT: z.coerce.number().int().default(1433),
    DB_NAME: z.string().regex(/^\w+$/).default('mesa_de_ayuda'),
    DB_USER: z.string().regex(/^\w+$/),
    DB_PASSWORD: z.string().min(1).max(128),
    // La conexión siempre va cifrada. Aceptar un certificado sin verificar solo es razonable si la
    // base está en la misma máquina o red privada.
    DB_TRUST_CERTIFICATE: bool.optional(),
    DB_TLS_CA_FILE: z.string().optional(),
    COOKIE_SECURE: bool.optional(),
    // Cantidad de proxies de confianza delante de la app; con 0 se ignora X-Forwarded-For.
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(20),
    API_RATE_LIMIT: z.coerce.number().int().positive().default(300),
    LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  })
  .transform((env) => ({
    env: env.NODE_ENV,
    port: env.PORT,
    origin: env.APP_ORIGIN,
    db: {
      server: env.DB_HOST,
      port: env.DB_PORT,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      options: {
        encrypt: true,
        trustServerCertificate: env.DB_TRUST_CERTIFICATE ?? env.NODE_ENV !== 'production',
        ...(env.DB_TLS_CA_FILE && { cryptoCredentialsDetails: { ca: readFileSync(env.DB_TLS_CA_FILE, 'utf8') } }),
      },
    },
    cookieSecure: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
    trustProxy: env.TRUST_PROXY,
    loginRateLimit: env.LOGIN_RATE_LIMIT,
    apiRateLimit: env.API_RATE_LIMIT,
    logLevel: env.LOG_LEVEL,
  }));

/** Valida el entorno al arrancar: es preferible no iniciar que iniciar mal configurado. */
export function loadConfig(env = process.env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuración no válida:\n${problems.join('\n')}`);
  }
  return result.data;
}
