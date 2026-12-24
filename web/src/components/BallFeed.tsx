'use client';

import React, { memo } from 'react';
import type { BallEvent } from '../lib/types';

function outcomeBadge(ball: BallEvent): { label: string; className: string } {
  if (ball.wicket.isWicket) return { label: 'W', className: 'ball-chip ball-chip--wicket' };
  if (ball.extras.type === 'wide') return { label: `${ball.totalRuns}wd`, className: 'ball-chip ball-chip--extra' };
  if (ball.extras.type === 'no_ball') return { label: `${ball.totalRuns}nb`, className: 'ball-chip ball-chip--extra' };
  if (ball.runsOffBat === 4) return { label: '4', className: 'ball-chip ball-chip--four' };
  if (ball.runsOffBat === 6) return { label: '6', className: 'ball-chip ball-chip--six' };
  if (ball.totalRuns === 0) return { label: '0', className: 'ball-chip ball-chip--dot' };
  return { label: String(ball.totalRuns), className: 'ball-chip' };
}

export const BallFeed = memo(function BallFeed({ balls }: { balls: BallEvent[] }) {
  return (
    <section className="panel" aria-label="Ball-by-ball commentary">
      <div className="panel-header">
        <h2 className="panel-title">Ball-by-Ball Commentary</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          {balls.length} deliveries
        </span>
      </div>

      {balls.length === 0 ? (
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
            Waiting for the next delivery from the live match stream…
          </div>
          <div className="skeleton" style={{ height: 48 }} />
        </div>
      ) : (
        <div className="feed-list">
          {balls.map((ball) => {
            const badge = outcomeBadge(ball);
            const overNotation = `${ball.over - 1}.${ball.ballInOver}${ball.legalBall ? '' : '*'}`;
            const rowHighlight = ball.wicket.isWicket
              ? ' feed-row--wicket'
              : ball.runsOffBat === 4 || ball.runsOffBat === 6
                ? ' feed-row--boundary'
                : '';
            return (
              <article key={ball.seq} className={`feed-row${rowHighlight}`} data-seq={ball.seq}>
                <div className="mono" style={{ fontSize: 12.5, color: 'var(--text-secondary)', paddingTop: 3 }}>
                  <div style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{overNotation}</div>
                  <div style={{ fontSize: 11, opacity: 0.68 }}>#{ball.seq}</div>
                </div>
                <div>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                    {ball.bowler} to {ball.batter}
                    <span className="mono" style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                      {' '}
                      · {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                    </span>
                  </div>
                  {ball.commentary ? (
                    <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.48 }}>
                      {ball.commentary}
                    </p>
                  ) : (
                    <div
                      className="skeleton"
                      style={{ height: 14, width: '72%', marginTop: 7, borderRadius: 4 }}
                      aria-label="Generating commentary"
                    />
                  )}
                  {ball.commentary && ball.commentarySource && (
                    <span
                      className="mono"
                      style={{
                        display: 'inline-block',
                        marginTop: 5,
                        padding: '1px 7px',
                        borderRadius: 999,
                        fontSize: 10.5,
                        border: '1px solid',
                        borderColor:
                          ball.commentarySource === 'ai'
                            ? 'rgba(54, 182, 160, 0.4)'
                            : 'rgba(164, 175, 184, 0.25)',
                        color:
                          ball.commentarySource === 'ai'
                            ? 'var(--accent-teal)'
                            : 'var(--text-secondary)',
                      }}
                    >
                      {ball.commentarySource === 'ai' ? 'AI commentary' : 'Template fallback'}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
});
