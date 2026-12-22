import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '@iiot/database';
import {
  addDays,
  attribute,
  BUCKET_SECONDS,
  counterStep,
  type BucketDelta,
  type RejectedStep,
  type Runtime,
  type TrackerConfig,
  DEFAULT_SHIFTS,
  env,
  expandShifts,
  MIN_CLOSE_AFTER_MINUTES,
  plantDate,
  plantInstant,
  productiveSecondsIn,
  productiveWindows,
  validateShifts,
  type ShiftDefinition,
  type ShiftOccurrence,
  type TimeWindow,
} from '@iiot/shared';
import type { createAccessControl } from './auth.js';
import {
  utilizationFormulaError,
  utilizationFormulaText,
  utilizationFrom,
} from '../../web/components/utilizationFormula.js';
import { recordAudit } from './audit.js';
import { MERGE_GAP_MS, MINIMUM_SECONDS, mergeStops, mixOf, type StopMix } from './stop-consolidation.js';
import { loadAdherence } from './shift-adherence.js';
import {
  chartSpanOf,
  effectiveShifts,
  extensionMinutesOf,
  type EffectiveOccurrence,
} from './effective-shifts.js';

// Production by shift (migration 018): the plant's shift calendar, the device's production
// configuration, the live shift board and the shift history. Everything reads the 5-minute
// production buckets the ingestor maintains; closed shifts are written once to shift_reports.

type Access = ReturnType<typeof createAccessControl>;
type Metric = 'milheiros' | 'tons' | 'blocks' | 'pallets';
type Health = 'achieved' | 'on_track' | 'at_risk' | 'off_track' | 'missed';
const uuid = z.uuid();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5][05]$/, 'Use HH:MM em múltiplos de 5 minutos');
const BUCKET_MS = BUCKET_SECONDS * 1000;
const RATE_WINDOW_SECONDS = 3600;

interface ProductionConfig {
  site_id: string;
  blocks_tag_id: string | null;
  pallets_tag_id: string | null;
  tons_total_tag_id: string | null;
  auto_tag_id: string | null;
  idle_seconds: number | null;
  weight_per_unit_kg: number | null;
  weight_tag_id: string | null;
  target_metric: Metric | null;
  target_per_shift: number | null;
  closing_minutes: number | null;
  target_tag_id: string | null;
}

/**
 * How the machine's utilization is counted, per equipment: the default producing ÷ (producing +
 * idle), or a formula the plant writes over the period's state times (migration 039), read with
 * the same engine as the cards' formulas. Migration 038's 'stopped' reads as producing ÷
 * (producing + idle + manual). Production applies migrations by hand, so a missing column reads
 * as the default.
 */
async function utilizationFormulas(db: Database, tenantId: string, deviceIds: string[]) {
  const formulas = new Map<string, string>();
  if (!deviceIds.length) return formulas;
  const read = async (column: string) =>
    (
      await db.query<{ device_id: string; basis: string | null; formula: unknown }>(
        `SELECT device_id,utilization_basis basis,${column} formula FROM production_settings
         WHERE tenant_id=$1 AND device_id=ANY($2::uuid[])`,
        [tenantId, deviceIds],
      )
    ).rows;
  let rows: Awaited<ReturnType<typeof read>> = [];
  try {
    rows = await read('utilization_formula');
  } catch {
    try {
      rows = await read('NULL::jsonb');
    } catch {
      // Neither column there yet: every machine keeps the default.
    }
  }
  for (const row of rows) {
    const text =
      utilizationFormulaText(row.formula) ??
      (row.basis === 'stopped'
        ? utilizationFormulaText({
            numerator: ['producing'],
            denominator: ['producing', 'idle', 'manual'],
          })
        : null);
    if (text) formulas.set(row.device_id, text);
  }
  return formulas;
}

/** Final minutes of a shift in which a stop that lasts to the end counts as "Encerrado". */
function closingSecondsOf(config: { closing_minutes: number | null }) {
  return (config.closing_minutes ?? 30) * 60;
}

/**
 * Target of one shift at a moment: the HMI variable's latest reading (it follows the product
 * being made), or the fixed target when the variable is not set or has not been read.
 */
async function targetFor(
  db: Pick<Database, 'query'>,
  tenantId: string,
  deviceId: string,
  config: Pick<ProductionConfig, 'target_metric' | 'target_per_shift' | 'target_tag_id'>,
  at: Date,
) {
  if (!config.target_metric) return null;
  if (config.target_tag_id) {
    const reading = await db.query<{ value: number | null }>(
      `SELECT value_number value FROM telemetry_samples
       WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND value_number IS NOT NULL
         AND received_at<=$4 AND received_at>$5
       ORDER BY received_at DESC LIMIT 1`,
      [tenantId, deviceId, config.target_tag_id, at, new Date(at.getTime() - 7 * DAY_MS)],
    );
    const value = Number(reading.rows[0]?.value);
    if (reading.rows[0] && Number.isFinite(value) && value > 0)
      return { value, source: 'hmi' as const };
  }
  return config.target_per_shift
    ? { value: Number(config.target_per_shift), source: 'fixed' as const }
    : null;
}

/** Targets of the automatic rows about to be rewritten: a recount keeps each shift's target. */
async function keptTargets(
  db: Pick<Database, 'query'>,
  tenantId: string,
  deviceId: string,
  fromDate: string,
  toDate: string | null = null,
) {
  const rows = await db.query<{
    planned_start: Date | string;
    target_metric: string | null;
    target_value: number | null;
  }>(
    `SELECT planned_start,target_metric,target_value FROM shift_reports
     WHERE tenant_id=$1 AND device_id=$2 AND source='auto' AND kind='shift'
       AND production_date>=$3 AND ($4::date IS NULL OR production_date<=$4)`,
    [tenantId, deviceId, fromDate, toDate],
  );
  return new Map(
    rows.rows.map((row) => [
      new Date(row.planned_start).getTime(),
      {
        metric: row.target_metric,
        value: row.target_value == null ? null : Number(row.target_value),
      },
    ]),
  );
}
interface BucketRow {
  bucket: Date | string;
  product_code: string;
  pieces: number;
  pallets: number;
  tons: number;
  producing_s: number;
  idle_s: number;
  manual_s: number;
}
interface Totals {
  pieces: number;
  pallets: number;
  tons: number;
}
export interface Summary extends Totals {
  producing: number;
  idle: number;
  manual: number;
  offline: number;
  /** In automatic but before the first production of the window (warm-up, first load). */
  waiting: number;
  /** In automatic after the last production, when it stopped within the final minutes. */
  closing: number;
  elapsedProductive: number;
  /** Producing seconds inside a scheduled pause: the plant worked through it. */
  producingInPause: number;
  products: Array<Totals & { product_code: string }>;
}

/**
 * Start of the first 5-minute bucket of the window in which the machine produced. Idle time
 * before it is "waiting for the start", not idleness: the shift only really begins once pieces
 * go through the machine.
 */
function firstProducingAt(buckets: BucketRow[], span: TimeWindow) {
  let first: number | null = null;
  for (const row of buckets) {
    const at = new Date(row.bucket).getTime();
    if (at < span.start.getTime() || at >= span.end.getTime()) continue;
    if (Number(row.producing_s) > 0 && (first == null || at < first)) first = at;
  }
  return first;
}

/**
 * Where "Encerrado" begins: right after the last bucket with production, provided that bucket
 * ends within the final `closingSeconds` of the window. Null when the rule does not apply.
 */
function closingFromAt(buckets: BucketRow[], span: TimeWindow, closingSeconds: number) {
  if (closingSeconds <= 0) return null;
  let last: number | null = null;
  for (const row of buckets) {
    const at = new Date(row.bucket).getTime();
    if (at < span.start.getTime() || at >= span.end.getTime()) continue;
    if (Number(row.producing_s) > 0 && (last == null || at > last)) last = at;
  }
  if (last == null) return null;
  const from = last + BUCKET_MS;
  return span.end.getTime() - from <= closingSeconds * 1000 ? from : null;
}

export async function loadConfig(db: Database, tenantId: string, deviceId: string) {
  const result = await db.query<ProductionConfig>(
    `SELECT d.site_id,ps.blocks_tag_id,ps.pallets_tag_id,ps.tons_total_tag_id,ps.auto_tag_id,
       ps.idle_seconds,ps.weight_per_unit_kg,ps.weight_tag_id,ps.target_metric,ps.target_per_shift,
       ps.closing_minutes,ps.target_tag_id
     FROM devices d LEFT JOIN production_settings ps ON ps.device_id=d.id AND ps.tenant_id=d.tenant_id
     WHERE d.tenant_id=$1 AND d.id=$2 AND d.archived_at IS NULL`,
    [tenantId, deviceId],
  );
  return result.rows[0] ?? null;
}

/**
 * Minutes either way within which the real start, pauses and end are on time (migration 050):
 * shown, not counted. Read through to_jsonb, so a base without the column reads 0.
 */
export async function adherenceToleranceOf(db: Database, tenantId: string, deviceId: string) {
  const row = (
    await db.query<{ tolerance: string | null }>(
      `SELECT to_jsonb(ps)->>'adherence_tolerance_minutes' tolerance FROM production_settings ps
       WHERE tenant_id=$1 AND device_id=$2`,
      [tenantId, deviceId],
    )
  ).rows[0];
  return Number(row?.tolerance ?? 0) || 0;
}

/** The shift occurrences that can belong to one production day (it may start the day before). */
export async function loadShiftsFor(db: Database, tenantId: string, siteId: string, date: string) {
  const { shifts } = await loadShifts(db, tenantId, siteId);
  return expandShifts(shifts, addDays(date, -1), date);
}

/**
 * The shifts of a range of production days as the line worked them (effective-shifts.ts): the
 * registered ones stretched to the production around them, plus the extra shifts of production
 * no shift took in. Every board, report and stop count reads its shifts from here.
 */
export async function workedShifts(
  db: Database,
  tenantId: string,
  siteId: string,
  deviceId: string,
  shifts: ShiftDefinition[],
  from: string,
  to: string,
  now: Date,
) {
  const today = plantDate(now);
  return effectiveShifts(db, {
    tenantId,
    siteId,
    deviceId,
    occurrences: expandShifts(shifts, from, to),
    dates: { from, to: to < today ? to : today },
    now,
  });
}
const registeredOf = (item: ShiftOccurrence) =>
  'planned' in item ? (item as EffectiveOccurrence).planned : { start: item.start, end: item.end };
const isExtra = (item: ShiftOccurrence) => 'extra' in item && (item as EffectiveOccurrence).extra;
/**
 * When a worked shift's report is written: its own wait after the end (the later of the worked
 * and the registered end), or the site's stretch limit when the shift has none (extra shifts,
 * bases before 057).
 */
const closesAt = (item: ShiftOccurrence, reachMs: number) =>
  Math.max(item.end.getTime(), registeredOf(item).end.getTime()) +
  (item.closeAfterMinutes != null ? item.closeAfterMinutes * 60_000 : reachMs);

export async function loadShifts(db: Database, tenantId: string, siteId: string) {
  const result = await db.query<{
    id: string;
    name: string;
    weekdays: number[];
    start_time: string;
    end_time: string;
    breaks: Array<{ start: string; end: string }>;
    close_after: string | null;
  }>(
    // close_after_minutes read through to_jsonb: a base without migration 057 reads null.
    `SELECT s.id,s.name,s.weekdays,s.start_time,s.end_time,s.breaks,
       to_jsonb(s)->>'close_after_minutes' close_after FROM site_shifts s
     WHERE s.tenant_id=$1 AND s.site_id=$2 ORDER BY s.sort_order,s.start_time,s.name`,
    [tenantId, siteId],
  );
  const shifts: ShiftDefinition[] = result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    weekdays: row.weekdays.map(Number),
    start: row.start_time,
    end: row.end_time,
    breaks: Array.isArray(row.breaks) ? row.breaks : [],
    ...(row.close_after != null && Number.isFinite(Number(row.close_after))
      ? { closeAfterMinutes: Math.max(MIN_CLOSE_AFTER_MINUTES, Number(row.close_after)) }
      : {}),
  }));
  return shifts.length ? { shifts, isDefault: false } : { shifts: DEFAULT_SHIFTS, isDefault: true };
}

async function loadBuckets(db: Database, tenantId: string, deviceId: string, from: Date, to: Date) {
  return (
    await db.query<BucketRow>(
      `SELECT bucket,product_code,pieces,pallets,tons,producing_s,idle_s,manual_s
       FROM production_buckets WHERE tenant_id=$1 AND device_id=$2 AND bucket>=$3 AND bucket<$4
       ORDER BY bucket`,
      [tenantId, deviceId, from, to],
    )
  ).rows;
}

/**
 * Production counts over the whole span (a piece made during a pause still counts for the
 * shift); state time only inside the productive windows, so pauses never spoil availability.
 */
function producingInPauseBetween(
  buckets: BucketRow[],
  windows: TimeWindow[],
  from: Date,
  to: Date,
) {
  let seconds = 0;
  for (const row of buckets) {
    const start = new Date(row.bucket);
    const end = new Date(start.getTime() + BUCKET_MS);
    const overlap =
      Math.min(end.getTime(), to.getTime()) - Math.max(start.getTime(), from.getTime());
    if (overlap <= 0) continue;
    const paused = Math.max(0, 1 - productiveSecondsIn(windows, start, end) / BUCKET_SECONDS);
    seconds += Number(row.producing_s) * paused * (overlap / BUCKET_MS);
  }
  return seconds;
}

export function summarize(
  buckets: BucketRow[],
  span: TimeWindow,
  windows: TimeWindow[],
  until: Date,
  closingSeconds = 0,
): Summary {
  const summary: Summary = {
    pieces: 0,
    pallets: 0,
    tons: 0,
    producing: 0,
    idle: 0,
    manual: 0,
    offline: 0,
    waiting: 0,
    closing: 0,
    elapsedProductive: 0,
    producingInPause: 0,
    products: [],
  };
  const products = new Map<string, Totals>();
  const started = firstProducingAt(buckets, span);
  const closingFrom = closingFromAt(buckets, span, closingSeconds);
  for (const row of buckets) {
    const start = new Date(row.bucket);
    if (start < span.start || start >= span.end) continue;
    const end = new Date(start.getTime() + BUCKET_MS);
    summary.pieces += Number(row.pieces);
    summary.pallets += Number(row.pallets);
    summary.tons += Number(row.tons);
    const product = products.get(row.product_code) ?? { pieces: 0, pallets: 0, tons: 0 };
    product.pieces += Number(row.pieces);
    product.pallets += Number(row.pallets);
    product.tons += Number(row.tons);
    products.set(row.product_code, product);
    const weight = productiveSecondsIn(windows, start, end) / BUCKET_SECONDS;
    // A pause the plant decided not to take is production, not a pause: the machine running
    // during it counts as producing. Time stopped during a pause stays out, so a pause that
    // does happen never hurts the machine's utilization.
    const paused = Math.max(0, 1 - weight);
    const producingInPause = Number(row.producing_s) * paused;
    summary.producingInPause += producingInPause;
    summary.producing += Number(row.producing_s) * weight + producingInPause;
    if (started == null || start.getTime() < started)
      summary.waiting += Number(row.idle_s) * weight;
    else if (closingFrom != null && start.getTime() >= closingFrom)
      summary.closing += Number(row.idle_s) * weight;
    else summary.idle += Number(row.idle_s) * weight;
    summary.manual += Number(row.manual_s) * weight;
  }
  const end = new Date(Math.min(span.end.getTime(), until.getTime()));
  summary.elapsedProductive =
    productiveSecondsIn(windows, span.start, end) + summary.producingInPause;
  summary.offline = Math.max(
    0,
    summary.elapsedProductive -
      summary.producing -
      summary.idle -
      summary.manual -
      summary.waiting -
      summary.closing,
  );
  summary.products = [...products.entries()]
    .map(([product_code, totals]) => ({ product_code, ...totals }))
    .sort((a, b) => b.pieces - a.pieces || b.pallets - a.pallets);
  return summary;
}

export function metricValue(totals: Totals, metric: Metric) {
  if (metric === 'milheiros') return totals.pieces / 1000;
  if (metric === 'tons') return totals.tons;
  if (metric === 'blocks') return totals.pieces;
  return totals.pallets;
}

function spanOf(occurrences: ShiftOccurrence[]) {
  return {
    start: new Date(Math.min(...occurrences.map((item) => item.start.getTime()))),
    end: new Date(Math.max(...occurrences.map((item) => item.end.getTime()))),
  };
}

/**
 * Pallet pace of a window: when the pallet counter last moved, the time between the last two
 * pallets, and the average producing time per pallet (stops excluded). Read from the stored
 * counter itself, so it is exact to the message rather than to the 5-minute bucket.
 */
