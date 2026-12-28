export const STATUS = {
  open: 'Nueva', in_progress: 'En atención', waiting: 'En espera', resolved: 'Resuelta', closed: 'Cerrada',
};
export const PRIORITY = { urgent: 'Urgente', high: 'Alta', normal: 'Normal', low: 'Baja' };
export const ROLE = {
  admin: 'Administración', agent: 'Atención', requester: 'Solicitante', platform: 'Plataforma',
};
export const COMPANY_ROLE = { admin: ROLE.admin, agent: ROLE.agent, requester: ROLE.requester };

export const ACTION = {
  'auth.login': 'Inició sesión',
  'auth.login_failed': 'Falló un inicio de sesión',
  'auth.password_changed': 'Cambió su contraseña',
  'user.created': 'Creó una cuenta',
  'user.updated': 'Modificó una cuenta',
  'user.password_reset': 'Reinició una contraseña',
  'category.created': 'Creó una categoría',
  'category.updated': 'Modificó una categoría',
  'sla.updated': 'Cambió los plazos',
  'ticket.created': 'Creó una solicitud',
  'ticket.updated': 'Modificó una solicitud',
  'ticket.status_changed': 'Cambió el estado de una solicitud',
  'report.exported': 'Exportó solicitudes',
  'demo.seeded': 'Cargó los datos de demostración',
};

/** Verbo de cada cambio de estado, según de dónde viene y quién lo hace. */
export function transitionLabel(from, to, staff) {
  if (to === 'in_progress') {
    if (from === 'resolved') return staff ? 'Reabrir' : 'Sigue sin funcionar';
    return from === 'waiting' ? 'Retomar' : 'Atender';
  }
  return { waiting: 'Pedir información', resolved: 'Resolver', closed: staff ? 'Cerrar' : 'Confirmar solución' }[to];
}

const dateFormat = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDate = (value) => dateFormat.format(new Date(value));
export const formatDateTime = (value) => dateTimeFormat.format(new Date(value));

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Duración con una sola unidad: basta para decidir qué atender. */
export function formatDuration(minutes) {
  if (minutes < 1) return 'menos de un minuto';
  if (minutes < 60) return plural(Math.floor(minutes), 'minuto');
  if (minutes < 48 * 60) return plural(Math.floor(minutes / 60), 'hora');
  return plural(Math.floor(minutes / 1440), 'día');
}

/** Estado del plazo de solución, en palabras. */
export function describeDue({ status, overdue, resolveDueAt, stoppedAt }) {
  if (status === 'resolved' || status === 'closed') return overdue ? 'Resuelta fuera de plazo' : 'Resuelta a tiempo';
  const minutes = Math.abs(new Date(resolveDueAt) - new Date(stoppedAt ?? Date.now())) / 60_000;
  if (status === 'waiting') return overdue ? 'En pausa, ya vencida' : `En pausa, quedan ${formatDuration(minutes)}`;
  return overdue ? `Venció hace ${formatDuration(minutes)}` : `Vence en ${formatDuration(minutes)}`;
}

/** Fracción del plazo de solución ya usada: 1 es el vencimiento. */
export function deadlineUsed({ createdAt, stoppedAt, resolveDueAt }) {
  const start = new Date(createdAt);
  return (new Date(stoppedAt ?? Date.now()) - start) / (new Date(resolveDueAt) - start);
}

export const percent = (ratio) => (ratio === null ? 'Sin datos' : `${Math.round(ratio * 100)} %`);
