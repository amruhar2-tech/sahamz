import type pg from 'pg'
import {
  FEATURE_VERSION, eligibleCandidates,
  type EvidenceLevel, type Interval, type PublishedAnalysis,
  type PublishableBaseRates,
} from '@sahamz/core'
import { searchAnalogues, type AnalogueLookup } from '@sahamz/db'
import { notAnalysable, unknownTicker } from './errors.js'

/**
 * `GET /api/stocks/:ticker/analysis` (API-004). `API.md §4` v2.0, `PRD.md §5.2`.
 *
 * The stock detail page in one request, and the shape is the pivot made structural.
 *
 * `signal` IS THE BASE RATE. `conditional` IS A SEPARATE OBJECT. They are not two entries
 * in one map and not distinguished by a flag on a shared field, because `ADR-018` retired
 * the conditional claim and the most likely way it comes back is a UI reading the wrong
 * key out of a uniform structure. Two names, two shapes, one of them documented as the
 * answer, and every probability carrying a required `basis` so a component can refuse to
 * render the wrong one as the headline (`PRD.md §6` rule 6).
 *
 * NOTHING HERE IS RECOMPUTED THAT ALREADY EXISTS. The search, the episode clustering, the
 * outcome frequencies, the evidence gate and the base rate all come from `searchAnalogues`
 * in `@sahamz/db` — the ONE live path, which `npm run analogues` also calls
 * (`ARCHITECTURE.md §2`). `measuredSkill` and `calibration` are READ from
 * `backtest_metrics`; deriving a skill figure here would be a second answer to a question
 * Phase 5 already answered over 421,659 predictions.
 */

export const HORIZONS_ALLOWED = [7, 14, 30, 60] as const
export const TARGETS_ALLOWED = [0.05, 0.10, -0.05, -0.10] as const
export const METRICS_ALLOWED = ['touch', 'end_above'] as const

export type AnalysisMetric = (typeof METRICS_ALLOWED)[number]

export interface AnalysisQuery {
  readonly ticker: string
  readonly horizon: number
  readonly target: number
  readonly metric: AnalysisMetric
}

interface Probability {
  readonly value: number
  readonly ci: Interval
  readonly sampleSize: number
  readonly effectiveSampleSize: number
}

export interface AnalysisPayload {
  readonly ticker: string
  /**
   * The date this analysis describes: the newest bar with a feature vector for THIS
   * stock, which is not necessarily today and not necessarily `meta.dataAsOf` (that is
   * the newest bar across the universe). `PRD.md §6` rule 4 — the analysis still renders,
   * dated.
   */
  readonly asOf: string
  readonly signal: {
    readonly basis: 'base_rate'
    readonly probabilities: {
      readonly touch: Probability
      readonly endAbove: Probability
    }
    readonly nEffUnit: 'disjoint_window'
    readonly evidence: EvidenceLevel
  }
  readonly distribution: Distribution
  /** Absent when the conditional engine has too little evidence to report at all. */
  readonly conditional?: Conditional
  readonly honesty: Honesty
  readonly why: { readonly features: readonly FeatureExplanation[] }
  readonly episodes: readonly EpisodeSummary[]
  readonly levels: readonly Level[]
}

export interface Distribution {
  readonly horizonDays: number
  readonly basis: 'base_rate'
  readonly buckets: readonly { key: string; probability: number; count: number }[]
  readonly returnStats: {
    readonly mean: number; readonly median: number
    readonly p10: number; readonly p90: number
    readonly best: number; readonly worst: number
    readonly basis: 'total_adj'
  }
}

export interface Conditional {
  readonly basis: 'conditional'
  readonly probability: Probability
  readonly nEffUnit: 'episode'
  /** `p̂_conditional − p̂_base_rate`. No `ci` while `BACK-010` is open — see below. */
  readonly edge: { readonly value: number; readonly vsBaseRate: number }
  /** Absent when the backtest has no row for this scope. Never invented. */
  readonly measuredSkill?: MeasuredSkill
  readonly similarityMin: number | null
}

export interface MeasuredSkill {
  readonly brierSkillScore: number
  readonly scope: string
  readonly n: number
  readonly runId: number
  readonly modelVersion: string
  readonly verdict: 'no_skill' | 'positive_skill'
}

