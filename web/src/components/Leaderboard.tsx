'use client';

import React, { memo } from 'react';
import type { LeaderboardEntry } from '../lib/types';

export const Leaderboard = memo(function Leaderboard({
  entries,
  currentUserId,
}: {
  entries: LeaderboardEntry[];
  currentUserId?: string;
}) {
  return (
    <section className="panel" aria-label="Cycle prediction leaderboard">
      <div className="panel-header">
        <h2 className="panel-title">Leaderboard</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Current Cycle
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="panel-body" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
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
                return (
                  <tr
                    key={entry.userId}
                    style={{
                      background: isMe ? 'rgba(183, 227, 106, 0.08)' : undefined,
                    }}
                  >
                    <td className="mono" style={{ fontWeight: 700 }}>
                      {entry.rank}
                    </td>
                    <td style={{ fontWeight: isMe ? 700 : 500 }}>
                      {entry.name}
                      {isMe ? ' (You)' : ''}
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
