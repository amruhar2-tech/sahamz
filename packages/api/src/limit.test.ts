import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { RateLimiter, SECURITY_HEADERS, DEFAULT_LIMIT } from './limit.js'
import { buildServer } from './server.js'
import type { HealthDeps } from './health.js'

/**
 * API-007 acceptance: **60/min per IP** · **ticker validated against `^[A-Z]{1,6}$` and
 * resolved via DB**.
 *
 * The counting is the easy half. The half that can be silently wrong is WHAT is counted
 * against, and behind this deployment the obvious answer is attacker-controlled — see
 * `limit.ts`'s header and the spoofing test below.
 */

const HEALTH: HealthDeps = {
  newestBar: async () => ({ date: '2026-09-11' }),
  today: () => '2026-09-14',
  uptimeSeconds: () => 1,
  version: 'test',
  provider: { name: 'mock', tokenPresent: false },
}

const server = (limiter?: RateLimiter) =>
  buildServer({ health: HEALTH, logger: false, ...(limiter ? { rateLimiter: limiter } : {}) })

describe('the sliding window (ARCHITECTURE.md §8)', () => {
  it('allows exactly `limit` requests and refuses the next', () => {
    const l = new RateLimiter({ limit: 3, now: () => 0 })
    expect(l.take('a').allowed).toBe(true)
    expect(l.take('a').allowed).toBe(true)
    expect(l.take('a').allowed).toBe(true)
    expect(l.take('a').allowed).toBe(false)
  })

  it('counts per key — one client cannot exhaust another\'s quota', () => {
    const l = new RateLimiter({ limit: 1, now: () => 0 })
    expect(l.take('a').allowed).toBe(true)
    expect(l.take('a').allowed).toBe(false)
    expect(l.take('b').allowed).toBe(true)
  })

  it('SLIDES — a fixed window would allow 2x the limit across the boundary', () => {
    // 3 at t=0 then 3 at t=61s must be allowed (the first three have expired), but 3 at
    // t=0 and 3 at t=1s must not. A per-minute reset would allow the second case.
    let now = 0
    const l = new RateLimiter({ limit: 3, windowMs: 60_000, now: () => now })
    for (let i = 0; i < 3; i++) expect(l.take('a').allowed).toBe(true)
    now = 1_000
    expect(l.take('a').allowed).toBe(false)
    now = 60_001
    for (let i = 0; i < 3; i++) expect(l.take('a').allowed, `at ${i}`).toBe(true)
  })

  it('does NOT count a refused attempt — retrying must not extend the penalty', () => {
    let now = 0
    const l = new RateLimiter({ limit: 1, windowMs: 1_000, now: () => now })
    expect(l.take('a').allowed).toBe(true)
    now = 500
    for (let i = 0; i < 20; i++) expect(l.take('a').allowed).toBe(false)
    // The single counted hit expires on its own schedule regardless of the retries.
    now = 1_001
    expect(l.take('a').allowed).toBe(true)
  })

  it('reports what is left and when to come back', () => {
    let now = 0
    const l = new RateLimiter({ limit: 2, windowMs: 60_000, now: () => now })
    expect(l.take('a').remaining).toBe(1)
    expect(l.take('a').remaining).toBe(0)
    now = 10_000
    const refused = l.take('a')
    expect(refused.allowed).toBe(false)
    expect(refused.retryAfterSeconds).toBe(50)
  })

  it('bounds memory — a spray of addresses cannot grow it without end', () => {
    const l = new RateLimiter({ maxKeys: 10, now: () => 0 })
    for (let i = 0; i < 1000; i++) l.take(`ip-${i}`)
    expect(l.size()).toBeLessThanOrEqual(10)
  })

  it('refuses a nonsensical configuration', () => {
    expect(() => new RateLimiter({ limit: 0 })).toThrow(/limit must be positive/)
    expect(() => new RateLimiter({ windowMs: 0 })).toThrow(/windowMs must be positive/)
  })

  it('defaults to the documented 60 per minute', () => {
    expect(DEFAULT_LIMIT).toBe(60)
  })
})

describe('the limit cannot be bypassed by a forged header (API-007)', () => {
  /**
   * 🔴 The failure this test exists for. `DEPLOYMENT.md §4` has nginx APPEND with
   * `$proxy_add_x_forwarded_for`, so a client-supplied `X-Forwarded-For` survives to the
   * origin with the real address after it. Fastify's `trustProxy: true` reads the
   * LEFTMOST entry, so a fresh forged value per request would buy unlimited quota.
   *
   * `server.ts` trusts only hop 0, making `request.ip` the rightmost entry — the one
   * nginx appended. A client cannot append to the right of its own header.
   */
  /** What nginx actually sends: the client's header with the real peer appended. */
  const asNginx = (forged: string, real = '203.0.113.7') => ({ 'x-forwarded-for': `${forged}, ${real}` })

  it('a rotating X-Forwarded-For does NOT reset the counter', async () => {
    const app = server(new RateLimiter({ limit: 2, now: () => 0 }))
    const hit = (forged: string) =>
      app.inject({ method: 'GET', url: '/api/nope', headers: asNginx(forged) })
    expect((await hit('1.1.1.1')).statusCode).toBe(404)   // through the limiter, then 404
    expect((await hit('2.2.2.2')).statusCode).toBe(404)
    // A third request behind a third forged address — refused, because none of them is
    // the identity being counted. The rightmost entry is nginx's and never changed.
    expect((await hit('3.3.3.3')).statusCode).toBe(429)
    await app.close()
  })

  it('separates two genuinely different visitors', async () => {
    // The other half: the limit must not become a global one. `203.0.113.7` and
    // `198.51.100.4` are distinct rightmost entries and get distinct budgets.
    const app = server(new RateLimiter({ limit: 1, now: () => 0 }))
    const hit = (real: string) =>
      app.inject({ method: 'GET', url: '/api/nope', headers: asNginx('1.1.1.1', real) })
    expect((await hit('203.0.113.7')).statusCode).toBe(404)
    expect((await hit('203.0.113.7')).statusCode).toBe(429)
    expect((await hit('198.51.100.4')).statusCode).toBe(404)
    await app.close()
  })

  it('a forged chain of private-looking addresses does not hide behind them', async () => {
    // Every forged entry is in a trusted range, so a hop-count trust would walk past all
    // of them. The real peer is still the rightmost, and it is what counts.
    const app = server(new RateLimiter({ limit: 1, now: () => 0 }))
    const headers = { 'x-forwarded-for': '10.0.0.1, 192.168.1.1, 203.0.113.9' }
    expect((await app.inject({ method: 'GET', url: '/api/nope', headers })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: '/api/nope', headers })).statusCode).toBe(429)
    await app.close()
  })
})

