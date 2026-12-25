import { randomUUID } from 'node:crypto';
import type { BallRepository } from '../repositories/ballRepo.js';
import type { SimulatorLockRepository } from '../repositories/lockRepo.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { CommentaryService } from '../services/ai/commentary.js';
import type { BallEvent } from '../types/match.js';
import type { MatchWsHub } from '../ws/hub.js';
import { createLogger } from '../utils/logger.js';
import {
  createInitialInningsState,
  generateNextDelivery,
  reconstructInningsState,
  type InningsState,
} from './engine.js';
import { DEMO_MATCH_ID } from './teams.js';

const log = createLogger('simulator:runner');

export type SimulatorStatus = 'running' | 'paused';

export interface SimulatorHooks {
  onOverCompleted?: (info: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
  }) => Promise<void>;
  onInningsEnded?: (info: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    lastStartedOver: number;
  }) => Promise<void>;
  onRecover?: (matchId: string) => Promise<void>;
}

export interface SimulatorRunnerOptions {
  matchId?: string;
  tickMs: number;
  inningsBreakMs?: number;
  matchBreakMs?: number;
  holderId?: string;
  hooks?: SimulatorHooks;
}

export class MatchSimulatorRunner {
  readonly matchId: string;
  readonly holderId: string;
  private readonly tickMs: number;
  private readonly inningsBreakMs: number;
  private readonly matchBreakMs: number;
  private status: SimulatorStatus = 'paused';
  private timer: NodeJS.Timeout | null = null;
  private nextTickAt = 0;
  private state: InningsState | null = null;
  private latestSeq = 0;
  private transitionReadyAt = 0;
  private pendingTransition: 'to_innings_2' | 'to_next_cycle' | null = null;
  private stepping = false;
  private activeTickPromise: Promise<BallEvent | null> | null = null;
  private stopped = false;
  private needsReconcile = false;

  constructor(
    private readonly matchRepo: MatchRepository,
    private readonly ballRepo: BallRepository,
    private readonly lockRepo: SimulatorLockRepository,
    private readonly wsHub: MatchWsHub | null,
    private readonly commentaryService: CommentaryService | null,
    private readonly options: SimulatorRunnerOptions
  ) {
    this.matchId = options.matchId ?? DEMO_MATCH_ID;
    this.tickMs = options.tickMs;
    this.inningsBreakMs = options.inningsBreakMs ?? 9_000;
    this.matchBreakMs = options.matchBreakMs ?? 9_000;
    this.holderId = options.holderId ?? `sim-${process.pid}-${randomUUID().slice(0, 8)}`;
  }

  getStatus(): SimulatorStatus {
    return this.status;
  }

  getLatestSeq(): number {
    return this.latestSeq;
  }

  async initializeFromDb(): Promise<void> {
    const match = await this.matchRepo.findById(this.matchId);
    if (!match) {
      throw new Error(`Match ${this.matchId} not found during simulator initialization`);
    }

    this.latestSeq = match.lastSeq;

    if (match.status === 'innings_break') {
      this.pendingTransition = 'to_innings_2';
      this.transitionReadyAt = Date.now() + 2000;
      this.state = createInitialInningsState(this.matchId, match.cycle, 2, match.target);
      log.info('Recovered simulator in innings_break; queued innings 2', {
        matchId: this.matchId,
        cycle: match.cycle,
        lastSeq: this.latestSeq,
        target: match.target,
      });
      return;
    }

    if (match.status === 'completed') {
      this.pendingTransition = 'to_next_cycle';
      this.transitionReadyAt = Date.now() + 2000;
      this.state = createInitialInningsState(this.matchId, match.cycle + 1, 1, null);
      log.info('Recovered simulator in completed state; queued next cycle', {
        matchId: this.matchId,
        nextCycle: match.cycle + 1,
        lastSeq: this.latestSeq,
      });
      return;
    }

    const balls = await this.ballRepo.getBallsForCycleInnings(
      this.matchId,
      match.cycle,
      match.currentInnings
    );
    const recovered = reconstructInningsState(
      this.matchId,
      match.cycle,
      match.currentInnings,
      match.target,
      balls
    );
    this.state = recovered;

    if (recovered.isComplete) {
      if (match.currentInnings === 1) {
        this.pendingTransition = 'to_innings_2';
        this.transitionReadyAt = Date.now() + 2000;
        this.state = createInitialInningsState(
          this.matchId,
          match.cycle,
          2,
          recovered.runs + 1
        );
      } else {
        this.pendingTransition = 'to_next_cycle';
        this.transitionReadyAt = Date.now() + 2000;
        this.state = createInitialInningsState(this.matchId, match.cycle + 1, 1, null);
      }
    }

    log.info('Recovered simulator state from persisted balls', {
      matchId: this.matchId,
      cycle: match.cycle,
      innings: match.currentInnings,
      ballsReplayed: balls.length,
      lastSeq: this.latestSeq,
      score: `${recovered.runs}/${recovered.wickets}`,
    });
    await this.runRecoverHook();
  }

