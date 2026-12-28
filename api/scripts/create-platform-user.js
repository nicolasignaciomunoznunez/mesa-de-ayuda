import { createDb, isDuplicate } from '../src/db.js';
import { record } from '../src/lib/audit.js';
import { hashPassword, temporaryPassword } from '../src/lib/passwords.js';
import { loadScriptConfig } from './env.js';

const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(' ');
if (!email?.includes('@') || !name) {
  console.error('Uso: npm run user:platform -- correo@ejemplo.cl Nombre Apellido');
  process.exit(1);
}

// La base solo acepta cuentas de plataforma desde la cuenta administradora.
const db = await createDb(loadScriptConfig().admin);
const password = temporaryPassword();
try {
  const passwordHash = await hashPassword(password);
  await db.forIdentity().transaction(async (tx) => {
    const { id } = await tx.one(
      `INSERT INTO users (email, name, role, password_hash)
       OUTPUT inserted.id VALUES (@email, @name, 'platform', @passwordHash)`,
      { email: email.toLowerCase(), name, passwordHash },
    );
    await record(tx, { action: 'user.created', entity: 'user', entityId: id, details: { role: 'platform', source: 'cli' } });
  });
  console.log(`Cuenta creada. Ingresa con:\n  Empresa: plataforma\n  Correo: ${email}\n  Contraseña temporal: ${password}`);
} catch (error) {
  if (!isDuplicate(error)) throw error;
  console.error('Ya existe una cuenta de plataforma con ese correo');
  process.exitCode = 1;
} finally {
  await db.close();
}
