import { useLayoutEffect, useRef, useState } from 'react';

const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 30 };
const SERIES = [['created', 'Creadas'], ['resolved', 'Resueltas']];
const weekLabel = (value) => new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' }).format(new Date(value));

/** Creadas y resueltas por semana: dos barras por semana, con su tabla equivalente. */
export function TrendChart({ data }) {
  const [active, setActive] = useState(null);
  const plot = useRef(null);
  const [W, setWidth] = useState(560);
  // El dibujo usa el ancho real: escalar el SVG achicaría también los textos.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const step = Math.max(1, Math.ceil(Math.max(...data.flatMap((d) => [d.created, d.resolved])) / 4));
  const band = (W - PAD.left - PAD.right) / data.length;
  const bar = Math.max(3, Math.min(16, band * 0.32));
  const x = (i) => PAD.left + band * (i + 0.5);
  const y = (v) => H - PAD.bottom - (v * (H - PAD.top - PAD.bottom)) / (step * 4);
  const every = Math.ceil(56 / band);
  const point = active === null ? null : data[active];

  const move = (event) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!delta) return;
    event.preventDefault();
    setActive((i) => Math.min(data.length - 1, Math.max(0, (i ?? data.length - 1) + delta)));
  };
  return (
    <div className="trend">
      <div className="legend">{SERIES.map(([key, label]) => <span key={key}><i className={`fill-${key}`} />{label}</span>)}</div>
      <div className="plot" ref={plot}>
        <svg
          width={W} height={H} role="img" tabIndex={0} onKeyDown={move} onBlur={() => setActive(null)} onPointerLeave={() => setActive(null)}
          aria-label="Solicitudes creadas y resueltas por semana. Los valores están en la tabla."
        >
          {[0, 1, 2, 3, 4].map((n) => (
            <g key={n}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(n * step)} y2={y(n * step)} />
              <text x={PAD.left - 8} y={y(n * step) + 4} textAnchor="end">{n * step}</text>
            </g>
          ))}
          {data.map((d, i) => (
            <g key={d.start} onPointerEnter={() => setActive(i)} className={active !== null && active !== i ? 'dim' : undefined}>
              <rect x={x(i) - band / 2} y={PAD.top} width={band} height={H - PAD.top - PAD.bottom} fill="transparent" />
              {SERIES.map(([key], s) => (
                <rect key={key} className={`fill-${key}`} rx="2" x={x(i) + (s ? 1 : -bar - 1)} width={bar} y={y(d[key])} height={y(0) - y(d[key])} />
              ))}
              {(data.length - 1 - i) % every === 0 && <text x={x(i)} y={H - 6} textAnchor="middle">{weekLabel(d.start)}</text>}
            </g>
          ))}
        </svg>
        {point && (
          <div className={active >= data.length / 2 ? 'tooltip left' : 'tooltip'} style={{ insetInlineStart: `${x(active)}px` }}>
            <span>Semana desde el {weekLabel(point.start)}</span>
            {SERIES.map(([key, label]) => <span key={key}><i className={`fill-${key}`} /><b>{point[key]}</b> {label.toLowerCase()}</span>)}
          </div>
        )}
      </div>
      <details>
        <summary>Ver como tabla</summary>
        <table>
          <thead><tr><th>Semana desde el</th><th className="num">Creadas</th><th className="num">Resueltas</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.start}><td>{weekLabel(d.start)}</td><td className="num">{d.created}</td><td className="num">{d.resolved}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}
