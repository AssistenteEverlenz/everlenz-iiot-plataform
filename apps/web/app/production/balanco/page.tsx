'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { toCeramicRow, type StopsData } from '../../../components/CeramicProduction';
import { usePoll, type Device } from '../../../components/data';
import {
  balancePages,
  type BalanceAnomaly,
  type BalanceShift,
} from '../../../components/MonthlyBalance';
import { usePlatform } from '../../../components/PlatformShell';
import { PageChrome } from '../../../components/PageChrome';
import { fileSlug, Sheets, SheetsButton } from '../../../components/ReportSheets';

/*
 * Balanço do mês: the month of one line on five A4 sheets. Opened from the Produção page in a
 * tab of its own, it shows the sheets and, when asked (?print=1), opens the print dialog as soon
 * as the data and the brand font are in, so "Salvar como PDF" gives the approved document.
 */
const MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
const plantToday = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const monthBounds = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
};
const shiftMonth = (month: string, by: number) => {
  const [year, index] = month.split('-').map(Number);
  const at = new Date(Date.UTC(year, index - 1 + by, 1));
  return at.toISOString().slice(0, 7);
};
const monthLabel = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  return `${MONTHS[index - 1][0].toUpperCase()}${MONTHS[index - 1].slice(1)} de ${year}`;
};

function Balance() {
  const search = useSearchParams();
  const { user } = usePlatform();
  const deviceId = search.get('device') ?? '';
  const today = plantToday();
  const [month, setMonth] = useState(() => {
    const asked = search.get('month');
    return asked && /^\d{4}-\d{2}$/.test(asked) ? asked : today.slice(0, 7);
  });
  const wantsPrint = search.get('print') === '1';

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

  useEffect(() => {
    document.title = device ? `Balanço ${monthLabel(month)} · ${device.name}` : 'Balanço do mês';
  }, [device, month]);

  const docTitle = device ? `Balanço ${monthLabel(month)} · ${device.name}` : 'Balanço do mês';
  const fileName = `balanco-${month}-${fileSlug(device?.name ?? 'linha')}.pdf`;

  const months = Array.from({ length: 13 }, (_, i) => shiftMonth(today.slice(0, 7), -i));

  return (
    <div className="balance-page">
      <PageChrome eyebrow="PRODUÇÃO" title="Balanço do mês" />
      <header className="balance-toolbar">
        <div className="balance-title">
          <span>{device ? `${device.name} · ${device.site_name ?? ''}` : 'Carregando…'}</span>
        </div>
        <label className="balance-month">
          Mês
          <select value={month} onChange={(event) => setMonth(event.target.value)}>
            {months.map((item) => (
              <option key={item} value={item}>
                {monthLabel(item)}
              </option>
            ))}
          </select>
        </label>
        <SheetsButton pages={pages} fileName={fileName} title={docTitle} autoPrint={wantsPrint} />
      </header>
      {!deviceId ? (
        <p className="balance-status">Abra o balanço pela tela de Produção, com uma linha escolhida.</p>
      ) : reports.error ? (
        <p className="balance-status">Não foi possível carregar a produção: {reports.error}</p>
      ) : !pages ? (
        <p className="balance-status">Montando o balanço de {monthLabel(month).toLowerCase()}…</p>
      ) : (
        <Sheets pages={pages} />
      )}
    </div>
  );
}

export default function BalancePage() {
  return (
    <Suspense>
      <Balance />
    </Suspense>
  );
}
