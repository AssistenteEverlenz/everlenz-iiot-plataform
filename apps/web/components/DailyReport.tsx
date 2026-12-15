/*
 * Relatório do dia / do turno: one day (or one shift) of a ceramic line on two A4 sheets, in the
 * same identity as the monthly balance (MonthlyBalance.tsx, whose drawing kit it reuses).
 *
 * Sheet 1 is the day at a glance: the hero number on the brand band with the path of the day
 * against the goal, the supporting figures, what the stops cost, then the shifts side by side (a
 * day) or the shift's pace (a shift). Sheet 2 is hour by hour, where the time went (with the
 * timeline of the machine's states) and the products. Every figure comes from the report the
 * screen shows (the shift row, its photo or live detail, and the hour-by-hour chart data), so
 * paper and screen never disagree.
 */
import { brandBand, brandFoot, brandHead, kit, sheet, uniqueIds, type Block, type Part } from './MonthlyBalance';
import { metricInfo, stateInfo, type ProductionMetric, type ShiftBoardResponse } from './ShiftBoard';
import type { DetailData } from './ShiftDetailModal';
import type { AdherenceRow } from './ShiftAdherence';

const { W, H, PX, CW, C, HEAD_H, nf, pct, t, rich, r, line, B, hours, span, brDay, opener, insight, block, stack, empty } = kit;

export interface DailyPart {
  name: string;
  start: string | null;
  end: string | null;
  pieces: number;
  milheiros: number;
  pallets: number;
  tons: number;
  target: number | null;
  producing: number;
  idle: number;
  manual: number;
}

export interface DailyInput {
  kind: 'day' | 'shift';
  deviceName: string;
  siteName: string;
  date: string;
  shiftName: string;
  start: string | null;
  end: string | null;
  open: boolean;
  offShift: boolean;
  totals: { pieces: number; milheiros: number; pallets: number; tons: number };
  time: { producing: number; idle: number; manual: number; offline: number; planned: number };
  target: number | null;
  targetMetric: ProductionMetric | null;
  products: Array<{ product_code: string; pieces: number; pallets: number; tons: number }>;
  /** A day's shifts (empty for a shift). */
  parts: DailyPart[];
  hours: DetailData['hours'];
  pallets: DetailData['pallets'];
  board: ShiftBoardResponse | null;
  /** The stops the recorder wrote for the day (/devices/:id/stops); null while not loaded. */
  stopEvents?: StopEvent[] | null;
  /** Registered × real start, pauses and end (ShiftAdherence.rowsOf), when the recorder has them. */
  adherence?: AdherenceRow[] | null;
  /** The card's own formulas over the period ("cortes por minuto"). */
  calculated?: Array<{ label: string; value: string; unit: string }>;
}
/** One stop as the recorder wrote it: seconds are the in-shift part, micro is under 3 min. */
export interface StopEvent {
  startedAt: string;
  endedAt: string | null;
  seconds: number | null;
  state: string;
  planned: boolean;
  micro?: boolean;
}

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
/** HH:MM in plant time (UTC−3). */
const clockOf = (iso: string | null | undefined) =>
  iso ? new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16) : '';
const hourOf = (iso: string) => Number(clockOf(iso).slice(0, 2));
const fullDate = (date: string) => date.split('-').reverse().join('/');
/** A pallet's time as the board reads it: minutes and seconds under ten minutes ("1 min 30 s"). */
const clockSpan = (seconds: number) => {
  if (seconds >= 600) return span(seconds);
  const whole = Math.round(seconds);
  const min = Math.floor(whole / 60);
  const sec = whole % 60;
  return min ? (sec ? `${min} min ${sec} s` : `${min} min`) : `${sec} s`;
};

function model(input: DailyInput) {
  const metric: ProductionMetric = input.targetMetric ?? 'milheiros';
  const unit = metricInfo[metric];
  const of = (v: { pieces: number; milheiros?: number; pallets: number; tons: number }) =>
    metric === 'milheiros' ? v.pieces / 1000 : metric === 'blocks' ? v.pieces : metric === 'pallets' ? v.pallets : v.tons;
  const big = (v: number) => nf(v, Math.abs(v) >= 100 ? 0 : unit.decimals);
  const total = of(input.totals);
  const target = input.target && input.target > 0 ? input.target : null;
  const ratio = target ? total / target : null;
  const stopped = input.time.idle + input.time.manual;
  const busy = input.time.producing + stopped;
  const utilization = busy > 0 ? input.time.producing / busy : null;
  const rate = input.time.producing > 0 ? total / (input.time.producing / 3600) : 0;
  const lost = (stopped / 3600) * rate;
  const parts = input.parts
    .map((part) => {
      const value = of(part);
      const partBusy = part.producing + part.idle + part.manual;
      return {
        ...part,
        value,
        ratio: part.target && part.target > 0 ? value / part.target : null,
        utilization: partBusy > 0 ? part.producing / partBusy : null,
      };
    })
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  const withTarget = parts.filter((part) => part.ratio != null);
  // The shift that fell short of its own goal (the furthest one when more did): a shift past its
  // goal is never "behind", even when another did better.
  const behind = withTarget.length > 1 ? [...withTarget].filter((part) => (part.ratio ?? 0) < 1).sort((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0))[0] ?? null : null;
  const hourly = input.hours.map((hour) => ({ ...hour, value: of(hour) }));
  const productsTotal = input.products.reduce((sum, product) => sum + of({ ...product, pieces: product.pieces }), 0);
  const ranked = input.products
    .map((product) => ({ name: product.product_code, value: of(product) }))
    .filter((product) => product.value > 0)
    .sort((a, b) => b.value - a.value);
  // Every product with its own counts, for the table under the split bar.
  const productRows = input.products
    .map((product) => ({ name: product.product_code, value: of(product), pieces: product.pieces, pallets: product.pallets, tons: Number(product.tons) }))
    .filter((product) => product.value > 0 || product.pieces > 0)
    .sort((a, b) => b.value - a.value || b.pieces - a.pieces);
  const products = ranked.slice(0, 4).map((product) => ({ ...product, share: productsTotal > 0 ? product.value / productsTotal : 0 }));
  if (ranked.length > 4) {
    const rest = ranked.slice(4).reduce((sum, product) => sum + product.value, 0);
    products.push({ name: `Outros ${ranked.length - 4} produtos`, value: rest, share: productsTotal > 0 ? rest / productsTotal : 0 });
  }
  // Pallet pace: the board's own figure when it has one, else from the pallet events.
  const timed = input.pallets.filter((pallet) => pallet.seconds != null && pallet.seconds > 0);
  const palletAverage =
    input.board?.board?.palletTiming?.averageSeconds ??
    (timed.length ? timed.reduce((sum, pallet) => sum + (pallet.seconds ?? 0), 0) / timed.length : null);
  const lastPallet = input.pallets.at(-1)?.at ?? input.board?.board?.palletTiming?.lastAt ?? null;
  const timeline = input.board?.board?.timeline ?? [];
  const timelineEnd = input.board?.board?.curve?.at(-1)?.t ?? input.end ?? timeline.at(-1)?.t ?? null;
  /*
   * The stops, one by one. The recorder's own (the same the stops board counts: rows a moment
   * apart are one stop, under three minutes a micro-stop counted apart) when they are loaded;
   * else read off the board's timeline, which knows when the line stood but not how many times.
   */
  type Stop = { from: string; to: string | null; seconds: number; state: string };
  const windowFrom = input.kind === 'shift' && input.start ? new Date(input.start).getTime() : -Infinity;
  const windowTo = input.kind === 'shift' && input.end ? new Date(input.end).getTime() : Infinity;
  const recorded = input.stopEvents
    ? input.stopEvents.filter(
        (stop) =>
          !stop.planned &&
          (stop.state === 'idle' || stop.state === 'manual') &&
          (stop.seconds ?? 0) > 0 &&
          new Date(stop.startedAt).getTime() < windowTo &&
          (stop.endedAt ? new Date(stop.endedAt).getTime() : Infinity) > windowFrom,
      )
    : null;
  let stops: Stop[] = [];
  let micro: { count: number; seconds: number } | null = null;
  if (recorded) {
    stops = recorded
      .filter((stop) => !stop.micro)
      .map((stop) => ({ from: stop.startedAt, to: stop.endedAt, seconds: stop.seconds ?? 0, state: stop.state }))
      .sort((a, b) => a.from.localeCompare(b.from));
    const small = recorded.filter((stop) => stop.micro);
    micro = { count: small.length, seconds: small.reduce((sum, stop) => sum + (stop.seconds ?? 0), 0) };
  } else
    timeline.forEach((slot, i) => {
      if (slot.state !== 'idle' && slot.state !== 'manual') return;
      const until = timeline[i + 1]?.t ?? timelineEnd;
      if (!until) return;
      const seconds = (new Date(until).getTime() - new Date(slot.t).getTime()) / 1000;
      if (seconds <= 0) return;
      const previous = stops.at(-1);
      const prevSlot = timeline[i - 1];
      if (previous && prevSlot && (prevSlot.state === 'idle' || prevSlot.state === 'manual')) {
        previous.seconds += seconds;
        previous.to = until;
        if (slot.state === 'manual') previous.state = 'manual';
      } else stops.push({ from: slot.t, to: until, seconds, state: slot.state });
    });
  const longestStop = [...stops].sort((a, b) => b.seconds - a.seconds)[0] ?? null;
  return {
    ...input,
    metric,
    unit,
    of,
    big,
    total,
    target,
    ratio,
    stopped,
    utilization,
    rate,
    lost,
    parts,
    behind,
    hourly,
    products,
    productRows,
    palletAverage,
    lastPallet,
    stops,
    stopsRecorded: recorded != null,
    micro,
    longestStop,
    counts: { pieces: input.totals.pieces > 0, pallets: input.totals.pallets > 0 },
  };
}
type Day = ReturnType<typeof model>;

