'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { AdminControls } from '../components/AdminControls';
import { AskPanel } from '../components/AskPanel';
import { BallFeed } from '../components/BallFeed';
import { ChatPanel } from '../components/ChatPanel';
import { InningsRecapCard } from '../components/InningsRecapCard';
import { Leaderboard } from '../components/Leaderboard';
import { MatchCharts } from '../components/MatchCharts';
import { PredictionsPanel } from '../components/PredictionsPanel';
import { Scoreboard } from '../components/Scoreboard';
import { Scorecard } from '../components/Scorecard';
import { useAuth } from '../hooks/useAuth';
import { useMatchSocket } from '../hooks/useMatchSocket';

type MobileTab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';
type DesktopLeftTab = 'live' | 'scorecard' | 'ask';

function NavIcon({ tab }: { tab: MobileTab }) {
  switch (tab) {
    case 'live':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="3" fill="currentColor" />
          <path d="M16.24 7.76a6 6 0 0 1 0 8.48M7.76 16.24a6 6 0 0 1 0-8.48M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14" />
        </svg>
      );
    case 'scorecard':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M9 10v10" />
        </svg>
      );
    case 'predict':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
        </svg>
      );
    case 'chat':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case 'ask':
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="11" cy="11" r="8" />
          <path d="M21 21l-4.35-4.35" />
        </svg>
      );
  }
}

