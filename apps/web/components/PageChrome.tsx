'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePlatform } from './PlatformShell';
import { ThemeToggle } from './ThemeToggle';

/*
 * A page's chrome, as on the panel: its title in the top bar and its actions behind one "Ações"
 * button (top bar on a computer, the round middle button of the bottom bar on a phone), so the
 * page's own content is the first thing on screen. The page keeps its big heading for paper only
 * (class production-heading).
 */
export function PageChrome({
  eyebrow,
  title,
  actions,
}: {
  eyebrow: string;
  title: string;
  /** The page's actions; null shows the menu with the theme switch alone, undefined no menu. */
  actions?: ReactNode;
}) {
  const { slots } = usePlatform();
  return (
    <>
      {slots.header &&
        createPortal(
          <div className="equipment-head production-head">
            <div>
              <span>{eyebrow}</span>
              <strong>{title}</strong>
            </div>
          </div>,
          slots.header,
        )}
      {actions !== undefined && slots.actions && createPortal(<ActionsMenu>{actions}</ActionsMenu>, slots.actions)}
      {actions !== undefined && slots.fab && createPortal(<ActionsFab>{actions}</ActionsFab>, slots.fab)}
    </>
  );
}

/** The page's actions on a phone: a round "Ações" button in the bottom bar opening a sheet. */
function ActionsFab({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`bottom-fab ${open ? 'active' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h9m4 0h3M4 17h3m4 0h9" />
            <circle cx="15" cy="7" r="2.2" />
            <circle cx="9" cy="17" r="2.2" />
          </svg>
        </span>
        Ações
      </button>
      {/* On the body: the bottom bar's blur would trap a fixed backdrop inside the bar. */}
      {open &&
        createPortal(
          <div className="mobile-menu-backdrop" onClick={() => setOpen(false)}>
            <section
              className="mobile-menu-sheet actions-sheet production-actions-sheet"
              onClick={(event) => {
                event.stopPropagation();
                // Any action closes the sheet; the modal or the new tab it opens takes over.
                if ((event.target as HTMLElement).closest('button')) setOpen(false);
              }}
            >
              {children}
              <ThemeToggle withLabel />
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}

/** The page's actions on a computer: one "Ações" button in the top bar, as on the panel. */
function ActionsMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <span className="actions-menu" ref={wrapper}>
      <button className={`actions-trigger ${open ? 'active' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h9m4 0h3M4 17h3m4 0h9" />
          <circle cx="15" cy="7" r="2.2" />
          <circle cx="9" cy="17" r="2.2" />
        </svg>
        Ações
      </button>
      {open && (
        <div
          className="actions-popover production-actions-popover"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('button')) setOpen(false);
          }}
        >
          {children}
          <ThemeToggle withLabel />
        </div>
      )}
    </span>
  );
}

/** A line icon for an item of the actions menu. */
export function MenuIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
