import type pg from 'pg'
import { unknownTicker } from './errors.js'
import {
  evidenceLevel, publishableBaseRates, FEATURE_VERSION,
  type BaseRateCandidate, type EndAboveFlags, type EvidenceLevel, type Interval,
  type TouchFlags,
} from '@sahamz/core'
import { SELECT_OUTCOME_FLAGS } from '@sahamz/db'
import {
  latestReconciliations, RECONCILIATION_SUMMARY_SCHEMA, type ReconciliationSummary,
} from './reconciliation.js'

/**
 * `GET /api/stocks` (API-003). `API.md §2`, `PRD.md §5.1`.
 *
 * One request renders the whole dashboard: twelve rows, each with its identity, its last
 * price, and **the published claim — the base rate** — with its horizon, its effective
 * sample size and its interval.
 *
 * THERE IS NO `directionScore` AND NO `headline` ON THIS ENDPOINT (`ADR-019`), AND NO
 * CONDITIONAL FIGURE AT ALL (`PRD.md §6` rule 6). `ADR-018` retired the conditional claim
 * after Phase 5 measured it at −5.09% skill against exactly the number served here. The
 * most likely way it comes back is a dashboard column that still has a slot for it, so
 * the slot does not exist: the conditional figure lives in `API.md §4`'s `conditional`
 * block, on the detail page, below the fold.
 *
 * THE BASE RATE IS COMPUTED BY `publishableBaseRates` AND NOT IN SQL. Aggregating it in
 * the query would be a second implementation of the number that IS the product, and
 * `ADR-020` retired the `base_rates` view for being exactly that — one that had never
 * been measured and read 7.35pp off on PLTR. So the rows are loaded and handed to the one
 * function the backtest and the detail page also use. Measured on production: 288 ms for
 * all twelve tickers over 81,716 eligible rows, cached for five minutes
 * (`ARCHITECTURE.md §4`), against `PERF-002`'s 2 s budget.
 *
 * The rows are NARROW — no feature vector. A base rate is unconditional: it does not look
 * at what a day looked like, only at what followed it. `BaseRateCandidate` is that
 * minimum, so ten `double precision` columns per row are not carried across the process
 * boundary to be ignored.
 */

/** The dashboard's cell. `API.md §4`'s defaults, so the row and the detail page agree. */
export const DASHBOARD_HORIZON = 30
export const DASHBOARD_TARGET = 0.05
export const DASHBOARD_METRIC = 'touch' as const
const DASHBOARD_FLAG = 'touchUp5' as const

export interface DashboardQuote {
  readonly price: number
  readonly change: number
  readonly changePercent: number
  /** The close this came from. `YYYY-MM-DD`; the bar date, not a wall-clock instant. */
  readonly asOf: string
  readonly marketState: 'CLOSED'
  /** `eod_close` — see `quoteOf`. Never `tiingo`, which would imply a live feed. */
  readonly source: 'eod_close'
}

export interface DashboardProbability {
  readonly value: number
  readonly target: number
  readonly horizonDays: number
  readonly metric: 'touch'
  readonly sampleSize: number
  readonly effectiveSampleSize: number
  readonly nEffUnit: 'disjoint_window'
  readonly ci: Interval
  readonly basis: 'base_rate'
}

export interface DashboardSignal {
  /** Absent when evidence is `INSUFFICIENT` — not null (`METHODOLOGY.md §7`). */
  readonly probability?: DashboardProbability
  readonly evidence: EvidenceLevel
}

export interface DashboardRow {
  readonly ticker: string
  readonly name: string
  readonly exchange: string
  readonly currency: string
  readonly status: string
  /**
   * The latest reconciliation, `{ status, runAt }` (`UI-008`). Absent when the stock has
   * never been reconciled. Reported, not acted on: a `FAILED` run does not touch `signal`,
   * because `status` is what gates analysis (`ADR-014`).
   */
  readonly reconciliation?: ReconciliationSummary
  /** Absent when there is no bar yet. */
  readonly quote?: DashboardQuote
  /** Absent when the stock is not analysable — `status` says why. */
  readonly signal?: DashboardSignal
  /** Up to 30 `sa_close`, oldest first. The adjusted series, per `METHODOLOGY.md §1`. */
  readonly sparkline: readonly number[]
}

