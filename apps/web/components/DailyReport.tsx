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
import { metricInfo, type ProductionMetric, type ShiftBoardResponse } from './ShiftBoard';
import type { DetailData } from './ShiftDetailModal';

const { W, PX, CW, C, HEAD_H, nf, pct, t, rich, r, line, B, hours, span, brDay, opener, insight, block, stack, empty } = kit;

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
}

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
/** HH:MM in plant time (UTC−3). */
const clockOf = (iso: string | null | undefined) =>
  iso ? new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16) : '';
const hourOf = (iso: string) => Number(clockOf(iso).slice(0, 2));
const fullDate = (date: string) => date.split('-').reverse().join('/');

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
  const behind = withTarget.length > 1 ? [...withTarget].sort((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0))[0] : null;
  const hourly = input.hours.map((hour) => ({ ...hour, value: of(hour) }));
  const productsTotal = input.products.reduce((sum, product) => sum + of({ ...product, pieces: product.pieces }), 0);
  const ranked = input.products
    .map((product) => ({ name: product.product_code, value: of(product) }))
    .filter((product) => product.value > 0)
    .sort((a, b) => b.value - a.value);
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
  const stops: Array<{ from: string; seconds: number }> = [];
  timeline.forEach((slot, i) => {
    if (slot.state !== 'idle' && slot.state !== 'manual') return;
    const until = timeline[i + 1]?.t ?? timelineEnd;
    if (!until) return;
    const seconds = (new Date(until).getTime() - new Date(slot.t).getTime()) / 1000;
    if (seconds <= 0) return;
    const previous = stops.at(-1);
    const prevSlot = timeline[i - 1];
    if (previous && prevSlot && (prevSlot.state === 'idle' || prevSlot.state === 'manual')) previous.seconds += seconds;
    else stops.push({ from: slot.t, seconds });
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
    palletAverage,
    lastPallet,
    stops,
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
  if (m.open) p.push(t(PX, 410, 'Em andamento quando o relatório foi gerado', { size: 9.5, color: '#6FA8E6' }));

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
  if (goal.length > 1 && m.target != null) {
    const [gat, gv] = goal.at(-1)!;
    const gx = X(gat);
    const gy = Y(gv);
    p.push(line(gx, gy, gx, gy - 26, '#C7D0D9', 1.4), `<path d="M${gx} ${gy - 26} l14 5 l-14 5 z" fill="#6FA8E6"/>`);
    p.push(t(gx - 6, gy - 30, `Meta ${m.big(m.target)}`, { size: 10, weight: 600, color: '#FFFFFF', anchor: 'end' }));
  }
  const [pat, pv] = made.at(-1)!;
  const px = X(pat);
  const py = Y(pv);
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

function bFigures(m: Day) {
  const p: string[] = [];
  const list: Array<[string, string, string]> = [];
  if (m.counts.pieces) list.push([nf(m.totals.pieces), 'Peças', `${nf(m.totals.milheiros, 1)} milheiros`]);
  if (m.counts.pallets) list.push([nf(m.totals.pallets), 'Paletes', m.palletAverage ? `1 a cada ${span(m.palletAverage)}` : '']);
  if (m.totals.tons > 0) list.push([nf(m.totals.tons, m.totals.tons >= 100 ? 0 : 1), 'Toneladas', '']);
  list.push([hours(m.time.producing), 'Produzindo', m.stopped >= 60 ? `${hours(m.stopped)} parada` : 'sem paradas']);
  const fw = CW / Math.max(list.length, 1);
  list.forEach(([value, name, note], i) => {
    const x = PX + i * fw;
    if (i) p.push(line(x - 14, 0, x - 14, 60, C.line));
    p.push(t(x, 10, name.toUpperCase(), { size: 8, weight: 600, color: C.muted, spacing: 1.6 }));
    p.push(t(x, 38, value, { size: 20, weight: 700, color: C.text }));
    if (note) p.push(t(x, 56, note, { size: 9, weight: 500, color: C.primary }));
  });
  const u = m.unit.name;
  let parts: Part[] | null = null;
  if (m.target != null && m.total >= m.target)
    parts = ['Meta batida: ', B(`${m.big(m.total)} de ${m.big(m.target)} ${u}`), m.lost >= 1 ? `. Sem as paradas, teriam sido cerca de ${m.big(m.total + m.lost)}.` : ', sem paradas no caminho.'];
  else if (m.target != null)
    parts = m.lost >= 1
      ? ['Faltaram ', B(`${m.big(m.target - m.total)} ${u}`), `. As ${hours(m.stopped)} paradas custaram cerca de `, B(`${m.big(m.lost)} ${u}`), m.lost >= m.target - m.total ? ': mais do que faltou.' : '.']
      : ['Faltaram ', B(`${m.big(m.target - m.total)} ${u}`), ' sem paradas registradas: o ritmo da linha ficou abaixo do previsto.'];
  else if (m.lost >= 1) parts = ['As ', B(hours(m.stopped)), ' paradas custaram cerca de ', B(`${m.big(m.lost)} ${u}`), ' no ritmo da linha.'];
  if (!parts) return block(60, ...p);
  p.push(insight(84, parts));
  return block(126, ...p);
}

function bShifts(m: Day) {
  const count = m.parts.length;
  const heading = m.behind
    ? m.parts.some((part) => (part.ratio ?? 0) >= 1)
      ? `${m.parts.filter((part) => (part.ratio ?? 0) >= 1).map((part) => part.name).join(' e ')} bateu a meta; ${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)}`
      : `${m.behind.name} ficou em ${pct(m.behind.ratio ?? 0)} da meta`
    : m.parts.every((part) => part.ratio != null && part.ratio >= 1)
      ? 'Todos os turnos bateram a meta'
      : 'O que cada turno produziu';
  const p = [opener('02', 'Os turnos do dia', 'users', heading, 'meta de cada turno')];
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
  if (!m.behind || m.behind.target == null) return block(HEAD_H + 150, ...p);
  const iy = HEAD_H + 168;
  const gap = m.behind.target - m.behind.value;
  p.push(insight(iy, [`Se o turno ${m.behind.name} chegasse à meta, o dia teria `, B(`mais ${m.big(gap)} ${m.unit.name}`), m.target != null && m.total < m.target && gap >= m.target - m.total ? ': o suficiente para bater a meta do dia.' : '.']));
  return block(iy + 42, ...p);
}

function bPace(m: Day) {
  const p = [opener('02', 'O ritmo do turno', 'pulse', m.rate > 0 ? `${m.big(m.rate)} ${m.unit.name} por hora produzindo` : 'Sem produção registrada', 'enquanto a linha produzia')];
  const cards: Array<[string, string, string]> = [
    [m.rate > 0 ? m.big(m.rate) : '—', `${m.unit.name} por hora`, 'nas horas produzindo'],
    m.longestStop
      ? [span(m.longestStop.seconds), 'maior parada', `a partir das ${clockOf(m.longestStop.from)}`]
      : ['—', 'maior parada', 'sem paradas registradas'],
    m.counts.pallets && m.palletAverage
      ? [span(m.palletAverage), 'por palete', 'tempo médio entre paletes']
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
  return block(HEAD_H + 110, ...p);
}

// ---------- sheet 2: hour by hour, time, products ----------
function bHours(m: Day) {
  const produced = m.hourly.filter((hour) => hour.value > 0);
  const firstAt = m.hourly.findIndex((hour) => hour.value > 0);
  const lastAt = m.hourly.length - 1 - [...m.hourly].reverse().findIndex((hour) => hour.value > 0);
  // The periods between the first and the last that produced, the line's working span: the
  // first and the last are often partial, an empty one in between is the finding.
  const working = firstAt >= 0 ? m.hourly.slice(firstAt, lastAt + 1) : [];
  const mean = working.length ? working.reduce((sum, hour) => sum + hour.value, 0) / working.length : 0;
  const inner = working.length > 2 ? working.slice(1, -1) : working;
  const weakest = [...inner].sort((a, b) => a.value - b.value)[0];
  const flagged = weakest && weakest.value < mean * 0.7 ? weakest : null;
  const step = m.hourly.length > 1 ? (new Date(m.hourly[1].hour).getTime() - new Date(m.hourly[0].hour).getTime()) / 60000 : 60;
  const per = step >= 60 ? 'hora' : `${nf(step)} min`;
  const heading = !produced.length
    ? 'Sem produção registrada por hora'
    : flagged
      ? flagged.value <= 0
        ? `Às ${clockOf(flagged.hour)} a linha não produziu`
        : `Às ${clockOf(flagged.hour)} a linha fez ${pct(flagged.value / mean)} da média`
      : `Ritmo regular, média de ${m.big(mean)} ${m.unit.name} por ${per}`;
  const p = [opener('03', 'Hora a hora', 'bars', heading, `${m.unit.name} por ${per} · traço = média`)];
  if (!produced.length) {
    p.push(empty(HEAD_H + 10, 'O registro do turno não tem produção por hora.'));
    return block(HEAD_H + 16, ...p);
  }
  const gx = PX + 34;
  const gy = HEAD_H + 22;
  const gw = CW - 34;
  const gh = 160;
  const max = Math.max(...m.hourly.map((hour) => hour.value), 1);
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  const tick = steps.find((s) => max / s <= 4) ?? 20000;
  const top = Math.ceil((max * 1.1) / tick) * tick;
  for (let v = 0; v <= top + 1e-9; v += tick) {
    const y = gy + gh - (v / top) * gh;
    p.push(line(gx, y, gx + gw, y, C.line, v ? 0.8 : 1.2));
    p.push(t(gx - 8, y + 3, nf(v, tick < 1 ? 1 : 0), { size: 8.5, color: C.soft, anchor: 'end' }));
  }
  const slot = gw / m.hourly.length;
  const every = Math.ceil(m.hourly.length / 14);
  // The flagged period's label goes on after every bar, or a neighbour bar covers it on a long day.
  const labels: string[] = [];
  m.hourly.forEach((hour, i) => {
    const x = gx + i * slot;
    const isFlag = flagged === hour;
    if (hour.value > 0) {
      const bh = (hour.value / top) * gh;
      p.push(r(x + slot * 0.16, gy + gh - bh, slot * 0.68, bh, isFlag ? C.accent : C.pale, { rx: 2 }));
      if (isFlag) labels.push(t(x + slot / 2, gy + gh - bh - 8, m.big(hour.value), { size: 9, weight: 700, color: C.accent, anchor: 'middle' }));
    } else if (isFlag) {
      p.push(r(x + slot * 0.16, gy + gh - 2, slot * 0.68, 2, C.accent, { rx: 1 }));
      labels.push(t(x + slot / 2, gy + gh - 10, 'sem produção', { size: 8.5, weight: 700, color: C.accent, anchor: 'middle' }));
    }
    // Stopped minutes in the period, as a thin mark under the axis.
    const stoppedShare = (hour.idle + hour.manual) / (step * 60);
    if (stoppedShare > 0.05) p.push(r(x + slot * 0.16, gy + gh + 4, slot * 0.68 * Math.min(stoppedShare, 1), 3, C.primary, { rx: 1.5 }));
    if (i % every === 0 || isFlag)
      p.push(t(x + slot / 2, gy + gh + 20, clockOf(hour.hour), { size: 7.5, weight: isFlag ? 700 : 400, color: isFlag ? C.accent : C.muted, anchor: 'middle' }));
  });
  p.push(...labels);
  const my = gy + gh - (mean / top) * gh;
  p.push(line(gx, my, gx + gw, my, C.text, 1.2, '4 3'));
  p.push(t(gx + gw, my - 5, `média ${m.big(mean)}`, { size: 8.5, color: C.text, anchor: 'end' }));
  p.push(t(PX, gy + gh + 38, 'Traço azul sob cada barra: parte do período com a linha parada ou em manual.', { size: 8.5, color: C.soft }));
  if (!flagged) return block(gy + gh + 42, ...p);
  const iy = gy + gh + 54;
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
function bTime(m: Day) {
  const total = m.time.producing + m.time.idle + m.time.manual;
  const heading = total > 0 ? `${pct(m.time.producing / total)} do tempo produzindo` : 'Sem tempo registrado';
  const p = [opener('04', 'Para onde foi o tempo', 'clock', heading, m.time.offline >= 60 ? `${hours(m.time.offline)} sem IHM, à parte` : 'tempo sem IHM nunca é parada')];
  const parts: Array<[number, string, string]> = [
    [m.time.producing, C.pale, 'produzindo'],
    [m.time.idle, C.accent, 'parada'],
    [m.time.manual, C.primary, 'em manual'],
  ];
  const fy = HEAD_H + 22;
  parts.forEach(([v, color, name], i) => {
    const x = PX + i * 170;
    p.push(r(x, fy - 22, 4, 38, color, { rx: 2 }));
    p.push(t(x + 14, fy - 2, span(v), { size: 20, weight: 600, color: i === 1 && v > 0 ? C.accent : C.text }));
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
  if (timeline.length > 1) {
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
  // What the stops cost is said once, on the first sheet.
  return block(y, ...p);
}

function bProducts(m: Day) {
  const lead = m.products[0];
  const heading = !lead ? 'Sem produto registrado' : lead.share >= 0.999 ? `Só ${lead.name}` : `${lead.name} foi o mais produzido`;
  const p = [opener('05', 'O que foi produzido', 'box', heading, `${m.unit.name} por produto`)];
  if (!lead) return block(HEAD_H, ...p);
  const shades = [C.primary, C.mid, C.accent, C.sky, C.pale];
  let px = PX;
  m.products.forEach((product, i) => {
    const w = CW * product.share;
    p.push(r(px, HEAD_H, w - 2, 22, shades[i], { rx: 3 }));
    if (product.share > 0.1) p.push(t(px + 8, HEAD_H + 15, pct(product.share), { size: 9.5, weight: 600, color: i < 3 ? '#FFFFFF' : C.primary }));
    px += w;
  });
  m.products.forEach((product, i) => {
    const y = HEAD_H + 54 + i * 24;
    p.push(r(PX, y - 8, 9, 9, shades[i], { rx: 2 }));
    p.push(t(PX + 16, y, product.name, { size: 10.5, weight: i === 0 ? 600 : 400 }));
    p.push(line(PX + 220, y - 3, W - PX - 110, y - 3, C.line, 0.8, '1 3'));
    p.push(t(W - PX - 54, y, pct(product.share), { size: 10, color: C.muted, anchor: 'end' }));
    p.push(t(W - PX, y, m.big(product.value), { size: 10.5, weight: 600, anchor: 'end' }));
  });
  return block(HEAD_H + 54 + (m.products.length - 1) * 24 + 6, ...p);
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
  const second = m.kind === 'day' && m.parts.length > 1 ? bShifts(m) : bPace(m);
  return uniqueIds([
    page(1, BAND + 34, [bFigures(m), second], 44),
    page(2, 136, [bHours(m), bTime(m), bProducts(m)], 38),
  ]);
}
