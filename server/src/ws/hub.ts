import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { BallRepository } from '../repositories/ballRepo.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { BallEvent, MatchSummary } from '../types/match.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('ws:hub');

export type WsOutboundEvent =
  | BallEvent
  | {
      type: 'commentary';
      matchId: string;
      seq: number;
      commentary: string;
      commentarySource: 'ai' | 'fallback';
      commentaryProvider?: string | null;
      commentaryModel?: string | null;
    }
  | {
      type: 'chat';
      message: {
        id: string;
        matchId: string;
        userId: string;
        name: string;
        text: string;
        createdAt: string;
      };
    }
  | {
      type: 'prediction_result';
      matchId: string;
      cycle: number;
      innings: 1 | 2;
      over: number;
      actualRuns: number;
      bucket: '0-5' | '6-10' | '11+';
      results: Array<{ userId: string; points: number }>;
    }
  | {
      type: 'leaderboard';
      matchId: string;
      leaderboard: Array<{
        rank: number;
        userId: string;
        name: string;
        points: number;
        exactCount: number;
        predictions: number;
      }>;
    }
  | {
      type: 'innings_summary';
      matchId: string;
      cycle: number;
      innings: 1 | 2;
      summary: string;
      highlights: [string, string, string];
      source?: 'ai' | 'fallback';
    }
  | {
      type: 'system';
      event: 'snapshot' | 'innings_end' | 'match_end' | 'cycle_start';
      matchId: string;
      score: MatchSummary['score'];
      lastSeq: number;
      cycle?: number;
      currentInnings?: 1 | 2;
      status?: MatchSummary['status'];
      target?: number | null;
      message?: string;
    };

interface ClientSession {
  id: string;
  ws: WebSocket;
  matchId: string;
  state: 'replaying' | 'live';
  lastSentSeq: number;
  liveBuffer: Array<{ seq: number | null; payload: string }>;
  missedPongs: number;
}

export interface WsHubOptions {
  heartbeatIntervalMs?: number;
  maxBufferedBytes?: number;
  maxBufferedQueue?: number;
}

export class MatchWsHub {
  private readonly wss: WebSocketServer;
  private readonly clientsByMatch = new Map<string, Set<ClientSession>>();
  private readonly heartbeatTimer: NodeJS.Timeout;
  private readonly maxBufferedBytes: number;
  private readonly maxBufferedQueue: number;
  private clientCounter = 0;

