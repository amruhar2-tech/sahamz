import pg from 'pg'
import { loadConfig, redact } from '@sahamz/config'
import { FEATURE_VERSION } from '@sahamz/core'
import { buildServer } from './server.js'
import { Lru } from './cache.js'
import { MetaSource, type Envelope, type MetaFacts } from './meta.js'
import { dataRoute } from './routes.js'
import {
  dashboard, stockHeader, STOCKS_SCHEMA,
  STOCK_HEADER_SCHEMA, STOCK_HEADER_REQUEST_SCHEMA,
} from './stocks.js'
import {
  analysis, analysisQueryOf, ANALYSIS_REQUEST_SCHEMA, ANALYSIS_SCHEMA,
} from './analysis.js'
import {
  bars, indicators, BARS_SCHEMA, BARS_REQUEST_SCHEMA,
  INDICATORS_SCHEMA, INDICATORS_REQUEST_SCHEMA,
  type Basis, type Timeframe,
} from './bars.js'
import { performance, PERFORMANCE_SCHEMA } from './performance.js'
import { methodology, METHODOLOGY_SCHEMA } from './methodology.js'
import { dataStatus, DATA_STATUS_SCHEMA } from './datastatus.js'
import {
  predictions, predictionsKeyParams, predictionsQueryOf, PREDICTIONS_REQUEST_SCHEMA, PREDICTIONS_SCHEMA,
} from './predictions.js'

/**
 * The process (API-001). The ONLY place the real world is wired in: config from the
 * environment, a database pool, and the clock. Everything else takes them as arguments.
 *
 * `ARCHITECTURE.md §2`: one Fastify process, ~180 MB. No worker, no scheduler — the jobs
 * are CLI commands in the same image, run by systemd timers (`DEPLOY-005`).
 */

const config = loadConfig()

const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  // The VPS is small (`ARCHITECTURE.md §5`) and the API is read-only against a database
  // that also serves the jobs. A large pool would win nothing and could starve them.
  max: 8,
  connectionTimeoutMillis: 5_000,
  // The SSH tunnel and the container network both drop idle sockets silently, which
  // surfaced in `BACK-*` as ECONNRESET mid-run. Keepalive turns a silent death into a
  // fast failure the health check can report.
  keepAlive: true,
})

/**
 * `meta`'s facts (`API-002`). The newest COMPLETED ingestion run and the newest bar.
 *
 * `status = 'COMPLETED'` is load-bearing, not defensive. `ingestion_runs` holds abandoned
 * `RUNNING` rows from interrupted jobs — ids 9 and 10 on production are two of them — and
 * taking `max(id)` would name a dataset version for a run that never finished, then key
 * the whole cache by it.
 */
const metaSource = new MetaSource({
  facts: async (): Promise<MetaFacts | null> => {
    const { rows } = await pool.query<{ datasetVersion: string; newestBar: string | null }>(
      `SELECT r.dataset_version AS "datasetVersion",
              (SELECT to_char(max(date), 'YYYY-MM-DD') FROM price_bars) AS "newestBar"
         FROM ingestion_runs r
        WHERE r.status = 'COMPLETED'
        ORDER BY r.finished_at DESC NULLS LAST, r.id DESC
        LIMIT 1`)
    const row = rows[0]
    // No completed run, or a completed run over an empty table: either way the API
    // cannot say which dataset it is serving, and inventing one would key every cached
    // answer under a version that does not exist. `MetaSource` turns this into a 503.
    if (row === undefined || row.newestBar === null) return null
    return { datasetVersion: row.datasetVersion, newestBar: row.newestBar }
  },
  featureVersion: FEATURE_VERSION,
  today: () => new Date().toISOString().slice(0, 10),
  nowIso: () => new Date().toISOString(),
})

/** In-process, 5-minute TTL, keyed including the versions (`ARCHITECTURE.md §4`). */
const cache = new Lru<Envelope<unknown>>()

/**
 * Today, UTC, `YYYY-MM-DD`. The ONE clock read on the request path.
 *
 * `ARCHITECTURE.md §2` keeps every date in this project a UTC `YYYY-MM-DD` string; a
 * local-time date would move the eligibility boundary by a day depending on where the
 * process runs, and eligibility is condition 4.
 */
const today = (): string => new Date().toISOString().slice(0, 10)

/** `API.md §5` defaults, in one place so the route and the cache key cannot disagree. */
const barsQueryOf = (
  params: unknown, query: unknown,
): { ticker: string; timeframe: Timeframe; basis: Basis } => ({
  ticker: (params as { ticker?: string }).ticker ?? '',
  timeframe: (query as { timeframe?: Timeframe }).timeframe ?? '1Y',
  // `split_adj` by default (`ADR-021`): the chart is one basis, and reaching the
  // unadjusted tape has to be deliberate.
  basis: (query as { basis?: Basis }).basis ?? 'split_adj',
})

