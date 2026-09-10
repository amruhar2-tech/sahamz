import { ApiError } from './errors.js'

/**
 * Rate limiting (API-007). `ARCHITECTURE.md §8`: "Rate limit 60 req/min per IP on
 * `/api/*`".
 *
 * 🔴 **THE KEY IS THE PART THAT CAN BE WRONG, AND IT IS WRONG BY DEFAULT.** A limiter is
 * only as good as the identity it counts against, and behind this deployment the obvious
 * identity is attacker-controlled.
 *
 * `DEPLOYMENT.md §4` has nginx forward
 * `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`, which **appends** the
 * peer to whatever the client already sent. A visitor who sends
 * `X-Forwarded-For: 1.2.3.4` produces `1.2.3.4, <real ip>` at the origin. Fastify's
 * `trustProxy: true` then reads the **leftmost** entry — the one the client wrote — so a
 * fresh random value per request buys unlimited quota and the limiter counts nothing.
 *
 * `server.ts` therefore sets **`trustProxy: 1`**: exactly one hop is trusted, so
 * `request.ip` is the RIGHTMOST forwarded entry, which is the value nginx appended from
 * `$remote_addr` — and `real_ip_header CF-Connecting-IP` has already rewritten that to the
 * true visitor. A client cannot append to the right of its own header. Hit directly with
 * no proxy in front, there is no forwarded entry and the socket address is used.
 *
 * NO REDIS AND NO NEW DEPENDENCY (`ADR-005`). One process, so one in-memory counter is the
 * whole requirement. `@fastify/rate-limit` would need a custom error builder to produce
 * `API.md §1`'s body anyway, and this is smaller than the adapter would be.
 *
 * A SLIDING WINDOW, NOT A FIXED ONE. A fixed window resets on the minute, so 60 requests
 * at 0:59 and 60 more at 1:01 is 120 in two seconds while never exceeding the stated
 * limit. Timestamps are kept per key — at most `limit` of them — and pruned on access.
 */

export const DEFAULT_LIMIT = 60
export const DEFAULT_WINDOW_MS = 60_000
/** Keys tracked at once. Bounded so a spray of addresses cannot grow memory without end. */
export const DEFAULT_MAX_KEYS = 10_000

export interface RateLimitOptions {
  readonly limit?: number
  readonly windowMs?: number
  readonly maxKeys?: number
  /** Injected so window expiry is a test rather than a wait. */
  readonly now?: () => number
}

export interface RateLimitVerdict {
  readonly allowed: boolean
  readonly limit: number
  readonly remaining: number
  /** Seconds until the oldest counted request falls out of the window. */
  readonly retryAfterSeconds: number
}

export class RateLimiter {
  readonly #hits = new Map<string, number[]>()
  readonly #limit: number
  readonly #windowMs: number
  readonly #maxKeys: number
  readonly #now: () => number

  constructor(options: RateLimitOptions = {}) {
    this.#limit = options.limit ?? DEFAULT_LIMIT
    this.#windowMs = options.windowMs ?? DEFAULT_WINDOW_MS
    this.#maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS
    this.#now = options.now ?? (() => Date.now())
    if (this.#limit <= 0) throw new Error(`RateLimiter: limit must be positive, got ${this.#limit}`)
    if (this.#windowMs <= 0) throw new Error(`RateLimiter: windowMs must be positive, got ${this.#windowMs}`)
  }

  /** Records an attempt and says whether it is allowed. */
  take(key: string): RateLimitVerdict {
    const now = this.#now()
    const cutoff = now - this.#windowMs
    const kept = (this.#hits.get(key) ?? []).filter((t) => t > cutoff)

    if (kept.length >= this.#limit) {
      // Refused, and NOT recorded. Counting rejected attempts would extend the penalty
      // every time a client retried, turning a limit into an indefinite ban.
      this.#hits.set(key, kept)
      const oldest = kept[0] ?? now
      return {
        allowed: false, limit: this.#limit, remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + this.#windowMs - now) / 1000)),
      }
    }

    kept.push(now)
    // Re-insert so `Map` order is least-recently-seen first, for the eviction below.
    this.#hits.delete(key)
    this.#hits.set(key, kept)
    this.#evict()
    return {
      allowed: true, limit: this.#limit, remaining: this.#limit - kept.length,
      retryAfterSeconds: 0,
    }
  }

  #evict(): void {
    while (this.#hits.size > this.#maxKeys) {
      const oldest = this.#hits.keys().next()
      if (oldest.done === true) break
      this.#hits.delete(oldest.value)
    }
  }

  size(): number { return this.#hits.size }
  clear(): void { this.#hits.clear() }
}

/** `API.md §1`: `RATE_LIMITED` is 429, and the body says the limit rather than just "no". */
export const rateLimited = (verdict: RateLimitVerdict): ApiError =>
  new ApiError('RATE_LIMITED',
    `Terlalu banyak permintaan. Batas ${verdict.limit} per menit.`,
    { limit: verdict.limit, retryAfterSeconds: verdict.retryAfterSeconds })

/**
 * Headers set on every response (`ARCHITECTURE.md §8`).
 *
 * nginx sets these too (`DEPLOYMENT.md §4`), and that is not redundancy to be tidied away:
 * these are the headers that matter when the origin is reached WITHOUT the proxy — a
 * misrouted port, a `DEPLOY-003` mistake, or `npm run api` in development. A header that
 * exists only in a config file one layer up is a header that is absent exactly when the
 * layer is.
 *
 * **No HSTS here, deliberately.** `Strict-Transport-Security` is a statement about TLS and
 * belongs at the terminator that actually has it (`DEPLOYMENT.md §3`). Sent over plain
 * HTTP it is ignored at best, and pinning a scheme this origin does not itself serve is a
 * way to make a debugging session unnecessarily hard.
 *
 * **CSP is `default-src 'none'`** because this is a JSON API: it loads nothing, embeds
 * nothing, and executes nothing. The frontend's own policy is nginx's to set over the
 * static bundle, where the sources are actually known.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-site',
})