async function palletTiming(
  db: Database,
  tenantId: string,
  deviceId: string,
  tagId: string,
  from: Date,
  to: Date,
  summary: Summary,
) {
  const rows = await db.query<{ at: Date | string; value: number | null }>(
    `(SELECT received_at at,value_number value FROM telemetry_samples
      WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at<$4
      ORDER BY received_at DESC LIMIT 1)
     UNION ALL
     (SELECT received_at,value_number FROM telemetry_samples
      WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at>=$4 AND received_at<$5
      ORDER BY received_at)`,
    [tenantId, deviceId, tagId, from, to],
  );
  const ordered = rows.rows
    .map((row) => ({
      at: new Date(row.at).getTime(),
      value: row.value == null ? null : Number(row.value),
    }))
    .sort((a, b) => a.at - b.at);
  let reading: number | null = null;
  const increments: number[] = [];
  for (const row of ordered) {
    const step = counterStep(reading, row.value);
    if (step.delta > 0 && row.at >= from.getTime()) increments.push(row.at);
    reading = step.reading;
  }
  const last = increments.at(-1) ?? null;
  const previous = increments.at(-2) ?? null;
  return {
    lastSeconds: last != null && previous != null ? (last - previous) / 1000 : null,
    lastAt: last == null ? null : new Date(last).toISOString(),
    averageSeconds: summary.pallets > 0 ? summary.producing / summary.pallets : null,
    count: summary.pallets,
  };
}

/**
 * Hourly average of the variables a calculated field reads. The rollups already hold the sum
 * and the count per hour, so this is one cheap query however long the shift is.
 */
async function hourlyVariables(
  db: Database,
  tenantId: string,
  deviceId: string,
  keys: string | undefined,
  from: Date,
  to: Date,
): Promise<Record<string, Array<{ hour: string; value: number }>>> {
  const wanted = (keys ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => /^[A-Za-z_][A-Za-z0-9_.]{0,63}$/.test(key))
    .slice(0, 8);
  if (!wanted.length) return {};
  const rows = await db.query<{ key: string; hour_at: Date | string; value: string | number }>(
    `SELECT t.key,date_trunc('hour',r.bucket) AS hour_at,
       sum(r.value_sum)/nullif(sum(r.sample_count),0) value
     FROM telemetry_hourly_rollups r JOIN tags t ON t.id=r.tag_id
     WHERE r.tenant_id=$1 AND r.device_id=$2 AND t.key=ANY($3::text[])
       AND r.bucket>=$4 AND r.bucket<$5
     GROUP BY t.key,date_trunc('hour',r.bucket)
     ORDER BY t.key,date_trunc('hour',r.bucket)`,
    [tenantId, deviceId, wanted, from, to],
  );
  const series: Record<string, Array<{ hour: string; value: number }>> = {};
  for (const row of rows.rows) {
    if (row.value == null) continue;
    (series[row.key] ??= []).push({
      hour: new Date(row.hour_at).toISOString(),
      value: Number(row.value),
    });
  }
  return series;
}

/** Each pallet of a window: when the counter moved and the time since the pallet before it. */
async function palletEvents(
  db: Database,
  tenantId: string,
  deviceId: string,
  tagId: string,
  from: Date,
  to: Date,
) {
  const rows = await db.query<{ at: Date | string; value: number | null; product: string | null }>(
    `(SELECT received_at at,value_number value,product_code product FROM telemetry_samples
      WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at<$4
      ORDER BY received_at DESC LIMIT 1)
     UNION ALL
     (SELECT received_at,value_number,product_code FROM telemetry_samples
      WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at>=$4 AND received_at<$5
      ORDER BY received_at)`,
    [tenantId, deviceId, tagId, from, to],
  );
  const ordered = rows.rows
    .map((row) => ({
      at: new Date(row.at).getTime(),
      value: row.value == null ? null : Number(row.value),
      product: row.product,
    }))
    .sort((a, b) => a.at - b.at);
  let reading: number | null = null;
  let previousAt: number | null = null;
  const events: { at: string; seconds: number | null; pallets: number; product: string | null }[] =
    [];
  for (const row of ordered) {
    const step = counterStep(reading, row.value);
    reading = step.reading;
    if (step.delta <= 0) continue;
    if (row.at < from.getTime()) {
      previousAt = row.at;
      continue;
    }
    events.push({
      at: new Date(row.at).toISOString(),
      seconds: previousAt == null ? null : (row.at - previousAt) / 1000,
      pallets: step.delta,
      product: row.product,
    });
    previousAt = row.at;
  }
  return events;
}

/** Live numbers of one window (a shift, or all the shifts of a day). */
async function buildBoard(
  db: Database,
  tenantId: string,
  deviceId: string,
  config: ProductionConfig,
  occurrences: ShiftOccurrence[],
  fallbackSpan: TimeWindow,
  now: Date,
  /** The whole calendar day, on the day view: everything made in it counts. */
  spanOverride?: TimeWindow,
) {
  const span = spanOverride ?? (occurrences.length ? spanOf(occurrences) : fallbackSpan);
  const windows = occurrences.flatMap(productiveWindows);
  const planned = occurrences.reduce((total, item) => total + item.plannedSeconds, 0);
  // The target belongs to the registered shifts, spread over their registered hours: a shift
  // that ran late made more time, not more target, and an extra shift has none.
  const registered = occurrences.filter((item) => !isExtra(item));
  const registeredWindows = registered.flatMap((item) =>
    productiveWindows({ ...item, ...registeredOf(item) }),
  );
  const registeredPlanned = registered.reduce((total, item) => total + item.plannedSeconds, 0);
  const until = new Date(Math.min(span.end.getTime(), now.getTime()));
  const buckets = await loadBuckets(
    db,
    tenantId,
    deviceId,
    new Date(Math.floor(span.start.getTime() / BUCKET_MS) * BUCKET_MS),
    new Date(until.getTime() + BUCKET_MS),
  );
  const closingSeconds = closingSecondsOf(config);
  // On the day view the totals are the calendar day's; the states are read over the shifts as
  // worked, so the waiting and closing rules see the shifts' own edges, as on the shift view.
  const stateSpan = spanOverride && occurrences.length ? spanOf(occurrences) : span;
  const states = summarize(buckets, stateSpan, windows, now, closingSeconds);
  const dayTotals = stateSpan === span ? states : summarize(buckets, span, windows, now, closingSeconds);
  const summary = {
    ...states,
    pieces: dayTotals.pieces,
    pallets: dayTotals.pallets,
    tons: dayTotals.tons,
    products: dayTotals.products,
  };
  const pallets = config.pallets_tag_id
    ? await palletTiming(db, tenantId, deviceId, config.pallets_tag_id, span.start, until, summary)
    : null;
  // Scheduled pauses elapsed so far, shown next to the machine states.
  const pauseSeconds = occurrences.reduce(
    (total, item) =>
      total +
      item.breaks.reduce(
        (sum, pause) =>
          sum +
          Math.max(0, Math.min(pause.end.getTime(), until.getTime()) - pause.start.getTime()) /
            1000,
        0,
      ),
    0,
  );
  const pauseWorked = Math.max(0, pauseSeconds - summary.producingInPause);
  const metric: Metric = config.target_metric ?? (config.blocks_tag_id ? 'milheiros' : 'pallets');
  const perShift = await targetFor(db, tenantId, deviceId, config, until);
  const utilizationFormula =
    (await utilizationFormulas(db, tenantId, [deviceId])).get(deviceId) ?? null;
  const targetValue = perShift ? perShift.value * registered.length : null;

  // Cumulative curve by bucket end: planned (target spread over productive time), actual and,
  // after now, the projection at the pace of the last productive hour.
  const byBucket = new Map<number, Totals>();
  for (const row of buckets) {
    const at = new Date(row.bucket).getTime();
    if (at < span.start.getTime() || at >= span.end.getTime()) continue;
    const totals = byBucket.get(at) ?? { pieces: 0, pallets: 0, tons: 0 };
    totals.pieces += Number(row.pieces);
    totals.pallets += Number(row.pallets);
    totals.tons += Number(row.tons);
    byBucket.set(at, totals);
  }
  const actual = metricValue(summary, metric);
  const rateFrom = new Date(now.getTime() - RATE_WINDOW_SECONDS * 1000);
  const rateSeconds =
    productiveSecondsIn(windows, rateFrom, until) +
    producingInPauseBetween(buckets, windows, rateFrom, until);
  let recent = 0;
  for (const [at, totals] of byBucket)
    if (at + BUCKET_MS > rateFrom.getTime() && at < until.getTime())
      recent += metricValue(totals, metric);
  // Under 10 productive minutes of recent history the shift average is steadier.
  const ratePerSecond =
    rateSeconds >= 600
      ? recent / rateSeconds
      : summary.elapsedProductive > 0
        ? actual / summary.elapsedProductive
        : 0;
  const remaining = productiveSecondsIn(windows, until, span.end);
  const projected = actual + ratePerSecond * remaining;

  const curve: Array<{
    t: string;
    planned: number | null;
    actual: number | null;
    projected: number | null;
  }> = [];
  // The day's chart draws the hours worked (chartSpanOf), not a machine switched off at night;
  // what was made before its first point is carried in, so the curve still ends at the total.
  const chart = spanOverride && occurrences.length ? chartSpanOf(occurrences, span) : span;
  const firstBucket = Math.floor(chart.start.getTime() / BUCKET_MS) * BUCKET_MS;
  let cumulative = 0;
  for (const [at, totals] of byBucket) if (at < firstBucket) cumulative += metricValue(totals, metric);
  for (let at = firstBucket; at <= chart.end.getTime(); at += BUCKET_MS) {
    const pointTime = new Date(Math.max(at, chart.start.getTime()));
    const beforeNow = at <= now.getTime();
    if (at > firstBucket)
      cumulative += metricValue(
        byBucket.get(at - BUCKET_MS) ?? { pieces: 0, pallets: 0, tons: 0 },
        metric,
      );
    curve.push({
      t: pointTime.toISOString(),
      planned:
        targetValue && registeredPlanned > 0
          ? (targetValue * productiveSecondsIn(registeredWindows, span.start, pointTime)) /
            registeredPlanned
          : null,
      actual: beforeNow ? cumulative : null,
      projected:
        at >= until.getTime() - BUCKET_MS && at <= chart.end.getTime()
          ? actual +
            ratePerSecond *
              productiveSecondsIn(windows, until, new Date(Math.max(at, until.getTime())))
          : null,
    });
  }
  // The last actual point is "now", not the start of the running bucket.
  const lastActual = [...curve].reverse().find((point) => point.actual != null);
  if (lastActual) lastActual.actual = actual;

  // Timeline: the dominant state of each bucket; pauses and time outside shifts marked apart.
  const statesByBucket = new Map<number, { producing: number; idle: number; manual: number }>();
  for (const row of buckets) {
    const at = new Date(row.bucket).getTime();
    const current = statesByBucket.get(at) ?? { producing: 0, idle: 0, manual: 0 };
    current.producing += Number(row.producing_s);
    current.idle += Number(row.idle_s);
    current.manual += Number(row.manual_s);
    statesByBucket.set(at, current);
  }
  const timeline: Array<{
    t: string;
    state: string;
    /** Seconds of each state inside the block, so a two-minute stop still shows. */
    mix?: Record<string, number>;
  }> = [];
  const started = firstProducingAt(buckets, stateSpan);
  const closingFrom = closingFromAt(buckets, stateSpan, closingSeconds);
  const timelineEnd = Math.min(until.getTime(), chart.end.getTime());
  for (let at = firstBucket; at < timelineEnd; at += BUCKET_MS) {
    const start = new Date(at);
    const end = new Date(Math.min(at + BUCKET_MS, timelineEnd));
    const productive = productiveSecondsIn(windows, start, end);
    if (productive < 1) {
      const worked = (statesByBucket.get(at)?.producing ?? 0) > 0;
      timeline.push({
        t: start.toISOString(),
        // Inside a shift and not productive is its pause; anywhere else in the day is outside.
        state: worked
          ? 'producing'
          : occurrences.some((item) => item.start <= start && start < item.end)
            ? 'pause'
            : 'outside',
      });
      continue;
    }
    const seconds = statesByBucket.get(at) ?? { producing: 0, idle: 0, manual: 0 };
    const offline = Math.max(0, productive - seconds.producing - seconds.idle - seconds.manual);
    const ranked = [
      ['producing', seconds.producing],
      [
        started == null || at < started
          ? 'waiting'
          : closingFrom != null && at >= closingFrom
            ? 'closing'
            : 'idle',
        seconds.idle,
      ],
      ['manual', seconds.manual],
      ['offline', offline],
    ] as const;
    const mix = Object.fromEntries(
      ranked
        .filter(([, seconds]) => seconds >= 1)
        .map(([state, seconds]) => [state, Math.round(seconds)]),
    );
    timeline.push({
      t: start.toISOString(),
      state: [...ranked].sort((a, b) => b[1] - a[1])[0][0],
      ...(Object.keys(mix).length > 1 ? { mix } : {}),
    });
  }

  let health: Health | null = null;
  if (targetValue) {
    if (actual >= targetValue) health = 'achieved';
    else if (span.end <= now) health = 'missed';
    else {
      const ratio = projected / targetValue;
      health = ratio >= 1 ? 'on_track' : ratio >= 0.9 ? 'at_risk' : 'off_track';
    }
  }
  return {
    // The stretch the chart draws: on the day view, the hours worked, not 00:00 to 23:59.
    span: { start: chart.start.toISOString(), end: chart.end.toISOString() },
    plannedSeconds: planned,
    remainingSeconds: remaining,
    metric,
    totals: {
      pieces: summary.pieces,
      milheiros: summary.pieces / 1000,
      pallets: summary.pallets,
      tons: summary.tons,
    },
    products: summary.products.map((product) => ({
      ...product,
      milheiros: product.pieces / 1000,
    })),
    time: {
      producing: summary.producing,
      idle: summary.idle,
      manual: summary.manual,
      offline: summary.offline,
      waiting: summary.waiting,
      closing: summary.closing,
      pause: pauseWorked,
      elapsedProductive: summary.elapsedProductive,
    },
    utilization: utilizationFrom(utilizationFormula, summary),
    utilizationFormula,
    target: targetValue
      ? {
          value: targetValue,
          source: perShift?.source ?? 'fixed',
          actual,
          plannedToNow:
            registeredPlanned > 0
              ? (targetValue * productiveSecondsIn(registeredWindows, span.start, until)) /
                registeredPlanned
              : 0,
          projected,
          ratePerHour: ratePerSecond * 3600,
          requiredPerHour:
            remaining > 0 ? Math.max(0, targetValue - actual) / (remaining / 3600) : null,
          health,
        }
      : null,
    pacePerHour: ratePerSecond * 3600,
    curve,
    timeline,
    palletTiming: pallets,
  };
}

/**
 * The machine state now and since when, from what was recorded (not from the shift window, so it
 * stays right after the shift ends): offline since the last message; manual since the machine
 * was last in automatic (from the 5-minute buckets, cheap); idle since the counter stopped plus
 * the idle limit. A producing machine carries no "since".
 */
export async function currentState(
  db: Database,
  deviceId: string,
  idleSeconds: number,
  now: Date,
): Promise<{ state: string; product: string | null; since: string | null }> {
  const found = await currentStateBase(db, deviceId, idleSeconds, now);
  if (found.state !== 'manual') return found;
  const lastAutomatic = await db.query<{ bucket: Date | string; auto_s: number }>(
    `SELECT bucket,sum(producing_s+idle_s) auto_s FROM production_buckets
     WHERE device_id=$1 AND bucket > now() - interval '30 days'
     GROUP BY bucket HAVING sum(producing_s+idle_s) > 0
     ORDER BY bucket DESC LIMIT 1`,
    [deviceId],
  );
  const row = lastAutomatic.rows[0];
  return {
    ...found,
    since: row
      ? new Date(new Date(row.bucket).getTime() + Number(row.auto_s) * 1000).toISOString()
      : null,
  };
}

async function currentStateBase(
  db: Database,
  deviceId: string,
  idleSeconds: number,
  now: Date,
): Promise<{ state: string; product: string | null; since: string | null }> {
  const result = await db.query<{
    last_at: Date | string;
    last_increment_at: Date | string | null;
    auto: boolean | null;
    product_code: string | null;
  }>(
    'SELECT last_at,last_increment_at,auto,product_code FROM production_runtime WHERE device_id=$1',
    [deviceId],
  );
  const row = result.rows[0];
  if (!row) return { state: 'unknown', product: null, since: null };
  const lastAt = new Date(row.last_at).getTime();
  if (now.getTime() - lastAt > env.DEVICE_OFFLINE_SECONDS * 1000)
    return { state: 'offline', product: row.product_code, since: new Date(lastAt).toISOString() };
  if (row.auto === false) return { state: 'manual', product: row.product_code, since: null };
  const lastIncrement = row.last_increment_at ? new Date(row.last_increment_at).getTime() : lastAt;
  const idle = now.getTime() - lastIncrement > idleSeconds * 1000;
  return {
    state: idle ? 'idle' : 'producing',
    product: row.product_code,
    since: idle ? new Date(lastIncrement + idleSeconds * 1000).toISOString() : null,
  };
}

