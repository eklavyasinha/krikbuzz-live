'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getWsBaseUrl } from '../lib/api';
import {
  applyBallToScorecard,
  applySystemEventToScorecard,
  deriveMatchAfterBall,
} from '../lib/liveScorecard';
import type {
  BallEvent,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScorecardFacts,
  MatchSummary,
  OpenPredictionWindow,
} from '../lib/types';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'catching_up' | 'error';

export interface PredictionResultNotice {
  innings: 1 | 2;
  over: number;
  actualRuns: number;
  bucket: '0-5' | '6-10' | '11+';
}

interface OfflineMatchSnapshot {
  savedAt: string;
  match: MatchSummary;
  scorecard: MatchScorecardFacts | null;
  openWindow: OpenPredictionWindow | null;
  inningsSummaries: InningsSummaryRecord[];
  balls: BallEvent[];
}

function getSnapshotStorageKey(matchId: string): string {
  return `krikbuzz_offline_snapshot_${matchId}`;
}

function readOfflineSnapshot(matchId: string): OfflineMatchSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getSnapshotStorageKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineMatchSnapshot>;
    if (!parsed.match || !parsed.savedAt) return null;
    return {
      savedAt: parsed.savedAt,
      match: parsed.match,
      scorecard: parsed.scorecard ?? null,
      openWindow: parsed.openWindow ?? null,
      inningsSummaries: Array.isArray(parsed.inningsSummaries) ? parsed.inningsSummaries : [],
      balls: Array.isArray(parsed.balls) ? parsed.balls : [],
    };
  } catch {
    return null;
  }
}

