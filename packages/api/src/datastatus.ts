import type pg from 'pg'
import { computeCoverage, deriveTradingDays, freshness } from '@sahamz/core'
import { LATEST_RECONCILIATION } from './reconciliation.js'

/**
 * `GET /api/data-status` (API-006). `API.md §5`, `DATA_INTEGRITY.md`.
 *
 * Per ticker: coverage and its gaps, the newest bar, the latest reconciliation, and every
 * unacknowledged quality flag. **Reported as stored, not smoothed.** On production today
 * that includes GOOGL's latest reconciliation `FAILED` while the ticker is `OK`, and six
 * `BLOCKING` events awaiting `DATA-010` (`HANDOFF.md`). A status page that tidied either
 * away would be the page whose job is honesty about the data being dishonest about it.
 *
 * COVERAGE IS `computeCoverage`, THE FUNCTION THE COVERAGE JOB USES, over the calendar
 * `deriveTradingDays` derives the same way — not a second definition of "missing day".
 *
 * `no-store` and not cached in process (`API.md §6`): reconciliation and flags change
 * without a new dataset version, so a dataset-keyed cache entry could report a flag that
 * was acknowledged minutes ago.
 */

export interface ReconciliationStatus {
  readonly status: string
  readonly runAt: string
  readonly referenceProvider: string
  readonly sampleSize: number
  readonly closeDivergences: number
  readonly volumeDivergences: number
  readonly maxDivergencePct?: number
  readonly maxDivergenceDate?: string
}

export interface OpenFlags { readonly blocking: number; readonly warning: number; readonly info: number }

export interface TickerStatus {
  readonly ticker: string
  readonly status: string
  readonly barCount: number
  readonly firstBar?: string
  readonly lastBar?: string
  /** `PRD.md §6` rule 4, against this ticker's own newest bar. */
  readonly stale?: boolean
  readonly expectedInRange?: number
  readonly coverageRatio?: number
  /** Expected trading days with no bar, over this ticker's own listed span. */
  readonly missing: readonly string[]
  readonly reconciliation?: ReconciliationStatus
  readonly openFlags: OpenFlags
  /** The flags that stop a backtest (`DATA_MODEL.md §7`), listed rather than counted. */
  readonly blocking: readonly { readonly date: string; readonly rule: string }[]
}

export interface IngestionRun {
  readonly id: number
  readonly mode: string
  readonly status: string
  readonly datasetVersion: string
  readonly startedAt: string
  readonly finishedAt?: string
}

export interface DataStatus {
  readonly ingestion: {
    /** The run `meta.datasetVersion` names. */
    readonly lastCompleted?: IngestionRun
    /** The newest run of any status — an abandoned `RUNNING` row shows up here. */
    readonly lastRun?: IngestionRun
    readonly unfinishedRuns: number
  }
  readonly calendar: { readonly tradingDays: number; readonly first?: string; readonly last?: string }
  readonly quarantinedRows: number
  readonly tickers: readonly TickerStatus[]
}

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`
const RUN_COLUMNS = `id, mode, status, dataset_version AS "datasetVersion",
  to_char(started_at AT TIME ZONE 'UTC', ${ISO}) AS "startedAt",
  to_char(finished_at AT TIME ZONE 'UTC', ${ISO}) AS "finishedAt"`

interface RunRow extends Omit<IngestionRun, 'finishedAt'> { readonly finishedAt: string | null }
interface ReconRow extends Omit<ReconciliationStatus, 'maxDivergencePct' | 'maxDivergenceDate'> {
  readonly stockId: number
  readonly maxDivergencePct: number | null
  readonly maxDivergenceDate: string | null
}

export async function dataStatus(pool: pg.Pool, today: string): Promise<DataStatus> {
  const [stocks, dates, recon, flags, lastCompleted, lastRun, unfinished, quarantine] = await Promise.all([
    pool.query<{ id: number; ticker: string; status: string }>(
      `SELECT id, ticker, status FROM stocks WHERE active ORDER BY ticker`),
    pool.query<{ stockId: number; dates: string[] }>(
      `SELECT b.stock_id AS "stockId", array_agg(to_char(b.date, 'YYYY-MM-DD') ORDER BY b.date) AS dates
         FROM price_bars b JOIN stocks s ON s.id = b.stock_id
        WHERE s.active GROUP BY b.stock_id`),
    // "Latest" is defined once, in `reconciliation.ts`, so this page and the badge that
    // links to it name the same run (`UI-008`).
    pool.query<ReconRow>(
      `SELECT r.stock_id AS "stockId", r.status,
              r.reference_provider AS "referenceProvider", r.sample_size AS "sampleSize",
              r.close_divergences AS "closeDivergences", r.volume_divergences AS "volumeDivergences",
              r.max_divergence_pct::float8 AS "maxDivergencePct",
              to_char(r.max_divergence_date, 'YYYY-MM-DD') AS "maxDivergenceDate",
              to_char(r.run_at AT TIME ZONE 'UTC', ${ISO}) AS "runAt"
         FROM ${LATEST_RECONCILIATION} r
        ORDER BY r.stock_id`),
    pool.query<{ stockId: number; severity: string; rule: string; date: string }>(
      `SELECT stock_id AS "stockId", severity, rule, to_char(date, 'YYYY-MM-DD') AS date
         FROM data_quality_events
        WHERE acknowledged_at IS NULL
        ORDER BY stock_id, date, id`),
    // The same ordering `meta` uses, so this names the run `meta.datasetVersion` names.
    pool.query<RunRow>(
      `SELECT ${RUN_COLUMNS} FROM ingestion_runs WHERE status = 'COMPLETED'
        ORDER BY finished_at DESC NULLS LAST, id DESC LIMIT 1`),
    pool.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM ingestion_runs ORDER BY id DESC LIMIT 1`),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ingestion_runs WHERE status <> 'COMPLETED'`),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM data_quarantine`),
  ])

  const tickerOf = new Map(stocks.rows.map((s) => [s.id, s.ticker]))
  const universe = dates.rows.map((r) => ({ ticker: tickerOf.get(r.stockId) ?? '', dates: r.dates }))
  const days = deriveTradingDays(universe)
  const datesById = new Map(dates.rows.map((r) => [r.stockId, r.dates]))
  const reconById = new Map(recon.rows.map((r) => [r.stockId, r]))

  const tickers = stocks.rows.map((stock): TickerStatus => {
    const own = datesById.get(stock.id) ?? []
    const coverage = computeCoverage({ ticker: stock.ticker, dates: own }, days)
    const mine = flags.rows.filter((f) => f.stockId === stock.id)
    const rec = reconById.get(stock.id)
    return {
      ticker: stock.ticker,
      status: stock.status,
      barCount: own.length,
      ...(coverage === null ? {} : {
        firstBar: coverage.firstBar,
        lastBar: coverage.lastBar,
        stale: freshness(coverage.lastBar, today).stale,
        expectedInRange: coverage.expectedInRange,
        coverageRatio: coverage.coverageRatio,
      }),
      missing: coverage?.missing ?? [],
      ...(rec === undefined ? {} : { reconciliation: reconciliationOf(rec) }),
      openFlags: {
        blocking: mine.filter((f) => f.severity === 'BLOCKING').length,
        warning: mine.filter((f) => f.severity === 'WARNING').length,
        info: mine.filter((f) => f.severity === 'INFO').length,
      },
      blocking: mine.filter((f) => f.severity === 'BLOCKING').map((f) => ({ date: f.date, rule: f.rule })),
    }
  })

  const completed = lastCompleted.rows[0]
  const newest = lastRun.rows[0]
  return {
    ingestion: {
      ...(completed === undefined ? {} : { lastCompleted: runOf(completed) }),
      ...(newest === undefined ? {} : { lastRun: runOf(newest) }),
      unfinishedRuns: unfinished.rows[0]?.n ?? 0,
    },
    calendar: {
      tradingDays: days.length,
      ...(days.length === 0 ? {} : { first: days[0]!, last: days[days.length - 1]! }),
    },
    quarantinedRows: quarantine.rows[0]?.n ?? 0,
    tickers,
  }
}