const app = buildServer({
  logger: { level: config.LOG_LEVEL },
  health: {
    newestBar: async () => {
      const { rows } = await pool.query<{ date: string | null }>(
        `SELECT to_char(max(date), 'YYYY-MM-DD') AS date FROM price_bars`)
      return { date: rows[0]?.date ?? null }
    },
    // UTC, and `ARCHITECTURE.md §2` keeps every date in this project a `YYYY-MM-DD`
    // string in UTC. A local-time date would shift the freshness verdict by a day
    // depending on where the process runs.
    today: () => new Date().toISOString().slice(0, 10),
    uptimeSeconds: () => Math.round(process.uptime()),
    version: config.APP_VERSION,
    provider: {
      name: config.MARKET_DATA_PROVIDER,
      tokenPresent: Boolean(config.TIINGO_API_TOKEN),
    },
  },
  // Every data route is registered through `dataRoute` — that is what puts `meta` on the
  // response and the versions in the cache key. A route registered any other way has
  // neither (`API-002`).
  routeDeps: { meta: metaSource, cache },
  routes: (app_, deps) => {
    dataRoute(app_, deps, {
      url: '/api/stocks',
      // `API.md §6`. The dashboard is recomputed once a day; a minute of browser cache
      // costs nothing and the LRU absorbs the rest.
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      dataSchema: STOCKS_SCHEMA,
      // No parameters: one dashboard, one entry per dataset generation.
      keyParams: () => ({}),
    }, () => dashboard(pool, today()))

    // `API.md §3`. Cheap — one indexed lookup and 31 bars — and it is what lets the
    // detail page render its header without asking for the whole dashboard.
    dataRoute(app_, deps, {
      url: '/api/stocks/:ticker',
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      schema: { schema: STOCK_HEADER_REQUEST_SCHEMA },
      dataSchema: STOCK_HEADER_SCHEMA,
      keyParams: (req) => ({ ticker: (req.params as { ticker?: string }).ticker ?? '' }),
    }, (req) => stockHeader(pool, (req.params as { ticker?: string }).ticker ?? ''))

    dataRoute(app_, deps, {
      url: '/api/stocks/:ticker/analysis',
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      schema: { schema: ANALYSIS_REQUEST_SCHEMA },
      dataSchema: ANALYSIS_SCHEMA,
      // Every parameter that changes the answer, and only those. An unkeyed one would
      // serve H=7 from an H=30 entry; an unnecessary one would fragment the cache.
      keyParams: (req) => {
        const q = analysisQueryOf(
          req.params as { ticker?: string },
          req.query as { horizon?: number; target?: number; metric?: string })
        return { ticker: q.ticker, horizon: q.horizon, target: q.target, metric: q.metric }
      },
    }, (req) => analysis(
      pool,
      analysisQueryOf(
        req.params as { ticker?: string },
        req.query as { horizon?: number; target?: number; metric?: string }),
      today()))

    // `API.md §6`: bars change once a day, so a longer browser cache than the analysis.
    dataRoute(app_, deps, {
      url: '/api/stocks/:ticker/bars',
      cacheControl: 'public, max-age=300',
      schema: { schema: BARS_REQUEST_SCHEMA },
      dataSchema: BARS_SCHEMA,
      keyParams: (req) => barsQueryOf(req.params, req.query),
    }, (req) => bars(pool, barsQueryOf(req.params, req.query)))

    dataRoute(app_, deps, {
      url: '/api/stocks/:ticker/indicators',
      cacheControl: 'public, max-age=300',
      schema: { schema: INDICATORS_REQUEST_SCHEMA },
      dataSchema: INDICATORS_SCHEMA,
      keyParams: (req) => {
        const q = req.query as { date?: string }
        return {
          ticker: (req.params as { ticker?: string }).ticker ?? '',
          // `''` rather than omitting: "latest" and an explicit date are different
          // requests and must not share a cache entry.
          date: q.date ?? '',
        }
      },
    }, (req) => {
      const q = req.query as { date?: string }
      return indicators(pool, {
        ticker: (req.params as { ticker?: string }).ticker ?? '',
        ...(q.date === undefined ? {} : { date: q.date }),
      })
    })

    // API-006. `API.md §6`: an hour for the two that change only with a new run or a
    // new engine; `no-store` and no in-process cache for data status, whose flags and
    // reconciliations change without a new dataset version.
    dataRoute(app_, deps, {
      url: '/api/performance',
      cacheControl: 'public, max-age=3600',
      dataSchema: PERFORMANCE_SCHEMA,
      keyParams: () => ({}),
    }, () => performance(pool))

    dataRoute(app_, deps, {
      url: '/api/methodology',
      cacheControl: 'public, max-age=3600',
      dataSchema: METHODOLOGY_SCHEMA,
      keyParams: () => ({}),
    }, () => methodology())

    dataRoute(app_, deps, {
      url: '/api/data-status',
      cacheControl: 'no-store',
      dataSchema: DATA_STATUS_SCHEMA,
      keyParams: () => ({}),
      cacheable: false,
    }, () => dataStatus(pool, today()))

    dataRoute(app_, deps, {
      url: '/api/predictions',
      cacheControl: 'public, max-age=300',
      schema: { schema: PREDICTIONS_REQUEST_SCHEMA },
      dataSchema: PREDICTIONS_SCHEMA,
      // Cursor and limit included: without them the LRU serves page one for every page.
      keyParams: (req) => predictionsKeyParams(predictionsQueryOf(req.query)),
    }, (req) => predictions(pool, predictionsQueryOf(req.query)))
  },
})

app.log.info(redact(config), 'starting api')

// 0.0.0.0 inside the container; nginx on the host proxies to it (`ARCHITECTURE.md §4`,
// `DEPLOYMENT.md §4`). Postgres stays loopback-bound; this does not.
await app.listen({ port: config.API_PORT, host: '0.0.0.0' })

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    // In-flight requests finish first, then the pool closes. systemd sends SIGTERM on
    // every restart and deploy; dropping a response there would show up as a failed
    // health probe during a good deploy (`DEPLOY-006`).
    app.log.info({ signal }, 'shutting down')
    void app.close().then(() => pool.end()).then(() => process.exit(0))
  })
}
