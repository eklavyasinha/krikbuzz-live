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

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
  }
  return fullName.slice(0, 2).toUpperCase();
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
  const inn1Summary = scorecard?.innings.find((i) => i.innings === 1);
  const inn2Summary = scorecard?.innings.find((i) => i.innings === 2);

  const teamRoleLabel = (teamName: string, isCurrentlyBatting: boolean): string => {
    if (isCurrentlyBatting && match.status === 'live') {
      return teamName === match.teams[0].name ? '● BATTING' : 'BATTING ●';
    }
    if (inn1Summary?.battingTeam === teamName) {
      return `${inn1Summary.score.runs}/${inn1Summary.score.wickets} (${inn1Summary.score.overs})`;
    }
    if (inn2Summary?.battingTeam === teamName) {
      return `${inn2Summary.score.runs}/${inn2Summary.score.wickets} (${inn2Summary.score.overs})`;
    }
    if (match.status === 'completed') {
      return 'FINAL';
    }
    return 'FIELDING';
  };

  const battingTeamName =
    activeInnings?.battingTeam ??
    (match.currentInnings === 1 ? match.teams[0].name : match.teams[1].name);

  const teamABatting = battingTeamName === match.teams[0].name;
  const teamBBatting = battingTeamName === match.teams[1].name;
  const batBadgeVariant = teamABatting ? 'mar' : 'blz';
  const bowlBadgeVariant = teamABatting ? 'blz' : 'mar';

  const strikerName = scorecard?.currentBatters?.[0];
  const nonStrikerName = scorecard?.currentBatters?.[1];
  const strikerStat = activeInnings?.batters.find((b) => b.name === strikerName);
  const nonStrikerStat = activeInnings?.batters.find((b) => b.name === nonStrikerName);
  const bowlerStat = activeInnings?.bowlers.find((b) => b.name === scorecard?.currentBowler);

  const displayTopBatters =
    !strikerName && activeInnings
      ? [...activeInnings.batters].sort((a, b) => b.runs - a.runs).slice(0, 2)
      : [];
  const displayTopBowler =
    !scorecard?.currentBowler && activeInnings
      ? [...activeInnings.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0] ?? null
      : null;

  const recentStrip = [...balls].slice(0, 12).reverse();

  const statusText =
    match.status === 'innings_break'
      ? 'INNINGS BREAK'
      : match.status === 'completed'
        ? 'FINAL RESULT'
        : `INN ${match.currentInnings} LIVE`;

  let completedSummary: string | null = null;
  if (match.status === 'completed' && match.target !== null) {
    const defendingTeam =
      inn1Summary?.battingTeam ??
      (battingTeamName === match.teams[0].name ? match.teams[1].name : match.teams[0].name);
    if (match.score.runs >= match.target) {
      const wktsLeft = Math.max(1, 10 - match.score.wickets);
      completedSummary = `${battingTeamName.toUpperCase()} WON BY ${wktsLeft} WICKET${wktsLeft === 1 ? '' : 'S'}`;
    } else if (match.score.runs === match.target - 1) {
      completedSummary = 'MATCH TIED · SUPER FINISH';
    } else {
      const margin = match.target - 1 - match.score.runs;
      completedSummary = `${defendingTeam.toUpperCase()} WON BY ${margin} RUN${margin === 1 ? '' : 'S'}`;
    }
  }

  const winProb = scorecard?.winProbability;
  const projAtCrr =
    match.currentInnings === 1 && match.score.legalBalls > 0
      ? Math.round(match.score.runRate * 20)
      : null;

  return (
    <section
      className={`broadcast-hero${wicketFlash ? ' broadcast-hero--wicket' : ''}`}
      aria-label="Live match broadcast scoreboard"
    >
      <div className="hero-stage">
        <div className="hero-atmosphere" aria-hidden="true" />
        {/* Crisp SVG pitch-line telemetry texture behind scoreboard */}
        <svg
          className="hero-pitch-svg"
          viewBox="0 0 1200 320"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <ellipse cx="600" cy="160" rx="460" ry="138" fill="none" stroke="#F4F6F3" strokeWidth="1.5" strokeDasharray="6 6" />
          <ellipse cx="600" cy="160" rx="230" ry="74" fill="none" stroke="#F4F6F3" strokeWidth="1.2" />
          <rect x="530" y="138" width="140" height="44" fill="none" stroke="#F4F6F3" strokeWidth="1.2" />
          <line x1="552" y1="132" x2="552" y2="188" stroke="#F4F6F3" strokeWidth="1.2" />
          <line x1="648" y1="132" x2="648" y2="188" stroke="#F4F6F3" strokeWidth="1.2" />
        </svg>

        <h1 className="sr-only">
          {match.teams[0].name} ({match.teams[0].shortName}) vs {match.teams[1].name} (
          {match.teams[1].shortName})
        </h1>

        {/* Broadcast Top Status Meta Row */}
        <div className="hero-topbar">
          <div className="hero-match-meta display-caps">
            <span style={{ color: 'var(--accent-lime)' }}>Krikbuzz T20</span>
            <span>·</span>
            <span className="mono" style={{ textTransform: 'none', letterSpacing: 0 }}>
              Cycle #{match.cycle}
            </span>
          </div>

          <span className={`status-pill${match.status === 'live' ? ' status-pill--live' : ''}`}>
            {match.status === 'live' && <span className="status-dot status-dot--live" aria-hidden="true" />}
            {statusText}
          </span>
        </div>

        {/* Symmetric Broadcast Team Split + Giant Condensed Score Center */}
        <div className="hero-center-band">
          <div className="hero-team-wing">
            <span className="team-shield team-shield--mar" aria-hidden="true">
              {match.teams[0].shortName}
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="hero-team-name">{match.teams[0].name}</div>
              <div
                className="hero-team-role mono"
                style={{
                  color: teamABatting && match.status === 'live' ? 'var(--team-mar)' : 'var(--text-muted)',
                  fontWeight: teamABatting && match.status === 'live' ? 700 : 500,
                }}
              >
                {teamRoleLabel(match.teams[0].name, teamABatting)}
              </div>
            </div>
          </div>

          <div className="hero-score-core">
            <div className="display-caps" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {battingTeamName}
            </div>
            <div className="display-score score-figures tabular" data-testid="live-score">
              <span key={`${match.score.runs}-${match.score.wickets}`} style={{ display: 'inline-block' }}>
                {match.score.runs}/{match.score.wickets}
              </span>
            </div>
            <div className="hero-score-subline mono tabular" data-testid="live-overs">
              <strong style={{ color: 'var(--accent-lime)' }}>({match.score.overs} ov)</strong>
              <span>·</span>
              <span>CRR {match.score.runRate.toFixed(2)}</span>
            </div>
          </div>

          <div className="hero-team-wing hero-team-wing--right">
            <span className="team-shield team-shield--blz" aria-hidden="true">
              {match.teams[1].shortName}
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="hero-team-name">{match.teams[1].name}</div>
              <div
                className="hero-team-role mono"
                style={{
                  color: teamBBatting && match.status === 'live' ? 'var(--team-blz)' : 'var(--text-muted)',
                  fontWeight: teamBBatting && match.status === 'live' ? 700 : 500,
                }}
              >
                {teamRoleLabel(match.teams[1].name, teamBBatting)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Broadcast Lower-Third Chase / Telemetry Ribbon */}
      <div className="lower-third-bar tabular">
        {completedSummary ? (
          <>
            <div className="lower-third-item">
              <span className="display-caps" style={{ color: 'var(--accent-lime)', fontSize: 13.5 }}>
                {completedSummary}
              </span>
            </div>
            <div className="lower-third-item mono" style={{ color: 'var(--text-secondary)' }}>
              Target {match.target} · Final {match.score.runs}/{match.score.wickets} ({match.score.overs})
            </div>
          </>
        ) : match.target !== null &&
        scorecard &&
        scorecard.requiredRuns !== null &&
        scorecard.ballsRemaining !== null ? (
          <>
            <div className="lower-third-item">
              <span className="display-caps" style={{ color: 'var(--accent-lime)', fontSize: 13 }}>
                CHASE TARGET {match.target}
              </span>
              <span style={{ color: 'var(--text-muted)' }}>|</span>
              <span className="mono" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                Need {scorecard.requiredRuns} off {scorecard.ballsRemaining} balls
              </span>
            </div>
            <div className="lower-third-item mono" style={{ color: 'var(--text-secondary)' }}>
              {scorecard.requiredRunRate !== null && (
                <span>
                  RRR <strong style={{ color: 'var(--team-blz)' }}>{scorecard.requiredRunRate.toFixed(2)}</strong>
                </span>
              )}
              {scorecard.currentPartnership && (
                <span>
                  · P&apos;ship{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {scorecard.currentPartnership.runs}({scorecard.currentPartnership.balls})
                  </strong>
                </span>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="lower-third-item">
              <span className="display-caps" style={{ color: 'var(--team-mar)', fontSize: 13 }}>
                1ST INNINGS SET
              </span>
              {projAtCrr !== null && (
                <>
                  <span style={{ color: 'var(--text-muted)' }}>·</span>
                  <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                    Proj @ CRR: <strong style={{ color: 'var(--text-primary)' }}>{projAtCrr}</strong>
                  </span>
                </>
              )}
            </div>
            <div className="lower-third-item mono" style={{ color: 'var(--text-secondary)' }}>
              {scorecard?.currentPartnership ? (
                <span>
                  P&apos;ship:{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {scorecard.currentPartnership.runs} ({scorecard.currentPartnership.balls})
                  </strong>
                </span>
              ) : (
                <span>20 overs T20 simulation</span>
              )}
              {scorecard?.lastWicket && (
                <span className="hide-mobile-inline">
                  · Last Wkt: {scorecard.lastWicket.batter} {scorecard.lastWicket.runs}({scorecard.lastWicket.ballsFaced})
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Honest Estimate Win Probability Bar */}
      {winProb && (
        <div className="win-prob-band" aria-label="Estimated win probability">
          <div className="win-prob-labels tabular">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <span className="mono" style={{ color: 'var(--team-mar)' }}>
                {match.teams[0].shortName} {winProb.teamA}%
              </span>
            </span>
            <span
              className="display-caps"
              style={{ fontSize: 11, color: 'var(--text-muted)' }}
              title="Logistic estimate derived from live runs, balls remaining, wickets in hand, and run rates"
            >
              Win Probability (Est.)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <span className="mono" style={{ color: 'var(--team-blz)' }}>
                {winProb.teamB}% {match.teams[1].shortName}
              </span>
            </span>
          </div>
          <div className="win-prob-track" role="img" aria-label={`${match.teams[0].shortName} ${winProb.teamA}% vs ${match.teams[1].shortName} ${winProb.teamB}% win probability estimate`}>
            <div className="win-prob-fill-a" style={{ width: `${winProb.teamA}%` }} />
          </div>
        </div>
      )}

      {/* Crease Battle Strip: Initials Avatars + SR/Econ Mini-Bars */}
      <div className="crease-strip tabular">
        <div className="crease-card">
          <div className="crease-card-head">
            <span>{strikerName ? 'Crease · Batters' : 'Innings Leaders'}</span>
            <span>R (B) · SR</span>
          </div>
          {strikerName ? (
            <>
              <div className="player-duel-row">
                <div className="player-ident">
                  <span className={`initials-badge initials-badge--${batBadgeVariant}`} aria-hidden="true">
                    {getInitials(strikerName)}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {strikerName}
                    <span style={{ color: 'var(--accent-lime)', marginLeft: 3 }}>*</span>
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="meter-track hide-mobile-inline" title="Strike rate vs 200">
                    <span
                      className="meter-fill"
                      style={{
                        display: 'block',
                        width: `${Math.min(100, Math.round(((strikerStat?.strikeRate ?? 0) / 200) * 100))}%`,
                        background: teamABatting ? 'var(--team-mar)' : 'var(--team-blz)',
                      }}
                    />
                  </span>
                  <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                    {strikerStat ? `${strikerStat.runs}(${strikerStat.ballsFaced})` : '0(0)'}{' '}
                    <span style={{ color: 'var(--text-secondary)', fontWeight: 500, fontSize: 11.5 }}>
                      · {strikerStat ? strikerStat.strikeRate.toFixed(0) : '0'}
                    </span>
                  </span>
                </div>
              </div>

              {nonStrikerName && (
                <div className="player-duel-row" style={{ color: 'var(--text-secondary)' }}>
                  <div className="player-ident">
                    <span className={`initials-badge initials-badge--${batBadgeVariant}`} style={{ opacity: 0.72 }} aria-hidden="true">
                      {getInitials(nonStrikerName)}
                    </span>
                    <span style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {nonStrikerName}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="meter-track hide-mobile-inline">
                      <span
                        className="meter-fill"
                        style={{
                          display: 'block',
                          width: `${Math.min(100, Math.round(((nonStrikerStat?.strikeRate ?? 0) / 200) * 100))}%`,
                          background: 'var(--text-muted)',
                        }}
                      />
                    </span>
                    <span className="mono" style={{ fontSize: 12.5 }}>
                      {nonStrikerStat ? `${nonStrikerStat.runs}(${nonStrikerStat.ballsFaced})` : '0(0)'}{' '}
                      <span style={{ fontSize: 11 }}>
                        · {nonStrikerStat ? nonStrikerStat.strikeRate.toFixed(0) : '0'}
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : displayTopBatters.length > 0 ? (
            displayTopBatters.map((topB, i) => (
              <div key={topB.name} className="player-duel-row">
                <div className="player-ident">
                  <span className={`initials-badge initials-badge--${batBadgeVariant}`} style={i > 0 ? { opacity: 0.78 } : undefined} aria-hidden="true">
                    {getInitials(topB.name)}
                  </span>
                  <span style={{ fontWeight: i === 0 ? 700 : 500, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {topB.name}{!topB.isOut ? '*' : ''}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                  {topB.runs}({topB.ballsFaced}){' '}
                  <span style={{ color: 'var(--text-secondary)', fontWeight: 500, fontSize: 11 }}>
                    · {topB.strikeRate.toFixed(0)}
                  </span>
                </span>
              </div>
            ))
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Awaiting opening delivery
            </div>
          )}
        </div>

        <div className="crease-card">
          <div className="crease-card-head">
            <span>{scorecard?.currentBowler ? 'Bowling Attack' : 'Pick of Bowlers'}</span>
            <span>W-R (O) · Econ</span>
          </div>
          {scorecard?.currentBowler ? (
            <>
              <div className="player-duel-row">
                <div className="player-ident">
                  <span className={`initials-badge initials-badge--${bowlBadgeVariant}`} aria-hidden="true">
                    {getInitials(scorecard.currentBowler)}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {scorecard.currentBowler}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: teamABatting ? 'var(--team-blz)' : 'var(--team-mar)' }}>
                  {bowlerStat
                    ? `${bowlerStat.wickets}-${bowlerStat.runsConceded} (${bowlerStat.overs})`
                    : '0-0 (0.0)'}
                </span>
              </div>
              <div className="player-duel-row" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>
                  {scorecard.lastWicket
                    ? `Last wkt: ${scorecard.lastWicket.batter} ${scorecard.lastWicket.runs}(${scorecard.lastWicket.ballsFaced})`
                    : 'No wickets fallen'}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  {bowlerStat && (
                    <span className="meter-track hide-mobile-inline" title="Economy vs 14.0">
                      <span
                        className="meter-fill"
                        style={{
                          display: 'block',
                          width: `${Math.min(100, Math.round((bowlerStat.economy / 14) * 100))}%`,
                          background:
                            bowlerStat.economy <= 7
                              ? 'var(--success)'
                              : bowlerStat.economy <= 9.5
                                ? 'var(--team-mar)'
                                : 'var(--team-blz)',
                        }}
                      />
                    </span>
                  )}
                  <span className="mono">
                    {bowlerStat ? bowlerStat.economy.toFixed(2) : '0.00'}
                  </span>
                </div>
              </div>
            </>
          ) : displayTopBowler ? (
            <>
              <div className="player-duel-row">
                <div className="player-ident">
                  <span className={`initials-badge initials-badge--${bowlBadgeVariant}`} aria-hidden="true">
                    {getInitials(displayTopBowler.name)}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {displayTopBowler.name}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: teamABatting ? 'var(--team-blz)' : 'var(--team-mar)' }}>
                  {displayTopBowler.wickets}-{displayTopBowler.runsConceded} ({displayTopBowler.overs})
                </span>
              </div>
              <div className="player-duel-row" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>Best spell this innings</span>
                <span className="mono">Econ {displayTopBowler.economy.toFixed(2)}</span>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>—</div>
          )}
        </div>
      </div>

      {/* Recent Balls Strip */}
      <div className="recent-wrap">
        <span className="display-caps" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Recent 12 Balls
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
