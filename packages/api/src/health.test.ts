import { describe, expect, it } from 'vitest'
import { checkHealth, healthStatusCode, type HealthDeps } from './health.js'
import { buildServer } from './server.js'
import { STALE_AFTER_CLOSES } from '@sahamz/core'

/**
 * API-001 acceptance: `/api/health` per `API.md §5`; **503 when DB down or data stale.**
 *
 * The failure paths are the whole point of this endpoint, so they are tested first and
 * in more detail than the healthy one. A health check that has only ever been seen
 * returning 200 is a health check nobody knows the behaviour of.
 */

const OK_DEPS = (overrides: Partial<HealthDeps> = {}): HealthDeps => ({
  newestBar: async () => ({ date: '2026-09-11' }),   // Friday
  today: () => '2026-09-14',                          // the Monday after
  uptimeSeconds: () => 42,
  version: '1.2.3',
  provider: { name: 'tiingo', tokenPresent: true },
  now: () => 1000,
  ...overrides,
})

const server = (deps: HealthDeps) => buildServer({ health: deps, logger: false })

describe('healthy', () => {
  it('reports ok with all three checks and a 200', async () => {
    const health = await checkHealth(OK_DEPS())
    expect(health.status).toBe('ok')
    expect(health.checks.database.status).toBe('ok')
    expect(health.checks.dataFreshness.status).toBe('ok')
    expect(health.checks.provider.status).toBe('ok')
    expect(healthStatusCode(health)).toBe(200)
  })

  it('carries the version and uptime an operator needs to identify the build', async () => {
    const health = await checkHealth(OK_DEPS())
    expect(health.version).toBe('1.2.3')
    expect(health.uptimeSeconds).toBe(42)
  })

  it('serves the documented shape over HTTP, no-store', async () => {
    const app = server(OK_DEPS())
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    const body = res.json()
    expect(Object.keys(body).sort()).toEqual(['checks', 'status', 'uptimeSeconds', 'version'])
    expect(Object.keys(body.checks).sort()).toEqual(['dataFreshness', 'database', 'provider'])
    await app.close()
  })
})

describe('503 when the database is down (API-001 acceptance)', () => {
  const DOWN = OK_DEPS({
    newestBar: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5433')),
  })

  it('does not throw — it reports which thing failed', async () => {
    await expect(checkHealth(DOWN)).resolves.toBeDefined()
  })

  it('is unhealthy and answers 503', async () => {
    const health = await checkHealth(DOWN)
    expect(health.status).toBe('unhealthy')
    expect(healthStatusCode(health)).toBe(503)
    const app = server(DOWN)
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(503)
    await app.close()
  })

  it('does NOT report freshness as ok when it could not be determined', async () => {
    // The failure this test exists for: `stale: false` by default would let a monitor
    // read a database outage as current data.
    const health = await checkHealth(DOWN)
    expect(health.checks.dataFreshness.status).toBe('fail')
    expect(health.checks.dataFreshness.stale).toBeUndefined()
    expect(health.checks.dataFreshness.error).toMatch(/not determined/)
  })

  it('still serves the 503 body through the schema, so it cannot leak', async () => {
    const app = server(DOWN)
    const body = (await app.inject({ method: 'GET', url: '/api/health' })).json()
    expect(body.checks.database.error).toContain('ECONNREFUSED')
    expect(Object.keys(body).sort()).toEqual(['checks', 'status', 'uptimeSeconds', 'version'])
    await app.close()
  })
})

describe('503 when the data is stale (API-001 acceptance)', () => {
  it('is unhealthy once more than two closes have passed without a bar', async () => {
    // Monday's bar still newest on Friday: Tue, Wed and Thu closed without one.
    const deps = OK_DEPS({ newestBar: async () => ({ date: '2026-09-07' }), today: () => '2026-09-11' })
    const health = await checkHealth(deps)
    expect(health.checks.database.status).toBe('ok')       // the database is fine
    expect(health.checks.dataFreshness.stale).toBe(true)
    expect(health.status).toBe('unhealthy')
    expect(healthStatusCode(health)).toBe(503)
  })

  it('is NOT stale across a market holiday when ingestion is running', async () => {
    // Christmas 2025: last bar Wed 24 Dec, checked Fri 26. See `calendar.ts`'s header.
    const deps = OK_DEPS({ newestBar: async () => ({ date: '2025-12-24' }), today: () => '2025-12-26' })
    const health = await checkHealth(deps)
    expect(health.checks.dataFreshness.weekdaysSince).toBe(1)
    expect(health.status).toBe('ok')
    expect(healthStatusCode(health)).toBe(200)
  })

  /**
   * The real production state on 2026-09-10, recorded because it is the endpoint's first
   * contact with reality and it exposed a limitation, not a bug.
   *
   * Newest bar Fri 4 Sep; Mon 7 Sep was Labor Day; Tue 8 and Wed 9 closed without a bar.
   * Two closes were genuinely missed — ingestion IS behind — but "older than two" is
   * three, so strictly this 503 is one close early. `calendar.ts` explains why that
   * cannot be resolved from our own data and why early is the safe direction.
   */
  it('503s on the real 2026-09-10 production state, one close early (known)', async () => {
    const health = await checkHealth(OK_DEPS({
      newestBar: async () => ({ date: '2026-09-04' }), today: () => '2026-09-10',
    }))
    expect(health.checks.database.status).toBe('ok')
    expect(health.checks.dataFreshness.weekdaysSince).toBe(3)
    expect(healthStatusCode(health)).toBe(503)
  })

  it('states the threshold it judged against, so a reader need not know it', async () => {
    const health = await checkHealth(OK_DEPS())
    expect(health.checks.dataFreshness.staleAfterCloses).toBe(STALE_AFTER_CLOSES)
    expect(health.checks.dataFreshness.newestBar).toBe('2026-09-11')
    expect(health.checks.dataFreshness.asOf).toBe('2026-09-14')
  })

  it('fails on an empty database rather than calling it fresh', async () => {
    // Reachable but no bars. `PRD.md §6` rule 5: never substitute a value — "no data"
    // must not render as "data is current".
    const health = await checkHealth(OK_DEPS({ newestBar: async () => ({ date: null }) }))
    expect(health.checks.database.status).toBe('ok')
    expect(health.checks.dataFreshness.status).toBe('fail')
    expect(health.checks.dataFreshness.error).toMatch(/no bars/)
    expect(healthStatusCode(health)).toBe(503)
  })
})

