'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import type { LeaderboardEntry } from '../lib/types';

export const Leaderboard = memo(function Leaderboard({
  entries,
  currentUserId,
  currentInnings = 1,
  currentOver = 1,
  legalBalls = 0,
}: {
  entries: LeaderboardEntry[];
  currentUserId?: string;
  currentInnings?: 1 | 2;
  currentOver?: number;
  legalBalls?: number;
}) {
  const prevRanksRef = useRef<Map<string, number>>(new Map());
  const [rankMoves, setRankMoves] = useState<Map<string, 'up' | 'down'>>(new Map());

  useEffect(() => {
    const moves = new Map<string, 'up' | 'down'>();
    const nextMap = new Map<string, number>();

    for (const entry of entries) {
      const prevRank = prevRanksRef.current.get(entry.userId);
      if (prevRank !== undefined && entry.rank !== prevRank) {
        moves.set(entry.userId, entry.rank < prevRank ? 'up' : 'down');
      }
      nextMap.set(entry.userId, entry.rank);
    }

    prevRanksRef.current = nextMap;
    if (moves.size > 0) {
      setRankMoves(moves);
    }
  }, [entries]);

  useEffect(() => {
    if (rankMoves.size === 0) return;
    const timer = setTimeout(() => setRankMoves(new Map()), 2000);
    return () => clearTimeout(timer);
  }, [rankMoves]);

  const topThree = entries.slice(0, 3);
  const podiumOrder =
    topThree.length === 3
      ? [topThree[1]!, topThree[0]!, topThree[2]!]
      : topThree.length === 2
        ? [topThree[1]!, topThree[0]!]
        : [];

  return (
    <section className="panel" aria-label="Match prediction leaderboard">
      <div className="panel-header">
        <h2 className="panel-title">Leaderboard</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Top 15 Fans
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="panel-body">
          <div className="leaderboard-empty">
            <span className="leaderboard-empty-badge mono">+10 EXACT · +3 ADJACENT</span>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
              {currentInnings === 1 && currentOver <= 1 && legalBalls < 6
                ? 'Standings open after Over 1'
                : 'No fan picks settled yet'}
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Be the first on the board — pick <strong style={{ color: 'var(--text-primary)' }}>0–5</strong>,{' '}
              <strong style={{ color: 'var(--text-primary)' }}>6–10</strong>, or{' '}
              <strong style={{ color: 'var(--text-primary)' }}>11+</strong> runs for the upcoming over in Over Challenge above.
            </p>
          </div>
        </div>
      ) : (
        <>
          {podiumOrder.length >= 2 && (
            <div
              className="podium-grid tabular"
              style={
                podiumOrder.length === 2
                  ? { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }
                  : undefined
              }
              aria-label="Top standings podium"
            >
              {podiumOrder.map((entry) => {
                const isFirst = entry.rank === 1;
                const medalColor =
                  entry.rank === 1
                    ? 'var(--team-blz-text)'
                    : entry.rank === 2
                      ? '#475467'
                      : '#93370D';
                return (
                  <div
                    key={entry.userId}
                    className={`podium-card${isFirst ? ' podium-card--first' : ''}`}
                  >
                    <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: medalColor }}>
                      #{entry.rank}
                    </span>
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {entry.name}
                    </span>
                    <span className="display-score" style={{ fontSize: isFirst ? 22 : 18, color: 'var(--text-primary)' }}>
                      {entry.points} <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>pts</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fan</th>
                  <th className="num">Exact</th>
                  <th className="num">Picks</th>
                  <th className="num">Pts</th>
                </tr>
              </thead>
              <tbody>
                {entries.slice(0, 15).map((entry) => {
                  const isMe = entry.userId === currentUserId;
                  const move = rankMoves.get(entry.userId);
                  const rankColor =
                    entry.rank === 1
                      ? 'var(--team-blz-text)'
                      : entry.rank === 2
                        ? '#475467'
                        : entry.rank === 3
                          ? '#93370D'
                          : 'var(--text-secondary)';
                  return (
                    <tr
                      key={entry.userId}
                      className={move === 'up' ? 'rank-row-up' : undefined}
                      style={{
                        background: isMe ? '#FFF1EE' : undefined,
                      }}
                    >
                      <td className="mono" style={{ fontWeight: 700, color: rankColor }}>
                        {entry.rank}
                        {move === 'up' && (
                          <span aria-label="Rank up" style={{ marginLeft: 4, fontSize: 10, color: 'var(--success)' }}>
                            ▲
                          </span>
                        )}
                        {move === 'down' && (
                          <span aria-label="Rank down" style={{ marginLeft: 4, fontSize: 10, color: 'var(--error)' }}>
                            ▼
                          </span>
                        )}
                      </td>
                      <td style={{ fontWeight: isMe ? 700 : 500 }}>
                        {entry.name}
                        {isMe && (
                          <span
                            className="mono"
                            style={{
                              marginLeft: 6,
                              fontSize: 10.5,
                              color: 'var(--text-secondary)',
                            }}
                          >
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="num">{entry.exactCount}</td>
                      <td className="num">{entry.predictions}</td>
                      <td className="num" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {entry.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
});