  private async runRecoverHook(): Promise<void> {
    if (!this.options.hooks?.onRecover) {
      this.needsReconcile = false;
      return;
    }
    try {
      await this.options.hooks.onRecover(this.matchId);
      this.needsReconcile = false;
    } catch (err) {
      this.needsReconcile = true;
      log.error('onRecover hook failed', { matchId: this.matchId, err });
    }
  }

  async start(): Promise<void> {
    if (this.stopped) return;
    if (!this.state) {
      await this.initializeFromDb();
    }
    if (this.status === 'running') return;

    this.status = 'running';
    this.nextTickAt = Date.now() + this.tickMs;
    this.scheduleNextTick();
    log.info('Simulator loop started', {
      matchId: this.matchId,
      tickMs: this.tickMs,
      holderId: this.holderId,
    });
  }

  pause(): void {
    this.status = 'paused';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    log.info('Simulator loop paused', { matchId: this.matchId, lastSeq: this.latestSeq });
  }

  private scheduleNextTick(): void {
    if (this.stopped || this.status !== 'running') return;
    if (this.timer) {
      clearTimeout(this.timer);
    }

    const now = Date.now();
    // Drift-corrected next tick without catch-up bursts if delayed
    while (this.nextTickAt <= now) {
      this.nextTickAt += this.tickMs;
    }
    const delay = Math.max(50, this.nextTickAt - now);

    this.timer = setTimeout(() => {
      void this.tickOnce().finally(() => {
        if (this.status === 'running' && !this.stopped) {
          this.scheduleNextTick();
        }
      });
    }, delay);
  }

  async step(): Promise<BallEvent | null> {
    return this.tickOnce(true);
  }

  private async tickOnce(forceBreakAdvance = false): Promise<BallEvent | null> {
    if (this.stepping || this.stopped) return null;
    this.stepping = true;

    const run = async (): Promise<BallEvent | null> => {
      try {
      const hasLock = await this.lockRepo.tryAcquireOrRenew(this.matchId, this.holderId);
      if (!hasLock) {
        log.debug('Standing by: another simulator leader holds lease', {
          matchId: this.matchId,
          holderId: this.holderId,
        });
        return null;
      }

      if (!this.state) {
        await this.initializeFromDb();
      } else if (this.needsReconcile) {
        await this.runRecoverHook();
      }

      if (this.pendingTransition) {
        if (!forceBreakAdvance && Date.now() < this.transitionReadyAt) {
          return null;
        }
        await this.applyPendingTransition();
      }

      const activeState = this.state!;
      if (activeState.isComplete) {
        return null;
      }

      const delivery = generateNextDelivery(activeState);

      // Persist ball + match score inside one Postgres transaction BEFORE broadcasting
      const persistedBall = await this.ballRepo.appendBallAtomic({
        matchId: this.matchId,
        cycle: delivery.cycle,
        innings: delivery.innings,
        over: delivery.over,
        ballInOver: delivery.ballInOver,
        legalBall: delivery.legalBall,
        batter: delivery.batter,
        nonStriker: delivery.nonStriker,
        bowler: delivery.bowler,
        battingTeam: delivery.battingTeam,
        runsOffBat: delivery.runsOffBat,
        extrasType: delivery.extrasType,
        extrasRuns: delivery.extrasRuns,
        totalRuns: delivery.totalRuns,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
        playerOut: delivery.playerOut,
        scoreRuns: delivery.scoreRuns,
        scoreWickets: delivery.scoreWickets,
        scoreLegalBalls: delivery.scoreLegalBalls,
        nextMatchStatus: delivery.nextMatchStatus,
        nextTarget: delivery.nextTarget,
      });

      this.latestSeq = persistedBall.seq;

      if (this.wsHub) {
        this.wsHub.broadcast(this.matchId, persistedBall);
      }

      if (this.commentaryService) {
        this.commentaryService.enqueueForBall(persistedBall);
      }

      if ((delivery.overCompleted || delivery.inningsEnded) && this.options.hooks?.onOverCompleted) {
        await this.options.hooks
          .onOverCompleted({
            matchId: this.matchId,
            cycle: delivery.cycle,
            innings: delivery.innings,
            over: delivery.over,
          })
          .catch((err) => {
            this.needsReconcile = true;
            log.error('onOverCompleted hook failed', { err });
          });
      }

      if (delivery.inningsEnded) {
        if (this.options.hooks?.onInningsEnded) {
          await this.options.hooks
            .onInningsEnded({
              matchId: this.matchId,
              cycle: delivery.cycle,
              innings: delivery.innings,
              lastStartedOver: delivery.over,
            })
            .catch((err) => {
              this.needsReconcile = true;
              log.error('onInningsEnded hook failed', { err });
            });
        }

        if (delivery.innings === 1) {
          this.pendingTransition = 'to_innings_2';
          this.transitionReadyAt = Date.now() + this.inningsBreakMs;
          this.wsHub?.broadcast(this.matchId, {
            type: 'system',
            event: 'innings_end',
            matchId: this.matchId,
            score: persistedBall.scoreAfter,
            lastSeq: persistedBall.seq,
            cycle: delivery.cycle,
            currentInnings: 1,
            status: 'innings_break',
            target: delivery.nextTarget,
            message: `Innings 1 complete: ${delivery.battingTeam} ${delivery.scoreRuns}/${delivery.scoreWickets}. Target ${delivery.nextTarget}.`,
          });
        } else {
          this.pendingTransition = 'to_next_cycle';
          this.transitionReadyAt = Date.now() + this.matchBreakMs;
          const marginMsg =
            delivery.scoreRuns >= (activeState.target ?? Number.MAX_SAFE_INTEGER)
              ? `${delivery.battingTeam} won by ${10 - delivery.scoreWickets} wickets!`
              : delivery.scoreRuns === (activeState.target ?? 0) - 1
                ? 'Match tied!'
                : `${activeState.bowlingSquad.name} won by ${(activeState.target ?? 1) - 1 - delivery.scoreRuns} runs!`;
          this.wsHub?.broadcast(this.matchId, {
            type: 'system',
            event: 'match_end',
            matchId: this.matchId,
            score: persistedBall.scoreAfter,
            lastSeq: persistedBall.seq,
            cycle: delivery.cycle,
            currentInnings: 2,
            status: 'completed',
            target: activeState.target,
            message: marginMsg,
          });
        }
      }

      return persistedBall;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('STALE_SIMULATOR_STATE') ||
        msg.includes('INNINGS_OVER_LIMIT_REACHED') ||
        msg.includes('BOWLER_OVER_LIMIT_REACHED') ||
        msg.includes('DUPLICATE_LEGAL_BALL_STATE') ||
        msg.includes('NO_ELIGIBLE_BOWLER_UNDER_4_OVERS')
      ) {
        log.warn('Simulator state diverged; forcing DB re-sync before next tick', {
          matchId: this.matchId,
          reason: msg,
        });
        this.state = null;
        this.pendingTransition = null;
        return null;
      }
      log.error('Simulator tick failed', { matchId: this.matchId, err });
      return null;
    } finally {
      this.stepping = false;
      this.activeTickPromise = null;
    }
    };