export default function HomePage() {
  const { user, logout } = useAuth();
  const [announcementsEnabled, setAnnouncementsEnabled] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileTab>('live');
  const [desktopTab, setDesktopTab] = useState<DesktopLeftTab>('live');
  const [showMiniScorebar, setShowMiniScorebar] = useState(false);
  const heroSentinelRef = useRef<HTMLDivElement | null>(null);

  const {
    loading,
    error,
    connectionState,
    reconnectInSeconds,
    isOfflineSnapshot,
    offlineSavedAt,
    match,
    scorecard,
    openWindow,
    balls,
    inningsSummaries,
    leaderboard,
    chatMessages,
    lastPredictionResult,
    liveAnnouncement,
    reload,
    setChatMessages,
  } = useMatchSocket('demo', announcementsEnabled);

  useEffect(() => {
    const el = heroSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setShowMiniScorebar(!entry.isIntersecting);
        }
      },
      { threshold: 0.05, rootMargin: '-56px 0px 0px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, Boolean(match)]);

  const connLabel =
    connectionState === 'live'
      ? 'Live'
      : connectionState === 'catching_up'
        ? 'Syncing…'
        : connectionState === 'reconnecting'
          ? `Retry ${reconnectInSeconds ?? ''}s`
          : connectionState === 'error'
            ? 'Offline'
            : 'Connecting';

  const connDotClass =
    connectionState === 'live'
      ? 'status-dot status-dot--live'
      : connectionState === 'error'
        ? 'status-dot status-dot--err'
        : 'status-dot status-dot--warn';

  const activeBattingShort =
    match &&
    (scorecard?.innings.find((i) => i.innings === match.currentInnings)?.battingTeam ===
    match.teams[1].name
      ? match.teams[1].shortName
      : match.teams[0].shortName);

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
              className="btn btn-ghost btn-sm hide-mobile-inline"
              onClick={() => setAnnouncementsEnabled((v) => !v)}
              aria-pressed={announcementsEnabled}
              title="Toggle spoken/screen-reader milestone announcements"
            >
              Alerts: {announcementsEnabled ? 'On' : 'Off'}
            </button>

            {user ? (
              <>
                <span className="status-pill hide-mobile-inline" style={{ color: 'var(--text-secondary)' }}>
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
                  Sign Up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      {/* Sticky Mini Scorebar on Scroll */}
      {match && (
        <div
          className={`mini-scorebar${showMiniScorebar ? ' mini-scorebar--visible' : ''}`}
          aria-hidden={!showMiniScorebar}
        >
          <div className="mini-scorebar-inner tabular">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              <span className="mono" style={{ fontWeight: 700, color: '#FFFFFF', flexShrink: 0 }}>
                {activeBattingShort}
              </span>
              <span className="display-score" style={{ fontSize: 21, fontWeight: 800, color: '#FFFFFF', flexShrink: 0 }}>
                {match.score.runs}/{match.score.wickets}
              </span>
              <span className="mono" style={{ color: '#D0D5DD', fontSize: 12, whiteSpace: 'nowrap' }}>
                ({match.score.overs})<span className="mini-scorebar-crr"> · CRR {match.score.runRate.toFixed(2)}</span>
              </span>
              {match.target !== null && scorecard?.requiredRuns !== null && (
                <span className="mono hide-mobile-inline" style={{ color: '#98A2B3', fontSize: 12 }}>
                  · Need {scorecard?.requiredRuns} ({scorecard?.ballsRemaining}b)
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-hero-ghost btn-sm"
              tabIndex={showMiniScorebar ? 0 : -1}
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              ↑ Scoreboard
            </button>
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcementsEnabled ? liveAnnouncement : ''}
      </div>

      <main className="main-container">
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} aria-busy="true">
            <div className="skeleton" style={{ height: 248 }} />
            <div className="workspace-grid">
              <div className="skeleton" style={{ height: 420 }} />
              <div className="skeleton" style={{ height: 420 }} />
            </div>
          </div>
        ) : error || !match ? (
          <section className="panel panel-body" role="alert" style={{ textAlign: 'center', padding: 32 }}>
            <h1 style={{ marginTop: 0, fontSize: 20 }}>Unable to load live match stream</h1>
            <p style={{ color: 'var(--text-secondary)', maxWidth: 420, margin: '0 auto 18px' }}>
              {error ?? 'The match service is temporarily unavailable.'}
            </p>
            <button type="button" className="btn btn-primary" onClick={reload}>
              Retry Connection
            </button>
          </section>
        ) : (
          <>
            {isOfflineSnapshot && (
              <div
                className="alert"
                role="status"
                data-testid="offline-snapshot-banner"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  marginBottom: 14,
                  background: '#FFFAEB',
                  borderColor: 'rgba(220, 104, 3, 0.4)',
                  color: '#93370D',
                }}
              >
                <span style={{ fontSize: 13 }}>
                  <strong>Offline cached scorecard</strong>
                  {offlineSavedAt
                    ? ` (saved ${new Date(offlineSavedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })})`
                    : ''}
                  {' · Live deliveries and predictions resume automatically when reconnected.'}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>
                  Retry Live Sync
                </button>
              </div>
            )}

            <div ref={heroSentinelRef}>
              <Scoreboard match={match} scorecard={scorecard} balls={balls} />
            </div>

            <div className="workspace-grid">
              {/* Primary Left Column */}
              <div
                className={mobileTab === 'predict' || mobileTab === 'chat' ? 'mobile-hidden' : ''}
                style={{ minWidth: 0 }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <div className="tabs-bar show-desktop-tabs" role="tablist" aria-label="Match view">
                      {(
                        [
                          ['live', 'Ball-by-Ball'],
                          ['scorecard', 'Scorecard & Charts'],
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
                  </div>

                  {desktopTab === 'live' &&
                  (mobileTab === 'live' || mobileTab === 'predict' || mobileTab === 'chat') ? (
                    <>
                      {inningsSummaries.length > 0 && (
                        <InningsRecapCard
                          summary={inningsSummaries[inningsSummaries.length - 1]!}
                        />
                      )}
                      {scorecard && scorecard.innings.length > 0 && (
                        <MatchCharts
                          innings={scorecard.innings}
                          target={scorecard.target}
                          teamAName={match.teams[0].name}
                        />
                      )}
                      <BallFeed balls={balls} />
                    </>
                  ) : null}

                  {desktopTab === 'scorecard' || mobileTab === 'scorecard' ? (
                    <Scorecard scorecard={scorecard} inningsSummaries={inningsSummaries} />
                  ) : null}

                  {desktopTab === 'ask' || mobileTab === 'ask' ? (
                    <AskPanel matchId={match.id} />
                  ) : null}
                </div>
              </div>

              {/* Interactive Sidebar Stack */}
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

      {/* Mobile Fixed Bottom Navigation Bar */}
      {match && (
        <nav className="mobile-bottom-nav" role="tablist" aria-label="Match sections">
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
              className="mobile-nav-btn"
              onClick={() => {
                setMobileTab(key);
                if (key === 'live' || key === 'scorecard' || key === 'ask') {
                  setDesktopTab(key);
                }
              }}
            >
              <NavIcon tab={key} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
