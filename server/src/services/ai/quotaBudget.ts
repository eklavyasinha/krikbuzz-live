import type { QuotaRepository } from '../../repositories/quotaRepo.js';
import type { BallEvent } from '../../types/match.js';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ai:budget');

export type BallImpactPriority = 'high' | 'normal';
export type QuotaAttemptRole = 'primary' | 'corace' | 'failover';

export interface ModelQuotaSpec {
  provider: string;
  model: string;
  dailyLimit: number;
  pacingMode: 'unpaced' | 'utc_day_cumulative' | 'ist_weighted' | 'pst_ist_weighted';
  resetWindow?: 'utc' | 'pst' | 'rolling';
  keepShrinkProtected?: boolean;
  disableFailoverBurst?: boolean;
  preSubmitReserveFraction?: number;
  postSubmitReserveFraction?: number;
  hourlyCap?: number;
  minDailyBuffer?: number;
  allowedPriorities: 'all' | 'high_only';
  allowRoutineSurplus?: boolean;
  sharedProviderDailyCap?: number;
  sharedProviderHourlyCap?: number;
}

export interface ModelHeadroomInfo {
  dailyExhausted: boolean;
  remainingDaily: number | null;
  remainingDailyFraction: number;
  isTightForRoutine: boolean;
}

interface RuntimeCounters {
  attempts: number;
  successes: number;
  rateLimits: number;
  transientErrors: number;
  hourKey: string;
  attemptsThisHour: number;
  dailyExhausted: boolean;
  exhaustedUntilMs?: number;
}

export function getUtcDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function getPstDateKey(nowMs = Date.now()): string {
  return `pst-${new Date(nowMs - 8 * 3_600_000).toISOString().slice(0, 10)}`;
}

export function getUtcHourKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 13);
}

/**
 * Weights daily AI pacing toward IST evaluator/waking hours (08:00-23:00 IST = 02:30-17:30 UTC):
 * - 00:00-02:30 UTC (05:30-08:00 IST): 5% cumulative allowance (preserves 95% for waking hours)
 * - 02:30-17:30 UTC (08:00-23:00 IST): 5% -> 95% (90% of daily capacity concentrated in active IST hours)
 * - 17:30-24:00 UTC (23:00-05:30 IST): 95% -> 100% (5% overnight trickle)
 */
export function computeIstWeightedDayFraction(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const minutesElapsed = d.getUTCHours() * 60 + d.getUTCMinutes() + 1;
  if (minutesElapsed <= 150) {
    return (0.05 * minutesElapsed) / 150;
  }
  if (minutesElapsed <= 1050) {
    return 0.05 + (0.9 * (minutesElapsed - 150)) / 900;
  }
  return Math.min(1, 0.95 + (0.05 * (minutesElapsed - 1050)) / 390);
}

/**
 * Pacing curve aligned to Google's Pacific-midnight reset (08:00 UTC = 13:30 IST -> next 08:00 UTC):
 * - 08:00-14:30 UTC (13:30-20:00 IST, 6.5h): 0% -> 28% (~18/hr on 400 cap)
 * - 14:30-16:30 UTC (20:00-22:00 IST, 2.0h submission peak): 28% -> 78% (~100/hr on 400 cap)
 * - 16:30-19:00 UTC (22:00-00:30 IST, 2.5h walkthrough reserve): 78% -> 94%
 * - 19:00-08:00 UTC (00:30-13:30 IST overnight/morning trickle): 94% -> 100%
 */
export function computePstIstEveningFraction(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes() + 1;
  const pstMinutes = utcMinutes >= 480 ? utcMinutes - 480 : utcMinutes + 960;
  if (pstMinutes <= 390) {
    return (0.28 * pstMinutes) / 390;
  }
  if (pstMinutes <= 510) {
    return 0.28 + (0.5 * (pstMinutes - 390)) / 120;
  }
  if (pstMinutes <= 660) {
    return 0.78 + (0.16 * (pstMinutes - 510)) / 150;
  }
  return Math.min(1, 0.94 + (0.06 * (pstMinutes - 660)) / 780);
}

