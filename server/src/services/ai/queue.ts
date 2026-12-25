import { createLogger } from '../../utils/logger.js';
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
  budgetTracker?: QuotaBudgetTracker;
}

export interface QuotaStats {
  enqueued: number;
  completedAi: number;
  fallbackUsed: number;
  droppedStale: number;
  droppedQueueFull: number;
  rateLimitedCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalLatencyMs: number;
  perModelSuccess: Record<string, number>;
  perModelFailure: Record<string, number>;
  perProviderSuccess: Record<string, number>;
  perProviderFailure: Record<string, number>;
}

interface QueuedTask {
  id: string;
  priority?: BallImpactPriority;
  isStale?: () => boolean;
  run: (model: string, providerName: string) => Promise<{
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }>;
  onFallback: (reason: string) => Promise<void>;
}

interface PoolState {
  providerName: string;
  models: string[];
  spreadLoadEvenly: boolean;
  minIntervalMs: number;
  modelCursor: number;
  nextSlotAt: number;
  modelCooldownUntil: Map<string, number>;
  transientStreak: Map<string, number>;
  lastFailureAt: Map<string, number>;
}

const DEFAULT_TRANSIENT_COOLDOWNS_MS = [0, 2_500, 8_000, 20_000];
const RECOVERY_DECAY_MS = 60_000;

