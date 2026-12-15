/*
 * Balanço do mês: one month of a ceramic line on five A4 sheets, for anyone at the plant.
 *
 * The first sheet is the month at a glance (the hero number on the brand's dark band, the path
 * of the month against the goal, and where the missing production went); the others are one
 * theme each: the days, production, time and stops, shifts and products. Every figure comes
 * from the same shift rows and stop record as the Produção page (fold, /stops), so the report
 * can never disagree with the screen.
 *
 * Identity "Linha de Energia" (Desktop/…/EVERLENZ/identidade-visual): the name is never typed,
 * the lettering and the symbol are drawn from the official SVG sources; neon only on black.
 * Attention (pnl + visual-everlenz): one hero number, one highlight per topic, losses said in
 * the line's own unit, and each topic closing on what it means. Blues only, by contrast.
 *
 * The pages are SVG strings (the approved mock-up, docs/mockups/balanco-mensal, made real), so
 * what prints is exactly what was approved.
 */
import { fold, type CeramicRow, type StopsData } from './CeramicProduction';
import { metricInfo, type ProductionMetric } from './ShiftBoard';

export interface BalanceShift {
  name: string;
  start: string;
  end: string;
}
export interface BalanceAnomaly {
  kind: string;
  production_date: string;
  status: 'open' | 'fixed' | 'accepted';
}
export interface BalanceInput {
  deviceName: string;
  siteName: string;
  month: string; // YYYY-MM
  today: string; // plant date
  rows: CeramicRow[];
  previousRows: CeramicRow[];
  stops: StopsData | null;
  shifts: BalanceShift[];
  anomalies: BalanceAnomaly[] | null;
  counts: { pieces: boolean; pallets: boolean };
}

// ---------- tokens ----------
const W = 794;
const H = 1123;
const PX = 72;
const CW = W - 2 * PX;
const C = {
  primary: '#1B5585',
  accent: '#3D9BFF',
  mid: '#2F78B8',
  sky: '#8DC2FA',
  pale: '#CFE3F7',
  ice: '#EAF3FC',
  text: '#1F2328',
  muted: '#5B6570',
  soft: '#7D8792',
  line: '#DDE2E8',
  wash: '#F3F4F6',
};
const FONT = 'Montserrat, Arial, sans-serif';
const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

// ---------- helpers ----------
const nf = (value: number, decimals = 0) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const pct = (v: number) => `${nf(v * 100)}%`;
const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
type TextOptions = { size?: number; weight?: number; color?: string; anchor?: string; spacing?: number };
const t = (x: number, y: number, text: string, o: TextOptions = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${o.size ?? 11}" font-weight="${o.weight ?? 400}" fill="${o.color ?? C.text}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.spacing ? ` letter-spacing="${o.spacing}"` : ''}>${esc(text)}</text>`;
type Part = string | [string, { weight?: number; color?: string }];
const rich = (x: number, y: number, parts: Part[], o: TextOptions = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${o.size ?? 11}" font-weight="${o.weight ?? 400}" fill="${o.color ?? C.text}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${parts
    .map((part) =>
      typeof part === 'string'
        ? esc(part)
        : `<tspan fill="${part[1].color ?? o.color ?? C.text}" font-weight="${part[1].weight ?? o.weight ?? 400}">${esc(part[0])}</tspan>`,
    )
    .join('')}</text>`;
type RectOptions = { rx?: number; stroke?: string; sw?: number; dash?: string };
const r = (x: number, y: number, w: number, h: number, fill: string, o: RectOptions = {}) =>
  `<rect x="${x}" y="${y}" width="${Math.max(w, 0)}" height="${Math.max(h, 0)}" rx="${o.rx ?? 0}" fill="${fill}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw ?? 1}"` : ''}${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}/>`;
const line = (x1: number, y1: number, x2: number, y2: number, color = C.line, w = 1, dash?: string) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const B = (s: string): Part => [s, { weight: 600, color: C.primary }];
const hours = (seconds: number) => {
  const h = seconds / 3600;
  return h >= 10 ? `${nf(h)} h` : h >= 1 ? `${nf(h, 1)} h` : `${nf(seconds / 60)} min`;
};
const span = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
const brDay = (date: string) => date.split('-').reverse().slice(0, 2).join('/');
const dayOf = (date: string) => Number(date.slice(8, 10));
const addDays = (date: string, days: number) => {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** Plant hour (UTC−3) of an instant. */
const plantHour = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600 * 1000).getUTCHours();

// ---------- the Everlenz identity ----------
function lettering(x: number, y: number, h: number, color: string) {
  const s = h / 40;
  return `<g transform="translate(${x},${y}) scale(${s})"><g fill="${color}"><rect x="0" y="0" width="30" height="5.5"/><rect x="4" y="17.25" width="22" height="5.5"/><rect x="0" y="34.5" width="30" height="5.5"/><rect x="92" y="0" width="30" height="5.5"/><rect x="96" y="17.25" width="22" height="5.5"/><rect x="92" y="34.5" width="30" height="5.5"/><rect x="230" y="0" width="30" height="5.5"/><rect x="234" y="17.25" width="22" height="5.5"/><rect x="230" y="34.5" width="30" height="5.5"/></g><g fill="none" stroke="${color}" stroke-width="5.5" stroke-linejoin="miter" stroke-miterlimit="4"><path d="M48,0 L61,36.5 L74,0"/><path d="M140.75,40 V2.75 H156 A9.5 9.5 0 0 1 156,21.75 H140.75 M153,21.75 L166,40"/><path d="M186.75,0 V37.25 H214"/><path d="M278.75,40 V3 L301.25,37 V0"/><path d="M322,2.75 H350 L324,37.25 H352"/></g></g>`;
}
const symbolDefs = `<path id="ring" fill="none" d="M-116.8,-143.2 A117 117 0 1 1 116.8,-143.2 A25 25 0 0 0 143.2,-116.8 A117 117 0 1 1 143.2,116.8 A25 25 0 0 0 116.8,143.2 A117 117 0 1 1 -116.8,143.2 A25 25 0 0 0 -143.2,116.8 A117 117 0 1 1 -143.2,-116.8 A25 25 0 0 0 -116.8,-143.2 Z"/><path id="knot" fill="none" transform="rotate(45)" d="M37,106 L37,-106 A69 69 0 1 1 106,-37 L-106,-37 A69 69 0 1 1 -37,-106 L-37,106 A69 69 0 1 1 -106,37 L106,37 A69 69 0 1 1 37,106 Z"/><path id="overGap" fill="none" transform="rotate(45)" d="M37,-70 V-4 M-70,-37 H-4 M-37,4 V70 M4,37 H70"/><path id="over" fill="none" transform="rotate(45)" d="M37,-74 V0 M-74,-37 H0 M-37,0 V74 M0,37 H74"/><mask id="cortes" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><use href="#overGap" stroke="#000" stroke-width="46"/></mask><linearGradient id="preto" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#181C20"/><stop offset="1" stop-color="#0B0D10"/></linearGradient><filter id="halo" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="16"/></filter><filter id="suave" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="0.9"/></filter><pattern id="pontos" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="7" cy="7" r="0.8" fill="#FFFFFF" fill-opacity=".07"/></pattern><pattern id="hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="${C.ice}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${C.sky}" stroke-width="2.2"/></pattern>`;
function symbolFlat(cx: number, cy: number, radius: number, color = C.primary) {
  const s = radius / 282;
  return `<g transform="translate(${cx},${cy}) scale(${s})" stroke="${color}"><use href="#ring" stroke-width="30"/><use href="#knot" stroke-width="28" mask="url(#cortes)"/><use href="#over" stroke-width="28"/></g>`;
}
function symbolNeon(cx: number, cy: number, radius: number) {
  const s = radius / 282;
  const layer = (color: string, ring: number, knot: number) =>
    `<use href="#ring" stroke="${color}" stroke-width="${ring}"/><use href="#knot" stroke="${color}" stroke-width="${knot}" mask="url(#cortes)"/><use href="#over" stroke="${color}" stroke-width="${knot}"/>`;
  return `<g transform="translate(${cx},${cy}) scale(${s})"><g filter="url(#halo)" opacity=".85"><use href="#ring" stroke="#1F7BFF" stroke-width="40"/><use href="#knot" stroke="#1F7BFF" stroke-width="22" mask="url(#cortes)"/></g>${layer('#3D9BFF', 30, 28)}${layer('#6FB4FF', 26.5, 24.5)}${layer('#A8D2FF', 23, 21)}<g filter="url(#suave)">${layer('#EEF6FF', 19, 17)}</g></g>`;
}
/** Straight, same thickness as the contour, ending tangent at its lowest point; fades to its origin. */
function energyLine(x0: number, cx: number, cy: number, radius: number) {
  const s = radius / 282;
  const y = cy + 267 * s;
  const seg = (color: string, w: number) =>
    `<line x1="${x0}" y1="${y}" x2="${cx}" y2="${y}" stroke="${color}" stroke-width="${w * s}"/>`;
  const box = `x="${x0 - 20}" y="${y - 40}" width="${cx - x0 + 40}" height="80"`;
  return `<defs><linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${cx}" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset=".55" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff"/></linearGradient><filter id="haloLine" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="${16 * s}"/></filter><filter id="suaveLine" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="${0.9 * s}"/></filter><mask id="fadeMask" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="url(#fade)"/></mask></defs><g mask="url(#fadeMask)"><g filter="url(#haloLine)" opacity=".85">${seg('#1F7BFF', 40)}</g>${seg('#3D9BFF', 30)}${seg('#6FB4FF', 26.5)}${seg('#A8D2FF', 23)}<g filter="url(#suaveLine)">${seg('#EEF6FF', 19)}</g></g>`;
}

