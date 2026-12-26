'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import type { InningsScorecard, MatchStatus } from '../lib/types';

function cumulativeProgression(
  inn: InningsScorecard
): Array<{ over: number; totalRuns: number; wickets: number; overRuns: number }> {
  let running = 0;
  return inn.overTotals.map((ov) => {
    running += ov.runs;
    return { over: ov.over, totalRuns: running, wickets: ov.wickets, overRuns: ov.runs };
  });
}

function teamColorForName(battingTeam: string, teamAName?: string): string {
  if (teamAName && battingTeam === teamAName) return '#0E9594';
  return battingTeam.includes('Mariners') ? '#0E9594' : '#D9930D';
}

export const MatchCharts = memo(function MatchCharts({
  innings,
  target,
  teamAName,
  status = 'live',
  currentInnings = 1,
}: {
  innings: InningsScorecard[];
  target: number | null;
  teamAName?: string;
  status?: MatchStatus;
  currentInnings?: 1 | 2;
}) {
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    innings.length > 1 ? 2 : 1
  );
  const prevInningsCountRef = useRef<number>(innings.length);

  useEffect(() => {
    if (innings.length !== prevInningsCountRef.current) {
      prevInningsCountRef.current = innings.length;
      setSelectedInnings(innings.length > 1 ? 2 : 1);
    }
  }, [innings.length]);

  if (innings.length === 0 || innings.every((i) => i.overTotals.length === 0)) {
    return (
      <div className="chart-card" style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
        Over-by-over momentum strip, Manhattan, and run-rate progression appear as deliveries arrive.
      </div>
    );
  }

  const inn1 = innings.find((i) => i.innings === 1) ?? null;
  const inn2 = innings.find((i) => i.innings === 2) ?? null;
  const manhattanInn =
    (selectedInnings === 2 && inn2 ? inn2 : inn1) ?? innings[innings.length - 1]!;

  const isOverActive = (innNum: 1 | 2, legalBalls: number, overNum: number) =>
    status === 'live' &&
    innNum === currentInnings &&
    legalBalls % 6 !== 0 &&
    overNum === Math.floor(legalBalls / 6) + 1;

  // Last 10 overs across match timeline (prioritizing latest completed/active overs)
  const combinedOvers = [
    ...(inn1
      ? inn1.overTotals.map((ov) => ({
          ...ov,
          innings: 1 as const,
          battingTeam: inn1.battingTeam,
          inProgress: isOverActive(1, inn1.score.legalBalls, ov.over),
        }))
      : []),
    ...(inn2
      ? inn2.overTotals.map((ov) => ({
          ...ov,
          innings: 2 as const,
          battingTeam: inn2.battingTeam,
          inProgress: isOverActive(2, inn2.score.legalBalls, ov.over),
        }))
      : []),
  ];
  const lastTenOvers = combinedOvers.slice(-10);
  const hasActiveOver = lastTenOvers.some((o) => o.inProgress);
  const manhattanActiveOver = manhattanInn.overTotals.find((ov) =>
    isOverActive(manhattanInn.innings, manhattanInn.score.legalBalls, ov.over)
  )?.over;
  const maxMomentumRuns = Math.max(12, ...lastTenOvers.map((o) => o.runs));

  const maxOverRuns = Math.max(12, ...manhattanInn.overTotals.map((o) => o.runs));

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
  const H = 148;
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-label="Match momentum and graphs">
      {/* Last-10-Overs Momentum Strip */}
      <div className="chart-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="display-caps" style={{ fontSize: 13.5, color: 'var(--text-primary)' }}>
              Last 10 Overs Momentum
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {lastTenOvers.length} over{lastTenOvers.length === 1 ? '' : 's'}
              {hasActiveOver ? ' · * in progress' : ''}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11 }}>
            {inn1 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: teamColorForName(inn1.battingTeam, teamAName) }} />
                {inn1.battingTeam.split(' ')[0]}
              </span>
            )}
            {inn2 && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: teamColorForName(inn2.battingTeam, teamAName) }} />
                {inn2.battingTeam.split(' ')[0]}
              </span>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--text-secondary)' }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--wicket-red)' }} />
              Wkt
            </span>
          </div>
        </div>

        <div className="momentum-strip tabular">
          {lastTenOvers.map((ov) => {
            const pct = Math.max(14, Math.round((ov.runs / maxMomentumRuns) * 100));
            const color = teamColorForName(ov.battingTeam, teamAName);
            return (
              <div
                key={`${ov.innings}-${ov.over}`}
                className="momentum-col"
                title={`Inn ${ov.innings}, Over ${ov.over}${ov.inProgress ? ' (in progress)' : ''}: ${ov.runs} runs, ${ov.wickets} wicket(s)`}
              >
                <div className="momentum-bar-slot">
                  {ov.wickets > 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 3,
                        right: 4,
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: 'var(--wicket-red)',
                      }}
                    />
                  )}
                  <div
                    className="momentum-bar-fill"
                    style={{
                      height: `${pct}%`,
                      background: color,
                      opacity: ov.inProgress ? 0.65 : 1,
                    }}
                  />
                </div>
                <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {ov.runs}
                </span>
                <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  {inn2 ? `I${ov.innings}·${ov.over}` : `Ov ${ov.over}`}{ov.inProgress ? '*' : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Manhattan + Worm Side by Side */}
      <div className="chart-grid">
        <div className="chart-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <div className="panel-title">Manhattan · Runs per Over</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {manhattanInn.battingTeam} · red dots = wickets{manhattanActiveOver ? ` · Ov ${manhattanActiveOver}* live` : ''}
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
                      fontWeight: manhattanInn.innings === num ? 700 : 600,
                      background:
                        manhattanInn.innings === num ? 'var(--accent-coral)' : 'var(--surface-raised)',
                      borderColor:
                        manhattanInn.innings === num ? 'var(--accent-coral)' : 'var(--border-hairline)',
                      color: manhattanInn.innings === num ? '#101828' : 'var(--text-secondary)',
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
                    stroke="#EAECF0"
                    strokeDasharray="3 3"
                  />
                  <text x={PAD_L - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#667085">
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
              const fill = teamColorForName(manhattanInn.battingTeam, teamAName);
              return (
                <g key={ov.over}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={2}
                    fill={fill}
                    fillOpacity={ov.over === manhattanActiveOver ? 0.6 : 1}
                    stroke={ov.over === manhattanActiveOver ? fill : undefined}
                    strokeDasharray={ov.over === manhattanActiveOver ? '2 2' : undefined}
                  >
                    <title>{`Over ${ov.over}${ov.over === manhattanActiveOver ? ' (in progress)' : ''}: ${ov.runs} runs, ${ov.wickets} wicket(s)`}</title>
                  </rect>
                  {Array.from({ length: ov.wickets }).map((_, wi) => (
                    <circle
                      key={wi}
                      cx={x + barW / 2}
                      cy={Math.max(8, y - 6 - wi * 8)}
                      r={3.2}
                      fill="#D92D20"
                      stroke="#FFFFFF"
                      strokeWidth="1.2"
                    />
                  ))}
                  {(ov.over === 1 || ov.over % 5 === 0 || ov.over === manhattanInn.overTotals.length) && (
                    <text
                      x={x + barW / 2}
                      y={H - 8}
                      textAnchor="middle"
                      fontSize="9.5"
                      fill="#667085"
                    >
                      {ov.over}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <div className="chart-card">
          <div>
            <div className="panel-title">Innings Progression Worm</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', gap: 12, marginTop: 3, flexWrap: 'wrap' }}>
              {inn1 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 10, height: 3, borderRadius: 2, background: teamColorForName(inn1.battingTeam, teamAName) }} />
                  {inn1.battingTeam} ({inn1.score.runs}/{inn1.score.wickets})
                </span>
              )}
              {inn2 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 10, height: 3, borderRadius: 2, background: teamColorForName(inn2.battingTeam, teamAName) }} />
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
                    stroke="#EAECF0"
                    strokeDasharray="3 3"
                  />
                  <text x={PAD_L - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#667085">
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
                stroke="#98A2B3"
                strokeDasharray="4 3"
              />
            )}

            {prog1.length > 0 && inn1 && (
              <polyline
                className="worm-line-anim"
                fill="none"
                stroke={teamColorForName(inn1.battingTeam, teamAName)}
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={linePoints(prog1)}
              />
            )}

            {prog2.length > 0 && inn2 && (
              <polyline
                className="worm-line-anim"
                fill="none"
                stroke={teamColorForName(inn2.battingTeam, teamAName)}
                strokeWidth="2.4"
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
                    r={3.2}
                    fill="#D92D20"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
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
                    r={3.2}
                    fill="#D92D20"
                    stroke="#FFFFFF"
                    strokeWidth="1.2"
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
                fill="#667085"
              >
                {ovTick} ov
              </text>
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
});
