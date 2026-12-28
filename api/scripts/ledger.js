import { readFile } from 'node:fs/promises';
import sql from 'mssql';
import { loadScriptConfig } from './env.js';

/**
 * Integridad de la auditoría con el libro mayor de SQL Server.
 *
 *   digest            imprime el resumen actual; guárdalo fuera de la base
 *   verify <archivo>  recalcula la cadena completa y la compara con ese resumen
 */
const [command, file] = process.argv.slice(2);
if (command !== 'digest' && !(command === 'verify' && file)) {
  console.error('Uso: npm run db:ledger -- digest > resumen.json\n     npm run db:ledger -- verify resumen.json');
  process.exit(1);
}

const pool = await new sql.ConnectionPool(loadScriptConfig().admin).connect();
try {
  if (command === 'digest') {
    const { recordset } = await pool.request().execute('sp_generate_database_ledger_digest');
    console.log(Object.values(recordset[0])[0]);
  } else {
    const text = await readFile(file, 'utf8');
    // npm antepone líneas propias si no se usó --silent.
    const digests = text.slice(text.indexOf('{'));
    await pool.request().input('digests', sql.NVarChar(sql.MAX), digests).execute('sp_verify_database_ledger');
    console.log('Auditoría íntegra: coincide con el resumen guardado');
  }
} catch (error) {
  if (command !== 'verify' || !(error instanceof sql.RequestError)) throw error;
  console.error(`La auditoría NO coincide con el resumen guardado: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.close();
}
