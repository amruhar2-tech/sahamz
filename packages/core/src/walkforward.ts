import type { QueryAnalysis } from './analysis.js'
import type { PublishedAnalysis } from './evidence.js'

/**
 * The walk-forward protocol (BACK-001). See docs/METHODOLOGY.md §9 and §12.
 *
 *     for each prediction date t, stepping 5 trading bars, starting at bar 1000:
 *         features(t)  <- bars <= t only
 *         analogues    <- dates d with d + H < t
 *         prediction   <- p-hat, n, n_eff, CI, score
 *         store with model_version, feature_version, dataset_version
 *
 * Everything in that block except the schedule and the storage shape already exists and
 * is used by the live path — `analyseQuery` is the middle two lines. This file is the
 * first and the last: which dates get asked, and what a prediction looks like once it
 * is a row. Both are pure, so both are unit-testable without a database, which is the
 * only way the harness gets tested at all: there is no test database in this repository.
 *
 * WHY THE SCHEDULE IS NOT A `WHERE` CLAUSE. `bar_index >= 1000 AND (bar_index - 1000) %
 * 5 = 0` is one line of SQL and it was written here instead, because the two parameters
 * in it are methodology and both have a wrong value that looks fine:
 *
 *   - **Step 5, not 1.** Consecutive prediction dates share almost all of their analogue
 *     pool and almost all of their outcome window. Evaluating on them inflates the
 *     evaluation set exactly the way overlapping windows inflate `n` (§5.2) — the same
 *     mistake, one level up, and it makes every backtest metric look more certain than
 *     it is. A step of 1 would produce five times as many rows and no more evidence.
 *   - **Start at bar 1000, not at the first eligible bar.** Roughly four years of
 *     history before the first prediction, so the expanding percentile base (§3.1) is
 *     not thin when the first prediction is made. Condition 2 only asks for bar 500;
 *     this is stricter, on purpose, and it is stricter for the *query*, not for the
 *     candidates.
 *
 * Both are stored in `backtest_runs.config`, so a run that used other values says so.
 */

/** `METHODOLOGY.md §9`. 1-based bar ordinal, matching `features.bar_index`. */
export const BACKTEST_START_BAR = 1000
/** `METHODOLOGY.md §9`. Trading bars between consecutive prediction dates. */
export const BACKTEST_STEP_BARS = 5

/**
 * `METHODOLOGY.md` header, and `predictions.model_version`. Bump when scoring,
 * selection or probability logic changes (§12) — that is `similarity.ts`, `episodes.ts`,
 * `probability.ts`, `wilson.ts`, `score.ts` and `analysis.ts`, which is why the constant
 * lives beside them rather than in the job that happens to write it. The feature side is
 * `FEATURE_VERSION` in `packages/jobs/src/compute.ts`, and `dataset_version` is the
 * ingestion run id.
 */
export const MODEL_VERSION = 'model-v1'

/** One eligible date, as the schedule sees it. `features` rows satisfy this. */
export interface ScheduleEntry {
  readonly date: string
  /** 1-based ordinal in the stock's full bar history (`features.bar_index`). */
  readonly barIndex: number
}

export interface ScheduleConfig {
  readonly startBar?: number
  readonly step?: number
}

/**
 * The prediction dates of one stock: eligible dates on the step grid, ascending.
 *
 * The grid is anchored on `startBar` and measured in BAR INDICES, not in positions
 * within `eligible`. Those differ the moment a date is eligible for analysis but its
 * neighbour is not — the ordinal counts price bars while the array counts feature rows
 * — and the doc says "stepping 5 trading bars". An eligible date that does not sit on
 * the grid is skipped; a grid point with no eligible date is simply absent, and neither
 * shifts the dates that follow.
 */
export function walkForwardSchedule(
  eligible: readonly ScheduleEntry[],
  config: ScheduleConfig = {},
): ScheduleEntry[] {
  const startBar = config.startBar ?? BACKTEST_START_BAR
  const step = config.step ?? BACKTEST_STEP_BARS
  if (!Number.isInteger(startBar) || startBar < 1) {
    throw new Error(`walkForwardSchedule: startBar must be a positive integer, got ${startBar}`)
  }
  if (!Number.isInteger(step) || step < 1) {
    throw new Error(`walkForwardSchedule: step must be a positive integer, got ${step}`)
  }

  const seen = new Set<number>()
  for (const entry of eligible) {
    // Two rows claiming one bar ordinal means the caller has pooled across stocks, and
    // the schedule would interleave two histories into one walk. It is cheap to notice
    // here and expensive to notice in a calibration curve.
    if (seen.has(entry.barIndex)) {
      throw new Error(`walkForwardSchedule: duplicate bar index ${entry.barIndex} (${entry.date})`)
    }
    seen.add(entry.barIndex)
  }

  return eligible
    .filter((e) => e.barIndex >= startBar && (e.barIndex - startBar) % step === 0)
    .sort((a, b) => a.barIndex - b.barIndex)
}

/**
 * One row of `predictions` (docs/DATA_MODEL.md §5), built in pure code so the INSERT
 * carries no arithmetic. Every field here is either copied or already computed; nothing
 * is derived at the database boundary, where it would be untested.
 */
export interface PredictionRow {
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: 'touch' | 'end_above'
  readonly probability: number
  readonly ciLow: number
  readonly ciHigh: number
  /** n — matching days. */
  readonly sampleSize: number
  /** n_eff — independent episodes. Every interval above was computed on this. */
  readonly effectiveSampleSize: number
  readonly directionScore: number | null
  readonly baseRate: number
  readonly edge: number
  /** The dates that produced the number, in the order the search returned them. */
  readonly analogueDates: readonly string[]
  readonly similarityMin: number
}

