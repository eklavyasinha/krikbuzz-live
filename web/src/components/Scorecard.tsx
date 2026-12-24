'use client';

import React, { memo } from 'react';
import type { MatchScorecardFacts } from '../lib/types';

export const Scorecard = memo(function Scorecard({
  scorecard,
}: {
  scorecard: MatchScorecardFacts | null;
}) {
  if (!scorecard || scorecard.innings.length === 0) {
    return (
      <section className="panel" aria-label="Full match scorecard">
        <div className="panel-header">
          <h2 className="panel-title">Scorecard</h2>
        </div>
        <div className="panel-body" style={{ color: 'var(--text-secondary)', fontSize: 14 }}>
          No balls have been recorded in this cycle yet.
        </div>
      </section>
    );
  }

  return (
    <section className="panel" aria-label="Full match scorecard">
      <div className="panel-header">
        <h2 className="panel-title">Full Scorecard · Cycle #{scorecard.cycle}</h2>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
        {[...scorecard.innings].reverse().map((inn) => (
          <div key={inn.innings} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                Innings {inn.innings}: {inn.battingTeam}
              </h3>
              <span className="tabular" style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent-lime)' }}>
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
                      <td className="num" style={{ fontWeight: 700, color: bw.wickets > 0 ? 'var(--accent-lime)' : undefined }}>
                        {bw.wickets}
                      </td>
                      <td className="num">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {inn.overTotals.length > 0 && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                  Over-by-over momentum
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {inn.overTotals.map((ov) => (
                    <span
                      key={ov.over}
                      className="mono"
                      style={{
                        padding: '4px 8px',
                        borderRadius: 6,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--border-slate)',
                        fontSize: 12,
                      }}
                    >
                      Ov {ov.over}: {ov.runs}r{ov.wickets > 0 ? `/${ov.wickets}w` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
});