interface StockRow {
  readonly id: number
  readonly ticker: string
  readonly name: string
  readonly exchange: string
  readonly currency: string
  readonly status: string
}

interface BarRow {
  readonly stockId: number
  readonly date: string
  readonly saClose: number
  readonly rawClose: number
}

/**
 * One eligible row, flat, exactly as the nine shared aliases produce it.
 *
 * The row IS the outcome: `SELECT_OUTCOME_FLAGS` selects the columns under the names
 * `core` already keys `TouchFlags` and `EndAboveFlags` by, so `outcome: row` is a
 * structural fact and not a mapping that could be written wrongly. This is
 * `rowToCandidate`'s trick without the feature vector the base rate does not need.
 */
type OutcomeRow = {
  readonly stockId: number
  readonly barIndex: number
  readonly endDate: string
} & TouchFlags & EndAboveFlags

/**
 * The whole dashboard, in three queries.
 *
 * Three rather than one per ticker: twelve round trips would be twelve times the latency
 * for the same rows, and the pool is capped at 8 connections (`main.ts`) so they would
 * not even be parallel.
 */
export async function dashboard(pool: pg.Pool, today: string): Promise<DashboardRow[]> {
  void today
  const { rows: stocks } = await pool.query<StockRow>(
    `SELECT id, ticker, name, exchange, currency, status
       FROM stocks WHERE active ORDER BY ticker`)
  if (stocks.length === 0) return []

  const ids = stocks.map((s) => s.id)

  // Last 31 closes per stock: 30 for the sparkline plus the one before them, which is
  // what makes the oldest point's change computable. `raw` for the quote and `sa_*` for
  // the sparkline, labelled per series — `API.md §5` forbids mixing them, because the
  // adjusted series is a different number from the price that was quoted on the day.
  const { rows: bars } = await pool.query<BarRow>(
    `SELECT stock_id AS "stockId", to_char(date, 'YYYY-MM-DD') AS date,
            sa_close::float8 AS "saClose", close::float8 AS "rawClose"
       FROM (SELECT b.*, row_number() OVER (PARTITION BY stock_id ORDER BY date DESC) AS rn
               FROM price_bars b WHERE b.stock_id = ANY($1::int[])) ranked
      WHERE rn <= 31
      ORDER BY stock_id, date`, [ids])

  // Every eligible row for the dashboard's horizon, narrow. The SQL predicate mirrors
  // conditions 2 and 4 purely so 46 years of history does not cross the boundary in full;
  // `eligibleCandidates` re-asserts both inside `publishableBaseRates`, so a mistake here
  // can make the pool smaller, never leakier (`similarity.ts`'s header).
  const { rows: outcomes } = await pool.query<OutcomeRow>(
    `SELECT f.stock_id AS "stockId", f.bar_index AS "barIndex",
            to_char(o.end_date, 'YYYY-MM-DD') AS "endDate",
            ${SELECT_OUTCOME_FLAGS}
       FROM features f
       JOIN outcomes o
         ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $2
      WHERE f.stock_id = ANY($1::int[])
        AND f.feature_version = $3
        AND f.bar_index >= 500
        AND o.end_date < $4::date`,
    [ids, DASHBOARD_HORIZON, FEATURE_VERSION, today])

  // EACH STOCK'S OWN LATEST FEATURE DATE, and this is a consistency requirement rather
  // than a refinement. `/api/stocks/:t/analysis` anchors to the newest bar that HAS a
  // feature vector, because the analysis conditions on one. If the dashboard anchored to
  // today instead, the same ticker's base rate would carry a different `n` on the two
  // screens — production was three weekdays stale while this was written and the two
  // read 6,419 and 6,418. The same number shown twice has to be the same number.
  const { rows: asOfRows } = await pool.query<{ stockId: number; asOf: string }>(
    `SELECT stock_id AS "stockId", to_char(max(date), 'YYYY-MM-DD') AS "asOf"
       FROM features WHERE stock_id = ANY($1::int[]) AND feature_version = $2
      GROUP BY stock_id`, [ids, FEATURE_VERSION])
  const asOfById = new Map(asOfRows.map((r) => [r.stockId, r.asOf]))
  const reconById = await latestReconciliations(pool, ids)

  const barsById = groupBy(bars, (b) => b.stockId)
  const outcomesById = groupBy(outcomes, (o) => o.stockId)

  return stocks.map((stock) => {
    const own = barsById.get(stock.id) ?? []
    const quote = quoteOf(own)
    const sparkline = own.slice(-30).map((b) => b.saClose)
    const reconciliation = reconById.get(stock.id)
    return {
      ticker: stock.ticker,
      name: stock.name,
      exchange: stock.exchange,
      currency: stock.currency.trim(),
      status: stock.status,
      ...(reconciliation === undefined ? {} : { reconciliation }),
      ...(quote === null ? {} : { quote }),
      ...(signalOf(
        stock,
        (outcomesById.get(stock.id) ?? []).map(toBaseRateCandidate),
        asOfById.get(stock.id)) ?? {}),
      sparkline,
    }
  })
}

