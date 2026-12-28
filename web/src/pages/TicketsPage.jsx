import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { Deadline, Options, PageHeader, Pager, Priority, QueryView, Status } from '../components/ui.jsx';
import { api, queryString } from '../lib/api.js';
import { PRIORITY, STATUS } from '../lib/labels.js';
import { useCan } from '../lib/session.jsx';

const FILTERS = ['search', 'status', 'priority', 'categoryId', 'assignee', 'overdue'];
const PAGE_SIZE = 20;
/** Colas de trabajo del equipo: cada una es un conjunto de filtros. */
const QUEUES = [
  ['Pendientes', { status: 'active' }],
  ['Asignadas a mí', { status: 'active', assignee: 'me' }],
  ['Sin responsable', { status: 'active', assignee: 'none' }],
  ['Vencidas', { status: 'active', overdue: 'true' }],
  ['Todas', { sort: 'recent' }],
];

export function TicketsPage() {
  const can = useCan();
  // Los filtros viven en la URL: se pueden compartir y el botón Atrás funciona.
  const [params, setParams] = useSearchParams();
  const initial = params.size === 0;
  const effective = initial ? new URLSearchParams(can.attend ? { status: 'active' } : { sort: 'recent' }) : params;
  const filters = Object.fromEntries(FILTERS.map((k) => [k, effective.get(k) ?? '']));
  const sort = effective.get('sort') ?? 'due';
  const page = Number(effective.get('page') ?? 1);

  const query = queryString({ ...filters, sort, page, pageSize: PAGE_SIZE });
  const tickets = useQuery({
    queryKey: ['tickets', query],
    queryFn: () => api(`/tickets?${query}`),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });

  const update = (changes) => {
    const next = new URLSearchParams(effective);
    next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    // Con la URL vacía se volvería a la cola inicial.
    if (next.size === 0) next.set('sort', 'due');
    setParams(next);
  };
  const isQueue = (queue) => {
    const entries = Object.entries(queue);
    const current = [...effective].filter(([k]) => k !== 'page');
    return current.length === entries.length && entries.every(([k, v]) => effective.get(k) === v);
  };

  return (
    <>
      <PageHeader title={can.attend ? 'Solicitudes' : 'Mis solicitudes'}>
        <Link className="button primary" to="/solicitudes/nueva">Nueva solicitud</Link>
      </PageHeader>

      {can.attend && (
        <nav className="queues" aria-label="Colas">
          {QUEUES.map(([label, queue]) => (
            <Link key={label} to={`/?${queryString(queue)}`} aria-current={isQueue(queue) ? 'page' : undefined}>{label}</Link>
          ))}
        </nav>
      )}

      <div className="filters">
        <form role="search" onSubmit={(e) => { e.preventDefault(); update({ search: new FormData(e.currentTarget).get('search').trim() }); }}>
          <input key={filters.search} name="search" type="search" aria-label="Buscar" placeholder={can.attend ? 'Asunto, persona o número' : 'Asunto o número'} defaultValue={filters.search} maxLength={100} />
          <button>Buscar</button>
        </form>
        <select aria-label="Estado" value={filters.status} onChange={(e) => update({ status: e.target.value })}>
          <option value="">Todos los estados</option>
          <option value="active">Pendientes</option>
          <Options labels={STATUS} />
        </select>
        <select aria-label="Prioridad" value={filters.priority} onChange={(e) => update({ priority: e.target.value })}>
          <option value="">Toda prioridad</option>
          <Options labels={PRIORITY} />
        </select>
        <select aria-label="Categoría" value={filters.categoryId} onChange={(e) => update({ categoryId: e.target.value })}>
          <option value="">Todas las categorías</option>
          {categories.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Orden" value={sort} onChange={(e) => update({ sort: e.target.value })}>
          <option value="due">Vencen primero</option>
          <option value="recent">Más recientes primero</option>
          <option value="updated">Con actividad reciente</option>
        </select>
      </div>

      <QueryView query={tickets}>
        {({ items, total }) => items.length === 0 ? (
          <div className="empty">
            <p>{FILTERS.some((k) => filters[k]) ? 'Ninguna solicitud coincide.' : 'Todavía no hay solicitudes.'}</p>
            {can.attend && !initial && <Link className="button" to="/">Ver pendientes</Link>}
          </div>
        ) : (
          <div className={tickets.isPlaceholderData ? 'refreshing' : undefined}>
            <p className="muted count">{total === 1 ? '1 solicitud' : `${total} solicitudes`}</p>
            <ul className="tickets">
              {items.map((x) => (
                <li key={x.number}>
                  <span className="number">{x.number}</span>
                  <span className="summary">
                    <Link to={`/solicitudes/${x.number}`}>{x.subject}</Link>
                    <small>{[can.attend && x.requesterName, x.categoryName].filter(Boolean).join(', ')}</small>
                  </span>
                  <Status status={x.status} />
                  <Priority priority={x.priority} />
                  <span className="assignee">{x.assigneeName ?? <span className="muted">Sin responsable</span>}</span>
                  <Deadline ticket={x} />
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={(p) => update({ page: String(p) })} />
          </div>
        )}
      </QueryView>
    </>
  );
}
