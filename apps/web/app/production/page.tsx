'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ActionModal } from '../../components/ActionModal';
import { ProductionConfigModal } from '../../components/ProductionConfigModal';
import { HmiCheckModal } from '../../components/HmiCheckModal';
import { DataCheckModal } from '../../components/DataCheckModal';
import {
  photoCalculated,
  photoWindow,
  ShiftBoardView,
  type ShiftBoardResponse,
} from '../../components/ShiftBoard';
import {
  formulaKeys,
  ShiftDetailCharts,
  type CalculatedSetting,
  type DetailData,
} from '../../components/ShiftDetailModal';
import { usePlatform } from '../../components/PlatformShell';
import { MenuIcon, PageChrome } from '../../components/PageChrome';
import { MortarProduction } from '../../components/MortarProduction';
import {
  CeramicProduction,
  CeramicTabs,
  type Against,
  type CeramicTab,
} from '../../components/CeramicProduction';
import { mutate, usePoll, type Device } from '../../components/data';
import { BalanceOverlay } from '../../components/BalanceReport';
import { dailyPages, daySummary, type StopEvent } from '../../components/DailyReport';
import { DaySummaryView } from '../../components/DaySummaryView';
import { DayHero, ScheduleTab, StopsTab, SummaryCards, type DayTab } from '../../components/DayWindow';
import { rowsOf, type Adherence } from '../../components/ShiftAdherence';
import { fileSlug, ReportOverlay } from '../../components/ReportSheets';
import { printReport } from '../../components/printReport';
import {
  duration,
  formatNumber,
  metricInfo,
  type ProductionMetric,
} from '../../components/ShiftBoard';

// Produção: the history page. One row per closed shift (or per day), with the columns the user
// picks, a comparison chart, CSV export and printing. Shift calendars and the production
// configuration of each device are edited here too, away from the operator's panel.

interface Report {
  id: string;
  kind: 'shift' | 'off_shift';
  open?: boolean;
  /** 'auto': written by the shift close; 'manual': a partial someone generated. */
  source?: 'auto' | 'manual';
  shift_name: string;
  production_date: string;
  planned_start: string;
  planned_end: string;
  planned_seconds: number;
  pieces: number;
  pallets: number;
  tons: number;
  producing_s: number;
  idle_s: number;
  manual_s: number;
  offline_s: number;
  target_metric: ProductionMetric | null;
  target_value: number | null;
  products: Array<{ product_code: string; pieces: number; pallets: number; tons: number }>;
}
interface ReportsResponse {
  reports: Report[];
  defaultShifts: boolean;
  shiftNames: string[];
  targetMetric: ProductionMetric | null;
}
interface Row {
  key: string;
  /** Stored report id; null for the running shift and for day totals. */
  id: string | null;
  source: 'auto' | 'manual' | null;
  date: string;
  shift: string;
  start: string | null;
  end: string | null;
  open: boolean;
  offShift: boolean;
  pieces: number;
  milheiros: number;
  pallets: number;
  tons: number;
  producing: number;
  idle: number;
  manual: number;
  offline: number;
  planned: number;
  target: number | null;
  targetMetric: ProductionMetric | null;
  products: Array<{ product_code: string; pieces: number; pallets: number; tons: number }>;
  /**
   * On a day row, the shifts that add up to it.
   *
   * A plant that closes two reports a day reads the day first and the shifts second: 238
   * pallets, and under it 109/129, so the day's number and the split between the turns are
   * one glance apart instead of two rows apart.
   */
  parts: Row[];
}
interface ShiftForm {
  name: string;
  weekdays: number[];
  start: string;
  end: string;
  breaks: Array<{ start: string; end: string }>;
  /** Minutes after the end before the shift's report is written; text while it is typed. */
  closeAfter: string;
}

/** The least a shift may wait after its end before it closes (MIN_CLOSE_AFTER_MINUTES). */
const MIN_CLOSE_AFTER = 15;

