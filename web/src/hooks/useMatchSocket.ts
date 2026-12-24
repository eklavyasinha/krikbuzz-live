'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getWsBaseUrl } from '../lib/api';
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

interface UseMatchSocketResult {
  loading: boolean;
  error: string | null;
  connectionState: ConnectionState;
  reconnectInSeconds: number | null;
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
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [scorecard, setScorecard] = useState<MatchScorecardFacts | null>(null);
  const [openWindow, setOpenWindow] = useState<OpenPredictionWindow | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [lastPredictionResult, setLastPredictionResult] = useState<PredictionResultNotice | null>(
    null
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);

  const lastSeqRef = useRef<number>(0);
  const announcementsRef = useRef(announcementsEnabled);
  announcementsRef.current = announcementsEnabled;

  const refreshScorecard = useCallback(async () => {
    try {
      const data = await api.getScorecard(matchId);
      setMatch(data.match);
      setScorecard(data.scorecard);
      setOpenWindow(data.openWindow);
      if (Array.isArray(data.inningsSummaries)) {
        setInningsSummaries(data.inningsSummaries);
      }
    } catch {
      // Non-fatal background scorecard sync
    }
  }, [matchId]);

  const applyBall = useCallback(
    (incoming: BallEvent) => {
      if (incoming.seq <= lastSeqRef.current) return;
      lastSeqRef.current = incoming.seq;

      setBalls((prev) => {
        if (prev.some((b) => b.seq === incoming.seq)) return prev;
        // Keep up to 150 latest deliveries in feed; reset view cleanly on cycle boundary
        const sameCycle =
          prev.length === 0 || prev[0]!.cycle === incoming.cycle
            ? [incoming, ...prev]
            : [incoming];
        return sameCycle.slice(0, 150);
      });

      setMatch((prev) =>
        prev
          ? {
              ...prev,
              cycle: incoming.cycle,
              currentInnings: incoming.innings,
              score: incoming.scoreAfter,
              lastSeq: incoming.seq,
              updatedAt: incoming.createdAt,
            }
          : prev
      );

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
          if (event === 'cycle_start' || event === 'innings_end' || event === 'match_end') {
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

        setMatch(scData.match);
        setScorecard(scData.scorecard);
        setOpenWindow(scData.openWindow);
        setInningsSummaries(scData.inningsSummaries ?? []);
        setLeaderboard(lbData.leaderboard);
        setChatMessages(chatData.messages);

        const initialSince = Math.max(0, scData.match.lastSeq - 60);
        const ballsRes = await api.getBalls(matchId, initialSince);
        if (cancelled) return;

        const orderedDesc = [...ballsRes.balls].sort((a, b) => b.seq - a.seq);
        const currentCycleBalls = orderedDesc.filter((b) => b.cycle === scData.match.cycle);
        setBalls(currentCycleBalls.length > 0 ? currentCycleBalls : orderedDesc.slice(0, 60));

        const maxLoaded = orderedDesc[0]?.seq ?? scData.match.lastSeq;
        lastSeqRef.current = Math.max(lastSeqRef.current, maxLoaded);
        setLoading(false);

        connectWebSocket(lastSeqRef.current);
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setConnectionState('error');
        setError(err instanceof Error ? err.message : 'Unable to load live match data');
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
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
