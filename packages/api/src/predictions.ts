import type pg from 'pg'
import { FEATURE_VERSION, MODEL_VERSION } from '@sahamz/core'
import { ApiError, unknownTicker } from './errors.js'

/**
 * `GET /api/predictions?ticker=&from=&to=&cursor=&limit=` (API-006, API-009). `API.md §5`:
 * "Stored prediction history with realised outcomes."
 *
 * **EVERY STORED PREDICTION IS THE CONDITIONAL ENGINE'S**, so every probability here sits
 * in a `conditional` object carrying `basis: "conditional"` (`PRD.md §6` rule 6). This is
 * an audit trail of the retired claim — what it said and what happened — and nothing in
 * its shape lets it be read as the published number. The base rate and edge beside it are
 * the ones stored on the prediction (`BACK-004`); the direction score is not served
 * (`ADR-019`).
 *
 * THE FULL HISTORY IS REACHABLE, ONE PAGE AT A TIME (`API-009`, the owner's decision of
 * 2026-09-11: "kalau bisa lengkap"). `API-006` capped the response at the newest 2,000 rows;
 * NVDA alone holds 32,229. Now each page carries `nextCursor` while more rows remain, and
 * the field is ABSENT on the last page — a client walks until it stops appearing.
 *
 * KEYSET, NEVER `OFFSET`. The order `(prediction_date DESC, horizon, metric, target)` is
 * unique within one ticker and one version pair (it is the table's unique key with those
 * fixed), so the last row of a page names exactly where the next one starts. `OFFSET` gets
 * slower with every page, and a row written mid-walk shifts every later row by one, so the
 * walk silently repeats or skips a prediction. With a keyset, a row written behind the
 * cursor is simply not in the rest of the walk, and nothing already served moves.
 *
 * The cursor is opaque to the client — base64url of the four key values — but it is
 * VALIDATED, not trusted: a malformed one is `VALIDATION_ERROR` naming `cursor`, never a
 * query built from whatever arrived.
 *
 * Only the CURRENT model and feature versions: the unique key allows one prediction per
 * cell per version pair, so mixing versions would show two answers for one question.
 */

/** The largest page, and the default. */
export const PREDICTIONS_LIMIT = 2000

export type PredictionMetric = 'touch' | 'end_above'

export interface PredictionsQuery {
  readonly ticker: string
  readonly from?: string
  readonly to?: string
  /** From the previous page's `nextCursor`. Absent for the first page. */
  readonly cursor?: string
  /** Rows per page, 1 to `PREDICTIONS_LIMIT`. Absent means the largest. */
  readonly limit?: number
}

export interface StoredPrediction {
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: PredictionMetric
  readonly conditional: {
    readonly basis: 'conditional'
    readonly value: number
    readonly ci: { readonly low: number; readonly high: number }
    readonly sampleSize: number
    readonly effectiveSampleSize: number
    readonly nEffUnit: 'episode'
  }
  /** The point-in-time base rate stored on the prediction (`BACK-004`). */
  readonly baseRate: number
  readonly edge: number
  /** Absent for a live prediction. */
  readonly runId?: number
  /** Absent until the horizon has closed and `npm run evaluate` has scored it. */
  readonly outcome?: { readonly targetReached: boolean; readonly evaluationDate: string }
}

export interface PredictionHistory {
  readonly ticker: string
  readonly modelVersion: string
  readonly featureVersion: string
  readonly from?: string
  readonly to?: string
  /** Every prediction matching ticker, versions and range — across all pages. */
  readonly total: number
  /** Rows on this page. */
  readonly returned: number
  readonly limit: number
  readonly predictions: readonly StoredPrediction[]
  /** Present while more rows remain; ABSENT on the last page. */
  readonly nextCursor?: string
}

interface PredictionRow {
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: PredictionMetric
  readonly probability: number
  readonly ciLow: number
  readonly ciHigh: number
  readonly sampleSize: number
  readonly effectiveSampleSize: number
  readonly baseRate: number
  readonly edge: number
  readonly runId: number | null
  readonly targetReached: boolean | null
  readonly evaluationDate: string | null
}

/** Where a page ends: the sort key of its last row. */
export interface Keyset {
  readonly date: string
  readonly horizon: number
  readonly metric: PredictionMetric
  readonly target: number
}