/**
 * The storable rows of one prediction — **empty when the evidence gate suppressed it.**
 *
 * That is not a shortcut. `METHODOLOGY.md §7` says a suppressed claim does not reach the
 * DOM, and `predictions.probability` is `NOT NULL`, so there is no shape in which a
 * suppressed cell could be stored honestly. What follows matters for `BACK-005`: the
 * backtest scores **what the product would actually have published**, which is the only
 * population a calibration curve can be about. Nothing is lost by not storing the rest,
 * because the schedule is a pure function of `config` and the `features` table — the
 * dates that were attempted and produced nothing are recoverable exactly, by
 * re-deriving them with `walkForwardSchedule`.
 *
 * `analogue_dates` comes off the search rather than being recomputed, and the database
 * checks `cardinality(analogue_dates) = sample_size`, so a row whose audit trail does
 * not match its own `n` is rejected by the storage layer as well as by this function.
 */
export function predictionRows(
  analysis: QueryAnalysis, published: PublishedAnalysis,
): PredictionRow[] {
  if (published.horizon !== analysis.horizon) {
    throw new Error(
      `predictionRows: analysis is H=${analysis.horizon} but the payload is H=${published.horizon}`)
  }
  if (published.n !== analysis.search.n) {
    throw new Error(
      `predictionRows: payload n=${published.n} but the search returned ${analysis.search.n}`)
  }
  if (published.evidence === 'INSUFFICIENT') return []

  const analogueDates = analysis.search.analogues.map((a) => a.date)
  const similarityMin = analysis.search.similarityMin
  if (similarityMin === null) {
    // Unreachable above the gate — n_eff >= 10 requires n >= 10 — and `similarity_min`
    // is NOT NULL, so guessing a value here would be inventing one (AI_DEVELOPMENT §4.9).
    throw new Error(`predictionRows: published payload at n=${published.n} has no similarity floor`)
  }
  // Present only at H=30 (METHODOLOGY.md §6). Repeated on every row of that payload
  // rather than singled out onto one of them: the score describes the prediction, not
  // one of its cells, and all nine rows are written from one payload in one transaction.
  const directionScore = published.directionScore ?? null

  const common = {
    predictionDate: analysis.queryDate,
    horizon: published.horizon,
    sampleSize: published.n,
    effectiveSampleSize: published.nEff,
    directionScore,
    analogueDates,
    similarityMin,
  }

  return [
    ...published.touch.map((cell): PredictionRow => ({
      ...common,
      target: cell.target,
      metric: 'touch',
      probability: cell.probability,
      ciLow: cell.ci.low,
      ciHigh: cell.ci.high,
      baseRate: cell.baseRate,
      edge: cell.edge.value,
    })),
    ...published.endAbove.map((cell): PredictionRow => ({
      ...common,
      target: cell.target,
      metric: 'end_above',
      probability: cell.probability,
      ciLow: cell.ci.low,
      ciHigh: cell.ci.high,
      baseRate: cell.baseRate,
      edge: cell.edge.value,
    })),
  ]
}

/**
 * A canonical, base-rate-free text form of one query's evidence — the input to the
 * reproducibility digest (`METHODOLOGY.md §9`, "same dataset version + same model
 * version => byte-identical output").
 *
 * WHAT IT COVERS: everything the harness itself computes — the analogue dates, `n`,
 * `n_eff`, the similarity floor, and every cell's point estimate and interval. What it
 * does not cover is the base rate and the edge, and that is the correct boundary rather
 * than a gap: the base rate is an INPUT to this pipeline, supplied per run, and
 * `publishAnalysis` is a pure function of `(frequencies, baseRates)`. Two runs whose
 * digests agree and whose base rates agree have identical payloads; two runs whose
 * digests agree and whose base rates differ have differing payloads *because the input
 * differed*, which is information the digest should not swallow.
 *
 * WHAT IT DELIBERATELY OMITS: `eligible`, `rejectedNotClosed` and `rejectedTooEarly`.
 * Those count what the caller handed the search, so they change when a caller pre-filters
 * for speed — an optimisation that cannot change a single prediction. Including them
 * would make the digest report a faster run as an unreproducible one.
 *
 * Numbers are `Number.prototype.toString()`, which is the shortest representation that
 * round-trips exactly. Deterministic, and lossless — a truncating format would let two
 * genuinely different runs agree.
 */
export function canonicalAnalysis(ticker: string, analysis: QueryAnalysis): string {
  const { search, frequencies } = analysis
  const lines = [
    ['Q', ticker, analysis.queryDate, analysis.horizon, search.n, frequencies.nEff,
      num(search.similarityMin)].join('\t'),
    ['A', ...search.analogues.map((a) => a.date)].join('\t'),
  ]
  for (const cell of frequencies.touch) {
    lines.push(['C', 'touch', cell.flag, num(cell.target), num(cell.pHat),
      num(cell.ci?.low ?? null), num(cell.ci?.high ?? null)].join('\t'))
  }
  for (const cell of frequencies.endAbove) {
    lines.push(['C', 'end_above', cell.flag, num(cell.target), num(cell.pHat),
      num(cell.ci?.low ?? null), num(cell.ci?.high ?? null)].join('\t'))
  }
  return lines.join('\n')
}

/** `null` is written as a name, not as an empty field — so it cannot read as `0`. */
function num(value: number | null): string {
  return value === null ? 'null' : value.toString()
}
