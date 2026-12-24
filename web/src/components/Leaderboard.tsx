'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import type { LeaderboardEntry } from '../lib/types';

export const Leaderboard = memo(function Leaderboard({
  entries,
  currentUserId,
}: {
  entries: LeaderboardEntry[];
  currentUserId?: string;
}) {
  const prevRanksRef = useRef<Map<string, number>>(new Map());
  const [improvedUsers, setImprovedUsers] = useState<Set<string>>(new Set());

  useEffect(() => {
    const nextImproved = new Set<string>();
    const nextMap = new Map<string, number>();

    for (const entry of entries) {
      const prevRank = prevRanksRef.current.get(entry.userId);
      if (prevRank !== undefined && entry.rank < prevRank) {
        nextImproved.add(entry.userId);
      }
      nextMap.set(entry.userId, entry.rank);
    }

    prevRanksRef.current = nextMap;
    if (nextImproved.size > 0) {
      setImprovedUsers(nextImproved);
      const timer = setTimeout(() => setImprovedUsers(new Set()), 1500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [entries]);

  return (
    <section className="panel" aria-label="Cycle prediction leaderboard">
      <div className="panel-header">
        <h2 className="panel-title">Leaderboard</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Cycle Top 15
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="panel-body" style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
          No predictions scored in this cycle yet. Lock in the next over to enter the standings.
        </div>
      ) : (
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
                const movedUp = improvedUsers.has(entry.userId);
                const rankColor =
                  entry.rank === 1
                    ? 'var(--accent-gold)'
                    : entry.rank === 2
                      ? '#CFD8E3'
                      : entry.rank === 3
                        ? '#D99B66'
                        : 'var(--text-secondary)';
                return (
                  <tr
                    key={entry.userId}
                    className={movedUp ? 'rank-row-up' : undefined}
                    style={{
                      background: isMe ? 'rgba(183, 227, 106, 0.08)' : undefined,
                    }}
                  >
                    <td className="mono" style={{ fontWeight: 700, color: rankColor }}>
                      {entry.rank}
                      {movedUp && (
                        <span
                          aria-label="Rank up"
                          style={{ marginLeft: 4, fontSize: 10, color: 'var(--accent-lime)' }}
                        >
                          ▲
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
                            color: 'var(--accent-lime)',
                          }}
                        >
                          (You)
                        </span>
                      )}
                    </td>
                    <td className="num">{entry.exactCount}</td>
                    <td className="num">{entry.predictions}</td>
                    <td className="num" style={{ fontWeight: 700, color: 'var(--accent-lime)' }}>
                      {entry.points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
});