/** `API.md §5` parameters, in one place so the route and the cache key cannot disagree. */
export function predictionsQueryOf(query: unknown): PredictionsQuery {
  const q = (query ?? {}) as { ticker?: string; from?: string; to?: string; cursor?: string; limit?: number }
  return {
    ticker: q.ticker ?? '',
    ...(q.from === undefined ? {} : { from: q.from }),
    ...(q.to === undefined ? {} : { to: q.to }),
    ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
    ...(q.limit === undefined ? {} : { limit: q.limit }),
  }
}

/**
 * The cache-key parameters — EVERY one that changes the answer (`API-002`). A key without
 * the cursor would serve page one for every page from the LRU, and one without the limit
 * would serve a 50-row page to a caller who asked for 2,000. Both are asserted.
 */
export function predictionsKeyParams(q: PredictionsQuery): Readonly<Record<string, unknown>> {
  return {
    ticker: q.ticker,
    from: q.from ?? '',
    to: q.to ?? '',
    cursor: q.cursor ?? '',
    limit: q.limit ?? PREDICTIONS_LIMIT,
  }
}

export function encodeCursor(k: Keyset): string {
  return Buffer.from(JSON.stringify([k.date, k.horizon, k.metric, k.target]), 'utf8').toString('base64url')
}

/** Every field checked; anything else is `VALIDATION_ERROR` naming `cursor`. */
export function decodeCursor(cursor: string): Keyset {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw invalid('cursor', 'not a cursor this API issued')
  }
  if (!Array.isArray(parsed) || parsed.length !== 4) throw invalid('cursor', 'not a cursor this API issued')
  const [date, horizon, metric, target] = parsed as unknown[]
  if (typeof date !== 'string' || !isCalendarDate(date)
    || typeof horizon !== 'number' || !Number.isInteger(horizon)
    || (metric !== 'touch' && metric !== 'end_above')
    || typeof target !== 'number' || !Number.isFinite(target)) {
    throw invalid('cursor', 'not a cursor this API issued')
  }
  return { date, horizon, metric, target }
}

/** A real calendar date — the schema's pattern admits `2026-02-30`, Postgres would not. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

const invalid = (field: string, reason: string): ApiError =>
  new ApiError('VALIDATION_ERROR', `Parameter tidak valid: ${field}.`, { field, reason })

const WHERE = `p.stock_id = $1 AND p.model_version = $2 AND p.feature_version = $3
   AND ($4::date IS NULL OR p.prediction_date >= $4::date)
   AND ($5::date IS NULL OR p.prediction_date <= $5::date)`

/**
 * Strictly after the cursor, in `ORDER BY`'s order. The date runs DESCENDING and the rest
 * ascending, so one row comparison cannot express it; the `<=` on its own lets the
 * `(stock_id, prediction_date DESC)` index bound the scan, and the OR resolves ties within
 * the cursor's date. STRICT `>` — `>=` would serve the boundary row twice.
 */
const AFTER_CURSOR = `
   AND p.prediction_date <= $6::date
   AND (p.prediction_date < $6::date OR (p.horizon, p.metric, p.target) > ($7::int, $8::text, $9::float8))`

const ORDER = 'ORDER BY p.prediction_date DESC, p.horizon, p.metric, p.target'

export async function predictions(pool: pg.Pool, query: PredictionsQuery): Promise<PredictionHistory> {
  for (const field of ['from', 'to'] as const) {
    const value = query[field]
    if (value !== undefined && !isCalendarDate(value)) throw invalid(field, 'not a calendar date')
  }
  if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
    throw invalid('from', 'from is after to')
  }
  const limit = query.limit ?? PREDICTIONS_LIMIT
  if (!Number.isInteger(limit) || limit < 1 || limit > PREDICTIONS_LIMIT) {
    throw invalid('limit', `an integer from 1 to ${PREDICTIONS_LIMIT}`)
  }
  const after = query.cursor === undefined ? null : decodeCursor(query.cursor)

  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active`, [query.ticker])
  if (stock === undefined) throw unknownTicker(query.ticker)

  const params: unknown[] = [stock.id, MODEL_VERSION, FEATURE_VERSION, query.from ?? null, query.to ?? null]
  // `total` is the whole filtered history, not what is left after the cursor — it is the
  // number a client checks its finished walk against.
  const { rows: [counted] } = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM predictions p WHERE ${WHERE}`, params)

  const pageParams = after === null
    ? params
    : [...params, after.date, after.horizon, after.metric, after.target]
  // One row MORE than the page: whether it comes back is whether another page exists,
  // without a second count and without guessing from `total`, which a write could move.
  const { rows } = await pool.query<PredictionRow>(
    `SELECT to_char(p.prediction_date, 'YYYY-MM-DD') AS "predictionDate", p.horizon,
            p.target::float8 AS target, p.metric, p.probability::float8 AS probability,
            p.ci_low::float8 AS "ciLow", p.ci_high::float8 AS "ciHigh",
            p.sample_size AS "sampleSize", p.effective_sample_size AS "effectiveSampleSize",
            p.base_rate::float8 AS "baseRate", p.edge::float8 AS edge, p.backtest_run_id AS "runId",
            po.target_reached AS "targetReached",
            to_char(po.evaluation_date, 'YYYY-MM-DD') AS "evaluationDate"
       FROM predictions p
       LEFT JOIN prediction_outcomes po ON po.prediction_id = p.id
      WHERE ${WHERE}${after === null ? '' : AFTER_CURSOR}
      ${ORDER}
      LIMIT $${pageParams.length + 1}`, [...pageParams, limit + 1])

  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    ticker: query.ticker,
    modelVersion: MODEL_VERSION,
    featureVersion: FEATURE_VERSION,
    ...(query.from === undefined ? {} : { from: query.from }),
    ...(query.to === undefined ? {} : { to: query.to }),
    total: counted?.total ?? 0,
    returned: page.length,
    limit,
    predictions: page.map(toPrediction),
    ...(rows.length > limit && last !== undefined
      ? { nextCursor: encodeCursor({ date: last.predictionDate, horizon: last.horizon, metric: last.metric, target: last.target }) }
      : {}),
  }
}

