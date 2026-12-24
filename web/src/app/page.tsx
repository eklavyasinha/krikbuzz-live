'use client';

import Link from 'next/link';
import React, { useState } from 'react';
import { AdminControls } from '../components/AdminControls';
import { AskPanel } from '../components/AskPanel';
import { BallFeed } from '../components/BallFeed';
import { ChatPanel } from '../components/ChatPanel';
import { Leaderboard } from '../components/Leaderboard';
import { PredictionsPanel } from '../components/PredictionsPanel';
import { Scoreboard } from '../components/Scoreboard';
import { Scorecard } from '../components/Scorecard';
import { useAuth } from '../hooks/useAuth';
import { useMatchSocket } from '../hooks/useMatchSocket';

type MobileTab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';
type DesktopLeftTab = 'live' | 'scorecard' | 'ask';

export default function HomePage() {
  const { user, logout } = useAuth();
  const [announcementsEnabled, setAnnouncementsEnabled] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [desktopTab, setDesktopTab] = useState<DesktopLeftTab>('live');

  const {
    loading,
    error,
    connectionState,
    reconnectInSeconds,
    match,
    scorecard,
    openWindow,
    balls,
    leaderboard,
    chatMessages,
    lastPredictionResult,
    liveAnnouncement,
    reload,
    setChatMessages,
  } = useMatchSocket('demo', announcementsEnabled);

  const connLabel =
    connectionState === 'live'
      ? `Live · seq #${match?.lastSeq ?? 0}`
      : connectionState === 'catching_up'
        ? 'Catching up…'
        : connectionState === 'reconnecting'
          ? `Reconnecting${reconnectInSeconds !== null ? ` (${reconnectInSeconds}s)` : '…'}`
          : connectionState === 'error'
            ? 'Disconnected'
            : 'Connecting…';

  const connDotClass =
    connectionState === 'live'
      ? 'status-dot status-dot--live'
      : connectionState === 'error'
        ? 'status-dot status-dot--err'
        : 'status-dot status-dot--warn';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand-mark">
            <span className="brand-dot" aria-hidden="true" />
            <span>KRIKBUZZ LIVE</span>
          </Link>

          <nav className="nav-actions" aria-label="Match header controls">
            <span className="status-pill mono" data-testid="ws-status" role="status">
              <span className={connDotClass} aria-hidden="true" />
              {connLabel}
            </span>

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setAnnouncementsEnabled((v) => !v)}
              aria-pressed={announcementsEnabled}
              title="Toggle polite screen-reader milestone announcements"
            >
              SR Alerts: {announcementsEnabled ? 'On' : 'Off'}
            </button>

            {user ? (
              <>
                <span className="status-pill" style={{ color: 'var(--text-secondary)' }}>
                  {user.name}
                  {user.role === 'admin' ? ' · Admin' : ''}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost btn-sm">
                  Sign In
                </Link>
                <Link href="/signup" className="btn btn-primary btn-sm">
                  Create Account
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcementsEnabled ? liveAnnouncement : ''}
      </div>

      <main className="main-container">
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} aria-busy="true">
            <div className="skeleton" style={{ height: 220 }} />
            <div className="skeleton" style={{ height: 340 }} />
          </div>
        ) : error || !match ? (
          <section className="panel panel-body" role="alert">
            <h1 style={{ marginTop: 0, fontSize: 18 }}>Unable to load live match</h1>
            <p style={{ color: 'var(--text-secondary)' }}>
              {error ?? 'The match service is temporarily unavailable.'}
            </p>
            <button type="button" className="btn btn-primary" onClick={reload}>
              Retry Connection
            </button>
          </section>
        ) : (
          <>
            <Scoreboard match={match} scorecard={scorecard} balls={balls} />

            {/* Mobile one-tap navigation */}
            <div className="tabs-bar hide-desktop" role="tablist" aria-label="Match sections">
              {(
                [
                  ['live', 'Live'],
                  ['scorecard', 'Scorecard'],
                  ['predict', 'Predict'],
                  ['chat', 'Chat'],
                  ['ask', 'Ask'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === key}
                  className="tab-btn"
                  onClick={() => setMobileTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="workspace-grid">
              {/* Primary left column */}
              <div
                className={mobileTab === 'predict' || mobileTab === 'chat' ? 'mobile-hidden' : ''}
                style={{ minWidth: 0 }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div className="tabs-bar show-desktop-tabs" role="tablist" aria-label="Match view">
                    {(
                      [
                        ['live', 'Ball-by-Ball'],
                        ['scorecard', 'Scorecard'],
                        ['ask', 'Ask the Match'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={desktopTab === key}
                        className="tab-btn"
                        onClick={() => {
                          setDesktopTab(key);
                          setMobileTab(key);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {desktopTab === 'live' && (mobileTab === 'live' || mobileTab === 'predict' || mobileTab === 'chat') ? (
                    <BallFeed balls={balls} />
                  ) : null}
                  {desktopTab === 'scorecard' || mobileTab === 'scorecard' ? (
                    <Scorecard scorecard={scorecard} />
                  ) : null}
                  {desktopTab === 'ask' || mobileTab === 'ask' ? (
                    <AskPanel matchId={match.id} />
                  ) : null}
                </div>
              </div>

              {/* Sidebar stack: visible on desktop always, and on mobile when Predict or Chat tab active */}
              <aside className="sidebar-stack" aria-label="Interactive match sidebar">
                <AdminControls matchId={match.id} />
                <div className={mobileTab === 'predict' ? '' : 'desktop-only-sidebar'}>
                  <PredictionsPanel
                    matchId={match.id}
                    openWindow={openWindow}
                    lastPredictionResult={lastPredictionResult}
                  />
                </div>
                <div className={mobileTab === 'predict' ? '' : 'desktop-only-sidebar'}>
                  <Leaderboard entries={leaderboard} currentUserId={user?.id} />
                </div>
                <div className={mobileTab === 'chat' ? '' : 'desktop-only-sidebar'}>
                  <ChatPanel
                    matchId={match.id}
                    messages={chatMessages}
                    setMessages={setChatMessages}
                  />
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
