'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { avisar } from './Dialogs';
import { sheetsToPdf, shareOrDownload } from './sheetsToPdf';

/*
 * A4 report sheets (SVG strings: the monthly balance, the day/shift report) on screen, on paper and
 * as a PDF file.
 *
 * A computer prints them (the sheets fill A4 pages, nothing else of the platform goes to paper). A
 * phone has no print: its "print" is the share sheet, which a page reaches only with a file and
 * only straight from a tap. So on a phone the PDF is built as soon as the sheets are there, and the
 * button hands it to the share sheet (or downloads it where files cannot be shared).
 */

/** A touch screen: the phone flow (share a PDF) instead of printing. */
export function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => setPhone(window.matchMedia('(pointer: coarse)').matches), []);
  return phone;
}

/** The sheets as a PDF file, built in the background on a phone only. */
function useSheetsPdf(phone: boolean, pages: string[] | null, fileName: string, title: string) {
  const [pdf, setPdf] = useState<{ file: File | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!phone || !pages) return;
    let gone = false;
    setPdf({ file: null, error: null });
    sheetsToPdf(pages, fileName, title)
      .then((file) => {
        if (!gone) setPdf({ file, error: null });
      })
      .catch((error: unknown) => {
        if (!gone) setPdf({ file: null, error: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      gone = true;
    };
  }, [phone, pages, fileName, title]);
  return pdf;
}

/** Prints at once when the brand font is in, so the call stays the click's own. */
export async function printSheets() {
  const fontsIn = ['400', '600', '700'].every((weight) => document.fonts.check(`${weight} 12px Montserrat`));
  if (!fontsIn) {
    try {
      await Promise.all(['400', '600', '700'].map((weight) => document.fonts.load(`${weight} 12px Montserrat`)));
      await document.fonts.ready;
    } catch {
      // Without the font the sheet still prints, in the fallback face.
    }
  }
  window.print();
}

/** A file name from free text: lower case, no accents, words joined by hyphens. */
export function fileSlug(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** "Imprimir / salvar PDF" on a computer, "Compartilhar PDF" on a phone. */
export function SheetsButton({
  pages,
  fileName,
  title,
  autoPrint = false,
}: {
  pages: string[] | null;
  fileName: string;
  title: string;
  /** On a computer, open the print dialog as soon as the sheets are there. */
  autoPrint?: boolean;
}) {
  const phone = usePhone();
  const pdf = useSheetsPdf(phone, pages, fileName, title);
  const printed = useRef(false);
  // Once, when the sheets are first there; a later refresh of the data does not print again.
  useEffect(() => {
    // The touch check is read here too: on the first render the phone state is not known yet.
    if (!autoPrint || phone || !pages || printed.current) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;
    printed.current = true;
    setTimeout(() => void printSheets(), 400);
  }, [autoPrint, phone, pages]);

  if (phone)
    return (
      <>
        <button
          type="button"
          className="primary-button balance-print"
          disabled={!pdf?.file}
          onClick={() => {
            if (!pdf?.file) return;
            shareOrDownload(pdf.file, title).catch((error: unknown) => {
              void avisar({
                titulo: 'Não foi possível compartilhar',
                texto: error instanceof Error ? error.message : String(error),
              });
            });
          }}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13" />
          </svg>
          {pdf?.file ? 'Compartilhar PDF' : pdf?.error ? 'PDF indisponível' : pages ? 'Gerando o PDF…' : 'Carregando…'}
        </button>
        {pdf?.error && <p className="balance-pdf-error">Não foi possível gerar o PDF: {pdf.error}</p>}
      </>
    );
  return (
    <button type="button" className="primary-button balance-print" disabled={!pages} onClick={() => void printSheets()}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9V3h12v6" />
        <rect x="3" y="9" width="18" height="8" rx="2" />
        <path d="M6 14h12v7H6z" />
      </svg>
      Imprimir / salvar PDF
    </button>
  );
}

/** The sheets, one under the other, as they print. */
export function Sheets({ pages }: { pages: string[] }) {
  return (
    <div className="balance-sheets">
      {pages.map((svg, index) => (
        <div key={index} className="balance-sheet" dangerouslySetInnerHTML={{ __html: svg }} />
      ))}
    </div>
  );
}

/**
 * A report over the whole screen, opened from a modal: the sheets, the print or share button and a
 * way back. On paper only the sheets are left (globals.css, .report-overlay).
 */
export function ReportOverlay({
  pages,
  heading,
  subheading,
  fileName,
  title,
  onClose,
  extra,
  status,
}: {
  /** Null while the data is still coming: the status line shows instead. */
  pages: string[] | null;
  heading: string;
  subheading: string;
  fileName: string;
  title: string;
  onClose: () => void;
  /** More controls for the toolbar, before the print button (the balance's month). */
  extra?: ReactNode;
  status?: string;
}) {
  useEffect(() => {
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  return createPortal(
    // Portalled to the body, but React still bubbles its events to the modal that opened it:
    // without this a click on the report reached the modal's backdrop and closed it.
    <div
      className="report-overlay balance-page"
      role="dialog"
      aria-label={heading}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <header className="balance-toolbar">
        <button type="button" className="report-overlay-back" onClick={onClose}>
          ← Voltar
        </button>
        <div className="balance-title">
          <strong>{heading}</strong>
          <span>{subheading}</span>
        </div>
        {extra}
        <SheetsButton pages={pages} fileName={fileName} title={title} autoPrint />
      </header>
      {pages ? <Sheets pages={pages} /> : <p className="balance-status">{status ?? 'Carregando…'}</p>}
    </div>,
    document.body,
  );
}
