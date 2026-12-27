import { createLogger } from '../../utils/logger.js';
import type { BallImpactPriority, QuotaAttemptRole, QuotaBudgetTracker } from './quotaBudget.js';

const log = createLogger('ai:router');

export type CircuitState = 'healthy' | 'degraded' | 'circuit_open' | 'half_open' | 'exhausted';

export interface OmniRouteModelCandidate {
  providerName: string;
  model: string;
  poolIndex: number;
  spreadLoadEvenly: boolean;
}

export interface OmniRouteModelSnapshot {
  provider: string;
  model: string;
  state: CircuitState;
  recentSuccessRate: number;
  ewmaLatencyMs: number | null;
  consecutiveFailures: number;
  cooldownRemainingMs: number;
  dailyLimit: number | null;
  attempts: number;
  successes: number;
  rateLimits: number;
  remainingDaily: number | null;
  attemptsThisHour: number;
  dailyExhausted: boolean;
  pacingMode: string;
  allowedPriorities: string;
}

interface InternalModelHealth {
  providerName: string;
  model: string;
  poolIndex: number;
  spreadLoadEvenly: boolean;
  consecutiveFailures: number;
  cooldownUntil: number;
  backoffLevel: number;
  lastFailureAt: number;
  probeInFlight: boolean;
  ewmaLatencyMs: number | null;
  recentOutcomes: number[]; // sliding window of 1 (success) / 0 (failure)
}

const DEFAULT_CIRCUIT_BACKOFFS_MS = [10_000, 20_000, 40_000, 60_000, 90_000];
const UNPACED_PRIMARY_BACKOFFS_MS = [3_000, 6_000];
const DEFAULT_TRANSIENT_STEPS_MS = [0, 3_000, 10_000];
const HEALTH_WINDOW_SIZE = 20;

export class OmniRouter {
  private readonly modelsByKey = new Map<string, InternalModelHealth>();
  private readonly orderedCandidates: OmniRouteModelCandidate[];
  private readonly circuitBackoffsMs: number[];
  private readonly hasCustomBackoffs: boolean;
  private readonly unpacedTransientStepsMs?: number[];
  private readonly transientStepsMs: number[];
  private readonly circuitOpenThreshold: number;
  private roundRobinCursor = 0;

  constructor(
    candidates: OmniRouteModelCandidate[],
    private readonly budgetTracker?: QuotaBudgetTracker,
    opts?: {
      circuitOpenThreshold?: number;
      circuitBackoffsMs?: number[];
      transientStepsMs?: number[];
      unpacedTransientStepsMs?: number[];
    }
  ) {
    this.orderedCandidates = [...candidates];
    this.circuitOpenThreshold = opts?.circuitOpenThreshold ?? 3;
    this.hasCustomBackoffs = Boolean(opts?.circuitBackoffsMs);
    this.circuitBackoffsMs = opts?.circuitBackoffsMs ?? DEFAULT_CIRCUIT_BACKOFFS_MS;
    this.transientStepsMs = opts?.transientStepsMs ?? DEFAULT_TRANSIENT_STEPS_MS;
    this.unpacedTransientStepsMs = opts?.unpacedTransientStepsMs;

    for (const c of candidates) {
      this.modelsByKey.set(this.key(c.providerName, c.model), {
        providerName: c.providerName,
        model: c.model,
        poolIndex: c.poolIndex,
        spreadLoadEvenly: c.spreadLoadEvenly,
        consecutiveFailures: 0,
        cooldownUntil: 0,
        backoffLevel: 0,
        lastFailureAt: 0,
        probeInFlight: false,
        ewmaLatencyMs: null,
        recentOutcomes: [],
      });
    }
  }

  private key(providerName: string, model: string): string {
    return `${providerName}:${model}`;
  }