/**
 * Classifies deliveries that warrant prioritized scarce AI failover budget:
 * wickets, boundaries (4/6), team 50-run milestones, over-end deliveries, innings openers, and 2nd-innings death overs.
 */
export function classifyBallPriority(ball: BallEvent): BallImpactPriority {
  if (ball.wicket.isWicket) return 'high';
  if (ball.runsOffBat === 4 || ball.runsOffBat === 6) return 'high';
  if (
    ball.totalRuns > 0 &&
    Math.floor((ball.scoreAfter.runs - ball.totalRuns) / 50) <
      Math.floor(ball.scoreAfter.runs / 50)
  ) {
    return 'high';
  }
  if (ball.legalBall && ball.ballInOver === 6) return 'high';
  if (ball.legalBall && ball.over === 1 && ball.ballInOver === 1) return 'high';
  if (ball.innings === 2 && ball.over >= 19) return 'high';
  return 'normal';
}

export class QuotaBudgetTracker {
  private readonly specsByKey = new Map<string, ModelQuotaSpec>();
  private readonly configuredDailyLimits = new Map<string, number>();
  private readonly counters = new Map<string, RuntimeCounters>();
  private readonly periodKeysBySpec = new Map<string, string>();
  private currentUtcDate = getUtcDateKey();

  constructor(
    specs: ModelQuotaSpec[],
    private readonly quotaRepo?: QuotaRepository | null
  ) {
    for (const spec of specs) {
      const k = `${spec.provider}:${spec.model}`;
      this.specsByKey.set(k, { ...spec });
      this.configuredDailyLimits.set(k, spec.dailyLimit);
      this.periodKeysBySpec.set(k, this.getPeriodKeyForSpec(spec));
    }
  }

  private key(provider: string, model: string): string {
    return `${provider}:${model}`;
  }

  private getPeriodKeyForSpec(spec?: ModelQuotaSpec, nowMs = Date.now()): string {
    return spec?.resetWindow === 'pst' ? getPstDateKey(nowMs) : getUtcDateKey(nowMs);
  }

  private isPacedSpec(spec: ModelQuotaSpec): boolean {
    return spec.pacingMode !== 'unpaced';
  }

  getResetWindow(provider: string, model: string): 'utc' | 'pst' | 'rolling' {
    return this.specsByKey.get(this.key(provider, model))?.resetWindow ?? 'utc';
  }

  private rollDateIfNeeded(nowMs = Date.now()): void {
    const todayUtc = getUtcDateKey(nowMs);
    if (todayUtc !== this.currentUtcDate) {
      this.currentUtcDate = todayUtc;
    }

    for (const [k, spec] of this.specsByKey.entries()) {
      const expectedPeriod = this.getPeriodKeyForSpec(spec, nowMs);
      if (this.periodKeysBySpec.get(k) !== expectedPeriod) {
        this.periodKeysBySpec.set(k, expectedPeriod);
        this.counters.delete(k);
        const base = this.configuredDailyLimits.get(k);
        if (base !== undefined) {
          spec.dailyLimit = base;
        }
      }
    }

    for (const [k, c] of this.counters.entries()) {
      if (this.specsByKey.has(k)) continue;
      if (c.hourKey.slice(0, 10) !== todayUtc) {
        this.counters.delete(k);
      }
    }
  }

  private refreshExhaustionExpiry(c: RuntimeCounters, nowMs: number, modelKey?: string): void {
    if (c.dailyExhausted && c.exhaustedUntilMs !== undefined && nowMs >= c.exhaustedUntilMs) {
      c.dailyExhausted = false;
      c.exhaustedUntilMs = undefined;
      if (modelKey) {
        const spec = this.specsByKey.get(modelKey);
        const base = this.configuredDailyLimits.get(modelKey);
        if (spec && base !== undefined) {
          // Restore configured daily cap cleanly once upstream reset/rolling window clears
          spec.dailyLimit = base;
        }
      }
    }
  }

