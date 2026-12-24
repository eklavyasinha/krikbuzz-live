'use client';

import React, { memo } from 'react';
import type { InningsSummaryRecord } from '../lib/types';

export const InningsRecapCard = memo(function InningsRecapCard({
  summary,
}: {
  summary: InningsSummaryRecord;
}) {
  const isAi = summary.source === 'ai';
  return (
    <div
      className="panel"
      style={{
        background: 'rgba(14, 22, 30, 0.72)',
        borderColor: 'rgba(54, 182, 160, 0.35)',
      }}
      aria-label={`Innings ${summary.innings} recap`}
    >
      <div className="panel-header" style={{ padding: '10px 14px' }}>
        <span className="display-caps" style={{ fontSize: 13.5, color: 'var(--accent-lime)' }}>
          Innings {summary.innings} Summary · Cycle #{summary.cycle}
        </span>
        <span
          className="mono"
          data-summary-source={summary.source}
          style={{
            padding: '2px 8px',
            borderRadius: 999,
            fontSize: 10.5,
            border: '1px solid',
            borderColor: isAi ? 'rgba(54, 182, 160, 0.45)' : 'rgba(118, 132, 145, 0.35)',
            color: isAi ? 'var(--team-mar)' : 'var(--text-secondary)',
          }}
        >
          {isAi ? 'AI Recap' : 'Computed Recap (Fallback)'}
        </span>
      </div>
      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
          {summary.summary}
        </p>
        <ul
          style={{
            margin: 0,
            padding: 0,
            listStyle: 'none',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {summary.highlights.map((item, idx) => (
            <li
              key={idx}
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                fontSize: 13,
                color: 'var(--text-secondary)',
              }}
            >
              <span className="mono" style={{ color: 'var(--accent-lime)', fontWeight: 700, flexShrink: 0 }}>
                0{idx + 1}
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
});
