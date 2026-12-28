import { useMutation } from '@tanstack/react-query';
import { ErrorNotice, Field } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const LAST_COMPANY = 'ultima-empresa';

export function LoginPage() {
  const { setUser } = useSession();
  const login = useMutation({
    mutationFn: (body) => api('/auth/login', { method: 'POST', body }),
    onSuccess: ({ user }, { company }) => {
      localStorage.setItem(LAST_COMPANY, company);
      setUser(user);
    },
  });
  const remembered = localStorage.getItem(LAST_COMPANY) ?? '';
  const onSubmit = (event) => {
    event.preventDefault();
    login.mutate(Object.fromEntries(new FormData(event.currentTarget)));
  };
  return (
    <main className="gate">
      <form onSubmit={onSubmit}>
        <img src="/icono.svg" alt="" width="48" height="48" />
        <h1>Mesa de ayuda</h1>
        <ErrorNotice error={login.error} />
        <Field label="Código de tu empresa" hint="Por ejemplo, los-aromos">
          {(p) => <input {...p} name="company" defaultValue={remembered} autoComplete="organization" autoCapitalize="none" spellCheck={false} maxLength={40} required autoFocus={!remembered} />}
        </Field>
        <Field label="Correo">{(p) => <input {...p} name="email" type="email" autoComplete="username" required autoFocus={!!remembered} />}</Field>
        <Field label="Contraseña">{(p) => <input {...p} name="password" type="password" autoComplete="current-password" required />}</Field>
        <button className="primary" disabled={login.isPending}>Ingresar</button>
      </form>
    </main>
  );
}
