'use client';

import type { ReactNode } from 'react';
import { stateInfo } from './ShiftBoard';
import type { DaySummary } from './DailyReport';

/*
 * The day window's top and its tabs: the dark band with the total, four boxes, the path of the
 * shift painted with what the machine was doing, the time of each state and four key figures;
 * under it the tabs. Every word and number comes from daySummary (DailyReport), the same model
 * the printed sheets read, so screen and paper never tell two stories.
 */

type Win = DaySummary['window'];
export type DayTab = 'summary' | 'hours' | 'stops' | 'pallets' | 'schedule' | 'board';

const ICONS: Record<string, ReactNode> = {
  goal: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  pace: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  producing: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8l6 4-6 4z" />
    </>
  ),
  stopped: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 9v6M14 9v6" />
    </>
  ),
  product: <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />,
  pallet: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  schedule: (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  offline: <path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M9 16a5 5 0 0 1 6 0M3 3l18 18" />,
  bars: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  summary: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  board: (
    <>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4M6 13l3-4 3 2 4-5" />
    </>
  ),
};
const TAB_ICON: Record<DayTab, string> = {
  summary: 'summary',
  hours: 'bars',
  stops: 'stopped',
  pallets: 'product',
  schedule: 'schedule',
  board: 'board',
};

function Icon({ name, size = 17 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

/** The path of the shift: production climbing, the area under it in the colour of each stretch. */
function ShiftPath({ curve, total, unit }: { curve: NonNullable<Win['curve']>; total: string; unit: string }) {
  const W = 1120;
  const H = 232;
  const L = 40;
  const R = 1080;
  const T = 36;
  const B = 200;
  const pts = curve.points;
  const t0 = pts[0].t;
  const t1 = pts.at(-1)!.t;
  const top = Math.max(1, ...pts.map((p) => Math.max(p.actual ?? 0, p.planned ?? 0)), curve.target ?? 0) * 1.06;
  const X = (t: number) => L + ((t - t0) / Math.max(t1 - t0, 1)) * (R - L);
  const Y = (v: number) => B - (v / top) * (B - T);
  // The last point with a value: the line stops there (a closed shift reads its whole span).
  let last = -1;
  pts.forEach((p, i) => {
    if (p.actual != null) last = i;
  });
  const areas: Array<{ state: string; d: string }> = [];
  for (let i = 0; i < last; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (a.actual == null || b.actual == null) continue;
    const seg = `L${X(a.t).toFixed(1)} ${Y(a.actual).toFixed(1)} L${X(b.t).toFixed(1)} ${Y(b.actual).toFixed(1)}`;
    const open = areas.at(-1);
    if (open && open.state === a.state && open.d.endsWith(`${X(a.t).toFixed(1)} ${Y(a.actual).toFixed(1)}`))
      open.d += ` L${X(b.t).toFixed(1)} ${Y(b.actual).toFixed(1)}`;
    else areas.push({ state: a.state, d: `M${X(a.t).toFixed(1)} ${B} ${seg}` });
  }
  const closed = areas.map((area) => {
    const xs = [...area.d.matchAll(/L([\d.]+) /g)].map((match) => match[1]);
    return { ...area, d: `${area.d} L${xs.at(-1)} ${B} Z` };
  });
  const line = pts
    .slice(0, last + 1)
    .filter((p) => p.actual != null)
    .map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.actual as number).toFixed(1)}`)
    .join(' ');
  const planned = pts
    .filter((p) => p.planned != null)
    .map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p.planned as number).toFixed(1)}`)
    .join(' ');
  const plannedEnd = [...pts].reverse().find((p) => p.planned != null);
  const end = last >= 0 ? pts[last] : null;
  const met = curve.metAt != null ? pts.find((p) => p.t >= curve.metAt!) : null;
  const longest =
    curve.longest && curve.longest.to != null && X(curve.longest.to) - X(curve.longest.from) > 56 ? curve.longest : null;
  const longestY = longest ? pts.find((p) => p.t >= longest.from)?.actual : null;
  // Hour marks: about six across the span.
  const hours = (t1 - t0) / 3600000;
  const every = hours > 14 ? 3 : hours > 7 ? 2 : 1;
  const ticks: number[] = [];
  const firstHour = Math.ceil(t0 / 3600000) * 3600000;
  for (let t = firstHour; t <= t1; t += 3600000) if (Math.round((t - firstHour) / 3600000) % every === 0) ticks.push(t);
  const grid = [0.5, 1].map((share) => top * share / 1.06);
  return (
    <svg
      className="dw-path"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Produção acumulada, pintada com o estado da máquina. ${total} ${unit}${curve.metLabel ? `; meta batida às ${curve.metLabel}` : ''}.`}
    >
      <g stroke="#ffffff" strokeOpacity=".07">
        {grid.map((v) => (
          <line key={v} x1={L} y1={Y(v)} x2={R} y2={Y(v)} />
        ))}
      </g>
      <g fill="#7D8792" fontSize="10.5" textAnchor="end">
        {grid.map((v) => (
          <text key={v} x={L - 8} y={Y(v) + 4}>
            {Math.round(v).toLocaleString('pt-BR')}
          </text>
        ))}
      </g>
      {closed.map((area, i) => (
        <path key={i} d={area.d} fill={(stateInfo[area.state] ?? stateInfo.unknown).color} fillOpacity={area.state === 'producing' ? 0.78 : 0.92} />
      ))}
      <line x1={L} y1={B} x2={R} y2={B} stroke="#3a434d" />
      {planned && <path d={planned} fill="none" stroke="#EEF6FF" strokeWidth="2" strokeDasharray="7 6" opacity=".5" />}
      {plannedEnd && curve.target != null && (
        <>
          <text x={R + 6} y={Y(plannedEnd.planned as number) - 3} fill="#C7D0D9" fontSize="10.5">
            meta
          </text>
          <text x={R + 6} y={Y(plannedEnd.planned as number) + 10} fill="#EEF6FF" fontSize="10.5" fontWeight="700">
            {Math.round(curve.target).toLocaleString('pt-BR')}
          </text>
        </>
      )}
      <path d={line} fill="none" stroke="var(--brand-accent, #3D9BFF)" strokeWidth="7" strokeLinejoin="round" opacity=".45" className="dw-glow" />
      <path d={line} fill="none" stroke="#EEF6FF" strokeWidth="2.5" strokeLinejoin="round" />
      {longest && longestY != null && (
        <g fontSize="11.5" fontWeight="700" textAnchor="middle" fill="#3a2700">
          <text x={(X(longest.from) + X(longest.to!)) / 2} y={Math.max(Y(longestY) + 20, T + 14)}>
            parada
          </text>
          <text x={(X(longest.from) + X(longest.to!)) / 2} y={Math.max(Y(longestY) + 35, T + 29)}>
            {longest.label}
          </text>
        </g>
      )}
      {met && met.actual != null && (
        <>
          <circle cx={X(met.t)} cy={Y(met.actual)} r="7" fill="#2fd39a" stroke="#0B0D10" strokeWidth="2.5" />
          <text x={X(met.t)} y={Y(met.actual) - 16} textAnchor="middle" fill="#7EE2A8" fontSize="12" fontWeight="800">
            {curve.metLabel} · meta batida
          </text>
        </>
      )}
      {end && end.actual != null && (
        <>
          <circle cx={X(end.t)} cy={Y(end.actual)} r="5" fill="#fff" />
          <text x={Math.min(X(end.t) - 10, R - 10)} y={Math.max(Y(end.actual) - 14, 14)} textAnchor="end" fill="#fff" fontSize="14" fontWeight="800">
            {clock(end.t)} · {total} {unit}
          </text>
        </>
      )}
      <g fill="#7D8792" fontSize="11" textAnchor="middle">
        {ticks.map((t) => (
          <text key={t} x={X(t)} y={B + 20}>
            {clock(t)}
          </text>
        ))}
      </g>
    </svg>
  );
}

export function DayHero({
  summary,
  label,
  tab,
  onTab,
  tabs,
}: {
  summary: DaySummary;
  label: ReactNode;
  tab: DayTab;
  onTab: (tab: DayTab) => void;
  tabs: Array<{ key: DayTab; name: string }>;
}) {
  const win = summary.window;
  return (
    <section className="dw-hero">
      <div className="dw-hero-top">
        <span className="dw-label">{label}</span>
        {summary.goal && (
          <span className={`dw-pill${summary.goal.beat ? ' beat' : ''}`}>
            <i aria-hidden="true">{summary.goal.beat ? '✓' : '!'}</i>
            {summary.goal.beat ? 'Meta batida' : 'Abaixo da meta'} · {summary.goal.ratio}
          </span>
        )}
      </div>
      <div className="dw-hero-main">
        <div className="dw-total">
          <span>{summary.label}</span>
          <div>
            <strong>{summary.total}</strong>
            <em>{summary.unit}</em>
          </div>
          <small>{summary.figures.filter((figure) => figure.name !== 'Ritmo' && figure.name !== 'Produzindo').map((figure) => `${figure.value} ${figure.name.toLowerCase()}`).join(' · ')}</small>
        </div>
        <div className="dw-boxes">
          {win.boxes.map((box) => (
            <div key={box.key} className={`dw-box${box.tone ? ` ${box.tone}` : ''}`}>
              <div className="dw-box-head">
                <span className={`dw-box-icon ${box.key}`}>
                  <Icon name={box.key} />
                </span>
                <small>{box.name}</small>
              </div>
              <b>
                {box.value}
                {box.unit && <small> {box.unit}</small>}
              </b>
              <span>{box.note}</span>
            </div>
          ))}
        </div>
      </div>
      {win.curve && (
        <div className="dw-scroll">
          <ShiftPath curve={win.curve} total={summary.total} unit={summary.unit} />
        </div>
      )}
      <div className="dw-legend">
        {win.states.map((item) => (
          <span key={item.state}>
            <i style={{ background: item.color }} aria-hidden="true" />
            {item.name} <b>{item.time}</b>
            {item.note ? ` · ${item.note}` : ''}
          </span>
        ))}
        {win.curve?.target != null && (
          <span className="dw-legend-goal">
            <i aria-hidden="true" />
            meta prevista
          </span>
        )}
      </div>
      <div className="dw-keys">
        {win.keys.map((item) => (
          <div key={item.key}>
            <span className={`dw-key-icon ${item.key}`}>
              <Icon name={item.key} size={19} />
            </span>
            <span>
              <small>{item.name}</small>
              <b>{item.value}</b>
              {item.note && <em>{item.note}</em>}
            </span>
          </div>
        ))}
      </div>
      {/* The tabs of the Everlenz panels (Gestão's QuadroAbas): equal columns, the icon on top,
          only the open one says its name; a lit blue stroke throws light upwards. */}
      <div role="tablist" aria-label="Seções do período" className="dw-tabs" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((item) => {
          const on = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={item.name}
              title={on ? undefined : item.name}
              className={on ? 'active' : ''}
              onClick={() => onTab(item.key)}
            >
              <span className="dw-tab-light" aria-hidden="true" />
              <span className="dw-tab-stroke" aria-hidden="true" />
              <span className="dw-tab-icon">
                <Icon name={TAB_ICON[item.key]} size={22} />
              </span>
              <span className="dw-tab-name">{item.name}</span>
            </button>
          );
        })}
      </div>
      <div className="dw-fade-out" aria-hidden="true" />
    </section>
  );
}

function CardHead({ icon, tone, title, note, action }: { icon: string; tone: string; title: string; note?: string | null; action?: ReactNode }) {
  return (
    <div className="dw-card-head">
      <span className={`dw-tile ${tone}`}>
        <Icon name={icon} size={18} />
      </span>
      <div>
        <h3>{title}</h3>
        {note && <small>{note}</small>}
      </div>
      {action}
    </div>
  );
}

/** Hour by hour in small: the three best periods dark, the weakest amber, the rest pale. */
function HourBars({ hours }: { hours: Win['hours'] }) {
  const rows = hours.rows;
  if (!rows.length) return <p className="dw-empty">Sem produção registrada por hora.</p>;
  const W = 560;
  const base = 178;
  const top = 40;
  const max = Math.max(...rows.map((row) => row.value), 1);
  const slot = (W - 30) / rows.length;
  const bw = Math.min(38, slot * 0.72);
  const Y = (v: number) => base - (v / max) * (base - top);
  const every = Math.ceil(rows.length / 12);
  return (
    <svg className="dw-hours" viewBox={`0 0 ${W} 205`} role="img" aria-label={rows.map((row) => `${row.label} ${row.text}`).join(', ')}>
      <line x1="30" y1={base} x2={W} y2={base} stroke="var(--dw-axis)" />
      {rows.map((row, i) => {
        const x = 30 + i * slot + (slot - bw) / 2;
        const cx = x + bw / 2;
        const color = row.mark === 'top' ? 'var(--dw-top)' : row.mark === 'low' ? '#E08A1E' : 'var(--dw-pale)';
        return (
          <g key={row.label + i}>
            {row.value > 0 ? (
              <rect x={x} y={Y(row.value)} width={bw} height={base - Y(row.value)} rx="4" fill={color} />
            ) : row.mark === 'low' ? (
              <rect x={x} y={base - 3} width={bw} height="3" fill="#E08A1E" />
            ) : null}
            {row.mark && (
              <text x={cx} y={row.value > 0 ? Y(row.value) - 7 : base - 12} textAnchor="middle" fontSize="12" fontWeight="800" fill={row.mark === 'low' ? '#C06A0A' : 'var(--dw-top)'}>
                {row.value > 0 ? row.text : 'sem produção'}
              </text>
            )}
            {(i % every === 0 || row.mark) && (
              <text x={cx} y={base + 18} textAnchor="middle" fontSize="10.5" fontWeight={row.mark ? 700 : 400} fill={row.mark === 'low' ? '#C06A0A' : row.mark ? 'var(--dw-top)' : '#64788a'}>
                {row.label.slice(0, 2)}
              </text>
            )}
          </g>
        );
      })}
      {hours.mean > 0 && (
        <>
          <line x1="30" y1={Y(hours.mean)} x2={W} y2={Y(hours.mean)} stroke="var(--dw-ink)" strokeDasharray="4 3" />
          <text x="34" y={Y(hours.mean) - 6} fontSize="10" fill="var(--dw-ink)">
            média {hours.meanText}
          </text>
        </>
      )}
    </svg>
  );
}

/** Registered × real: grey the registered blocks, green what the line did, red what was lost. */
function ScheduleBars({ schedule, big }: { schedule: NonNullable<Win['schedule']>; big?: boolean }) {
  const W = 1100;
  const L = 100;
  const from = schedule.from;
  const to = schedule.to;
  const X = (minute: number) => L + ((minute - from) / Math.max(to - from, 1)) * (W - L - 26);
  const h = big ? 20 : 16;
  const lost = schedule.lostBars;
  const fmt = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const span = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`);
  return (
    <svg className="dw-schedule" viewBox={`0 0 ${W} ${big ? 150 : 120}`} role="img" aria-label="Horário cadastrado e o que a linha fez">
      <g fontSize="11" fill="#64788a" textAnchor="middle">
        {schedule.planned.flatMap(([a, b]) => [a, b]).map((minute, i) => (
          <text key={i} x={X(minute)} y="14">
            {fmt(minute)}
          </text>
        ))}
      </g>
      <text x="0" y={22 + h - 4} fontSize="12" fill="#64788a">
        Cadastrado
      </text>
      {schedule.planned.map(([a, b], i) => (
        <rect key={i} x={X(a)} y="22" width={Math.max(X(b) - X(a), 1)} height={h} rx="5" fill="var(--dw-plan)" />
      ))}
      <text x="0" y={62 + h - 4} fontSize="12" fill="#64788a">
        Real
      </text>
      {schedule.real.map(([a, b], i) => (
        <rect key={i} x={X(a)} y="62" width={Math.max(X(b) - X(a), 1)} height={h} rx="5" fill="#1fbf7a" />
      ))}
      {lost.map(([a, b], i) => (
        <rect key={i} x={X(a)} y="62" width={Math.max(X(b) - X(a), 1)} height={h} fill="#c24e35" opacity=".85" />
      ))}
      <g fontSize="11.5" fontWeight="700" fill="#c24e35" textAnchor="middle">
        {lost
          .filter(([a, b]) => b - a >= 1)
          .map(([a, b], i) => (
            <text key={i} x={(X(a) + X(b)) / 2} y={62 + h + 20}>
              {X(b) - X(a) > 40 ? `−${span(b - a)}` : `−${b - a}`}
            </text>
          ))}
      </g>
      {big && (
        <g fontSize="11" fill="#64788a" textAnchor="middle">
          {schedule.real.flatMap(([a, b], i) => [
            <text key={`a${i}`} x={X(a)} y={62 + h + 40}>
              {i === 0 ? 'começou' : 'voltou'} {fmt(a)}
            </text>,
            <text key={`b${i}`} x={X(b)} y={62 + h + 40}>
              {i === schedule.real.length - 1 ? 'parou' : 'saiu'} {fmt(b)}
            </text>,
          ])}
        </g>
      )}
    </svg>
  );
}

