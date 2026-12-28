import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { TrendChart } from '../components/TrendChart.jsx';
import { PageHeader, QueryView } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { formatDuration, percent } from '../lib/labels.js';

const PERIODS = { 30: 'Últimos 30 días', 90: 'Últimos 90 días', 365: 'Último año' };
const duration = (minutes) => (minutes === null ? 'Sin datos' : formatDuration(minutes));

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const days = params.get('days') in PERIODS ? params.get('days') : '30';
  const reports = useQuery({
    queryKey: ['reports', days], queryFn: () => api(`/reports?days=${days}`), placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Reportes">
        <select aria-label="Período" value={days} onChange={(e) => setParams({ days: e.target.value })}>
          {Object.entries(PERIODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <a className="button" href={`/api/reports/tickets.csv?days=${days}`}>Exportar CSV</a>
      </PageHeader>
      <QueryView query={reports}>
        {({ now, period, byCategory, byAgent, trend }) => (
          <div className={reports.isPlaceholderData ? 'report refreshing' : 'report'}>
            <section>
              <h2>Ahora</h2>
              <dl className="figures">
                <Figure label="Pendientes" value={now.active} to="/?status=active" />
                <Figure label="Vencidas" value={now.overdue} to="/?status=active&overdue=true" alert={now.overdue > 0} />
                <Figure label="Sin responsable" value={now.unassigned} to="/?status=active&assignee=none" />
                <Figure label="En espera" value={now.waiting} to="/?status=waiting" />
              </dl>
            </section>
            <section>
              <h2>{PERIODS[days]}</h2>
              <dl className="figures">
                <Figure label="Creadas" value={period.created} />
                <Figure label="Resueltas" value={period.resolved} />
                <Figure label="Respondidas a tiempo" value={percent(period.respondedOnTime)} />
                <Figure label="Resueltas a tiempo" value={percent(period.resolvedOnTime)} />
                <Figure label="Tiempo medio de solución" value={duration(period.averageMinutes)} />
              </dl>
            </section>
            <section><h2>Creadas y resueltas, últimas 12 semanas</h2><TrendChart data={trend} /></section>
            <div className="split">
              <section>
                <h2>Creadas por categoría</h2>
                {byCategory.length === 0 ? <p className="muted">Nada en este período.</p> : (
                  <ul className="bars">
                    {byCategory.map((c) => (
                      <li key={c.name}><span>{c.name}</span><span className="bar-track"><span style={{ width: `${(c.created / byCategory[0].created) * 100}%` }} /><b>{c.created}</b></span></li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h2>Por responsable</h2>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Persona</th><th className="num">Pendientes</th><th className="num">Resueltas</th><th className="num">A tiempo</th><th className="num">Tiempo medio</th></tr></thead>
                    <tbody>
                      {byAgent.map((a) => (
                        <tr key={a.id}>
                          <td><Link to={`/?status=active&assignee=${a.id}`}>{a.name}</Link></td>
                          <td className="num">{a.active}</td><td className="num">{a.resolved}</td>
                          <td className="num">{percent(a.onTime)}</td><td className="num">{duration(a.averageMinutes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <p className="muted">Los tiempos descuentan lo que cada solicitud estuvo en espera de quien la hizo.</p>
          </div>
        )}
      </QueryView>
    </>
  );
}

const Figure = ({ label, value, to, alert }) => (
  <div className={alert ? 'alert' : undefined}><dt>{label}</dt><dd>{to ? <Link to={to}>{value}</Link> : value}</dd></div>
);
