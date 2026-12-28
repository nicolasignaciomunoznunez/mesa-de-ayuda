import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog, ErrorNotice, Field, PageHeader, QueryView, TemporaryPassword } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { formatDate } from '../lib/labels.js';

export function CompaniesPage() {
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState(null);
  const companies = useQuery({ queryKey: ['companies'], queryFn: () => api('/companies') });
  const refresh = () => client.invalidateQueries({ queryKey: ['companies'] });
  const create = useMutation({
    mutationFn: ({ name, slug, adminName, email }) =>
      api('/companies', { method: 'POST', body: { name, slug, admin: { name: adminName, email } } }),
    onSuccess: ({ temporaryPassword }, { adminName }) => {
      setCreating(false);
      setSecret({ name: adminName, password: temporaryPassword });
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, active }) => api(`/companies/${id}`, { method: 'PATCH', body: { active } }), onSuccess: refresh,
  });
  return (
    <>
      <PageHeader title="Empresas">
        <button type="button" className="primary" onClick={() => { create.reset(); setCreating(true); }}>Agregar empresa</button>
      </PageHeader>
      <p className="muted">Desde aquí se administran las empresas, pero no se puede ver ninguna de sus solicitudes.</p>
      <ErrorNotice error={update.error} />
      <QueryView query={companies}>
        {({ items }) => items.length === 0 ? <div className="empty"><p>Todavía no hay empresas.</p></div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Empresa</th><th>Código</th><th>Desde</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className={c.active ? undefined : 'inactive'}>
                    <td><strong>{c.name}</strong></td><td>{c.slug}</td><td className="nowrap">{formatDate(c.createdAt)}</td>
                    <td>{c.active ? 'Activa' : 'Suspendida'}</td>
                    <td className="row-actions"><button type="button" className="quiet" disabled={update.isPending} onClick={() => update.mutate({ id: c.id, active: !c.active })}>{c.active ? 'Suspender' : 'Reactivar'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryView>
      {creating && (
        <Dialog title="Agregar empresa" onClose={() => setCreating(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); create.mutate(Object.fromEntries(new FormData(e.currentTarget))); }}>
            <ErrorNotice error={create.error} />
            <Field label="Nombre de la empresa">{(p) => <input {...p} name="name" maxLength={120} required />}</Field>
            <Field label="Código" hint="Se escribe al ingresar. Usa minúsculas, números y guiones.">
              {(p) => <input {...p} name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={40} autoCapitalize="none" required />}
            </Field>
            <Field label="Quién la administrará">{(p) => <input {...p} name="adminName" maxLength={120} required />}</Field>
            <Field label="Correo de esa persona">{(p) => <input {...p} name="email" type="email" required />}</Field>
            <div className="actions end">
              <button type="button" onClick={() => setCreating(false)}>Cancelar</button>
              <button className="primary" disabled={create.isPending}>Crear empresa</button>
            </div>
          </form>
        </Dialog>
      )}
      {secret && <TemporaryPassword {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}
