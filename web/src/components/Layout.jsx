import { useMutation } from '@tanstack/react-query';
import { NavLink, Outlet } from 'react-router';
import { api } from '../lib/api.js';
import { ROLE } from '../lib/labels.js';
import { useCan, useSession } from '../lib/session.jsx';

export function Layout() {
  const { user, setUser } = useSession();
  const can = useCan();
  const logout = useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSuccess: () => setUser(null),
  });
  const links = user.role === 'platform'
    ? [['/', 'Empresas']]
    : [
        ['/', can.attend ? 'Solicitudes' : 'Mis solicitudes'],
        ...(can.administer
          ? [['/reportes', 'Reportes'], ['/personas', 'Personas'], ['/ajustes', 'Ajustes'], ['/auditoria', 'Auditoría']]
          : []),
      ];

  return (
    <>
      <a className="skip" href="#contenido">Saltar al contenido</a>
      <header className="topbar">
        <div className="brand">
          <img src="/icono.svg" alt="" width="30" height="30" />
          <span><strong>{user.company?.name ?? 'Operación de la plataforma'}</strong><small>Mesa de ayuda</small></span>
        </div>
        <nav aria-label="Principal">
          {links.map(([to, label]) => <NavLink key={to} to={to} end={to === '/'}>{label}</NavLink>)}
        </nav>
        <div className="account">
          <NavLink to="/contrasena" aria-label={`${user.name}, cambiar contraseña`} title="Cambiar contraseña"><strong>{user.name}</strong><small>{ROLE[user.role]}</small></NavLink>
          <button type="button" className="quiet" onClick={() => logout.mutate()} disabled={logout.isPending}>Salir</button>
        </div>
      </header>
      <main id="contenido" tabIndex={-1}><Outlet /></main>
    </>
  );
}
