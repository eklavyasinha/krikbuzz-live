'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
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

function buildClientFallbackText(ball: BallEvent): string {
  const scoreLabel = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs})`;
  if (ball.wicket.isWicket) {
    const how = ball.wicket.type ? ` (${ball.wicket.type})` : '';
    return `WICKET! ${ball.bowler} dismisses ${ball.wicket.playerOut ?? ball.batter}${how}. ${scoreLabel}.`;
  }
  if (ball.extras.type === 'wide') {
    return `Wide called against ${ball.bowler}, +${ball.totalRuns} extra to ${ball.battingTeam}. ${scoreLabel}.`;
  }
  if (ball.extras.type === 'no_ball') {
    return `No-ball from ${ball.bowler}, ${ball.totalRuns} run(s) added. ${scoreLabel}.`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} over the rope! ${scoreLabel}.`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} pierces the field off ${ball.bowler}. ${scoreLabel}.`;
  }
  if (ball.totalRuns === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.batter} quiet. ${scoreLabel}.`;
  }
  return `${ball.batter} collects ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'} off ${ball.bowler}. ${scoreLabel}.`;
}

function formatSourceLabel(ball: BallEvent, fallbackApplied: boolean): { label: string } | null {
  if (!fallbackApplied && ball.commentarySource === 'ai') {
    return { label: 'AI' };
  }
  return null;
}

const DEFAULT_VISIBLE_BALLS = 14;
const PENDING_COMMENTARY_MAX_MS = 6_000;

export const BallFeed = memo(function BallFeed({ balls }: { balls: BallEvent[] }) {
  const [showAll, setShowAll] = useState(false);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const firstSeenBySeqRef = useRef<Map<number, number>>(new Map());
  const visibleBalls = showAll ? balls : balls.slice(0, DEFAULT_VISIBLE_BALLS);

  const nowSnapshotMs = Date.now();
  for (const b of visibleBalls.slice(0, 2)) {
    if (!b.commentary && !firstSeenBySeqRef.current.has(b.seq)) {
      firstSeenBySeqRef.current.set(b.seq, nowSnapshotMs);
    }
  }
  const hasTopPending = visibleBalls.slice(0, 2).some((b) => {
    if (b.commentary) return false;
    const seenAt = firstSeenBySeqRef.current.get(b.seq) ?? tickNowMs;
    const parsedCreated = Date.parse(b.createdAt);
    const serverAge = Number.isFinite(parsedCreated) ? Math.max(0, tickNowMs - parsedCreated) : 0;
    const seenAge = Math.max(0, tickNowMs - seenAt);
    return Math.min(serverAge, seenAge) < PENDING_COMMENTARY_MAX_MS && seenAge < PENDING_COMMENTARY_MAX_MS;
  });

  useEffect(() => {
    if (!hasTopPending) return;
    const timer = setInterval(() => {
      setTickNowMs(Date.now());
    }, 1_000);
    return () => clearInterval(timer);
  }, [hasTopPending]);

  // Compute per-(cycle, innings, over) summaries for full received cycle balls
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
          {visibleBalls.map((ball, idx) => {
            const badge = outcomeBadge(ball);
            const overNotation = `${ball.over - 1}.${ball.ballInOver}${ball.legalBall ? '' : '*'}`;
            const rowHighlight = ball.wicket.isWicket
              ? ' feed-row--wicket'
              : ball.runsOffBat === 6
                ? ' feed-row--six'
                : ball.runsOffBat === 4
                  ? ' feed-row--four'
                  : '';

            const prev = idx > 0 ? visibleBalls[idx - 1] : null;
            const showOverHeader =
              !prev || prev.over !== ball.over || prev.innings !== ball.innings;
            const overKey = `${ball.cycle}-${ball.innings}-${ball.over}`;
            const ovStats = overSummaries.get(overKey);
            const seenAt = firstSeenBySeqRef.current.get(ball.seq) ?? tickNowMs;
            const parsedCreated = Date.parse(ball.createdAt);
            const serverAge = Number.isFinite(parsedCreated) ? Math.max(0, tickNowMs - parsedCreated) : 0;
            const seenAge = Math.max(0, tickNowMs - seenAt);
            const isFreshPending =
              !ball.commentary &&
              idx < 2 &&
              seenAge < PENDING_COMMENTARY_MAX_MS &&
              serverAge < PENDING_COMMENTARY_MAX_MS;
            const resolvedCommentary = ball.commentary ?? (isFreshPending ? null : buildClientFallbackText(ball));
            const fallbackApplied = !ball.commentary && resolvedCommentary !== null;
            const sourceMeta = resolvedCommentary ? formatSourceLabel(ball, fallbackApplied) : null;

            return (
              <React.Fragment key={ball.seq}>
                {showOverHeader && (
                  <div className="over-divider">
                    <span className="mono" style={{ color: 'var(--text-primary)', fontWeight: 700, fontSize: 12 }}>
                      {ball.innings === 1 ? '1ST INNINGS' : '2ND INNINGS'} · OVER {ball.over}
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 11.5 }}>
                      {ovStats && ovStats.hasBallOne
                        ? `${ovStats.runs} run${ovStats.runs === 1 ? '' : 's'}${ovStats.wickets > 0 ? ` · ${ovStats.wickets} wkt` : ''} · `
                        : ''}
                      {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} ({ball.scoreAfter.overs})
                    </span>
                  </div>
                )}

                <article className={`feed-row${rowHighlight}`} data-seq={ball.seq}>
                  <div className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)', paddingTop: 4 }}>
                    <div style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{overNotation}</div>
                  </div>
                  <div>
                    <span className={badge.className}>{badge.label}</span>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {ball.bowler} to {ball.batter}
                        <span className="mono" style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                          {' '}
                          · {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                        </span>
                      </div>
                      {sourceMeta && (
                        <span
                          className="mono"
                          data-source={ball.commentarySource}
                          style={{
                            fontSize: 10,
                            letterSpacing: '0.04em',
                            padding: '1px 5px',
                            borderRadius: 4,
                            background: 'var(--surface-raised)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-muted)',
                            fontWeight: 600,
                          }}
                        >
                          {sourceMeta.label}
                        </span>
                      )}
                    </div>
                    {resolvedCommentary ? (
                      <p style={{ margin: '5px 0 0', fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                        {resolvedCommentary}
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

          {balls.length > DEFAULT_VISIBLE_BALLS && (
            <div style={{ padding: '12px 16px', display: 'flex', justifyContent: 'center', background: 'var(--surface-raised)', borderTop: '1px solid var(--border-hairline)' }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll
                  ? `Show latest ${DEFAULT_VISIBLE_BALLS} deliveries`
                  : `Show all ${balls.length} deliveries`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
});