export class QuotaAwareAiQueue {
  private readonly pools: PoolState[];
  private readonly concurrency: number;
  private readonly maxQueueLength: number;
  private readonly retryBackoffMs: number;
  private readonly transientCooldownsMs: number[];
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
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalLatencyMs: 0,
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
                  : ['gemma-4-26b-a4b-it', 'gemma-4-31b-it'],
              maxRpm: options.maxRpm ?? 28,
            },
          ];

    this.pools = rawPools
      .filter((p) => p.models.length > 0)
      .map((p) => ({
        providerName: p.providerName,
        models: p.models,
        spreadLoadEvenly: Boolean(p.spreadLoadEvenly),
        minIntervalMs: Math.max(50, Math.ceil(60_000 / Math.max(1, p.maxRpm))),
        modelCursor: 0,
        nextSlotAt: 0,
        modelCooldownUntil: new Map<string, number>(),
        transientStreak: new Map<string, number>(),
        lastFailureAt: new Map<string, number>(),
      }));

    this.concurrency = Math.max(1, options.concurrency);
    this.maxQueueLength = options.maxQueueLength ?? 60;
    this.retryBackoffMs = options.retryBackoffMs ?? 1_500;
    this.transientCooldownsMs = options.transientCooldownsMs ?? DEFAULT_TRANSIENT_COOLDOWNS_MS;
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

  private getEffectiveStreak(pool: PoolState, model: string, now: number): number {
    const streak = pool.transientStreak.get(model) ?? 0;
    if (streak === 0) return 0;
    const failedAt = pool.lastFailureAt.get(model) ?? 0;
    if (now - failedAt > RECOVERY_DECAY_MS) {
      const decayed = Math.floor(streak / 2);
      pool.transientStreak.set(model, decayed);
      return decayed;
    }
    return streak;
  }

  private pickModelFromPool(
    pool: PoolState,
    now: number,
    opts?: { excludeKeys?: Set<string>; preferDifferentFrom?: string; priority?: BallImpactPriority }
  ): string | null {
    const priority = opts?.priority ?? 'normal';
    const eligible: Array<{ model: string; idx: number; streak: number; dailyAttempts: number }> = [];
    for (let i = 0; i < pool.models.length; i++) {
      const idx = (pool.modelCursor + i) % pool.models.length;
      const candidate = pool.models[idx]!;
      if (opts?.excludeKeys?.has(`${pool.providerName}:${candidate}`)) continue;
      if (this.budgetTracker && !this.budgetTracker.canAttempt(pool.providerName, candidate, priority, now)) {
        continue;
      }
      const cooldownUntil = pool.modelCooldownUntil.get(candidate) ?? 0;
      if (cooldownUntil <= now) {
        eligible.push({
          model: candidate,
          idx,
          streak: this.getEffectiveStreak(pool, candidate, now),
          dailyAttempts: this.budgetTracker?.getTodayAttempts(pool.providerName, candidate, now) ?? 0,
        });
      }
    }

    if (eligible.length === 0) return null;

    // Prefer healthiest models; within evenly-spread failover pools also pick lowest daily usage first
    eligible.sort((a, b) =>
      a.streak !== b.streak
        ? a.streak - b.streak
        : pool.spreadLoadEvenly
          ? a.dailyAttempts - b.dailyAttempts
          : 0
    );
    let chosen = eligible[0]!;
    if (opts?.preferDifferentFrom && chosen.model === opts.preferDifferentFrom) {
      const healthyAlt = eligible.find(
        (e) => e.model !== opts.preferDifferentFrom && e.streak <= chosen.streak + 1
      );
      if (healthyAlt) {
        chosen = healthyAlt;
      }
    }
    pool.modelCursor = (chosen.idx + 1) % pool.models.length;
    return chosen.model;
  }

  private pickCandidate(
    now: number,
    opts?: {
      excludeProvider?: string;
      excludeKeys?: Set<string>;
      preferDifferentKey?: string;
      priority?: BallImpactPriority;
    }
  ): { pool: PoolState; model: string } | null {
    for (const pool of this.pools) {
      if (opts?.excludeProvider && pool.providerName === opts.excludeProvider) continue;
      const preferPrefix = `${pool.providerName}:`;
      const preferDifferentFrom =
        opts?.preferDifferentKey?.startsWith(preferPrefix)
          ? opts.preferDifferentKey.slice(preferPrefix.length)
          : undefined;
      const model = this.pickModelFromPool(pool, now, {
        excludeKeys: opts?.excludeKeys,
        preferDifferentFrom,
        priority: opts?.priority,
      });
      if (model) {
        return { pool, model };
      }
    }
    return null;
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

  private async reserveRateSlot(pool: PoolState): Promise<void> {
    const now = Date.now();
    const target = Math.max(now, pool.nextSlotAt);
    pool.nextSlotAt = target + pool.minIntervalMs;
    const waitMs = target - now;
    if (waitMs > 0) {
      await this.sleepCancellable(waitMs);
    }
  }

  private recordFailure(pool: PoolState, model: string, err: unknown): 'rate_limit' | 'transient' | 'other' {
    this.stats.perModelFailure[model] = (this.stats.perModelFailure[model] ?? 0) + 1;
    this.stats.perProviderFailure[pool.providerName] =
      (this.stats.perProviderFailure[pool.providerName] ?? 0) + 1;
    const message = err instanceof Error ? err.message : String(err);
    const now = Date.now();

    if (/404|model_not_found|does not exist/i.test(message)) {
      pool.modelCooldownUntil.set(model, now + 3_600_000);
      return 'other';
    }

    if (/429|quota|rate.?limit|resource_exhausted/i.test(message)) {
      this.stats.rateLimitedCount += 1;
      const isDailyExhausted = /RPD_EXHAUSTED|requests per day|tokens per day|\bper day\b|\bRPD\b/i.test(
        message
      );
      this.budgetTracker?.recordRateLimit(pool.providerName, model, isDailyExhausted, 'commentary', now);
      if (isDailyExhausted) {
        const nextUtcMidnight = Date.UTC(
          new Date(now).getUTCFullYear(),
          new Date(now).getUTCMonth(),
          new Date(now).getUTCDate() + 1,
          0,
          0,
          30
        );
        pool.modelCooldownUntil.set(model, Math.min(nextUtcMidnight, now + 6 * 3_600_000));
      } else {
        pool.modelCooldownUntil.set(model, now + 60_000);
      }
      return 'rate_limit';
    }

    if (/502|503|504|unavailable|deadline_exceeded|timeout|empty response|failed factual validation/i.test(message)) {
      this.budgetTracker?.recordTransientError(pool.providerName, model, 'commentary', now);
      const nextStreak = this.getEffectiveStreak(pool, model, now) + 1;
      pool.transientStreak.set(model, nextStreak);
      pool.lastFailureAt.set(model, now);
      const cooldownIdx = Math.min(this.transientCooldownsMs.length - 1, nextStreak - 1);
      const cooldownMs = this.transientCooldownsMs[cooldownIdx] ?? 0;
      if (cooldownMs > 0) {
        pool.modelCooldownUntil.set(model, now + cooldownMs);
      }
      return 'transient';
    }

    return 'other';
  }

  private recordSuccess(
    pool: PoolState,
    model: string,
    metrics: { inputTokens: number; outputTokens: number; latencyMs: number }
  ): void {
    pool.transientStreak.set(model, 0);
    pool.modelCooldownUntil.delete(model);
    this.budgetTracker?.recordSuccess(pool.providerName, model, 'commentary');
    this.stats.completedAi += 1;
    this.stats.totalInputTokens += metrics.inputTokens;
    this.stats.totalOutputTokens += metrics.outputTokens;
    this.stats.totalLatencyMs += metrics.latencyMs;
    this.stats.perModelSuccess[model] = (this.stats.perModelSuccess[model] ?? 0) + 1;
    this.stats.perProviderSuccess[pool.providerName] =
      (this.stats.perProviderSuccess[pool.providerName] ?? 0) + 1;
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

  private getEarliestCooldownMs(now: number): number | null {
    let earliest: number | null = null;
    for (const pool of this.pools) {
      for (const m of pool.models) {
        const until = pool.modelCooldownUntil.get(m) ?? 0;
        const rem = Math.max(0, until - now);
        if (earliest === null || rem < earliest) {
          earliest = rem;
        }
      }
    }
    return earliest;
  }

  private async executeTask(task: QueuedTask): Promise<void> {
    if (task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale');
      return;
    }

    const priority = task.priority ?? 'normal';
    let candidate = this.pickCandidate(Date.now(), { priority });
    if (!candidate) {
      const waitMs = this.getEarliestCooldownMs(Date.now());
      if (waitMs !== null && waitMs > 0 && waitMs <= 10_000) {
        await this.sleepCancellable(waitMs + 50);
        if (!this.stopped && !task.isStale?.()) {
          candidate = this.pickCandidate(Date.now(), { priority });
        }
      }
    }
    if (!candidate) {
      this.stats.fallbackUsed += 1;
      await task.onFallback('budget_or_cooldown');
      return;
    }

    await this.reserveRateSlot(candidate.pool);
    if (this.stopped || task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale_after_wait');
      return;
    }

    const triedKeys = new Set<string>([`${candidate.pool.providerName}:${candidate.model}`]);
    this.budgetTracker?.recordAttemptStart(candidate.pool.providerName, candidate.model, 'commentary');

    try {
      const metrics = await task.run(candidate.model, candidate.pool.providerName);
      this.recordSuccess(candidate.pool, candidate.model, metrics);
    } catch (err) {
      const failureKind = this.recordFailure(candidate.pool, candidate.model, err);

      if (this.stopped || task.isStale?.()) {
        this.stats.droppedStale += 1;
        this.stats.fallbackUsed += 1;
        await task.onFallback('stale_before_retry');
        return;
      }

      // 1. Prefer immediate cross-provider failover (e.g. Gemini Gemma -> Groq -> Flash) without sleeping on backoff
      let retryCandidate = this.pickCandidate(Date.now(), {
        excludeProvider: candidate.pool.providerName,
        excludeKeys: triedKeys,
        priority,
      });

      // 2. If no healthy alternate provider is eligible for this priority/budget, wait transient backoff and retry
      if (!retryCandidate) {
        if (failureKind === 'transient' && this.retryBackoffMs > 0) {
          const jitter = Math.floor(Math.random() * Math.min(600, this.retryBackoffMs * 0.5));
          await this.sleepCancellable(this.retryBackoffMs + jitter);
        }

        if (this.stopped || task.isStale?.()) {
          this.stats.droppedStale += 1;
          this.stats.fallbackUsed += 1;
          await task.onFallback('stale_before_retry');
          return;
        }

        if (failureKind === 'transient') {
          retryCandidate = this.pickCandidate(Date.now(), {
            preferDifferentKey: `${candidate.pool.providerName}:${candidate.model}`,
            priority,
          });
        } else {
          retryCandidate = this.pickCandidate(Date.now(), { excludeKeys: triedKeys, priority });
        }
        if (
          !retryCandidate &&
          failureKind === 'transient' &&
          (!this.budgetTracker ||
            this.budgetTracker.canAttempt(candidate.pool.providerName, candidate.model, priority))
        ) {
          retryCandidate = candidate;
        }
      }

      if (retryCandidate && !this.stopped && !task.isStale?.()) {
        triedKeys.add(`${retryCandidate.pool.providerName}:${retryCandidate.model}`);
        await this.reserveRateSlot(retryCandidate.pool);
        if (this.stopped || task.isStale?.()) {
          this.stats.droppedStale += 1;
          this.stats.fallbackUsed += 1;
          await task.onFallback('stale_after_retry_wait');
          return;
        }

        this.budgetTracker?.recordAttemptStart(
          retryCandidate.pool.providerName,
          retryCandidate.model,
          'commentary'
        );

        try {
          const retryMetrics = await task.run(
            retryCandidate.model,
            retryCandidate.pool.providerName
          );
          this.recordSuccess(retryCandidate.pool, retryCandidate.model, retryMetrics);
          return;
        } catch (retryErr) {
          this.recordFailure(retryCandidate.pool, retryCandidate.model, retryErr);

          // 3. Last-resort hop to an untried model/provider (e.g. Pool 2 Groq -> Pool 3 Flash) on high-priority balls
          if (this.pools.length > 1 && !this.stopped && !task.isStale?.()) {
            const thirdCandidate = this.pickCandidate(Date.now(), {
              excludeProvider: candidate.pool.providerName,
              excludeKeys: triedKeys,
              priority,
            });
            if (thirdCandidate) {
              await this.reserveRateSlot(thirdCandidate.pool);
              if (!this.stopped && !task.isStale?.()) {
                this.budgetTracker?.recordAttemptStart(
                  thirdCandidate.pool.providerName,
                  thirdCandidate.model,
                  'commentary'
                );
                try {
                  const m3 = await task.run(thirdCandidate.model, thirdCandidate.pool.providerName);
                  this.recordSuccess(thirdCandidate.pool, thirdCandidate.model, m3);
                  return;
                } catch (e3) {
                  this.recordFailure(thirdCandidate.pool, thirdCandidate.model, e3);
                }
              }
            }
          }
        }
      }

      this.stats.fallbackUsed += 1;
      await task.onFallback('ai_error');
    }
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
