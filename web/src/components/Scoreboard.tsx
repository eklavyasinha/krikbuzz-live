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

function TeamCrest({ variant, label }: { variant: 'mar' | 'blz'; label: string }) {
  return (
    <span className={`team-shield team-shield--${variant}`} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
        {variant === 'mar' ? (
          <path d="M12 2L4 5v6c0 5.5 3.4 10.6 8 12 4.6-1.4 8-6.5 8-12V5l-8-3z" />
        ) : (
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        )}
      </svg>
      <span>{label}</span>
    </span>
  );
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

  const activeScorecard = scorecard?.cycle === match.cycle ? scorecard : null;
  const activeInnings = activeScorecard?.innings.find((i) => i.innings === match.currentInnings);
  const inn1Summary = activeScorecard?.innings.find((i) => i.innings === 1);
  const inn2Summary = activeScorecard?.innings.find((i) => i.innings === 2);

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

  const strikerName = activeScorecard?.currentBatters?.[0];
  const nonStrikerName = activeScorecard?.currentBatters?.[1];
  const strikerStat = activeInnings?.batters.find((b) => b.name === strikerName);
  const nonStrikerStat = activeInnings?.batters.find((b) => b.name === nonStrikerName);
  const displayTopBatters =
    !strikerName && activeInnings
      ? [...activeInnings.batters].sort((a, b) => b.runs - a.runs).slice(0, 2)
      : [];
  const currentInningsBall = balls.find(
    (b) => b.cycle === match.cycle && b.innings === match.currentInnings
  );
  const isAtOverBreak =
    match.status === 'live' &&
    match.score.legalBalls > 0 &&
    match.score.legalBalls % 6 === 0 &&
    Boolean(currentInningsBall);
  const activeBowlerName =
    match.status === 'innings_break'
      ? null
      : isAtOverBreak
        ? currentInningsBall!.bowler
        : (activeScorecard?.currentBowler ?? currentInningsBall?.bowler ?? null);
  const activeBowlerStat = activeBowlerName
    ? (activeInnings?.bowlers.find((b) => b.name === activeBowlerName) ?? null)
    : null;
  const recentStrip = [...balls]
    .filter((b) => b.cycle === match.cycle)
    .slice(0, 12)
    .reverse();

  const parsedUpdated = Date.parse(match.updatedAt);
  const displayDateLabel = new Date(
    Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now()
  ).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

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
      <div className="hero-broadcast-block">
        <div className="hero-stage">
          <h1 className="sr-only">
            {match.teams[0].name} ({match.teams[0].shortName}) vs {match.teams[1].name} (
            {match.teams[1].shortName})
          </h1>

          {/* Authentic Match Centre Meta Bar (Fictional Demo Teams/Venue) */}
          <div className="hero-topbar">
            <div className="hero-match-meta">
              <span style={{ color: '#FFFFFF' }}>Krikbuzz T20</span>
              <span>·</span>
              <span style={{ color: '#D0D5DD' }}>Arabian Sea Oval (Demo)</span>
              <span className="hide-mobile-inline">·</span>
              <span className="hide-mobile-inline" style={{ color: '#98A2B3' }}>
                {match.cycle % 2 === 1 ? match.teams[0].shortName : match.teams[1].shortName} won toss, elected to bat · {displayDateLabel}
              </span>
            </div>

            <span className={`status-pill${match.status === 'live' ? ' status-pill--live' : ' status-pill--hero-neutral'}`}>
              {match.status === 'live' && <span className="status-dot status-dot--live" aria-hidden="true" />}
              {statusText}
            </span>
          </div>

          {/* Symmetric Team Flanks + Dominant Condensed Score Center */}
          <div className="hero-center-band">
            <div className="hero-team-wing">
              <TeamCrest variant="mar" label={match.teams[0].shortName} />
              <div style={{ minWidth: 0 }}>
                <div className="hero-team-name">{match.teams[0].name}</div>
                <div
                  className="hero-team-role mono"
                  style={{
                    color: teamABatting && match.status === 'live' ? 'var(--team-mar)' : '#98A2B3',
                    fontWeight: teamABatting && match.status === 'live' ? 700 : 500,
                  }}
                >
                  {teamRoleLabel(match.teams[0].name, teamABatting)}
                </div>
              </div>
            </div>

            <div className="hero-score-core">
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.09em',
                  color: '#98A2B3',
                }}
              >
                {battingTeamName}
              </div>
              <div className="display-score score-figures tabular" data-testid="live-score">
                <span key={`${match.score.runs}-${match.score.wickets}`} style={{ display: 'inline-block' }}>
                  {match.score.runs}/{match.score.wickets}
                </span>
              </div>
              <div className="hero-score-subline mono tabular" data-testid="live-overs">
                <strong style={{ color: '#FFFFFF' }}>{match.score.overs} ov</strong>
                <span style={{ color: '#98A2B3' }}>·</span>
                <span>CRR {match.score.runRate.toFixed(2)}</span>
              </div>
            </div>

            <div className="hero-team-wing hero-team-wing--right">
              <TeamCrest variant="blz" label={match.teams[1].shortName} />
              <div style={{ minWidth: 0 }}>
                <div className="hero-team-name">{match.teams[1].name}</div>
                <div
                  className="hero-team-role mono"
                  style={{
                    color: teamBBatting && match.status === 'live' ? 'var(--team-blz)' : '#98A2B3',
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
                <span className="display-caps" style={{ color: '#FFFFFF', fontSize: 13 }}>
                  {completedSummary}
                </span>
              </div>
              <div className="lower-third-item mono" style={{ color: '#D0D5DD' }}>
                Target {match.target} · Final {match.score.runs}/{match.score.wickets} ({match.score.overs})
              </div>
            </>
          ) : match.target !== null &&
          scorecard &&
          scorecard.requiredRuns !== null &&
          scorecard.ballsRemaining !== null ? (
            <>
              <div className="lower-third-item">
                <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#98A2B3' }}>
                  Target {match.target}
                </span>
                <span style={{ color: '#98A2B3' }}>·</span>
                <span className="mono" style={{ fontWeight: 700, color: '#FFFFFF' }}>
                  Need {scorecard.requiredRuns} off {scorecard.ballsRemaining} balls
                </span>
              </div>
              <div className="lower-third-item mono" style={{ color: '#D0D5DD' }}>
                {scorecard.requiredRunRate !== null && (
                  <span>
                    RRR <strong style={{ color: '#FFFFFF' }}>{scorecard.requiredRunRate.toFixed(2)}</strong>
                  </span>
                )}
                {scorecard.currentPartnership && (
                  <span>
                    · P&apos;ship{' '}
                    <strong style={{ color: '#FFFFFF' }}>
                      {scorecard.currentPartnership.runs}({scorecard.currentPartnership.balls})
                    </strong>
                  </span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="lower-third-item">
                <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#98A2B3' }}>
                  1st Innings
                </span>
                {projAtCrr !== null && (
                  <>
                    <span style={{ color: '#98A2B3' }}>·</span>
                    <span className="mono" style={{ color: '#D0D5DD' }}>
                      Proj @ CRR <strong style={{ color: '#FFFFFF' }}>{projAtCrr}</strong>
                    </span>
                  </>
                )}
              </div>
              <div className="lower-third-item mono" style={{ color: '#D0D5DD' }}>
                {scorecard?.currentPartnership ? (
                  <span>
                    P&apos;ship{' '}
                    <strong style={{ color: '#FFFFFF' }}>
                      {scorecard.currentPartnership.runs}({scorecard.currentPartnership.balls})
                    </strong>
                  </span>
                ) : (
                  <span>T20 20 overs</span>
                )}
                {scorecard?.lastWicket && (
                  <span className="hide-mobile-inline">
                    · Last wkt {scorecard.lastWicket.batter} {scorecard.lastWicket.runs}({scorecard.lastWicket.ballsFaced})
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Honest Estimate Win Probability Bar on White */}
      {winProb && (
        <div className="win-prob-band" aria-label="Estimated win probability">
          <div className="win-prob-labels tabular">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <span className="mono" style={{ color: 'var(--team-mar-text)' }}>
                {match.teams[0].shortName} {winProb.teamA}%
              </span>
            </span>
            <span
              className="display-caps"
              style={{ fontSize: 11, color: 'var(--text-muted)' }}
            >
              Win Probability (Est.)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
              <span className="mono" style={{ color: 'var(--team-blz-text)' }}>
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
                    <span style={{ color: 'var(--text-secondary)', marginLeft: 3 }}>*</span>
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
            <span>{isAtOverBreak ? 'Last Over · Bowler' : 'Bowling Attack'}</span>
            <span>W-R (O) · Econ</span>
          </div>
          {activeBowlerName ? (
            <>
              <div className="player-duel-row">
                <div className="player-ident">
                  <span className={`initials-badge initials-badge--${bowlBadgeVariant}`} aria-hidden="true">
                    {getInitials(activeBowlerName)}
                  </span>
                  <span style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {activeBowlerName}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {activeBowlerStat
                    ? `${activeBowlerStat.wickets}-${activeBowlerStat.runsConceded} (${activeBowlerStat.overs})`
                    : '0-0 (0.0)'}
                </span>
              </div>
              <div className="player-duel-row" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>
                  {scorecard?.lastWicket
                    ? `Last wkt: ${scorecard.lastWicket.batter} ${scorecard.lastWicket.runs}(${scorecard.lastWicket.ballsFaced})`
                    : 'No wickets fallen'}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  {activeBowlerStat && (
                    <span className="meter-track hide-mobile-inline" title="Economy vs 14.0">
                      <span
                        className="meter-fill"
                        style={{
                          display: 'block',
                          width: `${Math.min(100, Math.round((activeBowlerStat.economy / 14) * 100))}%`,
                          background:
                            activeBowlerStat.economy <= 7
                              ? 'var(--success)'
                              : activeBowlerStat.economy <= 9.5
                                ? 'var(--team-mar)'
                                : 'var(--team-blz)',
                        }}
                      />
                    </span>
                  )}
                  <span className="mono">
                    {activeBowlerStat ? activeBowlerStat.economy.toFixed(2) : '0.00'}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Awaiting opening over
            </div>
          )}
        </div>
      </div>

      {/* Recent Balls Strip */}
      <div className="recent-wrap">
        <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-muted)' }}>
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
