'use client';

import React, { memo } from 'react';
import type { BallEvent } from '../lib/types';

function outcomeBadge(ball: BallEvent): { label: string; className: string } {
  if (ball.wicket.isWicket) return { label: 'W', className: 'ball-chip ball-chip--feed ball-chip--wicket' };
  if (ball.extras.type === 'wide') return { label: `${ball.totalRuns}wd`, className: 'ball-chip ball-chip--feed ball-chip--extra' };
  if (ball.extras.type === 'no_ball') return { label: `${ball.totalRuns}nb`, className: 'ball-chip ball-chip--feed ball-chip--extra' };
  if (ball.runsOffBat === 4) return { label: '4', className: 'ball-chip ball-chip--feed ball-chip--four' };
  if (ball.runsOffBat === 6) return { label: '6', className: 'ball-chip ball-chip--feed ball-chip--six' };
  if (ball.totalRuns === 0) return { label: '0', className: 'ball-chip ball-chip--feed ball-chip--dot' };
  return { label: String(ball.totalRuns), className: 'ball-chip ball-chip--feed' };
}

function formatSourceLabel(ball: BallEvent): { label: string; isAi: boolean } {
  if (ball.commentarySource === 'ai') {
    const providerTag =
      ball.commentaryProvider === 'groq'
        ? 'Groq'
        : ball.commentaryProvider === 'gemini'
          ? 'Gemma'
          : ball.commentaryProvider && ball.commentaryProvider !== 'mock'
            ? ball.commentaryProvider
            : 'Model';
    return { label: `AI · ${providerTag}`, isAi: true };
  }
  return { label: 'Fallback · Ledger', isAi: false };
}

export const BallFeed = memo(function BallFeed({ balls }: { balls: BallEvent[] }) {
  // Compute per-(cycle, innings, over) summaries for visible deliveries, marking truncated oldest slice as partial
  const overSummaries = new Map<string, { runs: number; wickets: number; hasBallOne: boolean }>();
  for (const b of balls) {
    const key = `${b.cycle}-${b.innings}-${b.over}`;
    const curr = overSummaries.get(key) ?? { runs: 0, wickets: 0, hasBallOne: false };
    curr.runs += b.totalRuns;
    if (b.wicket.isWicket) curr.wickets += 1;
    if (b.ballInOver === 1) curr.hasBallOne = true;
    overSummaries.set(key, curr);
  }

  return (
    <section className="panel" aria-label="Ball-by-ball commentary">
      <div className="panel-header">
        <h2 className="panel-title">Broadcast Timeline</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          {balls.length} deliveries
        </span>
      </div>

      {balls.length === 0 ? (
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
            Waiting for the next delivery from the live match stream…
          </div>
          <div className="skeleton" style={{ height: 52 }} />
        </div>
      ) : (
        <div className="feed-list">
          {balls.map((ball, idx) => {
            const badge = outcomeBadge(ball);
            const overNotation = `${ball.over - 1}.${ball.ballInOver}${ball.legalBall ? '' : '*'}`;
            const rowHighlight = ball.wicket.isWicket
              ? ' feed-row--wicket'
              : ball.runsOffBat === 6
                ? ' feed-row--six'
                : ball.runsOffBat === 4
                  ? ' feed-row--four'
                  : '';

            const prev = idx > 0 ? balls[idx - 1] : null;
            const showOverHeader =
              !prev || prev.over !== ball.over || prev.innings !== ball.innings;
            const overKey = `${ball.cycle}-${ball.innings}-${ball.over}`;
            const ovStats = overSummaries.get(overKey);
            const sourceMeta = ball.commentary && ball.commentarySource
              ? formatSourceLabel(ball)
              : null;

            return (
              <React.Fragment key={ball.seq}>
                {showOverHeader && (
                  <div className="over-divider">
                    <span className="display-caps" style={{ color: 'var(--accent-lime)', fontSize: 13 }}>
                      Inn {ball.innings} · Over {ball.over}
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>
                      {ovStats
                        ? `${!ovStats.hasBallOne ? 'shown: ' : ''}${ovStats.runs} run${ovStats.runs === 1 ? '' : 's'}${ovStats.wickets > 0 ? ` · ${ovStats.wickets} wkt` : ''} · `
                        : ''}
                      {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} ({ball.scoreAfter.overs})
                    </span>
                  </div>
                )}

                <article className={`feed-row${rowHighlight}`} data-seq={ball.seq}>
                  <div className="mono" style={{ fontSize: 12.5, color: 'var(--text-secondary)', paddingTop: 4 }}>
                    <div style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{overNotation}</div>
                    <div style={{ fontSize: 10.5, opacity: 0.65 }}>#{ball.seq}</div>
                  </div>
                  <div>
                    <span className={badge.className}>{badge.label}</span>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {ball.bowler} to {ball.batter}
                        <span className="mono" style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                          {' '}
                          · {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                        </span>
                      </div>
                      {sourceMeta && (
                        <span
                          className="mono"
                          data-source={ball.commentarySource}
                          title={ball.commentaryModel ? `Model: ${ball.commentaryModel}` : undefined}
                          style={{
                            padding: '1px 7px',
                            borderRadius: 999,
                            fontSize: 10,
                            letterSpacing: '0.02em',
                            border: '1px solid',
                            borderColor: sourceMeta.isAi
                              ? 'rgba(54, 182, 160, 0.45)'
                              : 'rgba(118, 132, 145, 0.35)',
                            background: sourceMeta.isAi
                              ? 'rgba(54, 182, 160, 0.1)'
                              : 'rgba(20, 31, 41, 0.8)',
                            color: sourceMeta.isAi ? 'var(--team-mar)' : 'var(--text-secondary)',
                          }}
                        >
                          {sourceMeta.label}
                        </span>
                      )}
                    </div>
                    {ball.commentary ? (
                      <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                        {ball.commentary}
                      </p>
                    ) : (
                      <div
                        className="skeleton"
                        style={{ height: 14, width: '72%', marginTop: 7, borderRadius: 4 }}
                        aria-label="Generating commentary"
                      />
                    )}
                  </div>
                </article>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
});
