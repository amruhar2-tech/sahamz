/**
 * Token bucket rate limiter (DATA-001).
 *
 * Configured BELOW each provider's published limit, not at it — Tiingo allows 50
 * requests/hour and we use 40. The margin absorbs clock skew between us and the
 * provider, and retries, without ever tripping their limit.
 *
 * The clock is injected so this is testable without waiting an hour.
 */
export interface Clock {
  now(): number
  sleep(ms: number): Promise<void>
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export class TokenBucket {
  private tokens: number
  private lastRefill: number

  constructor(
    private readonly capacity: number,
    private readonly refillPerMs: number,
    private readonly clock: Clock = systemClock,
  ) {
    this.tokens = capacity
    this.lastRefill = clock.now()
  }

  /** Tokens currently available, after accounting for elapsed time. */
  available(): number {
    this.refill()
    return this.tokens
  }

  /** Waits until a token is free, then consumes it. */
  async acquire(): Promise<void> {
    this.refill()
    if (this.tokens >= 1) {
      this.tokens -= 1
      return
    }
    const waitMs = Math.ceil((1 - this.tokens) / this.refillPerMs)
    await this.clock.sleep(waitMs)
    this.refill()
    this.tokens = Math.max(0, this.tokens - 1)
  }

  private refill(): void {
    const now = this.clock.now()
    const elapsed = now - this.lastRefill
    if (elapsed <= 0) return
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs)
    this.lastRefill = now
  }
}

/** Per-hour convenience: `perHour(40)` gives 40 requests/hour, smoothly refilled. */
export function perHour(n: number, clock: Clock = systemClock): TokenBucket {
  return new TokenBucket(n, n / 3_600_000, clock)
}

/** Per-second convenience, for the reconciliation source. */
export function perSecond(n: number, clock: Clock = systemClock): TokenBucket {
  return new TokenBucket(n, n / 1000, clock)
}

/**
 * Exponential backoff schedule for HTTP 429 and 5xx: 1s, 2s, 4s, 8s, 16s, then give up.
 *
 * Five attempts then a loud failure. Never a silent partial result — a half-ingested
 * ticker that looks complete is worse than an obvious failure.
 */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000] as const

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  shouldRetry: (error: unknown) => boolean,
  clock: Clock = systemClock,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
    try {
      return await fn(attempt)
    } catch (error) {
      lastError = error
      const delay = BACKOFF_MS[attempt]
      if (delay === undefined || !shouldRetry(error)) break
      await clock.sleep(delay)
    }
  }
  throw lastError
}