  private getProviderAggregateUsage(provider: string, nowMs = Date.now()): {
    attempts: number;
    attemptsThisHour: number;
    anyDailyExhausted: boolean;
  } {
    this.rollDateIfNeeded(nowMs);
    const hourKey = getUtcHourKey(nowMs);
    let attempts = 0;
    let attemptsThisHour = 0;
    let anyDailyExhausted = false;
    for (const [k, c] of this.counters.entries()) {
      if (!k.startsWith(`${provider}:`)) continue;
      this.refreshExhaustionExpiry(c, nowMs, k);
      attempts += c.attempts;
      if (c.hourKey === hourKey) {
        attemptsThisHour += c.attemptsThisHour;
      }
      if (c.dailyExhausted) {
        anyDailyExhausted = true;
      }
    }
    return { attempts, attemptsThisHour, anyDailyExhausted };
  }

  setSharedProviderDailyCap(provider: string, dailyCap: number, usedToday = 0, nowMs = Date.now()): void {
    if (!Number.isFinite(dailyCap) || dailyCap < 0) return;
    const hourCap = Math.max(2, Math.ceil(dailyCap / 16));
    for (const spec of this.specsByKey.values()) {
      if (spec.provider !== provider) continue;
      spec.sharedProviderDailyCap = dailyCap;
      spec.sharedProviderHourlyCap = hourCap;
      spec.dailyLimit = dailyCap;
      spec.hourlyCap = hourCap;
      this.configuredDailyLimits.set(this.key(spec.provider, spec.model), dailyCap);
    }
    if (usedToday > 0) {
      const agg = this.getProviderAggregateUsage(provider, nowMs);
      if (agg.attempts < usedToday) {
        // Record remaining offset against the first model in this pool so cumulative budget respects account usage
        const firstSpec = [...this.specsByKey.values()].find((s) => s.provider === provider);
        if (firstSpec) {
          const c = this.getOrCreateCounter(provider, firstSpec.model, nowMs);
          c.attempts += usedToday - agg.attempts;
          if (usedToday >= dailyCap) {
            c.dailyExhausted = true;
          }
        }
      }
    }
  }

  private getOrCreateCounter(provider: string, model: string, nowMs = Date.now()): RuntimeCounters {
    this.rollDateIfNeeded(nowMs);
    const k = this.key(provider, model);
    const hourKey = getUtcHourKey(nowMs);
    let c = this.counters.get(k);
    if (!c) {
      c = {
        attempts: 0,
        successes: 0,
        rateLimits: 0,
        transientErrors: 0,
        hourKey,
        attemptsThisHour: 0,
        dailyExhausted: false,
      };
      this.counters.set(k, c);
    } else if (c.hourKey !== hourKey) {
      c.hourKey = hourKey;
      c.attemptsThisHour = 0;
    }
    this.refreshExhaustionExpiry(c, nowMs, k);
    return c;
  }

