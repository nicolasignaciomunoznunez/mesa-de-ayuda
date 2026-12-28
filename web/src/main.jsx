import '@fontsource-variable/instrument-sans';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.jsx';
import { Notice } from './components/ui.jsx';
import { SessionProvider } from './lib/session.jsx';
import './styles.css';

// Si la sesión venció, cualquier consulta lo descubre y se vuelve a la pantalla de ingreso.
const onError = (error) => {
  if (error.status === 401 && client.getQueryData(['me'])) client.setQueryData(['me'], null);
};
const client = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: { staleTime: 10_000, retry: (count, error) => count < 2 && !(error.status >= 400 && error.status < 500) },
  },
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <SessionProvider fallback={(error) => error && <Notice tone="error">{error.message}. Recarga la página.</Notice>}>
          <App />
        </SessionProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
