import sql from 'mssql';

/**
 * Acceso a SQL Server con el alcance declarado en cada sentencia.
 *
 * No existe una forma de consultar sin alcance: se elige `forCompany`, `forIdentity` o
 * `forPlatform`, y cada sentencia fija su SESSION_CONTEXT en el mismo lote en que se ejecuta. Así
 * una conexión reutilizada del pool nunca arrastra la empresa de la solicitud anterior.
 */
export async function createDb(options) {
  const pool = await new sql.ConnectionPool({ ...options, pool: { max: 10, min: 0 } }).connect();
  // Sin este oyente, una conexión inactiva que se corta terminaría el proceso.
  pool.on('error', () => {});

  const scoped = (scope, companyId) => ({
    ...wrap(() => pool.request(), scope, companyId),
    transaction: (work) => transaction(work, scope, companyId),
  });

  return {
    /** Datos de una sola empresa. */
    forCompany: (companyId) => {
      if (!Number.isInteger(companyId)) throw new TypeError('Falta la empresa de la consulta');
      return scoped('company', companyId);
    },
    /** Ingreso y sesiones: puede leer cuentas y empresas, y nada más. */
    forIdentity: (companyId = null) => scoped('identity', companyId),
    /** Operación de la plataforma: solo la lista de empresas. */
    forPlatform: () => scoped('platform', null),
    close: () => pool.close(),
  };

  async function transaction(work, scope, companyId) {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    // Un error grave hace que SQL Server revierta por su cuenta, y repetirlo fallaría.
    let aborted = false;
    tx.once('rollback', () => { aborted = true; });
    try {
      const within = (nextScope, nextCompany) => ({
        ...wrap(() => tx.request(), nextScope, nextCompany),
        asCompany: (id) => within('company', id),
      });
      const result = await work(within(scope, companyId));
      await tx.commit();
      return result;
    } catch (error) {
      if (!aborted) await tx.rollback();
      throw error;
    }
  }
}

const SET_SCOPE = `EXEC sp_set_session_context N'company_id', @ctx_company;
EXEC sp_set_session_context N'scope', @ctx_scope;
`;

function wrap(newRequest, scope, companyId) {
  const run = async (text, params = {}) => {
    const request = newRequest()
      .input('ctx_company', sql.Int, companyId)
      .input('ctx_scope', sql.VarChar(10), scope);
    for (const [name, value] of Object.entries(params)) {
      // El tipo por defecto de las fechas es DATETIME, que redondea a 3 ms.
      if (value instanceof Date) request.input(name, sql.DateTime2(3), value);
      else request.input(name, value);
    }
    const result = await request.query(SET_SCOPE + text);
    return { rows: result.recordset ?? [], affected: result.rowsAffected.at(-1) ?? 0 };
  };
  const all = async (text, params) => (await run(text, params)).rows;
  return { companyId, run, all, one: async (text, params) => (await all(text, params))[0] ?? null };
}

/** La API no atiende si la política de aislamiento no existe o alguien la desactivó. */
export async function assertIsolation(db) {
  const policy = await db.forIdentity().one(
    "SELECT is_enabled AS enabled FROM sys.security_policies WHERE name = 'company_isolation'",
  );
  if (!policy?.enabled) throw new Error('La política de aislamiento por empresa no está activa');
}

/** Violación de una restricción o índice único. */
export const isDuplicate = (error) => error.number === 2627 || error.number === 2601;