function occurrenceJson(occurrence: ShiftOccurrence) {
  return {
    shiftId: occurrence.shiftId,
    name: occurrence.name,
    productionDate: occurrence.productionDate,
    start: occurrence.start.toISOString(),
    end: occurrence.end.toISOString(),
    breaks: occurrence.breaks.map((pause) => ({
      start: pause.start.toISOString(),
      end: pause.end.toISOString(),
    })),
    plannedSeconds: occurrence.plannedSeconds,
    // The registered window, and whether the line worked past it (effective-shifts.ts).
    plannedStart: registeredOf(occurrence).start.toISOString(),
    plannedEnd: registeredOf(occurrence).end.toISOString(),
    extra: isExtra(occurrence),
  };
}

async function trackingSince(db: Database, deviceId: string) {
  const result = await db.query<{ first: Date | string | null }>(
    'SELECT min(bucket) first FROM production_buckets WHERE device_id=$1',
    [deviceId],
  );
  return result.rows[0]?.first ? new Date(result.rows[0].first) : null;
}

// How far back a rebuild reaches (same limit as a history query).
const REBUILD_MAX_DAYS = 400;
const DAY_MS = 24 * 3600 * 1000;

interface ReplayRow {
  at: Date | string;
  product_code: string | null;
  pieces: number | null;
  pallets: number | null;
  tons: number | null;
  auto: number | null;
  weight: number | null;
}

/**
 * Rebuilds the production buckets of one device from the stored telemetry, replaying every
 * message through the same attribution the ingestor applies live. Production then covers all
 * the data the database holds, not only what arrived after the configuration was saved: an
 * operator who started before the shift or ran past it is counted all the same.
 * The running bucket stays with the ingestor. Returns the first rebuilt instant, or null.
 */
export async function rebuildProductionBuckets(
  db: Database,
  tenantId: string,
  deviceId: string,
  options: { from?: Date; until?: Date } = {},
) {
  const recount = await recountProduction(db, tenantId, deviceId, options);
  if (!recount) return null;
  const { start, until, deltas } = recount;
  await db.transaction(async (sql) => {
    await sql.query(
      'DELETE FROM production_buckets WHERE tenant_id=$1 AND device_id=$2 AND bucket>=$3 AND bucket<$4',
      [tenantId, deviceId, new Date(start), new Date(until)],
    );
    for (let index = 0; index < deltas.length; index += 400) {
      const values: unknown[] = [];
      const tuples = deltas.slice(index, index + 400).map((delta) => {
        const item = [
          tenantId,
          deviceId,
          new Date(delta.bucket),
          delta.productCode,
          delta.pieces,
          delta.pallets,
          delta.tons,
          delta.producing,
          delta.idle,
          delta.manual,
        ];
        return `(${item.map((value) => (values.push(value), `$${values.length}`)).join(',')})`;
      });
      await sql.query(
        `INSERT INTO production_buckets(tenant_id,device_id,bucket,product_code,pieces,pallets,tons,producing_s,idle_s,manual_s)
         VALUES ${tuples.join(',')}
         ON CONFLICT(device_id,bucket,product_code) DO UPDATE SET pieces=EXCLUDED.pieces,
           pallets=EXCLUDED.pallets,tons=EXCLUDED.tons,producing_s=EXCLUDED.producing_s,
           idle_s=EXCLUDED.idle_s,manual_s=EXCLUDED.manual_s`,
        values,
      );
    }
  });
  return new Date(start);
}

/**
 * The buckets the stored telemetry gives, without writing them: the rebuild writes them, the
 * production check (production-audit.ts) compares them with what is stored. `rejected` lists
 * the counter steps the limit refused on the way, with when they happened.
 */
export async function recountProduction(
  db: Database,
  tenantId: string,
  deviceId: string,
  options: { from?: Date; until?: Date } = {},
) {
  const settings = await db.query<{
    blocks_tag_id: string | null;
    pallets_tag_id: string | null;
    tons_total_tag_id: string | null;
    auto_tag_id: string | null;
    idle_seconds: number | null;
    weight_per_unit_kg: number | null;
    weight_tag_id: string | null;
  }>(
    `SELECT blocks_tag_id,pallets_tag_id,tons_total_tag_id,auto_tag_id,idle_seconds,
       weight_per_unit_kg,weight_tag_id
     FROM production_settings WHERE tenant_id=$1 AND device_id=$2`,
    [tenantId, deviceId],
  );
  const row = settings.rows[0];
  if (!row || (!row.blocks_tag_id && !row.pallets_tag_id)) return null;
  // Tag ids stand in for keys: the step only asks whether each signal is configured.
  const config: TrackerConfig = {
    piecesKey: row.blocks_tag_id,
    palletsKey: row.pallets_tag_id,
    tonsKey: row.tons_total_tag_id,
    autoKey: row.auto_tag_id,
    idleSeconds: row.idle_seconds ?? 60,
    weightPerUnitKg: row.weight_per_unit_kg == null ? null : Number(row.weight_per_unit_kg),
    weightKey: row.weight_tag_id,
  };
  const now = Date.now();
  const cutoff = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  const until = Math.min(cutoff, options.until?.getTime() ?? cutoff);
  const earliest = await db.query<{ first: Date | string | null }>(
    `SELECT min(received_at) first FROM telemetry_samples
     WHERE tenant_id=$1 AND device_id=$2 AND received_at>=$3`,
    [tenantId, deviceId, new Date(now - REBUILD_MAX_DAYS * DAY_MS)],
  );
  if (!earliest.rows[0]?.first) return null;
  const firstAt = new Date(earliest.rows[0].first).getTime();
  const requested = options.from ? Math.max(options.from.getTime(), firstAt) : firstAt;
  // Whole buckets only: a bucket is deleted and written again as a unit.
  const start = Math.floor(requested / BUCKET_MS) * BUCKET_MS;
  if (start >= until) return null;

  // One observation per stored message: the configured signals side by side.
  const replay = (from: Date, to: Date, order: 'ASC' | 'DESC', limit = '') =>
    db.query<ReplayRow>(
      `SELECT min(received_at) at,min(product_code) product_code,
         max(value_number) FILTER (WHERE tag_id=$3) pieces,
         max(value_number) FILTER (WHERE tag_id=$4) pallets,
         max(value_number) FILTER (WHERE tag_id=$5) tons,
         max(coalesce(value_number,CASE WHEN value_boolean THEN 1 WHEN NOT value_boolean THEN 0 END))
           FILTER (WHERE tag_id=$6) auto,
         max(value_number) FILTER (WHERE tag_id=$7) weight
       FROM telemetry_samples
       WHERE tenant_id=$1 AND device_id=$2 AND received_at>=$8 AND received_at<$9
       GROUP BY raw_message_id ORDER BY 1 ${order} ${limit}`,
      [
        tenantId,
        deviceId,
        row.blocks_tag_id,
        row.pallets_tag_id,
        row.tons_total_tag_id,
        row.auto_tag_id,
        row.weight_tag_id,
        from,
        to,
      ],
    );
  const number = (value: unknown) =>
    value == null || !Number.isFinite(Number(value)) ? null : Number(value);
  // Readings are stored only when they change (migration 027): a message carries the signals
  // that moved, and every other one still holds its last value.
  const carried: {
    pieces: number | null;
    pallets: number | null;
    tons: number | null;
    auto: boolean | null;
    weightKg: number | null;
  } = { pieces: null, pallets: null, tons: null, auto: null, weightKg: null };
  const observationOf = (item: ReplayRow) => {
    const auto = item.auto == null ? null : Number(item.auto) !== 0;
    carried.pieces = number(item.pieces) ?? carried.pieces;
    carried.pallets = number(item.pallets) ?? carried.pallets;
    carried.tons = number(item.tons) ?? carried.tons;
    carried.auto = auto ?? carried.auto;
    carried.weightKg = number(item.weight) ?? carried.weightKg;
    return {
      at: new Date(item.at).getTime(),
      ...carried,
      productCode: item.product_code ?? 'Sem produto',
    };
  };

  // Starting mid-history, the message just before carries the counters to compare with.
  let runtime: Runtime | null = null;
  if (start > firstAt) {
    // Each signal's own last value before the start: with change-only storage the message just
    // before may carry only one of them.
    const lastBefore = await db.query<{ tag_id: string; value: number | null }>(
      `SELECT DISTINCT ON (tag_id) tag_id,
         coalesce(value_number,CASE WHEN value_boolean THEN 1 WHEN NOT value_boolean THEN 0 END) value
       FROM telemetry_samples
       WHERE tenant_id=$1 AND device_id=$2 AND tag_id=ANY($3::uuid[]) AND received_at<$4
         AND received_at>=$5
       ORDER BY tag_id,received_at DESC`,
      [
        tenantId,
        deviceId,
        [row.blocks_tag_id, row.pallets_tag_id, row.tons_total_tag_id, row.auto_tag_id, row.weight_tag_id].filter(Boolean),
        new Date(start),
        new Date(start - 2 * DAY_MS),
      ],
    );
    const lastOf = (tagId: string | null) =>
      tagId ? number(lastBefore.rows.find((item) => item.tag_id === tagId)?.value) : null;
    carried.pieces = lastOf(row.blocks_tag_id);
    carried.pallets = lastOf(row.pallets_tag_id);
    carried.tons = lastOf(row.tons_total_tag_id);
    const autoBefore = lastOf(row.auto_tag_id);
    carried.auto = autoBefore == null ? null : autoBefore !== 0;
    carried.weightKg = lastOf(row.weight_tag_id);
    const before = await replay(new Date(start - 2 * DAY_MS), new Date(start), 'DESC', 'LIMIT 1');
    if (before.rows[0]) {
      const seed = { ...observationOf({ ...before.rows[0], pieces: null, pallets: null, tons: null, auto: null, weight: null }) };
      runtime = {
        lastAt: seed.at,
        lastPieces: seed.pieces,
        lastPallets: seed.pallets,
        lastTons: seed.tons,
        lastIncrementAt: seed.at,
        auto: seed.auto,
        productCode: seed.productCode,
      };
    }
  }
  const buckets = new Map<string, BucketDelta>();
  const rejected: RejectedStep[] = [];
  for (let chunk = start; chunk < until; chunk += DAY_MS) {
    const rows = await replay(new Date(chunk), new Date(Math.min(chunk + DAY_MS, until)), 'ASC');
    for (const item of rows.rows) {
      const step = attribute(runtime, observationOf(item), config, env.DEVICE_OFFLINE_SECONDS);
      runtime = step.runtime;
      rejected.push(...step.rejected);
      for (const delta of step.deltas) {
        if (delta.bucket < start || delta.bucket >= until) continue;
        const key = `${delta.bucket}|${delta.productCode}`;
        const total = buckets.get(key);
        if (!total) buckets.set(key, { ...delta });
        else {
          total.pieces += delta.pieces;
          total.pallets += delta.pallets;
          total.tons += delta.tons;
          total.producing += delta.producing;
          total.idle += delta.idle;
          total.manual += delta.manual;
        }
      }
    }
  }
  return { start, until, firstAt, deltas: [...buckets.values()], rejected };
}

/**
 * Counts a period again: the buckets from the stored telemetry (where it still exists, unless
 * `rebuild` is false because the buckets were just corrected by hand), then the automatic shift
 * rows of those days from the buckets, keeping their targets.
 */
export async function recountPeriod(
  db: Database,
  tenantId: string,
  deviceId: string,
  from: string,
  to: string,
  { rebuild = true }: { rebuild?: boolean } = {},
) {
  if (rebuild)
    await rebuildProductionBuckets(db, tenantId, deviceId, {
      from: plantInstant(from, '00:00'),
      until: plantInstant(addDays(to, 1), '00:00'),
    });
  const targets = await keptTargets(db, tenantId, deviceId, from, to);
  await db.query(
    `DELETE FROM shift_reports WHERE tenant_id=$1 AND device_id=$2 AND source='auto'
     AND production_date BETWEEN $3 AND $4`,
    [tenantId, deviceId, from, to],
  );
  const written = await closeShiftReports(db, new Date(), {
    deviceId,
    fromDate: from,
    toDate: to,
    targets,
  });
  // The recount changed these periods: their photos are taken again, but only where the
  // readings still exist (an older photo is all that is left of its period).
  await db.query(
    `DELETE FROM production_photos p WHERE p.tenant_id=$1 AND p.device_id=$2
     AND p.production_date BETWEEN $3 AND $4
     AND ${HAS_READINGS_SQL('p.device_id', 'p.period_start', 'p.period_end')}`,
    [tenantId, deviceId, from, to],
  );
  return written;
}

/** Rewrites the automatic shift rows from a date on (rows someone deleted stay deleted). */
async function refreshShiftReports(db: Database, tenantId: string, deviceId: string, from: Date) {
  const fromDate = plantDate(from);
  const targets = await keptTargets(db, tenantId, deviceId, fromDate);
  await db.query(
    `DELETE FROM shift_reports WHERE tenant_id=$1 AND device_id=$2 AND source='auto'
     AND deleted_at IS NULL AND production_date>=$3`,
    [tenantId, deviceId, fromDate],
  );
  return closeShiftReports(db, new Date(), { deviceId, fromDate, targets });
}

// One rebuild per device at a time; a request during a rebuild runs once more afterwards.
const rebuilding = new Map<string, { again: boolean }>();

/** Full rebuild in the background, e.g. after the production configuration changed. */
export function scheduleProductionRebuild(
  db: Database,
  tenantId: string,
  deviceId: string,
  log?: { warn: (entry: object) => void; info: (entry: object) => void },
) {
  const running = rebuilding.get(deviceId);
  if (running) {
    running.again = true;
    return;
  }
  const state = { again: false };
  rebuilding.set(deviceId, state);
  void (async () => {
    try {
      do {
        state.again = false;
        const from = await rebuildProductionBuckets(db, tenantId, deviceId);
        if (from) {
          const written = await refreshShiftReports(db, tenantId, deviceId, from);
          log?.info({ event: 'production_rebuilt', deviceId, from: from.toISOString(), written });
        }
      } while (state.again);
    } catch (error) {
      log?.warn({
        event: 'production_rebuild_failed',
        deviceId,
        message: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
      });
    } finally {
      rebuilding.delete(deviceId);
    }
  })();
}

/**
 * At startup: every configured device whose buckets begin later than its stored telemetry
 * (configured after the data arrived, or before this rebuild existed) is rebuilt.
 */
export async function backfillProduction(
  db: Database,
  log?: { warn: (entry: object) => void; info: (entry: object) => void },
) {
  const devices = await db.query<{ tenant_id: string; device_id: string }>(
    `SELECT ps.tenant_id,ps.device_id FROM production_settings ps
     JOIN devices d ON d.id=ps.device_id AND d.archived_at IS NULL
     WHERE ps.blocks_tag_id IS NOT NULL OR ps.pallets_tag_id IS NOT NULL`,
  );
  for (const device of devices.rows) {
    const span = await db.query<{
      first_sample: Date | string | null;
      first_bucket: Date | string | null;
    }>(
      `SELECT (SELECT min(received_at) FROM telemetry_samples WHERE tenant_id=$1 AND device_id=$2
                 AND received_at>=$3) first_sample,
              (SELECT min(bucket) FROM production_buckets WHERE device_id=$2) first_bucket`,
      [device.tenant_id, device.device_id, new Date(Date.now() - REBUILD_MAX_DAYS * DAY_MS)],
    );
    const firstSample = span.rows[0]?.first_sample;
    if (!firstSample) continue;
    const firstBucket = span.rows[0]?.first_bucket;
    if (firstBucket && new Date(firstBucket).getTime() - new Date(firstSample).getTime() < 3600_000)
      continue;
    scheduleProductionRebuild(db, device.tenant_id, device.device_id, log);
  }
}

/**
 * Writes every finished shift of the last days that has no report yet, and per past day the
 * production made outside every shift. A shift that started before tracking began is skipped:
 * a partial shift would be recorded as a bad shift that never happened.
 */