export interface Honesty {
  /** Absent when the backtest has no calibration curve for this scope. */
  readonly calibration?: {
    /** ⚠ The CONDITIONAL model's curve. See `calibrationFor`. */
    readonly basis: 'conditional'
    readonly bucket: string
    readonly predicted: number
    readonly observed: number
    readonly n: number
  }
  readonly sampleQuality: {
    readonly sampleSize: number
    readonly effectiveSampleSize: number
    readonly unit: 'disjoint_window'
    readonly evidence: EvidenceLevel
  }
}

export interface FeatureExplanation {
  readonly key: string
  /** The `[0,1]` value the distance metric actually used. */
  readonly value: number
  /** True for the seven point-in-time percentile ranks. See `whyOf`. */
  readonly ranked: boolean
  /** `1 − |f(query) − mean(f(analogues))|` (`METHODOLOGY.md §3.2`). */
  readonly matchQuality: number
}

export interface EpisodeSummary {
  readonly startDate: string
  readonly endDate: string
  readonly days: number
  readonly successRate: number
}

export interface Level {
  readonly price: number
  readonly kind: string
  readonly touchCount: number
  readonly firstTouch: string
  readonly lastTouch: string
  readonly distancePercent: number
}

interface StockRow { readonly id: number; readonly status: string }

/** One eligible window's realised return. `EligibilityInput` plus what it did. */
interface ReturnRow {
  readonly barIndex: number
  readonly endDate: string
  readonly fwdReturn: number
  readonly endUp5: boolean
  readonly endDn5: boolean
}

interface MetricsRow {
  readonly runId: number
  readonly n: number
  readonly brier: number | null
  readonly baselineBaseRate: number | null
  readonly modelVersion: string
  readonly calibrationBins: readonly { bin: number; pred: number; obs: number; n: number }[] | null
}

export async function analysis(
  pool: pg.Pool, request: AnalysisQuery, today: string,
): Promise<AnalysisPayload> {
  const { rows: [stock] } = await pool.query<StockRow>(
    `SELECT id, status FROM stocks WHERE ticker = $1 AND active`, [request.ticker])
  if (stock === undefined) throw unknownTicker(request.ticker)
  // `API.md §1`: a stock whose data failed validation or reconciliation is not analysable.
  // Serving numbers from it would be publishing figures the data contract refuses to
  // stand behind.
  if (stock.status !== 'OK') throw notAnalysable(request.ticker, stock.status)

  // THE QUERY DATE IS THE NEWEST BAR WITH FEATURES, NOT TODAY, and the difference is not
  // cosmetic. The analysis conditions on a feature vector, and there is no vector for a
  // day the market has not closed on or that has not been ingested — production sat three
  // weekdays behind while this was written, so `today` produced a hard 409 for every
  // ticker. `METHODOLOGY.md §2`'s warm-up makes the same point for a young stock.
  //
  // It also has to be the vector's OWN date for condition 4 to mean what it says: an
  // eligibility cutoff later than the query date would admit windows that closed after
  // the day being asked about.
  const { rows: [latest] } = await pool.query<{ asOf: string | null }>(
    `SELECT to_char(max(date), 'YYYY-MM-DD') AS "asOf"
       FROM features WHERE stock_id = $1 AND feature_version = $2`,
    [stock.id, FEATURE_VERSION])
  const asOf = latest?.asOf
  if (asOf == null) throw notAnalysable(request.ticker, 'NO_FEATURES')
  void today

  const lookup = await searchAnalogues(pool, {
    ticker: request.ticker, queryDate: asOf, horizon: request.horizon,
  })
  // The live path returns null when the query date has no feature vector. `asOf` came
  // from that table, so this is unreachable unless the two disagree — checked rather
  // than asserted, because the alternative is a `!` that fails somewhere unrelated.
  if (lookup === null) throw notAnalysable(request.ticker, 'NO_FEATURES_FOR_LATEST_BAR')

  const [returns, metrics, levels] = await Promise.all([
    loadReturns(pool, stock.id, request.horizon, asOf),
    loadMetrics(pool, request),
    loadLevels(pool, stock.id, lookup),
  ])

  const conditional = conditionalOf(lookup, request, metrics)
  return {
    ticker: request.ticker,
    asOf,
    signal: signalOf(lookup.baseRates, request.target),
    distribution: distributionOf(returns, request.horizon),
    ...(conditional ?? {}),
    honesty: honestyOf(
      lookup.baseRates, metrics, conditional?.conditional.probability.value ?? null),
    why: { features: whyOf(lookup) },
    episodes: episodesOf(lookup.published, lookup.frequencies, request),
    levels,
  }
}