  private getState(health: InternalModelHealth, now: number): CircuitState {
    const budget = this.budgetTracker?.getModelHeadroom(health.providerName, health.model, 'high', now);
    if (budget && (budget.dailyExhausted || (budget.remainingDaily !== null && budget.remainingDaily <= 0))) {
      return 'exhausted';
    }
    if (health.consecutiveFailures >= this.circuitOpenThreshold) {
      if (health.cooldownUntil > now) {
        return 'circuit_open';
      }
      return 'half_open';
    }
    if (health.consecutiveFailures > 0 || health.cooldownUntil > now) {
      return 'degraded';
    }
    return 'healthy';
  }

  private computeSuccessRate(health: InternalModelHealth): number {
    if (health.recentOutcomes.length === 0) return 1;
    // Bayesian smoothing (+2 positive prior) prevents one initial timeout from starving a model
    const sum = health.recentOutcomes.reduce((a, b) => a + b, 0);
    return Number(((sum + 1.5) / (health.recentOutcomes.length + 2)).toFixed(3));
  }

  private scoreCandidate(
    health: InternalModelHealth,
    priority: BallImpactPriority,
    now: number
  ): number {
    const successRate = this.computeSuccessRate(health);
    const headroom = this.budgetTracker?.getModelHeadroom(
      health.providerName,
      health.model,
      priority,
      now
    );
    const dailyFraction = headroom?.remainingDailyFraction ?? 1;
    const latencyPenalty =
      health.ewmaLatencyMs !== null ? Math.min(0.25, health.ewmaLatencyMs / 16_000) : 0.05;

    // Preserve scarce capped pools on top-priority balls, while letting healthy free pools lead when equal
    const poolBase = Math.max(0, 0.35 - health.poolIndex * 0.07);
    const failurePenalty = health.consecutiveFailures * 0.18;
    const spreadBonus = health.spreadLoadEvenly ? dailyFraction * 0.15 : 0;

    return successRate * 1.2 + poolBase + dailyFraction * 0.25 + spreadBonus - latencyPenalty - failurePenalty;
  }