export async function closeShiftReports(
  db: Database,
  now = new Date(),
  // "Recalcular período": one device, an explicit range of production dates. `targets` holds
  // the targets rewritten rows had, so a recount never changes a past shift's target.
  options: {
    deviceId?: string;
    fromDate?: string;
    toDate?: string;
    targets?: Map<number, { metric: string | null; value: number | null }>;
  } = {},
) {
  const devices = await db.query<ProductionConfig & { id: string; tenant_id: string }>(
    `SELECT d.id,d.tenant_id,d.site_id,ps.blocks_tag_id,ps.pallets_tag_id,ps.tons_total_tag_id,
       ps.auto_tag_id,ps.idle_seconds,ps.weight_per_unit_kg,ps.weight_tag_id,ps.target_metric,
       ps.target_per_shift,ps.closing_minutes,ps.target_tag_id
     FROM devices d JOIN production_settings ps ON ps.device_id=d.id AND ps.tenant_id=d.tenant_id
     WHERE d.archived_at IS NULL AND (ps.blocks_tag_id IS NOT NULL OR ps.pallets_tag_id IS NOT NULL)
       AND ($1::uuid IS NULL OR d.id=$1)`,
    [options.deviceId ?? null],
  );
  let written = 0;
  for (const device of devices.rows) {
    const since = await trackingSince(db, device.id);
    if (!since) continue;
    const { shifts } = await loadShifts(db, device.tenant_id, device.site_id);
    const today = plantDate(now);
    const fromDate = options.fromDate ?? addDays(today, -3);
    const lastDate = options.toDate && options.toDate < today ? options.toDate : today;
    // Deleted automatic rows count as done: a row someone removed is not written again.
    const existing = await db.query<{
      id: number;
      kind: string;
      planned_start: Date | string;
      planned_end: Date | string;
      deleted_at: Date | string | null;
      closed_at: Date | string;
      target_metric: string | null;
      target_value: string | number | null;
    }>(
      `SELECT id,kind,planned_start,planned_end,deleted_at,closed_at,target_metric,target_value FROM shift_reports
       WHERE device_id=$1 AND production_date>=$2 AND source='auto'`,
      [device.id, fromDate],
    );
    const done = new Set(
      existing.rows.map((row) => `${row.kind}|${new Date(row.planned_start).getTime()}`),
    );
    const occurrences = await workedShifts(
      db,
      device.tenant_id,
      device.site_id,
      device.id,
      shifts,
      addDays(fromDate, -1),
      lastDate,
      now,
    );
    // A shift is closed once it can no longer stretch: its limit has passed since its end (or
    // since its registered end, when the line stopped before it).
    const reach = (await extensionMinutesOf(db, device.tenant_id, device.site_id)) * 60_000;
    // A shift whose end was moved after it closed is reopened: its report goes away (the running
    // shift, or a rewrite once the new end passed, takes its place) and keeps its target.
    const reopened = new Map<number, { metric: string | null; value: number | null }>();
    for (const row of existing.rows) {
      if (row.kind !== 'shift' || row.deleted_at) continue;
      const start = new Date(row.planned_start).getTime();
      const occurrence = occurrences.find((item) => registeredOf(item).start.getTime() === start);
      // Also reopened: a shift that closed before its stretch was over (a wait shorter than the
      // site's limit) and then worked past the moment its report was written.
      if (
        !occurrence ||
        isExtra(occurrence) ||
        (registeredOf(occurrence).end.getTime() === new Date(row.planned_end).getTime() &&
          occurrence.end.getTime() <= new Date(row.closed_at).getTime())
      )
        continue;
      await db.query('DELETE FROM shift_reports WHERE id=$1', [row.id]);
      done.delete(`shift|${start}`);
      reopened.set(start, {
        metric: row.target_metric,
        value: row.target_value === null ? null : Number(row.target_value),
      });
    }
    const insert = async (report: {
      kind: 'shift' | 'off_shift';
      shiftId: string | null;
      name: string;
      date: string;
      start: Date;
      end: Date;
      planned: number;
      summary: Summary;
      target?: { metric: string | null; value: number | null };
    }) => {
      await db.query(
        `INSERT INTO shift_reports(tenant_id,device_id,site_id,kind,shift_id,shift_name,production_date,
           planned_start,planned_end,planned_seconds,pieces,pallets,tons,producing_s,idle_s,manual_s,
           offline_s,target_metric,target_value,products,closed_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21)
         ON CONFLICT(device_id,kind,planned_start) WHERE source='auto' DO NOTHING`,
        [
          device.tenant_id,
          device.id,
          device.site_id,
          report.kind,
          report.shiftId,
          report.name,
          report.date,
          report.start,
          report.end,
          Math.round(report.planned),
          report.summary.pieces,
          report.summary.pallets,
          report.summary.tons,
          report.summary.producing,
          report.summary.idle,
          report.summary.manual,
          report.summary.offline,
          report.target?.metric ?? null,
          report.target?.value ?? null,
          JSON.stringify(report.summary.products),
          // The closer's clock: a reopen compares the worked end with it.
          now,
        ],
      );
      written += 1;
    };
    for (const occurrence of occurrences) {
      const registeredWindow = registeredOf(occurrence);
      if (occurrence.productionDate < fromDate || occurrence.productionDate > lastDate) continue;
      if (occurrence.end.getTime() > now.getTime() - 60_000) continue;
      if (now.getTime() < closesAt(occurrence, reach)) continue;
      if (occurrence.start < since) continue;
      if (done.has(`shift|${registeredWindow.start.getTime()}`)) continue;
      const buckets = await loadBuckets(
        db,
        device.tenant_id,
        device.id,
        occurrence.start,
        occurrence.end,
      );
      // The report is keyed by the registered window; its numbers are the worked window's.
      await insert({
        kind: 'shift',
        shiftId: isExtra(occurrence) ? null : occurrence.shiftId,
        name: occurrence.name,
        date: occurrence.productionDate,
        start: registeredWindow.start,
        end: registeredWindow.end,
        // The target this shift had (kept on a recount), else its target at the end of it; an
        // extra shift has none.
        target: isExtra(occurrence)
          ? { metric: device.target_metric, value: null }
          : (options.targets?.get(registeredWindow.start.getTime()) ??
            reopened.get(registeredWindow.start.getTime()) ?? {
              metric: device.target_metric,
              value:
                (await targetFor(db, device.tenant_id, device.id, device, occurrence.end))
                  ?.value ?? null,
            }),
        planned: occurrence.plannedSeconds,
        summary: summarize(
          buckets,
          occurrence,
          productiveWindows(occurrence),
          occurrence.end,
          closingSecondsOf(device),
        ),
      });
    }
    // Production outside every shift, one row per finished calendar day.
    for (let date = fromDate; date < today && date <= lastDate; date = addDays(date, 1)) {
      const dayStart = plantInstant(date, '00:00');
      const dayEnd = plantInstant(addDays(date, 1), '00:00');
      if (dayEnd < since || done.has(`off_shift|${dayStart.getTime()}`)) continue;
      const buckets = await loadBuckets(db, device.tenant_id, device.id, dayStart, dayEnd);
      const inShift = (at: Date) =>
        occurrences.some((occurrence) => at >= occurrence.start && at < occurrence.end);
      const outside = buckets.filter((row) => !inShift(new Date(row.bucket)));
      const whole = { start: dayStart, end: dayEnd };
      const summary = summarize(outside, whole, [whole], dayEnd);
      // A day with nothing made outside the shifts is not a row anyone needs to read.
      if (!summary.pieces && !summary.pallets && !summary.tons) continue;
      await insert({
        kind: 'off_shift',
        shiftId: null,
        name: 'Fora de turno',
        date,
        start: dayStart,
        end: dayEnd,
        planned: 0,
        summary: { ...summary, offline: 0, elapsedProductive: 0 },
      });
    }
  }
  return written;
}

// The production board of a device as the dashboard shows it (running shift, else the last one
// of the past 12 hours, else the next), trimmed to what a formula reads: the operations page
// offers the same painel.* variables as the dashboard. Kept 30 s per device, so the fleet view
// costs one board per device and half-minute, whatever the number of viewers.
const BOARD_CACHE_MS = 30_000;
const boardCache = new Map<string, { at: number; board: Awaited<ReturnType<typeof panelBoard>> }>();
async function panelBoard(db: Database, tenantId: string, deviceId: string, now: Date) {
  const config = await loadConfig(db, tenantId, deviceId);
  if (!config || !(config.blocks_tag_id || config.pallets_tag_id)) return null;
  const { shifts } = await loadShifts(db, tenantId, config.site_id);
  const today = plantDate(now);
  const occurrences = await workedShifts(
    db,
    tenantId,
    config.site_id,
    deviceId,
    shifts,
    addDays(today, -1),
    addDays(today, 7),
    now,
  );
  const selected =
    occurrences.find((item) => item.start <= now && now < item.end) ??
    [...occurrences]
      .reverse()
      .find((item) => item.end <= now && now.getTime() - item.end.getTime() < 12 * 3600 * 1000) ??
    occurrences.find((item) => item.start > now);
  if (!selected) return null;
  const board = await buildBoard(db, tenantId, deviceId, config, [selected], selected, now);
  return {
    metric: board.metric,
    totals: board.totals,
    time: board.time,
    utilization: board.utilization,
    utilizationFormula: board.utilizationFormula,
    pacePerHour: board.pacePerHour,
    target: board.target
      ? { value: board.target.value, actual: board.target.actual, projected: board.target.projected }
      : null,
    palletTiming: board.palletTiming ? { averageSeconds: board.palletTiming.averageSeconds } : null,
  };
}
async function cachedPanelBoard(db: Database, tenantId: string, deviceId: string, now: Date) {
  const key = `${tenantId}:${deviceId}`;
  const hit = boardCache.get(key);
  if (hit && now.getTime() - hit.at < BOARD_CACHE_MS) return hit.board;
  const board = await panelBoard(db, tenantId, deviceId, now).catch(() => null);
  boardCache.set(key, { at: now.getTime(), board });
  return board;
}

type LoadedConfig = NonNullable<Awaited<ReturnType<typeof loadConfig>>>;

/** The counter minute by minute over [from, to): the close zoom of the S curve. */
async function minuteCurve(
  db: Database,
  tenantId: string,
  id: string,
  config: LoadedConfig,
  metric: Metric,
  from: Date,
  to: Date,
) {
    const tagId =
      metric === 'pallets'
        ? config.pallets_tag_id
        : metric === 'tons'
          ? (config.tons_total_tag_id ?? config.blocks_tag_id)
          : config.blocks_tag_id;
    if (!tagId) return { minutes: [], metric };
    const rows = await db.query<{ at: Date | string; value: number | null }>(
      `(SELECT received_at at,value_number value FROM telemetry_samples
        WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at<$4
        ORDER BY received_at DESC LIMIT 1)
       UNION ALL
       (SELECT received_at,value_number FROM telemetry_samples
        WHERE tenant_id=$1 AND device_id=$2 AND tag_id=$3 AND received_at>=$4 AND received_at<$5
        ORDER BY received_at)`,
      [tenantId, id, tagId, from, to],
    );
    const ordered = rows.rows
      .map((row) => ({
        at: new Date(row.at).getTime(),
        value: row.value == null ? null : Number(row.value),
      }))
      .sort((a, b) => a.at - b.at);
    const perMinute = new Map<number, number>();
    let reading: number | null = null;
    for (const row of ordered) {
      const step = counterStep(reading, row.value);
      reading = step.reading;
      if (step.delta <= 0 || row.at < from.getTime()) continue;
      const minute = Math.floor(row.at / 60000) * 60000;
      perMinute.set(minute, (perMinute.get(minute) ?? 0) + step.delta);
    }
    const weight =
      metric === 'tons'
        ? config.tons_total_tag_id
          ? 1
          : (config.weight_per_unit_kg ?? 0) / 1000
        : metric === 'milheiros'
          ? 1 / 1000
          : 1;
    const minutes: Array<{ t: string; value: number }> = [];
    for (let at = Math.floor(from.getTime() / 60000) * 60000; at < to.getTime(); at += 60000)
      minutes.push({ t: new Date(at).toISOString(), value: (perMinute.get(at) ?? 0) * weight });
    return { minutes, metric };
}

/**
 * What is behind each number of the board: production period by period, the machine's time in
 * each and every pallet with how long it took.
 */
async function shiftDetailData(
  db: Database,
  tenantId: string,
  id: string,
  config: LoadedConfig,
  query: {
    mode: 'shift' | 'day';
    from?: Date;
    to?: Date;
    keys?: string;
    step: number;
    log?: { warn: (payload: object) => void };
  },
) {
  const mode = query.mode;
    const now = new Date();
    const { shifts } = await loadShifts(db, tenantId, config.site_id);
    const today = plantDate(now);
    const occurrences = await workedShifts(
      db,
      tenantId,
      config.site_id,
      id,
      shifts,
      addDays(today, -1),
      addDays(today, 1),
      now,
    );
    const running = occurrences.find((item) => item.start <= now && now < item.end) ?? null;
    const date = running?.productionDate ?? today;
    const chosen =
      mode === 'day'
        ? occurrences.filter((item) => item.productionDate === date)
        : running
          ? [running]
          : [...occurrences]
              .reverse()
              .filter((item) => item.end <= now)
              .slice(0, 1);
    const asked =
      query.from && query.to ? { start: query.from, end: query.to } : null;
    if (!asked && !chosen.length)
      return { span: null, hours: [], pallets: [], metric: config.target_metric };
    const span = asked ?? spanOf(chosen);
    const until = new Date(Math.min(span.end.getTime(), now.getTime()));
    const buckets = await loadBuckets(db, tenantId, id, span.start, until);
    const stepMs = query.step * 60_000;
    const byHour = new Map<
      string,
      {
        pieces: number;
        pallets: number;
        tons: number;
        producing: number;
        idle: number;
        manual: number;
      }
    >();
    for (const row of buckets) {
      const hour = new Date(
        Math.floor(new Date(row.bucket).getTime() / stepMs) * stepMs,
      ).toISOString();
      const entry = byHour.get(hour) ?? {
        pieces: 0,
        pallets: 0,
        tons: 0,
        producing: 0,
        idle: 0,
        manual: 0,
      };
      entry.pieces += Number(row.pieces);
      entry.pallets += Number(row.pallets);
      entry.tons += Number(row.tons);
      entry.producing += Number(row.producing_s);
      entry.idle += Number(row.idle_s);
      entry.manual += Number(row.manual_s);
      byHour.set(hour, entry);
    }
    return {
      span: {
        start: span.start.toISOString(),
        end: span.end.toISOString(),
        until: until.toISOString(),
      },
      shiftName: chosen.map((item) => item.name).join(' + ') || 'Período',
      metric: config.target_metric ?? (config.blocks_tag_id ? 'milheiros' : 'pallets'),
      step: query.step,
      hours: [...byHour.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([hour, entry]) => ({ hour, ...entry })),
      pallets: config.pallets_tag_id
        ? await palletEvents(db, tenantId, id, config.pallets_tag_id, span.start, until)
        : [],
      // A problem reading the variables of a calculated field must not cost the whole detail.
      variables: await hourlyVariables(db, tenantId, id, query.keys, span.start, until).catch(
        (error: unknown) => {
          query.log?.warn({
            event: 'shift_detail_variables_failed',
            message: error instanceof Error ? error.message : String(error),
          });
          return {};
        },
      ),
    };
}

/** The board of one history row (shift, day or off-shift day) as it was. */
export async function productionDetailData(
  db: Database,
  tenantId: string,
  id: string,
  config: LoadedConfig,
  query: { date: string; kind: 'shift' | 'day' | 'off_shift'; start?: string; end?: string },
) {
    const now = new Date();
    const { shifts, isDefault } = await loadShifts(db, tenantId, config.site_id);
    const ofDay = (
      await workedShifts(db, tenantId, config.site_id, id, shifts, addDays(query.date, -1), query.date, now)
    ).filter((item) => item.productionDate === query.date);
    let occurrences: ShiftOccurrence[] = query.kind === 'day' ? ofDay : [];
    let fallback: TimeWindow = {
      start: plantInstant(query.date, '00:00'),
      end: plantInstant(addDays(query.date, 1), '00:00'),
    };
    if (query.kind === 'shift' && query.start) {
      const start = new Date(query.start).getTime();
      const match = ofDay.find(
        (item) => registeredOf(item).start.getTime() === start || item.start.getTime() === start,
      );
      if (match) occurrences = [match];
      else if (query.end) fallback = { start: new Date(query.start), end: new Date(query.end) };
    }
    const until =
      query.kind === 'shift' && query.end
        ? new Date(Math.min(now.getTime(), new Date(query.end).getTime()))
        : now;
    // The day reads the whole calendar day: everything made in it, the shifts' time for the rest.
    const board = await buildBoard(
      db,
      tenantId,
      id,
      config,
      occurrences,
      fallback,
      until,
      query.kind === 'day' ? fallback : undefined,
    );
    const spanEnd = occurrences.length
      ? Math.max(...occurrences.map((item) => item.end.getTime()))
      : fallback.end.getTime();
    return {
      configured: Boolean(config.blocks_tag_id || config.pallets_tag_id),
      missing: [],
      mode: query.kind === 'day' ? 'day' : 'shift',
      defaultShifts: isDefault,
      now: until.toISOString(),
      state: 'unknown',
      product: null,
      next: null,
      status: until.getTime() < spanEnd ? 'running' : 'finished',
      productionDate: query.date,
      shifts: occurrences.map(occurrenceJson),
      board,
    };
}

export interface CalculatedField {
  id: string;
  label: string;
  formula: string;
  unit: string;
  decimals: number;
}
type WidgetConfig = {
  calculated?: CalculatedField[];
  formula?: string;
  formulaLabel?: string;
  formulaUnit?: string;
  formulaDecimals?: number;
};

/**
 * The calculations the plant wrote on its production card ("cortes por minuto"). They live on
 * the dashboard card, and the history and the shift photo need them to chart the same lines the
 * board shows.
 */
