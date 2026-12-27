import { createLogger } from '../../utils/logger.js';
import { OmniRouter, type OmniRouteModelCandidate } from './omniRouter.js';
import type { BallImpactPriority, QuotaBudgetTracker } from './quotaBudget.js';

const log = createLogger('ai:queue');

export interface ProviderPoolConfig {
  providerName: string;
  models: string[];
  maxRpm: number;
  spreadLoadEvenly?: boolean;
}

export interface QuotaQueueOptions {
  models?: string[];
  maxRpm?: number;
  providerPools?: ProviderPoolConfig[];
  concurrency: number;
  maxQueueLength?: number;
  retryBackoffMs?: number;
  transientCooldownsMs?: number[];
  unpacedTransientStepsMs?: number[];
  budgetTracker?: QuotaBudgetTracker;
  circuitOpenThreshold?: number;
  circuitBackoffsMs?: number[];
}

export interface QueuedTaskRunResult {
  payload?: unknown;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  externalRemainingDaily?: number;
}

export interface QuotaStats {
  enqueued: number;
  completedAi: number;
  fallbackUsed: number;
  droppedStale: number;
  droppedQueueFull: number;
  rateLimitedCount: number;
  racedBalls: number;
  parallelCallsDispatched: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalLatencyMs: number;
  totalWallLatencyMs: number;
  perModelSuccess: Record<string, number>;
  perModelFailure: Record<string, number>;
  perProviderSuccess: Record<string, number>;
  perProviderFailure: Record<string, number>;
}

export interface QueuedTask {
  id: string;
  priority?: BallImpactPriority;
  isStale?: () => boolean;
  run: (model: string, providerName: string, signal: AbortSignal) => Promise<QueuedTaskRunResult>;
  onWin?: (winner: { model: string; providerName: string; result: QueuedTaskRunResult }) => Promise<void>;
  onFallback: (reason: string) => Promise<void>;
}

interface PoolRateState {
  providerName: string;
  minIntervalMs: number;
  nextSlotAt: number;
}

export class QuotaAwareAiQueue {
  readonly router: OmniRouter;
  private readonly poolsByName = new Map<string, PoolRateState>();
  private readonly concurrency: number;
  private readonly maxQueueLength: number;
  private readonly retryBackoffMs: number;
  private readonly budgetTracker?: QuotaBudgetTracker;
  private readonly queue: QueuedTask[] = [];
  private activeWorkers = 0;
  private stopped = false;
  private slotAbortResolvers = new Set<() => void>();

  readonly stats: QuotaStats = {
    enqueued: 0,
    completedAi: 0,
    fallbackUsed: 0,
    droppedStale: 0,
    droppedQueueFull: 0,
    rateLimitedCount: 0,
    racedBalls: 0,
    parallelCallsDispatched: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalLatencyMs: 0,
    totalWallLatencyMs: 0,
    perModelSuccess: {},
    perModelFailure: {},
    perProviderSuccess: {},
    perProviderFailure: {},
  };

  constructor(options: QuotaQueueOptions) {
    const rawPools: ProviderPoolConfig[] =
      options.providerPools && options.providerPools.length > 0
        ? options.providerPools
        : [
            {
              providerName: 'default',
              models:
                options.models && options.models.length > 0
                  ? options.models
                  : ['gemma-4-26b-a4b-it'],
              maxRpm: options.maxRpm ?? 28,
            },
          ];

    const candidates: OmniRouteModelCandidate[] = [];
    rawPools
      .filter((p) => p.models.length > 0)
      .forEach((p, poolIndex) => {
        this.poolsByName.set(p.providerName, {
          providerName: p.providerName,
          minIntervalMs: Math.max(50, Math.ceil(60_000 / Math.max(1, p.maxRpm))),
          nextSlotAt: 0,
        });
        for (const model of p.models) {
          candidates.push({
            providerName: p.providerName,
            model,
            poolIndex,
            spreadLoadEvenly: Boolean(p.spreadLoadEvenly),
          });
        }
      });

    this.router = new OmniRouter(candidates, options.budgetTracker, {
      circuitOpenThreshold: options.circuitOpenThreshold,
      circuitBackoffsMs: options.circuitBackoffsMs,
      transientStepsMs: options.transientCooldownsMs,
      unpacedTransientStepsMs: options.unpacedTransientStepsMs,
    });

    this.concurrency = Math.max(1, options.concurrency);
    this.maxQueueLength = options.maxQueueLength ?? 60;
    this.retryBackoffMs = options.retryBackoffMs ?? 1_200;
    this.budgetTracker = options.budgetTracker;
  }