/** The published claim: both metrics, always, under distinct keys (`METHODOLOGY.md §5.1`). */
function signalOf(baseRates: PublishableBaseRates, target: number): AnalysisPayload['signal'] {
  const touch = baseRates.touch.find((c) => c.target === target)
  const endAbove = baseRates.endAbove.find((c) => c.target === target)
  if (touch?.ci == null || endAbove?.ci == null) {
    // Above the gate both exist; below it the caller never reaches here. Refusing beats
    // publishing a half surface where one metric silently became the other.
    throw new Error(`analysis: no base rate cell at target ${target}`)
  }
  return {
    basis: 'base_rate',
    probabilities: {
      touch: { value: touch.pHat, ci: touch.ci, sampleSize: touch.n, effectiveSampleSize: touch.nEff },
      endAbove: {
        value: endAbove.pHat, ci: endAbove.ci,
        sampleSize: endAbove.n, effectiveSampleSize: endAbove.nEff,
      },
    },
    nEffUnit: 'disjoint_window',
    evidence: baseRates.evidence,
  }
}

/**
 * What happened over ALL eligible windows — the base-rate population, not the analogues.
 *
 * The buckets come from the STORED `end_up5` / `end_dn5` flags rather than from a fresh
 * threshold on the return, so "finished at or beyond +5%" means the same thing here as it
 * does everywhere else in the product (`DATA_MODEL.md §4`). Inventing a second ±5% test
 * is how two parts of one page come to disagree about the same window.
 */
