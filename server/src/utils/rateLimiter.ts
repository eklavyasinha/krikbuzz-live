export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {
    this.sweepTimer = setInterval(() => {
      this.sweep();
    }, Math.max(30_000, this.windowMs));
    this.sweepTimer.unref();
  }

  checkAndConsume(key: string, now = Date.now()): RateLimitDecision {
    const cutoff = now - this.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldestInWindow = timestamps[0]!;
      const retryAfterMs = Math.max(1000, oldestInWindow + this.windowMs - now);
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  private sweep(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }

  close(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
}
