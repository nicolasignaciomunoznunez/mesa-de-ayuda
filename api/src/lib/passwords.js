import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { z } from 'zod';

// Parámetros mínimos recomendados por OWASP para Argon2id (19 MiB, 2 iteraciones, 1 hilo).
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

// Se verifica contra este hash cuando la cuenta no existe, para que la respuesta tarde lo mismo.
const DUMMY_HASH = await argon2.hash(randomBytes(32), OPTIONS);

export const hashPassword = (password) => argon2.hash(password, OPTIONS);

export async function verifyPassword(hash, password) {
  const matches = await argon2.verify(hash ?? DUMMY_HASH, password);
  return hash ? matches : false;
}

export const temporaryPassword = () => randomBytes(12).toString('base64url');

/** NIST SP 800-63B: importa el largo, no obligar a mezclar símbolos. */
export const newPasswordSchema = z
  .string()
  .min(12, 'Usa al menos 12 caracteres')
  .max(128, 'Usa como máximo 128 caracteres')
  .refine((v) => new Set(v).size >= 5, 'Usa una contraseña menos repetitiva');
