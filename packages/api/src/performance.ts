import type pg from 'pg'
import { dataUnavailable } from './errors.js'

/**
 * `GET /api/performance` (API-006). `API.md §5`, `PRD.md §5`, `PERF-003`.
 *
 * **THE FIRST FIELD IS THE NEGATIVE FINDING.** `PROD-001` promoted `PERF-003`: the page
 * opens with "conditioning was tested and does not work", so the payload opens with it
 * too. `finding` is the first property of the object and of the schema, and Fastify
 * serialises in schema order, so a client that renders fields in the order received
 * renders the finding first. A performance endpoint that led with a calibration curve
 * would bury the one number `METHODOLOGY.md §10` calls the bar.
 *
 * EVERYTHING HERE IS READ, NOT RECOMPUTED. `backtest_metrics` is what Phase 5 measured
 * over 421,659 predictions (`BACK-005`, `BACK-006`, `BACK-008`, `BACK-010`); a second
 * computation at request time would be a second answer to a settled question.
 * Skill is `1 − brier / baseline_base_rate`, the same fixed rule `/analysis` applies.
 *
 * `edgeCi` IS A LOWER BOUND ON THE UNCERTAINTY, AND SAYS SO (`ADR-022`, decided
 * 2026-09-11). `BACK-010`'s pre-registered check found the bootstrap SE still rising at
 * four times the block length, so the stored interval is too narrow. It is served with
 * `uncertainty: "lower_bound"` so the label travels with the number, it is ABSENT where
 * the column is `NULL` (fewer than ten blocks), and the naive interval on `N` is never
 * served at all — it is the error `BACK-010` exists to avoid.
 *
 * `baseline_always_up` IS SERVED AS `alwaysReached` (`DATA_MODEL.md §6`): the stored value
 * is "always predict the target is reached", which on a down target means always
 * predicting a fall. Buy & hold is a RETURN, so it is kept out of the Brier block.
 *
 * `calibration` carries `basis: "conditional"`: it is the curve of the retired engine,
 * not of the published base rate (`ADR-018`).
 */

export type Verdict = 'no_skill' | 'positive_skill'
export type PerformanceMetric = 'touch' | 'end_above'

/** The decisions a reader of the finding should be able to follow. */
export const FINDING_DECISIONS = Object.freeze(['ADR-016', 'ADR-017', 'ADR-018'] as const)

export interface EdgeInterval {
  readonly low: number
  readonly high: number
  readonly uncertainty: 'lower_bound'
}

export interface Baselines {
  /** Brier scores on the identical predictions. Lower is better; `baseRate` is the bar. */
  readonly brier: { readonly baseRate: number; readonly alwaysReached: number; readonly random: number }
  /** A mean total return, not a Brier score. Never compare it to the block above. */
  readonly buyHoldReturn: number
}

export interface PerformanceRow {
  /** Ticker or era. Absent on the pooled row and on cells. */
  readonly key?: string
  readonly horizon?: number
  readonly target?: number
  readonly metric?: PerformanceMetric
  readonly n: number
  /** Absent only if the base rate scored a perfect 0 — never invented. */
  readonly brierSkillScore?: number
  readonly verdict?: Verdict
  readonly brier: number
  readonly ece: number
  readonly meanEdge: number
  readonly edgeCi?: EdgeInterval
  readonly baselines?: Baselines
}

export interface PositiveCount { readonly positive: number; readonly of: number }

export interface Finding {
  readonly brierSkillScore: number
  readonly verdict: Verdict
  readonly cells: PositiveCount
  readonly tickers: PositiveCount
  readonly eras: PositiveCount
  readonly decisions: readonly string[]
}

export interface CalibrationPoint {
  readonly bin: number
  /** `null` for a decile the model never used: computed, genuinely empty (`API.md §7`). */
  readonly pred: number | null
  readonly obs: number | null
  readonly n: number
}

export interface Performance {
  readonly finding: Finding
  readonly runId: number
  readonly modelVersion: string
  readonly featureVersion: string
  readonly overall: PerformanceRow
  readonly calibration: { readonly basis: 'conditional'; readonly bins: readonly CalibrationPoint[] }
  readonly byTicker: readonly PerformanceRow[]
  readonly byEra: readonly PerformanceRow[]
  readonly cells: readonly PerformanceRow[]
}