function saveOfflineSnapshot(matchId: string, snapshot: OfflineMatchSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getSnapshotStorageKey(matchId), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

interface UseMatchSocketResult {
  loading: boolean;
  error: string | null;
  connectionState: ConnectionState;
  reconnectInSeconds: number | null;
  isOfflineSnapshot: boolean;
  offlineSavedAt: string | null;
  match: MatchSummary | null;
  scorecard: MatchScorecardFacts | null;
  openWindow: OpenPredictionWindow | null;
  balls: BallEvent[];
  inningsSummaries: InningsSummaryRecord[];
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatMessageRecord[];
  lastPredictionResult: PredictionResultNotice | null;
  liveAnnouncement: string;
  reload: () => void;
  setChatMessages: React.Dispatch<React.SetStateAction<ChatMessageRecord[]>>;
}

function buildMilestoneAnnouncement(ball: BallEvent): string | null {
  if (ball.wicket.isWicket) {
    return `Wicket! ${ball.wicket.playerOut ?? ball.batter} out. Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets} after ${ball.scoreAfter.overs} overs.`;
  }
  if (ball.runsOffBat === 6) {
    return `Six by ${ball.batter}! Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets}.`;
  }
  if (ball.runsOffBat === 4) {
    return `Four by ${ball.batter}. Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets}.`;
  }
  if (ball.legalBall && ball.ballInOver === 6) {
    return `End of over ${ball.over}. Score ${ball.scoreAfter.runs} for ${ball.scoreAfter.wickets}.`;
  }
  return null;
}

export function useMatchSocket(
  matchId = 'demo',
  announcementsEnabled = true
): UseMatchSocketResult {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [reconnectInSeconds, setReconnectInSeconds] = useState<number | null>(null);
  const [{ match, scorecard }, setMatchSnapshot] = useState<{
    match: MatchSummary | null;
    scorecard: MatchScorecardFacts | null;
  }>({ match: null, scorecard: null });
  const [openWindow, setOpenWindow] = useState<OpenPredictionWindow | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [lastPredictionResult, setLastPredictionResult] = useState<PredictionResultNotice | null>(
    null
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const lastSeqRef = useRef<number>(0);
  const latestBallsRef = useRef<BallEvent[]>([]);
  latestBallsRef.current = balls;
  const announcementsRef = useRef(announcementsEnabled);
  announcementsRef.current = announcementsEnabled;

  const refreshScorecard = useCallback(async () => {
    try {
      const data = await api.getScorecard(matchId);
      setOpenWindow(data.openWindow);
      const nextSummaries = Array.isArray(data.inningsSummaries) ? data.inningsSummaries : [];
      if (Array.isArray(data.inningsSummaries)) {
        setInningsSummaries(data.inningsSummaries);
      }

      let resolvedMatch = data.match;
      let resolvedScorecard: MatchScorecardFacts | null = data.scorecard;

      setMatchSnapshot((prev) => {
        // Never rewind newer WS ball state with an older HTTP scorecard response
        if (prev.match && data.match.lastSeq < prev.match.lastSeq) {
          resolvedMatch = prev.match;
          resolvedScorecard = prev.scorecard;
          return prev;
        }
        let nextMatch = data.match;
        let nextScorecard = data.scorecard;
        const newerBalls = [...latestBallsRef.current]
          .filter((b) => b.cycle === nextMatch.cycle && b.seq > nextMatch.lastSeq)
          .sort((a, b) => a.seq - b.seq);
        for (const nb of newerBalls) {
          nextMatch = deriveMatchAfterBall(nextMatch, nb);
          nextScorecard = applyBallToScorecard(nextScorecard, nb, nextMatch);
        }
        resolvedMatch = nextMatch;
        resolvedScorecard = nextScorecard;
        return { match: nextMatch, scorecard: nextScorecard };
      });

      lastSeqRef.current = Math.max(lastSeqRef.current, resolvedMatch.lastSeq);
      setIsOfflineSnapshot(false);
      setOfflineSavedAt(null);
      saveOfflineSnapshot(matchId, {
        savedAt: new Date().toISOString(),
        match: resolvedMatch,
        scorecard: resolvedScorecard,
        openWindow: data.openWindow,
        inningsSummaries: nextSummaries,
        balls: latestBallsRef.current.slice(0, 30),
      });
    } catch {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOfflineSnapshot(true);
        setOfflineSavedAt((prev) => prev ?? new Date().toISOString());
      }
      // Non-fatal background scorecard sync
    }
  }, [matchId]);

  const applyBall = useCallback(
    (incoming: BallEvent) => {
      if (incoming.seq <= lastSeqRef.current) return;
      lastSeqRef.current = incoming.seq;

      setBalls((prev) => {
        if (prev.some((b) => b.seq === incoming.seq)) return prev;
        // Keep up to 150 latest deliveries in strict descending seq order; reset cleanly on cycle boundary
        const sameCycle =
          prev.length === 0 || prev[0]!.cycle === incoming.cycle
            ? [incoming, ...prev]
            : [incoming];
        return sameCycle.sort((a, b) => b.seq - a.seq).slice(0, 150);
      });

      setMatchSnapshot((prev) => {
        if (!prev.match) return prev;
        const nextMatch = deriveMatchAfterBall(prev.match, incoming);
        const nextScorecard = applyBallToScorecard(prev.scorecard, incoming, nextMatch);
        return { match: nextMatch, scorecard: nextScorecard };
      });

      if (announcementsRef.current) {
        const msg = buildMilestoneAnnouncement(incoming);
        if (msg) setLiveAnnouncement(msg);
      }

      // Update scorecard & open prediction window efficiently on ball delivery
      void refreshScorecard();
    },
    [refreshScorecard]
  );

  const fillGapViaRest = useCallback(
    async (fromSeq: number) => {
      let cursor = fromSeq;
      while (true) {
        const res = await api.getBalls(matchId, cursor);
        for (const ball of res.balls) {
          applyBall(ball);
        }
        if (!res.hasMore || res.balls.length === 0) break;
        cursor = res.lastSeq;
      }
    },
    [applyBall, matchId]
  );

  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let countdownTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    const connectWebSocket = (sinceSeq: number) => {
      if (cancelled) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'catching_up');

      const qs =
        sinceSeq > 0
          ? `matchId=${encodeURIComponent(matchId)}&since=${sinceSeq}`
          : `matchId=${encodeURIComponent(matchId)}`;

      ws = new WebSocket(`${getWsBaseUrl()}/ws?${qs}`);

      ws.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setReconnectInSeconds(null);
        setConnectionState('live');
        setIsOfflineSnapshot(false);
        setOfflineSavedAt(null);
      };

      ws.onmessage = async (ev) => {
        if (cancelled) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(String(ev.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = payload.type;
        if (type === 'ball') {
          const ball = payload as unknown as BallEvent;
          if (lastSeqRef.current > 0 && ball.seq > lastSeqRef.current + 1) {
            setConnectionState('catching_up');
            await fillGapViaRest(lastSeqRef.current);
            setConnectionState('live');
          }
          applyBall(ball);
        } else if (type === 'commentary') {
          const seq = Number(payload.seq);
          const text = typeof payload.commentary === 'string' ? payload.commentary : null;
          const source = payload.commentarySource as 'ai' | 'fallback' | undefined;
          const provider =
            typeof payload.commentaryProvider === 'string' ? payload.commentaryProvider : undefined;
          const model =
            typeof payload.commentaryModel === 'string' ? payload.commentaryModel : undefined;
          if (text) {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === seq
                  ? {
                      ...b,
                      commentary: text,
                      commentarySource: source ?? b.commentarySource,
                      commentaryProvider: provider ?? b.commentaryProvider,
                      commentaryModel: model ?? b.commentaryModel,
                    }
                  : b
              )
            );
          }
        } else if (type === 'chat') {
          const message = payload.message as ChatMessageRecord | undefined;
          if (message) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === message.id)) return prev;
              return [...prev, message].slice(-100);
            });
          }
        } else if (type === 'leaderboard') {
          const lb = payload.leaderboard as LeaderboardEntry[] | undefined;
          if (Array.isArray(lb)) {
            setLeaderboard(lb);
          }
        } else if (type === 'prediction_result') {
          setLastPredictionResult({
            innings: payload.innings as 1 | 2,
            over: Number(payload.over),
            actualRuns: Number(payload.actualRuns),
            bucket: payload.bucket as '0-5' | '6-10' | '11+',
          });
        } else if (type === 'innings_summary') {
          const summaryItem: InningsSummaryRecord = {
            matchId: String(payload.matchId ?? matchId),
            cycle: Number(payload.cycle),
            innings: Number(payload.innings) as 1 | 2,
            summary: String(payload.summary ?? ''),
            highlights: payload.highlights as [string, string, string],
            source: (payload.source as 'ai' | 'fallback') ?? 'fallback',
          };
          if (summaryItem.summary && Array.isArray(summaryItem.highlights)) {
            setInningsSummaries((prev) => {
              const sameCycle = prev.filter((s) => s.cycle === summaryItem.cycle);
              const withoutSameInnings = sameCycle.filter((s) => s.innings !== summaryItem.innings);
              return [...withoutSameInnings, summaryItem].sort((a, b) => a.innings - b.innings);
            });
          }
        } else if (type === 'system') {
          const event = payload.event;
          if (event === 'cycle_start') {
            setInningsSummaries([]);
          }
          if (
            event === 'cycle_start' ||
            event === 'innings_end' ||
            event === 'match_end' ||
            event === 'snapshot'
          ) {
            if (typeof payload.lastSeq === 'number' && payload.lastSeq >= lastSeqRef.current) {
              lastSeqRef.current = payload.lastSeq;
              const incomingSeq = payload.lastSeq as number;
              setMatchSnapshot((prev) => {
                if (!prev.match || incomingSeq < prev.match.lastSeq) return prev;
                const nextMatch: MatchSummary = {
                  ...prev.match,
                  status: (payload.status as MatchSummary['status']) ?? prev.match.status,
                  cycle: typeof payload.cycle === 'number' ? payload.cycle : prev.match.cycle,
                  currentInnings:
                    payload.currentInnings === 1 || payload.currentInnings === 2
                      ? payload.currentInnings
                      : prev.match.currentInnings,
                  target:
                    payload.target === null || typeof payload.target === 'number'
                      ? (payload.target as number | null)
                      : prev.match.target,
                  score: (payload.score as MatchSummary['score']) ?? prev.match.score,
                  lastSeq: incomingSeq,
                };
                const nextScorecard = applySystemEventToScorecard(
                  prev.scorecard,
                  String(event),
                  nextMatch
                );
                return { match: nextMatch, scorecard: nextScorecard };
              });
            }
            if (announcementsRef.current && typeof payload.message === 'string') {
              setLiveAnnouncement(payload.message);
            }
            void refreshScorecard();
          }
          if (typeof payload.lastSeq === 'number' && payload.lastSeq > lastSeqRef.current) {
            lastSeqRef.current = payload.lastSeq;
          }
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        const baseDelay = Math.min(30_000, 1000 * Math.pow(2, attempt));
        const jitter = Math.floor(Math.random() * 500);
        const totalDelay = baseDelay + jitter;
        attempt += 1;
        setConnectionState('reconnecting');

        let remaining = Math.ceil(totalDelay / 1000);
        setReconnectInSeconds(remaining);
        if (countdownTimer) clearInterval(countdownTimer);
        countdownTimer = setInterval(() => {
          remaining = Math.max(0, remaining - 1);
          setReconnectInSeconds(remaining);
        }, 1000);

        reconnectTimer = setTimeout(() => {
          if (countdownTimer) clearInterval(countdownTimer);
          connectWebSocket(lastSeqRef.current);
        }, totalDelay);
      };

      ws.onerror = () => {
        // Closed handler triggers reconnect with backoff
      };
    };

    const bootstrap = async () => {
      setLoading(true);
      setError(null);
      try {
        const [scData, lbData, chatData] = await Promise.all([
          api.getScorecard(matchId),
          api.getLeaderboard(matchId),
          api.getChatHistory(matchId, 50),
        ]);
        if (cancelled) return;

        const initialSince = Math.max(0, scData.match.lastSeq - 60);
        const ballsRes = await api.getBalls(matchId, initialSince);
        if (cancelled) return;

        const orderedAsc = [...ballsRes.balls].sort((a, b) => a.seq - b.seq);
        const currentCycleAsc = orderedAsc.filter((b) => b.cycle === scData.match.cycle);
        let initMatch = scData.match;
        let initScorecard = scData.scorecard;
        for (const nb of currentCycleAsc) {
          if (nb.seq > initMatch.lastSeq) {
            initMatch = deriveMatchAfterBall(initMatch, nb);
            initScorecard = applyBallToScorecard(initScorecard, nb, initMatch);
          }
        }

        const orderedDesc = [...orderedAsc].reverse();
        const currentCycleBalls = orderedDesc.filter((b) => b.cycle === initMatch.cycle);
        const resolvedBalls =
          currentCycleBalls.length > 0 ? currentCycleBalls : orderedDesc.slice(0, 60);

        setMatchSnapshot({ match: initMatch, scorecard: initScorecard });
        setOpenWindow(scData.openWindow);
        setInningsSummaries(scData.inningsSummaries ?? []);
        setLeaderboard(lbData.leaderboard);
        setChatMessages(chatData.messages);
        setBalls(resolvedBalls);

        setIsOfflineSnapshot(false);
        setOfflineSavedAt(null);
        saveOfflineSnapshot(matchId, {
          savedAt: new Date().toISOString(),
          match: initMatch,
          scorecard: initScorecard,
          openWindow: scData.openWindow,
          inningsSummaries: scData.inningsSummaries ?? [],
          balls: resolvedBalls.slice(0, 30),
        });

        const maxLoaded = orderedDesc[0]?.seq ?? initMatch.lastSeq;
        lastSeqRef.current = Math.max(lastSeqRef.current, maxLoaded);
        setLoading(false);

        connectWebSocket(lastSeqRef.current);
      } catch (err) {
        if (cancelled) return;
        const cached = readOfflineSnapshot(matchId);
        if (cached) {
          setMatchSnapshot({ match: cached.match, scorecard: cached.scorecard });
          setOpenWindow(cached.openWindow);
          setInningsSummaries(cached.inningsSummaries);
          setBalls(cached.balls);
          setIsOfflineSnapshot(true);
          setOfflineSavedAt(cached.savedAt);
          setError(null);
          setConnectionState('error');
          setLoading(false);
          return;
        }
        setLoading(false);
        setConnectionState('error');
        setError(err instanceof Error ? err.message : 'Unable to load live match data');
      }
    };

    const handleOffline = () => {
      if (cancelled) return;
      setConnectionState('error');
      setIsOfflineSnapshot(true);
      setOfflineSavedAt((prev) => prev ?? new Date().toISOString());
    };

    const handleOnline = () => {
      if (cancelled) return;
      setReloadNonce((n) => n + 1);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    void bootstrap();

    return () => {
      cancelled = true;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (countdownTimer) clearInterval(countdownTimer);
      ws?.close();
    };
  }, [applyBall, fillGapViaRest, matchId, refreshScorecard, reloadNonce]);

  const reload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return {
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
  };
}