/**
 * The last close, presented as what it is.
 *
 * ⚠ **THIS IS NOT THE DELAYED QUOTE `PRD.md §2` DESCRIBES, AND IT DOES NOT PRETEND TO
 * BE.** No quote feed exists in this repository and no task creates one. `API.md §2`'s
 * example carries `delayMinutes: 15` and `source: "tiingo"`; filling those from an
 * end-of-day bar would be inventing a number, which `PRD.md`'s first rule forbids. So
 * `source` is `eod_close`, `marketState` is `CLOSED`, `asOf` is the bar's own date, and
 * **`delayMinutes` is absent** rather than zero (`API.md §7`: absent ≠ zero).
 *
 * ⚠ **`price` IS RAW AND `change` IS `split_adj`, AND THAT IS NOT AN INCONSISTENCY**
 * (`ADR-021`). A price is what a share changed hands at — `raw`'s one job. A change is a
 * comparison of two days, which is a path however short, and on a split date the raw
 * comparison reports **−89.9%** for NVDA's 2024-06-10 10:1 as if the stock had collapsed.
 * At the newest bar the two series are equal by construction — the cumulative factor
 * starts at 1.0 walking newest → oldest — so this changes no number today and prevents a
 * wrong one on the next split date. The sparkline is `sa_close` for the same reason.
 */
function quoteOf(bars: readonly BarRow[]): DashboardQuote | null {
  const last = bars[bars.length - 1]
  if (last === undefined) return null
  const previous = bars[bars.length - 2]
  const change = previous === undefined ? 0 : last.saClose - previous.saClose
  return {
    price: last.rawClose,
    change,
    changePercent: previous === undefined || previous.saClose === 0
      ? 0
      : change / previous.saClose,
    asOf: last.date,
    marketState: 'CLOSED',
    source: 'eod_close',
  }
}

/**
 * The published claim for one stock, or nothing.
 *
 * `signal` is ABSENT for a stock that is not `OK` — `status` already says why, and a
 * signal computed from data that failed reconciliation would be a number the data
 * contract refuses to stand behind (`API.md §1`, `TICKER_NOT_ANALYSABLE`).
 *
 * `probability` is ABSENT below the evidence gate, with `evidence: "INSUFFICIENT"` kept
 * so the row can still say why. Not null, not zero — `METHODOLOGY.md §7`: the number does
 * not reach the DOM, so it does not reach the payload either.
 */
function signalOf(
  stock: StockRow, candidates: readonly BaseRateCandidate[], asOf: string | undefined,
): { signal: DashboardSignal } | null {
  if (stock.status !== 'OK') return null
  // No feature row at all: the stock cannot be analysed, and `INSUFFICIENT` is the
  // honest report rather than a base rate computed against an invented cutoff.
  if (asOf === undefined) return { signal: { evidence: evidenceLevel(0) } }
  // No eligible history at all: `publishableBaseRates` refuses rather than reporting
  // zero, and a dashboard row is not the place to surface that as an outage.
  if (candidates.length === 0) {
    return { signal: { evidence: evidenceLevel(0) } }
  }

  const published = publishableBaseRates(candidates, asOf, DASHBOARD_HORIZON)
  const cell = published.touch.find((c) => c.flag === DASHBOARD_FLAG)
  if (cell === undefined || cell.ci === null || published.evidence === 'INSUFFICIENT') {
    return { signal: { evidence: 'INSUFFICIENT' } }
  }

  return {
    signal: {
      evidence: published.evidence,
      probability: {
        value: cell.pHat,
        target: DASHBOARD_TARGET,
        horizonDays: DASHBOARD_HORIZON,
        metric: DASHBOARD_METRIC,
        sampleSize: cell.n,
        effectiveSampleSize: cell.nEff,
        nEffUnit: cell.unit,
        ci: cell.ci,
        basis: 'base_rate',
      },
    },
  }
}