  async hydrateFromDb(nowMs = Date.now()): Promise<void> {
    if (!this.quotaRepo) return;
    const todayUtc = getUtcDateKey(nowMs);
    const todayPst = getPstDateKey(nowMs);
    this.currentUtcDate = todayUtc;
    try {
      const [utcRows, pstRows] = await Promise.all([
        this.quotaRepo.getUsageForDate(todayUtc),
        this.quotaRepo.getUsageForDate(todayPst),
      ]);
      const hourKey = getUtcHourKey(nowMs);
      const utcByModelKey = new Map<string, number>();

      for (const r of utcRows) {
        if (r.purpose !== 'commentary') continue;
        const k = this.key(r.provider, r.model);
        utcByModelKey.set(k, r.attempts);
        const spec = this.specsByKey.get(k);
        if (spec?.resetWindow === 'pst') continue;
        this.periodKeysBySpec.set(k, todayUtc);
        this.counters.set(k, {
          attempts: r.attempts,
          successes: r.successes,
          rateLimits: r.rateLimits,
          transientErrors: r.transientErrors,
          hourKey,
          attemptsThisHour: 0,
          dailyExhausted: false,
        });
      }

      for (const r of pstRows) {
        if (r.purpose !== 'commentary') continue;
        const k = this.key(r.provider, r.model);
        const spec = this.specsByKey.get(k);
        if (spec?.resetWindow !== 'pst') continue;
        this.periodKeysBySpec.set(k, todayPst);
        this.counters.set(k, {
          attempts: r.attempts,
          successes: r.successes,
          rateLimits: r.rateLimits,
          transientErrors: r.transientErrors,
          hourKey,
          attemptsThisHour: 0,
          dailyExhausted: false,
        });
      }

      // Transition safeguard: if gemini-3-flash-preview has no pst-2026-12-27 row yet on 2026-12-27,
      // preserve its conservative remaining estimate (6 out of 16) while letting 3.5-flash-lite reset cleanly.
      const previewKey = 'gemini-flash:gemini-3-flash-preview';
      if (todayUtc === '2026-12-27' && todayPst === 'pst-2026-12-27' && !this.counters.has(previewKey)) {
        const prevUtcAttempts = utcByModelKey.get(previewKey) ?? 0;
        const spec = this.specsByKey.get(previewKey);
        if (spec && prevUtcAttempts > 0) {
          this.periodKeysBySpec.set(previewKey, todayPst);
          this.counters.set(previewKey, {
            attempts: Math.min(Math.max(0, spec.dailyLimit - 6), prevUtcAttempts),
            successes: 0,
            rateLimits: 0,
            transientErrors: 0,
            hourKey,
            attemptsThisHour: 0,
            dailyExhausted: false,
          });
        }
      }

      log.info('Hydrated AI daily quota usage from database', {
        usageDate: todayUtc,
        pstUsageDate: todayPst,
        trackedModels: utcRows.length + pstRows.length,
      });
    } catch (err) {
      log.warn('Failed to hydrate AI daily quota usage; starting with fresh in-memory counters', {
        err,
      });
    }
  }

  getTodayAttempts(provider: string, model: string, nowMs = Date.now()): number {
    return this.getOrCreateCounter(provider, model, nowMs).attempts;
  }

  getModelHeadroom(
    provider: string,
    model: string,
    priority: BallImpactPriority = 'normal',
    nowMs = Date.now()
  ): ModelHeadroomInfo {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (!spec) {
      return {
        dailyExhausted: false,
        remainingDaily: null,
        remainingDailyFraction: 1,
        isTightForRoutine: false,
      };
    }

    const c = this.getOrCreateCounter(provider, model, nowMs);
    let effectiveCap = spec.dailyLimit;
    let effectiveAttempts = c.attempts;
    let isExhausted = c.dailyExhausted;

    if (spec.sharedProviderDailyCap !== undefined) {
      const agg = this.getProviderAggregateUsage(provider, nowMs);
      effectiveCap = Math.min(spec.dailyLimit, spec.sharedProviderDailyCap);
      effectiveAttempts = agg.attempts;
      isExhausted = isExhausted || agg.anyDailyExhausted;
    }

    const remainingDaily = isExhausted ? 0 : Math.max(0, effectiveCap - effectiveAttempts);
    const remainingDailyFraction =
      effectiveCap > 0 ? Number((remainingDaily / effectiveCap).toFixed(3)) : 0;

    let isTightForRoutine = false;
    if (priority === 'normal') {
      if (this.isPacedSpec(spec)) {
        const hourlyCap = spec.hourlyCap ?? Math.max(3, Math.ceil(effectiveCap / 10));
        if (c.attemptsThisHour >= Math.max(1, Math.floor(hourlyCap * 0.5)) || remainingDailyFraction < 0.25) {
          isTightForRoutine = true;
        }
      }
    }

    return {
      dailyExhausted: isExhausted,
      remainingDaily,
      remainingDailyFraction,
      isTightForRoutine,
    };
  }

