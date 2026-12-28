import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sql from 'mssql';

const DIRECTORY = join(import.meta.dirname, '../migrations');

// Permisos de la cuenta de la aplicación. No puede cambiar tablas ni la política de aislamiento, y
// los mensajes y la auditoría solo se leen y agregan. Donde se listan columnas, solo esas cambian:
// ninguna fila puede pasar de una empresa a otra.
const GRANTS = {
  companies: 'SELECT, INSERT, UPDATE (name, active, next_ticket_number)',
  users: 'SELECT, INSERT, UPDATE (name, role, password_hash, must_change_password, active)',
  login_attempts: 'SELECT, INSERT, UPDATE, DELETE',
  sessions: 'SELECT, INSERT, UPDATE (last_seen_at), DELETE',
  categories: 'SELECT, INSERT, UPDATE (name, active)',
  sla_policies: 'SELECT, INSERT, UPDATE (response_minutes, resolve_minutes)',
  tickets: `SELECT, INSERT, UPDATE (status, priority, category_id, assignee_id, updated_at,
    first_response_at, response_due_at, resolve_due_at, stopped_at, paused_ms, resolved_at, revision)`,
  ticket_messages: 'SELECT, INSERT',
  audit_log: 'SELECT, INSERT',
};

/**
 * Crea la base, aplica las migraciones pendientes y ajusta los permisos de la aplicación.
 * Se ejecuta con una cuenta administradora distinta de la que usa la API.
 */
export async function migrate({ admin, app }) {
  const master = await new sql.ConnectionPool({ ...admin, database: 'master' }).connect();
  try {
    // DDL no admite parámetros: QUOTENAME escapa los valores dentro del servidor.
    await master.request().input('database', app.database).batch(`
      IF DB_ID(@database) IS NULL
      BEGIN
        DECLARE @sql NVARCHAR(MAX) = N'CREATE DATABASE ' + QUOTENAME(@database)
          -- No distingue mayúsculas ni tildes al buscar, pero sí la ñ.
          + N' COLLATE Modern_Spanish_100_CI_AI_SC; ALTER DATABASE ' + QUOTENAME(@database)
          -- Quien lee no bloquea a quien escribe.
          + N' SET READ_COMMITTED_SNAPSHOT ON; ALTER DATABASE ' + QUOTENAME(@database)
          -- Lo exige la verificación del libro mayor.
          + N' SET ALLOW_SNAPSHOT_ISOLATION ON;';
        EXEC (@sql);
      END`);
    await master.request().input('login', app.user).input('password', app.password).batch(`
      DECLARE @sql NVARCHAR(MAX) = IIF(SUSER_ID(@login) IS NULL, N'CREATE', N'ALTER')
        + N' LOGIN ' + QUOTENAME(@login) + N' WITH PASSWORD = ' + QUOTENAME(@password, '''');
      EXEC (@sql);`);
  } finally {
    await master.close();
  }

  const pool = await new sql.ConnectionPool({ ...admin, database: app.database }).connect();
  try {
    await pool.request().batch(`
      IF OBJECT_ID('dbo.schema_migrations') IS NULL
        CREATE TABLE schema_migrations (
          name VARCHAR(100) NOT NULL PRIMARY KEY,
          applied_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME())`);
    const { recordset } = await pool.request().query('SELECT name FROM schema_migrations');
    const applied = new Set(recordset.map((r) => r.name));
    const pending = (await readdir(DIRECTORY)).filter((f) => f.endsWith('.sql') && !applied.has(f)).sort();
    for (const name of pending) await apply(pool, name);

    await pool.request().input('login', app.user).batch(`
      IF USER_ID(@login) IS NULL
      BEGIN
        DECLARE @sql NVARCHAR(MAX) = N'CREATE USER ' + QUOTENAME(@login) + N' FOR LOGIN ' + QUOTENAME(@login);
        EXEC (@sql);
      END`);
    // La configuración ya restringe el nombre de la cuenta a letras, números y guion bajo.
    for (const [table, privileges] of Object.entries(GRANTS)) {
      await pool.request().batch(`GRANT ${privileges} ON dbo.${table} TO [${app.user}]`);
    }
    // Le permite comprobar al arrancar que la política de aislamiento está activa.
    await pool.request().batch(`GRANT VIEW DEFINITION ON SCHEMA::security TO [${app.user}]`);
    return pending;
  } finally {
    await pool.close();
  }
}

/** Cada migración se aplica completa o no se aplica. GO separa lotes, igual que en sqlcmd. */
async function apply(pool, name) {
  const text = await readFile(join(DIRECTORY, name), 'utf8');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  let aborted = false;
  tx.once('rollback', () => { aborted = true; });
  try {
    for (const batch of text.split(/^GO\s*$/m)) await tx.request().batch(batch);
    await tx.request().input('name', name).query('INSERT INTO schema_migrations (name) VALUES (@name)');
    await tx.commit();
  } catch (error) {
    if (!aborted) await tx.rollback();
    throw new Error(`Falló la migración ${name}: ${error.message}`, { cause: error });
  }
}