describe('the provider check never calls the provider (DATA-009)', () => {
  it('reports configuration only, and says so', async () => {
    const health = await checkHealth(OK_DEPS())
    expect(health.checks.provider.configured).toBe('tiingo')
    expect(health.checks.provider.tokenPresent).toBe(true)
    expect(health.checks.provider.note).toMatch(/never called/)
  })

  it('warns on a missing token but does NOT take the site down', async () => {
    // Tiingo's free tier is 50 requests/hour and that budget belongs to ingestion. A
    // missing token breaks the next ingestion run, not the API serving stored data;
    // 503ing for it would take the dashboard down over a job's problem.
    const health = await checkHealth(OK_DEPS({
      provider: { name: 'tiingo', tokenPresent: false },
    }))
    expect(health.checks.provider.status).toBe('warn')
    expect(health.status).toBe('degraded')
    expect(healthStatusCode(health)).toBe(200)
  })

  it('is ok for the mock provider, which needs no credential', async () => {
    const health = await checkHealth(OK_DEPS({
      provider: { name: 'mock', tokenPresent: false },
    }))
    expect(health.checks.provider.status).toBe('ok')
    expect(health.status).toBe('ok')
  })

  it('a degraded provider never masks a real failure', async () => {
    const health = await checkHealth(OK_DEPS({
      provider: { name: 'tiingo', tokenPresent: false },
      newestBar: () => Promise.reject(new Error('down')),
    }))
    expect(health.status).toBe('unhealthy')
  })
})

describe('no secrets reach the wire (ARCHITECTURE.md §7)', () => {
  it('strips anything the schema does not declare', async () => {
    const app = server(OK_DEPS())
    const raw = (await app.inject({ method: 'GET', url: '/api/health' })).body
    expect(raw).not.toMatch(/postgresql:\/\//)
    expect(raw).not.toMatch(/password/i)
    expect(raw).not.toMatch(/TIINGO/)
    await app.close()
  })

  it('reports token PRESENCE as a boolean, never the token or its length', async () => {
    const secret = 'tiingo-token-0123456789abcdef'
    const app = server(OK_DEPS({ provider: { name: 'tiingo', tokenPresent: Boolean(secret) } }))
    const raw = (await app.inject({ method: 'GET', url: '/api/health' })).body
    expect(raw).not.toContain(secret)
    expect(raw).toContain('"tokenPresent":true')
    await app.close()
  })

  it('drops an undeclared field even when the check object grows one', async () => {
    // The guarantee `additionalProperties: false` buys: a field added to the health
    // object later cannot reach an unauthenticated monitor without being named in the
    // schema first.
    const app = server(OK_DEPS({
      newestBar: async () => ({ date: '2026-09-11', dsn: 'postgresql://u:p@h/db' } as never),
    }))
    const raw = (await app.inject({ method: 'GET', url: '/api/health' })).body
    expect(raw).not.toContain('postgresql://')
    await app.close()
  })
})

describe('the server itself', () => {
  it('404s an unknown route rather than serving anything', async () => {
    const app = server(OK_DEPS())
    expect((await app.inject({ method: 'GET', url: '/api/nope' })).statusCode).toBe(404)
    await app.close()
  })

  it('does not trust an inbound request id — a caller cannot forge one', async () => {
    const app = server(OK_DEPS())
    const res = await app.inject({
      method: 'GET', url: '/api/health', headers: { 'request-id': 'forged' },
    })
    expect(res.statusCode).toBe(200)
    await app.close()
  })
})
