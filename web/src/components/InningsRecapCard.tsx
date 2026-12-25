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
      aria-label={`Innings ${summary.innings} recap`}
    >
      <div className="panel-header" style={{ padding: '10px 16px' }}>
        <span className="panel-title">
          Innings {summary.innings} Summary
        </span>
        {isAi && (
          <span
            className="mono"
            data-summary-source={summary.source}
            style={{
              fontSize: 10,
              letterSpacing: '0.04em',
              padding: '1px 5px',
              borderRadius: 4,
              background: 'var(--surface-panel)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--text-muted)',
              fontWeight: 600,
            }}
          >
            AI
          </span>
        )}
      </div>
      <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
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
              <span className="mono" style={{ color: 'var(--text-muted)', fontWeight: 700, flexShrink: 0 }}>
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
