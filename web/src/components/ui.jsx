import { useEffect, useId, useRef } from 'react';
import { deadlineUsed, describeDue, formatDateTime, PRIORITY, STATUS } from '../lib/labels.js';

export const Status = ({ status }) => <span className={`status status-${status}`}>{STATUS[status]}</span>;

/** Las barras repiten lo que dice la palabra, para no depender de distinguir el color. */
export const Priority = ({ priority }) => (
  <span className={`priority priority-${priority}`}><i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />{PRIORITY[priority]}</span>
);

/** Cuánto del plazo de solución se ha usado. El texto dice lo mismo que la barra. */
export function Deadline({ ticket }) {
  const used = deadlineUsed(ticket);
  const running = ticket.stoppedAt === null;
  const tone = ticket.overdue ? 'late' : !running ? 'paused' : used > 0.75 ? 'soon' : 'fine';
  return (
    <span className={`deadline deadline-${tone}`} title={`Plazo: ${formatDateTime(ticket.resolveDueAt)}`}>
      {describeDue(ticket)}
      <span className="meter" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(3, used * 100))}%` }} /></span>
    </span>
  );
}

export const Notice = ({ tone = 'info', children }) => (
  <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>
);

/** Mensaje de un error de la API, con el detalle por campo cuando lo trae. */
export function ErrorNotice({ error }) {
  if (!error) return null;
  return (
    <Notice tone="error">
      {error.message}
      {error.details?.length > 0 && <ul>{error.details.map((d, i) => <li key={i}>{d.message}</li>)}</ul>}
    </Notice>
  );
}

export function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export const Options = ({ labels }) =>
  Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);

/** Muestra carga y error de una consulta; el contenido solo se dibuja con datos. */
export function QueryView({ query, children }) {
  if (query.data) return children(query.data);
  if (query.error) return <ErrorNotice error={query.error} />;
  return <p className="muted" role="status">Cargando…</p>;
}

export function PageHeader({ title, children }) {
  useEffect(() => { document.title = `${title} · Mesa de ayuda`; }, [title]);
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function Pager({ page, pageSize, total, onChange }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) return null;
  return (
    <nav className="pager" aria-label="Páginas">
      <button type="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>Anterior</button>
      <span>Página {page} de {pages}</span>
      <button type="button" disabled={page >= pages} onClick={() => onChange(page + 1)}>Siguiente</button>
    </nav>
  );
}

/** Usa <dialog>, que ya resuelve el foco, la tecla Escape y el fondo inactivo. */
export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => { if (!ref.current.open) ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}

/** La contraseña temporal se muestra una sola vez: la base solo guarda su hash. */
export const TemporaryPassword = ({ name, password, onClose }) => (
  <Dialog title="Contraseña temporal" onClose={onClose}>
    <p>Entrégasela a {name} por un medio seguro. Deberá cambiarla al ingresar, y no se volverá a mostrar.</p>
    <p className="secret">{password}</p>
    <div className="actions end"><button type="button" className="primary" onClick={onClose}>Listo</button></div>
  </Dialog>
);
