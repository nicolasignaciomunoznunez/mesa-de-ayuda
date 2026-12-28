import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ErrorNotice, Field, Options, PageHeader } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { PRIORITY } from '../lib/labels.js';
import { useCan, useSession } from '../lib/session.jsx';

export function NewTicketPage() {
  const can = useCan();
  const { user } = useSession();
  const navigate = useNavigate();
  const client = useQueryClient();
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api('/categories') });
  const directory = useQuery({ queryKey: ['directory'], queryFn: () => api('/users/directory'), enabled: can.attend });
  const create = useMutation({
    mutationFn: (body) => api('/tickets', { method: 'POST', body }),
    onSuccess: ({ ticket }) => {
      client.invalidateQueries({ queryKey: ['tickets'] });
      navigate(`/solicitudes/${ticket.number}`);
    },
  });
  const onSubmit = (event) => {
    event.preventDefault();
    const { categoryId, requesterId, ...rest } = Object.fromEntries(new FormData(event.currentTarget));
    create.mutate({ ...rest, categoryId: Number(categoryId) || null, requesterId: Number(requesterId) || undefined });
  };
  return (
    <>
      <PageHeader title="Nueva solicitud" />
      <form className="stack wide" onSubmit={onSubmit}>
        <ErrorNotice error={create.error} />
        {can.attend && (
          <Field label="Para quién es">
            {(p) => (
              <select {...p} name="requesterId">
                <option value={user.id}>Para mí</option>
                {directory.data?.items.filter((u) => u.id !== user.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
          </Field>
        )}
        <Field label="Asunto">{(p) => <input {...p} name="subject" maxLength={200} required />}</Field>
        <Field label="Qué ocurre" hint="Cuenta desde cuándo pasa y qué mensaje aparece. No incluyas contraseñas.">
          {(p) => <textarea {...p} name="description" rows={7} maxLength={10000} required />}
        </Field>
        <div className="columns">
          <Field label="Categoría">
            {(p) => (
              <select {...p} name="categoryId">
                <option value="">No estoy seguro</option>
                {categories.data?.items.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Prioridad">{(p) => <select {...p} name="priority" defaultValue="normal"><Options labels={PRIORITY} /></select>}</Field>
        </div>
        <div className="actions end"><button className="primary" disabled={create.isPending}>Crear solicitud</button></div>
      </form>
    </>
  );
}
