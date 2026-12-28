import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Deadline, Dialog, ErrorNotice, Field, Options, PageHeader, Priority, QueryView, Status } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { formatDateTime, PRIORITY, STATUS, transitionLabel } from '../lib/labels.js';
import { useCan } from '../lib/session.jsx';

export function TicketPage() {
  const { number } = useParams();
  const query = useQuery({ queryKey: ['ticket', number], queryFn: () => api(`/tickets/${number}`) });
  return <QueryView query={query}>{({ ticket }) => <Ticket key={number} ticket={ticket} />}</QueryView>;
}

/** Todas las escrituras devuelven la solicitud completa, que reemplaza a la que se muestra. */
function useTicketMutation(number, request, options) {
  const client = useQueryClient();
  const refresh = () => {
    client.invalidateQueries({ queryKey: ['tickets'] });
    client.invalidateQueries({ queryKey: ['reports'] });
  };
  return useMutation({
    mutationFn: request,
    onSuccess: (data) => {
      client.setQueryData(['ticket', number], data);
      refresh();
      options?.onDone?.();
    },
    onError: (error) => {
      // Alguien más la modificó: se muestra el aviso junto a los datos nuevos.
      if (error.code === 'stale') client.invalidateQueries({ queryKey: ['ticket', number] });
    },
  });
}

function Ticket({ ticket }) {
  const can = useCan();
  const closed = ticket.status === 'closed';
  return (
    <>
      <p className="crumb"><Link to="/">Solicitudes</Link> / {ticket.number}</p>
      <PageHeader title={ticket.subject} />
      <div className="detail">
        <div className="conversation">
          <ol>
            <Message author={ticket.requesterName} at={ticket.createdAt} side="requester">{ticket.description}</Message>
            {ticket.messages.map((m) => m.kind === 'event'
              ? <li key={m.id} className="event">{m.authorName} {describeEvent(m.data)}, <time dateTime={m.createdAt}>{formatDateTime(m.createdAt)}</time></li>
              : (
                <Message key={m.id} author={m.authorName} at={m.createdAt} side={m.kind === 'note' ? 'note' : m.fromRequester ? 'requester' : 'team'}>
                  {m.body}
                </Message>
              ))}
          </ol>
          {closed
            ? <p className="muted">Esta solicitud está cerrada. Si el problema vuelve, crea una nueva.</p>
            : <Composer ticket={ticket} />}
        </div>
        <aside className="facts">
          <Status status={ticket.status} />
          <Deadline ticket={ticket} />
          <Transitions ticket={ticket} />
          {can.attend && !closed ? <Properties ticket={ticket} /> : (
            <dl>
              <dt>Prioridad</dt><dd><Priority priority={ticket.priority} /></dd>
              <dt>Categoría</dt><dd>{ticket.categoryName ?? 'Sin categoría'}</dd>
              <dt>Responsable</dt><dd>{ticket.assigneeName ?? 'Sin responsable'}</dd>
            </dl>
          )}
          <dl>
            <dt>Solicitante</dt><dd>{ticket.requesterName}</dd>
            <dt>Creada</dt><dd>{formatDateTime(ticket.createdAt)}</dd>
            <dt>Primera respuesta</dt>
            <dd>{ticket.firstResponseAt ? formatDateTime(ticket.firstResponseAt) : `Pendiente, plazo ${formatDateTime(ticket.responseDueAt)}`}</dd>
          </dl>
        </aside>
      </div>
    </>
  );
}

function describeEvent({ field, to }) {
  if (field === 'status') return `la dejó en «${STATUS[to]}»`;
  if (field === 'priority') return `cambió la prioridad a «${PRIORITY[to]}»`;
  if (field === 'assigneeId') return to ? `la asignó a ${to}` : 'quitó a la persona responsable';
  return to ? `cambió la categoría a «${to}»` : 'quitó la categoría';
}

const Message = ({ author, at, side, children }) => (
  <li className={`message message-${side}`}>
    <header><strong>{author}</strong>{side === 'note' && <span className="tag">Nota interna</span>}<time dateTime={at}>{formatDateTime(at)}</time></header>
    <p className="prose">{children}</p>
  </li>
);