  constructor(
    private readonly matchRepo: MatchRepository,
    private readonly ballRepo: BallRepository,
    options: WsHubOptions = {}
  ) {
    this.maxBufferedBytes = options.maxBufferedBytes ?? 1_048_576; // 1 MB backpressure drop threshold
    this.maxBufferedQueue = options.maxBufferedQueue ?? 2_000;
    const heartbeatMs = options.heartbeatIntervalMs ?? 30_000;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 16 * 1024,
    });

    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, heartbeatMs);
    this.heartbeatTimer.unref();
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return false;
    }

    if (url.pathname !== '/ws') {
      return false;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
    return true;
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      ws.close(4400, 'Malformed request URL');
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim();
    if (!matchId) {
      ws.close(4404, 'matchId query parameter is required');
      return;
    }

    const sinceRaw = url.searchParams.get('since');
    let sinceSeq: number | undefined;
    if (sinceRaw !== null) {
      if (!/^\d+$/.test(sinceRaw)) {
        ws.close(4400, 'Invalid since parameter: must be a non-negative integer');
        return;
      }
      sinceSeq = Number(sinceRaw);
      if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) {
        ws.close(4400, 'Invalid since parameter: out of range');
        return;
      }
    }

    // Register session in replaying state BEFORE reading DB so no concurrent ball broadcast is lost
    const session: ClientSession = {
      id: `ws-${++this.clientCounter}`,
      ws,
      matchId,
      state: 'replaying',
      lastSentSeq: sinceSeq ?? -1,
      liveBuffer: [],
      missedPongs: 0,
    };

    let group = this.clientsByMatch.get(matchId);
    if (!group) {
      group = new Set();
      this.clientsByMatch.set(matchId, group);
    }
    group.add(session);

    ws.on('pong', () => {
      session.missedPongs = 0;
    });

    ws.on('message', (raw) => {
      // Support optional application-level ping/pong cleanly; ignore unexpected messages
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length <= 128) {
          const parsed = JSON.parse(text) as { type?: unknown };
          if (parsed && parsed.type === 'ping' && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    const cleanup = () => {
      const currentGroup = this.clientsByMatch.get(matchId);
      if (currentGroup) {
        currentGroup.delete(session);
        if (currentGroup.size === 0) {
          this.clientsByMatch.delete(matchId);
        }
      }
    };
    ws.on('close', cleanup);
    ws.on('error', (err) => {
      log.warn('WebSocket client error', { clientId: session.id, matchId, err });
      cleanup();
    });

    try {
      const match = await this.matchRepo.findById(matchId);
      if (!match) {
        cleanup();
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4404, `Unknown match: ${matchId}`);
        }
        return;
      }

      if (sinceSeq === undefined) {
        // Live-only start: emit authoritative snapshot and catch up anything buffered above snapshot.lastSeq
        const snapshotPayload = JSON.stringify({
          type: 'system',
          event: 'snapshot',
          matchId: match.id,
          score: match.score,
          lastSeq: match.lastSeq,
          cycle: match.cycle,
          currentInnings: match.currentInnings,
          status: match.status,
          target: match.target,
        });
        if (!this.safeSend(session, snapshotPayload)) {
          return;
        }
        session.lastSentSeq = match.lastSeq;
      } else {
        // Replay every persisted ball with seq > sinceSeq, paging internally past the 500 REST cap
        let cursor = sinceSeq;
        let truncatedNotified = false;
        while (ws.readyState === WebSocket.OPEN) {
          const page = await this.ballRepo.getBallsSince(matchId, cursor);
          if (
            !truncatedNotified &&
            cursor === sinceSeq &&
            page.earliestSeq !== null &&
            sinceSeq + 1 < page.earliestSeq
          ) {
            truncatedNotified = true;
            log.info('WS replay truncated by retention boundary', {
              clientId: session.id,
              matchId,
              sinceSeq,
              earliestSeq: page.earliestSeq,
            });
            const snapshotPayload = JSON.stringify({
              type: 'system',
              event: 'snapshot',
              matchId: match.id,
              score: match.score,
              lastSeq: match.lastSeq,
              cycle: match.cycle,
              currentInnings: match.currentInnings,
              status: match.status,
              target: match.target,
              message: `History before seq ${page.earliestSeq} was pruned; resuming from earliest retained ball.`,
            });
            if (!this.safeSend(session, snapshotPayload)) {
              return;
            }
          }
          if (cursor === sinceSeq && page.balls.length === 0 && match.lastSeq > sinceSeq) {
            log.info('WS since cursor exceeds retained history; emitting snapshot', {
              clientId: session.id,
              matchId,
              sinceSeq,
              matchLastSeq: match.lastSeq,
            });
            const snapshotPayload = JSON.stringify({
              type: 'system',
              event: 'snapshot',
              matchId: match.id,
              score: match.score,
              lastSeq: match.lastSeq,
              cycle: match.cycle,
              currentInnings: match.currentInnings,
              status: match.status,
              target: match.target,
              message: `History up to seq ${sinceSeq} is unavailable; synced to latest snapshot.`,
            });
            if (!this.safeSend(session, snapshotPayload)) {
              return;
            }
            session.lastSentSeq = Math.max(session.lastSentSeq, match.lastSeq);
            break;
          }
          for (const ball of page.balls) {
            if (ws.readyState !== WebSocket.OPEN) break;
            if (ball.seq > session.lastSentSeq) {
              if (!this.safeSend(session, JSON.stringify(ball))) {
                return;
              }
              session.lastSentSeq = ball.seq;
            }
          }
          if (!page.hasMore || page.balls.length === 0) {
            break;
          }
          cursor = page.lastSeq;
        }
      }

      // Synchronously drain liveBuffer and promote to 'live' without yielding to the event loop
      if (ws.readyState === WebSocket.OPEN) {
        this.flushBufferAndPromote(session);
      }
    } catch (err) {
      log.error('WebSocket connection replay failed', { clientId: session.id, matchId, err });
      cleanup();
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  private flushBufferAndPromote(session: ClientSession): void {
    // Preserve non-ball order while ensuring buffered balls are strictly ascending and deduped
    const bufferedBalls = session.liveBuffer
      .filter((item): item is { seq: number; payload: string } => item.seq !== null)
      .sort((a, b) => a.seq - b.seq);
    const otherEvents = session.liveBuffer.filter((item) => item.seq === null);

    for (const item of bufferedBalls) {
      if (item.seq > session.lastSentSeq) {
        if (!this.safeSend(session, item.payload)) {
          return;
        }
        session.lastSentSeq = item.seq;
      }
    }

    for (const item of otherEvents) {
      if (!this.safeSend(session, item.payload)) {
        return;
      }
    }

    session.liveBuffer = [];
    session.state = 'live';
  }

  broadcast(matchId: string, event: WsOutboundEvent): number {
    const group = this.clientsByMatch.get(matchId);
    if (!group || group.size === 0) return 0;

    const payload = JSON.stringify(event);
    const seq = event.type === 'ball' ? event.seq : null;
    let delivered = 0;

    for (const session of Array.from(group)) {
      if (session.ws.readyState !== WebSocket.OPEN) continue;

      if (session.state === 'replaying') {
        if (session.liveBuffer.length >= this.maxBufferedQueue) {
          log.warn('Dropping slow replaying client due to buffer limit', {
            clientId: session.id,
            matchId,
          });
          session.ws.terminate();
          group.delete(session);
          continue;
        }
        session.liveBuffer.push({ seq, payload });
        continue;
      }

      if (seq !== null && seq <= session.lastSentSeq) {
        continue;
      }

      if (this.safeSend(session, payload)) {
        if (seq !== null) {
          session.lastSentSeq = seq;
        }
        delivered++;
      }
    }

    return delivered;
  }

  private safeSend(session: ClientSession, payload: string): boolean {
    if (session.ws.readyState !== WebSocket.OPEN) return false;
    if (session.ws.bufferedAmount > this.maxBufferedBytes) {
      log.warn('Dropping slow WebSocket client due to backpressure', {
        clientId: session.id,
        matchId: session.matchId,
        bufferedAmount: session.ws.bufferedAmount,
      });
      session.ws.terminate();
      const group = this.clientsByMatch.get(session.matchId);
      group?.delete(session);
      return false;
    }

    try {
      session.ws.send(payload);
      return true;
    } catch (err) {
      log.warn('Failed to send WebSocket message', { clientId: session.id, err });
      session.ws.terminate();
      const group = this.clientsByMatch.get(session.matchId);
      group?.delete(session);
      return false;
    }
  }

  private runHeartbeat(): void {
    for (const [matchId, group] of this.clientsByMatch.entries()) {
      for (const session of Array.from(group)) {
        if (session.ws.readyState !== WebSocket.OPEN) {
          group.delete(session);
          continue;
        }
        if (session.missedPongs >= 2) {
          log.info('Closing stale WebSocket client (missed 2 pongs)', {
            clientId: session.id,
            matchId,
          });
          session.ws.terminate();
          group.delete(session);
          continue;
        }
        session.missedPongs += 1;
        try {
          session.ws.ping();
        } catch {
          session.ws.terminate();
          group.delete(session);
        }
      }
      if (group.size === 0) {
        this.clientsByMatch.delete(matchId);
      }
    }
  }

  getConnectionCount(matchId?: string): number {
    if (matchId) {
      return this.clientsByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const group of this.clientsByMatch.values()) {
      total += group.size;
    }
    return total;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    for (const group of this.clientsByMatch.values()) {
      for (const session of group) {
        try {
          session.ws.close(1001, 'Server shutting down');
        } catch {
          session.ws.terminate();
        }
      }
    }
    this.clientsByMatch.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
