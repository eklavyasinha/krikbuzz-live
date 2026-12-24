'use client';

import React, { memo, useState } from 'react';
import type { InningsScorecard } from '../lib/types';

function cumulativeProgression(inn: InningsScorecard): Array<{ over: number; totalRuns: number; wickets: number; overRuns: number }> {
  let running = 0;
  return inn.overTotals.map((ov) => {
    running += ov.runs;
    return { over: ov.over, totalRuns: running, wickets: ov.wickets, overRuns: ov.runs };
  });
}

export const MatchCharts = memo(function MatchCharts({
  innings,
  target,
}: {
  innings: InningsScorecard[];
  target: number | null;
}) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    innings.length > 1 ? 2 : 1
  );

  if (innings.length === 0 || innings.every((i) => i.overTotals.length === 0)) {
    return (
      <div className="chart-card" style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
        Over-by-over Manhattan and run-rate progression appear as soon as deliveries are bowled.
      </div>
    );
  }

  const inn1 = innings.find((i) => i.innings === 1) ?? null;
  const inn2 = innings.find((i) => i.innings === 2) ?? null;
  const manhattanInn =
    (selectedInnings === 2 && inn2 ? inn2 : inn1) ?? innings[innings.length - 1]!;

  const maxOverRuns = Math.max(
    12,
    ...manhattanInn.overTotals.map((o) => o.runs)
  );

  const prog1 = inn1 ? cumulativeProgression(inn1) : [];
  const prog2 = inn2 ? cumulativeProgression(inn2) : [];
  const maxOversX = Math.max(
    6,
    prog1[prog1.length - 1]?.over ?? 0,
    prog2[prog2.length - 1]?.over ?? 0
  );
  const maxCumY = Math.max(
    40,
    target ?? 0,
    prog1[prog1.length - 1]?.totalRuns ?? 0,
    prog2[prog2.length - 1]?.totalRuns ?? 0
  );

  const W = 420;
  const H = 172;
  const PAD_L = 34;
  const PAD_R = 12;
  const PAD_T = 14;
  const PAD_B = 26;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const toX = (ov: number) => PAD_L + (ov / maxOversX) * plotW;
  const toY = (runs: number) => PAD_T + plotH - (runs / maxCumY) * plotH;

  const linePoints = (pts: ReturnType<typeof cumulativeProgression>) =>
    [
      `${toX(0).toFixed(1)},${toY(0).toFixed(1)}`,
      ...pts.map((p) => `${toX(p.over).toFixed(1)},${toY(p.totalRuns).toFixed(1)}`),
    ].join(' ');

  return (
    <div className="chart-grid" aria-label="Innings momentum and run-rate progression">
      {/* Manhattan per-over chart */}
      <div className="chart-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>Manhattan · Runs per Over</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              {manhattanInn.battingTeam} (dots indicate wickets)
            </div>
          </div>
          {inn1 && inn2 && (
            <div style={{ display: 'flex', gap: 4 }}>
              {([1, 2] as const).map((num) => (
                <button
                  key={num}
                  type="button"
                  className="btn btn-sm"
                  style={{
                    minHeight: 26,
                    padding: '0 8px',
                    fontSize: 11,
                    background:
                      manhattanInn.innings === num ? 'var(--accent-lime)' : 'var(--surface-2)',
                    borderColor:
                      manhattanInn.innings === num ? 'var(--accent-lime)' : 'var(--border-slate)',
                    color: manhattanInn.innings === num ? '#0B1118' : 'var(--text-secondary)',
                  }}
                  onClick={() => setSelectedInnings(num)}
                >
                  Inn {num}
                </button>
              ))}
            </div>
          )}
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="img"
          aria-label={`Manhattan bar chart for Innings ${manhattanInn.innings}`}
        >
          {[0, 0.5, 1].map((ratio) => {
            const val = Math.round(maxOverRuns * ratio);
            const y = PAD_T + plotH - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={W - PAD_R}
                  y2={y}
                  stroke="rgba(164, 175, 184, 0.16)"
                  strokeDasharray="3 3"
                />
                <text x={PAD_L - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#A4AFB8">
                  {val}
                </text>
              </g>
            );
          })}

          {manhattanInn.overTotals.map((ov) => {
            const totalSlots = Math.max(manhattanInn.overTotals.length, 6);
            const slotW = plotW / totalSlots;
            const barW = Math.max(6, Math.min(20, slotW * 0.66));
            const x = PAD_L + (ov.over - 1) * slotW + (slotW - barW) / 2;
            const barH = Math.max(2, (ov.runs / maxOverRuns) * plotH);
            const y = PAD_T + plotH - barH;
            const fill = manhattanInn.innings === 2 ? '#B7E36A' : '#36B6A0';
            return (
              <g key={ov.over}>
                <rect x={x} y={y} width={barW} height={barH} rx={3} fill={fill} opacity={0.9}>
                  <title>{`Over ${ov.over}: ${ov.runs} runs, ${ov.wickets} wicket(s)`}</title>
                </rect>
                {Array.from({ length: ov.wickets }).map((_, wi) => (
                  <circle
                    key={wi}
                    cx={x + barW / 2}
                    cy={Math.max(8, y - 6 - wi * 8)}
                    r={3.2}
                    fill="#E36B6B"
                    stroke="#0B1118"
                    strokeWidth="1"
                  />
                ))}
                {(ov.over === 1 || ov.over % 5 === 0 || ov.over === manhattanInn.overTotals.length) && (
                  <text
                    x={x + barW / 2}
                    y={H - 8}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="#A4AFB8"
                  >
                    {ov.over}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Run Progression Worm */}
      <div className="chart-card">
        <div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>Innings Progression Worm</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', gap: 12, marginTop: 2 }}>
            {inn1 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 3, borderRadius: 2, background: '#36B6A0' }} />
                {inn1.battingTeam} ({inn1.score.runs}/{inn1.score.wickets})
              </span>
            )}
            {inn2 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 3, borderRadius: 2, background: '#B7E36A' }} />
                {inn2.battingTeam} ({inn2.score.runs}/{inn2.score.wickets})
              </span>
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="img"
          aria-label="Cumulative runs progression worm"
        >
          {[0, 0.5, 1].map((ratio) => {
            const val = Math.round(maxCumY * ratio);
            const y = PAD_T + plotH - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={W - PAD_R}
                  y2={y}
                  stroke="rgba(164, 175, 184, 0.16)"
                  strokeDasharray="3 3"
                />
                <text x={PAD_L - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#A4AFB8">
                  {val}
                </text>
              </g>
            );
          })}

          {target !== null && (
            <line
              x1={PAD_L}
              y1={toY(target)}
              x2={W - PAD_R}
              y2={toY(target)}
              stroke="rgba(232, 184, 78, 0.55)"
              strokeDasharray="4 3"
            />
          )}

          {prog1.length > 0 && (
            <polyline
              fill="none"
              stroke="#36B6A0"
              strokeWidth="2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={linePoints(prog1)}
            />
          )}

          {prog2.length > 0 && (
            <polyline
              fill="none"
              stroke="#B7E36A"
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={linePoints(prog2)}
            />
          )}

          {prog1.map(
            (p) =>
              p.wickets > 0 && (
                <circle
                  key={`w1-${p.over}`}
                  cx={toX(p.over)}
                  cy={toY(p.totalRuns)}
                  r={3.5}
                  fill="#E36B6B"
                  stroke="#0B1118"
                  strokeWidth="1"
                />
              )
          )}
          {prog2.map(
            (p) =>
              p.wickets > 0 && (
                <circle
                  key={`w2-${p.over}`}
                  cx={toX(p.over)}
                  cy={toY(p.totalRuns)}
                  r={3.5}
                  fill="#E36B6B"
                  stroke="#0B1118"
                  strokeWidth="1"
                />
              )
          )}

          {[0, Math.round(maxOversX / 2), maxOversX].map((ovTick) => (
            <text
              key={ovTick}
              x={toX(ovTick)}
              y={H - 8}
              textAnchor="middle"
              fontSize="9.5"
              fill="#A4AFB8"
            >
              {ovTick} ov
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
});
