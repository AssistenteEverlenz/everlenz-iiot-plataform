'use client';

import type { ReactNode } from 'react';
import type { DaySummary, SummaryPart } from './DailyReport';

/*
 * The top of the day/shift window: what the printed report says on its first sheet (the total
 * against the goal, the figures, the verdict and, for a day, its shifts), in the platform's own
 * light look. The words come from DailyReport, so screen and paper never tell two stories.
 */

function Said({ parts }: { parts: SummaryPart[] }) {
  return (
    <p className="ds-insight">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z" />
      </svg>
      <span>
        {parts.map((part, index) => (typeof part === 'string' ? <span key={index}>{part}</span> : <b key={index}>{part[0]}</b>))}
      </span>
    </p>
  );
}

export function DaySummaryView({ summary, onPickShift, children }: { summary: DaySummary; onPickShift?: (index: number) => void; children?: ReactNode }) {
  return (
    <section className="day-summary">
      {summary.verdict && <Said parts={summary.verdict} />}
      {summary.products && (
        <div className="ds-products">
          <div className="ds-card-head">
            <span className="ds-tile" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 8l-9-5-9 5 9 5 9-5z" />
                <path d="M3 8v8l9 5 9-5V8" />
                <path d="M12 13v8" />
              </svg>
            </span>
            <div>
              <h3>O que foi produzido</h3>
              <small>{summary.products.heading}</small>
            </div>
          </div>
          {summary.products.rows.length > 1 && (
            <div className="ds-split" aria-hidden="true">
              {summary.products.rows.map((row, index) => (
                <i key={row.name} className={`p${Math.min(index, 4)}`} style={{ width: `${row.share * 100}%` }} />
              ))}
            </div>
          )}
          <ul>
            {summary.products.rows.map((row, index) => (
              <li key={row.name}>
                <i className={`ds-chip p${Math.min(index, 4)}`} aria-hidden="true" />
                <span className="ds-product-name">
                  <b>{row.name}</b>
                  <small>{row.counts.join(' · ')}</small>
                </span>
                <span className="ds-product-value">
                  <b>{row.value}</b>
                  <small>{summary.products!.unit}</small>
                </span>
                <span className="ds-share">{row.shareText}</span>
              </li>
            ))}
          </ul>
          {summary.products.more && <p className="ds-products-more">{summary.products.more}</p>}
        </div>
      )}
      {summary.shifts && (
        <div className="ds-shifts">
          <h3>{summary.shifts.heading}</h3>
          <div className="ds-shift-cards">
            {summary.shifts.cards.map((card, index) => (
              <button
                key={card.name + index}
                type="button"
                className={`ds-shift${card.behind ? ' behind' : ''}`}
                onClick={() => onPickShift?.(index)}
                title={`Ver o ${card.name}`}
              >
                <span className="ds-shift-head">
                  <span>{card.name}</span>
                  {card.hours && <small>{card.hours}</small>}
                </span>
                <span className="ds-shift-value">
                  <b>{card.value}</b>
                  {card.short && <em>{card.short} contra a meta</em>}
                </span>
                <small>{summary.unit}</small>
                {card.share != null && (
                  <span className="ds-bar" aria-hidden="true">
                    <i style={{ width: `${card.share * 100}%` }} />
                  </span>
                )}
                <span className="ds-shift-foot">
                  {card.ratio && <b>{card.ratio} da meta</b>}
                  {card.ratio && card.utilization ? ' · ' : ''}
                  {card.utilization && `${card.utilization} de aproveitamento`}
                </span>
              </button>
            ))}
          </div>
          {summary.shifts.said && <Said parts={summary.shifts.said} />}
        </div>
      )}
      {children}
    </section>
  );
}
