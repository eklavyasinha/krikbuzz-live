import { createLogger } from '../../utils/logger.js';

const log = createLogger('ai:queue');

export interface QuotaQueueOptions {
  models: string[];
  maxRpm: number;
  concurrency: number;
  maxQueueLength?: number;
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

export class QuotaAwareAiQueue {
  private readonly models: string[];
  private readonly minIntervalMs: number;
  private readonly concurrency: number;
  private readonly maxQueueLength: number;
  private readonly queue: QueuedTask[] = [];
  private activeWorkers = 0;
  private modelCursor = 0;
  private nextSlotAt = 0;
  private modelCooldownUntil = new Map<string, number>();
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
    this.models = options.models.length > 0 ? options.models : ['gemma-4-31b-it'];
    this.minIntervalMs = Math.max(50, Math.ceil(60_000 / Math.max(1, options.maxRpm)));
    this.concurrency = Math.max(1, options.concurrency);
    this.maxQueueLength = options.maxQueueLength ?? 60;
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

  private pickModel(now: number): string | null {
    for (let i = 0; i < this.models.length; i++) {
      const idx = (this.modelCursor + i) % this.models.length;
      const candidate = this.models[idx]!;
      const cooldownUntil = this.modelCooldownUntil.get(candidate) ?? 0;
      if (cooldownUntil <= now) {
        this.modelCursor = (idx + 1) % this.models.length;
        return candidate;
      }
    }
    return null;
  }

  private async reserveRateSlot(): Promise<void> {
    const now = Date.now();
    const target = Math.max(now, this.nextSlotAt);
    this.nextSlotAt = target + this.minIntervalMs;
    const waitMs = target - now;
    if (waitMs > 0 && !this.stopped) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.slotAbortResolvers.delete(done);
          resolve();
        };
        const timer = setTimeout(done, waitMs);
        this.slotAbortResolvers.add(done);
      });
    }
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

  private async executeTask(task: QueuedTask): Promise<void> {
    if (task.isStale?.()) {
      this.stats.droppedStale += 1;
      this.stats.fallbackUsed += 1;
      await task.onFallback('stale');
      return;
    }

    const model = this.pickModel(Date.now());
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
      this.stats.completedAi += 1;
      this.stats.totalInputTokens += metrics.inputTokens;
      this.stats.totalOutputTokens += metrics.outputTokens;
      this.stats.totalLatencyMs += metrics.latencyMs;
      this.stats.perModelSuccess[model] = (this.stats.perModelSuccess[model] ?? 0) + 1;
    } catch (err) {
      this.stats.perModelFailure[model] = (this.stats.perModelFailure[model] ?? 0) + 1;
      const message = err instanceof Error ? err.message : String(err);
      if (/429|quota|rate.?limit|resource_exhausted/i.test(message)) {
        this.stats.rateLimitedCount += 1;
        this.modelCooldownUntil.set(model, Date.now() + 60_000);
      } else if (/503|504|unavailable|deadline_exceeded/i.test(message)) {
        this.modelCooldownUntil.set(model, Date.now() + 2_000);
      }

      // Single retry on an alternate model if available and not stale
      const retryModel = this.pickModel(Date.now());
      if (retryModel && !task.isStale?.() && !this.stopped) {
        try {
          const retryMetrics = await task.run(retryModel);
          this.stats.completedAi += 1;
          this.stats.totalInputTokens += retryMetrics.inputTokens;
          this.stats.totalOutputTokens += retryMetrics.outputTokens;
          this.stats.totalLatencyMs += retryMetrics.latencyMs;
          this.stats.perModelSuccess[retryModel] =
            (this.stats.perModelSuccess[retryModel] ?? 0) + 1;
          return;
        } catch (retryErr) {
          this.stats.perModelFailure[retryModel] =
            (this.stats.perModelFailure[retryModel] ?? 0) + 1;
          const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          if (/429|quota|rate.?limit|resource_exhausted/i.test(retryMsg)) {
            this.stats.rateLimitedCount += 1;
            this.modelCooldownUntil.set(retryModel, Date.now() + 60_000);
          } else if (/503|504|unavailable|deadline_exceeded/i.test(retryMsg)) {
            this.modelCooldownUntil.set(retryModel, Date.now() + 2_000);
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