  tightenDailyLimitOnExhaustion(
    provider: string,
    model: string,
    nowMs = Date.now(),
    exhaustedUntilMs?: number
  ): void {
    const k = this.key(provider, model);
    const spec = this.specsByKey.get(k);
    const baseCap = this.configuredDailyLimits.get(k) ?? spec?.dailyLimit ?? 0;
    const c = this.getOrCreateCounter(provider, model, nowMs);
    c.dailyExhausted = true;
    if (exhaustedUntilMs !== undefined && Number.isFinite(exhaustedUntilMs)) {
      c.exhaustedUntilMs = exhaustedUntilMs;
    }
    if (spec?.sharedProviderDailyCap !== undefined) {
      // Account-wide daily cap shared across all models of this provider (e.g. OpenRouter :free)
      for (const s of this.specsByKey.values()) {
        if (s.provider !== provider) continue;
        const modelCounter = this.getOrCreateCounter(s.provider, s.model, nowMs);
        modelCounter.dailyExhausted = true;
        if (exhaustedUntilMs !== undefined && Number.isFinite(exhaustedUntilMs)) {
          modelCounter.exhaustedUntilMs = exhaustedUntilMs;
        }
      }
    }
    if (spec?.keepShrinkProtected) {
      return;
    }
    // Never shrink a model's configured daily cap after only a handful of attempts (e.g. PST midnight carryover
    // before upstream RPD resets at 08:00 UTC); only self-calibrate once substantial volume ran today.
    const minSampleToCalibrate = Math.max(25, Math.floor(baseCap * 0.25));
    if (spec && c.attempts >= minSampleToCalibrate && c.attempts < spec.dailyLimit) {
      spec.dailyLimit = Math.max(c.attempts, Math.floor(c.attempts * 0.9));
      log.warn('Self-calibrated model daily cap after upstream RPD exhaustion', {
        provider,
        model,
        newDailyLimit: spec.dailyLimit,
      });
    }
  }

  syncExternalRemaining(provider: string, model: string, externalRemaining: number, nowMs = Date.now()): void {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (!spec || !Number.isFinite(externalRemaining) || externalRemaining < 0) return;
    const c = this.getOrCreateCounter(provider, model, nowMs);
    const effectiveCeiling = c.attempts + Math.floor(externalRemaining * 0.85);
    if (effectiveCeiling < spec.dailyLimit) {
      spec.dailyLimit = Math.max(c.attempts, effectiveCeiling);
    }
    if (externalRemaining === 0) {
      c.dailyExhausted = true;
    }
  }

  isUnpacedModel(provider: string, model: string): boolean {
    const spec = this.specsByKey.get(this.key(provider, model));
    return spec ? !this.isPacedSpec(spec) : true;
  }

