import { describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from './server.js'
import { dataRoute } from './routes.js'
import { MetaSource, type MetaFacts } from './meta.js'
import { Lru, cacheKey, etagFor, type CacheVersions } from './cache.js'
import { ApiError, dataUnavailable, notAnalysable, unknownTicker } from './errors.js'
import { MODEL_VERSION } from '@sahamz/core'
import type { HealthDeps } from './health.js'

/**
 * API-002 acceptance: **`meta` on every success** · **cache key includes `datasetVersion`
 * + `modelVersion`**.
 *
 * Both are properties of `dataRoute`, not of any individual route, so they are tested
 * through a route built for the purpose — the guarantee has to hold for routes that do
 * not exist yet.
 */

const HEALTH: HealthDeps = {
  newestBar: async () => ({ date: '2026-09-11' }),
  today: () => '2026-09-14',
  uptimeSeconds: () => 1,
  version: 'test',
  provider: { name: 'mock', tokenPresent: false },
}

const FACTS: MetaFacts = { datasetVersion: 'ingest-A', newestBar: '2026-09-11' }

interface Harness {
  readonly app: FastifyInstance
  readonly cache: Lru<never>
  readonly meta: MetaSource
  calls: number
}

function harness(options: {
  facts?: () => Promise<MetaFacts | null>
  today?: () => string
  now?: () => number
} = {}): Harness {
  const cache = new Lru<never>({ now: options.now ?? (() => 0) })
  const meta = new MetaSource({
    facts: options.facts ?? (async () => FACTS),
    featureVersion: 'features-X',
    today: options.today ?? (() => '2026-09-14'),
    nowIso: () => '2026-09-14T00:00:00.000Z',
    now: options.now ?? (() => 0),
  })
  const state = { calls: 0 }
  const app = buildServer({
    health: HEALTH,
    logger: false,
    routeDeps: { meta, cache: cache as never },
    routes: (a, deps) => {
      dataRoute(a, deps, {
        url: '/api/probe',
        cacheControl: 'public, max-age=60',
        dataSchema: { type: 'object', properties: { n: { type: 'integer' } } },
        keyParams: (req) => ({ q: (req.query as { q?: string }).q ?? '' }),
      }, () => {
        state.calls++
        return { n: state.calls }
      })
      dataRoute(a, deps, {
        url: '/api/boom',
        cacheControl: 'no-store',
        dataSchema: { type: 'object' },
        keyParams: () => ({}),
      }, () => { throw notAnalysable('WDC', 'RECONCILIATION_FAILED') })
      dataRoute(a, deps, {
        url: '/api/unexpected',
        cacheControl: 'no-store',
        dataSchema: { type: 'object' },
        keyParams: () => ({}),
      }, () => { throw new Error('relation "predictions" does not exist') })
    },
  })
  return { app, cache: cache, meta, get calls() { return state.calls } } as Harness
}

describe('meta is on every success, and it is not the handler\'s job (API-002)', () => {
  it('wraps the handler\'s data and adds all six meta fields', async () => {
    const h = harness()
    const body = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    expect(body.data).toEqual({ n: 1 })
    expect(Object.keys(body).sort()).toEqual(['data', 'meta'])
    expect(Object.keys(body.meta).sort()).toEqual(
      ['computedAt', 'dataAsOf', 'datasetVersion', 'featureVersion', 'modelVersion', 'stale'])
    await h.app.close()
  })

  it('reports the real versions, not placeholders', async () => {
    const h = harness()
    const { meta } = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    expect(meta.datasetVersion).toBe('ingest-A')
    expect(meta.modelVersion).toBe(MODEL_VERSION)
    expect(meta.featureVersion).toBe('features-X')
    expect(meta.dataAsOf).toBe('2026-09-11')
    expect(meta.stale).toBe(false)
    await h.app.close()
  })

  it('reports stale when the newest bar is behind (PRD.md §6 rule 4)', async () => {
    const h = harness({
      facts: async () => ({ datasetVersion: 'ingest-A', newestBar: '2026-09-07' }),
      today: () => '2026-09-11',
    })
    const { meta } = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    expect(meta.stale).toBe(true)
    await h.app.close()
  })

  it('a handler cannot send a response, so it cannot send one without meta', () => {
    // Structural, not behavioural: `DataHandler` returns `data` and is handed no `reply`.
    // If this ever compiles with a second parameter, the guarantee has been given away.
    const source = dataRoute.toString()
    expect(source).toContain('data: await handler(request)')
    expect(source).toContain('meta')
  })

  it('sets Cache-Control and an ETag on a cacheable route (API.md §6)', async () => {
    const h = harness()
    const res = await h.app.inject({ method: 'GET', url: '/api/probe' })
    expect(res.headers['cache-control']).toBe('public, max-age=60')
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{16}"$/)
    await h.app.close()
  })

  it('answers 304 to a matching If-None-Match without recomputing', async () => {
    const h = harness()
    const first = await h.app.inject({ method: 'GET', url: '/api/probe' })
    const etag = first.headers.etag as string
    const second = await h.app.inject({
      method: 'GET', url: '/api/probe', headers: { 'if-none-match': etag },
    })
    expect(second.statusCode).toBe(304)
    expect(second.body).toBe('')
    await h.app.close()
  })
})

describe('the cache key includes the versions (API-002 acceptance)', () => {
  const V: CacheVersions = {
    datasetVersion: 'ingest-A', modelVersion: 'model-v1', featureVersion: 'features-v1',
  }

  it('changes when the dataset version changes', () => {
    expect(cacheKey(V, '/api/x', { t: 'NVDA' }))
      .not.toBe(cacheKey({ ...V, datasetVersion: 'ingest-B' }, '/api/x', { t: 'NVDA' }))
  })

  it('changes when the model version changes', () => {
    expect(cacheKey(V, '/api/x', { t: 'NVDA' }))
      .not.toBe(cacheKey({ ...V, modelVersion: 'model-v2' }, '/api/x', { t: 'NVDA' }))
  })

  it('changes when the feature version changes', () => {
    expect(cacheKey(V, '/api/x', { t: 'NVDA' }))
      .not.toBe(cacheKey({ ...V, featureVersion: 'features-v2' }, '/api/x', { t: 'NVDA' }))
  })

  it('changes with the route and with any keyed parameter', () => {
    expect(cacheKey(V, '/api/x')).not.toBe(cacheKey(V, '/api/y'))
    expect(cacheKey(V, '/api/x', { t: 'NVDA' })).not.toBe(cacheKey(V, '/api/x', { t: 'AMD' }))
  })

  it('does NOT change with parameter order — same request, one entry', () => {
    expect(cacheKey(V, '/api/x', { a: 1, b: 2 })).toBe(cacheKey(V, '/api/x', { b: 2, a: 1 }))
  })

  it('gives the ETag the same sensitivity, because it is derived from the key', () => {
    expect(etagFor(cacheKey(V, '/api/x')))
      .not.toBe(etagFor(cacheKey({ ...V, datasetVersion: 'ingest-B' }, '/api/x')))
  })

  it('serves a warm answer, then a fresh one after the dataset version moves', async () => {
    // The failure this whole design exists to prevent: an answer computed before a
    // re-ingest, still being served afterwards.
    let version = 'ingest-A'
    const h = harness({ facts: async () => ({ datasetVersion: version, newestBar: '2026-09-11' }) })

    expect((await h.app.inject({ method: 'GET', url: '/api/probe' })).json().data).toEqual({ n: 1 })
    expect((await h.app.inject({ method: 'GET', url: '/api/probe' })).json().data).toEqual({ n: 1 })
    expect(h.calls).toBe(1)          // warm

    version = 'ingest-B'
    h.meta.invalidate()
    const after = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    expect(after.meta.datasetVersion).toBe('ingest-B')
    expect(after.data).toEqual({ n: 2 })   // recomputed, not served from the old generation
    await h.app.close()
  })

  it('keeps `computedAt` from the computation, not the moment it was served', async () => {
    const h = harness()
    const a = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    const b = (await h.app.inject({ method: 'GET', url: '/api/probe' })).json()
    expect(b.meta.computedAt).toBe(a.meta.computedAt)
    await h.app.close()
  })

  it('does not collide across different keyed parameters', async () => {
    const h = harness()
    const a = (await h.app.inject({ method: 'GET', url: '/api/probe?q=one' })).json()
    const b = (await h.app.inject({ method: 'GET', url: '/api/probe?q=two' })).json()
    expect(a.data).not.toEqual(b.data)
    await h.app.close()
  })
})

describe('the LRU (ADR-005)', () => {
  const V: CacheVersions = { datasetVersion: 'd', modelVersion: 'm', featureVersion: 'f' }
  const k = (n: number) => cacheKey(V, '/r', { n })

  it('returns what it stored, and misses what it never had', () => {
    const lru = new Lru<number>()
    lru.set(k(1), 10)
    expect(lru.get(k(1))).toBe(10)
    expect(lru.get(k(2))).toBeUndefined()
    expect(lru.stats()).toMatchObject({ hits: 1, misses: 1 })
  })

  it('evicts the least recently USED, not the least recently inserted', () => {
    const lru = new Lru<number>({ max: 2 })
    lru.set(k(1), 1)
    lru.set(k(2), 2)
    lru.get(k(1))          // 1 is now the most recent
    lru.set(k(3), 3)       // evicts 2
    expect(lru.get(k(1))).toBe(1)
    expect(lru.get(k(2))).toBeUndefined()
    expect(lru.get(k(3))).toBe(3)
    expect(lru.stats().evictions).toBe(1)
  })

  it('expires on the TTL and drops the entry rather than refreshing it', () => {
    let now = 0
    const lru = new Lru<number>({ ttlMs: 1000, now: () => now })
    lru.set(k(1), 1)
    now = 999
    expect(lru.get(k(1))).toBe(1)
    now = 1000
    expect(lru.get(k(1))).toBeUndefined()
    expect(lru.stats()).toMatchObject({ expired: 1, size: 0 })
  })

  it('never grows past max', () => {
    const lru = new Lru<number>({ max: 3 })
    for (let i = 0; i < 50; i++) lru.set(k(i), i)
    expect(lru.stats().size).toBe(3)
  })

  it('refuses a nonsensical configuration rather than behaving oddly', () => {
    expect(() => new Lru({ max: 0 })).toThrow(/max must be positive/)
    expect(() => new Lru({ ttlMs: 0 })).toThrow(/ttlMs must be positive/)
  })
})

describe('errors are the documented shape (API.md §1)', () => {
  it('serves code, message and detail for a raised ApiError', async () => {
    const h = harness()
    const res = await h.app.inject({ method: 'GET', url: '/api/boom' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({
      error: {
        code: 'TICKER_NOT_ANALYSABLE',
        message: 'WDC tidak dapat dianalisis: status RECONCILIATION_FAILED.',
        detail: { ticker: 'WDC', status: 'RECONCILIATION_FAILED' },
      },
    })
    await h.app.close()
  })

  it('404s an unknown route in the same shape, not Fastify\'s default', async () => {
    const h = harness()
    const res = await h.app.inject({ method: 'GET', url: '/api/nothing' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('NOT_FOUND')
    await h.app.close()
  })

  it('turns an unexpected throw into DATA_UNAVAILABLE without leaking it', async () => {
    // The message names a table. This API is unauthenticated; the original is logged.
    const h = harness()
    const res = await h.app.inject({ method: 'GET', url: '/api/unexpected' })
    expect(res.statusCode).toBe(503)
    expect(res.body).not.toContain('predictions')
    expect(res.body).not.toContain('relation')
    expect(res.json().error.code).toBe('DATA_UNAVAILABLE')
    await h.app.close()
  })

  it('never caches an error response', async () => {
    const h = harness()
    for (const url of ['/api/boom', '/api/nothing', '/api/unexpected']) {
      expect((await h.app.inject({ method: 'GET', url })).headers['cache-control']).toBe('no-store')
    }
    await h.app.close()
  })

  it('omits `detail` rather than sending it null (API.md §7)', () => {
    expect(new ApiError('NOT_FOUND', 'x').body()).toEqual({ error: { code: 'NOT_FOUND', message: 'x' } })
    expect('detail' in new ApiError('NOT_FOUND', 'x').body().error).toBe(false)
  })

  it('maps every documented code to its documented status', () => {
    expect(unknownTicker('ZZZZ').status).toBe(404)
    expect(notAnalysable('WDC', 'INCOMPLETE').status).toBe(409)
    expect(dataUnavailable('x').status).toBe(503)
    expect(new ApiError('RATE_LIMITED', 'x').status).toBe(429)
    expect(new ApiError('VALIDATION_ERROR', 'x').status).toBe(400)
  })

  /**
   * `API.md §1`: `INSUFFICIENT_EVIDENCE` is HTTP 200, returned in `data.evidence`,
   * "never as a bare 4xx". It is the product working — `METHODOLOGY.md §7` declining to
   * claim something — and a client that sees a 4xx renders an error for an honest answer.
   */
  it('REFUSES to build an error out of INSUFFICIENT_EVIDENCE', () => {
    expect(() => new ApiError('INSUFFICIENT_EVIDENCE' as never, 'x'))
      .toThrow(/returned in `data`, never as an error/)
  })
})

describe('meta refuses rather than guessing (API.md §1)', () => {
  it('503s when no ingestion run has completed', async () => {
    const h = harness({ facts: async () => null })
    const res = await h.app.inject({ method: 'GET', url: '/api/probe' })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe('DATA_UNAVAILABLE')
    await h.app.close()
  })

  it('503s when the database probe throws, and does not serve a stale generation', async () => {
    const h = harness({ facts: () => Promise.reject(new Error('ECONNREFUSED')) })
    expect((await h.app.inject({ method: 'GET', url: '/api/probe' })).statusCode).toBe(503)
    await h.app.close()
  })

  it('caches the facts so a warm request makes no database round trip', async () => {
    let reads = 0
    const h = harness({ facts: async () => { reads++; return FACTS } })
    await h.app.inject({ method: 'GET', url: '/api/probe' })
    await h.app.inject({ method: 'GET', url: '/api/probe?q=x' })
    expect(reads).toBe(1)
    await h.app.close()
  })
})

describe('health is deliberately outside the envelope (API-001, API-002)', () => {
  it('has no meta, because meta comes from the database it reports on', async () => {
    const h = harness()
    const body = (await h.app.inject({ method: 'GET', url: '/api/health' })).json()
    expect(body.meta).toBeUndefined()
    expect(body.data).toBeUndefined()
    expect(body.status).toBe('ok')
    await h.app.close()
  })
})