function runOf(r: RunRow): IngestionRun {
  return {
    id: r.id, mode: r.mode, status: r.status, datasetVersion: r.datasetVersion, startedAt: r.startedAt,
    ...(r.finishedAt === null ? {} : { finishedAt: r.finishedAt }),
  }
}

function reconciliationOf(r: ReconRow): ReconciliationStatus {
  return {
    status: r.status, runAt: r.runAt, referenceProvider: r.referenceProvider,
    sampleSize: r.sampleSize, closeDivergences: r.closeDivergences, volumeDivergences: r.volumeDivergences,
    ...(r.maxDivergencePct === null ? {} : { maxDivergencePct: r.maxDivergencePct }),
    ...(r.maxDivergenceDate === null ? {} : { maxDivergenceDate: r.maxDivergenceDate }),
  }
}

const RUN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'mode', 'status', 'datasetVersion', 'startedAt'],
  properties: {
    id: { type: 'integer' }, mode: { type: 'string' }, status: { type: 'string' },
    datasetVersion: { type: 'string' }, startedAt: { type: 'string' }, finishedAt: { type: 'string' },
  },
} as const

export const DATA_STATUS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ingestion', 'calendar', 'quarantinedRows', 'tickers'],
  properties: {
    ingestion: {
      type: 'object',
      additionalProperties: false,
      required: ['unfinishedRuns'],
      properties: { lastCompleted: RUN_SCHEMA, lastRun: RUN_SCHEMA, unfinishedRuns: { type: 'integer' } },
    },
    calendar: {
      type: 'object',
      additionalProperties: false,
      required: ['tradingDays'],
      properties: { tradingDays: { type: 'integer' }, first: { type: 'string' }, last: { type: 'string' } },
    },
    quarantinedRows: { type: 'integer' },
    tickers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ticker', 'status', 'barCount', 'missing', 'openFlags', 'blocking'],
        properties: {
          ticker: { type: 'string' },
          status: { type: 'string' },
          barCount: { type: 'integer' },
          firstBar: { type: 'string' },
          lastBar: { type: 'string' },
          stale: { type: 'boolean' },
          expectedInRange: { type: 'integer' },
          coverageRatio: { type: 'number' },
          missing: { type: 'array', items: { type: 'string' } },
          reconciliation: {
            type: 'object',
            additionalProperties: false,
            required: ['status', 'runAt', 'referenceProvider', 'sampleSize', 'closeDivergences', 'volumeDivergences'],
            properties: {
              status: { type: 'string' },
              runAt: { type: 'string' },
              referenceProvider: { type: 'string' },
              sampleSize: { type: 'integer' },
              closeDivergences: { type: 'integer' },
              volumeDivergences: { type: 'integer' },
              maxDivergencePct: { type: 'number' },
              maxDivergenceDate: { type: 'string' },
            },
          },
          openFlags: {
            type: 'object',
            additionalProperties: false,
            required: ['blocking', 'warning', 'info'],
            properties: { blocking: { type: 'integer' }, warning: { type: 'integer' }, info: { type: 'integer' } },
          },
          blocking: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['date', 'rule'],
              properties: { date: { type: 'string' }, rule: { type: 'string' } },
            },
          },
        },
      },
    },
  },
} as const
