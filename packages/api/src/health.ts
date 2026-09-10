import { freshness, STALE_AFTER_CLOSES, type Freshness } from '@sahamz/core'

/**
 * `GET /api/health` (API-001). `API.md §5`, `ARCHITECTURE.md §7`.
 *
 *     {status, version, uptime, checks: {database, dataFreshness, provider}}
 *     503 when the database is unreachable or the newest bar is older than two
 *     expected trading closes.
 *
 * ⚠ **THE PROVIDER CHECK MUST NOT CALL THE PROVIDER, AND THIS IS NOT A SHORTCUT.**
 * Tiingo's free tier is **50 requests per hour** (`DATA-009`), which is the budget the
 * entire ingestion pipeline runs on. A health endpoint is polled — by the deploy gate
 * (`DEPLOY-006`), by systemd, by an uptime monitor, potentially every few seconds. One
 * live provider call per health check would drain the hour's quota in minutes and take
 * down ingestion, so the endpoint whose job is reporting outages would be causing one.
 *
 * So `provider` reports **configuration**, which is what can be known for free: which
 * provider is selected and whether its credential is present. It is `warn`, never `fail`
 * — a missing token breaks the next ingestion run, not the API serving stored data, and
 * 503ing the site for it would take the dashboard down over a job's problem. Whether the
 * provider actually answers is what `ingestion_runs` records, and `/api/data-status`
 * (`API-006`) reads those rows: operational truth from the same records the UI shows.
 *
 * NO ENVELOPE HERE, DELIBERATELY. `API.md §1` puts `meta` on every successful response,
 * and `meta.datasetVersion` and `dataAsOf` are read FROM THE DATABASE. The one endpoint
 * that must answer while the database is down cannot carry an envelope that can only be
 * filled while it is up. `API-002` owns the envelope for every other route.
 *
 * NO SECRETS, EVER (`ARCHITECTURE.md §7`): no connection string, no token, not even its
 * length. `tokenPresent` is a boolean.
 */

export type CheckStatus = 'ok' | 'warn' | 'fail'

export interface DatabaseCheck {
  readonly status: CheckStatus
  readonly latencyMs: number
  /** Present only when the probe failed. The message, never the connection string. */
  readonly error?: string
}

export interface DataFreshnessCheck extends Partial<Freshness> {
  readonly status: CheckStatus
  /** The threshold this was judged against, so a reader need not know it. */
  readonly staleAfterCloses: number
  readonly error?: string
}

export interface ProviderCheck {
  readonly status: CheckStatus
  readonly configured: string
  /** Whether a credential exists. NEVER the credential, and never its length. */
  readonly tokenPresent: boolean
  readonly note: string
}

export interface Health {
  readonly status: 'ok' | 'degraded' | 'unhealthy'
  readonly version: string
  readonly uptimeSeconds: number
  readonly checks: {
    readonly database: DatabaseCheck
    readonly dataFreshness: DataFreshnessCheck
    readonly provider: ProviderCheck
  }
}

/** What the newest bar probe returns. `null` means the table is empty, not unreachable. */
export interface NewestBar {
  readonly date: string | null
}

export interface HealthDeps {
  /** Reads `max(date)` from `price_bars`. Rejecting means the database is unreachable. */
  readonly newestBar: () => Promise<NewestBar>
  /** Today, `YYYY-MM-DD`. Injected so the check is testable without freezing a clock. */
  readonly today: () => string
  readonly uptimeSeconds: () => number
  readonly version: string
  readonly provider: { readonly name: string; readonly tokenPresent: boolean }
  /** Injected only so tests do not have to wait for real elapsed time. */
  readonly now?: () => number
}

/**
 * Runs the three checks and decides the overall status.
 *
 *   `unhealthy` → 503. The database is unreachable, or the data is stale.
 *   `degraded`  → 200. Something is worth an operator's attention but the API is serving
 *                 correct, current data. A warn must never take the site down.
 *   `ok`        → 200.
 *
 * It does not throw. An endpoint that reports failures by failing tells a monitor only
 * that something is wrong, and this one is supposed to say which thing.
 */
export async function checkHealth(deps: HealthDeps): Promise<Health> {
  const clock = deps.now ?? (() => Date.now())
  const started = clock()

  let database: DatabaseCheck
  let dataFreshness: DataFreshnessCheck
  try {
    const { date } = await deps.newestBar()
    database = { status: 'ok', latencyMs: clock() - started }
    dataFreshness = date === null
      // Reachable but empty. Not `stale: false`, which would read as "data is current"
      // for a database with no data in it at all (`PRD.md §6` rule 5: never fabricate).
      ? {
          status: 'fail',
          staleAfterCloses: STALE_AFTER_CLOSES,
          error: 'no bars in price_bars — the database is reachable but has no data',
        }
      : freshnessCheck(date, deps.today())
  } catch (cause) {
    database = {
      status: 'fail',
      latencyMs: clock() - started,
      error: cause instanceof Error ? cause.message : String(cause),
    }
    // Unknown, and said so. Reporting `stale: false` here would let a monitor read a
    // database outage as fresh data.
    dataFreshness = {
      status: 'fail',
      staleAfterCloses: STALE_AFTER_CLOSES,
      error: 'not determined — the database probe failed',
    }
  }

  const provider: ProviderCheck = {
    status: deps.provider.tokenPresent || deps.provider.name === 'mock' ? 'ok' : 'warn',
    configured: deps.provider.name,
    tokenPresent: deps.provider.tokenPresent,
    note: 'configuration only — the provider is never called from a health check',
  }

  const unhealthy = database.status === 'fail' || dataFreshness.status === 'fail'
  const degraded = provider.status === 'warn'

  return {
    status: unhealthy ? 'unhealthy' : degraded ? 'degraded' : 'ok',
    version: deps.version,
    uptimeSeconds: deps.uptimeSeconds(),
    checks: { database, dataFreshness, provider },
  }
}

function freshnessCheck(newestBar: string, today: string): DataFreshnessCheck {
  const f = freshness(newestBar, today)
  return { status: f.stale ? 'fail' : 'ok', staleAfterCloses: STALE_AFTER_CLOSES, ...f }
}

/**
 * 503 when unhealthy, 200 otherwise. `API.md §5`.
 *
 * Typed as the literal union rather than `number` so the two codes here and the two
 * response schemas in `server.ts` cannot drift apart: adding a third outcome stops
 * compiling until its schema is declared, which is what keeps an undeclared body — the
 * kind that carries error strings — off the wire.
 */
export function healthStatusCode(health: Health): 200 | 503 {
  return health.status === 'unhealthy' ? 503 : 200
}