  canAttempt(
    provider: string,
    model: string,
    priority: BallImpactPriority = 'normal',
    nowMs = Date.now(),
    role: QuotaAttemptRole = 'primary'
  ): boolean {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (!spec) return true;

    const c = this.getOrCreateCounter(provider, model, nowMs);
    if (c.dailyExhausted) return false;
    if (spec.allowedPriorities === 'high_only' && priority !== 'high') return false;
    if (priority === 'normal' && this.isPacedSpec(spec) && !spec.allowRoutineSurplus) {
      return false;
    }
    if (c.attempts >= spec.dailyLimit) return false;

    const agg =
      spec.sharedProviderDailyCap !== undefined
        ? this.getProviderAggregateUsage(provider, nowMs)
        : null;

    if (agg && (agg.anyDailyExhausted || agg.attempts >= spec.sharedProviderDailyCap!)) {
      return false;
    }

    if (this.isPacedSpec(spec)) {
      const capForPace = spec.sharedProviderDailyCap ?? spec.dailyLimit;
      const attemptsForPace = agg ? agg.attempts : c.attempts;
      const d = new Date(nowMs);
      const minutesElapsed = d.getUTCHours() * 60 + d.getUTCMinutes() + 1;

      // Protect configured reserve slices ahead of 20:00 IST (14:30 UTC) submission peak
      // and 22:00 IST (16:30 UTC) post-submission walkthrough period.
      if (minutesElapsed < 870 && spec.preSubmitReserveFraction !== undefined) {
        const maxBeforeSubmit = Math.max(0, Math.floor(capForPace * (1 - spec.preSubmitReserveFraction)));
        if (attemptsForPace >= maxBeforeSubmit) return false;
      } else if (minutesElapsed < 990 && spec.postSubmitReserveFraction !== undefined) {
        const maxBeforeWalkthrough = Math.max(
          0,
          Math.floor(capForPace * (1 - spec.postSubmitReserveFraction))
        );
        if (attemptsForPace >= maxBeforeWalkthrough) return false;
      }

      const fractionOfDay =
        spec.pacingMode === 'pst_ist_weighted'
          ? computePstIstEveningFraction(nowMs)
          : computeIstWeightedDayFraction(nowMs);
      const minBuf = spec.minDailyBuffer ?? Math.min(capForPace, 4);
      const cumulativeAllowed = Math.min(
        capForPace,
        Math.max(minBuf, Math.ceil(capForPace * fractionOfDay))
      );
      if (attemptsForPace >= cumulativeAllowed) return false;

      const baseHourlyCap = spec.hourlyCap ?? Math.max(3, Math.ceil(capForPace / 10));
      const baseSharedHourlyCap =
        spec.sharedProviderDailyCap !== undefined
          ? (spec.sharedProviderHourlyCap ?? Math.max(2, Math.ceil(spec.sharedProviderDailyCap / 16)))
          : null;

      if (role === 'corace') {
        // Co-racing alongside a healthy unpaced primary spreads evenly across six 10-minute slices
        // so early-hour racing cannot exhaust scarce pools before primary outages happen.
        const slice10Min = Math.floor(d.getUTCMinutes() / 10) + 1;
        const modelSliceCap = Math.max(1, Math.ceil((baseHourlyCap * slice10Min) / 6));
        if (c.attemptsThisHour >= modelSliceCap) return false;
        if (agg && baseSharedHourlyCap !== null) {
          const sharedSliceCap = Math.max(1, Math.ceil((baseSharedHourlyCap * slice10Min) / 6));
          if (agg.attemptsThisHour >= sharedSliceCap) return false;
        }
      } else if (role === 'failover' && !spec.disableFailoverBurst) {
        // Primary unavailable/failed: unlock accrued UTC headroom (attempts < cumulativeAllowed)
        // with a burst ceiling scaled to remaining daily capacity over remaining hours.
        const remainingHoursCeil = Math.max(1, Math.ceil((1440 - minutesElapsed) / 60));
        const remainingDailyPool = Math.max(0, capForPace - attemptsForPace);
        const evenRemainingPace = Math.ceil(remainingDailyPool / remainingHoursCeil);
        const failoverHourlyCap = Math.min(
          capForPace,
          Math.max(baseHourlyCap * 3, evenRemainingPace * 3)
        );
        if (c.attemptsThisHour >= failoverHourlyCap) return false;
        if (agg && baseSharedHourlyCap !== null) {
          const sharedBurstCap = Math.min(
            capForPace,
            Math.max(baseSharedHourlyCap * 2, evenRemainingPace * 3)
          );
          if (agg.attemptsThisHour >= sharedBurstCap) return false;
        }
      } else {
        if (c.attemptsThisHour >= baseHourlyCap) return false;
        if (agg && baseSharedHourlyCap !== null && agg.attemptsThisHour >= baseSharedHourlyCap) {
          return false;
        }
      }

      // Reserve high-value hours for Key Moments when allowRoutineSurplus is true
      if (priority === 'normal' && spec.allowRoutineSurplus) {
        const routineHourlyLimit = Math.max(1, Math.floor(baseHourlyCap * 0.5));
        if (c.attemptsThisHour >= routineHourlyLimit || attemptsForPace >= Math.floor(capForPace * 0.75)) {
          return false;
        }
      }
    } else if (agg) {
      const sharedHourCap =
        spec.sharedProviderHourlyCap ?? Math.max(2, Math.ceil(spec.sharedProviderDailyCap! / 16));
      if (agg.attemptsThisHour >= sharedHourCap) return false;
    }

    return true;
  }