export async function deviceFormulas(db: Database, tenantId: string, deviceId: string) {
  // The production board (shift_board) is where the plant writes them today; the older
  // production card is still read for a device that only has that one. A card without any
  // formula does not hide the next one that has them.
  const widget = await db.query<{ config: WidgetConfig }>(
    `SELECT w.config FROM dashboard_widgets w
     JOIN dashboards d ON d.id=w.dashboard_id AND d.tenant_id=w.tenant_id
     WHERE w.tenant_id=$1 AND w.device_id=$2 AND w.widget_type IN ('shift_board','production')
       AND (jsonb_array_length(coalesce(w.config->'calculated','[]'::jsonb))>0
         OR coalesce(w.config->>'formula','')<>'')
     ORDER BY (w.widget_type='shift_board') DESC,d.is_default DESC,w.position LIMIT 1`,
    [tenantId, deviceId],
  );
  const config = widget.rows[0]?.config;
  if (!config) return [];
  if (config.calculated?.length)
    return config.calculated.filter((field) => field.formula?.trim());
  // The first version carried a single formula on the card.
  if (config.formula?.trim())
    return [
      {
        id: 'main',
        label: config.formulaLabel || 'Calculado',
        formula: config.formula,
        unit: config.formulaUnit ?? '',
        decimals: config.formulaDecimals ?? 1,
      },
    ];
  return [];
}

/** The HMI variables a set of formulas reads: what the hourly series has to carry. */
export function formulaKeys(fields: CalculatedField[]) {
  const keys = new Set<string>();
  for (const field of fields)
    for (const name of field.formula.match(/[A-Za-z_][A-Za-z0-9_.]*/g) ?? []) {
      // The platform's own names are worked out per period; only the HMI's are read back.
      if (/^(turno|painel|dia)\./.test(name)) continue;
      if (['min', 'max', 'abs', 'round', 'floor', 'ceil', 'div'].includes(name)) continue;
      keys.add(name.replace(/^ihm\./, ''));
    }
  return [...keys].slice(0, 8).join(',');
}

// Shift photos (migration 028): the history of a closed period, written once while its readings
// exist, so the readings can go after the grace period (retention.ts) and the history still
// shows the same board, charts, pallets and minute curve.
type PhotoKind = 'shift' | 'day' | 'off_shift';
const PHOTO_BATCH = 12;
/** Bumped when a photo gains content: older ones are taken again while their readings last. */
const PHOTO_VERSION = 2;
/** A closed period "has readings" when any is stored inside it: only those can be photographed. */
export const HAS_READINGS_SQL = (device: string, start: string, end: string) =>
  `EXISTS (SELECT 1 FROM telemetry_samples s WHERE s.device_id=${device}
     AND s.timestamp>=${start} AND s.timestamp<${end} LIMIT 1)`;

async function buildPhoto(
  db: Database,
  tenantId: string,
  deviceId: string,
  kind: PhotoKind,
  date: string,
  start: Date,
  end: Date,
) {
  const config = await loadConfig(db, tenantId, deviceId);
  if (!config) return null;
  const detail = await productionDetailData(db, tenantId, deviceId, config, {
    date,
    kind,
    start: start.toISOString(),
    end: end.toISOString(),
  });
  const formulas = await deviceFormulas(db, tenantId, deviceId);
  const charts = await shiftDetailData(db, tenantId, deviceId, config, {
    mode: kind === 'day' ? 'day' : 'shift',
    from: start,
    to: end,
    step: 60,
    keys: formulaKeys(formulas),
  });
  const metric: Metric = config.target_metric ?? (config.blocks_tag_id ? 'milheiros' : 'pallets');
  const curve = await minuteCurve(db, tenantId, deviceId, config, metric, start, end);
  // Only the minutes that moved: the rest are zero and are filled back in when read.
  return {
    version: PHOTO_VERSION,
    detail,
    charts,
    calculated: formulas,
    minutes: curve.minutes.filter((item) => item.value !== 0),
  };
}

// A period whose photo failed waits this long before another try, so it never holds the rest back.
const PHOTO_RETRY_MS = 6 * 3600_000;
const photoFailures = new Map<string, number>();

async function savePhoto(
  db: Database,
  item: { tenant_id: string; device_id: string; kind: PhotoKind; date: string; start: Date; end: Date },
) {
  const key = `${item.device_id}|${item.kind}|${item.start.getTime()}`;
  const failed = photoFailures.get(key);
  if (failed && Date.now() - failed < PHOTO_RETRY_MS) return false;
  try {
    return await writePhoto(db, item);
  } catch (error) {
    photoFailures.set(key, Date.now());
    // The API's own log is not reachable from outside: the audit trail keeps the reason, where
    // it can be read from the database.
    await db
      .query(
        `INSERT INTO audit_log(tenant_id,actor_email,actor_role,action,target_type,target_id,summary)
         VALUES($1,'sistema@plataforma','master','system.photo_failed','device',$2,$3::jsonb)`,
        [
          item.tenant_id,
          item.device_id,
          JSON.stringify({
            kind: item.kind,
            start: item.start.toISOString(),
            error: error instanceof Error ? error.message.slice(0, 500) : String(error),
          }),
        ],
      )
      .catch(() => undefined);
    return false;
  }
}

async function writePhoto(
  db: Database,
  item: { tenant_id: string; device_id: string; kind: PhotoKind; date: string; start: Date; end: Date },
) {
  const photo = await buildPhoto(db, item.tenant_id, item.device_id, item.kind, item.date, item.start, item.end);
  if (!photo) return false;
  const json = JSON.stringify(photo);
  await db.query(
    `INSERT INTO production_photos(tenant_id,device_id,kind,period_start,period_end,production_date,photo,bytes)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
     ON CONFLICT(device_id,kind,period_start) DO UPDATE SET period_end=EXCLUDED.period_end,
       production_date=EXCLUDED.production_date,photo=EXCLUDED.photo,bytes=EXCLUDED.bytes,created_at=now()`,
    [item.tenant_id, item.device_id, item.kind, item.start, item.end, item.date, json, Buffer.byteLength(json)],
  );
  return true;
}

/**
 * Photographs, a few per run and oldest first, every closed shift, off-shift day and finished
 * production day that has readings and no photo yet (or a photo of a different span: a shift
 * whose end was moved).
 */
export async function captureProductionPhotos(db: Database, now = new Date()) {
  const settled = new Date(now.getTime() - 2 * 60_000);
  const today = plantDate(now);
  const periods = await db.query<{
    tenant_id: string;
    device_id: string;
    kind: 'shift' | 'off_shift';
    production_date: string;
    planned_start: Date;
    planned_end: Date;
  }>(
    `SELECT r.tenant_id,r.device_id,r.kind,r.production_date::text production_date,r.planned_start,r.planned_end
     FROM shift_reports r
     WHERE r.source='auto' AND r.deleted_at IS NULL AND r.kind IN ('shift','off_shift')
       AND r.planned_end<$1
       AND NOT EXISTS (SELECT 1 FROM production_photos p WHERE p.device_id=r.device_id
         AND p.kind=r.kind AND p.period_start=r.planned_start AND p.period_end=r.planned_end
         AND coalesce((p.photo->>'version')::int,1) >= $3)
       AND ${HAS_READINGS_SQL('r.device_id', 'r.planned_start', 'r.planned_end')}
     ORDER BY r.planned_start LIMIT $2`,
    [settled, PHOTO_BATCH, PHOTO_VERSION],
  );
  let written = 0;
  for (const row of periods.rows)
    if (
      await savePhoto(db, {
        tenant_id: row.tenant_id,
        device_id: row.device_id,
        kind: row.kind,
        date: row.production_date,
        start: new Date(row.planned_start),
        end: new Date(row.planned_end),
      })
    )
      written += 1;
  // Whole production days, once every shift of the day is over.
  const days = await db.query<{ tenant_id: string; device_id: string; production_date: string }>(
    `SELECT r.tenant_id,r.device_id,r.production_date::text production_date
     FROM shift_reports r
     WHERE r.source='auto' AND r.deleted_at IS NULL AND r.kind='shift' AND r.production_date<$2
       AND NOT EXISTS (SELECT 1 FROM production_photos p WHERE p.device_id=r.device_id
         AND p.kind='day' AND p.production_date=r.production_date
         AND coalesce((p.photo->>'version')::int,1) >= $4)
       AND ${HAS_READINGS_SQL('r.device_id', 'r.planned_start', 'r.planned_end')}
     GROUP BY r.tenant_id,r.device_id,r.production_date
     HAVING max(r.planned_end)<$1
     ORDER BY r.production_date LIMIT $3`,
    [settled, today, PHOTO_BATCH, PHOTO_VERSION],
  );
  for (const row of days.rows)
    if (
      await savePhoto(db, {
        tenant_id: row.tenant_id,
        device_id: row.device_id,
        kind: 'day',
        date: row.production_date,
        start: plantInstant(row.production_date, '00:00'),
        end: plantInstant(addDays(row.production_date, 1), '00:00'),
      })
    )
      written += 1;
  return written;
}

/** A stored photo with its minute curve filled back to one entry per minute. */
function expandPhoto(photo: { minutes?: Array<{ t: string; value: number }> } & Record<string, unknown>, start: Date, end: Date) {
  const moved = new Map((photo.minutes ?? []).map((item) => [new Date(item.t).getTime(), item.value]));
  const minutes: Array<{ t: string; value: number }> = [];
  for (let at = Math.floor(start.getTime() / 60000) * 60000; at < end.getTime(); at += 60000)
    minutes.push({ t: new Date(at).toISOString(), value: moved.get(at) ?? 0 });
  return { ...photo, minutes };
}

/**
 * A photo read with the card's formulas of today and the HMI variables they need. Photos taken
 * before the formulas were looked for on the production board carry none, and a formula written
 * after a day closed would read nothing; the hourly averages of the HMI are kept forever, so the
 * missing ones are read back for the photo's own period.
 */
async function withFormulas(
  db: Database,
  tenantId: string,
  deviceId: string,
  photo: Record<string, unknown>,
  start: Date,
  end: Date,
) {
  const formulas = await deviceFormulas(db, tenantId, deviceId);
  const charts = (photo.charts ?? {}) as { variables?: Record<string, unknown> };
  const have = charts.variables ?? {};
  const missing = formulaKeys(formulas)
    .split(',')
    .filter((key) => key && !(key in have));
  const read = missing.length
    ? await hourlyVariables(db, tenantId, deviceId, missing.join(','), start, end).catch(() => ({}))
    : {};
  return {
    ...photo,
    calculated: formulas.length ? formulas : (photo.calculated ?? []),
    charts: { ...charts, variables: { ...have, ...read } },
  };
}

