import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { api } from './api.js';

const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

/** Los permisos de la web solo deciden qué mostrar. Quien autoriza es siempre la API. */
export function useCan() {
  const { role } = useSession().user;
  return { attend: role === 'admin' || role === 'agent', administer: role === 'admin' };
}

export function SessionProvider({ children, fallback }) {
  const client = useQueryClient();
  const { data: user, isPending, error } = useQuery({
    queryKey: ['me'],
    queryFn: () =>
      api('/auth/me').then((r) => r.user).catch((e) => {
        if (e.status === 401) return null;
        throw e;
      }),
    staleTime: Infinity,
  });
  const setUser = (next) => {
    // Al cambiar de persona, o de empresa, no debe quedar nada de la anterior en memoria.
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'me' });
    client.setQueryData(['me'], next);
  };
  if (isPending || error) return fallback(error);
  return <SessionContext.Provider value={{ user, setUser }}>{children}</SessionContext.Provider>;
}
