import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout.jsx';
import { useSession } from './lib/session.jsx';
import { AuditPage } from './pages/AuditPage.jsx';
import { CompaniesPage } from './pages/CompaniesPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { NewTicketPage } from './pages/NewTicketPage.jsx';
import { PasswordPage } from './pages/PasswordPage.jsx';
import { PeoplePage } from './pages/PeoplePage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { TicketPage } from './pages/TicketPage.jsx';
import { TicketsPage } from './pages/TicketsPage.jsx';

export function App() {
  const { user } = useSession();
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <PasswordPage forced />;
  return (
    <Routes>
      <Route element={<Layout />}>
        {user.role === 'platform' ? <Route index element={<CompaniesPage />} /> : companyRoutes(user)}
        <Route path="contrasena" element={<PasswordPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

const companyRoutes = ({ role }) => (
  <>
    <Route index element={<TicketsPage />} />
    <Route path="solicitudes/nueva" element={<NewTicketPage />} />
    <Route path="solicitudes/:number" element={<TicketPage />} />
    {role === 'admin' && (
      <>
        <Route path="reportes" element={<ReportsPage />} />
        <Route path="personas" element={<PeoplePage />} />
        <Route path="ajustes" element={<SettingsPage />} />
        <Route path="auditoria" element={<AuditPage />} />
      </>
    )}
  </>
);
