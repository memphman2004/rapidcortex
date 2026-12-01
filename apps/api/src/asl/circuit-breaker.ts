import type { AslCircuitState, AslProviderId } from "rapid-cortex-shared";

interface ProviderCircuitBucket {
  state: AslCircuitState;
  consecutiveFailures: number;
  openedAtMs?: number;
  totalCalls: number;
  failedCalls: number;
  totalLatencyMs: number;
  lastCheckedAt: string;
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 30_000;

export class AslCircuitBreakerRegistry {
  private readonly buckets = new Map<AslProviderId, ProviderCircuitBucket>();

  private bucket(providerId: AslProviderId): ProviderCircuitBucket {
    let b = this.buckets.get(providerId);
    if (!b) {
      b = {
        state: "CLOSED",
        consecutiveFailures: 0,
        totalCalls: 0,
        failedCalls: 0,
        totalLatencyMs: 0,
        lastCheckedAt: new Date().toISOString(),
      };
      this.buckets.set(providerId, b);
    }
    return b;
  }

  canExecute(providerId: AslProviderId): { allowed: boolean; state: AslCircuitState } {
    const b = this.bucket(providerId);
    if (b.state === "OPEN") {
      if (b.openedAtMs && Date.now() - b.openedAtMs >= COOLDOWN_MS) {
        b.state = "HALF_OPEN";
        return { allowed: true, state: "HALF_OPEN" };
      }
      return { allowed: false, state: "OPEN" };
    }
    return { allowed: true, state: b.state };
  }

  recordSuccess(providerId: AslProviderId, latencyMs: number): AslCircuitState {
    const b = this.bucket(providerId);
    b.state = "CLOSED";
    b.consecutiveFailures = 0;
    b.openedAtMs = undefined;
    b.totalCalls += 1;
    b.totalLatencyMs += Math.max(0, latencyMs);
    b.lastCheckedAt = new Date().toISOString();
    return b.state;
  }

  recordFailure(providerId: AslProviderId, latencyMs: number): { state: AslCircuitState; justOpened: boolean } {
    const b = this.bucket(providerId);
    b.consecutiveFailures += 1;
    b.totalCalls += 1;
    b.failedCalls += 1;
    b.totalLatencyMs += Math.max(0, latencyMs);
    b.lastCheckedAt = new Date().toISOString();
    if (b.consecutiveFailures >= FAILURE_THRESHOLD || b.state === "HALF_OPEN") {
      const wasOpen = b.state === "OPEN";
      b.state = "OPEN";
      b.openedAtMs = Date.now();
      return { state: "OPEN", justOpened: !wasOpen };
    }
    return { state: b.state, justOpened: false };
  }

  getMetrics(providerId: AslProviderId): {
    circuitState: AslCircuitState;
    failureRate: number;
    avgLatencyMs: number;
    lastCheckedAt: string;
  } {
    const b = this.bucket(providerId);
    // Reflect half-open transition if cooldown elapsed
    this.canExecute(providerId);
    const failureRate = b.totalCalls > 0 ? Number((b.failedCalls / b.totalCalls).toFixed(4)) : 0;
    const avgLatencyMs = b.totalCalls > 0 ? Math.round(b.totalLatencyMs / b.totalCalls) : 0;
    return {
      circuitState: b.state,
      failureRate,
      avgLatencyMs,
      lastCheckedAt: b.lastCheckedAt,
    };
  }

  reset(providerId?: AslProviderId): void {
    if (providerId) {
      this.buckets.delete(providerId);
    } else {
      this.buckets.clear();
    }
  }
}

export const aslCircuitBreakers = new AslCircuitBreakerRegistry();