const LUCIDE: Record<string, string> = {
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  weeks: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M7 14h10M7 18h6"/>',
  bars: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16V9"/>',
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  stop: '<path d="M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86z"/><path d="M10 9v6M14 9v6"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0-3-3.85"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  bulb: '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  wifi: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.9a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0M12 20h.01"/>',
};
const icon = (name: string, x: number, y: number, size: number, color: string, sw = 2) =>
  `<g transform="translate(${x},${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${LUCIDE[name]}</g>`;
const tile = (name: string, x: number, y: number, s = 26, fill = C.primary, ink = '#FFFFFF') =>
  r(x, y, s, s, fill, { rx: 7 }) + icon(name, x + s * 0.22, y + s * 0.22, s * 0.56, ink, 2.2);

const HEAD_H = 92;
function opener(number: string, label: string, ic: string, heading: string, note?: string) {
  return [
    tile(ic, PX, 0),
    t(PX + 38, 17.5, number, { size: 10, weight: 600, color: C.accent }),
    t(PX + 60, 17.5, label.toUpperCase(), { size: 9.5, weight: 600, color: C.primary, spacing: 2.4 }),
    note ? t(W - PX, 17.5, note, { size: 9.5, color: C.muted, anchor: 'end' }) : '',
    line(PX, 38, W - PX, 38, C.line),
    heading ? t(PX, 70, heading, { size: 17, weight: 600, color: C.primary }) : '',
  ].join('');
}
function insight(y: number, parts: Part[]) {
  return [
    r(PX, y, CW, 42, C.ice, { rx: 8 }),
    r(PX, y, 4, 42, C.accent, { rx: 2 }),
    icon('bulb', PX + 16, y + 12, 18, C.accent, 2),
    rich(PX + 44, y + 25.5, parts, { size: 10.5, color: C.text }),
  ].join('');
}
type Block = { h: number; svg: string };
const block = (h: number, ...parts: string[]): Block => ({ h, svg: parts.join('') });
function stack(top: number, blocks: Block[], gap: number) {
  let y = top;
  return blocks
    .map((b) => {
      const out = `<g transform="translate(0,${y})">${b.svg}</g>`;
      y += b.h + gap;
      return out;
    })
    .join('');
}
const empty = (y: number, text: string) => t(PX, y, text, { size: 10.5, color: C.soft });

// ---------- the month, worked out ----------
export function buildBalance(input: BalanceInput) {
  const [year, monthIndex] = input.month.split('-').map(Number);
  const first = `${input.month}-01`;
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const last = `${input.month}-${String(lastDay).padStart(2, '0')}`;
  const through = input.today < last ? input.today : last;
  const partial = through < last;
  const monthName = MONTHS[monthIndex - 1];
  const previousName = MONTHS[(monthIndex + 10) % 12];

  const now = fold(input.rows);
  const was = fold(input.previousRows);
  // A month before the line came onto the platform is not compared (it would read "+1.000 %").
  const lastOfMonth = new Date(Date.UTC(Number(input.month.slice(0, 4)), Number(input.month.slice(5, 7)), 0)).getUTCDate();
  const running = input.today < `${input.month}-${String(lastOfMonth).padStart(2, '0')}`;
  const comparable = !running && was.worked.length >= Math.max(3, now.worked.length * 0.6);
  const metric: ProductionMetric = now.metric ?? 'milheiros';
  const unit = metricInfo[metric];
  const valueOf = (totals: { pieces: number; pallets: number; tons: number }) =>
    metric === 'milheiros'
      ? totals.pieces / 1000
      : metric === 'blocks'
        ? totals.pieces
        : metric === 'pallets'
          ? totals.pallets
          : totals.tons;
  const big = (v: number) => nf(v, Math.abs(v) >= 100 ? 0 : unit.decimals);

  const total = valueOf(now.totals);
  const target = now.target;
  const reached = target > 0 ? now.achieved / target : null;
  const missing = target > 0 ? Math.max(0, target - now.achieved) : 0;
  const previous = comparable ? valueOf(was.totals) : null;
  const growth = previous ? total / previous - 1 : null;

  const days = [] as Array<{
    date: string;
    d: number;
    weekday: number;
    produced: number;
    target: number;
    ratio: number | null;
    open: boolean;
    future: boolean;
    off: boolean;
    planned: number;
  }>;
  // The days still ahead have no report yet: their goal is foreseen from the latest day of the same
  // weekday (this month first, then the previous one), so the goal line runs to the end of the month.
  const goalByWeekday = new Map<number, number>();
  for (const source of [was.days, now.days])
    for (const date of [...source.keys()].sort())
      if (date <= through) goalByWeekday.set(weekdayOf(date), source.get(date)?.target ?? 0);
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const day = now.days.get(date);
    const produced = day ? valueOf(day) : 0;
    const dayTarget = day?.target ?? 0;
    const future = date > through;
    days.push({
      planned: future ? (goalByWeekday.get(weekdayOf(date)) ?? 0) : dayTarget,
      date,
      d: dayOf(date),
      weekday: weekdayOf(date),
      produced,
      target: dayTarget,
      ratio: dayTarget > 0 ? (day?.achieved ?? 0) / dayTarget : null,
      open: Boolean(day?.open),
      future,
      off: !future && produced === 0 && dayTarget === 0,
    });
  }
  // The forecast at the current pace: what the line made per working day so far (days with a goal,
  // idle ones included), carried over the working days still ahead. Without goals, per calendar day.
  const past = days.filter((day) => !day.future);
  const withGoal = days.some((day) => day.planned > 0);
  const scheduled = past.filter((day) => day.planned > 0);
  const basis = withGoal ? scheduled : past;
  const pace = basis.length ? basis.reduce((sum, day) => sum + day.produced, 0) / basis.length : 0;
  const forecast = partial && pace > 0
    ? past.reduce((sum, day) => sum + day.produced, 0) +
      days.filter((day) => day.future && (!withGoal || day.planned > 0)).length * pace
    : null;
  const worked = days.filter((day) => day.produced > 0);
  const judged = days.filter((day) => day.ratio != null && !day.open);
  const met = judged.filter((day) => (day.ratio ?? 0) >= 1).length;
  // A day with a goal and nothing made is its own finding (the line did not run), not a weak day.
  const idleDays = judged.filter((day) => day.produced === 0);
  const lossIdleDays = idleDays.reduce((sum, day) => sum + day.target, 0);
  const weak = [...judged]
    .filter((day) => day.produced > 0 && (day.ratio ?? 1) < 0.9)
    .sort((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0))
    .slice(0, 2)
    .sort((a, b) => a.d - b.d);
  const weakSet = new Set(weak.map((day) => day.d));
  const lossWeak = weak.reduce((sum, day) => sum + Math.max(0, day.target - day.produced), 0);

  // Time: the stop record's, exactly as the Tempo e paradas tab; the reports' when it is missing.
  const time = input.stops?.time ?? {
    producing: now.totals.producing,
    idle: now.totals.idle,
    manual: now.totals.manual,
    offline: now.totals.offline,
    plannedSeconds: 0,
  };
  const planned = time.producing + time.idle + time.manual;
  const rate = time.producing > 0 ? total / (time.producing / 3600) : 0;
  const stopped = time.idle + time.manual;
  const lost = (stopped / 3600) * rate;
  const withoutStops = total + lost;

  const shiftDefs = new Map(input.shifts.map((shift) => [shift.name, shift]));
  const shifts = now.shifts
    .filter((shift) => shift.reports > 0)
    .map((shift) => ({
      name: shift.name,
      produced: valueOf(shift),
      target: shift.target,
      achieved: shift.achieved,
      ratio: shift.target > 0 ? shift.achieved / shift.target : null,
      utilization: shift.utilization,
      time: shiftDefs.get(shift.name)
        ? `${shiftDefs.get(shift.name)!.start.slice(0, 5)} às ${shiftDefs.get(shift.name)!.end.slice(0, 5)}`
        : '',
    }))
    .slice(0, 4);
  const behind = [...shifts]
    .filter((shift) => shift.ratio != null && shift.ratio < 1)
    .sort((a, b) => b.target - b.achieved - (a.target - a.achieved))[0];

  const productList = now.products.map((item) => ({ name: item.code, value: valueOf(item), share: item.share }));
  const products = productList.slice(0, 4);
  if (productList.length > 4) {
    const rest = productList.slice(4);
    products.push({
      name: `Outros ${rest.length} produto${rest.length === 1 ? '' : 's'}`,
      value: rest.reduce((sum, item) => sum + item.value, 0),
      share: rest.reduce((sum, item) => sum + item.share, 0),
    });
  }

  const stopCount = (input.stops?.reasons ?? [])
    .filter((reason) => reason.state !== 'offline')
    .reduce((sum, reason) => sum + reason.stops, 0);
  const longest = (input.stops?.all ?? [])
    .filter((stop) => stop.state !== 'offline' && !stop.planned)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5);
  const stoppedSeconds = stopped;
  // Where in the day the line stops: every recorded stop spread over the plant hours it covered.
  const byHour = new Array(24).fill(0) as number[];
  for (const stop of input.stops?.all ?? []) {
    if (stop.state === 'offline' || stop.planned) continue;
    let at = new Date(stop.startedAt).getTime();
    let left = stop.seconds;
    while (left > 0) {
      const hour = plantHour(new Date(at).toISOString());
      const toNext = 3600 - (Math.floor((at - 3 * 3600 * 1000) / 1000) % 3600);
      const take = Math.min(left, toNext);
      byHour[hour] += take;
      left -= take;
      at += take * 1000;
    }
  }

  const weeks: Array<{ label: string; produced: number; target: number }> = [];
  {
    let start = first;
    while (start <= through) {
      let end = start;
      while (end < through && weekdayOf(end) !== 0) end = addDays(end, 1);
      const list = days.filter((day) => day.date >= start && day.date <= end);
      const produced = list.reduce((sum, day) => sum + day.produced, 0);
      const weekTarget = list.reduce((sum, day) => sum + day.target, 0);
      if (produced > 0 || weekTarget > 0)
        weeks.push({ label: start === end ? brDay(start) : `${brDay(start).slice(0, 2)} a ${brDay(end)}`, produced, target: weekTarget });
      start = addDays(end, 1);
    }
  }

  const openShifts = input.rows.filter((row) => row.open).length;
  const openAnomalies = (input.anomalies ?? []).filter((item) => item.status === 'open' && item.kind !== 'refused_step');
  const fixedAnomalies = (input.anomalies ?? []).filter((item) => item.status !== 'open');

  return {
    ...input,
    monthName,
    previousName,
    year,
    first,
    last,
    through,
    partial,
    metric,
    unit,
    big,
    total,
    target,
    monthGoal: days.reduce((sum, day) => sum + day.planned, 0),
    pace,
    withGoal,
    forecast,
    achieved: now.achieved,
    reached,
    missing,
    previous,
    growth,
    days,
    worked,
    judged,
    met,
    weak,
    weakSet,
    idleDays,
    lossIdleDays,
    lossWeak,
    time,
    planned,
    rate,
    lost,
    withoutStops,
    shifts,
    behind,
    products,
    stopCount,
    longest,
    stoppedSeconds,
    byHour,
    weeks,
    openShifts,
    openAnomalies,
    fixedAnomalies,
    figures: {
      pieces: now.totals.pieces,
      pallets: now.totals.pallets,
      tons: now.totals.tons,
      utilization: now.utilization,
      was: comparable ? { pieces: was.totals.pieces, pallets: was.totals.pallets, tons: was.totals.tons, utilization: was.utilization } : null,
    },
  };
}
type Balance = ReturnType<typeof buildBalance>;

