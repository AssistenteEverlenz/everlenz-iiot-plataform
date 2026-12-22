import { addDays } from '@iiot/shared';
import { fmt, FRAME, RULE, type DayFacts } from './daily-report.js';
import type { DayFigures } from './assistant-answers.js';

/**
 * The WhatsApp assistant's analytic answers: what a manager asks once the daily figures are known.
 * Same layout and rules as assistant-answers.ts (framed headline, sections in capitals, figures
 * the platform computed, never the AI):
 *
 *   mes        the month so far and where it closes at this pace;
 *   perdas     where production was lost in a period: stops by reason, micro-stops, the longest;
 *   porque     why one day made more or less than the usual: stops against pace;
 *   tendencia  the last weeks, week by week, and the direction;
 *   turnos     each shift's production over a period;
 *   horas      the hours of the day the line makes most and least;
 *   ranking    every plant of the person side by side (owners with more than one);
 *   status     every plant right now, one line each.
 */

const { UNITS, WEEKDAYS, num, duration, bar, short } = fmt;
const unitOf = (metric: string) => UNITS[metric] ?? UNITS.pallets;
const br = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()].slice(0, 3);
const frame = (title: string) => [FRAME, title, FRAME, ''];
const pct = (share: number) => `${Math.round(share * 100)}%`;
const signedPct = (change: number) => `${change >= 0 ? '+' : '−'}${Math.abs(Math.round(change * 100))}%`;
const shareDot = (share: number | null) => (share == null ? '⚪' : share >= 1 ? '🟢' : share >= 0.9 ? '🟡' : '🔴');
const sum = <T>(list: T[], value: (item: T) => number) => list.reduce((total, item) => total + value(item), 0);
const monday = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
export const lastDayOfMonth = (month: string) => {
  const [year, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(year, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const REASON: Record<string, { dot: string; label: string }> = {
  idle: { dot: '🟠', label: 'Ociosa' },
  manual: { dot: '🔴', label: 'Manual / parada' },
  offline: { dot: '⚪', label: 'Sem comunicação' },
};

/**
 * The month so far and where it closes. The production days still to come are estimated from the
 * share of calendar days that produced so far (a plant that skips Sundays keeps skipping them),
 * the month's target from the average daily target of those days.
 */
export function composeMonth(name: string, metric: string, month: string, all: DayFigures[], today: string) {
  const units = unitOf(metric);
  const d = units.decimals;
  const monthName = MONTHS[Number(month.slice(5, 7)) - 1];
  const lines = frame(`🗓️ *${short(name)} · ${monthName}*`);
  const closedMonth = lastDayOfMonth(month) < today;
  const running = all.find((day) => day.date === today) ?? null;
  const days = all.filter((day) => day !== running && day.made > 0);
  if (!days.length && !running) {
    lines.push('📭 Nenhuma produção registrada no mês ainda.');
    return lines.join('\n');
  }
  const made = sum(days, (day) => day.made);
  const withTarget = days.filter((day) => day.target);
  const hit = withTarget.filter((day) => day.made >= (day.target ?? 0)).length;
  const average = days.length ? made / days.length : 0;

  lines.push(`*${closedMonth ? 'FECHAMENTO' : 'ATÉ AGORA'}*`, '');
  lines.push(`> 📦 *${num(made, d)} ${units.unit}* em ${days.length} dia${days.length === 1 ? '' : 's'} de produção`);
  if (running) lines.push(`> ⏳ Hoje até agora: *${num(running.made, d)}*`);
  lines.push(`> 📊 Média *${num(average, d)}* por dia`);
  if (withTarget.length) lines.push(`> 🎯 Meta batida em *${hit} de ${withTarget.length}* dias`);

  if (!closedMonth && days.length) {
    const first = `${month}-01`;
    const elapsed = Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${first}T12:00:00Z`)) / 86_400_000));
    const remaining = Math.round((Date.parse(`${lastDayOfMonth(month)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000) + 1;
    const productive = Math.min(remaining, Math.round(remaining * Math.min(1, days.length / elapsed)));
    const projected = made + average * productive;
    lines.push('', RULE, '', '*PROJEÇÃO*', '');
    lines.push(`🔮 Neste ritmo o mês fecha em *${num(projected, d)}* ${units.unit}`);
    lines.push(`     ↳ ${productive} dia${productive === 1 ? '' : 's'} de produção pela frente, contando hoje`);
    if (withTarget.length && productive > 0) {
      const dailyTarget = sum(withTarget, (day) => day.target ?? 0) / withTarget.length;
      const monthTarget = dailyTarget * (days.length + productive);
      const needed = (monthTarget - made) / productive;
      lines.push(`🎯 Meta do mês ≈ *${num(monthTarget, d)}* (${num(dailyTarget, d)} por dia)`);
      lines.push(
        projected >= monthTarget
          ? `✅ Bate a meta mantendo a média de ${num(average, d)} por dia`
          : `⚡ Para bater: *${num(needed, d)} por dia* · média hoje ${num(average, d)}`,
      );
    }
    lines.push('', '_Estimativa pela média e pelos dias que produziram no mês._');
  }

  const best = [...days].sort((a, b) => b.made - a.made)[0];
  const worst = [...days].sort((a, b) => a.made - b.made)[0];
  if (days.length > 1) {
    lines.push('', RULE, '', '*DESTAQUES*', '');
    lines.push(`🏆 Melhor dia: ${weekday(best.date)} ${br(best.date)} · *${num(best.made, d)}*`);
    lines.push(`🔻 Menor dia: ${weekday(worst.date)} ${br(worst.date)} · *${num(worst.made, d)}*`);
    lines.push('', '💬 _Peça "por que rendeu menos no dia ' + br(worst.date) + '" para entender._');
  }
  return lines.join('\n');
}

/** Where production was lost in a period: time stopped by reason, the longest stops, micro-stops. */
export function composeLosses(name: string, from: string, to: string, facts: DayFacts[]) {
  const metric = facts[0]?.metric ?? 'pallets';
  const units = unitOf(metric);
  const d = units.decimals;
  const lines = frame(`🔎 *${short(name)} · onde perdemos · ${br(from)} a ${br(to)}*`);
  if (!facts.length) {
    lines.push('📭 Nenhuma produção registrada no período.');
    return lines.join('\n');
  }
  const stopped = sum(facts, (f) => f.stoppedSeconds);
  const lost = sum(facts, (f) => (f.stoppedSeconds / 3600) * f.pacePerHour);
  const stops = sum(facts, (f) => f.stops);
  const micro = sum(facts, (f) => f.microStops);
  const made = sum(facts, (f) => f.made);

  lines.push('*RESUMO*', '');
  lines.push(`> ⏱️ *${duration(stopped)}* parada em ${facts.length} dia${facts.length === 1 ? '' : 's'} · ${duration(stopped / facts.length)} por dia`);
  if (lost >= 1)
    lines.push(`> 📉 ≈ *${num(lost, d)} ${units.unit}* deixaram de sair (${pct(lost / (made + lost))} do possível)`);
  lines.push(`> 🔢 ${stops} parada${stops === 1 ? '' : 's'} de 3 min ou mais · ${micro} microparada${micro === 1 ? '' : 's'}`);

  const reasons = (['idle', 'manual', 'offline'] as const).map((key) => [key, sum(facts, (f) => f.reasons[key])] as const);
  const total = sum([...reasons], ([, seconds]) => seconds);
  if (total > 0) {
    lines.push('', RULE, '', '*POR MOTIVO*', '');
    for (const [key, seconds] of [...reasons].sort((a, b) => b[1] - a[1]))
      if (seconds >= 60) lines.push(`${REASON[key].dot} ${REASON[key].label} - *${duration(seconds)}* · ${pct(seconds / total)}`);
  }

  const longest = facts
    .flatMap((f) => f.stopList.map((stop) => ({ ...stop, date: f.date })))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 5);
  if (longest.length) {
    lines.push('', RULE, '', '*MAIORES PARADAS*', '');
    for (const stop of longest)
    {
      lines.push(`${REASON[stop.state]?.dot ?? '⚪'} \`${br(stop.date)} ${stop.at}\`  *${duration(stop.seconds)}* · ${REASON[stop.state]?.label ?? 'Parada'}`);
      // The other reasons inside the same stop, so the list adds up with the reasons above.
      if (stop.mix?.length)
        lines.push(`     ↳ ${stop.mix.map((part) => `${REASON[part.state]?.dot ?? '⚪'} ${duration(part.seconds)} ${(REASON[part.state]?.label ?? part.state).toLowerCase()}`).join(' · ')}`);
    }
  }

  if (micro > 0) {
    lines.push('', RULE, '', '*MICROPARADAS*', '');
    lines.push(`🐜 ${micro} paradas de menos de 3 min · ${num(micro / facts.length, 1)} por dia`);
    lines.push('_Ninguém anota, mas somam: valem uma conversa com a operação._');
  }
  const worstDay = [...facts].sort((a, b) => b.stoppedSeconds - a.stoppedSeconds)[0];
  lines.push('', `💬 _Dia mais parado: ${weekday(worstDay.date)} ${br(worstDay.date)} (${duration(worstDay.stoppedSeconds)}). Peça "paradas de ${br(worstDay.date)}"._`);
  return lines.join('\n');
}

/**
 * Why a day made more or less than usual, against the average of the production days before it:
 * the extra time stopped, priced at the usual pace, and the pace itself, over the time it ran.
 */
export function composeWhy(f: DayFacts) {
  const units = unitOf(f.metric);
  const d = units.decimals;
  const lines = frame(`🧭 *${short(f.name)} · por que ${weekday(f.date)} ${br(f.date)}*`);
  const avg = f.average;
  if (!avg || avg.made <= 0) {
    lines.push('Ainda não há dias anteriores suficientes para comparar.');
    return lines.join('\n');
  }
  const diff = f.made - avg.made;
  const ranHours = f.pacePerHour > 0 ? f.made / f.pacePerHour : 0;
  const stopEffect = -((f.stoppedSeconds - avg.stoppedSeconds) / 3600) * avg.pacePerHour;
  const paceEffect = (f.pacePerHour - avg.pacePerHour) * ranHours;
  const other = diff - stopEffect - paceEffect;

  lines.push('*O DIA*', '');
  lines.push(`> 📦 *${num(f.made, d)} ${units.unit}* · média ${num(avg.made, d)}`);
  lines.push(`> ${diff >= 0 ? '📈' : '📉'} *${diff >= 0 ? '+' : '−'}${num(Math.abs(diff), d)}* (${signedPct(diff / avg.made)}) contra a média`);

  lines.push('', RULE, '', '*O QUE EXPLICA*', '');
  const extra = f.stoppedSeconds - avg.stoppedSeconds;
  lines.push(
    `⛔ Parada: *${duration(f.stoppedSeconds)}* · média ${duration(avg.stoppedSeconds)}`,
    `     ↳ ${Math.abs(extra) < 60 ? 'igual à média' : `${duration(Math.abs(extra))} ${extra > 0 ? 'a mais' : 'a menos'}`} · ≈ *${stopEffect >= 0 ? '+' : '−'}${num(Math.abs(stopEffect), d)}*`,
  );
  lines.push(
    `⚡ Ritmo: *${num(f.pacePerHour, d)} ${units.per}* · média ${num(avg.pacePerHour, d)}`,
    `     ↳ ≈ *${paceEffect >= 0 ? '+' : '−'}${num(Math.abs(paceEffect), d)}* no tempo em que rodou`,
  );
  if (Math.abs(other) >= Math.max(1, Math.abs(diff) * 0.15))
    lines.push(`🕐 Turno, hora extra e o resto: ≈ *${other >= 0 ? '+' : '−'}${num(Math.abs(other), d)}*`);

  const main = Math.abs(stopEffect) >= Math.abs(paceEffect) ? 'as paradas' : 'o ritmo';
  lines.push('', RULE, '');
  lines.push(`💡 *O que mais pesou foi ${main}.*`);
  if (main === 'as paradas' && f.longestStop)
    lines.push(`A maior foi de ${duration(f.longestStop.seconds)} às ${f.longestStop.at}.`);
  if (main === 'o ritmo' && f.pacePerHour < avg.pacePerHour)
    lines.push('A máquina rodou mais devagar que o normal: vale olhar produto, boquilha e alimentação.');
  return lines.join('\n');
}

/** The last weeks, Monday to Sunday, and where production is heading. */
export function composeTrend(name: string, metric: string, all: DayFigures[], today: string) {
  const units = unitOf(metric);
  const d = units.decimals;
  const lines = frame(`📈 *${short(name)} · tendência*`);
  const weeks = new Map<string, DayFigures[]>();
  for (const day of all.filter((item) => item.made > 0 && item.date < today))
    weeks.set(monday(day.date), [...(weeks.get(monday(day.date)) ?? []), day]);
  const list = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (list.length < 2) {
    lines.push('Ainda não há semanas suficientes para ver tendência.');
    return lines.join('\n');
  }
  const perDay = list.map(([start, days]) => ({ start, days, avg: sum(days, (day) => day.made) / days.length }));
  const current = monday(today);
  const full = perDay.filter((week) => week.start < current);
  const last = full.at(-1) ?? perDay.at(-1)!;
  const before = full.slice(-4, -1);
  const base = before.length ? sum(before, (week) => week.avg) / before.length : null;
  const change = base ? last.avg / base - 1 : null;

  lines.push('*DIREÇÃO*', '');
  if (change == null) lines.push('➖ Uma semana só para comparar.');
  else if (Math.abs(change) < 0.03) lines.push(`➖ *Estável* · ${signedPct(change)} na média por dia`);
  else lines.push(`${change > 0 ? '📈 *Subindo*' : '📉 *Caindo*'} · ${signedPct(change)} na média por dia`);
  if (base) lines.push(`     ↳ última semana ${num(last.avg, d)}/dia · antes ${num(base, d)}/dia`);

  lines.push('', RULE, '', '*SEMANA A SEMANA*', '');
  const top = Math.max(...perDay.map((week) => week.avg));
  for (const week of perDay) {
    const goal = sum(week.days, (day) => day.target ?? 0);
    const share = goal > 0 ? sum(week.days, (day) => day.made) / goal : null;
    lines.push(
      `${shareDot(share)} \`${br(week.start)}\` ${bar(top > 0 ? week.avg / top : 0)} *${num(week.avg, d)}*/dia · ${week.days.length}d${
        share == null ? '' : ` · ${pct(share)}`
      }${week.start === current ? ' ⏳' : ''}`,
    );
  }
  lines.push('', `_Média por dia de produção, em ${units.unit}._`);
  return lines.join('\n');
}

/** Each shift's production over a period, from the days that had more than one shift. */
export function composeShifts(name: string, from: string, to: string, facts: DayFacts[]) {
  const metric = facts[0]?.metric ?? 'pallets';
  const units = unitOf(metric);
  const d = units.decimals;
  const lines = frame(`👷 *${short(name)} · turnos · ${br(from)} a ${br(to)}*`);
  const byShift = new Map<string, { made: number; target: number; days: number; withTarget: number }>();
  for (const f of facts)
    for (const shift of f.perShift) {
      const row = byShift.get(shift.name) ?? { made: 0, target: 0, days: 0, withTarget: 0 };
      row.made += shift.made;
      row.days += 1;
      if (shift.target) {
        row.target += shift.target;
        row.withTarget += 1;
      }
      byShift.set(shift.name, row);
    }
  const overtime = sum(facts, (f) => f.overtime);
  if (byShift.size < 2) {
    lines.push('Esta linha trabalhou com *um turno só* no período, então não há turnos para comparar.');
    if (overtime > 0) lines.push('', `⏰ Hora extra somou *${num(overtime, d)} ${units.unit}*.`);
    lines.push('', '💬 _Peça "em que hora rende mais" para ver o dia por horário._');
    return lines.join('\n');
  }
  const rows = [...byShift.entries()].map(([shift, row]) => ({ shift, ...row, avg: row.made / row.days }));
  const top = Math.max(...rows.map((row) => row.avg));
  lines.push('*MÉDIA POR DIA*', '');
  for (const row of rows) {
    const share = row.target > 0 ? row.made / row.target : null;
    lines.push(`${shareDot(share)} *${row.shift}* ${bar(top > 0 ? row.avg / top : 0)} *${num(row.avg, d)}*${share == null ? '' : ` · ${pct(share)} da meta`}`);
    lines.push(`     ↳ ${num(row.made, d)} ${units.unit} em ${row.days} dia${row.days === 1 ? '' : 's'}`);
  }
  const best = [...rows].sort((a, b) => b.avg - a.avg)[0];
  const worst = [...rows].sort((a, b) => a.avg - b.avg)[0];
  if (best.avg > 0 && worst !== best)
    lines.push('', RULE, '', `💡 *${best.shift}* rende ${signedPct(best.avg / Math.max(worst.avg, 1e-9) - 1)} a mais que *${worst.shift}* por dia.`);
  if (overtime > 0) lines.push(`⏰ Hora extra somou *${num(overtime, d)} ${units.unit}* no período.`);
  return lines.join('\n');
}

/** The hours of the day: average made and time stopped per hour, over the days of a period. */
export function composeHours(name: string, from: string, to: string, facts: DayFacts[]) {
  const metric = facts[0]?.metric ?? 'pallets';
  const units = unitOf(metric);
  const d = units.decimals;
  const lines = frame(`🕐 *${short(name)} · por horário · ${br(from)} a ${br(to)}*`);
  const byHour = new Map<number, { made: number; stopped: number; days: number }>();
  for (const f of facts)
    for (const hour of f.hours) {
      const row = byHour.get(hour.hour) ?? { made: 0, stopped: 0, days: 0 };
      row.made += hour.made;
      row.stopped += hour.stopped;
      row.days += 1;
      byHour.set(hour.hour, row);
    }
  // Hours worked on fewer than half of the days are edges of a few long days, not the routine.
  const rows = [...byHour.entries()]
    .filter(([, row]) => row.days >= Math.max(1, facts.length / 2))
    .sort(([a], [b]) => a - b)
    .map(([hour, row]) => ({ hour, avg: row.made / row.days, stopped: row.stopped / row.days }));
  if (!rows.length) {
    lines.push('📭 Sem horas de produção suficientes no período.');
    return lines.join('\n');
  }
  const top = Math.max(...rows.map((row) => row.avg));
  const hh = (hour: number) => `${String(hour).padStart(2, '0')}h`;
  lines.push('*MÉDIA POR HORA*', '');
  for (const row of rows)
    lines.push(`\`${hh(row.hour)}\` ${bar(top > 0 ? row.avg / top : 0)} *${num(row.avg, d)}*${row.stopped >= 10 * 60 ? ` · ⛔ ${duration(row.stopped)}` : ''}`);
  const ranked = [...rows].sort((a, b) => b.avg - a.avg);
  const stoppedMost = [...rows].sort((a, b) => b.stopped - a.stopped)[0];
  lines.push('', RULE, '', '*DESTAQUES*', '');
  lines.push(`🏆 Rende mais: *${ranked.slice(0, 2).map((row) => hh(row.hour)).join(' e ')}*`);
  lines.push(`🔻 Rende menos: *${ranked.slice(-2).map((row) => hh(row.hour)).join(' e ')}*`);
  if (stoppedMost.stopped >= 5 * 60) lines.push(`⛔ Mais parada: *${hh(stoppedMost.hour)}* · ${duration(stoppedMost.stopped)} em média`);
  lines.push('', `_Média de ${facts.length} dias, em ${units.unit} por hora. ⛔ = tempo parado médio na hora._`);
  return lines.join('\n');
}

export interface RankingRow {
  name: string;
  metric: string;
  made: number;
  target: number;
  days: number;
  utilization: number | null;
  stoppedMinutes: number;
}

/** Every plant of the person over the same days, best share of the target first. */
export function composeRanking(from: string, to: string, rows: RankingRow[]) {
  const when = from === to ? `${weekday(from)} ${br(from)}` : `${br(from)} a ${br(to)}`;
  const lines = frame(`🏁 *Suas cerâmicas · ${when}*`);
  const produced = rows.filter((row) => row.made > 0);
  if (!produced.length) {
    lines.push('📭 Nenhuma produção registrada no período.');
    return lines.join('\n');
  }
  const share = (row: RankingRow) => (row.target > 0 ? row.made / row.target : null);
  const ranked = [...produced].sort((a, b) => (share(b) ?? -1) - (share(a) ?? -1) || b.made - a.made);
  const medals = ['🥇', '🥈', '🥉'];
  lines.push('*RANKING · % DA META*', '');
  ranked.forEach((row, index) => {
    const units = unitOf(row.metric);
    const s = share(row);
    lines.push(`${medals[index] ?? `${index + 1}.`} *${short(row.name)}* ${s == null ? '· sem meta' : `${bar(s)} *${pct(s)}*`}`);
    lines.push(
      `     ↳ ${num(row.made, units.decimals)} ${units.unit}${row.utilization != null ? ` · aprov. ${row.utilization}%` : ''} · ⛔ ${duration((row.stoppedMinutes * 60) / Math.max(row.days, 1))}/dia`,
    );
  });
  const idle = rows.filter((row) => row.made <= 0);
  if (idle.length) lines.push('', `⚪ Sem produção: ${idle.map((row) => short(row.name)).join(', ')}`);
  const hit = ranked.filter((row) => (share(row) ?? 0) >= 1).length;
  const withTarget = ranked.filter((row) => share(row) != null).length;
  if (withTarget) lines.push('', RULE, '', `🎯 *${hit} de ${withTarget}* bateram a meta.`);
  const worst = ranked.filter((row) => share(row) != null).at(-1);
  if (worst && (share(worst) ?? 1) < 1)
    lines.push(`💬 _Peça "por que a ${short(worst.name)} rendeu menos" para entender a última._`);
  return lines.join('\n');
}

export interface StatusRow {
  name: string;
  metric: string;
  state: string;
  since: string | null;
  made: number;
  target: number | null;
  projected: number | null;
  running: boolean;
}

const STATE_DOT: Record<string, string> = { producing: '🟢', idle: '🟠', manual: '🔴', offline: '⚪', unknown: '⚪' };
const STATE_NOW: Record<string, string> = {
  producing: 'produzindo',
  idle: 'ociosa',
  manual: 'parada em manual',
  offline: 'sem comunicação',
  unknown: 'sem leitura',
};

/** Every plant right now: state, the day so far and whether it reaches the target. */
export function composeStatus(clock: string, rows: StatusRow[]) {
  const lines = frame(`📍 *Suas cerâmicas agora · ${clock}*`);
  const count = (state: string) => rows.filter((row) => row.state === state).length;
  const parts = [
    count('producing') && `🟢 ${count('producing')} produzindo`,
    count('idle') + count('manual') && `🔴 ${count('idle') + count('manual')} parada${count('idle') + count('manual') === 1 ? '' : 's'}`,
    count('offline') + count('unknown') && `⚪ ${count('offline') + count('unknown')} sem comunicação`,
  ].filter(Boolean);
  lines.push(parts.join(' · '), '', RULE, '');
  const order = ['manual', 'idle', 'offline', 'unknown', 'producing'];
  for (const row of [...rows].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))) {
    const units = unitOf(row.metric);
    const d = units.decimals;
    // A plant silent since another day shows the day too, or "desde 16:26" reads as today.
    const local = row.since ? new Date(new Date(row.since).getTime() - 3 * 3600_000).toISOString() : '';
    const sameDay = local.slice(0, 10) === new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
    const since = local ? ` desde ${sameDay ? '' : `${local.slice(8, 10)}/${local.slice(5, 7)} `}${local.slice(11, 16)}` : '';
    lines.push(`${STATE_DOT[row.state] ?? '⚪'} *${short(row.name)}* · ${STATE_NOW[row.state] ?? 'sem leitura'}${row.state === 'producing' ? '' : since}`);
    const share = row.target ? row.made / row.target : null;
    let detail = `     ↳ ${num(row.made, d)} ${units.unit} hoje${share == null ? '' : ` · ${pct(share)} da meta`}`;
    if (row.running && row.target && row.projected != null && row.state !== 'offline')
      detail += row.projected >= row.target ? ' · ✅ bate' : ' · ❌ não bate no ritmo';
    lines.push(detail);
  }
  lines.push('', '💬 _Peça "agora da <cerâmica>" para ver uma em detalhe._');
  return lines.join('\n');
}