interface MetricsRecord {
  readonly scope: string
  readonly scopeKey: string | null
  readonly horizon: number | null
  readonly target: number | null
  readonly metric: string | null
  readonly n: number
  readonly brier: number | null
  readonly ece: number | null
  readonly meanEdge: number | null
  readonly edgeCiLow: number | null
  readonly edgeCiHigh: number | null
  readonly baselineBaseRate: number | null
  readonly baselineAlwaysReached: number | null
  readonly baselineRandom: number | null
  readonly baselineBuyHold: number | null
  readonly calibrationBins: CalibrationPoint[] | null
}

/** The newest COMPLETED run that has been scored — a run with no metrics has no answer. */
const RUN_SQL = `
  SELECT r.id, r.model_version AS "modelVersion", r.feature_version AS "featureVersion"
    FROM backtest_runs r
   WHERE r.status = 'COMPLETED'
     AND EXISTS (SELECT 1 FROM backtest_metrics m WHERE m.run_id = r.id)
   ORDER BY r.id DESC
   LIMIT 1`

const METRICS_SQL = `
  SELECT m.scope, m.scope_key AS "scopeKey", m.horizon, m.target::float8 AS target, m.metric,
         m.n, m.brier::float8 AS brier, m.ece::float8 AS ece, m.mean_edge::float8 AS "meanEdge",
         m.edge_ci_low::float8 AS "edgeCiLow", m.edge_ci_high::float8 AS "edgeCiHigh",
         m.baseline_base_rate::float8 AS "baselineBaseRate",
         m.baseline_always_up::float8 AS "baselineAlwaysReached",
         m.baseline_random::float8 AS "baselineRandom",
         m.baseline_buy_hold::float8 AS "baselineBuyHold",
         m.calibration_bins AS "calibrationBins"
    FROM backtest_metrics m
   WHERE m.run_id = $1`

export async function performance(pool: pg.Pool): Promise<Performance> {
  const { rows: [run] } = await pool.query<{ id: number; modelVersion: string; featureVersion: string }>(RUN_SQL)
  if (run === undefined) throw dataUnavailable('belum ada backtest yang selesai dan dinilai')

  const { rows } = await pool.query<MetricsRecord>(METRICS_SQL, [run.id])
  const pooled = rows.find((r) => r.scope === 'overall' && r.horizon === null)
  if (pooled === undefined) throw dataUnavailable(`backtest ${run.id} tidak memiliki baris gabungan`)

  const overall = toRow(pooled)
  if (overall.brierSkillScore === undefined || overall.verdict === undefined) {
    // The finding IS the skill. Without it there is nothing honest to lead with.
    throw dataUnavailable(`backtest ${run.id} tidak memiliki skor skill`)
  }

  const byKey = (a: PerformanceRow, b: PerformanceRow): number =>
    (a.key ?? '') < (b.key ?? '') ? -1 : (a.key ?? '') > (b.key ?? '') ? 1 : 0
  const cells = rows.filter((r) => r.scope === 'overall' && r.horizon !== null).map(toRow)
    .sort((a, b) => (a.horizon ?? 0) - (b.horizon ?? 0)
      || (a.metric ?? '').localeCompare(b.metric ?? '') || (a.target ?? 0) - (b.target ?? 0))
  // Every partition is served, including the small ones, each with its `n` — dropping
  // PLTR's 333 predictions would be a choice about which evidence counts (`BACK-008`).
  const byTicker = rows.filter((r) => r.scope === 'ticker').map(toRow).sort(byKey)
  const byEra = rows.filter((r) => r.scope === 'era').map(toRow).sort(byKey)

  const count = (group: readonly PerformanceRow[]): PositiveCount => ({
    positive: group.filter((r) => (r.brierSkillScore ?? -1) > 0).length, of: group.length,
  })

  return {
    finding: {
      brierSkillScore: overall.brierSkillScore,
      verdict: overall.verdict,
      cells: count(cells),
      tickers: count(byTicker),
      eras: count(byEra),
      decisions: FINDING_DECISIONS,
    },
    runId: run.id,
    modelVersion: run.modelVersion,
    featureVersion: run.featureVersion,
    overall,
    calibration: { basis: 'conditional', bins: pooled.calibrationBins ?? [] },
    byTicker,
    byEra,
    cells,
  }
}

/** A key, not prose — the same fixed rule `/analysis` applies to `measuredSkill`. */
export const verdictOf = (skill: number): Verdict => skill > 0 ? 'positive_skill' : 'no_skill'

