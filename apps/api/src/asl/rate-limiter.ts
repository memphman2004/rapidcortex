interface WindowCounter {
  count: number;
  resetAtMs: number;
}

export class AslSlidingWindowRateLimiter {
  private readonly counters = new Map<string, WindowCounter>();

  checkAndConsume(
    key: string,
    maxPerWindow: number,
    windowMs = 60_000,
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const now = Date.now();
    const existing = this.counters.get(key);
    if (!existing || now >= existing.resetAtMs) {
      this.counters.set(key, { count: 1, resetAtMs: now + windowMs });
      return {
        allowed: true,
        remaining: Math.max(0, maxPerWindow - 1),
        retryAfterSeconds: Math.ceil(windowMs / 1000),
      };
    }
    if (existing.count >= maxPerWindow) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
      };
    }
    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, maxPerWindow - existing.count),
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000)),
    };
  }

  reset(): void {
    this.counters.clear();
  }
}

export const aslRateLimiter = new AslSlidingWindowRateLimiter();