const label = (m: Day) => (m.kind === 'day' ? 'RELATÓRIO DO DIA' : 'RELATÓRIO DO TURNO');
const title = (m: Day) =>
  m.kind === 'day'
    ? `${WEEKDAYS[new Date(`${m.date}T12:00:00Z`).getUTCDay()]}, ${fullDate(m.date)}`
    : `${fullDate(m.date)} · ${m.shiftName}`;
const subtitle = (m: Day) => `${m.siteName} · ${m.deviceName}`;
const period = (m: Day) =>
  m.start && m.end ? `${clockOf(m.start)} às ${clockOf(m.end)}` : brDay(m.date);

// ---------- sheet 1: the day at a glance ----------
const BAND = 440;
function hero(m: Day) {
  const p: string[] = [];
  const what =
    m.kind === 'day'
      ? 'PRODUZIDO NO DIA'
      : m.offShift
        ? 'PRODUZIDO FORA DE TURNO'
        : `PRODUZIDO NO ${m.shiftName.toUpperCase()}${m.start && m.end ? ` · ${clockOf(m.start)}–${clockOf(m.end)}` : ''}`;
  p.push(t(PX, 214, what, { size: 8, weight: 600, color: '#6FA8E6', spacing: 2.6 }));
  p.push(t(PX - 3, 276, m.big(m.total), { size: m.big(m.total).length > 7 ? 46 : 60, weight: 700, color: '#FFFFFF', spacing: -1.5 }));
  p.push(t(PX, 302, m.unit.name, { size: 14, weight: 500, color: '#C7D0D9' }));
  if (m.ratio != null && m.target != null)
    p.push(
      rich(PX, 346, [[`${pct(m.ratio)} da meta`, { weight: 700, color: '#FFFFFF' }], m.total >= m.target ? ` · ${m.big(m.total - m.target)} acima` : ` · faltaram ${m.big(m.target - m.total)}`], { size: 13, color: '#C7D0D9' }),
      rich(PX, 370, ['Meta ', [m.big(m.target), { weight: 700, color: '#FFFFFF' }], ` ${m.unit.name}`], { size: 11, color: '#C7D0D9' }),
    );
  else p.push(t(PX, 346, 'Sem meta cadastrada para este período', { size: 13, color: '#C7D0D9' }));
  const extra: Part[] = [];
  if (m.utilization != null) extra.push([`${pct(m.utilization)}`, { weight: 700, color: '#FFFFFF' }], ' de aproveitamento');
  if (m.time.planned > 0) extra.push(`${extra.length ? ' · ' : ''}${span(m.time.planned)} planejadas`);
  if (extra.length) p.push(rich(PX, 390, extra, { size: 11, color: '#C7D0D9' }));
  // One product all day: named here, and the products section is left out.
  let infoY = 410;
  if (m.products.length === 1) {
    p.push(rich(PX, infoY, ['Produto ', [m.products[0].name, { weight: 700, color: '#FFFFFF' }]], { size: 11, color: '#C7D0D9' }));
    infoY += 20;
  }
  if (m.open) p.push(t(PX, infoY, 'Em andamento quando o relatório foi gerado', { size: 9.5, color: '#6FA8E6' }));

  // The path of the day: production climbing, the goal dashed beside it (the board's own curve).
  const curve = (m.board?.board?.curve ?? []).filter((point) => point.actual != null || point.planned != null);
  const x0 = PX + 270;
  const x1 = W - PX - 74;
  const y0 = 196;
  const y1 = 384;
  let made: Array<[number, number]>;
  let goal: Array<[number, number]> = [];
  let startAt: number;
  let endAt: number;
  if (curve.length > 1) {
    startAt = new Date(curve[0].t).getTime();
    endAt = new Date(curve.at(-1)!.t).getTime();
    made = curve.filter((point) => point.actual != null).map((point) => [new Date(point.t).getTime(), point.actual as number]);
    goal = curve.filter((point) => point.planned != null).map((point) => [new Date(point.t).getTime(), point.planned as number]);
  } else {
    // No curve (a day without a goal): the produced total climbing hour by hour.
    let sum = 0;
    const step = m.hourly.length > 1 ? new Date(m.hourly[1].hour).getTime() - new Date(m.hourly[0].hour).getTime() : 3600000;
    made = [];
    for (const hour of m.hourly) {
      const at = new Date(hour.hour).getTime();
      if (!made.length) made.push([at, 0]);
      sum += hour.value;
      made.push([at + step, sum]);
    }
    startAt = made[0]?.[0] ?? 0;
    endAt = made.at(-1)?.[0] ?? 1;
  }
  if (made.length < 2) return p.join('');
  const max = Math.max(...made.map(([, v]) => v), ...goal.map(([, v]) => v), 1);
  const top = max * 1.22;
  const X = (at: number) => x0 + ((at - startAt) / Math.max(endAt - startAt, 1)) * (x1 - x0);
  const Y = (v: number) => y1 - (v / top) * (y1 - y0);
  const pts = (list: Array<[number, number]>) => list.map(([at, v]) => `${X(at).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  p.push(line(x0, y1, x1, y1, '#2A3340', 1));
  if (goal.length > 1) p.push(`<polyline points="${pts(goal)}" fill="none" stroke="#7D8792" stroke-width="1.4" stroke-dasharray="4 4"/>`);
  const box = `x="${x0 - 20}" y="${y0 - 30}" width="${x1 - x0 + 40}" height="${y1 - y0 + 60}"`;
  p.push(`<defs><filter id="dayHalo" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="3.5"/></filter><filter id="daySoft" filterUnits="userSpaceOnUse" ${box}><feGaussianBlur stdDeviation="0.5"/></filter></defs>`);
  const neon = (color: string, w: number) => `<polyline points="${pts(made)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
  p.push(`<g filter="url(#dayHalo)" opacity=".85">${neon('#1F7BFF', 7)}</g>`, neon('#3D9BFF', 4.2), neon('#A8D2FF', 2.8), `<g filter="url(#daySoft)">${neon('#EEF6FF', 1.6)}</g>`);
  let goalLabel: { x: number; y: number; below: number } | null = null;
  if (goal.length > 1 && m.target != null) {
    const [gat, gv] = goal.at(-1)!;
    const gx = X(gat);
    const gy = Y(gv);
    p.push(line(gx, gy, gx, gy - 26, '#C7D0D9', 1.4), `<path d="M${gx} ${gy - 26} l14 5 l-14 5 z" fill="#6FA8E6"/>`);
    goalLabel = { x: gx - 6, y: gy - 30, below: gy + 18 };
  }
  const [pat, pv] = made.at(-1)!;
  const px = X(pat);
  const py = Y(pv);
  if (goalLabel && m.target != null) {
    // Under the flag when the total's label would sit on it (a day well past its goal).
    const totalY = py + (px > x1 - 40 ? 20 : 6);
    const y = Math.abs(totalY - goalLabel.y) < 18 ? goalLabel.below : goalLabel.y;
    p.push(t(goalLabel.x, y, `Meta ${m.big(m.target)}`, { size: 10, weight: 600, color: '#FFFFFF', anchor: 'end' }));
  }
  p.push(`<circle cx="${px}" cy="${py}" r="5" fill="#EEF6FF" stroke="#3D9BFF" stroke-width="2.5"/>`);
  const right = px > x1 - 40;
  p.push(t(right ? px - 10 : px + 12, py + (right ? 20 : 6), m.big(m.total), { size: 11, weight: 700, color: '#EEF6FF', anchor: right ? 'end' : 'start' }));
  p.push(t(x0, y1 + 16, clockOf(new Date(startAt).toISOString()), { size: 8, color: '#7D8792', anchor: 'middle' }));
  p.push(t(x1, y1 + 16, clockOf(new Date(endAt).toISOString()), { size: 8, color: '#7D8792', anchor: 'middle' }));
  const ly = y1 + 34;
  p.push(line(x0, ly - 3, x0 + 16, ly - 3, '#3D9BFF', 3), t(x0 + 22, ly, 'produzido', { size: 8.5, color: '#C7D0D9' }));
  if (goal.length > 1) p.push(line(x0 + 84, ly - 3, x0 + 100, ly - 3, '#7D8792', 1.4, '4 3'), t(x0 + 106, ly, 'meta prevista', { size: 8.5, color: '#C7D0D9' }));
  return p.join('');
}

/** The figures under the hero: value, name, note. */
function figureList(m: Day) {
  const list: Array<[string, string, string]> = [];
  if (m.counts.pieces) list.push([nf(m.totals.pieces), 'Peças', `${nf(m.totals.milheiros, 1)} milheiros`]);
  if (m.counts.pallets) list.push([nf(m.totals.pallets), 'Paletes', m.palletAverage ? `1 a cada ${clockSpan(m.palletAverage)}` : '']);
  if (m.totals.tons > 0) list.push([nf(m.totals.tons, m.totals.tons >= 100 ? 0 : 1), 'Toneladas', '']);
  // The pace while producing ("paletes por hora"), which the board's KPI row used to give.
  if (m.rate > 0) list.push([m.big(m.rate), 'Ritmo', `${m.unit.name}/h produzindo`]);
  list.push([hours(m.time.producing), 'Produzindo', m.stopped >= 60 ? `${hours(m.stopped)} parada` : 'sem paradas']);
  return list;
}

/** The day's verdict in one sentence: the goal, and what the stops cost. */
function figureInsight(m: Day): Part[] | null {
  const u = m.unit.name;
  if (m.target != null && m.total >= m.target)
    return ['Meta batida: ', B(`${m.big(m.total)} de ${m.big(m.target)} ${u}`), m.lost >= 1 ? `. Sem as paradas, teriam sido cerca de ${m.big(m.total + m.lost)}.` : ', sem paradas no caminho.'];
  if (m.target != null)
    return m.lost >= 1
      ? ['Faltaram ', B(`${m.big(m.target - m.total)} ${u}`), `. As ${hours(m.stopped)} paradas custaram cerca de `, B(`${m.big(m.lost)} ${u}`), m.lost >= m.target - m.total ? ': mais do que faltou.' : '.']
      : ['Faltaram ', B(`${m.big(m.target - m.total)} ${u}`), ' sem paradas registradas: o ritmo da linha ficou abaixo do previsto.'];
  if (m.lost >= 1) return ['As ', B(hours(m.stopped)), ' paradas custaram cerca de ', B(`${m.big(m.lost)} ${u}`), ' no ritmo da linha.'];
  return null;
}

function bFigures(m: Day) {
  const p: string[] = [];
  const list = figureList(m);
  const fw = CW / Math.max(list.length, 1);
  list.forEach(([value, name, note], i) => {
    const x = PX + i * fw;
    if (i) p.push(line(x - 14, 0, x - 14, 60, C.line));
    p.push(t(x, 10, name.toUpperCase(), { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    p.push(t(x, 38, value, { size: 20, weight: 700, color: C.text }));
    if (note) p.push(t(x, 56, note, { size: 9, weight: 500, color: C.primary }));
  });
  const parts = figureInsight(m);
  if (!parts) return block(60, ...p);
  p.push(insight(84, parts));
  return block(126, ...p);
}


// ---------- the shift as the board draws it ----------
/**
 * The board's S-curve on paper, in the board's own colours: production climbing against the
 * planned line, the area under it painted with what the machine was doing in each stretch
 * (segment k of the curve is timeline[k], a mixed stretch in slices), the projection dotted
 * while the shift runs. It is the picture the plant reads its day by, so it keeps its colours.
 */
function bCurve(m: Day, n: string) {
  const board = m.board?.board;
  const curve = board?.curve ?? [];
  const timeline = board?.timeline ?? [];
  if (curve.length < 2) return null;
  const at = (iso: string) => new Date(iso).getTime();
  const startAt = at(curve[0].t);
  const endAt = at(curve.at(-1)!.t);
  const values = curve.flatMap((point) => [point.planned, point.actual, point.projected]).filter((v): v is number => v != null);
  const tick = niceStep(Math.max(...values, m.target ?? 0, 1) * 1.04 / 4);
  const top = tick * 4;
  const gx = PX + 34;
  const gw = CW - 34;
  const gy = HEAD_H + 14;
  const gh = 210;
  const X = (iso: string) => gx + ((at(iso) - startAt) / Math.max(endAt - startAt, 1)) * gw;
  const Y = (v: number) => gy + gh - (v / top) * gh;
  // When the line passed the goal, or where it ended against the plan.
  const goal = m.target;
  const crossed = goal != null ? curve.find((point) => point.actual != null && point.actual >= goal) : undefined;
  const last = [...curve].reverse().find((point) => point.actual != null);
  const plannedThen = last ? [...curve].reverse().find((point) => point.planned != null && at(point.t) <= at(last.t))?.planned ?? null : null;
  const heading = crossed
    ? `Passou da meta às ${clockOf(crossed.t)}`
    : last && plannedThen != null && last.actual != null
      ? last.actual >= plannedThen
        ? `Terminou ${m.big(last.actual - plannedThen)} ${m.unit.name} acima do planejado`
        : `Terminou ${m.big(plannedThen - last.actual)} ${m.unit.name} abaixo do planejado`
      : 'A produção ao longo do período';
  const p = [opener(n, m.kind === 'day' ? 'Como foi o dia' : 'Como foi o turno', 'pulse', heading, `${m.unit.name} acumulados · área = estado da máquina`)];
  for (let i = 0; i <= 4; i++) {
    const v = tick * i;
    p.push(line(gx, Y(v), gx + gw, Y(v), i === 0 ? C.line : '#EEF1F4', 1));
    p.push(t(gx - 8, Y(v) + 3, nf(v, v % 1 ? 1 : 0), { size: 7.5, color: C.soft, anchor: 'end' }));
  }
  // The area, segment by segment, in the state's colour (slices for a mixed stretch).
  const order = ['producing', 'waiting', 'closing', 'idle', 'manual', 'offline', 'pause'];
  const seen = new Set<string>();
  const area: string[] = [];
  for (let k = 0; k + 1 < curve.length; k++) {
    const a = curve[k];
    const b = curve[k + 1];
    if (a.actual == null || b.actual == null) continue;
    const slot = timeline[k];
    const mix = slot?.mix && Object.values(slot.mix).some((v) => v > 0) ? slot.mix : { [slot?.state ?? 'unknown']: 1 };
    const total = Object.values(mix).reduce((sum, v) => sum + v, 0);
    const x0 = X(a.t);
    const x1 = X(b.t);
    let from = 0;
    for (const state of [...order, ...Object.keys(mix).filter((key) => !order.includes(key))]) {
      const share = mix[state];
      if (!share) continue;
      const f0 = from / total;
      const f1 = (from += share) / total;
      const xa = x0 + (x1 - x0) * f0;
      const xb = x0 + (x1 - x0) * f1;
      const ya = Y(a.actual + (b.actual - a.actual) * f0);
      const yb = Y(a.actual + (b.actual - a.actual) * f1);
      const color = stateInfo[state]?.color ?? stateInfo.unknown.color;
      seen.add(state);
      // A hair wider than the slice, so no white seam shows between two of them.
      area.push(`<path d="M${xa.toFixed(1)} ${(gy + gh).toFixed(1)}L${xa.toFixed(1)} ${ya.toFixed(1)}L${(xb + 0.4).toFixed(1)} ${yb.toFixed(1)}L${(xb + 0.4).toFixed(1)} ${(gy + gh).toFixed(1)}Z" fill="${color}" fill-opacity="0.85"/>`);
    }
  }
  p.push(...area);
  const path = (key: 'planned' | 'actual' | 'projected') =>
    curve
      .filter((point) => point[key] != null)
      .map((point, i) => `${i ? 'L' : 'M'}${X(point.t).toFixed(1)} ${Y(point[key] as number).toFixed(1)}`)
      .join('');
  const planned = path('planned');
  const actual = path('actual');
  const projected = m.open ? path('projected') : '';
  if (planned) p.push(`<path d="${planned}" fill="none" stroke="#6B7C88" stroke-width="1.6" stroke-dasharray="5 4"/>`);
  if (projected) p.push(`<path d="${projected}" fill="none" stroke="${C.primary}" stroke-width="1.6" stroke-dasharray="2 3"/>`);
  if (actual) p.push(`<path d="${actual}" fill="none" stroke="#0F5132" stroke-width="2" stroke-linejoin="round"/>`);
  if (goal != null && goal <= top) {
    p.push(line(gx, Y(goal), gx + gw, Y(goal), C.primary, 0.8, '2 3'));
    p.push(t(gx + 4, Y(goal) - 4, `meta ${m.big(goal)}`, { size: 8, weight: 600, color: C.primary }));
  }
  if (last?.actual != null) {
    p.push(`<circle cx="${X(last.t).toFixed(1)}" cy="${Y(last.actual).toFixed(1)}" r="3.5" fill="#0F5132" stroke="#fff" stroke-width="1.5"/>`);
    p.push(t(X(last.t) - 8, Y(last.actual) - 8, m.big(last.actual), { size: 9, weight: 700, color: C.text, anchor: 'end' }));
  }
  // Whole hours on the axis, about six of them.
  const HOUR = 3600 * 1000;
  const every = Math.max(1, Math.ceil((endAt - startAt) / HOUR / 7)) * HOUR;
  for (let when = Math.ceil(startAt / HOUR) * HOUR; when <= endAt; when += every) {
    const x = gx + ((when - startAt) / Math.max(endAt - startAt, 1)) * gw;
    p.push(line(x, gy + gh, x, gy + gh + 3, C.line, 1));
    p.push(t(x, gy + gh + 14, clockOf(new Date(when).toISOString()), { size: 7.5, color: C.soft, anchor: 'middle' }));
  }
  // The legend: the lines, then every state the area shows, on a second row when it runs out.
  let lx = PX;
  let ly = gy + gh + 32;
  const legend = (mark: string, name: string) => {
    const width = 22 + name.length * 4.9 + 16;
    if (lx + width - 16 > W - PX) {
      lx = PX;
      ly += 16;
    }
    // The mark is drawn for the first row: shift it down to the row it lands on.
    p.push(`<g transform="translate(${lx - PX},${ly - (gy + gh + 32)})">${mark}</g>`, t(lx + 22, ly + 3, name, { size: 8.5, color: C.muted }));
    lx += width;
  };
  if (planned) legend(`<line x1="${PX}" y1="${gy + gh + 32}" x2="${PX + 16}" y2="${gy + gh + 32}" stroke="#6B7C88" stroke-width="1.6" stroke-dasharray="4 3"/>`, 'planejado');
  legend(`<line x1="${PX}" y1="${gy + gh + 32}" x2="${PX + 16}" y2="${gy + gh + 32}" stroke="#0F5132" stroke-width="2"/>`, 'realizado');
  if (projected) legend(`<line x1="${PX}" y1="${gy + gh + 32}" x2="${PX + 16}" y2="${gy + gh + 32}" stroke="${C.primary}" stroke-width="1.6" stroke-dasharray="2 3"/>`, 'projeção');
  for (const state of [...order, ...[...seen].filter((key) => !order.includes(key))]) {
    if (!seen.has(state)) continue;
    const info = stateInfo[state] ?? stateInfo.unknown;
    legend(r(PX + 3, gy + gh + 27, 10, 10, info.color, { rx: 2 }), info.label.toLowerCase());
  }
  return block(ly + 10, ...p);
}
/** A round step for the axis: 1, 2, 2.5 or 5 times a power of ten. */
const niceStep = (v: number) => {
  const power = 10 ** Math.floor(Math.log10(v));
  for (const k of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * power >= v) return k * power;
  return 10 * power;
};

/** "Turno 1" stays as it is, "Manhã" becomes "turno Manhã". */
const shiftRef = (name: string) => (/^turno\b/i.test(name) ? name : `turno ${name}`);

function shiftsHeading(m: Day) {
  const count = m.parts.length;
  const beat = m.parts.filter((part) => (part.ratio ?? 0) >= 1);
  const names = (list: typeof beat) => list.map((part) => part.name).join(' e ');
  return m.behind
    ? beat.length
      ? `${names(beat)} ${beat.length > 1 ? 'bateram' : 'bateu'} a meta; ${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)}`
      : `${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)} da meta`
    : beat.length === count
      ? count === 2 ? 'Os dois turnos bateram a meta' : 'Todos os turnos bateram a meta'
      : 'O que cada turno produziu';
}

/** What the shifts say together: what the one behind cost, or which one carried the day. */
function shiftsInsight(m: Day): Part[] | null {
  if (!m.behind || m.behind.target == null) {
    const [best, next] = [...m.parts].sort((a, b) => b.value - a.value);
    if (!best || !next || best.value - next.value <= 0) return null;
    return [`O ${shiftRef(best.name)} foi o que mais produziu: `, B(`${m.big(best.value - next.value)} ${m.unit.name}`), ` a mais que o ${shiftRef(next.name)}${best.ratio != null ? `, ${pct(best.ratio)} da meta dele` : ''}.`];
  }
  const gap = m.behind.target - m.behind.value;
  return [`Se o ${shiftRef(m.behind.name)} chegasse à meta, o dia teria `, B(`mais ${m.big(gap)} ${m.unit.name}`), m.target != null && m.total < m.target && gap >= m.target - m.total ? ': o suficiente para bater a meta do dia.' : '.'];
}

function bShifts(m: Day, n: string) {
  const count = m.parts.length;
  const p = [opener(n, 'Os turnos do dia', 'users', shiftsHeading(m), 'meta de cada turno')];
  const cwid = (CW - (count - 1) * 14) / count;
  m.parts.forEach((part, i) => {
    const x = PX + i * (cwid + 14);
    const y = HEAD_H;
    const isBehind = part === m.behind;
    p.push(r(x, y, cwid, 150, C.wash, { rx: 12, stroke: isBehind ? C.accent : undefined, sw: 2 }));
    p.push(t(x + 22, y + 30, part.name.toUpperCase(), { size: 9, weight: 600, color: C.muted, spacing: 2.4 }));
    if (part.start && part.end && count <= 2) p.push(t(x + cwid - 22, y + 30, `${clockOf(part.start)} às ${clockOf(part.end)}`, { size: 9.5, color: C.muted, anchor: 'end' }));
    p.push(t(x + 22, y + 72, m.big(part.value), { size: 30, weight: 600 }));
    p.push(t(x + 22, y + 90, m.unit.name, { size: 10, color: C.muted }));
    if (isBehind && count <= 2 && part.target != null)
      p.push(t(x + cwid - 22, y + 72, `−${m.big(part.target - part.value)}`, { size: 18, weight: 700, color: C.accent, anchor: 'end' }), t(x + cwid - 22, y + 90, 'contra a meta', { size: 9, color: C.muted, anchor: 'end' }));
    if (part.ratio != null) {
      p.push(r(x + 22, y + 106, cwid - 44, 8, '#FFFFFF', { rx: 4 }));
      p.push(r(x + 22, y + 106, (cwid - 44) * Math.min(part.ratio, 1), 8, isBehind ? C.accent : C.primary, { rx: 4 }));
    }
    const line2: Part[] = [];
    if (part.ratio != null) line2.push([`${pct(part.ratio)} da meta`, { weight: 600, color: C.primary }]);
    if (part.utilization != null) line2.push(`${line2.length ? '  ·  ' : ''}${pct(part.utilization)} de aproveitamento`);
    p.push(rich(x + 22, y + 134, line2, { size: count > 2 ? 9 : 10, color: C.muted }));
  });
  const said = shiftsInsight(m);
  if (!said) return block(HEAD_H + 150, ...p);
  p.push(insight(HEAD_H + 168, said));
  return block(HEAD_H + 210, ...p);
}

function bPace(m: Day, n: string) {
  const p = [opener(n, m.kind === 'day' ? 'O ritmo do dia' : 'O ritmo do turno', 'pulse', m.rate > 0 ? `${m.big(m.rate)} ${m.unit.name} por hora produzindo` : 'Sem produção registrada', 'enquanto a linha produzia')];
  const cards: Array<[string, string, string]> = [
    [m.rate > 0 ? m.big(m.rate) : '—', `${m.unit.name} por hora`, 'nas horas produzindo'],
    m.longestStop
      ? [span(m.longestStop.seconds), 'maior parada', `a partir das ${clockOf(m.longestStop.from)}`]
      : ['—', 'maior parada', 'sem paradas registradas'],
    m.counts.pallets && m.palletAverage
      ? [clockSpan(m.palletAverage), 'por palete', 'tempo médio produzindo']
      : [nf(m.stops.length), m.stops.length === 1 ? 'parada' : 'paradas', m.stopped >= 60 ? `${hours(m.stopped)} no total` : 'no período'],
  ];
  const cw = (CW - 2 * 14) / 3;
  cards.forEach(([value, name, note], i) => {
    const x = PX + i * (cw + 14);
    p.push(r(x, HEAD_H, cw, 110, C.wash, { rx: 12 }));
    p.push(t(x + 20, HEAD_H + 50, value, { size: 26, weight: 600, color: i === 0 ? C.primary : C.text }));
    p.push(t(x + 20, HEAD_H + 70, name, { size: 10.5, weight: 600, color: C.muted }));
    p.push(t(x + 20, HEAD_H + 90, note, { size: 9, color: C.soft }));
  });
  // The card's own formulas ("cortes por minuto"), as the board shows them, under the pace.
  const calculated = (m.calculated ?? []).filter((field) => field.value && field.value !== '—').slice(0, 4);
  if (!calculated.length) return block(HEAD_H + 110, ...p);
  // The number leads; the unit sits small under it and the name under that, so a long unit
  // ("Peças/hora") never runs out of a narrow card.
  const cy = HEAD_H + 124;
  const fw = (CW - (calculated.length - 1) * 14) / calculated.length;
  const fit = (text: string, size: number) => {
    const room = Math.floor((fw - 28) / (size * 0.56));
    return text.length > room ? `${text.slice(0, Math.max(room - 1, 1))}…` : text;
  };
  calculated.forEach((field, i) => {
    const x = PX + i * (fw + 14);
    p.push(r(x, cy, fw, 78, '#FFFFFF', { rx: 10, stroke: C.line }));
    p.push(t(x + 14, cy + 30, fit(field.value, 22), { size: 22, weight: 700, color: C.primary }));
    if (field.unit) p.push(t(x + 14, cy + 46, fit(field.unit, 9.5), { size: 9.5, color: C.muted }));
    p.push(t(x + 14, cy + 64, fit(field.label, 9.5), { size: 9.5, weight: 600, color: C.text }));
  });
  return block(cy + 78, ...p);
}

/** Registered × real: when the line started, left for and came back from each pause, and stopped. */
function bAdherence(m: Day, n: string) {
  const rows = m.adherence ?? [];
  if (!rows.length || rows.every((row) => row.real == null)) return null;
  const lost = -rows.reduce((sum, row) => sum + Math.min(0, row.effect ?? 0), 0);
  const gained = rows.reduce((sum, row) => sum + Math.max(0, row.effect ?? 0), 0);
  const word = m.kind === 'day' ? 'O dia' : 'O turno';
  const heading =
    lost === 0 && gained === 0
      ? 'Começou, pausou e terminou no horário'
      : lost > 0
        ? `${word} perdeu ${span(lost * 60)} nos horários${gained > 0 ? ` e ganhou ${span(gained * 60)}` : ''}`
        : `${word} ganhou ${span(gained * 60)} nos horários`;
  const p = [opener(n, 'Horário cadastrado × real', 'clock', heading, 'início, pausas e fim')];
  const cols = [PX, PX + 230, PX + 340, PX + CW];
  let y = HEAD_H + 8;
  p.push(t(cols[0], y, 'MOMENTO', { size: 8, weight: 600, color: C.muted, spacing: 1.4 }));
  p.push(t(cols[1], y, 'CADASTRADO', { size: 8, weight: 600, color: C.muted, spacing: 1.4 }));
  p.push(t(cols[2], y, 'REAL', { size: 8, weight: 600, color: C.muted, spacing: 1.4 }));
  p.push(t(cols[3], y, 'DIFERENÇA', { size: 8, weight: 600, color: C.muted, spacing: 1.4, anchor: 'end' }));
  y += 8;
  p.push(line(PX, y, PX + CW, y));
  for (const row of rows) {
    y += 21;
    const effect = row.effect ?? 0;
    const said =
      row.note ??
      (row.real == null
        ? '—'
        : row.tolerated || effect === 0
          ? 'no horário'
          : effect < 0
            ? `perdeu ${span(-effect * 60)}`
            : `ganhou ${span(effect * 60)}`);
    p.push(t(cols[0], y, row.label, { size: 10.5, weight: 600 }));
    p.push(t(cols[1], y, row.planned, { size: 10.5, color: C.muted }));
    p.push(t(cols[2], y, row.real ?? '—', { size: 10.5, weight: 600 }));
    p.push(t(cols[3], y, said, { size: 10.5, weight: effect < 0 && !row.tolerated ? 700 : 400, color: effect < 0 && !row.tolerated ? C.primary : C.muted, anchor: 'end' }));
    p.push(line(PX, y + 7, PX + CW, y + 7, C.wash));
  }
  return block(y + 10, ...p);
}

/** Each pallet's time, in the order they came out, against the average: the board's ranking on paper. */
function bPallets(m: Day, n: string) {
  const timed = m.pallets.filter((pallet) => pallet.seconds != null && pallet.seconds > 0) as Array<{ at: string; seconds: number }>;
  if (timed.length < 3) return null;
  const sorted = [...timed].map((pallet) => pallet.seconds).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const average = m.palletAverage ?? median;
  const slowest = [...timed].sort((a, b) => b.seconds - a.seconds).slice(0, 3);
  const heading = `Um palete a cada ${clockSpan(average)}; o mais lento levou ${clockSpan(slowest[0].seconds)}`;
  const p = [opener(n, 'Palete a palete', 'box', heading, 'tempo desde o palete anterior')];
  const gx = PX + 34;
  const gy = HEAD_H + 16;
  const gw = CW - 34;
  const gh = 120;
  // A stop makes one pallet take an hour: the axis stops at four times the usual pallet, and a
  // taller bar is cut with its time written on top.
  const top = Math.max(Math.min(sorted.at(-1)!, median * 4), 60);
  const tick = niceStep(top / 3);
  for (let v = 0; v <= top + 1e-9; v += tick) {
    const y = gy + gh - (v / top) * gh;
    p.push(line(gx, y, gx + gw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(gx - 8, y + 3, v >= 60 ? `${nf(v / 60)} min` : `${nf(v)} s`, { size: 8, color: C.soft, anchor: 'end' }));
  }
  const slot = gw / timed.length;
  const labels: string[] = [];
  timed.forEach((pallet, i) => {
    const cut = pallet.seconds > top;
    const bh = (Math.min(pallet.seconds, top) / top) * gh;
    const x = gx + i * slot;
    const isSlow = slowest.includes(pallet);
    p.push(r(x + slot * 0.12, gy + gh - bh, Math.max(slot * 0.76, 0.8), bh, isSlow ? C.accent : C.sky, { rx: slot > 4 ? 1.5 : 0 }));
    if (cut && isSlow) labels.push(t(x + slot / 2, gy - 4, clockSpan(pallet.seconds), { size: 8, weight: 700, color: C.accent, anchor: 'middle' }));
  });
  p.push(...labels);
  const ay = gy + gh - (Math.min(average, top) / top) * gh;
  p.push(line(gx, ay, gx + gw, ay, C.text, 1.2, '4 3'));
  p.push(t(gx + gw, ay - 5, `média produzindo ${clockSpan(average)}`, { size: 8.5, color: C.text, anchor: 'end' }));
  p.push(t(gx, gy + gh + 16, clockOf(timed[0].at), { size: 7.5, color: C.muted }));
  p.push(t(gx + gw, gy + gh + 16, clockOf(timed.at(-1)!.at), { size: 7.5, color: C.muted, anchor: 'end' }));
  p.push(t(gx + gw / 2, gy + gh + 16, `${nf(timed.length)} paletes, na ordem em que saíram`, { size: 7.5, color: C.muted, anchor: 'middle' }));
  const iy = gy + gh + 34;
  p.push(
    insight(iy, [
      'Os mais lentos: ',
      ...slowest.flatMap((pallet, i): Part[] => [i ? ' · ' : '', B(clockSpan(pallet.seconds)), ` às ${clockOf(pallet.at)}`]),
      '. O tempo de um palete inclui as paradas no meio dele.',
    ]),
  );
  return block(iy + 42, ...p);
}

// ---------- sheet 2: hour by hour, time, products ----------
function bHours(m: Day, n: string) {
  const produced = m.hourly.filter((hour) => hour.value > 0);
  const firstAt = m.hourly.findIndex((hour) => hour.value > 0);
  const lastAt = m.hourly.length - 1 - [...m.hourly].reverse().findIndex((hour) => hour.value > 0);
  // The periods between the first and the last that produced, the line's working span: the
  // first and the last are often partial, an empty one in between is the finding.
  const working = firstAt >= 0 ? m.hourly.slice(firstAt, lastAt + 1) : [];
  const mean = working.length ? working.reduce((sum, hour) => sum + hour.value, 0) / working.length : 0;
  const inner = working.length > 2 ? working.slice(1, -1) : working;
  // Four hours stand out: the three that made the most (dark blue) and the weakest one (amber),
  // which leaves out the first and the last period, often partial. The rest stay pale.
  const weakest = [...inner].sort((a, b) => a.value - b.value)[0] ?? null;
  const best = [...working].filter((hour) => hour !== weakest && hour.value > 0).sort((a, b) => b.value - a.value).slice(0, 3);
  const flagged = weakest && weakest.value < mean * 0.7 ? weakest : null;
  const step = m.hourly.length > 1 ? (new Date(m.hourly[1].hour).getTime() - new Date(m.hourly[0].hour).getTime()) / 60000 : 60;
  const per = step >= 60 ? 'hora' : `${nf(step)} min`;
  const heading = !produced.length
    ? 'Sem produção registrada por hora'
    : flagged
      ? flagged.value <= 0
        ? `Às ${clockOf(flagged.hour)} a linha não produziu`
        : `Às ${clockOf(flagged.hour)} a linha fez ${pct(flagged.value / mean)} da média`
      : best[0]
        ? `Melhor hora às ${clockOf(best[0].hour)}, com ${m.big(best[0].value)} ${m.unit.name}`
        : `Média de ${m.big(mean)} ${m.unit.name} por ${per}`;
  const p = [opener(n, 'Hora a hora', 'bars', heading, `${m.unit.name} por ${per} · traço = média`)];
  if (!produced.length) {
    p.push(empty(HEAD_H + 10, 'O registro do turno não tem produção por hora.'));
    return block(HEAD_H + 16, ...p);
  }
  const TOP = C.primary;
  const LOW = '#E08A1E';
  const STOP_MARK = '#A7B1BC';
  const gx = PX + 34;
  const gy = HEAD_H + 26;
  const gw = CW - 34;
  const gh = 160;
  const max = Math.max(...m.hourly.map((hour) => hour.value), 1);
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  const tick = steps.find((s) => max / s <= 4) ?? 20000;
  const top = Math.ceil((max * 1.12) / tick) * tick;
  for (let v = 0; v <= top + 1e-9; v += tick) {
    const y = gy + gh - (v / top) * gh;
    p.push(line(gx, y, gx + gw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(gx - 8, y + 3, nf(v, tick < 1 ? 1 : 0), { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  const slot = gw / m.hourly.length;
  const every = Math.ceil(m.hourly.length / 14);
  // The marked bars' labels go on after every bar, or a neighbour bar covers them on a long day.
  const labels: string[] = [];
  m.hourly.forEach((hour, i) => {
    const x = gx + i * slot;
    const isLow = weakest === hour;
    const isTop = best.includes(hour);
    const color = isLow ? LOW : isTop ? TOP : C.pale;
    if (hour.value > 0) {
      const bh = (hour.value / top) * gh;
      p.push(r(x + slot * 0.16, gy + gh - bh, slot * 0.68, bh, color, { rx: 2 }));
      if (isLow || isTop) labels.push(t(x + slot / 2, gy + gh - bh - 6, m.big(hour.value), { size: 9.5, weight: 700, color, anchor: 'middle' }));
    } else if (isLow) {
      p.push(r(x + slot * 0.16, gy + gh - 2, slot * 0.68, 2, LOW, { rx: 1 }));
      labels.push(t(x + slot / 2, gy + gh - 10, 'sem produção', { size: 8.5, weight: 700, color: LOW, anchor: 'middle' }));
    }
    // Stopped minutes in the period, as a thin grey mark under the axis.
    const stoppedShare = (hour.idle + hour.manual) / (step * 60);
    if (stoppedShare > 0.05) p.push(r(x + slot * 0.16, gy + gh + 4, slot * 0.68 * Math.min(stoppedShare, 1), 3, STOP_MARK, { rx: 1.5 }));
    if (i % every === 0 || isLow || isTop)
      p.push(t(x + slot / 2, gy + gh + 20, clockOf(hour.hour), { size: 7.5, weight: isLow || isTop ? 700 : 400, color: isLow ? LOW : isTop ? TOP : C.muted, anchor: 'middle' }));
  });
  p.push(...labels);
  const my = gy + gh - (mean / top) * gh;
  p.push(line(gx, my, gx + gw, my, C.text, 1.2, '4 3'));
  p.push(t(gx + gw, my - 5, `média ${m.big(mean)}`, { size: 8.5, color: C.text, anchor: 'end' }));
  // The legend says what each colour means, the grey mark included.
  const ly = gy + gh + 38;
  let lx = PX;
  const legend: Array<[string, string, number]> = [
    [TOP, best.length > 1 ? `as ${best.length} horas que mais produziram` : 'a hora que mais produziu', 9],
    [LOW, 'a que menos produziu', 9],
    [STOP_MARK, 'traço sob a barra: tempo parado ou em manual', 3],
  ];
  for (const [color, name, h] of legend) {
    if (color === LOW && !weakest) continue;
    p.push(r(lx, ly - 4 - h / 2, 10, h, color, { rx: h > 3 ? 2 : 1.5 }), t(lx + 15, ly, name, { size: 8.5, color: C.muted }));
    lx += 15 + name.length * 4.6 + 22;
  }
  if (!flagged) return block(ly + 6, ...p);
  const iy = ly + 16;
  const stoppedThen = flagged.idle + flagged.manual;
  p.push(insight(iy, stoppedThen >= 300
    ? ['Às ', B(clockOf(flagged.hour)), ` a linha ficou ${span(stoppedThen)} parada ou em manual: é aí que o ${m.kind === 'day' ? 'dia' : 'turno'} perdeu ritmo.`]
    : ['Às ', B(clockOf(flagged.hour)), ` o ritmo caiu sem parada registrada: vale ver o que mudou nesse horário (produto, ajuste, abastecimento).`]));
  return block(iy + 42, ...p);
}

const STATE_FILL: Record<string, string> = {
  producing: C.pale,
  idle: C.accent,
  manual: C.primary,
  offline: '#E6E9ED',
  pause: C.ice,
  waiting: C.ice,
  closing: C.ice,
};
function bTime(m: Day, n: string) {
  const total = m.time.producing + m.time.idle + m.time.manual;
  const heading = total > 0 ? `${pct(m.time.producing / total)} do tempo produzindo` : 'Sem tempo registrado';
  const p = [opener(n, 'Para onde foi o tempo', 'clock', heading, m.time.offline >= 60 ? `${hours(m.time.offline)} sem IHM, à parte` : 'tempo sem IHM nunca é parada')];
  // The board's colours, as the curve above paints the same states.
  const parts: Array<[number, string, string]> = [
    [m.time.producing, stateInfo.producing.color, 'produzindo'],
    [m.time.idle, stateInfo.idle.color, 'parada'],
    [m.time.manual, stateInfo.manual.color, 'em manual'],
  ];
  const fy = HEAD_H + 22;
  parts.forEach(([v, color, name], i) => {
    const x = PX + i * 170;
    p.push(r(x, fy - 22, 4, 38, color, { rx: 2 }));
    p.push(t(x + 14, fy - 2, span(v), { size: 20, weight: 600, color: C.text }));
    p.push(t(x + 14, fy + 14, name, { size: 10, color: C.muted }));
  });
  let y = fy + 40;
  if (total > 0) {
    let x = PX;
    for (const [v, color] of parts) {
      const w = (v / total) * CW;
      if (w > 0) p.push(r(x, y, Math.max(w - 2, 1), 18, color, { rx: 3 }));
      x += w;
    }
    y += 30;
  }
  // The machine's states through the shift, as the board draws them, in the report's blues.
  const timeline = m.board?.board?.timeline ?? [];
  const curveShown = (m.board?.board?.curve?.length ?? 0) > 1;
  if (timeline.length > 1 && !curveShown) {
    const startAt = new Date(timeline[0].t).getTime();
    const endAt = new Date(m.board?.board?.curve?.at(-1)?.t ?? m.end ?? timeline.at(-1)!.t).getTime();
    const X = (at: number) => PX + ((at - startAt) / Math.max(endAt - startAt, 1)) * CW;
    p.push(t(PX, y + 6, 'LINHA DO TEMPO', { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    y += 14;
    timeline.forEach((slot, i) => {
      const from = new Date(slot.t).getTime();
      const to = i + 1 < timeline.length ? new Date(timeline[i + 1].t).getTime() : endAt;
      if (to <= from) return;
      p.push(r(X(from), y, Math.max(X(to) - X(from), 0.6), 14, STATE_FILL[slot.state] ?? '#F3F4F6'));
    });
    const marks = 6;
    for (let i = 0; i <= marks; i++) {
      const at = startAt + ((endAt - startAt) * i) / marks;
      p.push(t(X(at), y + 28, clockOf(new Date(at).toISOString()), { size: 7.5, color: C.soft, anchor: i === 0 ? 'start' : i === marks ? 'end' : 'middle' }));
    }
    y += 36;
    let lx = PX;
    for (const [state, name] of [['producing', 'produzindo'], ['idle', 'parada'], ['manual', 'em manual'], ['offline', 'sem IHM'], ['pause', 'pausa']] as const) {
      p.push(r(lx, y, 9, 9, STATE_FILL[state], { rx: 2 }), t(lx + 14, y + 8, name, { size: 8.5, color: C.muted }));
      lx += 14 + name.length * 5 + 22;
    }
    y += 12;
  }
  // Each stop: when, what kind, how long. What the stops cost is said once, on the first sheet.
  const list = stopRows(m);
  if (list.rows.length) {
    y += 22;
    p.push(t(PX, y, 'AS PARADAS, UMA A UMA', { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    p.push(t(PX + CW, y, `${list.count} ${list.count === 1 ? 'parada' : 'paradas'} · ${list.total}`, { size: 8.5, color: C.muted, anchor: 'end' }));
    y += 8;
    p.push(line(PX, y, PX + CW, y));
    const barX = PX + 200;
    const barW = CW - 200 - 74;
    list.rows.forEach((row) => {
      y += 21;
      p.push(t(PX, y, row.hours, { size: 10.5, weight: 600, color: C.text }));
      p.push(r(PX + 104, y - 8, 8, 8, row.color, { rx: 2 }), t(PX + 117, y, row.name, { size: 10, color: C.muted }));
      p.push(r(barX, y - 9, Math.max(row.share * barW, 2), 10, row.color, { rx: 2 }));
      p.push(t(PX + CW, y, row.duration, { size: 10.5, weight: 600, color: C.text, anchor: 'end' }));
      p.push(line(PX, y + 7, PX + CW, y + 7, C.wash));
    });
    for (const said of list.more) {
      y += 20;
      p.push(t(PX, y, said, { size: 9.5, color: C.muted }));
    }
    if (list.note) {
      y += 18;
      p.push(t(PX, y, list.note, { size: 8.5, color: C.soft }));
    }
    y += 8;
  }
  return block(y, ...p);
}

/** The stops as a list: the twelve longest in the order they happened, the rest summed. */
const SHOWN_STOPS = 12;
const STOP_NAME: Record<string, string> = { idle: 'parada', manual: 'em manual' };
function stopRows(m: Day) {
  const listed =
    m.stops.length > SHOWN_STOPS
      ? [...m.stops].sort((a, b) => b.seconds - a.seconds).slice(0, SHOWN_STOPS).sort((a, b) => a.from.localeCompare(b.from))
      : m.stops;
  const hidden = m.stops.filter((stop) => !listed.includes(stop));
  const longest = Math.max(...listed.map((stop) => stop.seconds), 1);
  const sum = (items: Array<{ seconds: number }>) => items.reduce((total, item) => total + item.seconds, 0);
  const more: string[] = [];
  if (hidden.length)
    more.push(`Mais ${hidden.length} ${hidden.length === 1 ? 'parada menor' : 'paradas menores'}, somando ${span(sum(hidden))}.`);
  if (m.micro?.count)
    more.push(
      `${m.micro.count} ${m.micro.count === 1 ? 'parada curta' : 'paradas curtas'} (menos de 3 min), somando ${span(m.micro.seconds)}, contadas à parte.`,
    );
  // A stop across a scheduled pause (lunch) counts only its time outside the pause: its clock
  // range is longer than its duration, and the reader is told why.
  const crossesPause = (stop: (typeof listed)[number]) =>
    stop.to != null && (new Date(stop.to).getTime() - new Date(stop.from).getTime()) / 1000 - stop.seconds > 120;
  if (listed.some(crossesPause)) more.push('* Atravessou a pausa programada: conta só o tempo fora dela.');
  return {
    count: m.stops.length,
    total: span(sum(m.stops)),
    rows: listed.map((stop) => ({
      hours: `${clockOf(stop.from)} – ${stop.to ? clockOf(stop.to) : 'agora'}`,
      state: stop.state,
      name: STOP_NAME[stop.state] ?? 'parada',
      color: (stateInfo[stop.state] ?? stateInfo.idle).color,
      duration: `${crossesPause(stop) ? '* ' : ''}${span(stop.seconds)}`,
      share: stop.seconds / longest,
    })),
    more,
    note: m.stopsRecorded ? 'O motivo de cada parada entra aqui quando a IHM passar a enviar a justificativa.' : null,
  };
}

function bProducts(m: Day, n: string) {
  const lead = m.products[0];
  const heading = !lead ? 'Sem produto registrado' : lead.share >= 0.999 ? `Só ${lead.name}` : `${lead.name} foi o mais produzido`;
  const p = [opener(n, 'O que foi produzido', 'box', heading, `${m.unit.name} por produto`)];
  if (!lead) return block(HEAD_H, ...p);
  const shades = [C.primary, C.mid, C.accent, C.sky, C.pale];
  let px = PX;
  m.products.forEach((product, i) => {
    const w = CW * product.share;
    p.push(r(px, HEAD_H, w - 2, 22, shades[i], { rx: 3 }));
    if (product.share > 0.1) p.push(t(px + 8, HEAD_H + 15, pct(product.share), { size: 9.5, weight: 600, color: i < 3 ? '#FFFFFF' : C.primary }));
    px += w;
  });
  // Every product with its counts, as the window's table: the bar's colour beside the first four.
  const rows = m.productRows.slice(0, 14);
  const cols = [PX + CW - 300, PX + CW - 210, PX + CW - 120, PX + CW - 50, PX + CW];
  let y = HEAD_H + 50;
  p.push(t(PX, y, 'PRODUTO', { size: 8, weight: 600, color: C.muted, spacing: 1.4 }));
  ['MILHEIROS', 'PEÇAS', 'PALETES', 'TON.', '%'].forEach((name, i) =>
    p.push(t(cols[i], y, name, { size: 8, weight: 600, color: C.muted, spacing: 1.2, anchor: 'end' })),
  );
  y += 8;
  p.push(line(PX, y, PX + CW, y));
  const total = m.productRows.reduce((sum, row) => sum + row.value, 0);
  rows.forEach((row, i) => {
    y += 21;
    if (i < 4 && m.products[i]?.name === row.name) p.push(r(PX, y - 8, 9, 9, shades[i], { rx: 2 }));
    p.push(t(PX + 16, y, row.name, { size: 10.5, weight: i === 0 ? 600 : 400 }));
    p.push(t(cols[0], y, nf(row.pieces / 1000, 2), { size: 10.5, anchor: 'end' }));
    p.push(t(cols[1], y, nf(row.pieces), { size: 10.5, anchor: 'end' }));
    p.push(t(cols[2], y, nf(row.pallets), { size: 10.5, anchor: 'end' }));
    p.push(t(cols[3], y, nf(row.tons, 1), { size: 10.5, anchor: 'end' }));
    p.push(t(cols[4], y, total > 0 ? pct(row.value / total) : '—', { size: 10.5, weight: 600, anchor: 'end' }));
    p.push(line(PX, y + 7, PX + CW, y + 7, C.wash));
  });
  if (m.productRows.length > rows.length) {
    y += 20;
    p.push(t(PX, y, `Mais ${m.productRows.length - rows.length} produtos na planilha (Exportar).`, { size: 9, color: C.muted }));
  }
  return block(y + 8, ...p);
}

/** The two sheets, as standalone SVG documents. */
export function dailyPages(input: DailyInput) {
  const m = model(input);
  const page = (n: number, top: number, blocks: Block[], gap: number) =>
    sheet(
      (n === 1 ? brandBand(label(m), title(m), subtitle(m)) + hero(m) : brandHead(label(m), title(m), subtitle(m))) +
        stack(top, blocks, gap) +
        brandFoot(n, period(m)),
    );
  let count = 1;
  const next = () => String(++count).padStart(2, '0');
  const curve = bCurve(m, next());
  if (!curve) count = 1;
  const shiftsBlock = m.kind === 'day' && m.parts.length > 1 ? bShifts(m, next()) : null;
  const second = shiftsBlock ?? bPace(m, next());
  // A day of shifts keeps its pace too: the shifts come first, the pace right after.
  const paceBlock = shiftsBlock ? bPace(m, next()) : null;
  // What was made comes right after the pace: the product is the first question after "how much".
  const productsBlock = m.products.length > 1 ? bProducts(m, next()) : null;
  const adherenceBlock = bAdherence(m, String(count + 1).padStart(2, '0'));
  if (adherenceBlock) next();
  const hoursBlock = bHours(m, next());
  const palletsBlock = bPallets(m, String(count + 1).padStart(2, '0'));
  if (palletsBlock) next();
  const timeBlock = bTime(m, next());
  // The first sheet is the day's picture (with the curve, else the pace or the shifts); the
  // rest follow in order, as many to a sheet as fit above the footer.
  const first = curve ? [bFigures(m), curve] : [bFigures(m), second];
  const rest = [curve ? second : null, paceBlock, productsBlock, adherenceBlock, hoursBlock, palletsBlock, timeBlock].filter(
    (b): b is Block => b != null,
  );
  const GAP = 40;
  const TOP = 136;
  const BOTTOM = H - 96;
  const sheets: Block[][] = [];
  let y = BOTTOM;
  for (const b of rest) {
    if (!sheets.length || y + b.h > BOTTOM) {
      sheets.push([]);
      y = TOP;
    }
    sheets.at(-1)!.push(b);
    y += b.h + GAP;
  }
  return uniqueIds([page(1, BAND + 34, first, 40), ...sheets.map((blocks, i) => page(i + 2, TOP, blocks, GAP))]);
}

/**
 * The report's words for the screen: the day window opens with what the paper says (the total
 * against the goal, the figures, the verdict and, for a day, its shifts), so screen and paper
 * never tell two stories. Parts are plain text or [text, style]: a style means bold.
 */
/*
 * What the day window draws around its numbers: the dark top (four boxes, the path of the shift
 * painted with the machine's states, the time of each state, four key figures) and its tabs
 * (hour by hour, the stops, registered × real). Read from the same model as the sheets.
 */
function windowOf(m: Day) {
  const board = m.board?.board ?? null;
  // The boxes of the top.
  const longest = m.longestStop;
  const curvePoints = board?.curve ?? [];
  const boardTarget = board?.target?.value ?? null;
  const metAt =
    boardTarget != null && boardTarget > 0
      ? (curvePoints.find((point) => point.actual != null && point.actual >= boardTarget)?.t ?? null)
      : null;
  const boxes: Array<{ key: string; name: string; value: string; unit?: string; note: string; tone?: 'good' | 'warn' }> = [];
  if (m.target != null)
    boxes.push({
      key: 'goal',
      name: 'Meta',
      value: m.big(m.target),
      note:
        m.total >= m.target
          ? `+${m.big(m.total - m.target)}${metAt ? ` · bateu às ${clockOf(metAt)}` : ''}`
          : `faltaram ${m.big(m.target - m.total)}`,
      tone: m.total >= m.target ? 'good' : 'warn',
    });
  if (m.rate > 0)
    boxes.push({
      key: 'pace',
      name: 'Ritmo',
      value: m.big(m.rate),
      unit: `${m.unit.name}/h`,
      note: m.palletAverage ? `1 a cada ${clockSpan(m.palletAverage)}` : 'produzindo',
    });
  boxes.push({
    key: 'producing',
    name: 'Produzindo',
    value: span(m.time.producing),
    note: m.utilization != null ? `${pct(m.utilization)} de aproveitamento` : 'sem tempo registrado',
  });
  boxes.push({
    key: 'stopped',
    name: 'Parada',
    value: span(m.stopped),
    note: m.stops.length
      ? `${m.stops.length} ${m.stops.length === 1 ? 'parada' : 'paradas'}${longest ? ` · maior ${span(longest.seconds)}` : ''}`
      : 'sem paradas registradas',
    tone: m.stopped >= 60 ? 'warn' : undefined,
  });

  // The path of the shift: each point with the state of its stretch.
  const curve =
    curvePoints.length > 1
      ? {
          points: curvePoints.map((point, i) => ({
            t: new Date(point.t).getTime(),
            actual: point.actual,
            planned: point.planned,
            state: board?.timeline[i]?.state ?? 'unknown',
          })),
          target: boardTarget,
          metAt: metAt ? new Date(metAt).getTime() : null,
          metLabel: metAt ? clockOf(metAt) : null,
          longest: longest ? { from: new Date(longest.from).getTime(), to: longest.to ? new Date(longest.to).getTime() : null, label: span(longest.seconds) } : null,
        }
      : null;

  // Time of each state, in the legend's order.
  const states = [
    { state: 'producing', name: 'Produzindo', seconds: m.time.producing, note: '' },
    { state: 'idle', name: 'Parada', seconds: m.time.idle, note: m.stops.length ? `${m.stops.length} vezes` : '' },
    { state: 'manual', name: 'Manual', seconds: m.time.manual, note: '' },
    { state: 'waiting', name: 'Aguardando início', seconds: board?.time.waiting ?? 0, note: '' },
    { state: 'pause', name: 'Pausa', seconds: board?.time.pause ?? 0, note: '' },
    { state: 'offline', name: 'Sem IHM', seconds: m.time.offline, note: 'não é parada' },
  ]
    .filter((item) => item.seconds >= 60 || item.state === 'producing')
    .map((item) => ({ ...item, color: (stateInfo[item.state] ?? stateInfo.unknown).color, time: span(item.seconds) }));

  // Registered × real, as bars: each block runs from a start (or a return) to a leave (or an end).
  const minuteOf = (text: string | null) => {
    if (!text) return null;
    const [h, mm] = text.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(mm) ? h * 60 + mm : null;
  };
  // A moment the recorder dated outside the shift (a pause still open from the day before
  // gave "left 18 h early") is no difference at all: one larger than the registered shift
  // itself is left out, and its real time is not drawn.
  const plannedSpan = (m.adherence ?? []).reduce((total, row, i, all) => {
    if (!(row.key.startsWith('start-') || row.key.endsWith('-in'))) return total;
    const close = all.slice(i + 1).find((next) => next.key.endsWith('-out') || next.key.startsWith('end-'));
    const a = minuteOf(row.planned);
    const b = close ? minuteOf(close.planned) : null;
    return a != null && b != null && b > a ? total + (b - a) : total;
  }, 0);
  const rows = (m.adherence ?? []).map((row) =>
    row.effect != null && plannedSpan > 0 && Math.abs(row.effect) > plannedSpan ? { ...row, effect: null, real: null, note: 'horário inválido' } : row,
  );
  const lostMinutes = rows.reduce((sum, row) => sum + Math.max(0, -(row.effect ?? 0)), 0);
  const plannedBars: Array<[number, number]> = [];
  const realBars: Array<[number, number]> = [];
  let openPlanned: number | null = null;
  let openReal: number | null = null;
  for (const row of rows) {
    const opens = row.key.startsWith('start-') || row.key.endsWith('-in');
    const planned = minuteOf(row.planned);
    const real = minuteOf(row.real);
    if (opens) {
      openPlanned = planned;
      openReal = real;
    } else {
      if (openPlanned != null && planned != null) plannedBars.push([openPlanned, planned]);
      if (openReal != null && real != null && real > openReal) realBars.push([openReal, real]);
      openPlanned = null;
      openReal = null;
    }
  }
  // What was lost, from each moment's own difference (the tolerance and a shift still running,
  // whose later moments have not happened, are respected): late start or return, early leave or end.
  const lostBars: Array<[number, number]> = [];
  for (const row of rows) {
    if (row.effect == null || row.effect >= 0 || row.tolerated) continue;
    const planned = minuteOf(row.planned);
    const real = minuteOf(row.real);
    if (planned == null || real == null) continue;
    const opens = row.key.startsWith('start-') || row.key.endsWith('-in');
    const bar: [number, number] = opens ? [planned, real] : [real, planned];
    if (bar[1] > bar[0]) lostBars.push(bar);
  }
  const firstReal = rows.find((row) => row.key.startsWith('start-'))?.real ?? null;
  const lastReal = [...rows].reverse().find((row) => row.key.startsWith('end-'))?.real ?? null;
  const schedule = rows.length
    ? {
        lost: lostMinutes,
        lostText: lostMinutes > 0 ? span(lostMinutes * 60) : null,
        // What the lost minutes would have made at the pace while producing.
        cost: lostMinutes > 0 && m.rate > 0 ? m.big((lostMinutes / 60) * m.rate) : null,
        rows: rows.map((row) => ({
          label: row.label,
          planned: row.planned,
          real: row.real,
          effect: row.effect,
          tolerated: row.tolerated ?? false,
          note: row.note ?? null,
          text:
            row.effect == null
              ? (row.note ?? '—')
              : row.tolerated || row.effect === 0
                ? 'no horário'
                : row.effect < 0
                  ? `perdeu ${span(-row.effect * 60)}`
                  : `ganhou ${span(row.effect * 60)}`,
        })),
        planned: plannedBars,
        real: realBars,
        lostBars,
        from: Math.min(...plannedBars.map(([a]) => a), ...realBars.map(([a]) => a)),
        to: Math.max(...plannedBars.map(([, b]) => b), ...realBars.map(([, b]) => b)),
        firstReal,
        lastReal,
      }
    : null;

  // The four key figures under the path.
  const lead = m.productRows[0];
  const productsTotal = m.productRows.reduce((sum, row) => sum + row.value, 0);
  const keys = [
    lead
      ? {
          key: 'product',
          name: m.productRows.length > 1 ? 'Mais produzido' : 'Produto',
          value: lead.name,
          note: productsTotal > 0 ? `${pct(lead.value / productsTotal)} do ${m.kind === 'day' ? 'dia' : 'turno'}` : '',
        }
      : null,
    m.palletAverage
      ? { key: 'pallet', name: 'Por palete', value: clockSpan(m.palletAverage), note: 'média produzindo' }
      : null,
    schedule
      ? {
          key: 'schedule',
          name: 'Horários',
          value: schedule.lostText ? `−${schedule.lostText}` : rows.some((row) => row.real) ? 'no horário' : 'sem registro',
          note: [firstReal ? `entrou ${firstReal}` : null, lastReal ? `saiu ${lastReal}` : null].filter(Boolean).join(' · '),
        }
      : null,
    { key: 'offline', name: 'Sem IHM', value: m.time.offline >= 60 ? span(m.time.offline) : '0 min', note: 'à parte, não é parada' },
  ].filter((item): item is { key: string; name: string; value: string; note: string } => item != null);

  // Hour by hour, with the four marked periods.
  const firstAt = m.hourly.findIndex((hour) => hour.value > 0);
  const lastAt = m.hourly.length - 1 - [...m.hourly].reverse().findIndex((hour) => hour.value > 0);
  const working = firstAt >= 0 ? m.hourly.slice(firstAt, lastAt + 1) : [];
  const mean = working.length ? working.reduce((sum, hour) => sum + hour.value, 0) / working.length : 0;
  const inner = working.length > 2 ? working.slice(1, -1) : working;
  const weakest = [...inner].sort((a, b) => a.value - b.value)[0] ?? null;
  const best = [...working].filter((hour) => hour !== weakest && hour.value > 0).sort((a, b) => b.value - a.value).slice(0, 3);
  const step = m.hourly.length > 1 ? (new Date(m.hourly[1].hour).getTime() - new Date(m.hourly[0].hour).getTime()) / 60000 : 60;
  const hourRows = m.hourly.map((hour) => ({
    label: clockOf(hour.hour),
    value: hour.value,
    text: m.big(hour.value),
    mark: hour === weakest ? ('low' as const) : best.includes(hour) ? ('top' as const) : null,
    producing: hour.producing,
    stopped: hour.idle + hour.manual,
    slot: step * 60,
  }));
  const hourHeading = !working.length
    ? 'Sem produção registrada por hora'
    : [
        best.length ? `Melhores às ${[...best].sort((a, b) => a.hour.localeCompare(b.hour)).map((hour) => clockOf(hour.hour)).join(', ').replace(/, ([^,]*)$/, ' e $1')}` : null,
        weakest ? (weakest.value <= 0 ? `às ${clockOf(weakest.hour)} não produziu` : `a mais fraca às ${clockOf(weakest.hour)}`) : null,
      ]
        .filter(Boolean)
        .join(' · ');

  // The whole shift as a strip, for the stops tab: the board's own stretches.
  const timeline = board?.timeline ?? [];
  const stripEnd = curvePoints.at(-1)?.t ?? m.end ?? null;
  const strip =
    timeline.length > 1 && stripEnd
      ? {
          from: new Date(timeline[0].t).getTime(),
          to: new Date(stripEnd).getTime(),
          slots: timeline.map((slot, i) => ({
            from: new Date(slot.t).getTime(),
            to: i + 1 < timeline.length ? new Date(timeline[i + 1].t).getTime() : new Date(stripEnd).getTime(),
            state: slot.state,
          })),
        }
      : null;
  const crossesPause = (stop: (typeof m.stops)[number]) =>
    stop.to != null && (new Date(stop.to).getTime() - new Date(stop.from).getTime()) / 1000 - stop.seconds > 120;
  const longestSeconds = Math.max(...m.stops.map((stop) => stop.seconds), 1);
  const allStops = m.stops.map((stop) => ({
    hours: `${clockOf(stop.from)} – ${stop.to ? clockOf(stop.to) : 'agora'}`,
    name: STOP_NAME[stop.state] ?? 'parada',
    color: (stateInfo[stop.state] ?? stateInfo.idle).color,
    duration: span(stop.seconds),
    seconds: stop.seconds,
    share: stop.seconds / longestSeconds,
    crossesPause: crossesPause(stop),
    from: new Date(stop.from).getTime(),
    to: stop.to ? new Date(stop.to).getTime() : null,
  }));
  const stopsSum = m.stops.reduce((sum, stop) => sum + stop.seconds, 0);

  return {
    boxes,
    curve,
    states,
    keys,
    schedule,
    hours: {
      rows: hourRows,
      mean,
      meanText: m.big(mean),
      heading: hourHeading,
      per: step >= 60 ? 'hora' : `${nf(step)} min`,
    },
    stops: {
      all: allStops,
      top: [...allStops].sort((a, b) => b.seconds - a.seconds).slice(0, 4),
      count: m.stops.length,
      total: span(stopsSum),
      average: m.stops.length ? span(stopsSum / m.stops.length) : null,
      longest: longest ? { hours: `${clockOf(longest.from)}${longest.to ? ` – ${clockOf(longest.to)}` : ''}`, duration: span(longest.seconds), crossesPause: crossesPause(longest) } : null,
      micro: m.micro && m.micro.count ? { count: m.micro.count, total: span(m.micro.seconds) } : null,
      recorded: m.stopsRecorded,
      strip,
    },
    time: {
      producing: m.time.producing,
      idle: m.time.idle,
      manual: m.time.manual,
      share: m.time.producing + m.stopped > 0 ? pct(m.time.producing / (m.time.producing + m.stopped)) : null,
    },
  };
}

export function daySummary(input: DailyInput) {
  const m = model(input);
  return {
    window: windowOf(m),
    label: m.kind === 'day' ? 'Produzido no dia' : m.offShift ? 'Produzido fora de turno' : `Produzido no ${m.shiftName}`,
    total: m.big(m.total),
    unit: m.unit.name,
    goal:
      m.ratio != null && m.target != null
        ? {
            ratio: pct(m.ratio),
            beat: m.total >= m.target,
            diff: m.total >= m.target ? `${m.big(m.total - m.target)} acima` : `faltaram ${m.big(m.target - m.total)}`,
            target: `${m.big(m.target)} ${m.unit.name}`,
            share: Math.min(m.ratio, 1),
          }
        : null,
    utilization: m.utilization != null ? pct(m.utilization) : null,
    planned: m.time.planned > 0 ? span(m.time.planned) : null,
    figures: figureList(m).map(([value, name, note]) => ({ value, name, note })),
    verdict: figureInsight(m),
    shifts:
      m.kind === 'day' && m.parts.length > 1
        ? {
            heading: shiftsHeading(m),
            said: shiftsInsight(m),
            cards: m.parts.map((part) => ({
              name: part.name,
              hours: part.start && part.end ? `${clockOf(part.start)} às ${clockOf(part.end)}` : '',
              value: m.big(part.value),
              ratio: part.ratio != null ? pct(part.ratio) : null,
              share: part.ratio != null ? Math.min(part.ratio, 1) : null,
              utilization: part.utilization != null ? pct(part.utilization) : null,
              behind: part === m.behind,
              short: part === m.behind && part.target != null ? `−${m.big(part.target - part.value)}` : null,
            })),
          }
        : null,
    stops: (() => {
      const list = stopRows(m);
      return list.rows.length ? list : null;
    })(),
    products: (() => {
      if (!m.productRows.length) return null;
      const total = m.productRows.reduce((sum, row) => sum + row.value, 0);
      const lead = m.productRows[0];
      const rows = m.productRows.slice(0, 6).map((row) => ({
        name: row.name,
        value: m.big(row.value),
        share: total > 0 ? row.value / total : 0,
        shareText: total > 0 ? pct(row.value / total) : '—',
        counts: [
          row.pieces > 0 ? `${nf(row.pieces / 1000, 1)} milheiros` : null,
          row.pieces > 0 ? `${nf(row.pieces)} peças` : null,
          row.pallets > 0 ? `${nf(row.pallets)} paletes` : null,
          row.tons > 0 ? `${nf(row.tons, 1)} t` : null,
        ].filter((item): item is string => item != null),
      }));
      return {
        unit: m.unit.name,
        heading:
          m.productRows.length === 1
            ? `Só ${lead.name}`
            : `${lead.name} foi o mais produzido, ${rows[0].shareText} do total`,
        rows,
        more: m.productRows.length > rows.length ? `Mais ${m.productRows.length - rows.length} produtos no Exportar CSV.` : null,
      };
    })(),
  };
}
export type DaySummary = ReturnType<typeof daySummary>;
export type { Part as SummaryPart };