function toPrediction(r: PredictionRow): StoredPrediction {
  return {
    predictionDate: r.predictionDate,
    horizon: r.horizon,
    target: r.target,
    metric: r.metric,
    conditional: {
      basis: 'conditional',
      value: r.probability,
      ci: { low: r.ciLow, high: r.ciHigh },
      sampleSize: r.sampleSize,
      effectiveSampleSize: r.effectiveSampleSize,
      nEffUnit: 'episode',
    },
    baseRate: r.baseRate,
    edge: r.edge,
    ...(r.runId === null ? {} : { runId: r.runId }),
    ...(r.targetReached === null || r.evaluationDate === null
      ? {} : { outcome: { targetReached: r.targetReached, evaluationDate: r.evaluationDate } }),
  }
}

const DATE = '^\\d{4}-\\d{2}-\\d{2}$'

export const PREDICTIONS_REQUEST_SCHEMA = {
  querystring: {
    type: 'object',
    required: ['ticker'],
    properties: {
      ticker: { type: 'string', pattern: '^[A-Z]{1,6}$' },
      from: { type: 'string', pattern: DATE },
      to: { type: 'string', pattern: DATE },
      cursor: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,256}$' },
      limit: { type: 'integer', minimum: 1, maximum: PREDICTIONS_LIMIT },
    },
  },
} as const

export const PREDICTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'modelVersion', 'featureVersion', 'total', 'returned', 'limit', 'predictions'],
  properties: {
    ticker: { type: 'string' },
    modelVersion: { type: 'string' },
    featureVersion: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    total: { type: 'integer' },
    returned: { type: 'integer' },
    limit: { type: 'integer' },
    predictions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['predictionDate', 'horizon', 'target', 'metric', 'conditional', 'baseRate', 'edge'],
        properties: {
          predictionDate: { type: 'string' },
          horizon: { type: 'integer' },
          target: { type: 'number' },
          metric: { type: 'string', enum: ['touch', 'end_above'] },
          conditional: {
            type: 'object',
            additionalProperties: false,
            required: ['basis', 'value', 'ci', 'sampleSize', 'effectiveSampleSize', 'nEffUnit'],
            properties: {
              basis: { type: 'string', enum: ['conditional'] },
              value: { type: 'number' },
              ci: {
                type: 'object',
                additionalProperties: false,
                required: ['low', 'high'],
                properties: { low: { type: 'number' }, high: { type: 'number' } },
              },
              sampleSize: { type: 'integer' },
              effectiveSampleSize: { type: 'integer' },
              nEffUnit: { type: 'string', enum: ['episode'] },
            },
          },
          baseRate: { type: 'number' },
          edge: { type: 'number' },
          runId: { type: 'integer' },
          outcome: {
            type: 'object',
            additionalProperties: false,
            required: ['targetReached', 'evaluationDate'],
            properties: { targetReached: { type: 'boolean' }, evaluationDate: { type: 'string' } },
          },
        },
      },
    },
    // Declared last: it is about what comes after this page, not about this page.
    nextCursor: { type: 'string' },
  },
} as const