    const promise = run();
    this.activeTickPromise = promise;
    return promise;
  }

  private async applyPendingTransition(): Promise<void> {
    if (this.needsReconcile) {
      await this.runRecoverHook();
    }
    if (this.pendingTransition === 'to_innings_2') {
      const currentMatch = await this.matchRepo.findById(this.matchId);
      if (!currentMatch) return;
      this.state = createInitialInningsState(
        this.matchId,
        currentMatch.cycle,
        2,
        currentMatch.target
      );
      await this.ballRepo.updateMatchTransition(this.matchId, {
        status: 'live',
        cycle: currentMatch.cycle,
        currentInnings: 2,
        target: currentMatch.target,
        scoreRuns: 0,
        scoreWickets: 0,
        scoreLegalBalls: 0,
      });
      this.pendingTransition = null;
      this.wsHub?.broadcast(this.matchId, {
        type: 'system',
        event: 'snapshot',
        matchId: this.matchId,
        score: { runs: 0, wickets: 0, overs: '0.0', legalBalls: 0, runRate: 0 },
        lastSeq: this.latestSeq,
        cycle: currentMatch.cycle,
        currentInnings: 2,
        status: 'live',
        target: currentMatch.target,
        message: `Innings 2 underway! Target: ${currentMatch.target}`,
      });
      return;
    }

    if (this.pendingTransition === 'to_next_cycle') {
      const currentMatch = await this.matchRepo.findById(this.matchId);
      if (!currentMatch) return;
      const nextCycle = currentMatch.cycle + 1;
      this.state = createInitialInningsState(this.matchId, nextCycle, 1, null);
      await this.ballRepo.updateMatchTransition(this.matchId, {
        status: 'live',
        cycle: nextCycle,
        currentInnings: 1,
        target: null,
        scoreRuns: 0,
        scoreWickets: 0,
        scoreLegalBalls: 0,
      });
      this.pendingTransition = null;
      this.wsHub?.broadcast(this.matchId, {
        type: 'system',
        event: 'cycle_start',
        matchId: this.matchId,
        score: { runs: 0, wickets: 0, overs: '0.0', legalBalls: 0, runRate: 0 },
        lastSeq: this.latestSeq,
        cycle: nextCycle,
        currentInnings: 1,
        status: 'live',
        target: null,
        message: `Cycle ${nextCycle} started. Scoreboard reset; sequence continues at ${this.latestSeq}.`,
      });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.pause();
    if (this.activeTickPromise) {
      await this.activeTickPromise.catch(() => {});
    }
    await this.lockRepo.release(this.matchId, this.holderId).catch((err) => {
      log.warn('Failed releasing simulator lock during shutdown', { err });
    });
  }
}