function Composer({ ticket }) {
  const can = useCan();
  const [internal, setInternal] = useState(false);
  const [body, setBody] = useState('');
  const send = useTicketMutation(String(ticket.number), () =>
    api(`/tickets/${ticket.number}/messages`, { method: 'POST', body: { body, internal } }), { onDone: () => setBody('') });
  return (
    <form className={internal ? 'composer internal' : 'composer'} onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      <ErrorNotice error={send.error} />
      {can.attend && (
        <div className="switch" role="radiogroup" aria-label="Quién lo verá">
          <label><input type="radio" name="internal" checked={!internal} onChange={() => setInternal(false)} /><span>Responder</span></label>
          <label><input type="radio" name="internal" checked={internal} onChange={() => setInternal(true)} /><span>Nota interna</span></label>
        </div>
      )}
      <textarea
        aria-label={internal ? 'Nota interna' : 'Mensaje'} rows={4} maxLength={10000} required value={body} onChange={(e) => setBody(e.target.value)}
        placeholder={internal ? 'Solo la verá el equipo' : can.attend ? `La verá ${ticket.requesterName}` : 'Escribe al equipo'}
      />
      <div className="actions end"><button className="primary" disabled={send.isPending}>{internal ? 'Guardar nota' : 'Enviar'}</button></div>
    </form>
  );
}

function Transitions({ ticket }) {
  const can = useCan();
  const [asking, setAsking] = useState(null);
  const move = useTicketMutation(String(ticket.number), (body) =>
    api(`/tickets/${ticket.number}/status`, { method: 'POST', body: { revision: ticket.revision, ...body } }), { onDone: () => setAsking(null) });
  if (ticket.transitions.length === 0) return null;

  const start = (status) => {
    move.reset();
    if (can.attend && ['waiting', 'resolved'].includes(status)) setAsking(status);
    else move.mutate({ status });
  };
  return (
    <div className="transitions">
      {!asking && <ErrorNotice error={move.error} />}
      {ticket.transitions.map((status, i) => (
        <button key={status} type="button" className={i === 0 ? 'primary' : undefined} disabled={move.isPending} onClick={() => start(status)}>
          {transitionLabel(ticket.status, status, can.attend)}
        </button>
      ))}
      {asking && (
        <Dialog title={transitionLabel(ticket.status, asking, true)} onClose={() => setAsking(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); move.mutate({ status: asking, message: new FormData(e.currentTarget).get('message') }); }}>
            <ErrorNotice error={move.error} />
            <Field label={`Mensaje para ${ticket.requesterName}`} hint={asking === 'waiting' ? 'El plazo queda en pausa hasta que responda.' : 'Explica cómo quedó resuelto.'}>
              {(p) => <textarea {...p} name="message" rows={5} maxLength={10000} required />}
            </Field>
            <div className="actions end">
              <button type="button" onClick={() => setAsking(null)}>Cancelar</button>
              <button className="primary" disabled={move.isPending}>{transitionLabel(ticket.status, asking, true)}</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function Properties({ ticket }) {
  const directory = useQuery({ queryKey: ['directory'], queryFn: () => api('/users/directory') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const save = useTicketMutation(String(ticket.number), (changes) =>
    api(`/tickets/${ticket.number}`, { method: 'PATCH', body: { revision: ticket.revision, ...changes } }));
  const agents = directory.data?.items.filter((u) => u.role !== 'requester') ?? [];
  // La opción actual se muestra aunque la cuenta o la categoría ya no estén activas.
  const withCurrent = (items, id, name) => (id && !items.some((i) => i.id === id) ? [{ id, name }, ...items] : items);
  const select = (key) => ({
    value: ticket[key] ?? '',
    disabled: save.isPending,
    onChange: (e) => save.mutate({ [key]: key === 'priority' ? e.target.value : Number(e.target.value) || null }),
  });
  return (
    <div className="stack tight">
      <ErrorNotice error={save.error} />
      <Field label="Responsable">
        {(p) => (
          <select {...p} {...select('assigneeId')}>
            <option value="">Sin responsable</option>
            {withCurrent(agents, ticket.assigneeId, ticket.assigneeName).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </Field>
      <Field label="Prioridad">{(p) => <select {...p} {...select('priority')}><Options labels={PRIORITY} /></select>}</Field>
      <Field label="Categoría">
        {(p) => (
          <select {...p} {...select('categoryId')}>
            <option value="">Sin categoría</option>
            {withCurrent(categories.data?.items.filter((c) => c.active) ?? [], ticket.categoryId, ticket.categoryName)
              .map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </Field>
    </div>
  );
}
