import type pg from 'pg'
import { FEATURE_VERSION } from '@sahamz/core'
import { notAnalysable, unknownTicker } from './errors.js'

/**
 * `GET /api/stocks/:ticker/bars` and `/indicators` (API-005). `API.md §5`.
 *
 * ONE CHART, ONE BASIS (`ADR-021`). Candles, volume and every overlay are `split_adj`.
 * `METHODOLOGY.md §1` originally sent chart candles to `raw`; on production that draws an
 * SMA200 of **65.80** against an NVDA candle at **1208.88** and puts a −89.9% crash into
 * the picture on 2024-06-10, because the overlays and the levels are all computed on
 * `split_adj`. A candle chart is a price path and §1 already assigns paths there.
 *
 * `raw` IS STILL REACHABLE, DELIBERATELY, AND ONLY ON PURPOSE. `?basis=raw` returns the
 * tape, because an auditor comparing against a broker statement needs it. The response
 * always states which basis it returned, and the client cannot get `raw` by accident.
 *
 * DOWNSAMPLING AGGREGATES; IT DOES NOT DECIMATE. Keeping every Nth bar is the obvious
 * implementation and it is a lie on a candle chart: the highs and lows are exactly the
 * bars it throws away, so the chart under-reports every range it summarises and a
 * volatile week can render as a calm one. An aggregated bucket keeps the first open, the
 * true high, the true low, the last close and the summed volume — every extreme survives.
 */

export const TIMEFRAMES = {
  '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260, 'MAX': null,
} as const
export type Timeframe = keyof typeof TIMEFRAMES

export const BASES = ['split_adj', 'raw'] as const
export type Basis = (typeof BASES)[number]

/** `API.md §5`. Above this the response is aggregated, never thinned. */
export const MAX_BARS = 2000

export interface Bar {
  readonly date: string
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
}

export interface BarsPayload {
  readonly ticker: string
  readonly basis: Basis
  readonly timeframe: Timeframe
  /** Bars actually returned. Equals `sourceBars` unless aggregated. */
  readonly count: number
  /** Rows the response was built from, before aggregation. */
  readonly sourceBars: number
  /** Trading days per returned bar. 1 when nothing was aggregated. */
  readonly barsPerPoint: number
  /**
   * Which series the indicator overlays are valid against — always `split_adj`
   * (`ADR-021`). Stated on every response so a client cannot draw them over `raw`.
   */
  readonly overlayBasis: 'split_adj'
  readonly bars: readonly Bar[]
}

interface RawBarRow extends Bar { readonly rawOpen: number }