  enqueue(task: QueuedTask): void {
    if (this.stopped) return;
    this.stats.enqueued += 1;

    if (this.queue.length >= this.maxQueueLength) {
      const oldest = this.queue.shift();
      if (oldest) {
        this.stats.droppedQueueFull += 1;
        this.stats.fallbackUsed += 1;
        void oldest.onFallback('queue_full').catch((err) => {
          log.warn('Queue overflow fallback failed', { taskId: oldest.id, err });
        });
      }
    }

    this.queue.push(task);
    this.pump();
  }

  private async sleepCancellable(ms: number): Promise<void> {
    if (ms <= 0 || this.stopped) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.slotAbortResolvers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.slotAbortResolvers.add(done);
    });
  }

  private peekSlotWaitMs(providerName: string, now = Date.now()): number {
    const pool = this.poolsByName.get(providerName);
    if (!pool) return 0;
    return Math.max(0, pool.nextSlotAt - now);
  }

  private tryReserveSlotWithin(providerName: string, maxWaitMs: number): { reserved: boolean; waitMs: number } {
    const pool = this.poolsByName.get(providerName);
    if (!pool) return { reserved: true, waitMs: 0 };
    const now = Date.now();
    const waitMs = Math.max(0, pool.nextSlotAt - now);
    if (waitMs > maxWaitMs) {
      return { reserved: false, waitMs };
    }
    const target = Math.max(now, pool.nextSlotAt);
    pool.nextSlotAt = target + pool.minIntervalMs;
    return { reserved: true, waitMs };
  }

  private recordAttemptFailure(providerName: string, model: string, err: unknown): 'rate_limit' | 'transient' | 'other' {
    this.stats.perModelFailure[model] = (this.stats.perModelFailure[model] ?? 0) + 1;
    this.stats.perProviderFailure[providerName] =
      (this.stats.perProviderFailure[providerName] ?? 0) + 1;
    const kind = this.router.recordFailure(providerName, model, err);
    if (kind === 'rate_limit') {
      this.stats.rateLimitedCount += 1;
    }
    return kind;
  }

  private recordAttemptSuccess(
    providerName: string,
    model: string,
    result: QueuedTaskRunResult,
    wallElapsedMs: number
  ): void {
    this.router.recordSuccess(providerName, model, result.latencyMs);
    this.budgetTracker?.recordSuccess(providerName, model, 'commentary');
    if (result.externalRemainingDaily !== undefined) {
      this.budgetTracker?.syncExternalRemaining(providerName, model, result.externalRemainingDaily);
    }
    this.stats.completedAi += 1;
    this.stats.totalInputTokens += result.inputTokens;
    this.stats.totalOutputTokens += result.outputTokens;
    this.stats.totalLatencyMs += result.latencyMs;
    this.stats.totalWallLatencyMs += wallElapsedMs;
    this.stats.perModelSuccess[model] = (this.stats.perModelSuccess[model] ?? 0) + 1;
    this.stats.perProviderSuccess[providerName] =
      (this.stats.perProviderSuccess[providerName] ?? 0) + 1;
  }

  private pump(): void {
    while (!this.stopped && this.activeWorkers < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeWorkers += 1;
      void this.executeTask(task).finally(() => {
        this.activeWorkers -= 1;
        this.pump();
      });
    }
  }

  /**
   * Fires 1-3 healthy racers in parallel, resolving immediately with the first valid success
   * and aborting/ignoring all slower sibling attempts without duplicate DB writes.
   */
  private async raceCandidates(
    task: QueuedTask,
    candidates: Array<{ providerName: string; model: string; isHalfOpenProbe: boolean }>,
    wallStartedAt: number
  ): Promise<{ won: true } | { won: false; hadTransient: boolean }> {
    if (candidates.length === 0) {
      return { won: false, hadTransient: false };
    }

    if (candidates.length > 1) {
      this.stats.racedBalls += 1;
    }

    const controllers = candidates.map(() => new AbortController());
    let winnerClaimed = false;
    let hadTransient = false;

    const releaseAllProbesExcept = (winnerIdx?: number) => {
      candidates.forEach((c, idx) => {
        if (idx !== winnerIdx && c.isHalfOpenProbe) {
          this.router.releaseProbeIfUnfinished(c.providerName, c.model);
        }
      });
    };

    const runOne = async (idx: number) => {
      const cand = candidates[idx]!;
      const controller = controllers[idx]!;
      const maxSlotWaitMs = task.priority === 'high' ? 4_500 : 2_000;
      const slot = this.tryReserveSlotWithin(cand.providerName, maxSlotWaitMs);
      if (!slot.reserved) {
        if (cand.isHalfOpenProbe) {
          this.router.releaseProbeIfUnfinished(cand.providerName, cand.model);
        }
        throw new Error('RPM slot busy');
      }
      if (slot.waitMs > 0) {
        await this.sleepCancellable(slot.waitMs);
      }
      if (this.stopped || winnerClaimed || controller.signal.aborted || task.isStale?.()) {
        if (cand.isHalfOpenProbe) {
          this.router.releaseProbeIfUnfinished(cand.providerName, cand.model);
        }
        throw new Error('Cancelled before dispatch');
      }

      this.stats.parallelCallsDispatched += 1;
      this.budgetTracker?.recordAttemptStart(cand.providerName, cand.model, 'commentary');

      try {
        const result = await task.run(cand.model, cand.providerName, controller.signal);
        return { idx, cand, result };
      } catch (err) {
        // Never penalize a healthy model merely aborted after another racer won first
        const cancelledByRaceWin = winnerClaimed || controller.signal.aborted;
        if (!cancelledByRaceWin) {
          const kind = this.recordAttemptFailure(cand.providerName, cand.model, err);
          if (kind === 'transient') hadTransient = true;
        } else if (cand.isHalfOpenProbe) {
          this.router.releaseProbeIfUnfinished(cand.providerName, cand.model);
        }
        throw err;
      }
    };

    try {
      const racePromise = new Promise<{
        idx: number;
        cand: { providerName: string; model: string; isHalfOpenProbe: boolean };
        result: QueuedTaskRunResult;
      }>((resolve, reject) => {
        let failures = 0;
        candidates.forEach((_, idx) => {
          void runOne(idx).then(
            (winner) => {
              if (winnerClaimed) return;
              winnerClaimed = true;
              controllers.forEach((ctrl, otherIdx) => {
                if (otherIdx !== winner.idx) ctrl.abort();
              });
              releaseAllProbesExcept(winner.idx);
              resolve(winner);
            },
            (err) => {
              failures += 1;
              if (!winnerClaimed && failures >= candidates.length) {
                reject(err);
              }
            }
          );
        });
      });

      const winner = await racePromise;
      const wallElapsed = Date.now() - wallStartedAt;
      this.recordAttemptSuccess(winner.cand.providerName, winner.cand.model, winner.result, wallElapsed);
      if (task.onWin) {
        await task.onWin({
          model: winner.cand.model,
          providerName: winner.cand.providerName,
          result: winner.result,
        });
      }
      return { won: true };
    } catch {
      releaseAllProbesExcept();
      return { won: false, hadTransient };
    }
  }

  private async executeTask(task: QueuedTask): Promise<void> {
    if (task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale');
      return;
    }

    const wallStarted = Date.now();
    const priority = task.priority ?? 'normal';
    const initialCandidates = this.router.selectRaceCandidates(priority, Date.now());

    // Filter out candidates whose RPM bucket wait is bloated (>3s) if we already have an immediate racer
    const immediateReady = initialCandidates.filter((c) => this.peekSlotWaitMs(c.providerName) <= 3_000);
    const poolChoices = immediateReady.length > 0 ? immediateReady : initialCandidates.slice(0, 1);

    // When quota budgeting is active, preserve scarce Flash/Groq/OpenRouter pools:
    // 1) Try free unpaced Gemma solo first before spending any scarce capped quota;
    // 2) Run one scarce model at a time on Key Moments (sequentially hopping only if it fails) so
    //    parallel losers never waste daily RPD headroom on aborted sibling requests.
    const chosenRacers = (() => {
      if (!this.budgetTracker || poolChoices.length <= 1) return poolChoices;
      const unpacedFirst = poolChoices.find((c) =>
        this.budgetTracker!.isUnpacedModel(c.providerName, c.model)
      );
      return [unpacedFirst ?? poolChoices[0]!];
    })();

    if (chosenRacers.length === 0) {
      this.stats.fallbackUsed += 1;
      await task.onFallback('budget_or_circuit_open');
      return;
    }

    const triedKeys = new Set(chosenRacers.map((c) => `${c.providerName}:${c.model}`));
    const firstRace = await this.raceCandidates(task, chosenRacers, wallStarted);
    if (firstRace.won) {
      return;
    }

    if (this.stopped || task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale_after_race');
      return;
    }

    // Key moments get sequential backup hops on untried scarce pools (one at a time when budgeted);
    // routine balls drop fast to fallback unless a single transient retry fits.
    const maxExtraHops = this.budgetTracker && priority === 'high' ? 2 : 1;
    let lastHadTransient = firstRace.hadTransient;
    for (let hop = 0; hop < maxExtraHops; hop++) {
      const backup = this.router.selectRaceCandidates(priority, Date.now(), {
        excludeKeys: triedKeys,
        forceCount: 1,
      });
      if (backup.length === 0) break;
      if (priority !== 'high' && !lastHadTransient) break;

      const cand = backup[0]!;
      triedKeys.add(`${cand.providerName}:${cand.model}`);

      if (
        lastHadTransient &&
        this.retryBackoffMs > 0 &&
        this.peekSlotWaitMs(cand.providerName) === 0 &&
        !(this.budgetTracker && this.budgetTracker.isUnpacedModel(cand.providerName, cand.model) === false && hop === 0)
      ) {
        const jitter = Math.floor(Math.random() * Math.min(400, this.retryBackoffMs * 0.4));
        await this.sleepCancellable(Math.min(700, this.retryBackoffMs) + jitter);
      }
      if (this.stopped || task.isStale?.()) {
        this.stats.droppedStale += 1;
        this.stats.fallbackUsed += 1;
        await task.onFallback('stale_after_race');
        return;
      }

      const nextTry = await this.raceCandidates(task, backup, wallStarted);
      if (nextTry.won) {
        return;
      }
      lastHadTransient = nextTry.hadTransient;
    }

    this.stats.fallbackUsed += 1;
    await task.onFallback('ai_error');
  }

  async waitForIdle(maxWaitMs = 30_000): Promise<void> {
    const deadline = Date.now() + maxWaitMs;
    while ((this.activeWorkers > 0 || this.queue.length > 0) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async drainAndStop(maxWaitMs = 5000): Promise<void> {
    this.stopped = true;
    for (const wake of Array.from(this.slotAbortResolvers)) {
      wake();
    }
    const deadline = Date.now() + maxWaitMs;
    while (this.activeWorkers > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    while (this.queue.length > 0) {
      const pending = this.queue.shift()!;
      this.stats.fallbackUsed += 1;
      await pending.onFallback('shutdown').catch((err) => {
        log.warn('Shutdown fallback failed', { taskId: pending.id, err });
      });
    }
  }
}