  /**
   * Selects 1-3 healthy models across distinct provider pools for parallel racing.
   * Key moments race up to 3 models; routine balls race 2 only when quota has hourly surplus,
   * dropping to single-call when quota is tight.
   */
  selectRaceCandidates(
    priority: BallImpactPriority,
    now = Date.now(),
    opts?: { excludeKeys?: Set<string>; forceCount?: number }
  ): Array<{ providerName: string; model: string; isHalfOpenProbe: boolean }> {
    const poolEligible: Array<{
      health: InternalModelHealth;
      score: number;
      isHalfOpenProbe: boolean;
      routineTightOnly: boolean;
    }> = [];

    let hasHealthyUnpacedPrimary = false;
    if (this.budgetTracker) {
      for (const cand of this.orderedCandidates) {
        const k = this.key(cand.providerName, cand.model);
        if (opts?.excludeKeys?.has(k)) continue;
        const health = this.modelsByKey.get(k);
        if (!health) continue;
        if (this.getState(health, now) !== 'healthy') continue;
        if (
          this.budgetTracker.isUnpacedModel(cand.providerName, cand.model) &&
          this.budgetTracker.canAttempt(cand.providerName, cand.model, priority, now, 'primary')
        ) {
          hasHealthyUnpacedPrimary = true;
          break;
        }
      }
    }

    for (let i = 0; i < this.orderedCandidates.length; i++) {
      const cand = this.orderedCandidates[(this.roundRobinCursor + i) % this.orderedCandidates.length]!;
      const k = this.key(cand.providerName, cand.model);
      if (opts?.excludeKeys?.has(k)) continue;

      const health = this.modelsByKey.get(k);
      if (!health) continue;

      const state = this.getState(health, now);
      if (state === 'exhausted' || state === 'circuit_open') continue;
      if (state === 'degraded' && health.cooldownUntil > now) continue;

      if (state === 'half_open') {
        if (health.probeInFlight) continue;
      }

      let isBudgetEligible = true;
      let routineTightOnly = false;
      if (this.budgetTracker) {
        const isUnpaced = this.budgetTracker.isUnpacedModel(cand.providerName, cand.model);
        const role: QuotaAttemptRole = isUnpaced
          ? 'primary'
          : hasHealthyUnpacedPrimary
            ? 'corace'
            : 'failover';
        isBudgetEligible = this.budgetTracker.canAttempt(
          cand.providerName,
          cand.model,
          priority,
          now,
          role
        );
        if (!isBudgetEligible) continue;
        if (priority === 'normal') {
          const headroom = this.budgetTracker.getModelHeadroom(
            cand.providerName,
            cand.model,
            priority,
            now
          );
          if (headroom.isTightForRoutine) {
            routineTightOnly = true;
          }
        }
      }

      poolEligible.push({
        health,
        score: this.scoreCandidate(health, priority, now),
        isHalfOpenProbe: state === 'half_open',
        routineTightOnly,
      });
    }

    if (poolEligible.length === 0) return [];

    // Sort highest score first; push half-open probes below already-healthy primaries unless needed
    poolEligible.sort((a, b) => {
      if (a.isHalfOpenProbe !== b.isHalfOpenProbe) {
        return a.isHalfOpenProbe ? 1 : -1;
      }
      if (a.routineTightOnly !== b.routineTightOnly) {
        return a.routineTightOnly ? 1 : -1;
      }
      return b.score - a.score;
    });

    // Routine balls drop to single-call if only Pool 1 or tight-quota candidates remain
    const nonTightSurplusCount = poolEligible.filter((e) => !e.routineTightOnly).length;
    const defaultTarget =
      priority === 'high' ? 3 : nonTightSurplusCount >= 2 ? 2 : 1;
    const targetCount = opts?.forceCount ?? defaultTarget;

    const chosen: Array<{ providerName: string; model: string; isHalfOpenProbe: boolean }> = [];
    const seenProviders = new Set<string>();

    // First pass: at most 1 model per distinct provider pool to diversify against upstream 503s
    for (const item of poolEligible) {
      if (chosen.length >= targetCount) break;
      if (priority === 'normal' && chosen.length >= 1 && item.routineTightOnly) continue;
      if (seenProviders.has(item.health.providerName)) continue;

      seenProviders.add(item.health.providerName);
      if (item.isHalfOpenProbe) {
        item.health.probeInFlight = true;
      }
      chosen.push({
        providerName: item.health.providerName,
        model: item.health.model,
        isHalfOpenProbe: item.isHalfOpenProbe,
      });
    }

    // Second pass (Key Moments only): if fewer than targetCount providers exist, allow second healthy model
    if (priority === 'high' && chosen.length < targetCount) {
      for (const item of poolEligible) {
        if (chosen.length >= targetCount) break;
        const already = chosen.some(
          (c) => c.providerName === item.health.providerName && c.model === item.health.model
        );
        if (already) continue;
        if (item.isHalfOpenProbe) {
          item.health.probeInFlight = true;
        }
        chosen.push({
          providerName: item.health.providerName,
          model: item.health.model,
          isHalfOpenProbe: item.isHalfOpenProbe,
        });
      }
    }

    if (this.orderedCandidates.length > 0) {
      this.roundRobinCursor = (this.roundRobinCursor + 1) % this.orderedCandidates.length;
    }
    return chosen;
  }

  recordSuccess(providerName: string, model: string, latencyMs: number): void {
    const health = this.modelsByKey.get(this.key(providerName, model));
    if (!health) return;

    health.probeInFlight = false;
    health.consecutiveFailures = 0;
    health.backoffLevel = 0;
    health.cooldownUntil = 0;
    health.ewmaLatencyMs =
      health.ewmaLatencyMs === null
        ? latencyMs
        : Math.round(health.ewmaLatencyMs * 0.7 + latencyMs * 0.3);
    health.recentOutcomes.push(1);
    if (health.recentOutcomes.length > HEALTH_WINDOW_SIZE) {
      health.recentOutcomes.shift();
    }
  }

