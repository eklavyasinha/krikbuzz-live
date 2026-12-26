'use client';

import React, { memo } from 'react';
import type { InningsSummaryRecord, MatchScorecardFacts } from '../lib/types';
import { InningsRecapCard } from './InningsRecapCard';
import { MatchCharts } from './MatchCharts';

export const Scorecard = memo(function Scorecard({
  scorecard,
  inningsSummaries = [],
}: {
  scorecard: MatchScorecardFacts | null;
  inningsSummaries?: InningsSummaryRecord[];
}) {
  if (!scorecard || scorecard.innings.length === 0) {
    return (
      <section className="panel" aria-label="Full match scorecard">
        <div className="panel-header">
          <h2 className="panel-title">Scorecard & Momentum</h2>
        </div>
        <div className="panel-body" style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
          No balls have been recorded in this cycle yet. Scorecard tables and over charts appear
          on the first delivery.
        </div>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="Full match scorecard">
      <div className="panel-header">
        <h2 className="panel-title">Full Scorecard</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Innings Stats
        </span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        <MatchCharts
          innings={scorecard.innings}
          target={scorecard.target}
          teamAName={scorecard.winProbability?.teamAName}
          status={scorecard.status}
          currentInnings={scorecard.currentInnings}
        />

        {[...scorecard.innings].reverse().map((inn) => {
          const recap = inningsSummaries.find(
            (s) => s.cycle === scorecard.cycle && s.innings === inn.innings
          );
          return (
            <div key={inn.innings} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {recap && <InningsRecapCard summary={recap} />}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--surface-raised)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>
                  Innings {inn.innings}: {inn.battingTeam}
                </h3>
                <span className="mono" style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {inn.score.runs}/{inn.score.wickets} ({inn.score.overs} ov · RR{' '}
                  {inn.score.runRate.toFixed(2)})
                </span>
              </div>

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Batter</th>
                    <th className="num">R</th>
                    <th className="num">B</th>
                    <th className="num">4s</th>
                    <th className="num">6s</th>
                    <th className="num">SR</th>
                  </tr>
                </thead>
                <tbody>
                  {inn.batters.map((b) => (
                    <tr key={b.name}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {b.isOut ? b.dismissal : 'not out'}
                        </div>
                      </td>
                      <td className="num" style={{ fontWeight: 700 }}>{b.runs}</td>
                      <td className="num">{b.ballsFaced}</td>
                      <td className="num">{b.fours}</td>
                      <td className="num">{b.sixes}</td>
                      <td className="num">{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }} className="tabular">
              Extras: <strong style={{ color: 'var(--text-primary)' }}>{inn.extras.total}</strong>{' '}
              (wd {inn.extras.wides}, nb {inn.extras.noBalls}) · Boundaries: {inn.fours}×4,{' '}
              {inn.sixes}×6
            </div>

            {inn.fallOfWickets.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--text-primary)' }}>Fall of wickets: </strong>
                {inn.fallOfWickets
                  .map((f) => `${f.wicketNumber}-${f.runs} (${f.batter}, ${f.overs})`)
                  .join(' · ')}
              </div>
            )}

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Bowler</th>
                    <th className="num">O</th>
                    <th className="num">R</th>
                    <th className="num">W</th>
                    <th className="num">Econ</th>
                  </tr>
                </thead>
                <tbody>
                  {inn.bowlers.map((bw) => (
                    <tr key={bw.name}>
                      <td style={{ fontWeight: 600 }}>{bw.name}</td>
                      <td className="num">{bw.overs}</td>
                      <td className="num">{bw.runsConceded}</td>
                      <td
                        className="num"
                        style={{ fontWeight: 700, color: bw.wickets > 0 ? 'var(--text-primary)' : undefined }}
                      >
                        {bw.wickets}
                      </td>
                      <td className="num">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});
