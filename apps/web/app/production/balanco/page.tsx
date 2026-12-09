'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { monthLabel, MonthPicker, useBalance } from '../../../components/BalanceReport';
import { PageChrome } from '../../../components/PageChrome';
import { Sheets, SheetsButton } from '../../../components/ReportSheets';

/*
 * The old address of the Balanço do mês, kept for links saved before: the Produção page now opens
 * the balance over itself (BalanceOverlay). With ?print=1 the print dialog opens as soon as the
 * sheets are in.
 */
function Balance() {
  const search = useSearchParams();
  const deviceId = search.get('device') ?? '';
  const balance = useBalance(deviceId, search.get('month'));
  const { device, month, pages } = balance;

  useEffect(() => {
    document.title = balance.docTitle;
  }, [balance.docTitle]);

  return (
    <div className="balance-page">
      <PageChrome eyebrow="PRODUÇÃO" title="Balanço do mês" />
      <header className="balance-toolbar">
        <div className="balance-title">
          <span>{device ? `${device.name} · ${device.site_name ?? ''}` : 'Carregando…'}</span>
        </div>
        <MonthPicker month={month} months={balance.months} onChange={balance.setMonth} />
        <SheetsButton pages={pages} fileName={balance.fileName} title={balance.docTitle} autoPrint={search.get('print') === '1'} />
      </header>
      {!deviceId ? (
        <p className="balance-status">Abra o balanço pela tela de Produção, com uma linha escolhida.</p>
      ) : balance.error ? (
        <p className="balance-status">Não foi possível carregar a produção: {balance.error}</p>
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