function distributionOf(returns: readonly ReturnRow[], horizon: number): Distribution {
  const n = returns.length
  const up = returns.filter((r) => r.endUp5).length
  const down = returns.filter((r) => r.endDn5).length
  const sorted = returns.map((r) => r.fwdReturn).sort((a, b) => a - b)
  const at = (q: number): number => sorted.length === 0 ? 0 : sorted[
    Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!

  return {
    horizonDays: horizon,
    basis: 'base_rate',
    buckets: [
      { key: 'up_5_plus', probability: n === 0 ? 0 : up / n, count: up },
      { key: 'flat_5', probability: n === 0 ? 0 : (n - up - down) / n, count: n - up - down },
      { key: 'down_5_plus', probability: n === 0 ? 0 : down / n, count: down },
    ],
    returnStats: {
      mean: n === 0 ? 0 : sorted.reduce((t, v) => t + v, 0) / n,
      median: at(0.5), p10: at(0.1), p90: at(0.9),
      best: sorted[sorted.length - 1] ?? 0,
      worst: sorted[0] ?? 0,
      // `METHODOLOGY.md §1` reserves the total-return series for return statistics.
      basis: 'total_adj',
    },
  }
}

/**
 * The disclosed negative (`ADR-012`, `ADR-018`).
 *
 * ABSENT ENTIRELY when the conditional surface is below the evidence gate — the same rule
 * `METHODOLOGY.md §7` applies to any suppressed claim, and the reason it matters here is
 * that a suppressed conditional figure with an `edge` beside it would publish the
 * suppressed number by subtraction.
 *
 * `edge` HAS NO INTERVAL and that is deliberate, not an omission. It is today's edge for
 * one query. The cell row `loadMetrics` reads does carry `edge_ci_*` since `BACK-010`, but
 * that bounds the MEAN edge over the backtest, a different quantity (`ADR-022`).
 * Attaching it here would put a real interval on the wrong number. So nothing is
 * serialised: absent, never `null` standing in for a number (`API.md §7`).
 */
function conditionalOf(
  lookup: AnalogueLookup, request: AnalysisQuery, metrics: MetricsRow | null,
): { conditional: Conditional } | null {
  const published = lookup.published
  if (published.evidence === 'INSUFFICIENT') return null

  const cell = request.metric === 'touch'
    ? published.touch.find((c) => c.target === request.target)
    : published.endAbove.find((c) => c.target === request.target)
  if (cell === undefined) return null

  const skill = skillOf(metrics)
  return {
    conditional: {
      basis: 'conditional',
      probability: {
        value: cell.probability, ci: cell.ci,
        sampleSize: cell.n, effectiveSampleSize: cell.nEff,
      },
      nEffUnit: 'episode',
      edge: { value: cell.edge.value, vsBaseRate: cell.baseRate },
      ...(skill === null ? {} : { measuredSkill: skill }),
      similarityMin: lookup.similarityMin,
    },
  }
}

/**
 * Brier skill against the base rate, READ from the stored run rather than derived.
 *
 *     skill = 1 − brier_model / brier_base_rate
 *
 * Phase 5 answered this over 421,659 predictions; recomputing it from anything available
 * at request time would be a second answer to a settled question, and a worse one.
 * Absent when the run has no row for this scope — never invented (`PRD.md` rule 1).
 */
function skillOf(metrics: MetricsRow | null): MeasuredSkill | null {
  if (metrics === null || metrics.brier === null || metrics.baselineBaseRate === null) return null
  if (metrics.baselineBaseRate === 0) return null
  const brierSkillScore = 1 - metrics.brier / metrics.baselineBaseRate
  return {
    brierSkillScore,
    scope: 'overall',
    n: metrics.n,
    runId: metrics.runId,
    modelVersion: metrics.modelVersion,
    // A key, not prose. Derived by a fixed rule, never authored per response.
    verdict: brierSkillScore > 0 ? 'positive_skill' : 'no_skill',
  }
}

/**
 * ⚠ **`calibration` DESCRIBES THE CONDITIONAL MODEL, NOT THE PUBLISHED BASE RATE**, and
 * it carries `basis: "conditional"` so nothing can read it as the latter.
 *
 * `backtest_metrics.calibration_bins` is the curve of what the similarity engine
 * predicted against what happened — that is the thing that was measured, and it is
 * monotonically overconfident (`ADR-018`: says 93%, right 81%). Presenting it as the base
 * rate's calibration would attach a measurement of the retired claim to the published one,
 * which is precisely the inheritance `PROD-001` exists to prevent.
 */
function honestyOf(
  baseRates: PublishableBaseRates, metrics: MetricsRow | null, conditional: number | null,
): Honesty {
  const sampleQuality = {
    sampleSize: baseRates.n,
    effectiveSampleSize: baseRates.nEff,
    unit: 'disjoint_window' as const,
    evidence: baseRates.evidence,
  }
  const bins = metrics?.calibrationBins
  if (bins == null || bins.length === 0 || conditional === null) return { sampleQuality }

  // THE BIN THE DISPLAYED FIGURE FALLS IN, which is the only one that answers the
  // reader's question: "when this model said about this much, how often was it right?"
  //
  // The first draft showed the WORST-calibrated bin instead, on the reasoning that the
  // honest thing is the least flattering one. On production that selected a bin holding
  // **7 of 11,227 predictions** — noise, presented as a characterisation of the model.
  // Picking the extreme of a distribution is cherry-picking whichever direction it
  // flatters; `/performance` (`API-006`) is where the whole curve belongs.
  const index = Math.min(9, Math.max(0, Math.floor(conditional * 10)))
  const bin = bins.find((b) => b.bin === index)
  if (bin === undefined || bin.n === 0) return { sampleQuality }

  return {
    calibration: {
      basis: 'conditional',
      bucket: `${(bin.bin / 10).toFixed(1)}-${((bin.bin + 1) / 10).toFixed(1)}`,
      predicted: bin.pred,
      observed: bin.obs,
      n: bin.n,
    },
    sampleQuality,
  }
}

/**
 * Which features actually matched, per `METHODOLOGY.md §3.2`:
 * `matchQuality = 1 − |f(query) − mean(f(analogues))|`.
 *
 * ⚠ **NO `percentile` FIELD, AND NO `raw`.** `API.md §4` v1 showed both. Only SEVEN of the
 * ten features are percentile-ranked (`RANKED_FEATURES`); `fMomentum` is RSI/100 and
 * `fPos52w` / `fBbPos` are positions within a range. Emitting a `percentile` for those
 * would label a scaled reading as a rank it is not. `ranked` says which is which, and the
 * raw indicator values belong to `/api/stocks/:ticker/indicators` (`API-005`), which
 * exists for the technical drawer.
 */
function whyOf(lookup: AnalogueLookup): FeatureExplanation[] {
  const mean = lookup.analogueMeanFeatures
  return (Object.keys(lookup.query) as (keyof typeof lookup.query)[]).map((key) => ({
    key,
    value: lookup.query[key],
    ranked: RANKED.has(key as string),
    // No analogues selected: there is nothing to have matched, and 1 would read as a
    // perfect match. Reported as 0 alongside an empty episode list.
    matchQuality: mean === null ? 0 : 1 - Math.abs(lookup.query[key] - mean[key]),
  }))
}

const RANKED = new Set<string>([
  'fTrendMid', 'fTrendLong', 'fTrendStruct', 'fRetShort', 'fRetMid', 'fVolume', 'fVolatility',
])

/**
 * The analogue episodes, GROUPED BY EPISODE AND NEVER BY DAY (`API.md §4`).
 *
 * The payload's shape carries the statistics: a client cannot render 250 rows and imply
 * 250 independent observations, because it was never sent 250 rows.
 *
 * Empty when the conditional surface is suppressed — the episodes ARE the suppressed
 * evidence, and listing them under a withheld probability invites the reader to do the
 * arithmetic the gate declined to publish.
 */
function episodesOf(
  published: PublishedAnalysis,
  frequencies: AnalogueLookup['frequencies'],
  request: AnalysisQuery,
): EpisodeSummary[] {
  if (published.evidence === 'INSUFFICIENT') return []
  const cell = request.metric === 'touch'
    ? frequencies.touch.find((c) => c.target === request.target)
    : frequencies.endAbove.find((c) => c.target === request.target)
  if (cell === undefined) return []
  return cell.episodes.map((e) => ({
    startDate: e.startDate, endDate: e.endDate, days: e.days, successRate: e.successRate,
  }))
}

/**
 * Every eligible window's realised return, filtered by the SAME `eligibleCandidates` the
 * search and the base rate use.
 *
 * The SQL predicate is a pre-filter for size only; `eligibleCandidates` re-asserts
 * conditions 2 and 4 on what arrives, so the distribution and the base rate are drawn
 * from one population by one predicate rather than by two filters that agree today
 * (`METHODOLOGY.md §10`).
 */
async function loadReturns(
  pool: pg.Pool, stockId: number, horizon: number, today: string,
): Promise<ReturnRow[]> {
  const { rows } = await pool.query<ReturnRow>(
    `SELECT f.bar_index AS "barIndex",
            to_char(o.end_date, 'YYYY-MM-DD') AS "endDate",
            o.fwd_return_ta::float8 AS "fwdReturn",
            o.end_up5 AS "endUp5", o.end_dn5 AS "endDn5"
       FROM features f
       JOIN outcomes o
         ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $2
      WHERE f.stock_id = $1 AND f.feature_version = $3
        AND f.bar_index >= 500 AND o.end_date < $4::date`,
    [stockId, horizon, FEATURE_VERSION, today])
  return eligibleCandidates(rows, today).eligible.map((r) => ({ ...r, barIndex: Number(r.barIndex) }))
}

/**
 * The stored backtest metrics for this exact cell.
 *
 * Scoped to `overall` at the requested `(horizon, target, metric)` — the 36 per-cell rows
 * `BACK-005` wrote. `ADR-018` notes the pooled figure flatters: it is better than 34 of
 * the 36 cells, because opposite biases cancel. Serving the cell the reader is looking at
 * is the honest one.
 */
async function loadMetrics(pool: pg.Pool, request: AnalysisQuery): Promise<MetricsRow | null> {
  const { rows } = await pool.query<MetricsRow>(
    `SELECT m.run_id AS "runId", m.n, m.brier::float8 AS brier,
            m.baseline_base_rate::float8 AS "baselineBaseRate",
            r.model_version AS "modelVersion",
            m.calibration_bins AS "calibrationBins"
       FROM backtest_metrics m
       JOIN backtest_runs r ON r.id = m.run_id
      WHERE m.scope = 'overall' AND m.horizon = $1 AND m.target = $2 AND m.metric = $3
        AND r.status = 'COMPLETED'
      ORDER BY m.run_id DESC
      LIMIT 1`,
    [request.horizon, request.target, request.metric])
  return rows[0] ?? null
}

/**
 * Historical levels (`PRD.md §4.2` "Level historis"), newest computation only.
 *
 * `distancePercent` is against the latest close, which is what makes a level readable as
 * "6.6% below here" rather than as a bare price.
 */
async function loadLevels(
  pool: pg.Pool, stockId: number, lookup: AnalogueLookup,
): Promise<Level[]> {
  const { rows } = await pool.query<Omit<Level, 'distancePercent'> & { price: number }>(
    `SELECT l.price::float8 AS price, l.kind, l.touch_count AS "touchCount",
            to_char(l.first_touch, 'YYYY-MM-DD') AS "firstTouch",
            to_char(l.last_touch, 'YYYY-MM-DD') AS "lastTouch"
       FROM levels l
      WHERE l.stock_id = $1
        AND l.as_of = (SELECT max(as_of) FROM levels WHERE stock_id = $1)
      ORDER BY l.price DESC`, [stockId])

  const { rows: [bar] } = await pool.query<{ close: number }>(
    `SELECT close::float8 AS close FROM price_bars
      WHERE stock_id = $1 ORDER BY date DESC LIMIT 1`, [stockId])
  const close = bar?.close
  void lookup

  return rows.map((l) => ({
    ...l,
    // Absent would be better than wrong, but a level list with no reference price is not
    // renderable at all; there is always a latest bar if the stock is `OK`.
    distancePercent: close === undefined || close === 0 ? 0 : (l.price - close) / close,
  }))
}

const PROBABILITY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['value', 'ci', 'sampleSize', 'effectiveSampleSize'],
  properties: {
    value: { type: 'number' },
    ci: {
      type: 'object', additionalProperties: false, required: ['low', 'high'],
      properties: { low: { type: 'number' }, high: { type: 'number' } },
    },
    sampleSize: { type: 'integer' },
    effectiveSampleSize: { type: 'integer' },
  },
} as const