/** The summary tab's two cards and the schedule strip. */
export function SummaryCards({ summary, onTab }: { summary: DaySummary; onTab: (tab: DayTab) => void }) {
  const win = summary.window;
  const total = win.time.producing + win.time.idle + win.time.manual;
  return (
    <>
      <div className="dw-grid">
        <section className="dw-card">
          <CardHead
            icon="bars"
            tone="info"
            title={`Em que ${win.hours.per === 'hora' ? 'horas' : 'períodos'} a linha rendeu`}
            note={win.hours.heading}
            action={
              <button type="button" className="dw-link" onClick={() => onTab('hours')}>
                Hora a hora ›
              </button>
            }
          />
          <HourBars hours={win.hours} />
          <div className="dw-marks">
            <span>
              <i className="top" />3 melhores
            </span>
            <span>
              <i className="low" />a mais fraca
            </span>
          </div>
        </section>
        <section className="dw-card">
          <CardHead
            icon="pallet"
            tone="warn"
            title="Para onde foi o tempo"
            note={[win.time.share ? `${win.time.share} produzindo` : null, win.stops.count ? `${win.stops.count} paradas` : null].filter(Boolean).join(' · ')}
          />
          {total > 0 && (
            <>
              <div className="dw-split" aria-hidden="true">
                <i style={{ flex: win.time.producing, background: stateInfo.producing.color }} />
                <i style={{ flex: win.time.idle, background: stateInfo.idle.color }} />
                <i style={{ flex: win.time.manual, background: stateInfo.manual.color }} />
              </div>
              <div className="dw-split-legend">
                {win.states
                  .filter((item) => ['producing', 'idle', 'manual'].includes(item.state))
                  .map((item) => (
                    <span key={item.state}>
                      <b>{item.time}</b> {item.name.toLowerCase()}
                    </span>
                  ))}
              </div>
            </>
          )}
          {win.stops.top.length > 0 && (
            <ul className="dw-stop-list">
              {win.stops.top.map((stop) => (
                <li key={stop.hours}>
                  <b>{stop.hours}</b>
                  <span className="dw-stop-bar">
                    <i style={{ width: `${Math.max(stop.share * 100, 2)}%`, background: stop.color }} />
                  </span>
                  <b>
                    {stop.crossesPause ? '* ' : ''}
                    {stop.duration}
                  </b>
                </li>
              ))}
            </ul>
          )}
          {win.stops.count > 0 && (
            <button type="button" className="dw-link" onClick={() => onTab('stops')}>
              Ver as {win.stops.count} paradas ›
            </button>
          )}
        </section>
      </div>
      {win.schedule && (
        <section className="dw-card">
          <CardHead
            icon="schedule"
            tone="bad"
            title={win.schedule.lostText ? `O ${summary.label.includes('dia') ? 'dia' : 'turno'} perdeu ${win.schedule.lostText} nos horários` : 'O turno cumpriu o horário cadastrado'}
            note="barra cinza = cadastrado · barra verde = o que a linha fez"
            action={
              <button type="button" className="dw-link" onClick={() => onTab('schedule')}>
                Horários ›
              </button>
            }
          />
          <div className="dw-scroll">
            <ScheduleBars schedule={win.schedule} />
          </div>
        </section>
      )}
    </>
  );
}

