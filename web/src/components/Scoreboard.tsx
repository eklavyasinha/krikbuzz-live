'use client';

import React, { memo, useEffect, useState } from 'react';
import type { BallEvent, MatchScorecardFacts, MatchSummary } from '../lib/types';

function formatBallBadge(
  ball: BallEvent,
  isLatest: boolean
): { label: string; className: string } {
  const latestCls = isLatest ? ' ball-chip--latest' : '';
  if (ball.wicket.isWicket) {
    return { label: 'W', className: `ball-chip ball-chip--wicket${latestCls}` };
  }
  if (ball.extras.type === 'wide') {
    return { label: `${ball.totalRuns}wd`, className: `ball-chip ball-chip--extra${latestCls}` };
  }
  if (ball.extras.type === 'no_ball') {
    return { label: `${ball.totalRuns}nb`, className: `ball-chip ball-chip--extra${latestCls}` };
  }
  if (ball.runsOffBat === 4) {
    return { label: '4', className: `ball-chip ball-chip--four${latestCls}` };
  }
  if (ball.runsOffBat === 6) {
    return { label: '6', className: `ball-chip ball-chip--six${latestCls}` };
  }
  if (ball.totalRuns === 0) {
    return { label: '0', className: `ball-chip ball-chip--dot${latestCls}` };
  }
  return { label: String(ball.totalRuns), className: `ball-chip${latestCls}` };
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
  const [wicketFlash, setWicketFlash] = useState(false);

  const latestBall = balls[0];
  useEffect(() => {
    if (!latestBall?.wicket.isWicket) return;
    setWicketFlash(true);
    const timer = setTimeout(() => setWicketFlash(false), 700);
    return () => clearTimeout(timer);
  }, [latestBall?.seq, latestBall?.wicket.isWicket]);

  const activeInnings = scorecard?.innings.find((i) => i.innings === match.currentInnings);
  const battingTeamName =
    activeInnings?.battingTeam ??
    (match.currentInnings === 1 ? match.teams[0].name : match.teams[1].name);

  const teamABatting = battingTeamName === match.teams[0].name;
  const teamBBatting = battingTeamName === match.teams[1].name;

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
        ? 'FINAL'
        : `INN ${match.currentInnings} LIVE`;

  return (
    <section
      className={`scoreboard-hero${wicketFlash ? ' scoreboard-hero--wicket' : ''}`}
      aria-label="Live match scoreboard"
    >
      <div className="hero-header-row">
        <div>
          <h1 className="sr-only">
            {match.teams[0].name} ({match.teams[0].shortName}) vs {match.teams[1].name} (
            {match.teams[1].shortName})
          </h1>
          <div className="teams-matchup">
            <span className={`team-chip${teamABatting ? ' team-chip--batting' : ''}`}>
              <span className="team-crest team-crest--mar" aria-hidden="true">
                {match.teams[0].shortName}
              </span>
              <span>{match.teams[0].name}</span>
              {teamABatting && match.status === 'live' && (
                <span className="mono" style={{ fontSize: 10, color: 'var(--accent-lime)' }}>
                  BAT
                </span>
              )}
            </span>

            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>VS</span>

            <span className={`team-chip${teamBBatting ? ' team-chip--batting' : ''}`}>
              <span className="team-crest team-crest--blz" aria-hidden="true">
                {match.teams[1].shortName}
              </span>
              <span>{match.teams[1].name}</span>
              {teamBBatting && match.status === 'live' && (
                <span className="mono" style={{ fontSize: 10, color: 'var(--accent-lime)' }}>
                  BAT
                </span>
              )}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="status-pill mono">Cycle #{match.cycle}</span>
          <span className={`status-pill${match.status === 'live' ? ' status-pill--live' : ''}`}>
            {match.status === 'live' && <span className="status-dot status-dot--live" aria-hidden="true" />}
            {statusText}
          </span>
        </div>
      </div>

      <div className="hero-main-grid">
        <div className="hero-score-block">
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Batting now: <strong style={{ color: 'var(--text-primary)' }}>{battingTeamName}</strong>
          </div>

          <div className="hero-score-line">
            <div className="display-score score-figures" data-testid="live-score">
              <span key={`${match.score.runs}-${match.score.wickets}`} style={{ display: 'inline-block' }}>
                {match.score.runs}/{match.score.wickets}
              </span>
            </div>
            <div className="score-overs-pill mono" data-testid="live-overs">
              ({match.score.overs} ov)
            </div>
          </div>

          <div className="stat-chips-row tabular">
            <div className="stat-chip">
              <span className="stat-chip-label">CRR</span>
              <span className="stat-chip-value mono">{match.score.runRate.toFixed(2)}</span>
            </div>
            {match.target !== null && (
              <div className="stat-chip">
                <span className="stat-chip-label">Target</span>
                <span className="stat-chip-value mono" style={{ color: 'var(--accent-lime)' }}>
                  {match.target}
                </span>
              </div>
            )}
            {match.target !== null &&
              scorecard &&
              scorecard.requiredRuns !== null &&
              scorecard.ballsRemaining !== null && (
                <>
                  <div className="stat-chip">
                    <span className="stat-chip-label">Need</span>
                    <span className="stat-chip-value mono">
                      {scorecard.requiredRuns} off {scorecard.ballsRemaining}b
                    </span>
                  </div>
                  {scorecard.requiredRunRate !== null && (
                    <div className="stat-chip">
                      <span className="stat-chip-label">RRR</span>
                      <span className="stat-chip-value mono">
                        {scorecard.requiredRunRate.toFixed(2)}
                      </span>
                    </div>
                  )}
                </>
              )}
          </div>
        </div>

        <div className="duel-grid tabular">
          <div className="duel-card">
            <div className="duel-card-title">
              <span>Batters</span>
              <span>R (B) · SR</span>
            </div>
            {strikerName ? (
              <>
                <div className="player-line player-line--striker">
                  <span>
                    {strikerName}
                    <span style={{ color: 'var(--accent-lime)', marginLeft: 3 }}>*</span>
                  </span>
                  <span className="mono">
                    {strikerStat ? `${strikerStat.runs} (${strikerStat.ballsFaced})` : '0 (0)'}{' '}
                    <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', fontWeight: 500 }}>
                      · {strikerStat ? strikerStat.strikeRate.toFixed(0) : '0'}
                    </span>
                  </span>
                </div>
                {nonStrikerName && (
                  <div className="player-line" style={{ color: 'var(--text-secondary)' }}>
                    <span>{nonStrikerName}</span>
                    <span className="mono">
                      {nonStrikerStat
                        ? `${nonStrikerStat.runs} (${nonStrikerStat.ballsFaced})`
                        : '0 (0)'}{' '}
                      <span style={{ fontSize: 11.5 }}>
                        · {nonStrikerStat ? nonStrikerStat.strikeRate.toFixed(0) : '0'}
                      </span>
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Awaiting opening delivery
              </div>
            )}
          </div>

          <div className="duel-card">
            <div className="duel-card-title">
              <span>Bowler</span>
              <span>W-R (O) · Econ</span>
            </div>
            {scorecard?.currentBowler ? (
              <>
                <div className="player-line player-line--striker">
                  <span>{scorecard.currentBowler}</span>
                  <span className="mono" style={{ color: 'var(--accent-teal)' }}>
                    {bowlerStat
                      ? `${bowlerStat.wickets}/${bowlerStat.runsConceded} (${bowlerStat.overs})`
                      : '0/0 (0.0)'}
                  </span>
                </div>
                {bowlerStat && (
                  <div className="player-line" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    <span>Economy</span>
                    <span className="mono">{bowlerStat.economy.toFixed(2)}</span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>—</div>
            )}
          </div>
        </div>
      </div>

      <div className="recent-wrap">
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
          Recent balls
        </span>
        <div className="recent-strip" aria-label="Recent deliveries">
          {recentStrip.length === 0 ? (
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Waiting for deliveries…
            </span>
          ) : (
            recentStrip.map((b, idx) => {
              const badge = formatBallBadge(b, idx === recentStrip.length - 1);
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
