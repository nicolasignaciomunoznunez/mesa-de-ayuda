import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorNotice, Notice, PageHeader, QueryView } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { PRIORITY } from '../lib/labels.js';

export function SettingsPage() {
  const sla = useQuery({ queryKey: ['sla'], queryFn: () => api('/sla') });
  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="split">
        <section>
          <h2>Plazos por prioridad</h2>
          <QueryView query={sla}>{({ policies }) => <SlaForm policies={policies} />}</QueryView>
        </section>
        <section><h2>Categorías</h2><Categories /></section>
      </div>
    </>
  );
}

function SlaForm({ policies }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (body) => api('/sla', { method: 'PUT', body }),
    onSuccess: (data) => client.setQueryData(['sla'], data),
  });
  const onSubmit = (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const minutes = (key) => Math.round(Number(form.get(key)) * 60);
    save.mutate(Object.fromEntries(Object.keys(PRIORITY).map((p) => [
      p, { responseMinutes: minutes(`${p}-response`), resolveMinutes: minutes(`${p}-resolve`) },
    ])));
  };
  return (
    <form className="stack" onSubmit={onSubmit}>
      {save.isSuccess && <Notice tone="success">Plazos guardados. Rigen para las solicitudes nuevas.</Notice>}
      <ErrorNotice error={save.error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Prioridad</th><th>Responder en (horas)</th><th>Resolver en (horas)</th></tr></thead>
          <tbody>
            {Object.entries(PRIORITY).map(([key, label]) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td><input aria-label={`Responder ${label}, en horas`} name={`${key}-response`} type="number" min="0.25" max="8760" step="0.25" required defaultValue={policies[key].responseMinutes / 60} /></td>
                <td><input aria-label={`Resolver ${label}, en horas`} name={`${key}-resolve`} type="number" min="0.25" max="8760" step="0.25" required defaultValue={policies[key].resolveMinutes / 60} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions end"><button className="primary" disabled={save.isPending}>Guardar plazos</button></div>
    </form>
  );
}

function Categories() {
  const client = useQueryClient();
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const onSuccess = () => client.invalidateQueries({ queryKey: ['categories'] });
  const create = useMutation({ mutationFn: (body) => api('/categories', { method: 'POST', body }), onSuccess });
  const update = useMutation({ mutationFn: ({ id, ...body }) => api(`/categories/${id}`, { method: 'PATCH', body }), onSuccess });
  const onSubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    create.mutate(Object.fromEntries(new FormData(form)), { onSuccess: () => form.reset() });
  };
  return (
    <div className="stack">
      <ErrorNotice error={create.error ?? update.error} />
      <QueryView query={categories}>
        {({ items }) => (
          <ul className="rows">
            {items.map((c) => (
              <li key={c.id} className={c.active ? undefined : 'inactive'}>
                <span>{c.name}{!c.active && ' (oculta)'}</span>
                <button type="button" className="quiet" aria-label={`${c.active ? 'Ocultar' : 'Mostrar'} ${c.name}`} disabled={update.isPending} onClick={() => update.mutate({ id: c.id, active: !c.active })}>{c.active ? 'Ocultar' : 'Mostrar'}</button>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <form className="inline" onSubmit={onSubmit}>
        <input name="name" aria-label="Nombre de la categoría" placeholder="Nueva categoría" maxLength={80} required />
        <button disabled={create.isPending}>Agregar</button>
      </form>
    </div>
  );
}