  recordFailure(
    providerName: string,
    model: string,
    err: unknown,
    now = Date.now()
  ): 'rate_limit' | 'transient' | 'other' {
    const health = this.modelsByKey.get(this.key(providerName, model));
    const message = err instanceof Error ? err.message : String(err);

    if (health) {
      health.probeInFlight = false;
      health.lastFailureAt = now;
      health.recentOutcomes.push(0);
      if (health.recentOutcomes.length > HEALTH_WINDOW_SIZE) {
        health.recentOutcomes.shift();
      }
    }

    if (/404|model_not_found|does not exist|no longer available/i.test(message)) {
      if (health) {
        health.consecutiveFailures = this.circuitOpenThreshold;
        health.cooldownUntil = now + 3_600_000;
      }
      return 'other';
    }

    if (/429|quota|rate.?limit|resource_exhausted/i.test(message)) {
      const isDailyExhausted = /RPD_EXHAUSTED|PerDay|requests per day|tokens per day|\bper day\b|\bRPD\b/i.test(
        message
      );
      this.budgetTracker?.recordRateLimit(providerName, model, isDailyExhausted, 'commentary', now);

      const retryMatch = message.match(/RETRY_AFTER_MS=(\d+)/);
      const retryAfterMs = retryMatch ? Number(retryMatch[1]) : 60_000;

      if (health) {
        if (isDailyExhausted) {
          const resetWindow =
            this.budgetTracker?.getResetWindow(providerName, model) ??
            (providerName === 'gemini' || providerName === 'gemini-flash'
              ? 'pst'
              : providerName === 'groq'
                ? 'rolling'
                : 'utc');
          const utcDate = new Date(now);
          const nextUtcMidnight = Date.UTC(
            utcDate.getUTCFullYear(),
            utcDate.getUTCMonth(),
            utcDate.getUTCDate() + 1,
            0,
            1,
            0
          );
          const todayPstReset = Date.UTC(
            utcDate.getUTCFullYear(),
            utcDate.getUTCMonth(),
            utcDate.getUTCDate(),
            8,
            5,
            0
          );
          const nextPstReset =
            now < todayPstReset ? todayPstReset : todayPstReset + 24 * 3_600_000;

          let resetAt: number;
          if (resetWindow === 'rolling') {
            // Groq 100 RPD refills continuously (~1 req every 14m24s); cooldown briefly rather than 14h lockout
            const rollingWaitMs =
              retryMatch && retryAfterMs >= 60_000 && retryAfterMs <= 2_400_000
                ? retryAfterMs + 15_000
                : 20 * 60_000;
            resetAt = now + rollingWaitMs;
          } else {
            const retryTarget =
              retryMatch && retryAfterMs > 60_000
                ? now + retryAfterMs + 30_000
                : resetWindow === 'pst'
                  ? nextPstReset
                  : nextUtcMidnight;
            resetAt = Math.min(retryTarget, now + 14 * 3_600_000);
          }
          this.budgetTracker?.tightenDailyLimitOnExhaustion(providerName, model, now, resetAt);
          health.cooldownUntil = resetAt;
          health.consecutiveFailures = this.circuitOpenThreshold;
        } else {
          health.consecutiveFailures += 1;
          health.cooldownUntil = now + Math.max(15_000, Math.min(180_000, retryAfterMs));
        }
      }
      return 'rate_limit';
    }

    if (/failed factual validation/i.test(message)) {
      // Output phrasing variance on one delivery does not indicate an upstream API outage
      return 'other';
    }

    const isTransient =
      /502|503|504|unavailable|deadline_exceeded|timeout|abort|empty response/i.test(
        message
      );

    if (isTransient) {
      this.budgetTracker?.recordTransientError(providerName, model, 'commentary', now);
      if (health) {
        health.consecutiveFailures += 1;
        if (health.consecutiveFailures >= this.circuitOpenThreshold) {
          const isUnpaced =
            !this.hasCustomBackoffs &&
            Boolean(this.budgetTracker?.isUnpacedModel(providerName, model));
          const backoffTable = isUnpaced ? UNPACED_PRIMARY_BACKOFFS_MS : this.circuitBackoffsMs;
          const backoffIdx = Math.min(backoffTable.length - 1, health.backoffLevel);
          const backoffMs = backoffTable[backoffIdx] ?? (isUnpaced ? 12_000 : 90_000);
          health.backoffLevel = Math.min(backoffTable.length - 1, health.backoffLevel + 1);
          health.cooldownUntil = now + backoffMs;
          log.warn('OmniRoute tripped circuit breaker for failing model', {
            provider: providerName,
            model,
            consecutiveFailures: health.consecutiveFailures,
            cooldownMs: backoffMs,
          });
        } else {
          const isUnpaced =
            Boolean(this.unpacedTransientStepsMs) &&
            Boolean(this.budgetTracker?.isUnpacedModel(providerName, model));
          const stepsTable = isUnpaced ? this.unpacedTransientStepsMs! : this.transientStepsMs;
          const stepIdx = Math.min(stepsTable.length - 1, health.consecutiveFailures - 1);
          const stepMs = stepsTable[stepIdx] ?? 0;
          if (stepMs > 0) {
            health.cooldownUntil = now + stepMs;
          }
        }
      }
      return 'transient';
    }

    if (health) {
      health.consecutiveFailures += 1;
      if (health.consecutiveFailures >= this.circuitOpenThreshold) {
        health.cooldownUntil = now + (this.circuitBackoffsMs[0] ?? 15_000);
      }
    }
    return 'other';
  }

