import { createLogger } from '../../utils/logger.js';

const log = createLogger('ai:queue');

export interface QuotaQueueOptions {
  models: string[];
  maxRpm: number;
  concurrency: number;
  maxQueueLength?: number;
  retryBackoffMs?: number;
  transientCooldownsMs?: number[];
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
}

interface QueuedTask {
  id: string;
  isStale?: () => boolean;
  run: (model: string) => Promise<{
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }>;
  onFallback: (reason: string) => Promise<void>;
}

const DEFAULT_TRANSIENT_COOLDOWNS_MS = [0, 2_500, 8_000, 20_000];
const RECOVERY_DECAY_MS = 60_000;

export class QuotaAwareAiQueue {
  private readonly models: string[];
  private readonly minIntervalMs: number;
  private readonly concurrency: number;
  private readonly maxQueueLength: number;
  private readonly retryBackoffMs: number;
  private readonly transientCooldownsMs: number[];
  private readonly queue: QueuedTask[] = [];
  private activeWorkers = 0;
  private modelCursor = 0;
  private nextSlotAt = 0;
  private modelCooldownUntil = new Map<string, number>();
  private transientStreak = new Map<string, number>();
  private lastFailureAt = new Map<string, number>();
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
  };

  constructor(options: QuotaQueueOptions) {
    this.models =
      options.models.length > 0 ? options.models : ['gemma-4-26b-a4b-it', 'gemma-4-31b-it'];
    this.minIntervalMs = Math.max(50, Math.ceil(60_000 / Math.max(1, options.maxRpm)));
    this.concurrency = Math.max(1, options.concurrency);
    this.maxQueueLength = options.maxQueueLength ?? 60;
    this.retryBackoffMs = options.retryBackoffMs ?? 1_500;
    this.transientCooldownsMs = options.transientCooldownsMs ?? DEFAULT_TRANSIENT_COOLDOWNS_MS;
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

  private getEffectiveStreak(model: string, now: number): number {
    const streak = this.transientStreak.get(model) ?? 0;
    if (streak === 0) return 0;
    const failedAt = this.lastFailureAt.get(model) ?? 0;
    if (now - failedAt > RECOVERY_DECAY_MS) {
      const decayed = Math.floor(streak / 2);
      this.transientStreak.set(model, decayed);
      return decayed;
    }
    return streak;
  }

  private pickModel(now: number, preferDifferentFrom?: string): string | null {
    const eligible: Array<{ model: string; idx: number; streak: number }> = [];
    for (let i = 0; i < this.models.length; i++) {
      const idx = (this.modelCursor + i) % this.models.length;
      const candidate = this.models[idx]!;
      const cooldownUntil = this.modelCooldownUntil.get(candidate) ?? 0;
      if (cooldownUntil <= now) {
        eligible.push({
          model: candidate,
          idx,
          streak: this.getEffectiveStreak(candidate, now),
        });
      }
    }

    if (eligible.length === 0) return null;

    // Prefer healthiest models (lowest recent transient failure streak), rotating cleanly among ties
    eligible.sort((a, b) => a.streak - b.streak);

    let chosen = eligible[0]!;
    if (preferDifferentFrom && chosen.model === preferDifferentFrom) {
      const healthyAlt = eligible.find(
        (e) => e.model !== preferDifferentFrom && e.streak <= chosen.streak + 1
      );
      if (healthyAlt) {
        chosen = healthyAlt;
      }
    }

    this.modelCursor = (chosen.idx + 1) % this.models.length;
    return chosen.model;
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

  private async reserveRateSlot(): Promise<void> {
    const now = Date.now();
    const target = Math.max(now, this.nextSlotAt);
    this.nextSlotAt = target + this.minIntervalMs;
    const waitMs = target - now;
    if (waitMs > 0) {
      await this.sleepCancellable(waitMs);
    }
  }

  private recordFailure(model: string, err: unknown): 'rate_limit' | 'transient' | 'other' {
    this.stats.perModelFailure[model] = (this.stats.perModelFailure[model] ?? 0) + 1;
    const message = err instanceof Error ? err.message : String(err);
    const now = Date.now();

    if (/429|quota|rate.?limit|resource_exhausted/i.test(message)) {
      this.stats.rateLimitedCount += 1;
      this.modelCooldownUntil.set(model, now + 60_000);
      return 'rate_limit';
    }

    if (/503|504|unavailable|deadline_exceeded|timeout/i.test(message)) {
      const nextStreak = this.getEffectiveStreak(model, now) + 1;
      this.transientStreak.set(model, nextStreak);
      this.lastFailureAt.set(model, now);
      const cooldownIdx = Math.min(this.transientCooldownsMs.length - 1, nextStreak - 1);
      const cooldownMs = this.transientCooldownsMs[cooldownIdx] ?? 0;
      if (cooldownMs > 0) {
        this.modelCooldownUntil.set(model, now + cooldownMs);
      }
      return 'transient';
    }

    return 'other';
  }

  private recordSuccess(
    model: string,
    metrics: { inputTokens: number; outputTokens: number; latencyMs: number }
  ): void {
    this.transientStreak.set(model, 0);
    this.modelCooldownUntil.delete(model);
    this.stats.completedAi += 1;
    this.stats.totalInputTokens += metrics.inputTokens;
    this.stats.totalOutputTokens += metrics.outputTokens;
    this.stats.totalLatencyMs += metrics.latencyMs;
    this.stats.perModelSuccess[model] = (this.stats.perModelSuccess[model] ?? 0) + 1;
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
    for (const m of this.models) {
      const until = this.modelCooldownUntil.get(m) ?? 0;
      const rem = Math.max(0, until - now);
      if (earliest === null || rem < earliest) {
        earliest = rem;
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

    let model = this.pickModel(Date.now());
    if (!model) {
      const waitMs = this.getEarliestCooldownMs(Date.now());
      if (waitMs !== null && waitMs > 0 && waitMs <= 10_000) {
        await this.sleepCancellable(waitMs + 50);
        if (!this.stopped && !task.isStale?.()) {
          model = this.pickModel(Date.now());
        }
      }
    }
    if (!model) {
      this.stats.fallbackUsed += 1;
      await task.onFallback('all_models_cooling_down');
      return;
    }

    await this.reserveRateSlot();
    if (this.stopped || task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale_after_wait');
      return;
    }

    try {
      const metrics = await task.run(model);
      this.recordSuccess(model, metrics);
    } catch (err) {
      const failureKind = this.recordFailure(model, err);

      // For transient 503/504 spikes, wait a jittered backoff before retrying asynchronously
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

      // Pick healthiest available model (fallback immediately to alternate on 429; avoid dead models on transient retry)
      let retryModel = this.pickModel(Date.now(), model);
      if (!retryModel && failureKind === 'transient' && this.models.includes(model)) {
        retryModel = model;
      }

      if (retryModel && !this.stopped && !task.isStale?.()) {
        await this.reserveRateSlot();
        if (this.stopped || task.isStale?.()) {
          this.stats.droppedStale += 1;
          this.stats.fallbackUsed += 1;
          await task.onFallback('stale_after_retry_wait');
          return;
        }
        try {
          const retryMetrics = await task.run(retryModel);
          this.recordSuccess(retryModel, retryMetrics);
          return;
        } catch (retryErr) {
          this.recordFailure(retryModel, retryErr);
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