export function registerShiftProductionRoutes(app: FastifyInstance, db: Database, access: Access) {
  // One compact query powers the map and the multi-plant board. It deliberately reads the
  // pre-aggregated five-minute buckets: 100 plants still cost one round trip, not 100 boards.
  app.get('/api/operations/overview', async (req) => {
    const current = access.principal(req);
    const deviceIds = await access.accessibleDeviceIds(req);
    const now = new Date();
    const from = plantInstant(plantDate(now), '00:00');
    const result = await db.query<{
      site_id: string;
      site_name: string;
      site_reference: string;
      address: string | null;
      city: string | null;
      region: string | null;
      latitude: number | null;
      longitude: number | null;
      device_id: string;
      device_name: string;
      device_code: string;
      dashboard_id: string | null;
      last_at: Date | string | null;
      last_increment_at: Date | string | null;
      auto: boolean | null;
      product_code: string | null;
      idle_seconds: number | null;
      target_metric: Metric | null;
      target_value: number | null;
      pieces: number;
      pallets: number;
      tons: number;
      producing: number;
      idle: number;
      manual: number;
      readings: Record<string, number>;
      texts: Record<string, string>;
    }>(
      `SELECT s.id site_id,s.name site_name,s.reference site_reference,d.address,d.city,d.state region,
         d.latitude,d.longitude,d.id device_id,d.name device_name,d.device_code,
         (SELECT da.id FROM dashboards da WHERE da.tenant_id=d.tenant_id AND da.device_id=d.id
          ORDER BY da.is_default DESC,da.created_at LIMIT 1) dashboard_id,
         pr.last_at,pr.last_increment_at,pr.auto,pr.product_code,coalesce(ps.idle_seconds,60) idle_seconds,
         ps.target_metric,ps.target_per_shift target_value,
         coalesce(sum(pb.pieces),0) pieces,coalesce(sum(pb.pallets),0) pallets,
         coalesce(sum(pb.tons),0) tons,coalesce(sum(pb.producing_s),0) producing,
         coalesce(sum(pb.idle_s),0) idle,coalesce(sum(pb.manual_s),0) manual,
         coalesce((SELECT jsonb_object_agg(t.key,ns.last_value)
           FROM tags t JOIN telemetry_numeric_state ns ON ns.tag_id=t.id AND ns.device_id=t.device_id
           WHERE t.tenant_id=d.tenant_id AND t.device_id=d.id AND t.enabled=true),'{}'::jsonb) readings,
         -- The variables that are words, the recipe above all: no counter state holds those, so
         -- each one's latest reading is looked up by its own index (samples_tag_time).
         coalesce((SELECT jsonb_object_agg(t.key,x.value_text)
           FROM tags t JOIN LATERAL (
             SELECT s.value_text FROM telemetry_samples s
             WHERE s.tenant_id=t.tenant_id AND s.device_id=t.device_id AND s.tag_id=t.id
               AND s.value_text IS NOT NULL
             ORDER BY s.timestamp DESC,s.id DESC LIMIT 1
           ) x ON true
           WHERE t.tenant_id=d.tenant_id AND t.device_id=d.id AND t.enabled=true
             AND t.data_type IN ('string','text')),'{}'::jsonb) texts
       FROM devices d JOIN sites s ON s.id=d.site_id AND s.tenant_id=d.tenant_id
       LEFT JOIN production_settings ps ON ps.device_id=d.id AND ps.tenant_id=d.tenant_id
       LEFT JOIN production_runtime pr ON pr.device_id=d.id AND pr.tenant_id=d.tenant_id
       LEFT JOIN production_buckets pb ON pb.device_id=d.id AND pb.tenant_id=d.tenant_id
         AND pb.bucket >= $3 AND pb.bucket < $4
       WHERE d.tenant_id=$1 AND d.archived_at IS NULL AND d.enabled=true
         AND ($2::uuid[] IS NULL OR d.id=ANY($2))
       GROUP BY s.id,s.name,s.reference,d.address,d.city,d.state,d.latitude,d.longitude,
         d.id,d.name,d.device_code,pr.last_at,pr.last_increment_at,pr.auto,pr.product_code,
         ps.idle_seconds,ps.target_metric,ps.target_per_shift
       ORDER BY s.name,d.name`,
      [current.tenantId, deviceIds, from, new Date(from.getTime() + DAY_MS)],
    );
    const formulas = await utilizationFormulas(
      db,
      current.tenantId,
      result.rows.map((row) => row.device_id),
    );
    const shiftRows = await db.query<{
      id: string;
      site_id: string;
      name: string;
      weekdays: number[];
      start_time: string;
      end_time: string;
      breaks: Array<{ start: string; end: string }>;
    }>(
      `SELECT id,site_id,name,weekdays,start_time,end_time,breaks FROM site_shifts
       WHERE tenant_id=$1 AND site_id=ANY($2::uuid[]) ORDER BY sort_order,start_time`,
      [current.tenantId, [...new Set(result.rows.map((row) => row.site_id))]],
    );
    const schedule = new Map<string, ShiftDefinition[]>();
    for (const row of shiftRows.rows) {
      const entries = schedule.get(row.site_id) ?? [];
      entries.push({
        id: row.id,
        name: row.name,
        weekdays: row.weekdays.map(Number),
        start: row.start_time,
        end: row.end_time,
        breaks: Array.isArray(row.breaks) ? row.breaks : [],
      });
      schedule.set(row.site_id, entries);
    }
    const siteWindows = new Map(
      [...new Set(result.rows.map((row) => row.site_id))].map((siteId) => [
        siteId,
        expandShifts(
          schedule.get(siteId) ?? DEFAULT_SHIFTS,
          addDays(plantDate(now), -1),
          plantDate(now),
        ),
      ]),
    );
    const boards = await Promise.all(
      result.rows.map((row) => cachedPanelBoard(db, current.tenantId, row.device_id, now)),
    );
    const machines = result.rows.map((row, rowIndex) => {
      const lastAt = row.last_at ? new Date(row.last_at).getTime() : 0;
      const increment = row.last_increment_at ? new Date(row.last_increment_at).getTime() : lastAt;
      let state =
        !lastAt || now.getTime() - lastAt > env.DEVICE_OFFLINE_SECONDS * 1000
          ? 'offline'
          : row.auto === false
            ? 'manual'
            : now.getTime() - increment > Number(row.idle_seconds ?? 60) * 1000
              ? 'idle'
              : 'producing';
      const occurrences = siteWindows.get(row.site_id) ?? [];
      const running = occurrences.find((item) => item.start <= now && now < item.end);
      if (
        state === 'idle' &&
        running?.breaks.some((pause) => pause.start <= now && now < pause.end)
      )
        state = 'pause';
      // Since when the machine has been in this state, so the card can say how long it has been
      // stopped: the last message when it went quiet, the moment the counter's idle limit ran
      // out when it stopped, the last piece when it is producing. Manual carries no moment.
      const idleAt = increment + Number(row.idle_seconds ?? 60) * 1000;
      const stateSince =
        state === 'offline'
          ? lastAt || null
          : state === 'idle' || state === 'pause'
            ? idleAt
            : state === 'producing'
              ? increment || null
              : null;
      const totals = {
        pieces: Number(row.pieces),
        milheiros: Number(row.pieces) / 1000,
        pallets: Number(row.pallets),
        tons: Number(row.tons),
      };
      const metric = row.target_metric ?? (Number(row.pallets) > 0 ? 'pallets' : 'milheiros');
      const actual = metric === 'blocks' ? totals.pieces : totals[metric];
      const elapsed = Number(row.producing) + Number(row.idle);
      const pacePerHour = elapsed > 0 ? actual / (elapsed / 3600) : 0;
      // The rest of today at the day's pace, counted only over the shifts still ahead and without
      // their pauses: a plant with one shift is not projected over the whole 24 hours.
      const today = occurrences.filter((item) => item.productionDate === plantDate(now));
      const remaining = today.reduce(
        (total, item) => total + productiveSecondsIn(productiveWindows(item), now, item.end),
        0,
      );
      return {
        siteId: row.site_id,
        siteName: row.site_name,
        siteReference: row.site_reference,
        location: {
          address: row.address,
          city: row.city,
          state: row.region,
          latitude: row.latitude == null ? null : Number(row.latitude),
          longitude: row.longitude == null ? null : Number(row.longitude),
        },
        deviceId: row.device_id,
        deviceName: row.device_name,
        deviceCode: row.device_code,
        dashboardId: row.dashboard_id,
        state,
        stateSince: stateSince ? new Date(stateSince).toISOString() : null,
        product: row.product_code,
        updatedAt: row.last_at ? new Date(row.last_at).toISOString() : null,
        metric,
        totals,
        target: row.target_value == null ? null : Number(row.target_value) * today.length,
        projection: actual + (pacePerHour / 3600) * remaining,
        pacePerHour,
        // The day's list carries no offline time: a formula reads it as zero here, and the time
        // elapsed as the time it has.
        utilization: utilizationFrom(formulas.get(row.device_id), {
          producing: Number(row.producing),
          idle: Number(row.idle),
          manual: Number(row.manual),
        }),
        readings: row.readings ?? {},
        texts: row.texts ?? {},
        board: boards[rowIndex],
      };
    });
    const rank: Record<string, number> = { offline: 5, manual: 4, idle: 3, pause: 2, producing: 1 };
    const sites = [...new Set(machines.map((item) => item.siteId))].map((siteId) => {
      const children = machines.filter((item) => item.siteId === siteId);
      const first = children[0];
      return {
        id: siteId,
        name: first.siteName,
        reference: first.siteReference,
        state: [...children].sort((a, b) => rank[b.state] - rank[a.state])[0].state,
        machines: children,
      };
    });
    return { generatedAt: now.toISOString(), productionDate: plantDate(now), sites };
  });
  // One plant card: an ordered list of blocks on a 12-column grid, every block a formula.
  const cardSchema = z
    .object({
      version: z.literal(3),
      greenPct: z.number().min(0).max(2),
      yellowPct: z.number().min(0).max(2),
      items: z
        .array(
          z.object({
            id: z.string().min(1).max(80),
            label: z.string().max(60),
            formula: z.string().trim().min(1).max(500),
            unit: z.string().max(20),
            decimals: z.number().int().min(0).max(4),
            colSpan: z.number().int().min(1).max(12),
            rowSpan: z.number().int().min(1).max(6),
          }),
        )
        .min(1)
        .max(16),
    })
    .refine((value) => value.yellowPct <= value.greenPct, {
      message: 'Faixa amarela deve ser menor que a verde',
    })
    .refine((value) => new Set(value.items.map((entry) => entry.id)).size === value.items.length, {
      message: 'Blocos repetidos no cartão',
    });

  app.get('/api/operations/settings', async (req) => {
    const current = access.principal(req);
    // A card's formulas are the plant's own arithmetic: only for whoever can see that device.
    const deviceIds = await access.accessibleDeviceIds(req);
    const [view, cards] = await Promise.all([
      db.query<{ layout_columns: number; default_card: unknown }>(
        'SELECT layout_columns,default_card FROM operation_view_settings WHERE tenant_id=$1',
        [current.tenantId],
      ),
      db.query<{ device_id: string; config: Record<string, unknown> }>(
        `SELECT device_id,config FROM device_operation_cards
         WHERE tenant_id=$1 AND ($2::uuid[] IS NULL OR device_id=ANY($2))`,
        [current.tenantId, deviceIds],
      ),
    ]);
    return {
      layoutColumns: view.rows[0]?.layout_columns ?? 2,
      // The card the group chose as its model, if it chose one: what "Restaurar padrão" brings
      // back. Absent means the built-in layout.
      defaultCard: view.rows[0]?.default_card ?? null,
      cards: Object.fromEntries(cards.rows.map((row) => [row.device_id, row.config])),
    };
  });
  app.patch('/api/operations/settings', async (req, reply) => {
    if (!access.requireMaster(req, reply)) return;
    const current = access.principal(req);
    const body = z
      .object({
        layoutColumns: z.number().int().min(1).max(3).optional(),
        // The card to keep as the group's model, or null to go back to the built-in layout.
        defaultCard: cardSchema.nullable().optional(),
      })
      .refine((value) => value.layoutColumns !== undefined || value.defaultCard !== undefined, {
        message: 'Nada para alterar',
      })
      .parse(req.body);
    // A tenant may have no row yet, so the insert carries whatever the caller did not send.
    await db.query(
      `INSERT INTO operation_view_settings(tenant_id,layout_columns,default_card)
       VALUES($1,coalesce($2,2),$3::jsonb)
       ON CONFLICT(tenant_id) DO UPDATE SET
         layout_columns=coalesce($2,operation_view_settings.layout_columns),
         default_card=CASE WHEN $4::boolean THEN $3::jsonb ELSE operation_view_settings.default_card END,
         updated_at=now()`,
      [
        current.tenantId,
        body.layoutColumns ?? null,
        body.defaultCard === undefined || body.defaultCard === null
          ? null
          : JSON.stringify(body.defaultCard),
        body.defaultCard !== undefined,
      ],
    );
    return body;
  });
  // The plant card on the operations page, laid out like a dashboard: an ordered list of blocks
  // on a 12-column grid. Every block is a formula; a single variable (ihm.* or painel.*) is the
  // simplest one, so a block shows one reading or the plant's own arithmetic.
  app.patch('/api/devices/:id/operation-card', async (req, reply) => {
    if (!access.requireMaster(req, reply)) return;
    const current = access.principal(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = cardSchema.parse(req.body);
    const exists = await db.query(
      'SELECT id FROM devices WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL',
      [current.tenantId, id],
    );
    if (!exists.rows.length) return reply.code(404).send({ error: 'Device not found' });
    await db.query(
      `INSERT INTO device_operation_cards(tenant_id,device_id,config) VALUES($1,$2,$3::jsonb)
       ON CONFLICT(tenant_id,device_id) DO UPDATE SET config=excluded.config,updated_at=now()`,
      [current.tenantId, id, JSON.stringify(body)],
    );
    return body;
  });
  app.get('/api/sites/:id/shifts', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const tenantId = access.principal(req).tenantId;
    const site = await db.query('SELECT id FROM sites WHERE tenant_id=$1 AND id=$2', [
      tenantId,
      id,
    ]);
    if (!site.rows.length) return reply.code(404).send({ error: 'Site not found' });
    return {
      ...(await loadShifts(db, tenantId, id)),
      // How long a stop after the shift may last before the stretched shift closes.
      extensionMinutes: await extensionMinutesOf(db, tenantId, id),
    };
  });

  // Replaces the plant's whole calendar at once, so a half-edited set of shifts never exists.
  app.put('/api/sites/:id/shifts', async (req, reply) => {
    if (!access.requireMaster(req, reply)) return;
    const { id } = z.object({ id: uuid }).parse(req.params);
    const body = z
      .object({
        shifts: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(60),
              weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
              start: time,
              end: time,
              breaks: z
                .array(z.object({ start: time, end: time }))
                .max(12)
                .default([]),
              closeAfterMinutes: z
                .number()
                .int()
                .min(MIN_CLOSE_AFTER_MINUTES, {
                  message: `O turno fecha no mínimo ${MIN_CLOSE_AFTER_MINUTES} minutos depois do fim.`,
                })
                .max(720)
                .optional(),
            }),
          )
          .max(6),
        extensionMinutes: z.number().int().min(0).max(720).optional(),
      })
      .parse(req.body);
    const current = access.principal(req);
    // Migration 057 not applied yet: the shifts are kept, each one's wait is not.
    const closeAfterColumn =
      (
        await db.query(
          `SELECT 1 FROM information_schema.columns
           WHERE table_name='site_shifts' AND column_name='close_after_minutes' LIMIT 1`,
        )
      ).rows.length > 0;
    // Migration 047 not applied yet: the limit cannot be kept, the shifts still are.
    const extensionColumn =
      body.extensionMinutes !== undefined &&
      (
        await db.query(
          `SELECT 1 FROM information_schema.columns
           WHERE table_name='sites' AND column_name='shift_extension_minutes' LIMIT 1`,
        )
      ).rows.length > 0;
    const site = await db.query('SELECT id FROM sites WHERE tenant_id=$1 AND id=$2', [
      current.tenantId,
      id,
    ]);
    if (!site.rows.length) return reply.code(404).send({ error: 'Site not found' });
    const shifts: ShiftDefinition[] = body.shifts.map((shift) => ({
      id: null,
      ...shift,
      weekdays: [...new Set(shift.weekdays)].sort(),
    }));
    const problem = validateShifts(shifts);
    if (problem) return reply.code(400).send({ error: problem });
    await db.transaction(async (sql) => {
      await sql.query('DELETE FROM site_shifts WHERE tenant_id=$1 AND site_id=$2', [
        current.tenantId,
        id,
      ]);
      for (const [index, shift] of shifts.entries()) {
        const values = [
          current.tenantId,
          id,
          shift.name,
          shift.weekdays,
          shift.start,
          shift.end,
          JSON.stringify(shift.breaks),
          index,
        ];
        if (closeAfterColumn)
          await sql.query(
            `INSERT INTO site_shifts(tenant_id,site_id,name,weekdays,start_time,end_time,breaks,sort_order,
               close_after_minutes)
             VALUES($1,$2,$3,$4::smallint[],$5,$6,$7::jsonb,$8,coalesce($9::int,120))`,
            [...values, shift.closeAfterMinutes ?? null],
          );
        else
          await sql.query(
            `INSERT INTO site_shifts(tenant_id,site_id,name,weekdays,start_time,end_time,breaks,sort_order)
             VALUES($1,$2,$3,$4::smallint[],$5,$6,$7::jsonb,$8)`,
            values,
          );
      }
      if (extensionColumn)
        await sql.query('UPDATE sites SET shift_extension_minutes=$3 WHERE tenant_id=$1 AND id=$2', [
          current.tenantId,
          id,
          body.extensionMinutes,
        ]);
      await recordAudit(sql, req, current, {
        action: 'site.shifts.update',
        targetType: 'site',
        targetId: id,
        summary: {
          shifts: shifts.map(
            (shift) =>
              `${shift.name} ${shift.start}-${shift.end}` +
              (shift.closeAfterMinutes != null ? ` fecha +${shift.closeAfterMinutes}min` : ''),
          ),
          extensionMinutes: body.extensionMinutes ?? null,
        },
      });
    });
    return {
      ...(await loadShifts(db, current.tenantId, id)),
      extensionMinutes: await extensionMinutesOf(db, current.tenantId, id),
    };
  });

  app.get('/api/devices/:id/production-config', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    return { ...config, calculated: await deviceFormulas(db, tenantId, id) };
  });

  // Any user of the device may set its production parameters (dashboards can be restored from
  // a snapshot); what deletes or rewrites stored data stays with the master.
  app.patch('/api/devices/:id/production-config', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const body = z
      .object({
        piecesTagId: uuid.nullable(),
        palletsTagId: uuid.nullable(),
        autoTagId: uuid.nullable(),
        idleSeconds: z.number().int().min(5).max(3600),
        weightPerUnitKg: z.number().positive().max(1000).nullable(),
        // Weight per piece read from the HMI (recipe weight); the fixed value is the fallback.
        weightTagId: uuid.nullable().default(null),
        targetMetric: z.enum(['milheiros', 'tons', 'blocks', 'pallets']).nullable(),
        targetPerShift: z.number().positive().max(1e9).nullable(),
        closingMinutes: z.number().int().min(0).max(240).default(30),
        // Target read from the HMI (per product); the fixed target is the fallback.
        targetTagId: uuid.nullable().default(null),
      })
      .parse(req.body);
    if (!body.piecesTagId && !body.palletsTagId)
      return reply.code(400).send({ error: 'Escolha o contador de peças ou o de paletes.' });
    if (body.targetMetric && !body.targetPerShift && !body.targetTagId)
      return reply
        .code(400)
        .send({ error: 'Informe o valor da meta por turno ou a variável da meta na IHM.' });
    if (body.targetMetric === 'tons' && !body.weightPerUnitKg && !body.weightTagId)
      return reply
        .code(400)
        .send({ error: 'Meta em toneladas precisa do peso por peça (variável ou valor fixo).' });
    const current = access.principal(req);
    const tagIds = [
      body.piecesTagId,
      body.palletsTagId,
      body.autoTagId,
      body.weightTagId,
      body.targetTagId,
    ].filter((tag): tag is string => Boolean(tag));
    const owned = await db.query<{ count: number }>(
      'SELECT count(*)::int count FROM tags WHERE tenant_id=$1 AND device_id=$2 AND id=ANY($3::uuid[])',
      [current.tenantId, id, [...new Set(tagIds)]],
    );
    if (owned.rows[0].count !== new Set(tagIds).size)
      return reply.code(400).send({ error: 'Every variable must belong to this device' });
    await db.transaction(async (sql) => {
      await sql.query(
        `INSERT INTO production_settings(device_id,tenant_id,blocks_tag_id,pallets_tag_id,auto_tag_id,
           idle_seconds,weight_per_unit_kg,target_metric,target_per_shift,weight_tag_id,
           closing_minutes,target_tag_id,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
         ON CONFLICT(device_id) DO UPDATE SET blocks_tag_id=EXCLUDED.blocks_tag_id,
           pallets_tag_id=EXCLUDED.pallets_tag_id,auto_tag_id=EXCLUDED.auto_tag_id,
           idle_seconds=EXCLUDED.idle_seconds,weight_per_unit_kg=EXCLUDED.weight_per_unit_kg,
           target_metric=EXCLUDED.target_metric,target_per_shift=EXCLUDED.target_per_shift,
           weight_tag_id=EXCLUDED.weight_tag_id,closing_minutes=EXCLUDED.closing_minutes,
           target_tag_id=EXCLUDED.target_tag_id,updated_at=now()`,
        [
          id,
          current.tenantId,
          body.piecesTagId,
          body.palletsTagId,
          body.autoTagId,
          body.idleSeconds,
          body.weightPerUnitKg,
          body.targetMetric,
          body.targetMetric ? body.targetPerShift : null,
          body.weightTagId,
          body.closingMinutes,
          body.targetMetric ? body.targetTagId : null,
        ],
      );
      await recordAudit(sql, req, current, {
        action: 'device.production_config.update',
        targetType: 'device',
        targetId: id,
        summary: body,
      });
    });
    // The whole stored history is recounted with the new configuration, in the background.
    scheduleProductionRebuild(db, current.tenantId, id, req.log);
    return loadConfig(db, current.tenantId, id);
  });

  /** Whether migration 050 is applied: the tolerance can be saved. */
  const toleranceColumn = async () =>
    (
      await db.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_name='production_settings' AND column_name='adherence_tolerance_minutes'`,
      )
    ).rows.length > 0;

  // What the card's pencil opens with: the formula and the tolerance of the shift times.
  app.get('/api/devices/:id/production-utilization', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const tenantId = access.principal(req).tenantId;
    return {
      formula: (await utilizationFormulas(db, tenantId, [id])).get(id) ?? null,
      tolerance: await adherenceToleranceOf(db, tenantId, id),
      toleranceAvailable: await toleranceColumn(),
    };
  });

  // How "Aproveitamento da máquina" is counted, and the tolerance of "Turno previsto × real",
  // edited from the board's own card. A field left out is kept.
  app.patch('/api/devices/:id/production-utilization', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const body = z
      .object({
        formula: z.string().max(500).nullable().optional(),
        tolerance: z.number().int().min(0).max(120).optional(),
      })
      .parse(req.body);
    const formula = body.formula?.trim() || null;
    const problem = formula ? utilizationFormulaError(formula) : null;
    if (problem) return reply.code(400).send({ error: problem });
    if (body.tolerance !== undefined && !(await toleranceColumn()))
      return reply.code(409).send({
        error: 'A tolerância precisa da migração 050 aplicada no banco.',
      });
    const current = access.principal(req);
    const updated = await db.transaction(async (sql) => {
      const exists = await sql.query(
        'SELECT 1 FROM production_settings WHERE tenant_id=$1 AND device_id=$2',
        [current.tenantId, id],
      );
      if (!exists.rows.length) return false;
      if (body.formula !== undefined)
        await sql.query(
          `UPDATE production_settings SET utilization_formula=$3::jsonb,utilization_basis=NULL,
             updated_at=now()
           WHERE tenant_id=$1 AND device_id=$2`,
          [current.tenantId, id, formula ? JSON.stringify({ formula }) : null],
        );
      if (body.tolerance !== undefined)
        await sql.query(
          `UPDATE production_settings SET adherence_tolerance_minutes=$3,updated_at=now()
           WHERE tenant_id=$1 AND device_id=$2`,
          [current.tenantId, id, body.tolerance],
        );
      await recordAudit(sql, req, current, {
        action: 'device.production_utilization.update',
        targetType: 'device',
        targetId: id,
        summary: {
          ...(body.formula !== undefined ? { formula } : {}),
          ...(body.tolerance !== undefined ? { tolerance: body.tolerance } : {}),
        },
      });
      return true;
    });
    if (!updated)
      return reply
        .code(400)
        .send({ error: 'Configure primeiro o contador de produção do equipamento.' });
    return { formula, tolerance: body.tolerance };
  });

  // The target alone, edited from the production board's "Meta" card: a fixed value or an HMI
  // variable (with the fixed value as fallback). Closed shifts keep the target they had.
  app.patch('/api/devices/:id/production-target', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const body = z
      .object({
        targetMetric: z.enum(['milheiros', 'tons', 'blocks', 'pallets']).nullable(),
        targetPerShift: z.number().positive().max(1e9).nullable(),
        targetTagId: uuid.nullable(),
      })
      .parse(req.body);
    if (body.targetMetric && !body.targetPerShift && !body.targetTagId)
      return reply
        .code(400)
        .send({ error: 'Informe o valor da meta por turno ou a variável da meta na IHM.' });
    const current = access.principal(req);
    const config = await loadConfig(db, current.tenantId, id);
    if (!config || (!config.blocks_tag_id && !config.pallets_tag_id))
      return reply
        .code(400)
        .send({ error: 'Configure primeiro o contador de produção do equipamento.' });
    if (body.targetMetric === 'tons' && !config.weight_per_unit_kg && !config.weight_tag_id)
      return reply
        .code(400)
        .send({ error: 'Meta em toneladas precisa do peso por peça (variável ou valor fixo).' });
    if (body.targetTagId) {
      const tag = await db.query(
        `SELECT 1 FROM tags WHERE tenant_id=$1 AND device_id=$2 AND id=$3 AND data_type='number'`,
        [current.tenantId, id, body.targetTagId],
      );
      if (!tag.rows.length)
        return reply
          .code(400)
          .send({ error: 'A variável da meta precisa ser numérica e deste equipamento.' });
    }
    await db.transaction(async (sql) => {
      await sql.query(
        `UPDATE production_settings SET target_metric=$3,target_per_shift=$4,target_tag_id=$5,
           updated_at=now()
         WHERE tenant_id=$1 AND device_id=$2`,
        [
          current.tenantId,
          id,
          body.targetMetric,
          body.targetMetric ? body.targetPerShift : null,
          body.targetMetric ? body.targetTagId : null,
        ],
      );
      await recordAudit(sql, req, current, {
        action: 'device.production_target.update',
        targetType: 'device',
        targetId: id,
        summary: body,
      });
    });
    return loadConfig(db, current.tenantId, id);
  });

  /**
   * The curve minute by minute over a short window: the 5-minute buckets the board is built
   * from cannot show a stop that lasted two minutes, so a zoomed-in curve reads the counter
   * itself and counts the increments per minute, with the same rules the buckets use.
   */
  app.get('/api/devices/:id/shift-minutes', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({ from: z.iso.datetime(), to: z.iso.datetime(), metric: z.string().optional() })
      .parse(req.query);
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (to <= from) return reply.code(400).send({ error: 'Período inválido' });
    // Four hours of 10-second readings is about 1440 rows: enough for a zoom, cheap to read.
    if (to.getTime() - from.getTime() > 4 * 3600 * 1000)
      return reply.code(400).send({ error: 'Use no máximo 4 horas por vez' });
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    const metric: Metric =
      (query.metric as Metric | undefined) ??
      config.target_metric ??
      (config.blocks_tag_id ? 'milheiros' : 'pallets');
    return minuteCurve(db, tenantId, id, config, metric, from, to);
  });

  /**
   * What is behind each number of the board: production hour by hour, the machine's time in
   * each hour and every pallet with how long it took. Same window as the board.
   */
  /**
   * How often the line stopped, and for how long (migration 032). Seconds were always kept in
   * the buckets; the count never was, and cannot be worked out from seconds. Scheduled breaks
   * are reported apart, because a break is not a failure.
   */
  app.get('/api/devices/:id/stops', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
        days: z.coerce.number().int().min(1).max(180).default(30),
      })
      .parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const to = query.to ?? plantDate(new Date());
    const from = query.from ?? addDays(to, -(query.days - 1));
    const now = new Date();

    /*
     * Only the time inside the shifts counts, exactly as on the production board: the same
     * five-minute buckets read through the same summary, day by day over that day's shifts, so
     * the idle, manual and offline time here are the board's to the minute. A stop is cut to
     * the shifts too: one that began at 16h and lasted until 7h counts only its in-shift part,
     * and one wholly outside the shifts is not a stop of the line. The stored stops are left as
     * they happened; the cut is made when they are read, so past days come out right as well.
     */
    const config = await loadConfig(db, tenantId, id);
    const { shifts } = config
      ? await loadShifts(db, tenantId, config.site_id)
      : { shifts: DEFAULT_SHIFTS };
    const occurrences = config
      ? await workedShifts(db, tenantId, config.site_id, id, shifts, from, to, now)
      : expandShifts(shifts, from, to);
    const closingSeconds = config ? closingSecondsOf(config) : 0;
    const buckets = occurrences.length
      ? await loadBuckets(
          db,
          tenantId,
          id,
          new Date(Math.floor(occurrences[0].start.getTime() / BUCKET_MS) * BUCKET_MS),
          new Date(Math.min(now.getTime(), occurrences.at(-1)!.end.getTime()) + BUCKET_MS),
        )
      : [];
    const dates = [...new Set(occurrences.map((item) => item.productionDate))];
    const spentByDay = new Map<string, Summary>();
    for (const date of dates) {
      const ofDay = occurrences.filter((item) => item.productionDate === date);
      const span = spanOf(ofDay);
      if (span.start > now) continue;
      spentByDay.set(
        date,
        summarize(
          buckets.filter((row) => {
            const at = new Date(row.bucket).getTime();
            return at >= span.start.getTime() && at < span.end.getTime();
          }),
          span,
          ofDay.flatMap(productiveWindows),
          now,
          closingSeconds,
        ),
      );
    }
    const total = (key: 'producing' | 'idle' | 'manual' | 'offline' | 'pieces') =>
      [...spentByDay.values()].reduce((sum, day) => sum + Number(day[key] ?? 0), 0);
    const productive = occurrences.flatMap(productiveWindows);
    const pauses = occurrences.flatMap((item) => item.breaks);

    const raw = await db.query<{
      started_at: Date;
      ended_at: Date | null;
      state: string;
      product_code: string | null;
      during_pause: boolean;
    }>(
      `SELECT started_at,ended_at,state,product_code,during_pause FROM production_stops
       WHERE tenant_id=$1 AND device_id=$2
         AND started_at < $4 AND coalesce(ended_at,now()) > $3
       ORDER BY started_at DESC`,
      [
        tenantId,
        id,
        occurrences[0]?.start ?? plantInstant(from, '00:00'),
        occurrences.at(-1)?.end ?? plantInstant(addDays(to, 1), '00:00'),
      ],
    );
    /*
     * Each stop with the seconds it took inside the shifts (or inside a scheduled pause, for a
     * stop that happened during one); the ones that leave nothing are not stops of the line.
     * The rows are counted the way the ceramist counts stops (stop-consolidation.ts): rows that
     * overlap or are a moment of production apart are one stop, and under three minutes it is a
     * micro-stop, counted apart. The scheduled pauses are left as they are.
     */
    const parts = raw.rows.map((row) => ({
      start: new Date(row.started_at),
      end: row.ended_at ? new Date(row.ended_at) : now,
      open: !row.ended_at,
      state: row.state,
      product: row.product_code,
      planned: row.during_pause,
    }));
    const describe = (
      start: Date,
      end: Date,
      open: boolean,
      state: string,
      product: string | null,
      planned: boolean,
      seconds: number,
      mix: StopMix = [],
    ) => {
      // Its day is the day of the shift it falls in, as on the board.
      const shift = occurrences.find((item) => item.start < end && start < item.end);
      return {
        start,
        end: open ? null : end,
        seconds: Math.round(seconds),
        state,
        product,
        planned,
        micro: !planned && seconds < MINIMUM_SECONDS,
        date: shift?.productionDate ?? plantDate(start),
        mix,
      };
    };
    const stops = [
      ...parts
        .filter((part) => part.planned)
        .map((part) =>
          describe(part.start, part.end, part.open, part.state, part.product, true, productiveSecondsIn(pauses, part.start, part.end)),
        ),
      ...mergeStops(parts.filter((part) => !part.planned), MERGE_GAP_MS, (from, to) =>
        productiveSecondsIn(productive, from, to),
      ).map((stop) =>
        describe(
          stop.start,
          stop.end,
          stop.parts.some((part) => part.open),
          stop.state,
          stop.parts[0].product,
          false,
          stop.covered.reduce((sum, part) => sum + productiveSecondsIn(productive, part.start, part.end), 0),
          mixOf(stop.reasons),
        ),
      ),
    ]
      .filter((stop) => stop.seconds > 0 && stop.date >= from && stop.date <= to)
      .sort((a, b) => b.start.getTime() - a.start.getTime());
    const failures = stops.filter((stop) => !stop.planned && !stop.micro);
    const micro = stops.filter((stop) => stop.micro);

    const byDate = new Map<
      string,
      { stops: number; micro: number; pauses: number; pauseSeconds: number; longest: number }
    >();
    for (const stop of stops) {
      const day = byDate.get(stop.date) ?? { stops: 0, micro: 0, pauses: 0, pauseSeconds: 0, longest: 0 };
      if (stop.planned) {
        day.pauses += 1;
        day.pauseSeconds += stop.seconds;
      } else if (stop.micro) day.micro += 1;
      else {
        day.stops += 1;
        day.longest = Math.max(day.longest, stop.seconds);
      }
      byDate.set(stop.date, day);
    }
    const days = [...new Set([...spentByDay.keys(), ...byDate.keys()])].sort().map((date) => {
      const spent = spentByDay.get(date);
      const counted = byDate.get(date);
      return {
        date,
        stops: counted?.stops ?? 0,
        microStops: counted?.micro ?? 0,
        // The board's own stopped time of that day.
        seconds: Math.round((spent?.idle ?? 0) + (spent?.manual ?? 0) + (spent?.offline ?? 0)),
        pauses: counted?.pauses ?? 0,
        pauseSeconds: counted?.pauseSeconds ?? 0,
        longestSeconds: counted?.longest ?? 0,
      };
    });

    // Each reason: how many times from the stops, how long from the board's own time.
    const seconds: Record<string, number> = {
      idle: total('idle'),
      manual: total('manual'),
      offline: total('offline'),
    };
    const reasons = (['idle', 'manual', 'offline'] as const)
      .map((state) => ({
        state,
        stops: failures.filter((stop) => stop.state === state).length,
        seconds: Math.round(seconds[state]),
      }))
      .filter((reason) => reason.stops > 0 || reason.seconds > 0)
      .sort((a, b) => b.stops - a.stops);

    // The pace the line reaches on a good five minutes, inside the shifts only.
    const full = buckets
      .filter((row) => Number(row.producing_s) >= 285 && Number(row.pieces) > 0)
      .filter((row) => productiveSecondsIn(productive, new Date(row.bucket), new Date(new Date(row.bucket).getTime() + BUCKET_MS)) > 0)
      .map((row) => Number(row.pieces) * 12)
      .sort((a, b) => a - b);
    const reference = full.length
      ? full[Math.min(full.length - 1, Math.floor(0.95 * (full.length - 1)))]
      : null;

    const planned = await db.query<{ seconds: string | null; reports: string }>(
      `SELECT coalesce(sum(planned_seconds),0)::text seconds, count(*)::text reports
       FROM shift_reports
       WHERE tenant_id=$1 AND device_id=$2 AND kind='shift' AND deleted_at IS NULL
         AND production_date BETWEEN $3::date AND $4::date`,
      [tenantId, id, from, to],
    );
    const plannedRow = planned.rows[0];

    return {
      from,
      to,
      time: {
        producing: Math.round(total('producing')),
        idle: Math.round(total('idle')),
        manual: Math.round(total('manual')),
        offline: Math.round(total('offline')),
        pieces: total('pieces'),
        // Pieces per hour the line reaches on a good five minutes; null until there is one.
        reference,
        plannedSeconds: Number(plannedRow?.seconds ?? 0),
        reports: Number(plannedRow?.reports ?? 0),
      },
      // Capped: a ninety-day window on a line that trips often is thousands of rows.
      all: stops.slice(0, 1000).map((stop) => ({
        startedAt: stop.start.toISOString(),
        endedAt: stop.end ? stop.end.toISOString() : null,
        seconds: stop.seconds,
        state: stop.state,
        product: stop.product,
        planned: stop.planned,
        micro: stop.micro,
        date: stop.date,
        // The other reasons inside the same stop, so none is hidden behind the main one.
        mix: stop.mix,
      })),
      // Stops under three minutes, counted apart from the stops.
      micro: { stops: micro.length, seconds: micro.reduce((sum, stop) => sum + stop.seconds, 0) },
      days,
      reasons,
      longest: [...failures]
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, 10)
        .map((stop) => ({
          startedAt: stop.start.toISOString(),
          seconds: stop.seconds,
          state: stop.state,
          product: stop.product,
          mix: stop.mix,
        })),
    };
  });

  app.get('/api/devices/:id/shift-detail', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({
        mode: z.enum(['shift', 'day']).default('shift'),
        // A closed shift of the history asks for its own window.
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        // Variables a calculated field reads, to chart it over time ("cortes por minuto").
        keys: z.string().max(400).optional(),
        // How long each column of the charts covers, in minutes: 5 to 60.
        step: z.coerce
          .number()
          .int()
          .refine((value) => [5, 10, 15, 30, 60].includes(value))
          .default(60),
      })
      .parse(req.query);
    const mode = query.mode;
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    return shiftDetailData(db, tenantId, id, config, {
      mode,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      keys: query.keys,
      step: query.step,
      log: req.log,
    });
  });

  // The live shift board. mode=shift follows the running shift (or the last / next one);
  // mode=day adds up every shift of the current production day.
  app.get('/api/devices/:id/shift-board', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    // A plant with two shifts could only ever reach the running one: the board chose it alone.
    // "shift" names which of the day's shifts to open.
    const { mode, shift } = z
      .object({ mode: z.enum(['shift', 'day']).default('shift'), shift: z.string().optional() })
      .parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    const now = new Date();
    const { shifts, isDefault } = await loadShifts(db, tenantId, config.site_id);
    const today = plantDate(now);
    // A week ahead, so on a weekend the board still shows Monday's shift as the next one.
    const occurrences = await workedShifts(
      db,
      tenantId,
      config.site_id,
      id,
      shifts,
      addDays(today, -1),
      addDays(today, 7),
      now,
    );
    const running = occurrences.find((item) => item.start <= now && now < item.end) ?? null;
    const next = occurrences.find((item) => item.start > now) ?? null;
    const last =
      [...occurrences]
        .reverse()
        .find((item) => item.end <= now && now.getTime() - item.end.getTime() < 12 * 3600 * 1000) ??
      null;
    const state = await currentState(db, id, config.idle_seconds ?? 60, now);
    const configured = Boolean(config.blocks_tag_id || config.pallets_tag_id);
    const base = {
      configured,
      missing: [...(configured ? [] : ['counter']), ...(config.auto_tag_id ? [] : ['auto'])],
      mode,
      defaultShifts: isDefault,
      now: now.toISOString(),
      state: state.state,
      stateSince: state.since,
      product: state.product,
      next: next ? occurrenceJson(next) : null,
    };
    // Every shift of the day being looked at, so the board can offer the choice. One shift means
    // there is nothing to choose and the buttons are not drawn.
    const dayOf = running ?? last ?? next;
    const availableDate = dayOf?.productionDate ?? today;
    const available = occurrences.filter((item) => item.productionDate === availableDate);
    if (mode === 'day') {
      const date = running?.productionDate ?? today;
      const dayOccurrences = occurrences.filter((item) => item.productionDate === date);
      const wholeDay = {
        start: plantInstant(date, '00:00'),
        end: plantInstant(addDays(date, 1), '00:00'),
      };
      // The day is 00:00 to 23:59: everything made in it counts; the shifts' time (as worked)
      // is what the efficiency reads.
      const board = await buildBoard(
        db,
        tenantId,
        id,
        config,
        dayOccurrences,
        wholeDay,
        now,
        wholeDay,
      );
      // Each shift of the day counted on its own, so the day view says what belongs to which
      // instead of one number the plant cannot take apart.
      const perShift = await Promise.all(
        dayOccurrences.map(async (occurrence) => ({
          ...occurrenceJson(occurrence),
          board: await buildBoard(db, tenantId, id, config, [occurrence], occurrence, now),
        })),
      );
      return {
        ...base,
        status: running ? 'running' : dayOccurrences.length ? 'between' : 'no_shift',
        productionDate: date,
        shifts: dayOccurrences.map(occurrenceJson),
        available: available.map(occurrenceJson),
        perShift: perShift.map((item) => ({
          shiftId: item.shiftId,
          name: item.name,
          start: item.start,
          end: item.end,
          totals: item.board?.totals ?? null,
          target: item.board?.target ?? null,
          utilization: item.board?.utilization ?? null,
        })),
        board,
      };
    }
    const chosen = shift ? available.find((item) => item.shiftId === shift) : null;
    const selected = chosen ?? running ?? last ?? next;
    if (!selected)
      return { ...base, status: 'no_shift', productionDate: today, shifts: [], board: null };
    const board = await buildBoard(db, tenantId, id, config, [selected], selected, now);
    return {
      ...base,
      status:
        selected === running
          ? 'running'
          : selected.end <= now
            ? 'finished'
            : 'upcoming',
      productionDate: selected.productionDate,
      shifts: [occurrenceJson(selected)],
      available: available.map(occurrenceJson),
      board,
    };
  });

  /**
   * The shift as it happened against the shift as registered (shift-adherence.ts): real start,
   * pauses and end, read from the stop recorder for any day, today or past, so the board shows it
   * for days photographed before it existed too. start/end narrow it to one shift of the day.
   */
  app.get('/api/devices/:id/shift-adherence', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({ date: z.iso.date(), start: z.iso.datetime().optional(), end: z.iso.datetime().optional() })
      .parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    const from = query.start ? new Date(query.start).getTime() : Number.NEGATIVE_INFINITY;
    const to = query.end ? new Date(query.end).getTime() : Number.POSITIVE_INFINITY;
    const occurrences = (await loadShiftsFor(db, tenantId, config.site_id, query.date)).filter(
      (item) => item.productionDate === query.date && item.start.getTime() < to && item.end.getTime() > from,
    );
    return {
      adherence: await loadAdherence(db, id, occurrences, new Date()),
      tolerance: await adherenceToleranceOf(db, tenantId, id),
    };
  });

  // The photo of one history row, when it has one: the history reads it instead of the readings.
  /**
   * The days this device has a photographed board for: what the board's date picker offers.
   * Only days already closed and photographed are listed, so picking one never shows a gap.
   */
  app.get('/api/devices/:id/production-days', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z.object({ limit: z.coerce.number().int().min(1).max(400).default(120) }).parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const rows = await db.query<{
      production_date: string;
      pieces: string | null;
      pallets: string | null;
      tons: string | null;
      target_metric: string | null;
      target_value: string | null;
    }>(
      `SELECT p.production_date::text,
              sum(r.pieces)::text AS pieces, sum(r.pallets)::text AS pallets, sum(r.tons)::text AS tons,
              max(r.target_metric) AS target_metric, sum(r.target_value)::text AS target_value
       FROM production_photos p
       LEFT JOIN shift_reports r ON r.device_id=p.device_id AND r.tenant_id=p.tenant_id
         AND r.kind='shift' AND r.deleted_at IS NULL AND r.production_date=p.production_date
       WHERE p.tenant_id=$1 AND p.device_id=$2 AND p.kind='day'
       GROUP BY p.production_date
       ORDER BY p.production_date DESC LIMIT $3`,
      [tenantId, id, query.limit],
    );
    return {
      days: rows.rows.map((row) => ({
        date: row.production_date,
        pieces: row.pieces == null ? null : Number(row.pieces),
        pallets: row.pallets == null ? null : Number(row.pallets),
        tons: row.tons == null ? null : Number(row.tons),
        targetMetric: row.target_metric,
        target: row.target_value == null ? null : Number(row.target_value),
      })),
    };
  });

/**
   * The median day of a period, as a curve. A single day compared against another single day is
   * two accidents next to each other; compared against the middle of the last thirty, it says
   * whether today is unusual. Read from the photographs taken when each day closed, so nothing
   * is recomputed and no reading is needed.
   */
  app.get('/api/devices/:id/production-median', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z.object({ days: z.coerce.number().int().min(2).max(400).default(7) }).parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const rows = await db.query<{
      photo: { detail?: { board?: { curve?: Array<{ t?: string; actual: number | null }> } } };
    }>(
      `SELECT photo FROM production_photos
       WHERE tenant_id=$1 AND device_id=$2 AND kind='day'
       ORDER BY production_date DESC LIMIT $3`,
      [tenantId, id, query.days],
    );
    const curves = rows.rows
      .map((row) => row.photo?.detail?.board?.curve ?? [])
      .filter((curve) => curve.length > 0);
    if (!curves.length) return { days: 0, curve: [] };
    const width = Math.max(...curves.map((curve) => curve.length));
    const curve: Array<number | null> = [];
    for (let at = 0; at < width; at += 1) {
      // Only days that reached this point count: a short day must not drag the middle down.
      const values = curves
        .map((day) => day[at]?.actual)
        .filter((value): value is number => typeof value === 'number');
      if (!values.length) {
        curve.push(null);
        continue;
      }
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      curve.push(
        values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2,
      );
    }
    /*
     * The same median by the clock (minutes since the plant's midnight): day charts start where
     * the line started (chartSpanOf), so the n-th point of two days is not the same hour. A day
     * counts from its first point on -- before it, what it had made so far -- until its last.
     */
    const minuteOf = (iso: string) => {
      const local = new Date(new Date(iso).getTime() - 3 * 3600_000);
      return Math.round((local.getUTCHours() * 60 + local.getUTCMinutes()) / 5) * 5;
    };
    const byMinute = new Map<number, number[]>();
    for (const day of curves) {
      const timed = day.filter((point) => point.t && typeof point.actual === 'number');
      if (!timed.length) continue;
      const first = minuteOf(timed[0].t!);
      for (let minute = 0; minute < first; minute += 5)
        byMinute.set(minute, [...(byMinute.get(minute) ?? []), timed[0].actual as number]);
      for (const point of timed) {
        const minute = minuteOf(point.t!);
        byMinute.set(minute, [...(byMinute.get(minute) ?? []), point.actual as number]);
      }
    }
    const points = [...byMinute.entries()]
      .sort(([a], [b]) => a - b)
      .map(([minute, values]) => {
        values.sort((a, b) => a - b);
        const middle = Math.floor(values.length / 2);
        return {
          m: minute,
          value: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2,
        };
      });
    return { days: curves.length, curve, points };
  });

  app.get('/api/devices/:id/production-photo', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({
        date: z.iso.date(),
        kind: z.enum(['shift', 'day', 'off_shift']).default('shift'),
        start: z.iso.datetime({ offset: true }).optional(),
      })
      .parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const start =
      query.kind === 'shift' && query.start ? new Date(query.start) : plantInstant(query.date, '00:00');
    const row = await db.query<{ photo: Record<string, unknown>; period_end: Date }>(
      `SELECT photo,period_end FROM production_photos
       WHERE tenant_id=$1 AND device_id=$2 AND kind=$3 AND period_start=$4`,
      [tenantId, id, query.kind, start],
    );
    if (!row.rows[0]) return { photo: null };
    const end = new Date(row.rows[0].period_end);
    return { photo: await withFormulas(db, tenantId, id, expandPhoto(row.rows[0].photo, start, end), start, end) };
  });

  // Detail of one history row: the board of any shift, day or off-shift day, as it was (a
  // partial snapshot is shown up to the moment it was taken).
  app.get('/api/devices/:id/production-detail', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({
        date: z.iso.date(),
        kind: z.enum(['shift', 'day', 'off_shift']).default('shift'),
        start: z.iso.datetime({ offset: true }).optional(),
        end: z.iso.datetime({ offset: true }).optional(),
      })
      .parse(req.query);
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    return productionDetailData(db, tenantId, id, config, query);
  });

  // History: closed shifts (and off-shift days) of a period, plus the running shift as a
  // provisional row so today's table is never empty mid-shift.
  app.get('/api/devices/:id/shift-reports', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const query = z
      .object({
        from: z.iso.date(),
        to: z.iso.date(),
      })
      .parse(req.query);
    if (query.to < query.from) return reply.code(400).send({ error: 'Período inválido' });
    if (addDays(query.from, 400) < query.to)
      return reply.code(400).send({ error: 'Consulte no máximo 400 dias por vez' });
    const tenantId = access.principal(req).tenantId;
    const config = await loadConfig(db, tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    const reports = await db.query(
      `SELECT id,kind,shift_id,shift_name,production_date::text production_date,planned_start,planned_end,
         planned_seconds,pieces,pallets,tons,producing_s,idle_s,manual_s,offline_s,target_metric,
         target_value,products,closed_at,source
       FROM shift_reports WHERE tenant_id=$1 AND device_id=$2 AND production_date BETWEEN $3 AND $4
         AND deleted_at IS NULL
       ORDER BY planned_start DESC,closed_at DESC LIMIT 3000`,
      [tenantId, id, query.from, query.to],
    );
    const now = new Date();
    const { shifts, isDefault } = await loadShifts(db, tenantId, config.site_id);
    const today = plantDate(now);
    const worked = await workedShifts(
      db,
      tenantId,
      config.site_id,
      id,
      shifts,
      addDays(today, -1),
      today,
      now,
    );
    // The shift running and every shift still waiting to close (it may yet stretch): until its
    // report is written, the history shows it from the readings. With back-to-back shifts the one
    // that just ended waits up to the extension limit while the next one already runs, so both
    // must show, or the ended shift vanishes from the day until its report is written.
    const reach = (await extensionMinutesOf(db, tenantId, config.site_id)) * 60_000;
    const pending = worked.filter(
      (item) =>
        item.start <= now &&
        now.getTime() < closesAt(item, reach) &&
        item.productionDate >= query.from &&
        item.productionDate <= query.to,
    );
    const opens = [];
    for (const running of pending.reverse()) {
      const until = new Date(Math.min(now.getTime(), running.end.getTime()));
      const buckets = await loadBuckets(db, tenantId, id, running.start, until);
      const summary = summarize(
        buckets,
        running,
        productiveWindows(running),
        until,
        closingSecondsOf(config),
      );
      opens.push({
        id: `open-${registeredOf(running).start.getTime()}`,
        kind: 'shift',
        open: true,
        shift_id: isExtra(running) ? null : running.shiftId,
        shift_name: running.name,
        production_date: running.productionDate,
        planned_start: registeredOf(running).start,
        planned_end: registeredOf(running).end,
        planned_seconds: running.plannedSeconds,
        pieces: summary.pieces,
        pallets: summary.pallets,
        tons: summary.tons,
        producing_s: summary.producing,
        idle_s: summary.idle,
        manual_s: summary.manual,
        offline_s: summary.offline,
        target_metric: config.target_metric,
        target_value: (await targetFor(db, tenantId, id, config, now))?.value ?? null,
        products: summary.products,
      });
    }
    // A closed report of an open shift (its end was moved later) is the same shift: only the
    // open row counts until the closer reopens it.
    const startsOfOpen = new Set(opens.map((row) => row.planned_start.getTime()));
    const closed = reports.rows.filter(
      (row) =>
        !(
          row.source === 'auto' &&
          row.kind === 'shift' &&
          startsOfOpen.has(new Date(row.planned_start as Date | string).getTime())
        ),
    );
    return {
      reports: [...opens, ...closed],
      defaultShifts: isDefault,
      shiftNames: shifts.map((shift) => shift.name),
      targetMetric: config.target_metric,
    };
  });

  // "Gerar parcial agora": a snapshot of the running shift up to this moment, kept as a manual
  // row. The target is prorated to the planned time elapsed so the percentage stays fair.
  app.post('/api/devices/:id/shift-reports/snapshot', async (req, reply) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const current = access.principal(req);
    const config = await loadConfig(db, current.tenantId, id);
    if (!config) return reply.code(404).send({ error: 'Device not found' });
    const now = new Date();
    const { shifts } = await loadShifts(db, current.tenantId, config.site_id);
    const today = plantDate(now);
    const running = (
      await workedShifts(db, current.tenantId, config.site_id, id, shifts, addDays(today, -1), today, now)
    ).find((item) => item.start <= now && now < item.end);
    if (!running)
      return reply
        .code(400)
        .send({ error: 'Nenhum turno em andamento agora para gerar a parcial.' });
    const windows = productiveWindows(running);
    const buckets = await loadBuckets(db, current.tenantId, id, running.start, now);
    const summary = summarize(buckets, running, windows, now, closingSecondsOf(config));
    const planned = Math.round(productiveSecondsIn(windows, running.start, now));
    const clockNow = now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Sao_Paulo',
    });
    const perShift = await targetFor(db, current.tenantId, id, config, now);
    const target =
      perShift && running.plannedSeconds > 0
        ? (perShift.value * planned) / running.plannedSeconds
        : null;
    const inserted = await db.transaction(async (sql) => {
      const row = await sql.query<{ id: string }>(
        `INSERT INTO shift_reports(tenant_id,device_id,site_id,kind,source,shift_id,shift_name,
           production_date,planned_start,planned_end,planned_seconds,pieces,pallets,tons,
           producing_s,idle_s,manual_s,offline_s,target_metric,target_value,products)
         VALUES($1,$2,$3,'shift','manual',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)
         RETURNING id`,
        [
          current.tenantId,
          id,
          config.site_id,
          running.shiftId,
          `${running.name} (parcial até ${clockNow})`,
          running.productionDate,
          running.start,
          now,
          planned,
          summary.pieces,
          summary.pallets,
          summary.tons,
          summary.producing,
          summary.idle,
          summary.manual,
          summary.offline,
          target == null ? null : config.target_metric,
          target,
          JSON.stringify(summary.products),
        ],
      );
      await recordAudit(sql, req, current, {
        action: 'shift_report.snapshot',
        targetType: 'device',
        targetId: id,
        summary: { shift: running.name, until: now.toISOString(), pieces: summary.pieces },
      });
      return row.rows[0].id;
    });
    return { id: inserted };
  });

  // "Recalcular período": rebuilds the automatic rows of a range from the production buckets,
  // for instance after wrong readings were wiped. Deleted automatic rows come back too.
  app.post('/api/devices/:id/shift-reports/recalculate', async (req, reply) => {
    if (!access.requireMaster(req, reply)) return;
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const body = z.object({ from: z.iso.date(), to: z.iso.date() }).parse(req.body);
    if (body.to < body.from) return reply.code(400).send({ error: 'Período inválido' });
    if (addDays(body.from, 62) < body.to)
      return reply.code(400).send({ error: 'Recalcule no máximo 62 dias por vez' });
    const current = access.principal(req);
    const written = await recountPeriod(db, current.tenantId, id, body.from, body.to);
    await recordAudit(db, req, current, {
      action: 'shift_report.recalculate',
      targetType: 'device',
      targetId: id,
      summary: { ...body, written },
    });
    return { written };
  });

  // Removing rows hides them (automatic ones are then not written again by the close).
  app.delete('/api/devices/:id/shift-reports', async (req, reply) => {
    if (!access.requireMaster(req, reply)) return;
    const { id } = z.object({ id: uuid }).parse(req.params);
    if (!(await access.requireDevice(req, reply, id))) return;
    const body = z.object({ ids: z.array(uuid).min(1).max(500) }).parse(req.body);
    const current = access.principal(req);
    const removed = await db.transaction(async (sql) => {
      const result = await sql.query(
        `UPDATE shift_reports SET deleted_at=now()
         WHERE tenant_id=$1 AND device_id=$2 AND id=ANY($3::uuid[]) AND deleted_at IS NULL`,
        [current.tenantId, id, body.ids],
      );
      await recordAudit(sql, req, current, {
        action: 'shift_report.delete',
        targetType: 'device',
        targetId: id,
        summary: { ids: body.ids, removed: result.rowCount ?? 0 },
      });
      return result.rowCount ?? 0;
    });
    return { removed };
  });
}