/**
 * One flat row to the shape the base rate consumes.
 *
 * `outcome: row` rather than a nine-field object literal, for the reason in `OutcomeRow`:
 * a hand-written mapping is where a touch flag gets to wear an ending label
 * (`METHODOLOGY.md §5.1`). `bar_index` arrives as a number here, but `Number()` is kept
 * because node-postgres hands back `bigint` and `numeric` as STRINGS and a widened column
 * would otherwise compare as one.
 */
const toBaseRateCandidate = (row: OutcomeRow): BaseRateCandidate => ({
  barIndex: Number(row.barIndex),
  endDate: row.endDate,
  outcome: row,
})

function groupBy<T>(rows: readonly T[], key: (row: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>()
  for (const row of rows) {
    const k = key(row)
    const list = out.get(k)
    if (list === undefined) out.set(k, [row])
    else list.push(row)
  }
  return out
}

/**
 * `GET /api/stocks/:ticker` (`API.md §3`) — "Identity, quote, latest indicators, data
 * status. Cheap; feeds the header."
 *
 * IT WAS SPECIFIED AND NEVER BUILT. `API-001` … `API-007` register four routes and this
 * is not one of them; `UI-004`'s section 1 is identity, price, quote badge and sparkline,
 * and none of that is on `/analysis`. Found by building the detail page.
 *
 * The alternative was to have the detail page fetch `/api/stocks` and pick one row out of
 * twelve — which computes twelve base rates over ~82,000 eligible rows to render a name
 * and a price. This is one indexed lookup and 31 bars.
 *
 * LATEST INDICATORS ARE NOT HERE, deliberately. `§5` gives them their own endpoint and
 * `API-005` built it; serving them twice would be two shapes for one row, and the
 * technical drawer that wants them is a different part of the page from the header.
 */
export interface StockHeader {
  readonly ticker: string
  readonly name: string
  readonly exchange: string
  readonly currency: string
  readonly status: string
  /** The same summary as the dashboard row (`UI-008`). Absent if never reconciled. */
  readonly reconciliation?: ReconciliationSummary
  readonly quote?: DashboardQuote
  readonly sparkline: readonly number[]
  /** The newest bar for THIS stock. `PRD.md §6` rule 4 reports staleness against it. */
  readonly lastBar?: string
  readonly firstBar?: string
  readonly barCount: number
}

export async function stockHeader(pool: pg.Pool, ticker: string): Promise<StockHeader> {
  const { rows: [stock] } = await pool.query<StockRow & {
    firstBar: string | null; lastBar: string | null
  }>(
    `SELECT id, ticker, name, exchange, currency, status,
            to_char(first_bar, 'YYYY-MM-DD') AS "firstBar",
            to_char(last_bar,  'YYYY-MM-DD') AS "lastBar"
       FROM stocks WHERE ticker = $1 AND active`, [ticker])
  if (stock === undefined) throw unknownTicker(ticker)

  const { rows: bars } = await pool.query<BarRow>(
    `SELECT stock_id AS "stockId", to_char(date, 'YYYY-MM-DD') AS date,
            sa_close::float8 AS "saClose", close::float8 AS "rawClose"
       FROM (SELECT b.*, row_number() OVER (ORDER BY date DESC) AS rn
               FROM price_bars b WHERE b.stock_id = $1) ranked
      WHERE rn <= 31
      ORDER BY date`, [stock.id])

  const { rows: [counted] } = await pool.query<{ barCount: number }>(
    `SELECT count(*)::int AS "barCount" FROM price_bars WHERE stock_id = $1`, [stock.id])
  const barCount = counted?.barCount ?? 0
  const reconciliation = (await latestReconciliations(pool, [stock.id])).get(stock.id)

  const quote = quoteOf(bars)
  return {
    ticker: stock.ticker,
    name: stock.name,
    exchange: stock.exchange,
    // `character(3)` is space-padded in Postgres.
    currency: stock.currency.trim(),
    status: stock.status,
    ...(reconciliation === undefined ? {} : { reconciliation }),
    ...(quote === null ? {} : { quote }),
    sparkline: bars.slice(-30).map((b) => b.saClose),
    ...(stock.lastBar === null ? {} : { lastBar: stock.lastBar }),
    ...(stock.firstBar === null ? {} : { firstBar: stock.firstBar }),
    barCount,
  }
}

export const STOCK_HEADER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'name', 'exchange', 'currency', 'status', 'sparkline', 'barCount'],
  properties: {
    ticker: { type: 'string' }, name: { type: 'string' },
    exchange: { type: 'string' }, currency: { type: 'string' },
    status: { type: 'string' },
    reconciliation: RECONCILIATION_SUMMARY_SCHEMA,
    quote: {
      type: 'object', additionalProperties: false,
      required: ['price', 'change', 'changePercent', 'asOf', 'marketState', 'source'],
      properties: {
        price: { type: 'number' }, change: { type: 'number' },
        changePercent: { type: 'number' }, asOf: { type: 'string' },
        marketState: { type: 'string' }, source: { type: 'string' },
      },
    },
    sparkline: { type: 'array', items: { type: 'number' } },
    lastBar: { type: 'string' }, firstBar: { type: 'string' },
    barCount: { type: 'integer' },
  },
} as const