export async function bars(
  pool: pg.Pool, request: { ticker: string; timeframe: Timeframe; basis: Basis },
): Promise<BarsPayload> {
  const { rows: [stock] } = await pool.query<{ id: number; status: string }>(
    `SELECT id, status FROM stocks WHERE ticker = $1 AND active`, [request.ticker])
  if (stock === undefined) throw unknownTicker(request.ticker)

  const limit = TIMEFRAMES[request.timeframe]
  const cols = request.basis === 'raw'
    ? `b.open::float8, b.high::float8, b.low::float8, b.close::float8, b.volume::float8`
    : `b.sa_open::float8 AS open, b.sa_high::float8 AS high, b.sa_low::float8 AS low,
       b.sa_close::float8 AS close, b.sa_volume::float8 AS volume`

  const { rows } = await pool.query<RawBarRow>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, open, high, low, close, volume FROM (
       SELECT b.date, ${cols}
         FROM price_bars b
        WHERE b.stock_id = $1
        ORDER BY b.date DESC
        ${limit === null ? '' : 'LIMIT ' + String(limit)}
     ) recent ORDER BY date`, [stock.id])

  const aggregated = downsample(rows, MAX_BARS)
  return {
    ticker: request.ticker,
    basis: request.basis,
    timeframe: request.timeframe,
    count: aggregated.bars.length,
    sourceBars: rows.length,
    barsPerPoint: aggregated.barsPerPoint,
    overlayBasis: 'split_adj',
    bars: aggregated.bars,
  }
}

/**
 * Aggregate to at most `max` bars, preserving every extreme.
 *
 * Buckets are contiguous runs of trading days. `open` is the first bar's open, `close`
 * the last bar's close, `high` and `low` the true extremes across the bucket, `volume`
 * the sum. The date is the bucket's LAST trading day, so a point never claims to be
 * about a day that has not closed.
 *
 * This is the same shape a weekly or monthly candle has, which is what a chart at this
 * zoom is showing anyway.
 */
export function downsample(
  rows: readonly Bar[], max: number,
): { bars: Bar[]; barsPerPoint: number } {
  if (rows.length <= max) return { bars: [...rows], barsPerPoint: 1 }
  const barsPerPoint = Math.ceil(rows.length / max)

  const out: Bar[] = []
  for (let i = 0; i < rows.length; i += barsPerPoint) {
    const bucket = rows.slice(i, i + barsPerPoint)
    const first = bucket[0]!
    const last = bucket[bucket.length - 1]!
    out.push({
      date: last.date,
      open: first.open,
      // The reason this function is not `filter((_, i) => i % n === 0)`: these two are
      // exactly the values decimation drops.
      high: Math.max(...bucket.map((b) => b.high)),
      low: Math.min(...bucket.map((b) => b.low)),
      close: last.close,
      volume: bucket.reduce((t, b) => t + b.volume, 0),
    })
  }
  return { bars: out, barsPerPoint }
}

export interface IndicatorsPayload {
  readonly ticker: string
  readonly date: string
  /** Every overlay and reading is computed on `split_adj` (`METHODOLOGY.md §1`). */
  readonly basis: 'split_adj'
  readonly featureVersion: string
  readonly indicators: Record<string, number | null>
}

/**
 * The full indicator row for the technical drawer (`PRD.md §5.2` section 9).
 *
 * `date` defaults to the newest row rather than to today, for the reason `API-004`
 * documents: there is no indicator row for a day that has not been ingested, and
 * production sat three weekdays behind while this was written.
 *
 * A `null` here means "computed, genuinely empty" — a warm-up window that has not filled
 * (`SMA200` needs 200 bars). `API.md §7` distinguishes that from absent, and the column
 * is nullable in the schema for exactly this reason.
 */
export async function indicators(
  pool: pg.Pool, request: { ticker: string; date?: string },
): Promise<IndicatorsPayload> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active`, [request.ticker])
  if (stock === undefined) throw unknownTicker(request.ticker)

  const { rows } = await pool.query<Record<string, unknown>>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date,
            sma20, sma50, sma200, ema20, ema50, rsi14,
            macd, macd_signal AS "macdSignal", macd_hist AS "macdHist",
            atr14, hv30, bb_upper AS "bbUpper", bb_middle AS "bbMiddle",
            bb_lower AS "bbLower", obv::float8 AS obv, rvol,
            roc21, roc63, high252, low252
       FROM indicators
      WHERE stock_id = $1 AND feature_version = $2
        ${request.date === undefined ? '' : 'AND date = $3::date'}
      ORDER BY date DESC LIMIT 1`,
    request.date === undefined
      ? [stock.id, FEATURE_VERSION]
      : [stock.id, FEATURE_VERSION, request.date])

  const row = rows[0]
  if (row === undefined) throw notAnalysable(request.ticker, 'NO_INDICATORS')

  const { date, ...values } = row
  return {
    ticker: request.ticker,
    date: String(date),
    basis: 'split_adj',
    featureVersion: FEATURE_VERSION,
    indicators: values as Record<string, number | null>,
  }
}

export const BARS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'basis', 'timeframe', 'count', 'sourceBars', 'barsPerPoint', 'overlayBasis', 'bars'],
  properties: {
    ticker: { type: 'string' },
    basis: { type: 'string', enum: [...BASES] },
    timeframe: { type: 'string', enum: Object.keys(TIMEFRAMES) },
    count: { type: 'integer' },
    sourceBars: { type: 'integer' },
    barsPerPoint: { type: 'integer' },
    overlayBasis: { type: 'string', enum: ['split_adj'] },
    bars: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'open', 'high', 'low', 'close', 'volume'],
        properties: {
          date: { type: 'string' }, open: { type: 'number' }, high: { type: 'number' },
          low: { type: 'number' }, close: { type: 'number' }, volume: { type: 'number' },
        },
      },
    },
  },
} as const

export const BARS_REQUEST_SCHEMA = {
  params: {
    type: 'object', required: ['ticker'],
    properties: { ticker: { type: 'string', pattern: '^[A-Z]{1,6}$' } },
  },
  querystring: {
    type: 'object', additionalProperties: false,
    properties: {
      timeframe: { type: 'string', enum: Object.keys(TIMEFRAMES) },
      basis: { type: 'string', enum: [...BASES] },
    },
  },
} as const

export const INDICATORS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'date', 'basis', 'featureVersion', 'indicators'],
  properties: {
    ticker: { type: 'string' },
    date: { type: 'string' },
    basis: { type: 'string', enum: ['split_adj'] },
    featureVersion: { type: 'string' },
    indicators: { type: 'object', additionalProperties: { type: ['number', 'null'] } },
  },
} as const

export const INDICATORS_REQUEST_SCHEMA = {
  params: {
    type: 'object', required: ['ticker'],
    properties: { ticker: { type: 'string', pattern: '^[A-Z]{1,6}$' } },
  },
  querystring: {
    type: 'object', additionalProperties: false,
    properties: { date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } },
  },
} as const