/**
 * `additionalProperties: false` everywhere, and `signal` and `conditional` are separate
 * objects with different required fields — so a conditional figure cannot be serialised
 * into the answer's slot even by a mistake upstream (`ADR-018`, `PRD.md §6` rule 6).
 * Neither `directionScore` nor `headline` has anywhere to land (`ADR-019`).
 */
export const ANALYSIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['ticker', 'asOf', 'signal', 'distribution', 'honesty', 'why', 'episodes', 'levels'],
  properties: {
    ticker: { type: 'string' },
    asOf: { type: 'string' },
    signal: {
      type: 'object', additionalProperties: false,
      required: ['basis', 'probabilities', 'nEffUnit', 'evidence'],
      properties: {
        basis: { type: 'string', enum: ['base_rate'] },
        nEffUnit: { type: 'string', enum: ['disjoint_window'] },
        evidence: { type: 'string', enum: ['STRONG', 'LIMITED', 'INSUFFICIENT'] },
        probabilities: {
          type: 'object', additionalProperties: false, required: ['touch', 'endAbove'],
          properties: { touch: PROBABILITY_SCHEMA, endAbove: PROBABILITY_SCHEMA },
        },
      },
    },
    distribution: {
      type: 'object', additionalProperties: false,
      required: ['horizonDays', 'basis', 'buckets', 'returnStats'],
      properties: {
        horizonDays: { type: 'integer' },
        basis: { type: 'string', enum: ['base_rate'] },
        buckets: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['key', 'probability', 'count'],
            properties: {
              key: { type: 'string' }, probability: { type: 'number' }, count: { type: 'integer' },
            },
          },
        },
        returnStats: {
          type: 'object', additionalProperties: false,
          required: ['mean', 'median', 'p10', 'p90', 'best', 'worst', 'basis'],
          properties: {
            mean: { type: 'number' }, median: { type: 'number' },
            p10: { type: 'number' }, p90: { type: 'number' },
            best: { type: 'number' }, worst: { type: 'number' },
            basis: { type: 'string', enum: ['total_adj'] },
          },
        },
      },
    },
    conditional: {
      type: 'object', additionalProperties: false,
      required: ['basis', 'probability', 'nEffUnit', 'edge', 'similarityMin'],
      properties: {
        basis: { type: 'string', enum: ['conditional'] },
        probability: PROBABILITY_SCHEMA,
        nEffUnit: { type: 'string', enum: ['episode'] },
        edge: {
          type: 'object', additionalProperties: false, required: ['value', 'vsBaseRate'],
          properties: { value: { type: 'number' }, vsBaseRate: { type: 'number' } },
        },
        measuredSkill: {
          type: 'object', additionalProperties: false,
          required: ['brierSkillScore', 'scope', 'n', 'runId', 'modelVersion', 'verdict'],
          properties: {
            brierSkillScore: { type: 'number' },
            scope: { type: 'string' }, n: { type: 'integer' },
            runId: { type: 'integer' }, modelVersion: { type: 'string' },
            verdict: { type: 'string', enum: ['no_skill', 'positive_skill'] },
          },
        },
        // `nullable: true`, not a type array — see `bars.test.ts`. A type array is valid
        // JSON Schema and fast-json-stringify does not honour it, which drops the value
        // from a 200 response with no error anywhere.
        similarityMin: { type: 'number', nullable: true },
      },
    },
    honesty: {
      type: 'object', additionalProperties: false, required: ['sampleQuality'],
      properties: {
        calibration: {
          type: 'object', additionalProperties: false,
          required: ['basis', 'bucket', 'predicted', 'observed', 'n'],
          properties: {
            basis: { type: 'string', enum: ['conditional'] },
            bucket: { type: 'string' }, predicted: { type: 'number' },
            observed: { type: 'number' }, n: { type: 'integer' },
          },
        },
        sampleQuality: {
          type: 'object', additionalProperties: false,
          required: ['sampleSize', 'effectiveSampleSize', 'unit', 'evidence'],
          properties: {
            sampleSize: { type: 'integer' }, effectiveSampleSize: { type: 'integer' },
            unit: { type: 'string', enum: ['disjoint_window'] },
            evidence: { type: 'string' },
          },
        },
      },
    },
    why: {
      type: 'object', additionalProperties: false, required: ['features'],
      properties: {
        features: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['key', 'value', 'ranked', 'matchQuality'],
            properties: {
              key: { type: 'string' }, value: { type: 'number' },
              ranked: { type: 'boolean' }, matchQuality: { type: 'number' },
            },
          },
        },
      },
    },
    episodes: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['startDate', 'endDate', 'days', 'successRate'],
        properties: {
          startDate: { type: 'string' }, endDate: { type: 'string' },
          days: { type: 'integer' }, successRate: { type: 'number' },
        },
      },
    },
    levels: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['price', 'kind', 'touchCount', 'firstTouch', 'lastTouch', 'distancePercent'],
        properties: {
          price: { type: 'number' }, kind: { type: 'string' },
          touchCount: { type: 'integer' },
          firstTouch: { type: 'string' }, lastTouch: { type: 'string' },
          distancePercent: { type: 'number' },
        },
      },
    },
  },
} as const

/** Request schema. Fastify rejects anything else as `VALIDATION_ERROR` (`API.md §1`). */
export const ANALYSIS_REQUEST_SCHEMA = {
  params: {
    type: 'object',
    required: ['ticker'],
    properties: { ticker: { type: 'string', pattern: '^[A-Z]{1,6}$' } },
  },
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      horizon: { type: 'integer', enum: [...HORIZONS_ALLOWED] },
      target: { type: 'number', enum: [...TARGETS_ALLOWED] },
      metric: { type: 'string', enum: [...METRICS_ALLOWED] },
    },
  },
} as const

/** `API.md §4`'s documented defaults, in one place so the route and the cache key agree. */
export function analysisQueryOf(
  params: { ticker?: string }, query: { horizon?: number; target?: number; metric?: string },
): AnalysisQuery {
  return {
    ticker: params.ticker ?? '',
    horizon: query.horizon ?? 30,
    target: query.target ?? 0.05,
    metric: (query.metric ?? 'touch') as AnalysisMetric,
  }
}
