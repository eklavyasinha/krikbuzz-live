'use client';

import React, { memo } from 'react';
import type { BallEvent } from '../lib/types';

function outcomeBadge(ball: BallEvent): { label: string; className: string } {
  if (ball.wicket.isWicket) return { label: 'W', className: 'ball-chip ball-chip--wicket' };
  if (ball.extras.type === 'wide') return { label: `${ball.totalRuns}wd`, className: 'ball-chip ball-chip--extra' };
  if (ball.extras.type === 'no_ball') return { label: `${ball.totalRuns}nb`, className: 'ball-chip ball-chip--extra' };
  if (ball.runsOffBat === 4) return { label: '4', className: 'ball-chip ball-chip--four' };
  if (ball.runsOffBat === 6) return { label: '6', className: 'ball-chip ball-chip--six' };
  return { label: String(ball.totalRuns), className: 'ball-chip' };
}

export const BallFeed = memo(function BallFeed({ balls }: { balls: BallEvent[] }) {
  return (
    <section className="panel" aria-label="Ball-by-ball commentary">
      <div className="panel-header">
        <h2 className="panel-title">Ball-by-Ball Feed</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          {balls.length} deliveries shown
        </span>
      </div>

      {balls.length === 0 ? (
        <div className="panel-body" style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
          Waiting for the next delivery from the live match stream…
        </div>
      ) : (
        <div className="feed-list">
          {balls.map((ball) => {
            const badge = outcomeBadge(ball);
            const overNotation = `${ball.over - 1}.${ball.ballInOver}${ball.legalBall ? '' : '*'}`;
            return (
              <article key={ball.seq} className="feed-row" data-seq={ball.seq}>
                <div className="mono" style={{ fontSize: 13, color: 'var(--text-secondary)', paddingTop: 4 }}>
                  <div>{overNotation}</div>
                  <div style={{ fontSize: 11, opacity: 0.7 }}>#{ball.seq}</div>
                </div>
                <div>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                    {ball.bowler} to {ball.batter}
                    <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                      {' '}
                      · {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                    </span>
                  </div>
                  <p
                    style={{
                      margin: '4px 0 0',
                      fontSize: 14,
                      color: ball.commentary ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {ball.commentary ?? 'Generating commentary…'}
                  </p>
                  {ball.commentary && ball.commentarySource && (
                    <span
                      className="mono"
                      style={{
                        display: 'inline-block',
                        marginTop: 4,
                        fontSize: 11,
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
