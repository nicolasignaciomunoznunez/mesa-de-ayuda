import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { Options, PageHeader, Pager, QueryView } from '../components/ui.jsx';
import { api, queryString } from '../lib/api.js';
import { ACTION, formatDateTime, PRIORITY, ROLE, STATUS } from '../lib/labels.js';

const PAGE_SIZE = 30;

/** Resumen legible de lo que cambió; los campos sin traducción se omiten. */
function describe({ action, details: d }) {
  if (action === 'sla.updated') return '';
  return [
    d.number && `N.º ${d.number}`,
    d.from && `de «${STATUS[d.from]}» a «${STATUS[d.to]}»`,
    d.priority && `prioridad ${PRIORITY[d.priority].toLowerCase()}`,
    'assigneeId' in d && 'responsable',
    'categoryId' in d && 'categoría',
    d.name,
    d.email,
    d.role && ROLE[d.role],
    d.active === false && 'sin acceso',
    d.active === true && 'con acceso',
    d.rows !== undefined && `${d.rows} filas`,
  ].filter(Boolean).join(', ');
}

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const action = params.get('action') ?? '';
  const page = Number(params.get('page') ?? 1);
  const query = queryString({ action, page, pageSize: PAGE_SIZE });
  const audit = useQuery({ queryKey: ['audit', query], queryFn: () => api(`/audit?${query}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Auditoría">
        <select aria-label="Movimiento" value={action} onChange={(e) => setParams(e.target.value ? { action: e.target.value } : {})}>
          <option value="">Todos los movimientos</option>
          <Options labels={ACTION} />
        </select>
      </PageHeader>
      <QueryView query={audit}>
        {({ items, total }) => items.length === 0 ? <div className="empty"><p>No hay movimientos de este tipo.</p></div> : (
          <div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Fecha</th><th>Quién</th><th>Qué hizo</th><th>Detalle</th><th>Dirección IP</th></tr></thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.id}>
                      <td className="nowrap">{formatDateTime(a.createdAt)}</td>
                      <td>{a.actorName ?? (a.byPlatform ? 'Plataforma' : 'Sin identificar')}</td>
                      <td>{ACTION[a.action] ?? a.action}</td>
                      <td>{describe(a)}</td>
                      <td className="nowrap muted">{a.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={(p) => setParams({ ...(action && { action }), page: String(p) })} />
          </div>
        )}
      </QueryView>
      <p className="muted">SQL Server guarda estos movimientos en un libro mayor: no se pueden editar ni borrar, tampoco desde la cuenta administradora.</p>
    </>
  );
}