export const STOCK_HEADER_REQUEST_SCHEMA = {
  params: {
    type: 'object', required: ['ticker'],
    properties: { ticker: { type: 'string', pattern: '^[A-Z]{1,6}$' } },
  },
} as const

/**
 * The response schema for `GET /api/stocks`.
 *
 * `additionalProperties: false` throughout, and `probability` / `signal` / `quote` are
 * NOT in any `required` list — that is what lets them be genuinely absent rather than
 * present-and-null. Fastify strips what is not declared, so the retired fields
 * (`directionScore`, `headline`) cannot reappear on the wire even if something upstream
 * started producing them: they have no place to land (`ADR-019`).
 */
export const STOCKS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['ticker', 'name', 'exchange', 'currency', 'status', 'sparkline'],
    properties: {
      ticker: { type: 'string' },
      name: { type: 'string' },
      exchange: { type: 'string' },
      currency: { type: 'string' },
      status: { type: 'string' },
      reconciliation: RECONCILIATION_SUMMARY_SCHEMA,
      quote: {
        type: 'object',
        additionalProperties: false,
        required: ['price', 'change', 'changePercent', 'asOf', 'marketState', 'source'],
        properties: {
          price: { type: 'number' },
          change: { type: 'number' },
          changePercent: { type: 'number' },
          asOf: { type: 'string' },
          marketState: { type: 'string' },
          source: { type: 'string' },
        },
      },
      signal: {
        type: 'object',
        additionalProperties: false,
        required: ['evidence'],
        properties: {
          evidence: { type: 'string', enum: ['STRONG', 'LIMITED', 'INSUFFICIENT'] },
          probability: {
            type: 'object',
            additionalProperties: false,
            required: [
              'value', 'target', 'horizonDays', 'metric',
              'sampleSize', 'effectiveSampleSize', 'nEffUnit', 'ci', 'basis',
            ],
            properties: {
              value: { type: 'number' },
              target: { type: 'number' },
              horizonDays: { type: 'integer' },
              metric: { type: 'string', enum: ['touch'] },
              sampleSize: { type: 'integer' },
              effectiveSampleSize: { type: 'integer' },
              nEffUnit: { type: 'string', enum: ['disjoint_window'] },
              ci: {
                type: 'object',
                additionalProperties: false,
                required: ['low', 'high'],
                properties: { low: { type: 'number' }, high: { type: 'number' } },
              },
              basis: { type: 'string', enum: ['base_rate'] },
            },
          },
        },
      },
      sparkline: { type: 'array', items: { type: 'number' } },
    },
  },
} as const
