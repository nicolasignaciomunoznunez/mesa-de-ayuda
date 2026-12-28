import { loadConfig } from '../src/config.js';

/** Configuración de la API más las credenciales administradoras, que la API nunca recibe. */
export function loadScriptConfig() {
  const config = loadConfig();
  const { DB_ADMIN_USER: user, DB_ADMIN_PASSWORD: password } = process.env;
  if (!user || !password) throw new Error('Faltan DB_ADMIN_USER y DB_ADMIN_PASSWORD');
  return { config, admin: { ...config.db, user, password } };
}