// ---------- frame ----------
const BAND = 440;
/** The dark brand band of a report's first sheet: lettering, neon symbol, energy line. */
export function brandBand(label: string, title: string, subtitle: string, height = BAND) {
  const rad = 50;
  const cx = W - PX - rad;
  const cy = 74;
  const lineY = cy + (267 / 282) * rad;
  return [
    r(0, 0, W, height, 'url(#preto)'),
    r(0, 0, W, height, 'url(#pontos)'),
    `<defs><radialGradient id="spot" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${rad * 2.2}"><stop offset="0" stop-color="#1A4F8A" stop-opacity=".5"/><stop offset=".6" stop-color="#123A66" stop-opacity=".12"/><stop offset="1" stop-color="#0B0D10" stop-opacity="0"/></radialGradient></defs>`,
    `<rect x="${cx - rad * 2.2}" y="0" width="${rad * 4.4}" height="${height}" fill="url(#spot)"/>`,
    energyLine(0, cx, cy, rad),
    symbolNeon(cx, cy, rad),
    lettering(PX, lineY - 40, 18, '#FFFFFF'),
    t(PX, lineY + 30, label, { size: 7.5, weight: 500, color: '#6FA8E6', spacing: 3.75 }),
    t(cx - rad - 28, lineY - 26, title, { size: 13, weight: 600, color: '#FFFFFF', anchor: 'end' }),
    t(cx - rad - 28, lineY - 10, subtitle, { size: 10, weight: 500, color: '#C7D0D9', anchor: 'end' }),
  ].join('');
}
/** The light header of a report's following sheets. */
export function brandHead(label: string, title: string, subtitle: string) {
  return [
    symbolFlat(PX + 14, 66, 14),
    lettering(PX + 38, 60, 12, C.text),
    t(PX + 38, 88, label, { size: 6.5, weight: 500, color: C.primary, spacing: 3.25 }),
    t(W - PX, 66, title, { size: 11, weight: 600, color: C.text, anchor: 'end' }),
    t(W - PX, 82, subtitle, { size: 10, color: C.muted, anchor: 'end' }),
    line(PX, 104, W - PX, 104),
  ].join('');
}
const monthTitle = (m: Balance) => `${m.monthName[0].toUpperCase()}${m.monthName.slice(1)} de ${m.year}`;
const band = (m: Balance) => brandBand('BALANÇO DE PRODUÇÃO', monthTitle(m), `${m.siteName} · ${m.deviceName}`);
const head = (m: Balance) => brandHead('BALANÇO DE PRODUÇÃO', monthTitle(m), `${m.siteName} · ${m.deviceName}`);
const FOOT_ICON: Record<string, (x: number, y: number) => string> = {
  whats: (x, y) => `<path d="M${x + 1.2} ${y + 10.6} l0.8 -2.8 a5.2 5.2 0 1 1 2 2 z" />`,
  insta: (x, y) => `<rect x="${x + 0.8}" y="${y + 0.8}" width="9.4" height="9.4" rx="2.8"/><circle cx="${x + 5.5}" cy="${y + 5.5}" r="2.2"/><circle cx="${x + 8}" cy="${y + 3}" r="0.4" fill="#7D8792"/>`,
  mail: (x, y) => `<rect x="${x + 0.6}" y="${y + 1.8}" width="9.8" height="7.4" rx="1.4"/><path d="M${x + 0.9} ${y + 2.4} l4.6 3.6 l4.6 -3.6"/>`,
};
/** The footer of every sheet: contacts, the period, the page number and the symbol. */
export function brandFoot(page: number, period: string) {
  const y = H - 46;
  let x = PX;
  const parts = [line(PX, H - 72, W - PX, H - 72)];
  for (const [ic, text] of [
    ['whats', '(54) 9 9901-5533'],
    ['insta', '@everlenzoficial'],
    ['mail', 'gustavo@everlenz.com.br'],
  ]) {
    parts.push(`<g fill="none" stroke="#7D8792" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${FOOT_ICON[ic](x, y - 9.5)}</g>`);
    parts.push(t(x + 16, y, text, { size: 9, weight: 500, color: '#7D8792', spacing: 0.6 }));
    x += 16 + text.length * 5.6 + 26;
  }
  parts.push(t(W - PX - 64, y, period, { size: 8.5, color: C.soft, anchor: 'end' }));
  parts.push(t(W - PX - 26, y, String(page).padStart(2, '0'), { size: 10, weight: 600, color: C.primary, anchor: 'end' }));
  parts.push(symbolFlat(W - PX - 9, y - 3.5, 9));
  return parts.join('');
}
const foot = (page: number, m: Balance) =>
  brandFoot(page, m.partial ? `até ${brDay(m.through)}` : `${brDay(m.first)} a ${brDay(m.last)}`);