function toRow(r: MetricsRecord): PerformanceRow {
  if (r.brier === null || r.ece === null || r.meanEdge === null) {
    throw dataUnavailable(`backtest_metrics tidak lengkap (${r.scope} ${r.scopeKey ?? ''})`)
  }
  const skill = r.baselineBaseRate === null || r.baselineBaseRate === 0
    ? null : 1 - r.brier / r.baselineBaseRate
  const baselines: Baselines | null = r.baselineBaseRate === null || r.baselineAlwaysReached === null
    || r.baselineRandom === null || r.baselineBuyHold === null
    ? null
    : {
      brier: { baseRate: r.baselineBaseRate, alwaysReached: r.baselineAlwaysReached, random: r.baselineRandom },
      buyHoldReturn: r.baselineBuyHold,
    }
  return {
    ...(r.scopeKey === null ? {} : { key: r.scopeKey }),
    ...(r.horizon === null ? {} : { horizon: r.horizon }),
    ...(r.target === null ? {} : { target: r.target }),
    ...(r.metric === null ? {} : { metric: r.metric as PerformanceMetric }),
    n: r.n,
    ...(skill === null ? {} : { brierSkillScore: skill, verdict: verdictOf(skill) }),
    brier: r.brier,
    ece: r.ece,
    meanEdge: r.meanEdge,
    // Absent below the gate — never `null` standing in for a number (`API.md §7`).
    ...(r.edgeCiLow === null || r.edgeCiHigh === null
      ? {} : { edgeCi: { low: r.edgeCiLow, high: r.edgeCiHigh, uncertainty: 'lower_bound' as const } }),
    ...(baselines === null ? {} : { baselines }),
  }
}

const COUNT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['positive', 'of'],
  properties: { positive: { type: 'integer' }, of: { type: 'integer' } },
} as const

const VERDICT_SCHEMA = { type: 'string', enum: ['no_skill', 'positive_skill'] } as const

/** Skill is declared before Brier and edge, so it serialises first within a row too. */
const ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['n', 'brier', 'ece', 'meanEdge'],
  properties: {
    key: { type: 'string' },
    horizon: { type: 'integer' },
    target: { type: 'number' },
    metric: { type: 'string', enum: ['touch', 'end_above'] },
    n: { type: 'integer' },
    brierSkillScore: { type: 'number' },
    verdict: VERDICT_SCHEMA,
    brier: { type: 'number' },
    ece: { type: 'number' },
    meanEdge: { type: 'number' },
    edgeCi: {
      type: 'object',
      additionalProperties: false,
      required: ['low', 'high', 'uncertainty'],
      properties: {
        low: { type: 'number' },
        high: { type: 'number' },
        uncertainty: { type: 'string', enum: ['lower_bound'] },
      },
    },
    baselines: {
      type: 'object',
      additionalProperties: false,
      required: ['brier', 'buyHoldReturn'],
      properties: {
        brier: {
          type: 'object',
          additionalProperties: false,
          required: ['baseRate', 'alwaysReached', 'random'],
          properties: {
            baseRate: { type: 'number' },
            alwaysReached: { type: 'number' },
            random: { type: 'number' },
          },
        },
        buyHoldReturn: { type: 'number' },
      },
    },
  },
} as const

/** `finding` first — `PERF-003`. See the header. */
export const PERFORMANCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['finding', 'runId', 'modelVersion', 'featureVersion', 'overall', 'calibration',
    'byTicker', 'byEra', 'cells'],
  properties: {
    finding: {
      type: 'object',
      additionalProperties: false,
      required: ['brierSkillScore', 'verdict', 'cells', 'tickers', 'eras', 'decisions'],
      properties: {
        brierSkillScore: { type: 'number' },
        verdict: VERDICT_SCHEMA,
        cells: COUNT_SCHEMA,
        tickers: COUNT_SCHEMA,
        eras: COUNT_SCHEMA,
        decisions: { type: 'array', items: { type: 'string' } },
      },
    },
    runId: { type: 'integer' },
    modelVersion: { type: 'string' },
    featureVersion: { type: 'string' },
    overall: ROW_SCHEMA,
    calibration: {
      type: 'object',
      additionalProperties: false,
      required: ['basis', 'bins'],
      properties: {
        basis: { type: 'string', enum: ['conditional'] },
        bins: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['bin', 'pred', 'obs', 'n'],
            // `nullable`, never a type array — fast-json-stringify silently drops the
            // value for `type: ['number','null']` (`UI-006`).
            properties: {
              bin: { type: 'integer' },
              pred: { type: 'number', nullable: true },
              obs: { type: 'number', nullable: true },
              n: { type: 'integer' },
            },
          },
        },
      },
    },
    byTicker: { type: 'array', items: ROW_SCHEMA },
    byEra: { type: 'array', items: ROW_SCHEMA },
    cells: { type: 'array', items: ROW_SCHEMA },
  },
} as const
