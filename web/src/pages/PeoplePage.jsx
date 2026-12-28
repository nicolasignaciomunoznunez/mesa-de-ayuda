import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog, ErrorNotice, Field, Options, PageHeader, QueryView, TemporaryPassword } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { COMPANY_ROLE } from '../lib/labels.js';
import { useSession } from '../lib/session.jsx';

export function PeoplePage() {
  const { user: me } = useSession();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => api('/users') });
  const refresh = () => {
    client.invalidateQueries({ queryKey: ['users'] });
    client.invalidateQueries({ queryKey: ['directory'] });
  };
  const create = useMutation({
    mutationFn: (body) => api('/users', { method: 'POST', body }),
    onSuccess: ({ user, temporaryPassword }) => {
      setCreating(false);
      setSecret({ name: user.name, password: temporaryPassword });
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }) => api(`/users/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
  });
  const reset = useMutation({
    mutationFn: ({ id }) => api(`/users/${id}/reset-password`, { method: 'POST' }),
    onSuccess: ({ temporaryPassword }, { name }) => { setSecret({ name, password: temporaryPassword }); refresh(); },
  });
  const busy = update.isPending || reset.isPending;

  return (
    <>
      <PageHeader title="Personas">
        <button type="button" className="primary" onClick={() => { create.reset(); setCreating(true); }}>Agregar persona</button>
      </PageHeader>
      <ErrorNotice error={update.error ?? reset.error} />
      <QueryView query={users}>
        {({ items }) => (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Persona</th><th>Permiso</th><th>Acceso</th><th><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id} className={u.active ? undefined : 'inactive'}>
                    <td><strong>{u.name}</strong><small>{u.email}</small></td>
                    <td>
                      <select aria-label={`Permiso de ${u.name}`} value={u.role} disabled={busy || u.id === me.id} onChange={(e) => update.mutate({ id: u.id, role: e.target.value })}>
                        <Options labels={COMPANY_ROLE} />
                      </select>
                    </td>
                    <td>{!u.active ? 'Sin acceso' : u.mustChangePassword ? 'Contraseña temporal' : 'Activo'}</td>
                    <td className="row-actions">
                      {u.id !== me.id && (
                        <>
                          {u.active && <button type="button" className="quiet" disabled={busy} onClick={() => reset.mutate(u)}>Reiniciar contraseña</button>}
                          <button type="button" className="quiet" disabled={busy} onClick={() => update.mutate({ id: u.id, active: !u.active })}>{u.active ? 'Quitar acceso' : 'Devolver acceso'}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryView>
      {creating && (
        <Dialog title="Agregar persona" onClose={() => setCreating(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); create.mutate(Object.fromEntries(new FormData(e.currentTarget))); }}>
            <ErrorNotice error={create.error} />
            <Field label="Nombre">{(p) => <input {...p} name="name" maxLength={120} required />}</Field>
            <Field label="Correo">{(p) => <input {...p} name="email" type="email" required />}</Field>
            <Field label="Permiso" hint="Atención ve todas las solicitudes de la empresa. Solicitante ve solo las suyas.">
              {(p) => <select {...p} name="role" defaultValue="requester"><Options labels={COMPANY_ROLE} /></select>}
            </Field>
            <div className="actions end">
              <button type="button" onClick={() => setCreating(false)}>Cancelar</button>
              <button className="primary" disabled={create.isPending}>Crear cuenta</button>
            </div>
          </form>
        </Dialog>
      )}
      {secret && <TemporaryPassword {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}