export const sheet = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${symbolDefs}</defs>${r(0, 0, W, H, '#FFFFFF')}${body}</svg>`;

// ---------- page 1: the month ----------
function heroBlock(m: Balance) {
  const p: string[] = [];
  const name = m.unit.name;
  p.push(t(PX, 214, m.partial ? `PRODUZIDO ATÉ ${brDay(m.through)}` : `PRODUZIDO EM ${m.monthName.toUpperCase()}`, { size: 8, weight: 600, color: '#6FA8E6', spacing: 2.6 }));
  p.push(t(PX - 3, 276, m.big(m.total), { size: m.big(m.total).length > 7 ? 46 : 60, weight: 700, color: '#FFFFFF', spacing: -1.5 }));
  p.push(t(PX, 302, name, { size: 14, weight: 500, color: '#C7D0D9' }));
  if (m.reached != null)
    p.push(rich(PX, 346, [[`${pct(m.reached)} da meta`, { weight: 700, color: '#FFFFFF' }], m.missing > 0 ? ` · faltaram ${m.big(m.missing)}` : ' · meta batida'], { size: 13, color: '#C7D0D9' }));
  else p.push(t(PX, 346, 'Sem meta cadastrada para o mês', { size: 13, color: '#C7D0D9' }));
  if (m.growth != null && m.previous != null)
    p.push(rich(PX, 370, [[m.growth >= 0 ? '▲ ' : '▼ ', { color: '#6FB4FF', weight: 600 }], `${nf(Math.abs(m.growth) * 100, 1)}% ${m.growth >= 0 ? 'sobre' : 'abaixo de'} ${m.previousName} (${m.big(m.previous)})`], { size: 11, color: '#C7D0D9' }));

  // A month still running says what the whole month asks for and what is left of it.
  if (m.partial && m.monthGoal > 0)
    p.push(rich(PX, 370, [['Meta do mês ', { color: '#C7D0D9' }], [m.big(m.monthGoal), { weight: 700, color: '#FFFFFF' }], m.monthGoal > m.achieved ? ` · faltam ${m.big(m.monthGoal - m.achieved)}` : ' · batida'], { size: 11, color: '#C7D0D9' }));
  if (m.forecast != null)
    p.push(rich(PX, 390, [['No ritmo atual: ', { color: '#C7D0D9' }], [m.big(m.forecast), { weight: 700, color: '#FFFFFF' }], m.monthGoal > 0 ? ` (${pct(m.forecast / m.monthGoal)} da meta)` : ''], { size: 11, color: '#C7D0D9' }));
  const extra = m.target > 0 ? m.total - m.achieved : 0;
  if (extra > Math.max(0.5, m.total * 0.005))
    p.push(rich(PX, m.forecast != null ? 410 : 390, [['+ ', { color: '#6FB4FF', weight: 600 }], `${m.big(extra)} em dias sem meta`], { size: 11, color: '#C7D0D9' }));
  // The path of the month: the total climbing day by day, the goal dashed beside it.
  const x0 = PX + 270;
  const x1 = W - PX - 74;
  const y0 = 196;
  const y1 = 384;
  const n = m.days.length;
  const X = (d: number) => x0 + ((d - 0.5) / n) * (x1 - x0);
  let cp = 0;
  let ct = 0;
  const prod: Array<[number, number]> = [];
  const goal: Array<[number, number]> = [];
  const ahead: Array<[number, number]> = [];
  const made: Array<[number, number]> = [[0.5, 0]];
  const planned: Array<[number, number]> = [[0.5, 0]];
  let todayAt = 0;
  // The forecast at the current pace: what the line made per working day so far (days with a goal,
  // idle ones included), carried over the working days still ahead. Without goals, per calendar day.
  const { pace, withGoal } = m;
  const forecastSeries: Array<[number, number]> = [];
  let cf = 0;
  for (const day of m.days) {
    ct += day.planned;
    planned.push([day.d + 0.5, ct]);
    if (day.future) {
      cf += !withGoal || day.planned > 0 ? pace : 0;
      forecastSeries.push([day.d + 0.5, cf]);
      continue;
    }
    cp += day.produced;
    cf = cp;
    made.push([day.d + 0.5, cp]);
    todayAt = planned.length - 1;
  }
  const forecasting = m.partial && pace > 0 && forecastSeries.length > 0;
  // Room above the higher line for the flag and its label, clear of the legend.
  const top = Math.max(cp, ct, forecasting ? cf : 0, 1) * 1.22;
  const Y = (v: number) => y1 - (v / top) * (y1 - y0);
  for (const [d, a] of made) prod.push([X(d), Y(a)]);
  const forecast: Array<[number, number]> = forecasting ? [prod.at(-1)!, ...forecastSeries.map(([d, v]): [number, number] => [X(d), Y(v)])] : [];
  // The goal is drawn for the whole month: up to today as reported, after today as foreseen.
  planned.forEach(([d, b], i) => {
    if (i <= todayAt) goal.push([X(d), Y(b)]);
    if (i >= todayAt) ahead.push([X(d), Y(b)]);
  });
  const pts = (list: Array<[number, number]>) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  p.push(line(x0, y1, x1, y1, '#2A3340', 1));
  if (ct > 0) p.push(`<polyline points="${pts(goal)}" fill="none" stroke="#7D8792" stroke-width="1.4" stroke-dasharray="4 4"/>`);
  if (ct > 0 && ahead.length > 1) p.push(`<polyline points="${pts(ahead)}" fill="none" stroke="#4E5864" stroke-width="1.2" stroke-dasharray="2 4"/>`);
  if (forecast.length > 1) p.push(`<polyline points="${pts(forecast)}" fill="none" stroke="#6FB4FF" stroke-width="1.8" stroke-dasharray="1 4" stroke-linecap="round" opacity=".9"/>`);
  const box = `x="${x0 - 20}" y="${y0 - 30}" width="${x1 - x0 + 40}" height="${y1 - y0 + 60}"`;
  p.push(`<defs><filter id="pathHalo" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="3.5"/></filter><filter id="pathSoft" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="0.5"/></filter></defs>`);
  const neon = (color: string, w: number) => `<polyline points="${pts(prod)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
  p.push(`<g filter="url(#pathHalo)" opacity=".85">${neon('#1F7BFF', 7)}</g>`, neon('#3D9BFF', 4.2), neon('#A8D2FF', 2.8), `<g filter="url(#pathSoft)">${neon('#EEF6FF', 1.6)}</g>`);
  const [px, py] = prod.at(-1)!;
  if (ct > 0) {
    const [gx, gy] = (ahead.length > 1 ? ahead : goal).at(-1)!;
    p.push(line(gx, gy, gx, gy - 26, '#C7D0D9', 1.4), `<path d="M${gx} ${gy - 26} l14 5 l-14 5 z" fill="#6FA8E6"/>`);
    const goalLabel = `${m.partial ? 'Meta do mês' : 'Meta'} ${m.big(ct)}`;
    const gw = goalLabel.length * 5.1 + 6;
    // A dark patch behind it, so a forecast line passing by never runs through the text.
    if (forecast.length > 1) p.push(r(gx - 6 - gw - 3, gy - 40, gw + 6, 14, '#0F1216', { rx: 3 }));
    p.push(t(gx - 6, gy - 30, goalLabel, { size: 10, weight: 600, color: '#FFFFFF', anchor: 'end' }));
  }
  p.push(`<circle cx="${px}" cy="${py}" r="5" fill="#EEF6FF" stroke="#3D9BFF" stroke-width="2.5"/>`);
  // With a forecast running on to the right, the labels sit above-left of the dot (the empty side of
  // a climbing line). Otherwise to the right, lifted above the dot when it lies on the axis.
  // With a forecast the total alone stands above-left of the dot, on a dark patch (the shortfall to
  // date is already in the text on the left).
  if (forecast.length > 1) {
    const label = m.big(m.total);
    const tw = label.length * 6.4 + 8;
    p.push(r(px - 8 - tw, py - 24, tw, 16, '#0F1216', { rx: 3 }));
    p.push(t(px - 12, py - 12, label, { size: 11, weight: 700, color: '#EEF6FF', anchor: 'end' }));
  }
  const lift = py > y1 - 26 ? -26 : 0;
  const lx0 = px + 12;
  const anchor = 'start';
  if (forecast.length <= 1) p.push(t(lx0, py + 6 + lift, m.big(m.total), { size: 11, weight: 700, color: '#EEF6FF', anchor }));
  if (m.missing > 0 && forecast.length <= 1) p.push(t(lx0, py + 20 + lift, m.partial ? `${m.big(m.missing)} abaixo até hoje` : `faltaram ${m.big(m.missing)}`, { size: 8.5, weight: 500, color: '#6FA8E6', anchor }));
  // Where the month lands at the current pace, named at the end of the dotted line (below it when
  // it would run into the goal's flag).
  if (forecast.length > 1) {
    const [fx, fy] = forecast.at(-1)!;
    const [gx, gy] = ct > 0 ? (ahead.length > 1 ? ahead : goal).at(-1)! : [fx, -999];
    const clash = Math.abs(fx - gx) < 2 && fy + 16 > gy - 32 && fy - 8 < gy - 12;
    const fyLabel = clash ? Math.max(fy, gy) + 16 : fy + 4;
    p.push(`<circle cx="${fx}" cy="${fy}" r="3" fill="#0B0D10" stroke="#6FB4FF" stroke-width="1.6"/>`);
    p.push(t(fx + 8, fyLabel, m.big(cf), { size: 10, weight: 700, color: '#A8D2FF' }));
    p.push(t(fx + 8, fyLabel + 11, 'no ritmo atual', { size: 7.5, weight: 500, color: '#6FA8E6' }));
  }
  // The label sits beside its point on the empty side of a climbing line (left), on a dark patch so
  // the neon never runs through it; a second label close by goes below-right.
  let lastLabel = -Infinity;
  for (const day of [...m.weak].sort((a, b) => a.d - b.d)) {
    const [wx, wy] = prod[day.d] ?? [];
    if (wx == null || wy == null) continue;
    const below = wx - lastLabel < 40;
    lastLabel = wx;
    const label = `dia ${day.d}`;
    const lw = label.length * 4.6 + 8;
    const lx = below ? wx + 7 : wx - 7 - lw;
    const ly = below ? wy + 6 : wy - 6;
    p.push(`<circle cx="${wx}" cy="${wy}" r="3.5" fill="#0B0D10" stroke="#6FB4FF" stroke-width="1.6"/>`);
    p.push(r(lx, ly, lw, 13, '#0B0D10', { rx: 3 }));
    p.push(t(lx + lw / 2, ly + 9.5, label, { size: 8, weight: 600, color: '#6FB4FF', anchor: 'middle' }));
  }
  const mon = m.monthName.slice(0, 3);
  [[1, `1 ${mon}`], [15, '15'], [n, `${n} ${mon}`]].forEach(([d, label]) =>
    p.push(t(X(Number(d)), y1 + 16, String(label), { size: 8, color: '#7D8792', anchor: 'middle' })),
  );
  const ly = y1 + 34;
  p.push(line(x0, ly - 3, x0 + 16, ly - 3, '#3D9BFF', 3), t(x0 + 22, ly, 'produzido', { size: 8.5, color: '#C7D0D9' }));
  if (ct > 0) p.push(line(x0 + 84, ly - 3, x0 + 100, ly - 3, '#7D8792', 1.4, '4 3'), t(x0 + 106, ly, 'meta acumulada', { size: 8.5, color: '#C7D0D9' }));
  if (ct > 0 && ahead.length > 1) p.push(line(x0 + 186, ly - 3, x0 + 202, ly - 3, '#4E5864', 1.2, '2 3'), t(x0 + 208, ly, 'meta prevista', { size: 8.5, color: '#C7D0D9' }));
  if (forecast.length > 1) {
    const fl = ct > 0 && ahead.length > 1 ? x0 + 280 : ct > 0 ? x0 + 186 : x0 + 84;
    p.push(`<line x1="${fl}" y1="${ly - 3}" x2="${fl + 16}" y2="${ly - 3}" stroke="#6FB4FF" stroke-width="1.8" stroke-dasharray="1 4" stroke-linecap="round"/>`, t(fl + 22, ly, 'no ritmo atual', { size: 8.5, color: '#C7D0D9' }));
  }
  return p.join('');
}
function bFigures(m: Balance) {
  const p: string[] = [];
  const f = m.figures;
  const delta = (now: number, was: number | undefined | null) =>
    was && was > 0 ? `${now >= was ? '▲' : '▼'} ${nf(Math.abs(now / was - 1) * 100, 1)}% vs ${m.previousName}` : '';
  const list: Array<[string, string, string]> = [];
  if (m.counts.pieces) list.push([nf(f.pieces), 'Peças', delta(f.pieces, f.was?.pieces)]);
  if (m.counts.pallets) list.push([nf(f.pallets), 'Paletes', delta(f.pallets, f.was?.pallets)]);
  if (f.tons > 0) list.push([nf(f.tons, f.tons >= 100 ? 0 : 1), 'Toneladas', delta(f.tons, f.was?.tons)]);
  if (f.utilization != null)
    list.push([
      pct(f.utilization),
      'Aproveitamento',
      f.was?.utilization != null
        ? Math.round(Math.abs(f.utilization - f.was.utilization) * 100) === 0
          ? `igual a ${m.previousName}`
          : `${f.utilization >= f.was.utilization ? '▲' : '▼'} ${nf(Math.abs(f.utilization - f.was.utilization) * 100)} pontos vs ${m.previousName}`
        : '',
    ]);
  const fw = CW / Math.max(list.length, 1);
  list.forEach(([value, label, d], i) => {
    const x = PX + i * fw;
    if (i) p.push(line(x - 14, 0, x - 14, 60, C.line));
    p.push(t(x, 10, label.toUpperCase(), { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    p.push(t(x, 38, value, { size: 20, weight: 700, color: C.text }));
    if (d) p.push(t(x, 56, d, { size: 9, weight: 500, color: C.primary }));
  });
  if (m.lost >= 1 && m.target > 0)
    p.push(insight(84, ['Sem as paradas, o mês chegaria a ', B(`${m.big(m.withoutStops)} ${m.unit.name}`), `: ${pct(m.withoutStops / m.target)} da meta.${m.lost > m.missing && m.missing > 0 ? ' As paradas custaram mais do que faltou.' : ''}`]));
  else if (m.lost >= 1)
    p.push(insight(84, ['As paradas custaram cerca de ', B(`${m.big(m.lost)} ${m.unit.name}`), ' no mês.']));
  else return block(60, ...p);
  return block(126, ...p);
}
function bActions(m: Balance) {
  const cards: Array<{ ic: string; title: string; big: string; unit: string; text: string; loss: number }> = [];
  const u = m.unit.name;
  if (m.behind && m.shifts.length > 1) {
    const other = m.shifts.find((shift) => shift !== m.behind && shift.ratio != null);
    cards.push({
      ic: 'users',
      title: `${m.behind.name} abaixo da meta`,
      big: `−${m.big(m.behind.target - m.behind.achieved)}`,
      unit: `${u} contra a meta do turno`,
      text: `Fez ${pct(m.behind.ratio ?? 0)}${other ? `; o ${other.name}, ${pct(other.ratio ?? 0)}` : ''}.`,
      loss: m.behind.target - m.behind.achieved,
    });
  }
  if (m.lost >= 1)
    cards.push({
      ic: 'stop',
      title: 'Linha parada',
      big: `−${m.big(m.lost)}`,
      unit: `${u} em ${hours(m.stoppedSeconds)} sem produzir`,
      text: m.stopCount ? `${nf(m.stopCount)} paradas no mês.` : 'Tempo com o contador parado.',
      loss: m.lost,
    });
  if (m.weak.length)
    cards.push({
      ic: 'calendar',
      title: m.weak.length > 1 ? `Dias ${m.weak.map((day) => day.d).join(' e ')}` : `Dia ${m.weak[0].d}`,
      big: `−${m.big(m.lossWeak)}`,
      unit: `${u} abaixo da meta ${m.weak.length > 1 ? 'nesses dias' : 'nesse dia'}`,
      text: `${m.weak.map((day) => pct(day.ratio ?? 0)).join(' e ')} da meta.`,
      loss: m.lossWeak,
    });
  if (m.idleDays.length)
    cards.push({
      ic: 'calendar',
      title: `${m.idleDays.length} dia${m.idleDays.length === 1 ? '' : 's'} sem produção`,
      big: `−${m.big(m.lossIdleDays)}`,
      unit: `${u} de meta sem a linha produzir`,
      text: m.idleDays.length <= 4 ? `Dias ${m.idleDays.map((day) => day.d).join(', ')}.` : 'Dias com meta e contador parado.',
      loss: m.lossIdleDays,
    });
  if (m.time.offline >= 3600)
    cards.push({
      ic: 'wifi',
      title: 'Sem comunicação',
      big: hours(m.time.offline),
      unit: 'sem dado da IHM no turno',
      text: 'Fica de fora: não é parada.',
      loss: 0,
    });
  const shown = cards.sort((a, b) => b.loss - a.loss).slice(0, 3);
  const p = [opener('02', 'O que olhar agora', 'alert', m.missing > 0 ? 'Onde ficou o que faltou para a meta' : 'Onde ainda há produção a ganhar', 'em ordem de impacto')];
  if (!shown.length) {
    p.push(empty(HEAD_H + 10, 'Nada a destacar: a linha produziu sem perdas relevantes no mês.'));
    return block(HEAD_H + 16, ...p);
  }
  const tw = (CW - 2 * 14) / 3;
  shown.forEach((card, i) => {
    const x = PX + i * (tw + 14);
    const y = HEAD_H;
    const firstCard = i === 0;
    p.push(r(x, y, tw, 132, firstCard ? C.primary : '#FFFFFF', { rx: 12, stroke: firstCard ? undefined : C.line }));
    p.push(tile(card.ic, x + 18, y + 18, 24, firstCard ? '#FFFFFF' : C.ice, C.primary));
    p.push(t(x + 52, y + 35, card.title, { size: 11, weight: 600, color: firstCard ? '#FFFFFF' : C.primary }));
    p.push(t(x + 18, y + 82, card.big, { size: 30, weight: 700, color: firstCard ? '#FFFFFF' : C.primary, spacing: -0.8 }));
    p.push(t(x + 18, y + 100, card.unit, { size: 9.5, color: firstCard ? C.pale : C.muted }));
    p.push(t(x + 18, y + 118, card.text, { size: 9.5, weight: 500, color: firstCard ? '#FFFFFF' : C.text }));
  });
  return block(HEAD_H + 132, ...p);
}

// ---------- page 2: the days ----------
function shade(ratio: number | null) {
  return ratio == null
    ? { fill: C.wash, ink: C.soft, sub: C.soft }
    : ratio >= 1
      ? { fill: C.primary, ink: '#FFFFFF', sub: C.pale }
      : ratio >= 0.9
        ? { fill: C.sky, ink: C.primary, sub: C.primary }
        : { fill: C.ice, ink: C.primary, sub: C.muted };
}
function bCalendar(m: Balance) {
  const p = [opener('03', 'Cada dia do mês', 'calendar', m.judged.length ? `Meta batida em ${m.met} de ${m.judged.length} dias` : `${m.worked.length} dias com produção`, 'cor mais escura = mais perto da meta')];
  const cg = 6;
  const cw = (CW - 6 * cg) / 7;
  const startWeekday = m.days[0].weekday;
  const rows = Math.ceil((m.days.length + startWeekday) / 7);
  const ch = rows > 5 ? 50 : 58;
  const top = HEAD_H + 4;
  WEEK.forEach((name, i) => p.push(t(PX + i * (cw + cg) + cw / 2, top, name.toUpperCase(), { size: 7.5, weight: 600, color: C.soft, anchor: 'middle', spacing: 1.2 })));
  const dec = m.unit.decimals;
  for (const day of m.days) {
    const index = day.d - 1 + startWeekday;
    const x = PX + (index % 7) * (cw + cg);
    const y = top + 12 + Math.floor(index / 7) * (ch + cg);
    const k = shade(day.open ? null : day.ratio);
    const isWeak = m.weakSet.has(day.d);
    p.push(r(x, y, cw, ch, day.future ? '#FFFFFF' : k.fill, { rx: 6, stroke: isWeak ? C.accent : day.future ? C.line : undefined, sw: isWeak ? 2.5 : 1, dash: day.future ? '3 3' : undefined }));
    p.push(t(x + 9, y + 16, String(day.d), { size: 9, weight: 600, color: day.future ? C.soft : k.sub }));
    if (isWeak) p.push(icon('down', x + cw - 22, y + 6, 13, C.accent, 2.6));
    const low = ch - 8;
    if (day.future) continue;
    if (day.off) p.push(t(x + 9, y + low - 3, 'sem produção', { size: 8, color: C.soft }));
    else if (day.ratio != null && !day.open) {
      p.push(t(x + 9, y + low - 13, pct(day.ratio), { size: 15, weight: 600, color: k.ink }));
      p.push(t(x + 9, y + low, `${nf(day.produced, day.produced >= 100 ? 0 : dec)} ${m.unit.unit}`, { size: 8, color: k.sub }));
    } else {
      p.push(t(x + 9, y + low - 13, nf(day.produced, day.produced >= 100 ? 0 : dec), { size: 15, weight: 600, color: C.text }));
      p.push(t(x + 9, y + low, day.open ? 'em andamento' : m.unit.unit, { size: 8, color: C.soft }));
    }
  }
  const ly = top + 12 + rows * (ch + cg) + 12;
  [[C.primary, 'meta batida'], [C.sky, '90 a 99% da meta'], [C.ice, 'abaixo de 90%'], [C.wash, 'sem meta ou sem produção']].forEach(([fill, label], i) => {
    const x = PX + i * 124;
    p.push(r(x, ly - 9, 11, 11, fill, { rx: 3, stroke: fill === C.ice || fill === C.wash ? C.line : undefined }));
    p.push(t(x + 17, ly, label, { size: 9, color: C.muted }));
  });
  if (m.weak.length) {
    p.push(r(PX + 4 * 124 + 30, ly - 9, 11, 11, '#FFFFFF', { rx: 3, stroke: C.accent, sw: 2 }));
    p.push(t(PX + 4 * 124 + 47, ly, 'dias mais fracos', { size: 9, color: C.muted }));
  }
  if (!m.weak.length || m.lossWeak < 0.5) return block(ly + 4, ...p);
  const iy = ly + 20;
  const names = m.weak.map((day) => day.d).join(' e ');
  p.push(insight(iy, [`${m.weak.length > 1 ? `Os dias ${names}, sozinhos,` : `O dia ${names}, sozinho,`} deixaram de fazer `, B(`${m.big(m.lossWeak)} ${m.unit.name}`), m.missing > 0 ? ` dos ${m.big(m.missing)} que faltaram para a meta.` : ' em relação à meta.']));
  return block(iy + 42, ...p);
}
function bWeeks(m: Balance) {
  const best = [...m.weeks].filter((w) => w.target > 0).sort((a, b) => b.produced / b.target - a.produced / a.target)[0];
  const allAbove90 = m.weeks.length > 0 && m.weeks.every((w) => !w.target || w.produced / w.target >= 0.9);
  const heading = !m.weeks.length
    ? 'Sem produção no mês'
    : allAbove90 && m.target > 0
      ? 'Todas as semanas passaram de 90% da meta'
      : best
        ? `A melhor semana foi ${best.label}`
        : `${m.weeks.length} semanas com produção`;
  const p = [opener('04', 'Semana a semana', 'weeks', heading, `produzido de meta, em ${m.unit.name}`)];
  const wg = 10;
  const count = Math.max(m.weeks.length, 1);
  const ww = (CW - (count - 1) * wg) / count;
  m.weeks.forEach((w, i) => {
    const x = PX + i * (ww + wg);
    const ratio = w.target > 0 ? w.produced / w.target : null;
    p.push(r(x, HEAD_H, ww, 84, C.wash, { rx: 10 }));
    p.push(t(x + 14, HEAD_H + 22, w.label, { size: 9, color: C.muted }));
    p.push(t(x + 14, HEAD_H + 50, ratio != null ? pct(ratio) : m.big(w.produced), { size: 19, weight: 600, color: ratio != null && ratio >= 1 ? C.primary : C.text }));
    p.push(t(x + 14, HEAD_H + 70, ratio != null ? `${m.big(w.produced)} de ${m.big(w.target)}` : m.unit.name, { size: 8.5, color: C.muted }));
    if (ratio != null)
      p.push(r(x + 14, HEAD_H + 76, ww - 28, 3, '#FFFFFF', { rx: 1.5 }), r(x + 14, HEAD_H + 76, (ww - 28) * Math.min(ratio, 1), 3, ratio >= 1 ? C.primary : C.sky, { rx: 1.5 }));
  });
  return block(HEAD_H + 84, ...p);
}

// ---------- page 3: production ----------
function bDaily(m: Balance) {
  const names = m.weak.map((day) => day.d).join(' e ');
  const heading = m.weak.length ? `${m.weak.length > 1 ? `Os dias ${names} foram os mais fracos` : `O dia ${names} foi o mais fraco`} do mês` : 'A produção de cada dia, contra a meta';
  const p = [opener('05', 'Produção dia a dia', 'bars', heading, `${m.unit.name} · traço = meta do dia`)];
  const gx = PX + 30;
  const gy = HEAD_H + 22;
  const gw = CW - 30;
  const gh = 200;
  const max = Math.max(...m.days.map((day) => Math.max(day.produced, day.target)), 1);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => max / s <= 4) ?? 10000;
  const top = Math.ceil((max * 1.05) / step) * step;
  for (let v = 0; v <= top; v += step) {
    const y = gy + gh - (v / top) * gh;
    p.push(line(gx, y, gx + gw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(gx - 8, y + 3, nf(v), { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  const slot = gw / m.days.length;
  for (const day of m.days) {
    const x = gx + (day.d - 1) * slot;
    const isWeak = m.weakSet.has(day.d);
    if (day.produced > 0) {
      const bh = (day.produced / top) * gh;
      const fill = isWeak ? C.accent : day.ratio != null && day.ratio >= 1 ? C.primary : C.pale;
      p.push(r(x + slot * 0.18, gy + gh - bh, slot * 0.64, bh, fill, { rx: 2 }));
      if (isWeak && day.ratio != null) p.push(t(x + slot / 2, gy + gh - bh - 8, pct(day.ratio), { size: 9, weight: 700, color: C.accent, anchor: 'middle' }));
    }
    if (day.target > 0) {
      const ty = gy + gh - (day.target / top) * gh;
      p.push(line(x + 1.5, ty, x + slot - 1.5, ty, C.text, 1.4));
    }
    p.push(t(x + slot / 2, gy + gh + 16, String(day.d), { size: 7.5, weight: isWeak ? 700 : 400, color: isWeak ? C.accent : day.produced > 0 ? C.muted : C.line, anchor: 'middle' }));
  }
  if (!m.weak.length) return block(gy + gh + 20, ...p);
  const iy = gy + gh + 34;
  const flagged = m.openAnomalies.filter((item) => m.weakSet.has(dayOf(item.production_date)));
  p.push(
    insight(
      iy,
      flagged.length
        ? ['A verificação de dados tem avisos ', B(`em ${[...new Set(flagged.map((item) => brDay(item.production_date)))].join(' e ')}`), ': confira a contagem desses dias.']
        : ['Abra ', B(m.weak.length > 1 ? 'esses dias' : 'esse dia'), ' na tela de Produção para ver as paradas de cada turno.'],
    ),
  );
  return block(iy + 42, ...p);
}
function bStopHours(m: Balance) {
  const totalStopped = m.byHour.reduce((sum, value) => sum + value, 0);
  const active = m.byHour.map((value, hour) => ({ hour, value })).filter((item) => item.value > 0);
  const worst = [...active].sort((a, b) => b.value - a.value)[0];
  const heading = worst ? `A linha mais para entre ${worst.hour}h e ${worst.hour + 1}h` : 'Sem paradas registradas no mês';
  const p = [opener('06', 'Em que hora a linha para', 'pulse', heading, 'tempo parado por hora do dia, no mês')];
  if (!worst) {
    p.push(empty(HEAD_H + 10, 'O registro de paradas não tem paradas neste mês.'));
    return block(HEAD_H + 16, ...p);
  }
  const fromHour = Math.min(...active.map((item) => item.hour));
  const toHour = Math.max(...active.map((item) => item.hour));
  const hoursShown = Array.from({ length: toHour - fromHour + 1 }, (_, i) => fromHour + i);
  const ax = PX + 30;
  const ay = HEAD_H + 22;
  const aw = CW - 30;
  const ah = 140;
  const max = Math.max(...m.byHour) / 3600;
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((s) => max / s <= 4) ?? 100;
  const top = Math.max(step, Math.ceil((max * 1.1) / step) * step);
  for (let v = 0; v <= top + 1e-9; v += step) {
    const y = ay + ah - (v / top) * ah;
    p.push(line(ax, y, ax + aw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(ax - 8, y + 3, `${nf(v, step < 1 ? 1 : 0)} h`, { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  const slot = aw / hoursShown.length;
  hoursShown.forEach((hour, i) => {
    const v = m.byHour[hour] / 3600;
    const bh = (v / top) * ah;
    const isWorst = hour === worst.hour;
    const x = ax + i * slot;
    p.push(r(x + slot * 0.16, ay + ah - bh, slot * 0.68, bh, isWorst ? C.accent : C.pale, { rx: 2 }));
    if (isWorst) p.push(t(x + slot / 2, ay + ah - bh - 8, hours(m.byHour[hour]), { size: 9, weight: 700, color: C.accent, anchor: 'middle' }));
    p.push(t(x + slot / 2, ay + ah + 16, `${hour}h`, { size: 8, weight: isWorst ? 700 : 400, color: isWorst ? C.accent : C.muted, anchor: 'middle' }));
  });
  const iy = ay + ah + 34;
  p.push(insight(iy, ['Das ', B(`${worst.hour}h às ${worst.hour + 1}h`), ` está ${pct(worst.value / totalStopped)} de todo o tempo parado do mês: vale olhar o que acontece nesse horário.`]));
  return block(iy + 42, ...p);
}

// ---------- page 4: time and stops ----------
function bTime(m: Balance) {
  const ph = Math.round(m.time.producing / 3600);
  const sh = Math.round(m.time.idle / 3600);
  const mh = Math.round(m.time.manual / 3600);
  const p = [opener('07', 'Para onde foi o tempo', 'clock', `${nf(ph)} das ${nf(ph + sh + mh)} horas de turno produzindo`, 'cada quadrado é 1 hora de turno')];
  const parts: Array<[number, string, string]> = [
    [ph, C.pale, 'produzindo'],
    [sh, C.accent, 'parada'],
    [mh, C.sky, 'em manual'],
  ];
  const fy = HEAD_H + 22;
  parts.forEach(([v, color, label], i) => {
    const x = PX + i * 170;
    p.push(r(x, fy - 22, 4, 38, color, { rx: 2 }));
    p.push(t(x + 14, fy - 2, `${nf(v)} h`, { size: 20, weight: 600, color: i === 1 ? C.accent : C.text }));
    p.push(t(x + 14, fy + 14, label, { size: 10, color: C.muted }));
  });
  const totalHours = ph + sh + mh;
  // One square per hour while it fits; past 540 hours a square is 2 hours.
  const per = totalHours > 540 ? Math.ceil(totalHours / 540) : 1;
  const cols = 36;
  const gap = 3;
  const size = (CW - (cols - 1) * gap) / cols;
  const wy = fy + 40;
  let n = 0;
  for (const [v, color] of parts)
    for (let i = 0; i < Math.round(v / per); i++, n++)
      p.push(r(PX + (n % cols) * (size + gap), wy + Math.floor(n / cols) * (size + gap), size, size, color, { rx: 2 }));
  const wEnd = wy + Math.ceil(n / cols) * (size + gap);
  p.push(t(PX, wEnd + 18, `${per > 1 ? `Cada quadrado é ${per} horas. ` : ''}${m.time.offline >= 3600 ? `Outras ${hours(m.time.offline)} sem comunicação com a IHM ficam de fora: não são parada.` : 'Tempo sem comunicação com a IHM nunca conta como parada.'}`, { size: 9.5, color: C.soft }));
  if (m.lost < 1) return block(wEnd + 22, ...p);
  const iy = wEnd + 34;
  p.push(insight(iy, ['As ', B(`${hours(m.stoppedSeconds)} ${m.time.manual >= 3600 ? 'parada ou em manual' : 'paradas'}`), ' equivalem a cerca de ', B(`${m.big(m.lost)} ${m.unit.name}`), m.missing > 0 && m.lost > m.missing ? `: mais do que os ${m.big(m.missing)} que faltaram.` : ' no ritmo normal da linha.']));
  return block(iy + 42, ...p);
}
const STATE_NAME = { idle: 'linha parada', manual: 'em manual', offline: 'sem IHM' } as const;
function bStops(m: Balance) {
  const first = m.longest[0];
  const heading = first ? `A maior parada durou ${span(first.seconds)}, em ${brDay(new Date(new Date(first.startedAt).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10))}` : 'Sem paradas longas no mês';
  const p = [opener('08', 'As paradas mais longas', 'stop', heading, `${nf(m.stopCount)} paradas · ${hours(m.stoppedSeconds)} no mês`)];
  if (!first) {
    p.push(empty(HEAD_H + 10, 'O registro de paradas não tem paradas neste mês.'));
    return block(HEAD_H + 16, ...p);
  }
  const smax = first.seconds;
  const bx = PX + 230;
  const bw = CW - 230 - 70;
  m.longest.forEach((stop, i) => {
    const y = HEAD_H + 16 + i * 36;
    const local = new Date(new Date(stop.startedAt).getTime() - 3 * 3600 * 1000).toISOString();
    const label = `${brDay(local.slice(0, 10))} às ${local.slice(11, 16)}`;
    const topOne = i === 0;
    p.push(t(PX, y, label, { size: 11, weight: topOne ? 700 : 500, color: topOne ? C.primary : C.text }));
    p.push(t(PX + 112, y, `${STATE_NAME[stop.state]}${stop.product ? ` · ${stop.product}` : ''}`, { size: 9, color: C.muted }));
    p.push(r(bx, y - 10, bw, 12, C.wash, { rx: 6 }));
    p.push(r(bx, y - 10, bw * (stop.seconds / smax), 12, topOne ? C.primary : C.sky, { rx: 6 }));
    p.push(t(W - PX, y, span(stop.seconds), { size: 11, weight: topOne ? 700 : 600, color: topOne ? C.primary : C.text, anchor: 'end' }));
  });
  const iy = HEAD_H + 16 + m.longest.length * 36 - 4;
  const sum = m.longest.reduce((total, stop) => total + stop.seconds, 0);
  p.push(insight(iy, [`${m.longest.length > 1 ? `As ${m.longest.length} paradas mais longas somaram` : 'A parada mais longa somou'} `, B(span(sum)), m.stoppedSeconds > 0 ? `: ${pct(sum / m.stoppedSeconds)} de todo o tempo parado do mês.` : '.']));
  return block(iy + 42, ...p);
}

// ---------- page 5: shifts, products, the data ----------
function bShifts(m: Balance) {
  const withTarget = m.shifts.filter((shift) => shift.ratio != null);
  const heading = !m.shifts.length
    ? 'Sem turnos no mês'
    : m.behind
      ? withTarget.length > 1 && withTarget.some((shift) => (shift.ratio ?? 0) >= 1)
        ? `${withTarget.filter((shift) => (shift.ratio ?? 0) >= 1).map((shift) => shift.name).join(' e ')} bateu a meta; ${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)}`
        : `${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)} da meta`
      : withTarget.length
        ? 'Todos os turnos bateram a meta'
        : 'O que cada turno produziu';
  const p = [opener('09', 'Os turnos lado a lado', 'users', heading, withTarget.length ? 'meta de cada turno no mês' : undefined)];
  const count = Math.max(m.shifts.length, 1);
  const cwid = (CW - (count - 1) * 14) / count;
  m.shifts.forEach((shift, i) => {
    const x = PX + i * (cwid + 14);
    const y = HEAD_H;
    const isBehind = shift === m.behind;
    p.push(r(x, y, cwid, 150, C.wash, { rx: 12, stroke: isBehind ? C.accent : undefined, sw: 2 }));
    p.push(t(x + 22, y + 30, shift.name.toUpperCase(), { size: 9, weight: 600, color: C.muted, spacing: 2.4 }));
    if (shift.time && count <= 2) p.push(t(x + cwid - 22, y + 30, shift.time, { size: 9.5, color: C.muted, anchor: 'end' }));
    p.push(t(x + 22, y + 72, m.big(shift.produced), { size: 30, weight: 600 }));
    p.push(t(x + 22, y + 90, m.unit.name, { size: 10, color: C.muted }));
    if (isBehind && count <= 2)
      p.push(t(x + cwid - 22, y + 72, `−${m.big(shift.target - shift.achieved)}`, { size: 18, weight: 700, color: C.accent, anchor: 'end' }), t(x + cwid - 22, y + 90, 'contra a meta', { size: 9, color: C.muted, anchor: 'end' }));
    if (shift.ratio != null) {
      p.push(r(x + 22, y + 106, cwid - 44, 8, '#FFFFFF', { rx: 4 }));
      p.push(r(x + 22, y + 106, (cwid - 44) * Math.min(shift.ratio, 1), 8, isBehind ? C.accent : C.primary, { rx: 4 }));
    }
    const parts: Part[] = [];
    if (shift.ratio != null) parts.push([`${pct(shift.ratio)} da meta`, { weight: 600, color: C.primary }]);
    if (shift.utilization != null) parts.push(`${parts.length ? '  ·  ' : ''}${pct(shift.utilization)} de aproveitamento`);
    p.push(rich(x + 22, y + 134, parts, { size: count > 2 ? 9 : 10, color: C.muted }));
  });
  if (!m.behind || m.shifts.length < 2) return block(HEAD_H + 150, ...p);
  const gap = m.behind.target - m.behind.achieved;
  const iy = HEAD_H + 168;
  p.push(insight(iy, [`Se o ${m.behind.name} chegasse à meta, o mês teria `, B(`mais ${m.big(gap)} ${m.unit.name}`), m.missing > 0 && gap >= m.missing ? ': o suficiente para bater a meta do mês.' : '.']));
  return block(iy + 42, ...p);
}
function bProducts(m: Balance) {
  const lead = m.products[0];
  const heading = !lead
    ? 'Sem produto registrado'
    : lead.share >= 0.6
      ? `${lead.name} foi a maior parte do mês`
      : lead.share >= 0.4
        ? `${lead.name} foi quase metade do mês`
        : `${lead.name} foi o mais produzido`;
  const p = [opener('10', 'O que foi produzido', 'box', heading, `${m.unit.name} por produto`)];
  if (!lead) return block(HEAD_H, ...p);
  const shades = [C.primary, C.mid, C.accent, C.sky, C.pale];
  let px = PX;
  m.products.forEach((prod, i) => {
    const w = CW * prod.share;
    p.push(r(px, HEAD_H, w - 2, 22, shades[i], { rx: 3 }));
    if (prod.share > 0.1) p.push(t(px + 8, HEAD_H + 15, pct(prod.share), { size: 9.5, weight: 600, color: i < 3 ? '#FFFFFF' : C.primary }));
    px += w;
  });
  m.products.forEach((prod, i) => {
    const y = HEAD_H + 54 + i * 24;
    p.push(r(PX, y - 8, 9, 9, shades[i], { rx: 2 }));
    p.push(t(PX + 16, y, prod.name, { size: 10.5, weight: i === 0 ? 600 : 400 }));
    p.push(line(PX + 220, y - 3, W - PX - 110, y - 3, C.line, 0.8, '1 3'));
    p.push(t(W - PX - 54, y, pct(prod.share), { size: 10, color: C.muted, anchor: 'end' }));
    p.push(t(W - PX, y, m.big(prod.value), { size: 10.5, weight: 600, anchor: 'end' }));
  });
  return block(HEAD_H + 54 + (m.products.length - 1) * 24 + 6, ...p);
}
function bCheck(m: Balance) {
  const rows: Array<[string, string]> = [['Contagem', 'Lida do contador da IHM e fechada ao fim de cada turno, como na tela de Produção.']];
  if (m.anomalies) {
    if (m.openAnomalies.length)
      rows.push(['Avisos', `${m.openAnomalies.length} aviso${m.openAnomalies.length === 1 ? '' : 's'} da verificação de dados em aberto (${[...new Set(m.openAnomalies.map((item) => brDay(item.production_date)))].slice(0, 5).join(', ')}).`]);
    else if (m.fixedAnomalies.length)
      rows.push(['Ajustes', `${m.fixedAnomalies.length} aviso${m.fixedAnomalies.length === 1 ? '' : 's'} da verificação de dados já tratado${m.fixedAnomalies.length === 1 ? '' : 's'} no mês.`]);
    else rows.push(['Avisos', 'A verificação de dados não encontrou nada a corrigir no mês.']);
  }
  rows.push(['Sem IHM', m.time.offline >= 60 ? `${hours(m.time.offline)} sem comunicação, mostradas à parte e nunca como parada.` : 'A IHM comunicou durante todo o horário de turno.']);
  if (m.openShifts) rows.push(['Em aberto', `${m.openShifts} turno${m.openShifts === 1 ? '' : 's'} ainda em andamento quando o balanço foi gerado.`]);
  const p = [opener('11', 'Conferência dos dados', 'shield', m.openAnomalies.length ? 'Há avisos a conferir na contagem' : 'De onde vêm os números', 'como o balanço foi calculado')];
  rows.forEach(([label, text], i) => {
    const y = HEAD_H + 6 + i * 30;
    p.push(t(PX, y, label, { size: 10, weight: 600, color: C.primary }));
    p.push(t(PX + 90, y, text, { size: 10 }));
    p.push(line(PX, y + 12, W - PX, y + 12));
  });
  return block(HEAD_H + 6 + (rows.length - 1) * 30 + 12, ...p);
}

/** The five sheets, as standalone SVG documents (ids made unique per sheet). */
export function balancePages(input: BalanceInput) {
  const m = buildBalance(input);
  const page = (n: number, top: number, blocks: Block[], gap: number) =>
    sheet((n === 1 ? band(m) + heroBlock(m) : head(m)) + stack(top, blocks, gap) + foot(n, m));
  const pages = [
    page(1, BAND + 34, [bFigures(m), bActions(m)], 44),
    page(2, 140, [bCalendar(m), bWeeks(m)], 52),
    page(3, 140, [bDaily(m), bStopHours(m)], 56),
    page(4, 140, [bTime(m), bStops(m)], 56),
    page(5, 140, [bShifts(m), bProducts(m), bCheck(m)], 48),
  ];
  return uniqueIds(pages);
}

/** Sheets shown on one page must not share ids: each sheet's get a suffix of their own. */
export function uniqueIds(pages: string[]) {
  return pages.map((svg, i) =>
    svg
      .replace(/id="([^"]+)"/g, `id="$1-p${i}"`)
      .replace(/url\(#([^)]+)\)/g, `url(#$1-p${i})`)
      .replace(/href="#([^"]+)"/g, `href="#$1-p${i}"`),
  );
}

export const kit = {
  W, H, PX, CW, C, HEAD_H, nf, pct, t, rich, r, line, B, hours, span, brDay,
  icon, tile, opener, insight, block, stack, empty,
};
export type { Part, Block };