describe('the 429 says what happened (API.md §1)', () => {
  it('is the documented body, with Retry-After and no caching', async () => {
    const app = server(new RateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 }))
    await app.inject({ method: 'GET', url: '/api/nope' })
    const res = await app.inject({ method: 'GET', url: '/api/nope' })
    expect(res.statusCode).toBe(429)
    expect(res.json().error.code).toBe('RATE_LIMITED')
    expect(res.json().error.detail.limit).toBe(1)
    expect(res.headers['retry-after']).toBe('60')
    expect(res.headers['cache-control']).toBe('no-store')
    await app.close()
  })

  it('reports the budget on allowed responses too', async () => {
    const app = server(new RateLimiter({ limit: 5, now: () => 0 }))
    const res = await app.inject({ method: 'GET', url: '/api/nope' })
    expect(res.headers['x-ratelimit-limit']).toBe('5')
    expect(res.headers['x-ratelimit-remaining']).toBe('4')
    await app.close()
  })
})

describe('/api/health is never rate limited', () => {
  it('answers after the budget is gone — throttling it would mask an incident', async () => {
    const app = server(new RateLimiter({ limit: 1, now: () => 0 }))
    await app.inject({ method: 'GET', url: '/api/nope' })
    expect((await app.inject({ method: 'GET', url: '/api/nope' })).statusCode).toBe(429)
    // It is polled by the deploy gate, by systemd and by uptime monitoring.
    for (let i = 0; i < 10; i++) {
      expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200)
    }
    await app.close()
  })
})

describe('security headers (ARCHITECTURE.md §8)', () => {
  it('sets them on a success, an error and a 429 alike', async () => {
    const app = server(new RateLimiter({ limit: 1, now: () => 0 }))
    const ok = await app.inject({ method: 'GET', url: '/api/health' })
    const notFound = await app.inject({ method: 'GET', url: '/api/nope' })
    const limited = await app.inject({ method: 'GET', url: '/api/nope' })
    expect(limited.statusCode).toBe(429)
    for (const res of [ok, notFound, limited]) {
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect(res.headers['x-frame-options']).toBe('DENY')
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
      expect(res.headers['content-security-policy']).toContain("default-src 'none'")
    }
    await app.close()
  })

  it('does NOT set HSTS — that belongs at the TLS terminator', () => {
    // Sent over plain HTTP it is ignored at best, and this origin does not serve TLS.
    expect(Object.keys(SECURITY_HEADERS)).not.toContain('strict-transport-security')
  })
})

describe('every ticker is validated and resolved, never interpolated (API-007)', () => {
  const sources = ['analysis.ts', 'bars.ts', 'stocks.ts']
    .map((f) => [f, readFileSync(`packages/api/src/${f}`, 'utf8')] as const)

  it('every route taking a ticker declares the documented pattern', () => {
    // `ARCHITECTURE.md §8`: "ticker params matched against ^[A-Z]{1,6}$". Declared in the
    // request schema, so Fastify rejects at the boundary and the handler never sees a
    // value it would have to sanitise.
    let checked = 0
    for (const [file, text] of sources) {
      if (!text.includes('params:')) continue
      expect(text, file).toContain("pattern: '^[A-Z]{1,6}$'")
      checked++
    }
    // Not vacuous: every ticker-taking module is actually reached. `stocks.ts` joined
    // them when `API-008` added `GET /api/stocks/:ticker`.
    expect(checked).toBe(3)
  })

  it('resolves the ticker against `stocks` rather than trusting the string', () => {
    // A validated string is still not a known stock. Every handler looks it up and
    // raises NOT_FOUND, so an unknown-but-well-formed ticker cannot reach a query that
    // silently returns nothing.
    for (const [file, text] of sources) {
      // `stocks.ts` is the dashboard: it lists every active stock and takes no ticker.
      if (!text.includes('request.ticker')) continue
      expect(text, file).toMatch(/FROM stocks WHERE ticker = \$1/)
    }
  })

  it('never interpolates a ticker into SQL', () => {
    // The one thing that must be impossible. Template placeholders in these files are
    // for column LISTS (`SELECT_OUTCOME_FLAGS`) and a LIMIT, never for a user value.
    for (const [file, text] of sources) {
      expect(text, file).not.toMatch(/\$\{[^}]*ticker[^}]*\}/)
      expect(text, file).not.toMatch(/ticker\s*=\s*'\s*\$\{/)
    }
  })
})
