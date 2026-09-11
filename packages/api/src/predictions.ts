import type pg from 'pg'
import { FEATURE_VERSION, MODEL_VERSION } from '@sahamz/core'
import { ApiError, unknownTicker } from './errors.js'

/**
 * `GET /api/predictions?ticker=&from=&to=` (API-006). `API.md §5`: "Stored prediction
 * history with realised outcomes."
 *
 * **EVERY STORED PREDICTION IS THE CONDITIONAL ENGINE'S**, so every probability here sits
 * in a `conditional` object carrying `basis: "conditional"` (`PRD.md §6` rule 6). This is
 * an audit trail of the retired claim — what it said and what happened — and nothing in
 * its shape lets it be read as the published number. The base rate and edge beside it are
 * the ones stored on the prediction (`BACK-004`); the direction score is not served
 * (`ADR-019`).
 *
 * `ticker` IS REQUIRED AND THE RESPONSE IS CAPPED, AND SAYS SO. `predictions` holds
 * 421,659+ rows and one ticker holds up to ~65,000. `API.md §5` names no pagination, so
 * the newest `PREDICTIONS_LIMIT` rows are returned with `total`, `returned` and
 * `truncated` — a truncated history is reported as truncated, never silently shortened.
 * Narrow it with `from` / `to`.
 *
 * Only the CURRENT model and feature versions: the unique key allows one prediction per
 * cell per version pair, so mixing versions would show two answers for one question.
 */

export const PREDICTIONS_LIMIT = 2000

export interface PredictionsQuery {
  readonly ticker: string
  readonly from?: string
  readonly to?: string
}

export interface StoredPrediction {
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: 'touch' | 'end_above'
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
  readonly total: number
  readonly returned: number
  readonly truncated: boolean
  readonly limit: number
  readonly predictions: readonly StoredPrediction[]
}

interface PredictionRow {
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: 'touch' | 'end_above'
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

/** `API.md §5` defaults, in one place so the route and the cache key cannot disagree. */
export function predictionsQueryOf(query: unknown): PredictionsQuery {
  const q = (query ?? {}) as { ticker?: string; from?: string; to?: string }
  return {
    ticker: q.ticker ?? '',
    ...(q.from === undefined ? {} : { from: q.from }),
    ...(q.to === undefined ? {} : { to: q.to }),
  }
}

/** A real calendar date — the schema's pattern admits `2026-02-30`, Postgres would not. */
function isCalendarDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

const invalid = (field: string, reason: string): ApiError =>
  new ApiError('VALIDATION_ERROR', `Parameter tidak valid: ${field}.`, { field, reason })

const WHERE = `p.stock_id = $1 AND p.model_version = $2 AND p.feature_version = $3
   AND ($4::date IS NULL OR p.prediction_date >= $4::date)
   AND ($5::date IS NULL OR p.prediction_date <= $5::date)`

export async function predictions(pool: pg.Pool, query: PredictionsQuery): Promise<PredictionHistory> {
  for (const field of ['from', 'to'] as const) {
    const value = query[field]
    if (value !== undefined && !isCalendarDate(value)) throw invalid(field, 'not a calendar date')
  }
  if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
    throw invalid('from', 'from is after to')
  }

  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active`, [query.ticker])
  if (stock === undefined) throw unknownTicker(query.ticker)

  const params = [stock.id, MODEL_VERSION, FEATURE_VERSION, query.from ?? null, query.to ?? null]
  const { rows: [counted] } = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM predictions p WHERE ${WHERE}`, params)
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
      WHERE ${WHERE}
      ORDER BY p.prediction_date DESC, p.horizon, p.metric, p.target
      LIMIT $6`, [...params, PREDICTIONS_LIMIT])

  const total = counted?.total ?? 0
  return {
    ticker: query.ticker,
    modelVersion: MODEL_VERSION,
    featureVersion: FEATURE_VERSION,
    ...(query.from === undefined ? {} : { from: query.from }),
    ...(query.to === undefined ? {} : { to: query.to }),
    total,
    returned: rows.length,
    truncated: rows.length < total,
    limit: PREDICTIONS_LIMIT,
    predictions: rows.map(toPrediction),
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
    },
  },
} as const

export const PREDICTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'modelVersion', 'featureVersion', 'total', 'returned', 'truncated', 'limit', 'predictions'],
  properties: {
    ticker: { type: 'string' },
    modelVersion: { type: 'string' },
    featureVersion: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    total: { type: 'integer' },
    returned: { type: 'integer' },
    truncated: { type: 'boolean' },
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
  },
} as const