const WEEKDAYS =['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const COLUMNS_KEY = 'everlenz-production-columns';
const PERIODS = [
  ['today', 'Hoje'],
  ['7d', '7 dias'],
  ['week', 'Semana'],
  ['month', 'Mês'],
  ['year', 'Ano'],
  ['custom', 'Personalizado'],
] as const;
type Period = (typeof PERIODS)[number][0];
type GoalStatus = 'met' | 'near' | 'missed' | 'running' | 'no-target' | 'none';
const GOAL_LEGEND: Array<[GoalStatus, string]> = [
  ['met', 'bateu a meta'],
  ['near', '90% ou mais'],
  ['missed', 'abaixo de 90%'],
  ['running', 'em andamento'],
  ['no-target', 'sem meta'],
  ['none', 'sem turno'],
];

function plantToday() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}
function shiftDay(date: string, days: number) {
  const parsed = new Date(`${date}T12:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
/** 0 = Sunday … 6 = Saturday, for a plant date (YYYY-MM-DD). */
function weekdayOf(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}
function brDate(date: string) {
  return date.split('-').reverse().join('/');
}
function clockOf(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Sao_Paulo',
      })
    : '—';
}
function metricOf(row: Row, metric: ProductionMetric) {
  if (metric === 'milheiros') return row.milheiros;
  if (metric === 'tons') return row.tons;
  if (metric === 'blocks') return row.pieces;
  return row.pallets;
}
function utilization(row: Row) {
  return row.producing + row.idle > 0 ? row.producing / (row.producing + row.idle) : null;
}
function attainment(row: Row) {
  return row.target && row.targetMetric ? metricOf(row, row.targetMetric) / row.target : null;
}

function toRow(report: Report): Row {
  return {
    key: report.id,
    id: report.open ? null : report.id,
    source: report.open ? null : (report.source ?? 'auto'),
    date: report.production_date,
    parts: [],
    shift: report.shift_name,
    start: report.kind === 'shift' ? report.planned_start : null,
    end: report.kind === 'shift' ? report.planned_end : null,
    open: Boolean(report.open),
    offShift: report.kind === 'off_shift',
    pieces: Number(report.pieces),
    milheiros: Number(report.pieces) / 1000,
    pallets: Number(report.pallets),
    tons: Number(report.tons),
    producing: Number(report.producing_s),
    idle: Number(report.idle_s),
    manual: Number(report.manual_s),
    offline: Number(report.offline_s),
    planned: Number(report.planned_seconds),
    target: report.target_value == null ? null : Number(report.target_value),
    targetMetric: report.target_metric,
    products: Array.isArray(report.products) ? report.products : [],
  };
}

function groupByDay(rows: Row[]): Row[] {
  const days = new Map<string, Row>();
  for (const row of rows) {
    // A partial repeats production of its own shift.
    if (row.source === 'manual') continue;
    const day = days.get(row.date) ?? {
      ...row,
      key: row.date,
      id: null,
      source: null,
      shift: '',
      start: null,
      end: null,
      open: false,
      offShift: false,
      pieces: 0,
      milheiros: 0,
      pallets: 0,
      tons: 0,
      producing: 0,
      idle: 0,
      manual: 0,
      offline: 0,
      planned: 0,
      target: null,
      products: [],
      parts: [],
    };
    day.parts.push(row);
    day.pieces += row.pieces;
    day.milheiros += row.milheiros;
    day.pallets += row.pallets;
    day.tons += row.tons;
    day.producing += row.producing;
    day.idle += row.idle;
    day.manual += row.manual;
    day.offline += row.offline;
    day.planned += row.planned;
    day.open ||= row.open;
    if (row.target != null) {
      day.target = (day.target ?? 0) + row.target;
      day.targetMetric = row.targetMetric;
    }
    // Named in the order the day ran them, not in the order the rows arrived.
    day.shift = [
      ...new Set(
        [...day.parts]
          .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
          .map((part) => part.shift),
      ),
    ].join(', ');
    for (const product of row.products) {
      const existing = day.products.find((item) => item.product_code === product.product_code);
      if (existing) {
        existing.pieces += product.pieces;
        existing.pallets += product.pallets;
        existing.tons += product.tons;
      } else day.products.push({ ...product });
    }
    days.set(row.date, day);
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** "109/129": the same number, shift by shift, in the order the day ran. */
function splitOf(row: Row, of: (part: Row) => string) {
  if (row.parts.length < 2) return null;
  return [...row.parts]
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
    .map(of)
    .join('/');
}

const COLUMNS: Array<{
  id: string;
  label: string;
  initial: boolean;
  numeric?: boolean;
  value: (row: Row) => string;
  /** Shown under the value on a day row, when the day has more than one shift. */
  split?: (row: Row) => string | null;
  csv?: (row: Row) => string;
}> = [
  { id: 'date', label: 'Data', initial: true, value: (row) => brDate(row.date) },
  {
    id: 'shift',
    label: 'Turno',
    initial: true,
    value: (row) => row.shift + (row.open ? ' (em andamento)' : ''),
  },
  {
    id: 'window',
    label: 'Horário',
    initial: true,
    value: (row) => (row.start ? `${clockOf(row.start)}–${clockOf(row.end)}` : '—'),
  },
  {
    id: 'milheiros',
    label: 'Milheiros',
    initial: true,
    numeric: true,
    value: (row) => formatNumber(row.milheiros, 2),
    split: (row) => splitOf(row, (part) => formatNumber(part.milheiros, 2)),
  },
  {
    id: 'pieces',
    label: 'Peças',
    initial: true,
    numeric: true,
    value: (row) => formatNumber(row.pieces),
    split: (row) => splitOf(row, (part) => formatNumber(part.pieces)),
  },
  {
    id: 'pallets',
    label: 'Paletes',
    initial: false,
    numeric: true,
    value: (row) => formatNumber(row.pallets),
    split: (row) => splitOf(row, (part) => formatNumber(part.pallets)),
  },
  {
    id: 'tons',
    label: 'Toneladas',
    initial: false,
    numeric: true,
    value: (row) => formatNumber(row.tons, 2),
    split: (row) => splitOf(row, (part) => formatNumber(part.tons, 2)),
  },
  {
    id: 'target',
    label: 'Meta',
    initial: true,
    numeric: true,
    value: (row) =>
      row.target != null && row.targetMetric
        ? `${formatNumber(row.target, metricInfo[row.targetMetric].decimals)} ${metricInfo[row.targetMetric].unit}`
        : '—',
  },
  {
    id: 'attainment',
    label: '% da meta',
    initial: true,
    numeric: true,
    value: (row) => {
      const value = attainment(row);
      return value == null ? '—' : `${formatNumber(value * 100)}%`;
    },
  },
  {
    id: 'utilization',
    label: 'Aproveitamento',
    initial: true,
    numeric: true,
    value: (row) => {
      const value = utilization(row);
      return value == null ? '—' : `${formatNumber(value * 100)}%`;
    },
  },
  {
    id: 'producing',
    label: 'Produzindo',
    initial: true,
    numeric: true,
    value: (row) => duration(row.producing),
    csv: (row) => formatNumber(row.producing / 60),
  },
  {
    id: 'idle',
    label: 'Ociosa',
    initial: true,
    numeric: true,
    value: (row) => duration(row.idle),
    csv: (row) => formatNumber(row.idle / 60),
  },
  {
    id: 'manual',
    label: 'Manual / parada',
    initial: false,
    numeric: true,
    value: (row) => duration(row.manual),
    csv: (row) => formatNumber(row.manual / 60),
  },
  {
    id: 'offline',
    label: 'Sem comunicação',
    initial: false,
    numeric: true,
    value: (row) => duration(row.offline),
    csv: (row) => formatNumber(row.offline / 60),
  },
  {
    id: 'planned',
    label: 'Tempo planejado',
    initial: false,
    numeric: true,
    value: (row) => duration(row.planned),
    csv: (row) => formatNumber(row.planned / 60),
  },
  {
    id: 'product',
    label: 'Produto principal',
    initial: false,
    value: (row) =>
      [...row.products].sort((a, b) => b.pieces - a.pieces || b.pallets - a.pallets)[0]
        ?.product_code ?? '—',
  },
];

function download(name: string, content: string) {
  // Excel in Portuguese opens ";"-separated files with decimal commas directly; the BOM keeps accents.
  const blob = new Blob(['﻿', content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  // Firefox and phone browsers ignore a click on a link outside the page, and revoking the
  // address in the same tick cancels the download before it starts.
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

/** One CSV cell: ";" separates columns, so it never goes inside one. */
const cell = (value: string | number | null | undefined) =>
  String(value ?? '').replace(/[;\r\n]+/g, ' ');

function ProductionPage() {
  const { user } = usePlatform();
  const search = useSearchParams();
  const devices = usePoll<Device[]>('/devices?limit=200&offset=0', 60000);
  const [deviceId, setDeviceId] = useState(search.get('device') ?? '');
  const [balanceOpen, setBalanceOpen] = useState(false);
  // The page opens on the month so far: what the plant wants to know first.
  const [from, setFrom] = useState(() => `${plantToday().slice(0, 8)}01`);
  const [to, setTo] = useState(plantToday);
  const [period, setPeriod] = useState<Period>('month');
  const [tab, setTab] = useState<CeramicTab>('summary');
  const [against, setAgainst] = useState<Against>('previous');
  const [view, setView] = useState<'shift' | 'day'>('shift');
  const [shiftFilter, setShiftFilter] = useState('');
  const [includeOffShift, setIncludeOffShift] = useState(true);
  // The row whose details are open (board of that shift or day, products).
  // The view goes with it: a day opened from the summary calendar is a day, whatever the list shows.
  const [detail, setDetail] = useState<{ row: Row; view: 'shift' | 'day' } | null>(null);
  const [columns, setColumns] = useState<string[]>(() =>
    COLUMNS.filter((column) => column.initial).map((column) => column.id),
  );
  const [choosingColumns, setChoosingColumns] = useState(false);
  const [editingShifts, setEditingShifts] = useState(false);
  const [editingConfig, setEditingConfig] = useState(false);
  const [checkingHmi, setCheckingHmi] = useState(false);
  const [checkingData, setCheckingData] = useState(false);
  // Row maintenance (master): partial snapshot, rebuild of automatic rows, removal.
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<'delete' | 'recalculate' | null>(null);
  const [actionError, setActionError] = useState('');
  const [generating, setGenerating] = useState(false);
  const canMaintain = user.role === 'master';

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? 'null');
      if (Array.isArray(saved) && saved.length) setColumns(saved);
    } catch {
      // Keeps the defaults.
    }
  }, []);
  useEffect(() => {
    if (!deviceId && devices.data?.[0]) setDeviceId(devices.data[0].id);
  }, [devices.data, deviceId]);
  async function generateSnapshot() {
    setGenerating(true);
    setActionError('');
    try {
      await mutate(`/devices/${deviceId}/shift-reports/snapshot`, 'POST');
      await reports.refresh();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : 'Falha ao gerar a parcial.');
    } finally {
      setGenerating(false);
    }
  }
  async function recalculate() {
    await mutate(`/devices/${deviceId}/shift-reports/recalculate`, 'POST', { from, to });
    setSelected([]);
    await reports.refresh();
  }
  async function deleteSelected() {
    await mutate(`/devices/${deviceId}/shift-reports`, 'DELETE', { ids: selected });
    setSelected([]);
    await reports.refresh();
  }
  function toggleColumn(id: string) {
    const next = columns.includes(id) ? columns.filter((item) => item !== id) : [...columns, id];
    setColumns(next);
    try {
      localStorage.setItem(COLUMNS_KEY, JSON.stringify(next));
    } catch {
      // Private mode: the choice lasts for this visit.
    }
  }

  const device = devices.data?.find((item) => item.id === deviceId) ?? null;
  const reports = usePoll<ReportsResponse>(
    deviceId ? `/devices/${deviceId}/shift-reports?from=${from}&to=${to}` : null,
    60000,
  );
  // Points the production check left for the master to decide (production-audit.ts).
  const openChecks = usePoll<Array<{ status: string; kind: string }>>(
    canMaintain && deviceId
      ? `/devices/${deviceId}/production-anomalies?from=${shiftDay(plantToday(), -29)}&to=${plantToday()}`
      : null,
    600000,
  );
  const toDecide = (openChecks.data ?? []).filter(
    (item) => item.status === 'open' && item.kind !== 'refused_step',
  ).length;
  const shiftRows = useMemo(
    () =>
      (reports.data?.reports ?? [])
        .map(toRow)
        .filter((row) => includeOffShift || !row.offShift)
        .filter((row) => !shiftFilter || row.shift === shiftFilter),
    [reports.data, includeOffShift, shiftFilter],
  );
  const rows = view === 'day' ? groupByDay(shiftRows) : shiftRows;
  // A partial generated by hand repeats production of its shift: it is listed, never added.
  const totals = rows.filter((row) => row.source !== 'manual').reduce(
    (sum, row) => ({
      milheiros: sum.milheiros + row.milheiros,
      pieces: sum.pieces + row.pieces,
      pallets: sum.pallets + row.pallets,
      tons: sum.tons + row.tons,
      producing: sum.producing + row.producing,
      idle: sum.idle + row.idle,
      target: sum.target + (row.target ?? 0),
      achieved:
        sum.achieved + (row.target && row.targetMetric ? metricOf(row, row.targetMetric) : 0),
    }),
    { milheiros: 0, pieces: 0, pallets: 0, tons: 0, producing: 0, idle: 0, target: 0, achieved: 0 },
  );
  const visible = COLUMNS.filter((column) => columns.includes(column.id));
  const selectable = view === 'shift' ? rows.flatMap((row) => (row.id ? [row.id] : [])) : [];
  // Target calendar: one square per day of the period, coloured by whether the day's target
  // (the sum of its shifts' targets) was met. Partial snapshots would count a shift twice.
  const goalDays = useMemo(() => {
    const byDate = new Map<
      string,
      { target: number; achieved: number; metric: ProductionMetric | null; open: boolean }
    >();
    for (const row of shiftRows) {
      if (row.offShift || row.source === 'manual') continue;
      const day = byDate.get(row.date) ?? { target: 0, achieved: 0, metric: null, open: false };
      if (row.target && row.targetMetric) {
        day.target += row.target;
        day.achieved += metricOf(row, row.targetMetric);
        day.metric = row.targetMetric;
      }
      day.open = day.open || row.open;
      byDate.set(row.date, day);
    }
    const days: Array<{
      date: string;
      status: GoalStatus;
      ratio: number | null;
      target: number;
      achieved: number;
      metric: ProductionMetric | null;
    }> = [];
    for (let date = from; date <= to && days.length < 400; date = shiftDay(date, 1)) {
      const day = byDate.get(date);
      const ratio = day && day.target > 0 ? day.achieved / day.target : null;
      const status: GoalStatus = !day
        ? 'none'
        : ratio == null
          ? 'no-target'
          : ratio >= 1
            ? 'met'
            : day.open
              ? 'running'
              : ratio >= 0.9
                ? 'near'
                : 'missed';
      days.push({
        date,
        status,
        ratio,
        target: day?.target ?? 0,
        achieved: day?.achieved ?? 0,
        metric: day?.metric ?? null,
      });
    }
    return days;
  }, [shiftRows, from, to]);
  const goalSize = goalDays.length <= 14 ? 'large' : goalDays.length <= 62 ? 'medium' : 'small';
  // The year grid runs by week (columns) and weekday (rows): blanks until the first weekday.
  const goalLead = goalSize === 'small' && goalDays[0] ? weekdayOf(goalDays[0].date) : 0;

  function choosePeriod(next: Period) {
    setPeriod(next);
    if (next === 'custom') return;
    const today = plantToday();
    setTo(today);
    if (next === 'today') setFrom(today);
    if (next === '7d') setFrom(shiftDay(today, -6));
    // The week starts on Monday.
    if (next === 'week') setFrom(shiftDay(today, -((weekdayOf(today) + 6) % 7)));
    if (next === 'month') setFrom(`${today.slice(0, 8)}01`);
    if (next === 'year') setFrom(`${today.slice(0, 4)}-01-01`);
  }

  function exportCsv() {
    // One line per product: the quantities of that product, the rest of the shift (or day)
    // repeated, so a spreadsheet can filter and sum by product.
    const quantities = new Set(['milheiros', 'pieces', 'pallets', 'tons']);
    const columns = visible.filter((column) => column.id !== 'product');
    const productAt = columns.findIndex((column) => column.id === 'shift') + 1;
    const clean = (text: string) => text.replace(/;/g, ',');
    const headerCells = columns.map((column) => column.label);
    headerCells.splice(productAt, 0, 'Produto');
    const header = headerCells.join(';');
    const lines = rows.flatMap((row) =>
      (row.products.length ? row.products : [null]).map((product) => {
        const own = product
          ? {
              ...row,
              pieces: Number(product.pieces),
              milheiros: Number(product.pieces) / 1000,
              pallets: Number(product.pallets),
              tons: Number(product.tons),
            }
          : row;
        const cells = columns.map((column) =>
          clean((column.csv ?? column.value)(quantities.has(column.id) ? own : row)),
        );
        cells.splice(productAt, 0, clean(product?.product_code ?? '—'));
        return cells.join(';');
      }),
    );
    download(
      `producao-${device?.device_code ?? 'equipamento'}-${from}-a-${to}.csv`,
      [header, ...lines].join('\r\n'),
    );
  }

  // The header actions, shown as buttons on a computer and in the "Ações" sheet on a phone.
  const actions = (
    <>
      {/* The report of what is on screen (tab, period, machine), on paper or as PDF. */}
      <button type="button" className="production-print" onClick={() => printReport()}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9V3h12v6" />
          <rect x="3" y="9" width="18" height="8" rx="2" />
          <path d="M6 14h12v7H6z" />
        </svg>
        Imprimir / PDF
      </button>
      {/* The month on five A4 sheets over the page, straight to the print dialog (share on a phone). */}
      <button type="button" className="production-balance" onClick={() => setBalanceOpen(true)}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6M8 17v-3M12 17v-6M16 17v-4" />
        </svg>
        Balanço do mês
      </button>
      {/* The plant's calendar affects every machine: master only. */}
      {user.role === 'master' && (
        <button onClick={() => setEditingShifts(true)}>
          <MenuIcon d="M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" />
          Turnos da fábrica
        </button>
      )}
      <button onClick={() => setEditingConfig(true)}>
        <MenuIcon d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
        Configurar equipamento
      </button>
      <button onClick={() => setCheckingHmi(true)}>
        <MenuIcon d="M4 4h16v12H4zM8 20h8M12 16v4" />
        Conferir com a IHM
      </button>
      {canMaintain && (
        <button onClick={() => setCheckingData(true)}>
          <MenuIcon d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4" />
          Verificar dados
        </button>
      )}
    </>
  );

  // A mortar line has its own production page: bags, spouts, mix and stock, by day, week or month.
  // Its picker lists the other machines too, or a mixed plant could never leave it.
  if (device?.site_segment === 'argamassa')
    return (
      <MortarProduction
        key={device.id}
        initialLine={device.id}
        others={(devices.data ?? []).filter((item) => item.site_segment !== 'argamassa')}
        onPickOther={setDeviceId}
      />
    );
  return (
    <>
      {/* As on the panel: the title lives in the top bar and the page's actions behind one "Ações"
          button (top bar on a computer, middle of the bottom bar on a phone), so the tabs and the
          numbers are the first thing on screen. The big heading is kept for paper only. */}
      <PageChrome eyebrow="PRODUÇÃO" title="Histórico de produção" actions={device ? actions : null} />
      {balanceOpen && deviceId && (
        <BalanceOverlay deviceId={deviceId} initialMonth={from.slice(0, 7)} onClose={() => setBalanceOpen(false)} />
      )}
      <div className="heading production-heading">
        <div>
          <div className="eyebrow">PRODUÇÃO</div>
          <h1>Histórico de produção</h1>
          <p>O que, quanto e quando cada turno produziu, com meta e aproveitamento da máquina.</p>
        </div>
      </div>

      {/* On paper the filters are gone: the sheet still says what it shows. */}
      {device && (
        <p className="print-only production-print-scope">
          {device.name} · {device.site_name} · {brDate(from)} a {brDate(to)}
          {shiftFilter ? ` · ${shiftFilter}` : ''}
        </p>
      )}

      <CeramicTabs tab={tab} onPick={setTab} />

      {/* The filters follow the mortar page: a select for the machine, pills for the rest. */}
      <section className="card mp-filters production-filters">
        <label className="field pf-device">
          Equipamento
          <select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>
            {devices.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.site_name}
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          Período
          <div className="widget-period" role="group" aria-label="Período">
            {PERIODS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={period === id ? 'active' : ''}
                onClick={() => choosePeriod(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {period === 'custom' && (
          <div className="mp-dates">
            <label className="field">
              De
              <input
                type="date"
                value={from}
                max={to}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className="field">
              Até
              <input
                type="date"
                value={to}
                min={from}
                max={plantToday()}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
          </div>
        )}
        {((reports.data?.shiftNames.length ?? 0) > 1 || shiftFilter !== '') && (
          <div className="field">
            Turno
            <div className="widget-period" role="group" aria-label="Turno">
              {['', ...(reports.data?.shiftNames ?? [])].map((name) => (
                <button
                  key={name || 'all'}
                  type="button"
                  className={shiftFilter === name ? 'active' : ''}
                  onClick={() => setShiftFilter(name)}
                >
                  {name || 'Todos'}
                </button>
              ))}
            </div>
          </div>
        )}
        {tab === 'days' ? (
          <div className="field">
            Agrupar por
            <div className="widget-period" role="group" aria-label="Agrupar por">
              <button type="button" className={view === 'shift' ? 'active' : ''} onClick={() => setView('shift')}>
                Turno
              </button>
              <button type="button" className={view === 'day' ? 'active' : ''} onClick={() => setView('day')}>
                Dia
              </button>
            </div>
          </div>
        ) : (
          <div className="field">
            Comparar com
            <div className="widget-period" role="group" aria-label="Comparar com">
              {(
                [
                  ['previous', 'Período anterior'],
                  ['year', 'Ano anterior'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={against === id ? 'active' : ''}
                  onClick={() => setAgainst(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="production-check">
          <input
            type="checkbox"
            checked={includeOffShift}
            onChange={(event) => setIncludeOffShift(event.target.checked)}
          />
          Incluir fora de turno
        </label>
      </section>

      {reports.data?.defaultShifts && (
        <div className="notice">
          <b>Turno padrão em uso</b>
          Esta fábrica ainda não tem turnos cadastrados: a produção está sendo contada como um
          turno, de segunda a sexta, das 07:00 às 17:00.
          {user.role === 'master' && ' Cadastre os turnos reais em "Turnos da fábrica".'}
        </div>
      )}
      {toDecide > 0 && (
        <button type="button" className="notice data-check-notice" onClick={() => setCheckingData(true)}>
          <b>Dados para conferir</b>
          A verificação automática encontrou {toDecide} ponto(s) na contagem dos últimos 30 dias que
          precisam da sua decisão. Clique para ver.
        </button>
      )}
      {reports.error && <div className="error-banner">{reports.error}</div>}

      {device && (
        <CeramicProduction
          tab={tab}
          deviceId={device.id}
          siteId={device.site_id}
          rows={shiftRows}
          from={from}
          to={to}
          against={against}
          onDay={(date) => {
            const day = groupByDay(shiftRows).find((row) => row.date === date);
            if (day) setDetail({ row: day, view: 'day' });
          }}
          daysTab={
            <>
            <section className="production-totals">
              <div>
                <span>Milheiros</span>
                <b>{formatNumber(totals.milheiros, 1)}</b>
              </div>
              <div>
                <span>Peças</span>
                <b>{formatNumber(totals.pieces)}</b>
              </div>
              <div>
                <span>Paletes</span>
                <b>{formatNumber(totals.pallets)}</b>
              </div>
              <div>
                <span>Toneladas</span>
                <b>{formatNumber(totals.tons, 1)}</b>
              </div>
              <div>
                <span>Aproveitamento</span>
                <b>
                  {totals.producing + totals.idle > 0
                    ? `${formatNumber((totals.producing / (totals.producing + totals.idle)) * 100)}%`
                    : '—'}
                </b>
              </div>
              <div>
                <span>% da meta</span>
                <b>
                  {totals.target > 0 ? `${formatNumber((totals.achieved / totals.target) * 100)}%` : '—'}
                </b>
              </div>
            </section>
      
            {deviceId && (
              <section className={`card goal-calendar ${goalSize}`}>
                <div className="goal-calendar-head">
                  <span className="shift-section-title">Meta por dia</span>
                  <span className="goal-legend">
                    {GOAL_LEGEND.map(([status, label]) => (
                      <span key={status}>
                        <i data-goal={status} />
                        {label}
                      </span>
                    ))}
                  </span>
                </div>
                {/* A new period is loading: keep the strip in place with a spinner. */}
                {!reports.data ? (
                  <div className="goal-loading">
                    <span className="detail-spinner" aria-label="Carregando" />
                  </div>
                ) : (
                  <div className="goal-days">
                    {Array.from({ length: goalLead }, (_, index) => (
                      <span key={`blank-${index}`} className="goal-day blank" />
                    ))}
                    {goalDays.map((day) => {
                      const unit = day.metric ? metricInfo[day.metric] : null;
                      const amounts =
                        unit && day.ratio != null
                          ? `${formatNumber(day.achieved, unit.decimals)} de ${formatNumber(day.target, unit.decimals)} ${unit.unit}`
                          : null;
                      const label =
                        day.status === 'none'
                          ? 'sem turno registrado'
                          : amounts
                            ? `${amounts} (${formatNumber((day.ratio ?? 0) * 100)}%)`
                            : 'sem meta';
                      return (
                        <div
                          key={day.date}
                          className="goal-day"
                          data-goal={day.status}
                          // Big cards already show the numbers; small squares show them on hover.
                          title={
                            goalSize === 'large'
                              ? `${WEEKDAYS[weekdayOf(day.date)]} ${brDate(day.date)} · ${label}`
                              : undefined
                          }
                          data-tip={
                            goalSize === 'large'
                              ? undefined
                              : `${WEEKDAYS[weekdayOf(day.date)]} ${brDate(day.date)} · ${label}`
                          }
                        >
                          {goalSize === 'large' ? (
                            <>
                              <span className="goal-date">
                                {WEEKDAYS[weekdayOf(day.date)]} {brDate(day.date).slice(0, 5)}
                              </span>
                              <b>{day.ratio == null ? '—' : `${formatNumber(day.ratio * 100)}%`}</b>
                              <small>
                                {amounts ?? (day.status === 'none' ? 'sem turno' : 'sem meta')}
                              </small>
                            </>
                          ) : goalSize === 'medium' ? (
                            <span>{Number(day.date.slice(8))}</span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
      
            <section className="card">
              <div className="production-table-bar">
                <strong>
                  {rows.length} {view === 'day' ? 'dia(s)' : 'registro(s)'}
                </strong>
                <div className="production-table-actions">
                  <div className="production-columns">
                    <button onClick={() => setChoosingColumns(!choosingColumns)}>Colunas</button>
                    {choosingColumns && (
                      <div className="production-columns-menu">
                        {COLUMNS.map((column) => (
                          <label key={column.id}>
                            <input
                              type="checkbox"
                              checked={columns.includes(column.id)}
                              onChange={() => toggleColumn(column.id)}
                            />
                            {column.label}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <button onClick={exportCsv} disabled={!rows.length}>
                    Exportar CSV
                  </button>
                  <button onClick={() => printReport()} disabled={!rows.length}>
                    Imprimir / PDF
                  </button>
                  {deviceId && (
                    <>
                      <button disabled={generating} onClick={() => void generateSnapshot()}>
                        {generating ? 'Gerando…' : 'Gerar parcial agora'}
                      </button>
                      {/* Rewriting or removing stored rows stays with the master. */}
                      {canMaintain && (
                        <button onClick={() => setConfirming('recalculate')}>Recalcular período</button>
                      )}
                      {canMaintain && view === 'shift' && (
                        <button
                          className="danger-text"
                          disabled={!selected.length}
                          onClick={() => setConfirming('delete')}
                        >
                          Excluir selecionadas{selected.length ? ` (${selected.length})` : ''}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {actionError && <div className="form-error">{actionError}</div>}
              <div className="production-source-legend">
                <span>
                  <i className="source-dot auto" /> gerada pelo sistema
                </span>
                <span>
                  <i className="source-dot manual" /> gerada manualmente
                </span>
                <span>
                  <i className="source-dot live" /> turno em andamento
                </span>
              </div>
              <div className="table-scroll">
                <table className="production-table">
                  <thead>
                    <tr>
                      {view === 'shift' && <th className="source-column" aria-label="Origem" />}
                      {view === 'shift' && canMaintain && (
                        <th className="select-column">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todas"
                            // With a single removable row, ticking it must not read as "everything".
                            checked={
                              selectable.length > 1 && selectable.every((id) => selected.includes(id))
                            }
                            onChange={(event) => setSelected(event.target.checked ? selectable : [])}
                          />
                        </th>
                      )}
                      {visible.map((column) => (
                        <th key={column.id} className={column.numeric ? 'numeric' : ''}>
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                        <tr
                          key={row.key}
                          className={`${row.open ? 'open' : ''} ${row.offShift ? 'off-shift' : ''}`}
                          onClick={() => setDetail({ row, view })}
                          title="Ver tudo sobre este período: quadro, estados e produtos"
                        >
                          {view === 'shift' && (
                            <td className="source-column">
                              <i
                                className={`source-dot ${row.source ?? 'live'}`}
                                title={
                                  row.source === 'manual'
                                    ? 'Gerada manualmente'
                                    : row.source === 'auto'
                                      ? 'Gerada pelo sistema'
                                      : 'Turno em andamento'
                                }
                              />
                            </td>
                          )}
                          {view === 'shift' && canMaintain && (
                            <td className="select-column" onClick={(event) => event.stopPropagation()}>
                              {row.id && (
                                <input
                                  type="checkbox"
                                  aria-label="Selecionar linha"
                                  checked={selected.includes(row.id)}
                                  onChange={(event) =>
                                    setSelected((current) =>
                                      event.target.checked
                                        ? [...current, row.id as string]
                                        : current.filter((item) => item !== row.id),
                                    )
                                  }
                                />
                              )}
                            </td>
                          )}
                          {visible.map((column) => {
                            const split = view === 'day' ? column.split?.(row) : null;
                            return (
                              <td key={column.id} className={column.numeric ? 'numeric' : ''}>
                                {column.value(row)}
                                {split && <small className="day-split">{split}</small>}
                              </td>
                            );
                          })}
                        </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && (
                  <div className="empty">
                    {reports.data
                      ? 'Nenhum turno registrado no período. Os turnos entram aqui ao terminar.'
                      : 'Carregando…'}
                  </div>
                )}
              </div>
            </section>
            </>
          }
        />
      )}

      {editingShifts && device && (
        <ShiftsModal
          siteId={device.site_id}
          siteName={device.site_name ?? ''}
          onClose={() => {
            setEditingShifts(false);
            void reports.refresh();
          }}
        />
      )}
      {confirming === 'delete' && (
        <ActionModal
          title="Excluir linhas do histórico"
          description={`${selected.length} linha(s) selecionada(s) sairão do histórico. Linhas automáticas excluídas não são geradas de novo pelo fechamento; para trazê-las de volta use "Recalcular período".`}
          confirmLabel="Excluir"
          danger
          onConfirm={deleteSelected}
          onClose={() => setConfirming(null)}
        />
      )}
      {confirming === 'recalculate' && (
        <ActionModal
          title="Recalcular período"
          description={`As linhas automáticas de ${brDate(from)} a ${brDate(to)} serão geradas de novo, recontando a produção a partir do histórico de variáveis gravado (inclusive as linhas que foram excluídas). As parciais manuais não mudam.`}
          confirmLabel="Recalcular"
          onConfirm={recalculate}
          onClose={() => setConfirming(null)}
        />
      )}
      {checkingData && device && (
        <DataCheckModal
          deviceId={device.id}
          deviceName={device.name}
          onClose={() => {
            setCheckingData(false);
            void openChecks.refresh();
          }}
          onChanged={() => void reports.refresh()}
        />
      )}
      {checkingHmi && device && (
        <HmiCheckModal
          deviceId={device.id}
          onClose={() => {
            setCheckingHmi(false);
            void reports.refresh();
          }}
        />
      )}
      {detail && deviceId && (
        <DetailModal
          deviceId={deviceId}
          deviceCode={device?.device_code ?? 'equipamento'}
          deviceName={device?.name ?? ''}
          siteName={device?.site_name ?? ''}
          row={detail.row}
          view={detail.view}
          onClose={() => setDetail(null)}
        />
      )}
      {editingConfig && device && (
        <ProductionConfigModal
          deviceId={device.id}
          deviceName={device.name}
          onClose={() => {
            setEditingConfig(false);
            void reports.refresh();
          }}
        />
      )}
    </>
  );
}

function ShiftsModal({
  siteId,
  siteName,
  onClose,
}: {
  siteId: string;
  siteName: string;
  onClose: () => void;
}) {
  const loaded = usePoll<{
    shifts: Array<{
      id: string | null;
      name: string;
      weekdays: number[];
      start: string;
      end: string;
      breaks: Array<{ start: string; end: string }>;
      closeAfterMinutes?: number;
    }>;
    isDefault: boolean;
    extensionMinutes?: number;
  }>(`/sites/${siteId}/shifts`, 600000);
  const [shifts, setShifts] = useState<ShiftForm[] | null>(null);
  // How long the line may stand still after the shift before the stretched shift closes.
  const [extension, setExtension] = useState<string | null>(null);
  useEffect(() => {
    if (loaded.data && extension == null) setExtension(String(loaded.data.extensionMinutes ?? 120));
  }, [loaded.data, extension]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (loaded.data && !shifts)
      setShifts(
        loaded.data.shifts.map((shift) => ({
          name: shift.name,
          weekdays: shift.weekdays,
          start: shift.start,
          end: shift.end,
          breaks: shift.breaks,
          closeAfter: String(shift.closeAfterMinutes ?? loaded.data?.extensionMinutes ?? 120),
        })),
      );
  }, [loaded.data, shifts]);
  function update(index: number, patch: Partial<ShiftForm>) {
    setShifts(
      (current) =>
        current?.map((shift, position) => (position === index ? { ...shift, ...patch } : shift)) ??
        null,
    );
  }
  async function save() {
    if (!shifts) return;
    const early = shifts.find(
      (shift) => !(Number(shift.closeAfter) >= MIN_CLOSE_AFTER && Number(shift.closeAfter) <= 720),
    );
    if (early) {
      setError(
        `Turno "${early.name}": o turno fecha entre ${MIN_CLOSE_AFTER} e 720 minutos depois do fim.`,
      );
      return;
    }
    setSaving(true);
    setError('');
    try {
      const minutes = Math.round(Number(extension));
      await mutate(`/sites/${siteId}/shifts`, 'PUT', {
        shifts: shifts.map(({ closeAfter, ...shift }) => ({
          ...shift,
          closeAfterMinutes: Math.round(Number(closeAfter)),
        })),
        ...(Number.isFinite(minutes) && minutes >= 0 && minutes <= 720
          ? { extensionMinutes: minutes }
          : {}),
      });
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Falha ao salvar os turnos.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={() => !saving && onClose()}>
      <div className="modal-card shifts-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-title">
          <div>
            <div className="eyebrow">TURNOS DA FÁBRICA</div>
            <h2>{siteName}</h2>
          </div>
          <button type="button" className="icon-button" disabled={saving} onClick={onClose}>
            ×
          </button>
        </div>
        <p className="shifts-help">
          Só o tempo dentro dos turnos, sem as pausas, conta para meta e aproveitamento. Produção
          fora deles aparece separada como &quot;fora de turno&quot;. Alterar os turnos vale para os
          próximos turnos: o histórico já fechado não muda. <b>Fecha após</b> é quanto o turno espera
          depois do fim para fechar (mínimo {MIN_CLOSE_AFTER} min); com um turno começando logo em
          seguida, {MIN_CLOSE_AFTER} min basta.
          {loaded.data?.isDefault && ' Hoje está em uso o turno padrão (seg–sex 07:00–17:00).'}
        </p>
        {shifts?.map((shift, index) => (
          <div key={index} className="shift-form">
            <div className="shift-form-row">
              <label className="field">
                Nome
                <input
                  value={shift.name}
                  maxLength={60}
                  onChange={(event) => update(index, { name: event.target.value })}
                />
              </label>
              <label className="field">
                Início
                <input
                  type="time"
                  step={300}
                  value={shift.start}
                  onChange={(event) => update(index, { start: event.target.value })}
                />
              </label>
              <label className="field">
                Fim
                <input
                  type="time"
                  step={300}
                  value={shift.end}
                  onChange={(event) => update(index, { end: event.target.value })}
                />
              </label>
              <label
                className="field"
                title={`Quanto tempo depois do fim o turno fecha e o relatório é gravado. Até lá ele aparece pelas leituras. Se o próximo turno começa logo em seguida, use ${MIN_CLOSE_AFTER}: o turno não tem como se esticar.`}
              >
                Fecha após (min)
                <input
                  type="number"
                  min={MIN_CLOSE_AFTER}
                  max={720}
                  step={5}
                  value={shift.closeAfter}
                  onChange={(event) => update(index, { closeAfter: event.target.value })}
                />
              </label>
              <button
                type="button"
                className="danger-text"
                onClick={() => setShifts(shifts.filter((_, position) => position !== index))}
              >
                Remover turno
              </button>
            </div>
            <div className="weekday-picker">
              {WEEKDAYS.map((label, day) => (
                <button
                  type="button"
                  key={label}
                  className={shift.weekdays.includes(day) ? 'selected' : ''}
                  onClick={() =>
                    update(index, {
                      weekdays: shift.weekdays.includes(day)
                        ? shift.weekdays.filter((item) => item !== day)
                        : [...shift.weekdays, day].sort(),
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="shift-breaks">
              <small>Pausas (almoço, café, troca de turno…)</small>
              {shift.breaks.map((pause, breakIndex) => (
                <div key={breakIndex} className="shift-break">
                  <input
                    type="time"
                    step={300}
                    value={pause.start}
                    aria-label="Início da pausa"
                    onChange={(event) =>
                      update(index, {
                        breaks: shift.breaks.map((item, position) =>
                          position === breakIndex ? { ...item, start: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <span>até</span>
                  <input
                    type="time"
                    step={300}
                    value={pause.end}
                    aria-label="Fim da pausa"
                    onChange={(event) =>
                      update(index, {
                        breaks: shift.breaks.map((item, position) =>
                          position === breakIndex ? { ...item, end: event.target.value } : item,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Remover pausa"
                    onClick={() =>
                      update(index, {
                        breaks: shift.breaks.filter((_, position) => position !== breakIndex),
                      })
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  update(index, { breaks: [...shift.breaks, { start: '12:00', end: '13:00' }] })
                }
              >
                + Pausa
              </button>
            </div>
          </div>
        ))}
        {shifts && shifts.length < 6 && (
          <button
            type="button"
            onClick={() =>
              setShifts([
                ...shifts,
                {
                  name: `Turno ${shifts.length + 1}`,
                  weekdays: [1, 2, 3, 4, 5],
                  start: '07:00',
                  end: '17:00',
                  breaks: [],
                  closeAfter: String(loaded.data?.extensionMinutes ?? 120),
                },
              ])
            }
          >
            + Turno
          </button>
        )}
        {shifts && !shifts.length && (
          <p className="shifts-help">
            Sem turnos cadastrados, a fábrica volta a usar o turno padrão.
          </p>
        )}
        <div className="shifts-extension">
          <label className="field">
            Turno acompanha a produção
            <span className="shifts-extension-input">
              <input
                type="number"
                min={0}
                max={720}
                step={5}
                value={extension ?? ''}
                onChange={(event) => setExtension(event.target.value)}
              />
              <small>min</small>
            </span>
          </label>
          <p className="shifts-help">
            Se a linha começa antes do turno ou continua produzindo depois dele, o turno acompanha a
            produção: tudo conta no turno, paradas inclusive. Uma parada maior que este tempo depois
            do fim do turno encerra o turno no último produto feito. Num dia sem turno cadastrado, a
            produção vira um <b>turno extra</b>. Use 0 para manter o turno só no horário cadastrado.
          </p>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" disabled={saving} onClick={onClose}>
            Cancelar
          </button>
          <button
            className="primary-button"
            disabled={saving || !shifts}
            onClick={() => void save()}
          >
            {saving && <span className="button-spinner" />}
            {saving ? 'Salvando…' : 'Salvar turnos'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Everything about one row of the history: the board of that shift or day, and its products. */
function DetailModal({
  deviceId,
  deviceCode,
  deviceName,
  siteName,
  row,
  view,
  onClose,
}: {
  deviceId: string;
  deviceCode: string;
  deviceName: string;
  siteName: string;
  row: Row;
  view: 'shift' | 'day';
  onClose: () => void;
}) {
  /*
   * A day opened from the history offers its shifts too.
   *
   * The plant closes two reports a day, and the question after "how much did the day make"
   * is almost always "and how was it split". Answering it used to mean closing the report,
   * switching the whole list to the shift view and finding the two rows again.
   */
  const [part, setPart] = useState<string>('');
  const chosen = part ? (row.parts.find((item) => item.key === part) ?? row) : row;
  const shown = part ? chosen : row;
  const shownView: 'shift' | 'day' = part ? 'shift' : view;
  // Kept stable between renders: the report sheets are built from it.
  const shifts = useMemo(
    () => [...row.parts].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? '')),
    [row.parts],
  );

  const params = new URLSearchParams({
    date: shown.date,
    kind: shownView === 'day' ? 'day' : shown.offShift ? 'off_shift' : 'shift',
  });
  if (shownView !== 'day' && shown.start) params.set('start', shown.start);
  if (shownView !== 'day' && shown.end) params.set('end', shown.end);
  // A closed period is read from its photo (taken at the close, migration 028): its readings
  // may be gone. The running shift, and a period without a photo yet, are built live.
  // The card's own calculations ("cortes por minuto"): the report charts the same lines the
  // board does, and a closed period carries them inside its photo.
  const config = usePoll<{ calculated?: CalculatedSetting[] }>(
    `/devices/${deviceId}/production-config`,
    600000,
  );
  const photo = usePoll<{
    photo: {
      detail: ShiftBoardResponse;
      charts: DetailData;
      calculated?: CalculatedSetting[];
      minutes: Array<{ t: string; value: number }>;
    } | null;
  }>(shown.open ? null : `/devices/${deviceId}/production-photo?${params.toString()}`, 600000);
  const live =
    shown.open || (photo.data != null && photo.data.photo == null) || Boolean(photo.error);
  const liveDetail = usePoll<ShiftBoardResponse>(
    live ? `/devices/${deviceId}/production-detail?${params.toString()}` : null,
    shown.open ? 30000 : 600000,
  );
  // Hour by hour and pallet by pallet of this very shift, the same charts the board opens.
  // A day has no start of its own: it runs from its first shift to its last. Without a window
  // the server charts the current day, and a past day opened without a photo came out empty.
  const timed = shown.start && shown.end ? [shown] : shown.parts.filter((item) => item.start && item.end);
  const spanStart = timed.map((item) => item.start as string).sort()[0];
  const spanEnd = timed.map((item) => item.end as string).sort().at(-1);
  const window =
    spanStart && spanEnd
      ? `&from=${encodeURIComponent(new Date(spanStart).toISOString())}&to=${encodeURIComponent(new Date(spanEnd).toISOString())}`
      : '';
  const liveKeys = formulaKeys(config.data?.calculated ?? []);
  const liveCharts = usePoll<DetailData>(
    live
      ? `/devices/${deviceId}/shift-detail?mode=${shownView === 'day' ? 'day' : 'shift'}${window}${liveKeys.length ? `&keys=${encodeURIComponent(liveKeys.join(','))}` : ''}`
      : null,
    shown.open ? 60000 : 600000,
  );
  // The stops one by one, as the recorder wrote them (the report lists them with their times).
  const stopEvents = usePoll<{ all: StopEvent[] }>(
    `/devices/${deviceId}/stops?from=${shown.date}&to=${shown.date}`,
    shown.open ? 60000 : 600000,
  );
  const stored = photo.data?.photo ?? null;
  const detail = stored
    ? { data: stored.detail, error: null }
    : { data: liveDetail.data, error: liveDetail.error ?? photo.error };
  const charts = { data: stored ? stored.charts : liveCharts.data };
  // Registered × real start, pauses and end, the table under the board's states: the report
  // prints it too.
  const boardSpan = detail.data?.board?.span;
  const adherence = usePoll<{ adherence: Adherence | null; tolerance?: number }>(
    boardSpan
      ? `/devices/${deviceId}/shift-adherence?date=${shown.date}&start=${encodeURIComponent(boardSpan.start)}&end=${encodeURIComponent(boardSpan.end)}`
      : null,
    shown.open ? 60000 : 600000,
  );
  const adherenceRows = useMemo(
    () =>
      adherence.data?.adherence?.blocks.length
        ? rowsOf(adherence.data.adherence, 'blocos', adherence.data.tolerance ?? 0)
        : null,
    [adherence.data],
  );
  const calculatedFields = useMemo(
    () => photoCalculated(stored?.calculated ?? config.data?.calculated ?? [], stored),
    [stored, config.data],
  );
  const reached = attainment(row);
  const machine = utilization(row);
  const products = [...shown.products].sort((a, b) => b.pieces - a.pieces || b.pallets - a.pallets);

  // What the report shows, in a spreadsheet: totals, products, shifts of the day, period by
  // period and pallet by pallet. Blocks one under the other, each with its own header.
  function exportDetail() {
    const minutes = (seconds: number) => formatNumber(seconds / 60);
    const blocks: string[][] = [];
    blocks.push([
      `${shownView === 'day' ? 'Dia' : 'Turno'};${cell(brDate(shown.date))}${shownView === 'day' ? '' : `;${cell(shown.shift)};${clockOf(shown.start)};${clockOf(shown.end)}`}`,
      'Indicador;Valor',
      `Milheiros;${formatNumber(shown.milheiros, 2)}`,
      `Peças;${formatNumber(shown.pieces)}`,
      `Paletes;${formatNumber(shown.pallets)}`,
      `Toneladas;${formatNumber(shown.tons, 1)}`,
      `Meta;${shown.target && shown.targetMetric ? `${formatNumber(shown.target, metricInfo[shown.targetMetric].decimals)} ${metricInfo[shown.targetMetric].unit}` : ''}`,
      `% da meta;${reached == null ? '' : formatNumber(reached * 100)}`,
      `Aproveitamento (%);${machine == null ? '' : formatNumber(machine * 100)}`,
      `Produzindo (min);${minutes(shown.producing)}`,
      `Parada (min);${minutes(shown.idle)}`,
      `Manual (min);${minutes(shown.manual)}`,
      `Sem comunicação (min);${minutes(shown.offline)}`,
      `Tempo planejado (min);${minutes(shown.planned)}`,
    ]);
    blocks.push([
      'Produto;Milheiros;Peças;Paletes;Toneladas',
      ...products.map(
        (product) =>
          `${cell(product.product_code)};${formatNumber(product.pieces / 1000, 2)};${formatNumber(product.pieces)};${formatNumber(product.pallets)};${formatNumber(Number(product.tons), 1)}`,
      ),
    ]);
    if (shownView === 'day' && shifts.length > 1)
      blocks.push([
        'Turno;Início;Fim;Milheiros;Peças;Paletes;Toneladas;% da meta;Aproveitamento (%)',
        ...shifts.map((item) => {
          const goal = attainment(item);
          const use = utilization(item);
          return `${cell(item.shift)};${clockOf(item.start)};${clockOf(item.end)};${formatNumber(item.milheiros, 2)};${formatNumber(item.pieces)};${formatNumber(item.pallets)};${formatNumber(item.tons, 1)};${goal == null ? '' : formatNumber(goal * 100)};${use == null ? '' : formatNumber(use * 100)}`;
        }),
      ]);
    if (charts.data?.hours.length)
      blocks.push([
        'Período;Peças;Paletes;Toneladas;Produzindo (min);Parada (min);Manual (min)',
        ...charts.data.hours.map(
          (hour) =>
            `${clockOf(hour.hour)};${formatNumber(hour.pieces)};${formatNumber(hour.pallets)};${formatNumber(hour.tons, 1)};${minutes(hour.producing)};${minutes(hour.idle)};${minutes(hour.manual)}`,
        ),
      ]);
    if (charts.data?.pallets.length)
      blocks.push([
        'Palete às;Paletes;Produto;Tempo desde o anterior (s)',
        ...charts.data.pallets.map(
          (pallet) =>
            `${clockOf(pallet.at)};${formatNumber(pallet.pallets)};${cell(pallet.product ?? '')};${pallet.seconds == null ? '' : formatNumber(pallet.seconds)}`,
        ),
      ]);
    const part = shownView === 'day' ? 'dia' : `turno-${shown.shift.replace(/[^\w-]+/g, '-')}`;
    download(
      `producao-${deviceCode}-${shown.date}-${part}.csv`,
      blocks.map((lines) => lines.join('\r\n')).join('\r\n\r\n'),
    );
  }

  // The report on paper: two A4 sheets in the identity of the monthly balance (DailyReport),
  // printed on a computer and shared as a PDF on a phone.
  const [reportOpen, setReportOpen] = useState(false);
  const reportInput = useMemo(() => {
    if (!detail.data) return null;
    const asPart = (item: Row) => ({
      name: item.shift,
      start: item.start,
      end: item.end,
      pieces: item.pieces,
      milheiros: item.milheiros,
      pallets: item.pallets,
      tons: item.tons,
      target: item.target,
      producing: item.producing,
      idle: item.idle,
      manual: item.manual,
    });
    return {
      kind: shownView,
      deviceName,
      siteName,
      date: shown.date,
      shiftName: shown.shift,
      start: shown.start,
      end: shown.end,
      open: shown.open,
      offShift: shown.offShift,
      totals: { pieces: shown.pieces, milheiros: shown.milheiros, pallets: shown.pallets, tons: shown.tons },
      time: { producing: shown.producing, idle: shown.idle, manual: shown.manual, offline: shown.offline, planned: shown.planned },
      target: shown.target,
      targetMetric: shown.targetMetric,
      products: shown.products,
      parts: shownView === 'day' && shifts.length > 1 ? shifts.map(asPart) : [],
      hours: charts.data?.hours ?? [],
      pallets: charts.data?.pallets ?? [],
      board: detail.data,
      stopEvents: stopEvents.data?.all ?? null,
      adherence: adherenceRows,
      calculated: calculatedFields,
    };
  }, [detail.data, charts.data, shown, shownView, shifts, deviceName, siteName, stopEvents.data, adherenceRows, calculatedFields]);
  // The screen opens with the report's own words; the sheets are drawn only when asked for.
  const summary = useMemo(() => (reportInput ? daySummary(reportInput) : null), [reportInput]);
  const reportPages = useMemo(
    () => (reportOpen && reportInput ? dailyPages(reportInput) : null),
    [reportOpen, reportInput],
  );
  // The window's tabs: the summary first, the board as the panel draws it last.
  const [tab, setTab] = useState<DayTab>('summary');
  const dayTabs = useMemo(() => {
    const win = summary?.window;
    const list: Array<{ key: DayTab; name: string }> = [
      { key: 'summary', name: 'Resumo' },
      { key: 'hours', name: 'Hora a hora' },
      { key: 'stops', name: win?.stops.count ? `Paradas · ${win.stops.count}` : 'Paradas' },
    ];
    if ((charts.data?.pallets.length ?? 0) > 0) list.push({ key: 'pallets', name: 'Palete a palete' });
    if (win?.schedule) list.push({ key: 'schedule', name: 'Horários' });
    list.push({ key: 'board', name: 'Quadro da linha' });
    return list;
  }, [summary, charts.data]);
  const activeTab: DayTab = dayTabs.some((item) => item.key === tab) ? tab : 'summary';
  const reportTitle =
    shownView === 'day'
      ? `Relatório do dia ${brDate(shown.date)} · ${deviceName}`
      : `Relatório do turno ${shown.shift} ${brDate(shown.date)} · ${deviceName}`;
  const reportFile = `relatorio-${shownView === 'day' ? 'dia' : 'turno'}-${shown.date}${shownView === 'day' ? '' : `-${fileSlug(shown.shift)}`}-${fileSlug(deviceName || deviceCode)}.pdf`;

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className={`modal-card production-detail-modal${shown.open ? '' : ' period-closed'}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {/* The dark top of the Everlenz panels runs edge to edge: title, actions, the period
            picker and the hero with its tabs. */}
        <div className="dw-top">
        <div className="modal-title">
          <div>
            <div className="eyebrow">
              {shownView === 'day' ? 'DIA DE PRODUÇÃO' : 'TURNO DE PRODUÇÃO'}
            </div>
            <h2>
              {brDate(shown.date)}
              {shownView === 'day' ? '' : ` · ${shown.shift}`}
              {shown.start && shownView !== 'day'
                ? ` · ${clockOf(shown.start)}–${clockOf(shown.end)}`
                : ''}
            </h2>
          </div>
          <div className="detail-export">
            <button type="button" disabled={!detail.data} onClick={exportDetail}>
              Exportar CSV
            </button>
            <button type="button" disabled={!detail.data} onClick={() => setReportOpen(true)}>
              Imprimir / PDF
            </button>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </div>
        {/* The day and each of its shifts, in the same report: the question after "how much
            did the day make" is almost always "and how was it split". */}
        {view === 'day' && shifts.length > 1 && (
          <div className="widget-period detail-part-pick" role="group" aria-label="Período">
            <button type="button" className={part ? '' : 'active'} onClick={() => setPart('')}>
              Dia inteiro
            </button>
            {shifts.map((item) => (
              <button
                key={item.key}
                type="button"
                className={part === item.key ? 'active' : ''}
                onClick={() => setPart(item.key)}
              >
                {item.shift}
                {item.start ? ` · ${clockOf(item.start)}` : ''}
              </button>
            ))}
          </div>
        )}
        {detail.data && summary ? (
          <DayHero
            summary={summary}
            label={siteName && siteName !== deviceName ? `${siteName} · ${deviceName}` : deviceName}
            tab={activeTab}
            onTab={setTab}
            tabs={dayTabs}
          />
        ) : (
          <div className="dw-fade-out" aria-hidden="true" />
        )}
        </div>
        {!detail.data ? (
          <div className="production-detail-loading">
            {detail.error ? (
              <p>{detail.error}</p>
            ) : (
              <span className="detail-spinner" aria-label="Carregando" />
            )}
          </div>
        ) : (
          <>
            <div className="dw-panel" key={activeTab}>
            {row.offShift && (
              <p className="shifts-help">
                Fora de turno: o quadro da linha mostra o dia inteiro, e os totais acima só o que foi
                produzido fora dos turnos.
              </p>
            )}
            {summary && activeTab === 'summary' && (
              <DaySummaryView
                summary={summary}
                onPickShift={(index) => shifts[index] && setPart(shifts[index].key)}
              >
                <SummaryCards summary={summary} onTab={setTab} />
              </DaySummaryView>
            )}
            {summary && activeTab === 'stops' && <StopsTab summary={summary} />}
            {summary && activeTab === 'schedule' && <ScheduleTab summary={summary} />}
            {(activeTab === 'hours' || activeTab === 'pallets') && (
              <div className="production-detail-charts">
                <ShiftDetailCharts
                  data={charts.data}
                  focus={activeTab === 'pallets' ? 'pallets' : 'target'}
                  calculated={stored?.calculated ?? config.data?.calculated ?? []}
                />
              </div>
            )}
            {(activeTab === 'board' || !summary) && (
              <ShiftBoardView
                data={detail.data}
                deviceId={deviceId}
                historical
                minuteSeries={stored?.minutes}
                calculated={photoCalculated(
                  stored?.calculated ?? config.data?.calculated ?? [],
                  stored,
                )}
                calculatedSettings={stored?.calculated ?? config.data?.calculated ?? []}
                detailWindow={photoWindow(stored)}
              />
            )}
            </div>
            {reportOpen && reportPages && (
              <ReportOverlay
                pages={reportPages}
                heading={shownView === 'day' ? 'Relatório do dia' : 'Relatório do turno'}
                subheading={`${brDate(shown.date)}${shownView === 'day' ? '' : ` · ${shown.shift}`} · ${deviceName}`}
                fileName={reportFile}
                title={reportTitle}
                onClose={() => setReportOpen(false)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function Production() {
  return (
    <Suspense>
      <ProductionPage />
    </Suspense>
  );
}