  releaseProbeIfUnfinished(providerName: string, model: string): void {
    const health = this.modelsByKey.get(this.key(providerName, model));
    if (health) {
      health.probeInFlight = false;
    }
  }

  getSnapshot(now = Date.now()): {
    usageDate: string;
    models: OmniRouteModelSnapshot[];
  } {
    const budgetSnapshot = this.budgetTracker?.getSnapshot(now);
    const budgetMap = new Map(
      (budgetSnapshot?.models ?? []).map((m) => [this.key(m.provider, m.model), m])
    );

    const models: OmniRouteModelSnapshot[] = this.orderedCandidates.map((cand) => {
      const k = this.key(cand.providerName, cand.model);
      const health = this.modelsByKey.get(k)!;
      const budget = budgetMap.get(k);
      const headroom = this.budgetTracker?.getModelHeadroom(cand.providerName, cand.model, 'high', now);
      const state = this.getState(health, now);
      const remainingDaily = headroom
        ? headroom.remainingDaily
        : budget && budget.dailyLimit !== null
          ? budget.dailyExhausted
            ? 0
            : Math.max(0, budget.dailyLimit - budget.attempts)
          : null;

      return {
        provider: cand.providerName,
        model: cand.model,
        state,
        recentSuccessRate: this.computeSuccessRate(health),
        ewmaLatencyMs: health.ewmaLatencyMs,
        consecutiveFailures: health.consecutiveFailures,
        cooldownRemainingMs: Math.max(0, health.cooldownUntil - now),
        dailyLimit: budget?.dailyLimit ?? null,
        attempts: budget?.attempts ?? 0,
        successes: budget?.successes ?? 0,
        rateLimits: budget?.rateLimits ?? 0,
        remainingDaily,
        attemptsThisHour: budget?.attemptsThisHour ?? 0,
        dailyExhausted: headroom ? headroom.dailyExhausted : (budget?.dailyExhausted ?? false),
        pacingMode: budget?.pacingMode ?? 'unpaced',
        allowedPriorities: budget?.allowedPriorities ?? 'all',
      };
    });

    return {
      usageDate: budgetSnapshot?.usageDate ?? new Date(now).toISOString().slice(0, 10),
      models,
    };
  }
}
