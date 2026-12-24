'use client';

import React, { memo } from 'react';
import type { BallEvent, MatchScorecardFacts, MatchSummary } from '../lib/types';

function formatBallBadge(ball: BallEvent): { label: string; className: string } {
  if (ball.wicket.isWicket) {
    return { label: 'W', className: 'ball-chip ball-chip--wicket' };
  }
  if (ball.extras.type === 'wide') {
    return { label: `${ball.totalRuns}wd`, className: 'ball-chip ball-chip--extra' };
  }
  if (ball.extras.type === 'no_ball') {
    return { label: `${ball.totalRuns}nb`, className: 'ball-chip ball-chip--extra' };
  }
  if (ball.runsOffBat === 4) {
    return { label: '4', className: 'ball-chip ball-chip--four' };
  }
  if (ball.runsOffBat === 6) {
    return { label: '6', className: 'ball-chip ball-chip--six' };
  }
  return { label: String(ball.totalRuns), className: 'ball-chip' };
}

interface ScoreboardProps {
  match: MatchSummary;
  scorecard: MatchScorecardFacts | null;
  balls: BallEvent[];
}

export const Scoreboard = memo(function Scoreboard({
  match,
  scorecard,
  balls,
}: ScoreboardProps) {
  const activeInnings = scorecard?.innings.find((i) => i.innings === match.currentInnings);
  const battingTeamName =
    activeInnings?.battingTeam ??
    (match.currentInnings === 1 ? match.teams[0].name : match.teams[1].name);
  const bowlingTeamName =
    activeInnings?.bowlingTeam ??
    (match.currentInnings === 1 ? match.teams[1].name : match.teams[0].name);

  const strikerName = scorecard?.currentBatters?.[0];
  const nonStrikerName = scorecard?.currentBatters?.[1];
  const strikerStat = activeInnings?.batters.find((b) => b.name === strikerName);
  const nonStrikerStat = activeInnings?.batters.find((b) => b.name === nonStrikerName);
  const bowlerStat = activeInnings?.bowlers.find((b) => b.name === scorecard?.currentBowler);

  const recentStrip = [...balls].slice(0, 12).reverse();

  const statusText =
    match.status === 'innings_break'
      ? 'INNINGS BREAK'
      : match.status === 'completed'
        ? 'MATCH COMPLETE'
        : `INNINGS ${match.currentInnings} LIVE`;

  return (
    <section className="scoreboard-card" aria-label="Live match scoreboard">
      <div className="score-top-row">
        <div>
          <h1 className="match-title">
            {match.teams[0].name} ({match.teams[0].shortName}) vs {match.teams[1].name} (
            {match.teams[1].shortName})
          </h1>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 2 }}>
            Batting: <strong style={{ color: 'var(--text-primary)' }}>{battingTeamName}</strong> ·
            Bowling: {bowlingTeamName}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="status-pill mono">Cycle #{match.cycle}</span>
          <span
            className="status-pill"
            style={{
              borderColor:
                match.status === 'live' ? 'rgba(183, 227, 106, 0.5)' : 'var(--border-slate)',
              color: match.status === 'live' ? 'var(--accent-lime)' : 'var(--text-primary)',
            }}
          >
            {statusText}
          </span>
        </div>
      </div>

      <div className="score-hero-row">
        <div className="score-main">
          <div className="display-score score-figures" data-testid="live-score">
            {match.score.runs}/{match.score.wickets}
          </div>
          <div className="score-overs tabular" data-testid="live-overs">
            ({match.score.overs} ov)
          </div>
        </div>

        <div className="score-rates tabular">
          <span>
            CRR <strong style={{ color: 'var(--text-primary)' }}>{match.score.runRate.toFixed(2)}</strong>
          </span>
          {match.target !== null && (
            <>
              <span>
                Target <strong style={{ color: 'var(--accent-lime)' }}>{match.target}</strong>
              </span>
              {scorecard &&
                scorecard.requiredRuns !== null &&
                scorecard.ballsRemaining !== null && (
                <span>
                  Need{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {scorecard.requiredRuns}
                  </strong>{' '}
                  off {scorecard.ballsRemaining}b
                  {scorecard.requiredRunRate !== null
                    ? ` (RRR ${scorecard.requiredRunRate.toFixed(2)})`
                    : ''}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      <div className="crease-grid tabular">
        <div className="crease-item">
          <span className="crease-label">At the crease</span>
          {strikerName ? (
            <span className="crease-value">
              {strikerName}* {strikerStat ? `${strikerStat.runs} (${strikerStat.ballsFaced})` : ''}
              {nonStrikerName
                ? ` · ${nonStrikerName} ${nonStrikerStat ? `${nonStrikerStat.runs} (${nonStrikerStat.ballsFaced})` : ''}`
                : ''}
            </span>
          ) : (
            <span className="crease-value" style={{ color: 'var(--text-secondary)' }}>
              Awaiting first delivery
            </span>
          )}
        </div>
        <div className="crease-item">
          <span className="crease-label">Current bowler</span>
          {scorecard?.currentBowler ? (
            <span className="crease-value">
              {scorecard.currentBowler}{' '}
              {bowlerStat
                ? `${bowlerStat.wickets}/${bowlerStat.runsConceded} (${bowlerStat.overs})`
                : ''}
            </span>
          ) : (
            <span className="crease-value" style={{ color: 'var(--text-secondary)' }}>
              —
            </span>
          )}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
          Recent balls
        </div>
        <div className="recent-strip" aria-label="Recent deliveries">
          {recentStrip.length === 0 ? (
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Waiting for deliveries…
            </span>
          ) : (
            recentStrip.map((b) => {
              const badge = formatBallBadge(b);
              return (
                <span
                  key={b.seq}
                  className={badge.className}
                  title={`Over ${b.over - 1}.${b.ballInOver}: ${b.batter} vs ${b.bowler}`}
                >
                  {badge.label}
                </span>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
});
