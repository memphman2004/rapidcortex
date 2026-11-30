/**
 * Fixed-window rate limiter for outbound Tesla Fleet API operations.
 *
 * This in-memory implementation is per Lambda container: it bounds burst behaviour from a single
 * container and is what unit tests exercise. A shared (DynamoDB conditional-update) limiter is a staging
 * readiness item before real Fleet API traffic is enabled; see docs/vehicle-connect/TESLA-FLEET-API-REGISTRATION.md.
 */
export interface TeslaRateLimiter {
  /** Returns true and records the hit when under the limit; false (without recording) when over. */
  tryAcquire(key: string, nowMs: number): boolean;
}

export interface FixedWindowLimitOptions {
  limit: number;
  windowMs: number;
}

export function createInMemoryTeslaRateLimiter(opts: FixedWindowLimitOptions): TeslaRateLimiter {
  const windows = new Map<string, { windowStart: number; count: number }>();
  return {
    tryAcquire(key, nowMs) {
      const w = windows.get(key);
      if (!w || nowMs - w.windowStart >= opts.windowMs || nowMs < w.windowStart) {
        windows.set(key, { windowStart: nowMs, count: 1 });
        // Opportunistic cleanup keeps the map bounded.
        if (windows.size > 10_000) {
          for (const [k, v] of windows) if (nowMs - v.windowStart >= opts.windowMs) windows.delete(k);
        }
        return opts.limit >= 1;
      }
      if (w.count >= opts.limit) return false;
      w.count += 1;
      return true;
    },
  };
}

/**
 * Combines limiters: every one must allow (short-circuits). An earlier limiter may record a hit even when a
 * later one denies; that is deliberately conservative.
 */
export function composeRateLimiters(...limiters: TeslaRateLimiter[]): TeslaRateLimiter {
  return { tryAcquire: (key, nowMs) => limiters.every((l) => l.tryAcquire(key, nowMs)) };
}

/** Conservative defaults for Fleet API reads. */
export const TESLA_DEFAULT_PARTICIPANT_RATE = Object.freeze({ limit: 6, windowMs: 60_000 });
