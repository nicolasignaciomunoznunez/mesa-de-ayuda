import { ipKeyGenerator } from 'express-rate-limit';

const WINDOW_MINUTES = 15;
const MAX_PER_ADDRESS = 5;
/** Tope de la cuenta completa, para quien reparte los intentos entre muchas direcciones. */
const MAX_PER_ACCOUNT = 50;
/** Una dirección desde la que la persona ingresó hace poco no se ve afectada por el tope de la cuenta. */
const FAMILIAR_DAYS = 30;
const ACCOUNT = '*';

// En IPv6 una sola conexión dispone de millones de direcciones: se agrupan por red.
const addressOf = (ip) => ipKeyGenerator(ip);

/** Lee la cuenta y la reserva hasta el fin de la transacción: ordena los ingresos simultáneos. */
export const lockAccount = (tx, id) =>
  tx.one('SELECT password_hash AS passwordHash, active FROM users WITH (UPDLOCK) WHERE id = @id', { id });

/**
 * Descuenta un intento antes de verificar la contraseña y dice si estaba disponible. Si se contara
 * después, los intentos enviados a la vez pasarían todos antes de que se anote el primer fallo.
 */
export async function takeAttempt(db, { userId, ip }) {
  const address = addressOf(ip);
  return db.transaction(async (tx) => {
    await lockAccount(tx, userId);
    const rows = await tx.all(
      `SELECT address, IIF(window_ends_at > SYSUTCDATETIME(), attempts, 0) AS attempts,
              IIF(last_success_at > DATEADD(DAY, ${-FAMILIAR_DAYS}, SYSUTCDATETIME()), 1, 0) AS familiar
         FROM login_attempts WHERE user_id = @userId AND address IN (@address, '${ACCOUNT}')`,
      { userId, address },
    );
    const own = rows.find((r) => r.address === address);
    const account = rows.find((r) => r.address === ACCOUNT);
    if (own?.attempts >= MAX_PER_ADDRESS) return false;
    if (account?.attempts >= MAX_PER_ACCOUNT && !own?.familiar) return false;

    for (const [key, row] of [[address, own], [ACCOUNT, account]]) {
      // La ventana empieza con el primer intento y no se extiende con los siguientes.
      await tx.run(
        row
          ? `UPDATE login_attempts
                SET attempts = @attempts,
                    window_ends_at = IIF(@attempts = 1, DATEADD(MINUTE, ${WINDOW_MINUTES}, SYSUTCDATETIME()), window_ends_at)
              WHERE user_id = @userId AND address = @key`
          : `INSERT INTO login_attempts (user_id, address, attempts, window_ends_at)
             VALUES (@userId, @key, @attempts, DATEADD(MINUTE, ${WINDOW_MINUTES}, SYSUTCDATETIME()))`,
        { userId, key, attempts: (row?.attempts ?? 0) + 1 },
      );
    }
    return true;
  });
}

/** Devuelve el intento de un ingreso correcto y recuerda la dirección. */
export const returnAttempt = (tx, { userId, ip }) =>
  tx.run(
    `UPDATE login_attempts SET attempts = 0, last_success_at = SYSUTCDATETIME()
      WHERE user_id = @userId AND address = @address;
     UPDATE login_attempts SET attempts = attempts - 1
      WHERE user_id = @userId AND address = '${ACCOUNT}' AND attempts > 0;
     DELETE FROM login_attempts
      WHERE window_ends_at < SYSUTCDATETIME()
        AND (last_success_at IS NULL OR last_success_at < DATEADD(DAY, ${-FAMILIAR_DAYS}, SYSUTCDATETIME()))`,
    { userId, address: addressOf(ip) },
  );

export const clearAttempts = (tx, userId) =>
  tx.run('DELETE FROM login_attempts WHERE user_id = @userId', { userId });
