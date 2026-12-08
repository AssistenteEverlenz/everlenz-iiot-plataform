'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { toCeramicRow, type StopsData } from '../../../components/CeramicProduction';
import { usePoll, type Device } from '../../../components/data';
import {
  balancePages,
  type BalanceAnomaly,
  type BalanceShift,
} from '../../../components/MonthlyBalance';
import { usePlatform } from '../../../components/PlatformShell';
import { PageChrome } from '../../../components/PageChrome';
import { avisar } from '../../../components/Dialogs';
import { sheetsToPdf, shareOrDownload } from '../../../components/sheetsToPdf';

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
  const printed = useRef(false);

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

  // A phone has no print: its "print" is the share sheet, which a page reaches only with a file
  // and only straight from a tap. So on a phone the PDF is built as soon as the sheets show, and the
  // button hands it to the share sheet. A computer prints, as it always did.
  const [phone, setPhone] = useState(false);
  useEffect(() => setPhone(window.matchMedia('(pointer: coarse)').matches), []);
  const [pdf, setPdf] = useState<{ file: File | null; error: string | null } | null>(null);
  const docTitle = device ? `Balanço ${monthLabel(month)} · ${device.name}` : 'Balanço do mês';
  useEffect(() => {
    if (!phone || !pages || !device) return;
    let gone = false;
    setPdf({ file: null, error: null });
    const slug = device.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    sheetsToPdf(pages, `balanco-${month}-${slug}.pdf`, docTitle)
      .then((file) => {
        if (!gone) setPdf({ file, error: null });
      })
      .catch((error: unknown) => {
        if (!gone) setPdf({ file: null, error: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      gone = true;
    };
  }, [phone, pages, device, month, docTitle]);
  function share() {
    if (!pdf?.file) return;
    shareOrDownload(pdf.file, docTitle).catch((error: unknown) => {
      void avisar({
        titulo: 'Não foi possível compartilhar',
        texto: error instanceof Error ? error.message : String(error),
      });
    });
  }
  async function print() {
    const fontsIn =
      document.fonts.check('400 12px Montserrat') &&
      document.fonts.check('600 12px Montserrat') &&
      document.fonts.check('700 12px Montserrat');
    if (fontsIn) {
      window.print();
      return;
    }
    try {
      await Promise.all([
        document.fonts.load('400 12px Montserrat'),
        document.fonts.load('600 12px Montserrat'),
        document.fonts.load('700 12px Montserrat'),
      ]);
      await document.fonts.ready;
    } catch {
      // Without the font the sheet still prints, in the fallback face.
    }
    window.print();
  }
  useEffect(() => {
    if (!wantsPrint || phone || !pages || printed.current) return;
    printed.current = true;
    const timer = setTimeout(() => void print(), 400);
    return () => clearTimeout(timer);
  }, [wantsPrint, phone, pages]);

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
        {phone ? (
          <button type="button" className="primary-button balance-print" disabled={!pdf?.file} onClick={share}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13" />
            </svg>
            {pdf?.file ? 'Compartilhar PDF' : pdf?.error ? 'PDF indisponível' : pages ? 'Gerando o PDF…' : 'Carregando…'}
          </button>
        ) : (
          <button type="button" className="primary-button balance-print" disabled={!pages} onClick={() => void print()}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 9V3h12v6" />
              <rect x="3" y="9" width="18" height="8" rx="2" />
              <path d="M6 14h12v7H6z" />
            </svg>
            Imprimir / salvar PDF
          </button>
        )}
        {phone && pdf?.error && <p className="balance-pdf-error">Não foi possível gerar o PDF: {pdf.error}</p>}
      </header>
      {!deviceId ? (
        <p className="balance-status">Abra o balanço pela tela de Produção, com uma linha escolhida.</p>
      ) : reports.error ? (
        <p className="balance-status">Não foi possível carregar a produção: {reports.error}</p>
      ) : !pages ? (
        <p className="balance-status">Montando o balanço de {monthLabel(month).toLowerCase()}…</p>
      ) : (
        <div className="balance-sheets">
          {pages.map((svg, index) => (
            <div key={index} className="balance-sheet" dangerouslySetInnerHTML={{ __html: svg }} />
          ))}
        </div>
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