  recordAttemptStart(
    provider: string,
    model: string,
    purpose = 'commentary',
    nowMs = Date.now()
  ): void {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (purpose === 'commentary') {
      const c = this.getOrCreateCounter(provider, model, nowMs);
      c.attempts += 1;
      c.attemptsThisHour += 1;
    }
    this.persistAsync({
      usageDate: this.getPeriodKeyForSpec(spec, nowMs),
      provider,
      model,
      purpose,
      attempts: 1,
    });
  }

  recordSuccess(
    provider: string,
    model: string,
    purpose = 'commentary',
    nowMs = Date.now()
  ): void {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (purpose === 'commentary') {
      const c = this.getOrCreateCounter(provider, model, nowMs);
      c.successes += 1;
    }
    this.persistAsync({
      usageDate: this.getPeriodKeyForSpec(spec, nowMs),
      provider,
      model,
      purpose,
      successes: 1,
    });
  }

  recordRateLimit(
    provider: string,
    model: string,
    isDailyExhausted: boolean,
    purpose = 'commentary',
    nowMs = Date.now()
  ): void {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (purpose === 'commentary') {
      const c = this.getOrCreateCounter(provider, model, nowMs);
      c.rateLimits += 1;
      if (isDailyExhausted) {
        c.dailyExhausted = true;
      }
    }
    this.persistAsync({
      usageDate: this.getPeriodKeyForSpec(spec, nowMs),
      provider,
      model,
      purpose,
      rateLimits: 1,
    });
  }

  recordTransientError(
    provider: string,
    model: string,
    purpose = 'commentary',
    nowMs = Date.now()
  ): void {
    const spec = this.specsByKey.get(this.key(provider, model));
    if (purpose === 'commentary') {
      const c = this.getOrCreateCounter(provider, model, nowMs);
      c.transientErrors += 1;
    }
    this.persistAsync({
      usageDate: this.getPeriodKeyForSpec(spec, nowMs),
      provider,
      model,
      purpose,
      transientErrors: 1,
    });
  }

  private persistAsync(entry: {
    usageDate: string;
    provider: string;
    model: string;
    purpose: string;
    attempts?: number;
    successes?: number;
    rateLimits?: number;
    transientErrors?: number;
  }): void {
    if (!this.quotaRepo) return;
    void this.quotaRepo.incrementUsage(entry).catch((err) => {
      log.debug('Non-fatal AI quota persistence warning', { err });
    });
  }

  getSnapshot(nowMs = Date.now()): {
    usageDate: string;
    models: Array<{
      provider: string;
      model: string;
      dailyLimit: number | null;
      attempts: number;
      successes: number;
      rateLimits: number;
      attemptsThisHour: number;
      dailyExhausted: boolean;
      pacingMode: string;
      allowedPriorities: string;
    }>;
  } {
    this.rollDateIfNeeded(nowMs);
    const allKeys = new Set<string>([...this.specsByKey.keys(), ...this.counters.keys()]);
    const models = [...allKeys].map((k) => {
      const [provider = '', model = ''] = k.split(':');
      const spec = this.specsByKey.get(k);
      const c = this.counters.get(k);
      if (c) {
        this.refreshExhaustionExpiry(c, nowMs, k);
      }
      return {
        provider,
        model: k.slice(provider.length + 1),
        dailyLimit: spec?.dailyLimit ?? null,
        attempts: c?.attempts ?? 0,
        successes: c?.successes ?? 0,
        rateLimits: c?.rateLimits ?? 0,
        attemptsThisHour: c?.attemptsThisHour ?? 0,
        dailyExhausted: c?.dailyExhausted ?? false,
        pacingMode: spec?.pacingMode ?? 'unpaced',
        allowedPriorities: spec?.allowedPriorities ?? 'all',
      };
    });
    return {
      usageDate: this.currentUtcDate,
      models,
    };
  }
}
