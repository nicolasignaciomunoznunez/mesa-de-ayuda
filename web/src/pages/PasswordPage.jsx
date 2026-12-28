import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorNotice, Field, Notice, PageHeader } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

export function PasswordPage({ forced = false }) {
  const { setUser } = useSession();
  const [mismatch, setMismatch] = useState(false);
  const change = useMutation({
    mutationFn: (body) => api('/auth/password', { method: 'POST', body }),
    onSuccess: ({ user }) => { if (forced) setUser(user); },
  });
  const onSubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { repeat, ...body } = Object.fromEntries(new FormData(form));
    setMismatch(repeat !== body.newPassword);
    if (repeat === body.newPassword) change.mutate(body, { onSuccess: () => form.reset() });
  };
  const form = (
    <form onSubmit={onSubmit} className="stack narrow">
      {change.isSuccess && <Notice tone="success">Contraseña cambiada. Se cerraron tus otras sesiones.</Notice>}
      {mismatch ? <Notice tone="error">Las contraseñas nuevas no coinciden</Notice> : <ErrorNotice error={change.error} />}
      <Field label={forced ? 'Contraseña temporal' : 'Contraseña actual'}>
        {(p) => <input {...p} name="currentPassword" type="password" autoComplete="current-password" required />}
      </Field>
      <Field label="Contraseña nueva" hint="Al menos 12 caracteres. Una frase larga es mejor que símbolos difíciles.">
        {(p) => <input {...p} name="newPassword" type="password" autoComplete="new-password" minLength={12} required />}
      </Field>
      <Field label="Repite la contraseña nueva">
        {(p) => <input {...p} name="repeat" type="password" autoComplete="new-password" required />}
      </Field>
      <button className="primary" disabled={change.isPending}>Cambiar contraseña</button>
    </form>
  );
  if (!forced) return <><PageHeader title="Cambiar contraseña" />{form}</>;
  return (
    <main className="gate"><div><h1>Elige tu contraseña</h1><p>La que recibiste es temporal y solo sirve para este paso.</p>{form}</div></main>
  );
}
