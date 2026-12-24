import type {
  AuthUser,
  BallEvent,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScorecardFacts,
  MatchSummary,
  OpenPredictionWindow,
  PredictionBucket,
  PredictionRecord,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  if (typeof window !== 'undefined') {
    if (window.location.port === '3000') {
      return `${window.location.protocol}//${window.location.hostname}:4000`;
    }
    return window.location.origin;
  }
  return 'http://localhost:4000';
}

export function getWsBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return getApiBaseUrl().replace(/^http/, 'ws');
}

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Non-JSON fallback
  }

  if (!res.ok) {
    const errObj = (data as { error?: { code?: string; message?: string } } | null)?.error;
    const retryRaw = res.headers.get('retry-after');
    const retryAfterSeconds = retryRaw ? Number(retryRaw) : undefined;
    throw new ApiError(
      res.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed (${res.status})`,
      Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined
    );
  }

  return data as T;
}

export const api = {
  signup: (body: { email: string; password: string; name: string }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  me: (token: string) => requestJson<{ user: AuthUser }>('/api/auth/me', {}, token),

  getScorecard: (matchId = 'demo') =>
    requestJson<{
      match: MatchSummary;
      scorecard: MatchScorecardFacts;
      openWindow: OpenPredictionWindow | null;
      inningsSummaries?: InningsSummaryRecord[];
    }>(`/api/matches/${encodeURIComponent(matchId)}/scorecard`),

  getBalls: (matchId: string, since: number) =>
    requestJson<{ balls: BallEvent[]; lastSeq: number; hasMore: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    ),

  getLeaderboard: (matchId = 'demo') =>
    requestJson<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    ),

  getMyPredictions: (matchId: string, token: string) =>
    requestJson<{ openWindow: OpenPredictionWindow; predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      {},
      token
    ),

  submitPrediction: (
    matchId: string,
    body: { innings: 1 | 2; over: number; bucket: PredictionBucket },
    token: string
  ) =>
    requestJson<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token
    ),

  getChatHistory: (matchId = 'demo', limit = 50) =>
    requestJson<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`
    ),

  sendChat: (matchId: string, text: string, token: string) =>
    requestJson<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token
    ),

  askMatch: (matchId: string, question: string, token: string) =>
    requestJson<{ answer: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
      token
    ),

  simulateAction: (
    matchId: string,
    action: 'start' | 'pause' | 'resume' | 'step',
    token: string
  ) =>
    requestJson<{ status: 'running' | 'paused'; lastSeq: number }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify({ action }) },
      token
    ),
};
