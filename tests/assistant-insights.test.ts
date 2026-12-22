import { describe, expect, it } from 'vitest';
import {
  composeHours,
  composeLosses,
  composeMonth,
  composeRanking,
  composeShifts,
  composeStatus,
  composeTrend,
  composeWhy,
  lastDayOfMonth,
} from '../apps/api/src/assistant-insights.js';
import type { DayFacts } from '../apps/api/src/daily-report.js';

/** The analytic answers of the WhatsApp assistant: month, losses, why, trend, shifts, hours, ranking, status. */
const day = (overrides: Partial<DayFacts> = {}): DayFacts =>
  ({
    name: 'Cerâmica Campo Forte',
    dashboardId: 'abc',
    date: '2026-12-14',
    shifts: 'turno 06:00–17:30',
    firstHour: 6,
    lastHour: 17,
    metric: 'pallets',
    made: 180,
    milheiros: 30,
    pallets: 180,
    tons: 110,
    target: 200,
    perShift: [
      { name: 'Manhã', span: '06:00–12:00', made: 100, target: 100 },
      { name: 'Tarde', span: '12:00–17:30', made: 80, target: 100 },
    ],
    overtime: 0,
    utilization: 0.7,
    pacePerHour: 15,
    stoppedSeconds: 3 * 3600,
    stops: 8,
    microStops: 12,
    longestStop: { seconds: 40 * 60, at: '14:10' },
    hours: [
      { hour: 7, made: 20, stopped: 0 },
      { hour: 14, made: 5, stopped: 2400 },
    ],
    previous: null,
    week: [],
    average: { made: 200, pacePerHour: 16, utilization: 0.75, stoppedSeconds: 2 * 3600 },
    reasons: { idle: 1.5 * 3600, manual: 3600, offline: 1800 },
    curve: [],
    timelineStart: null,
    timeline: [],
    topStops: [],
    stopList: [{ at: '14:10', seconds: 40 * 60, state: 'idle', open: false }],
    ...overrides,
  }) as DayFacts;

const figures = (date: string, made: number, target = 200) => ({
  date,
  made,
  target,
  utilization: 70,
  stoppedMinutes: 120,
  pacePerHour: 15,
});

describe('respostas analíticas do assistente', () => {
  it('knows the last day of a month', () => {
    expect(lastDayOfMonth('2026-02')).toBe('2026-02-28');
    expect(lastDayOfMonth('2026-12')).toBe('2026-12-31');
  });

  it('projects the month and says what is still needed', () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => figures(d, 180));
    const text = composeMonth('Cerâmica Campo Forte', 'pallets', '2026-12', days, '2026-12-04');
    expect(text).toContain('Campo Forte');
    expect(text).toMatch(/540/);
  });

  it('adds up the stops of a period and names the longest', () => {
    const text = composeLosses('Cerâmica Campo Forte', '2026-12-14', '2026-12-15', [day(), day({ date: '2026-12-15' })]);
    expect(text).toContain('6h');
    expect(text).toContain('14:10');
    const mixed = composeLosses('Cerâmica Campo Forte', '2026-12-17', '2026-12-17', [
      day({ stopList: [{ at: '11:35', seconds: 6 * 3600, state: 'idle', open: false, mix: [{ state: 'offline', seconds: 2 * 3600 + 9 * 60 }] }] }),
    ]);
    expect(mixed).toContain('↳ ⚪ 2h09 sem comunicação');
  });

  it('explains a day below the average by its stops and pace', () => {
    const text = composeWhy(day());
    expect(text).toMatch(/parad/i);
    expect(text).toMatch(/ritmo/i);
  });

  it('reads the trend week by week', () => {
    const days = [];
    for (let i = 1; i <= 21; i++) days.push(figures(`2026-11-${String(i + 2).padStart(2, '0')}`, 100 + i * 5));
    const text = composeTrend('Cerâmica Campo Forte', 'pallets', days, '2026-11-25');
    expect(text).toMatch(/subindo|melhor|alta/i);
  });

  it('compares the shifts over a period', () => {
    const text = composeShifts('Cerâmica Campo Forte', '2026-12-14', '2026-12-15', [day(), day({ date: '2026-12-15' })]);
    expect(text).toContain('Manhã');
    expect(text).toContain('Tarde');
  });

  it('finds the best and the most stopped hour', () => {
    const text = composeHours('Cerâmica Campo Forte', '2026-12-14', '2026-12-15', [day(), day({ date: '2026-12-15' })]);
    expect(text).toContain('07');
    expect(text).toContain('14');
  });

  it('ranks the plants by the share of the target', () => {
    const text = composeRanking('2026-12-14', '2026-12-14', [
      { name: 'Cerâmica A', metric: 'pallets', made: 150, target: 200, days: 1, utilization: 60, stoppedMinutes: 200 },
      { name: 'Cerâmica B', metric: 'pallets', made: 210, target: 200, days: 1, utilization: 80, stoppedMinutes: 60 },
    ]);
    expect(text.split('\n').find((line) => line.includes('🥇'))).toContain('B');
  });

  it('lists the stopped plants first in the status', () => {
    // An hour ago, in plant time (UTC−3): shown as a bare clock; a day back shows the date too.
    const hourAgo = new Date(Date.now() - 3600_000);
    const clock = new Date(hourAgo.getTime() - 3 * 3600_000).toISOString().slice(11, 16);
    const text = composeStatus('10:30', [
      { name: 'Cerâmica A', metric: 'pallets', state: 'producing', since: null, made: 50, target: 200, projected: 210, running: true },
      { name: 'Cerâmica B', metric: 'pallets', state: 'manual', since: hourAgo.toISOString(), made: 20, target: 200, projected: 90, running: true },
    ]);
    expect(text.indexOf('*B*')).toBeLessThan(text.indexOf('*A*'));
    if (new Date(hourAgo.getTime() - 3 * 3600_000).getUTCDate() === new Date(Date.now() - 3 * 3600_000).getUTCDate())
      expect(text).toContain(`desde ${clock}`);
    expect(
      composeStatus('10:30', [
        { name: 'Cerâmica C', metric: 'pallets', state: 'offline', since: '2026-01-05T19:26:00.000Z', made: 0, target: 200, projected: 0, running: true },
      ]),
    ).toContain('desde 05/01 16:26');
    expect(text).toContain('✅ bate');
    expect(text).toContain('❌ não bate');
  });
});
