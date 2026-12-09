'use client';

import { useState, useMemo } from 'react';
import { toCeramicRow, type StopsData } from './CeramicProduction';
import { usePoll, type Device } from './data';
import { balancePages, type BalanceAnomaly, type BalanceShift } from './MonthlyBalance';
import { usePlatform } from './PlatformShell';
import { fileSlug, ReportOverlay } from './ReportSheets';

/*
 * Balanço do mês: the month of one line on five A4 sheets (MonthlyBalance draws them). The data
 * is gathered here, for the Produção page, which opens it over itself (BalanceOverlay), and for
 * the old /production/balanco address, kept for links saved before.
 */
export const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
export const plantToday = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
export const monthBounds = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
};
export const shiftMonth = (month: string, by: number) => {
  const [year, index] = month.split('-').map(Number);
  const at = new Date(Date.UTC(year, index - 1 + by, 1));
  return at.toISOString().slice(0, 7);
};
export const monthLabel = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  return `${MONTHS[index - 1][0].toUpperCase()}${MONTHS[index - 1].slice(1)} de ${year}`;
};

export function useBalance(deviceId: string, initialMonth?: string | null) {
  const today = plantToday();
  const [month, setMonth] = useState(() =>
    initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : today.slice(0, 7),
  );
  const { user } = usePlatform();

  const { from, to } = monthBounds(month);
  const until = to < today ? to : today;
  const before = monthBounds(shiftMonth(month, -1));
  const devices = usePoll<Device[]>('/devices?limit=200&offset=0', 600000);
  const device = devices.data?.find((item) => item.id === deviceId) ?? null;
  const reports = usePoll<{ reports: Array<Record<string, unknown>> }>(
    deviceId ? `/devices/${deviceId}/shift-reports?from=${from}&to=${until}` : null,
    600000,
  );
  const previous = usePoll<{ reports: Array<Record<string, unknown>> }>(
    deviceId ? `/devices/${deviceId}/shift-reports?from=${before.from}&to=${before.to}` : null,
    600000,
  );
  const stops = usePoll<StopsData>(
    deviceId ? `/devices/${deviceId}/stops?from=${from}&to=${until}` : null,
    600000,
  );
  const config = usePoll<{ blocks_tag_id: string | null; pallets_tag_id: string | null }>(
    deviceId ? `/devices/${deviceId}/production-config` : null,
    600000,
  );
  const shifts = usePoll<{ shifts: BalanceShift[] }>(
    device ? `/sites/${device.site_id}/shifts` : null,
    600000,
  );
  // The data check is the master's: a client's balance simply has no anomaly line.
  const master = user.role === 'master';
  const anomalies = usePoll<BalanceAnomaly[] | { anomalies: BalanceAnomaly[] }>(
    master && deviceId ? `/devices/${deviceId}/production-anomalies?from=${from}&to=${until}` : null,
    600000,
  );

  const ready =
    Boolean(device && reports.data && previous.data && config.data) &&
    (stops.data != null || stops.error != null) &&
    (shifts.data != null || shifts.error != null) &&
    (!master || anomalies.data != null || anomalies.error != null);

  const pages = useMemo(() => {
    if (!ready || !device || !reports.data || !previous.data) return null;
    const rows = (reports.data.reports ?? []).map(toCeramicRow);
    const previousRows = (previous.data.reports ?? []).map(toCeramicRow);
    const anomalyList = anomalies.data
      ? Array.isArray(anomalies.data)
        ? anomalies.data
        : (anomalies.data.anomalies ?? [])
      : null;
    return balancePages({
      deviceName: device.name,
      siteName: device.site_name ?? '',
      month,
      today,
      rows,
      previousRows,
      stops: stops.data ?? null,
      shifts: shifts.data?.shifts ?? [],
      anomalies: master ? anomalyList : null,
      counts: {
        pieces: config.data ? Boolean(config.data.blocks_tag_id) : rows.some((row) => row.pieces > 0),
        pallets: config.data ? Boolean(config.data.pallets_tag_id) : rows.some((row) => row.pallets > 0),
      },
    });
  }, [ready, device, reports.data, previous.data, stops.data, shifts.data, anomalies.data, config.data, month, today, master]);

  const docTitle = device ? `Balanço ${monthLabel(month)} · ${device.name}` : 'Balanço do mês';
  const fileName = `balanco-${month}-${fileSlug(device?.name ?? 'linha')}.pdf`;

  const months = Array.from({ length: 13 }, (_, i) => shiftMonth(today.slice(0, 7), -i));
  return { month, setMonth, months, device, pages, docTitle, fileName, error: reports.error };
}

/** The month picker of the balance toolbar. */
export function MonthPicker({ month, months, onChange }: { month: string; months: string[]; onChange: (month: string) => void }) {
  return (
    <label className="balance-month">
      Mês
      <select value={month} onChange={(event) => onChange(event.target.value)}>
        {months.map((item) => (
          <option key={item} value={item}>
            {monthLabel(item)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The balance over the Produção page: the sheets, the month, print or share, and back. */
export function BalanceOverlay({ deviceId, initialMonth, onClose }: { deviceId: string; initialMonth: string; onClose: () => void }) {
  const balance = useBalance(deviceId, initialMonth);
  return (
    <ReportOverlay
      pages={balance.pages}
      heading="Balanço do mês"
      subheading={balance.device ? `${balance.device.name} · ${balance.device.site_name ?? ''}` : 'Carregando…'}
      fileName={balance.fileName}
      title={balance.docTitle}
      onClose={onClose}
      extra={<MonthPicker month={balance.month} months={balance.months} onChange={balance.setMonth} />}
      status={
        balance.error
          ? `Não foi possível carregar a produção: ${balance.error}`
          : `Montando o balanço de ${monthLabel(balance.month).toLowerCase()}…`
      }
    />
  );
}