/** The stops tab: four figures, the whole shift as a strip, the list one by one. */
export function StopsTab({ summary }: { summary: DaySummary }) {
  const stops = summary.window.stops;
  if (!stops.count && !stops.micro)
    return <p className="dw-empty">Nenhuma parada registrada {summary.label.includes('dia') ? 'no dia' : 'no turno'}.</p>;
  const strip = stops.strip;
  const X = (t: number) => (strip ? 40 + ((t - strip.from) / Math.max(strip.to - strip.from, 1)) * 1040 : 0);
  const ticks: number[] = [];
  if (strip) {
    const every = (strip.to - strip.from) / 3600000 > 14 ? 3 : 2;
    for (let t = Math.ceil(strip.from / 3600000) * 3600000; t <= strip.to; t += every * 3600000) ticks.push(t);
  }
  return (
    <div className="dw-tab">
      <div className="dw-tiles">
        <div className="warn">
          <small>Paradas</small>
          <b>{stops.count}</b>
          <span>somando {stops.total}</span>
        </div>
        <div>
          <small>Maior</small>
          <b>{stops.longest?.duration ?? '—'}</b>
          <span>{stops.longest ? stops.longest.hours : ''}</span>
        </div>
        <div>
          <small>Média</small>
          <b>{stops.average ?? '—'}</b>
          <span>por parada</span>
        </div>
        <div>
          <small>Paradas curtas</small>
          <b>{stops.micro?.count ?? 0}</b>
          <span>{stops.micro ? `menos de 3 min · ${stops.micro.total}` : 'menos de 3 min'}</span>
        </div>
      </div>
      {strip && (
        <section className="dw-card">
          <CardHead icon="stopped" tone="warn" title="Onde as paradas caíram" note="verde = produzindo · âmbar = parada · vermelho = manual · lilás = pausa · cinza = sem IHM" />
          <div className="dw-scroll">
          <svg className="dw-strip" viewBox="0 0 1110 80" role="img" aria-label="O período inteiro com os estados da máquina">
            <rect x="40" y="10" width="1040" height="34" rx="6" fill="var(--dw-run)" />
            {strip.slots
              .filter((slot) => slot.state !== 'producing')
              .map((slot, i) => (
                <rect key={i} x={X(slot.from)} y="10" width={Math.max(X(slot.to) - X(slot.from), 1)} height="34" fill={(stateInfo[slot.state] ?? stateInfo.unknown).color} />
              ))}
            {summary.window.curve?.longest && summary.window.curve.longest.to != null && X(summary.window.curve.longest.to) - X(summary.window.curve.longest.from) > 50 && (
              <text x={(X(summary.window.curve.longest.from) + X(summary.window.curve.longest.to)) / 2} y="32" textAnchor="middle" fontSize="12" fontWeight="800" fill="#3a2700">
                {summary.window.curve.longest.label}
              </text>
            )}
            <g fontSize="11" fill="#64788a" textAnchor="middle">
              {ticks.map((t) => (
                <text key={t} x={X(t)} y="64">
                  {clock(t)}
                </text>
              ))}
            </g>
          </svg>
          </div>
          {stops.longest && (
            <p className="dw-said">
              <b>A maior parada começou às {stops.longest.hours.slice(0, 5)}</b> e durou {stops.longest.duration}
              {stops.longest.crossesPause ? ', emendada na pausa programada.' : '.'}
            </p>
          )}
        </section>
      )}
      {stops.all.length > 0 && (
        <section className="dw-card">
          <div className="dw-card-title">
            <h3>As paradas, uma a uma</h3>
            <small>na ordem em que aconteceram</small>
          </div>
          <ul className="dw-stop-rows">
            {stops.all.map((stop) => (
              <li key={stop.hours}>
                <b>{stop.hours}</b>
                <span className="dw-stop-kind">
                  <i style={{ background: stop.color }} aria-hidden="true" />
                  {stop.name}
                </span>
                <span className="dw-stop-bar">
                  <i style={{ width: `${Math.max(stop.share * 100, 1)}%`, background: stop.color }} />
                </span>
                <b className="dw-stop-time">
                  {stop.crossesPause ? '* ' : ''}
                  {stop.duration}
                </b>
                {stops.recorded && <em>motivo: aguarda a IHM</em>}
              </li>
            ))}
          </ul>
          <p className="dw-foot">
            {[
              stops.micro ? `${stops.micro.count} paradas curtas (menos de 3 min), somando ${stops.micro.total}, contadas à parte.` : null,
              stops.all.some((stop) => stop.crossesPause) ? '* Atravessou a pausa programada: conta só o tempo fora dela.' : null,
              stops.recorded ? 'O motivo de cada parada entra aqui quando a IHM passar a enviar a justificativa.' : null,
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        </section>
      )}
    </div>
  );
}

/** Registered × real, the cost of the lost minutes and each moment. */
export function ScheduleTab({ summary }: { summary: DaySummary }) {
  const schedule = summary.window.schedule;
  if (!schedule)
    return <p className="dw-empty">O registro de horários ainda não tem dados deste período (depende do gravador de paradas).</p>;
  return (
    <div className="dw-tab">
      {schedule.lostText && (
        <p className="dw-said bad">
          <b>O turno perdeu {schedule.lostText} fora do horário cadastrado.</b>
          {schedule.cost ? ` No ritmo de produção, isso equivale a cerca de ${schedule.cost} ${summary.unit}.` : ''}
        </p>
      )}
      <section className="dw-card">
        <CardHead icon="schedule" tone="bad" title="O horário cadastrado e o que a linha fez" note="cinza = cadastrado · verde = produzindo · vermelho = tempo de turno perdido" />
        <div className="dw-scroll">
          <ScheduleBars schedule={schedule} big />
        </div>
      </section>
      <section className="dw-card">
        <div className="dw-card-title">
          <h3>Momento a momento</h3>
        </div>
        <div className="dw-moments">
          {schedule.rows.map((row) => (
            <div key={row.label}>
              <small>{row.label}</small>
              <span>cadastrado {row.planned}</span>
              <b>{row.real ?? '—'}</b>
              <em className={row.effect != null && row.effect < 0 && !row.tolerated ? 'bad' : row.effect != null && row.effect > 0 ? 'good' : ''}>{row.text}</em>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
