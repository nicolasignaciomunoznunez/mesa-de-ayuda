export const PRIORITIES = ['urgent', 'high', 'normal', 'low'];
export const STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];

const TRANSITIONS = {
  staff: {
    open: ['in_progress', 'waiting', 'resolved'],
    in_progress: ['waiting', 'resolved'],
    waiting: ['in_progress', 'resolved'],
    resolved: ['closed', 'in_progress'],
    closed: [],
  },
  requester: {
    open: [],
    in_progress: [],
    waiting: [],
    resolved: ['closed', 'in_progress'],
    closed: [],
  },
};

export const isStaff = (user) => user.role === 'admin' || user.role === 'agent';

export const allowedTransitions = (user, status) => TRANSITIONS[isStaff(user) ? 'staff' : 'requester'][status];

/** En espera y resuelta exigen explicarle a la persona qué se necesita o cómo quedó. */
export const needsMessage = (user, to) => isStaff(user) && (to === 'waiting' || to === 'resolved');

const RUNNING = new Set(['open', 'in_progress']);

/**
 * Reloj de solución. Se detiene mientras se espera a quien solicitó y cuando se da por resuelta.
 * Al reanudarse, el plazo se corre por el tiempo que estuvo detenido: el equipo no pierde minutos
 * por una espera ajena, ni gana un plazo nuevo si la solución no funcionó.
 */
export function moveClock(ticket, to, now) {
  const stopped = ticket.stoppedAt;
  if (!RUNNING.has(to)) return { ...ticket, stoppedAt: stopped ?? now };
  if (!stopped) return ticket;
  const pause = now - stopped;
  return {
    ...ticket,
    stoppedAt: null,
    pausedMs: ticket.pausedMs + pause,
    resolveDueAt: new Date(ticket.resolveDueAt.getTime() + pause),
  };
}

/** Plazos de una solicitud según la política de su prioridad. */
export const dueDates = ({ createdAt, pausedMs = 0 }, policy) => ({
  responseDueAt: new Date(createdAt.getTime() + policy.responseMinutes * 60_000),
  resolveDueAt: new Date(createdAt.getTime() + policy.resolveMinutes * 60_000 + pausedMs),
});
