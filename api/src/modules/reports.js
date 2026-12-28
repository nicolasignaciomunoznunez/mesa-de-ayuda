import { Router } from 'express';
import { z } from 'zod';
import { record } from '../lib/audit.js';
import { toCsv } from '../lib/csv.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { OVERDUE } from './tickets.js';

const query = z.strictObject({ days: z.enum(['30', '90', '365']).default('30').transform(Number) });
const EXPORT_LIMIT = 10_000;

// Minutos reales de trabajo: del registro a la solución, menos lo que el reloj estuvo detenido.
const WORK_MINUTES = '(DATEDIFF_BIG(MILLISECOND, t.created_at, t.stopped_at) - t.paused_ms) / 60000.0';
const LATE_RESPONSE = 'COALESCE(t.first_response_at, SYSUTCDATETIME()) > t.response_due_at';
const SINCE = 'DATEADD(DAY, -@days, SYSUTCDATETIME())';

const CSV_COLUMNS = [
  ['number', 'Número'], ['subject', 'Asunto'], ['status', 'Estado'], ['priority', 'Prioridad'],
  ['category', 'Categoría'], ['requester', 'Solicitante'], ['assignee', 'Responsable'],
  ['createdAt', 'Creada'], ['firstResponseAt', 'Primera respuesta'], ['resolvedAt', 'Resuelta'],
  ['resolveDueAt', 'Plazo de solución'], ['overdue', 'Fuera de plazo'],
];

export function reportsRouter() {
  const router = Router();
  router.use(requireRole('admin'));

  router.get('/', validate({ query }), async (req, res) => {
    const { days } = req.valid.query;
    const { db } = req;
    const [now, period, byCategory, byAgent, trend] = await Promise.all([
      db.one(
        `SELECT COUNT(*) AS active,
                COUNT(IIF(t.assignee_id IS NULL, 1, NULL)) AS unassigned,
                COUNT(IIF(t.status = 'waiting', 1, NULL)) AS waiting,
                COUNT(IIF(${OVERDUE}, 1, NULL)) AS overdue
           FROM tickets t WHERE t.status IN ('open', 'in_progress', 'waiting')`,
      ),
      db.one(
        `SELECT (SELECT COUNT(*) FROM tickets t WHERE t.created_at >= ${SINCE}) AS created,
                COUNT(*) AS resolved,
                AVG(IIF(${OVERDUE}, 0.0, 1.0)) AS resolvedOnTime,
                AVG(${WORK_MINUTES}) AS averageMinutes,
                (SELECT AVG(IIF(${LATE_RESPONSE}, 0.0, 1.0)) FROM tickets t
                  WHERE t.created_at >= ${SINCE}
                    -- Las que aún están a tiempo de responderse no cuentan ni a favor ni en contra.
                    AND (t.first_response_at IS NOT NULL OR t.response_due_at < SYSUTCDATETIME())) AS respondedOnTime
           FROM tickets t WHERE t.resolved_at >= ${SINCE}`,
        { days },
      ),
      db.all(
        `SELECT COALESCE(c.name, 'Sin categoría') AS name, COUNT(*) AS created
           FROM tickets t LEFT JOIN categories c ON c.id = t.category_id
          WHERE t.created_at >= ${SINCE} GROUP BY c.name ORDER BY created DESC, name`,
        { days },
      ),
      db.all(
        `SELECT u.id, u.name,
                COUNT(IIF(t.status IN ('open', 'in_progress', 'waiting'), 1, NULL)) AS active,
                COUNT(IIF(t.resolved_at >= ${SINCE}, 1, NULL)) AS resolved,
                AVG(CASE WHEN t.resolved_at >= ${SINCE} THEN ${WORK_MINUTES} END) AS averageMinutes,
                AVG(CASE WHEN t.resolved_at >= ${SINCE} THEN IIF(${OVERDUE}, 0.0, 1.0) END) AS onTime
           FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id
          WHERE u.role IN ('admin', 'agent') AND (u.active = 1 OR t.id IS NOT NULL)
          GROUP BY u.id, u.name ORDER BY resolved DESC, u.name`,
        { days },
      ),
      db.all(
        // Semanas móviles contadas hacia atrás desde ahora: la última siempre está completa.
        `SELECT DATEADD(DAY, -7 * (w.value + 1), SYSUTCDATETIME()) AS start,
                (SELECT COUNT(*) FROM tickets t WHERE t.created_at > DATEADD(DAY, -7 * (w.value + 1), SYSUTCDATETIME())
                                                  AND t.created_at <= DATEADD(DAY, -7 * w.value, SYSUTCDATETIME())) AS created,
                (SELECT COUNT(*) FROM tickets t WHERE t.resolved_at > DATEADD(DAY, -7 * (w.value + 1), SYSUTCDATETIME())
                                                  AND t.resolved_at <= DATEADD(DAY, -7 * w.value, SYSUTCDATETIME())) AS resolved
           FROM GENERATE_SERIES(0, 11) w ORDER BY w.value DESC`,
      ),
    ]);
    res.json({ now, period, byCategory, byAgent, trend });
  });

  router.get('/tickets.csv', validate({ query }), async (req, res) => {
    const { days } = req.valid.query;
    const rows = await req.db.transaction(async (tx) => {
      const found = await tx.all(
        `SELECT TOP (${EXPORT_LIMIT}) t.number, t.subject, t.status, t.priority, c.name AS category,
                r.name AS requester, a.name AS assignee, t.created_at AS createdAt,
                t.first_response_at AS firstResponseAt, t.resolved_at AS resolvedAt,
                t.resolve_due_at AS resolveDueAt, IIF(${OVERDUE}, 'Sí', 'No') AS overdue
           FROM tickets t
           JOIN users r ON r.id = t.requester_id
           LEFT JOIN users a ON a.id = t.assignee_id
           LEFT JOIN categories c ON c.id = t.category_id
          WHERE t.created_at >= ${SINCE} ORDER BY t.number DESC`,
        { days },
      );
      await record(tx, {
        actorId: req.user.id, action: 'report.exported', entity: 'report', details: { days, rows: found.length }, ip: req.ip,
      });
      return found;
    });
    res.type('text/csv').attachment('solicitudes.csv').send(toCsv(CSV_COLUMNS, rows));
  });

  return router;
}
