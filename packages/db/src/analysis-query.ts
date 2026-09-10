import type pg from 'pg'
import {
  FEATURE_KEYS, FEATURE_VERSION, HORIZONS, analyseQuery, publishAnalysis,
  publishableBaseRates, toFeatureVector,
  type AnalogueSearchResult, type FeatureKey, type FeatureVector,
  type OutcomeFrequencies, type PublishableBaseRates, type PublishedAnalysis,
} from '@sahamz/core'
import {
  SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow,
} from './columns.js'

/**
 * Loads a same-stock candidate pool, runs the similarity search (HIST-003) and reports
 * outcome frequency over the whole target x metric surface for the horizon (PROB-001).
 *
 * IT LIVES IN `packages/db` SO THERE IS ONE LIVE PATH (`API-004`). The CLI
 * (`packages/jobs/src/analogues.ts`) and the API (`packages/api/src/analysis.ts`) both
 * call this. `ARCHITECTURE.md §2` requires the backtest and the live path to run "the
 * same function, differing only in the bars handed to it", and a serving layer that
 * re-implemented the load-and-orchestrate half would be a third copy of the sequence
 * whose middle step — pairing an analogue with its own outcome row — has a wrong answer
 * available. `packages/jobs` keeps only the CLI formatting.
 *
 * The SQL pre-filters on `bar_index` and `end_date` purely so a 46-year history does not
 * cross the process boundary in full. It is an optimisation and nothing more —
 * `findAnalogues` re-asserts both conditions on everything it receives, so a mistake in
 * this WHERE clause can make the search slower or the pool smaller, but it cannot let a
 * leaking candidate through. That is deliberate: `BACK-001` runs the same core function
 * from the backtest, and a leak-critical predicate that lives only in SQL is one that
 * has to be written correctly twice.
 *
 * SEARCH AND CLUSTERING ARE `analyseQuery`, WHICH THE BACKTEST ALSO CALLS (BACK-001).
 * This file no longer sequences `findAnalogues` -> join -> `outcomeFrequencies` itself.
 * That sequence contains a join — analogue to outcome row — with a wrong answer
 * available, and writing it twice is how the two paths become *equivalent* instead of
 * identical (`ARCHITECTURE.md §2`). What is left here is SQL, the base rate, and
 * formatting.
 *
 * SINCE `ADR-020` THE BASE RATE COMES FROM THE SAME PLACE IN BOTH PATHS. This file used
 * to read the all-history `base_rates` view — the one respect in which it differed from
 * `packages/jobs/src/backtest.ts`. `ADR-018` made the base rate the published claim, and
 * a published claim has to be the quantity that was measured: 421,659 walk-forward
 * predictions scored `pointInTimeBaseRates`, and nothing ever validated the view. The two
 * also disagree by **7.35pp** on PLTR at H=30, because a third of that ticker's outcome
 * rows precede the bar-500 eligibility floor the view does not apply.
 *
 * So there is no second query. The base rate is computed from the candidate pool this
 * function already loaded, by the same `eligibleCandidates` predicate the search applies
 * — which is `METHODOLOGY.md §10`'s "over the same eligible history" holding by
 * construction rather than by two filters agreeing. The view keeps its refresh in
 * `cli.ts` and is a diagnostic; nothing here reads it.
 *
 * THE HORIZON IS NOT A DISPLAY PARAMETER. It selects which `outcomes` row is joined, it
 * sets condition 4 through `end_date < q`, and it sets the episode gap. The four
 * horizons are therefore four separate searches over four different candidate pools, not
 * one search read four ways — see `searchAnalogueSurface`.
 */

export interface AnalogueQuery {
  readonly ticker: string
  readonly queryDate: string
  readonly horizon: number
}

export interface AnalogueLookup extends AnalogueSearchResult {
  readonly ticker: string
  readonly queryDate: string
  readonly horizon: number
  readonly query: FeatureVector
  /** Candidates the SQL returned, before the core re-asserted the conditions. */
  readonly poolSize: number
  /**
   * Episode-weighted outcome frequency for every target on both metrics (PROB-001),
   * each cell carrying its Wilson interval on `n_eff` (PROB-002).
   *
   * `touch` and `endAbove` are separate arrays with separate cell types and no merged
   * field between them, all the way from the stored column to here.
   *
   * THIS IS THE COMPUTATION, NOT THE PAYLOAD. It holds a probability at every `n_eff`,
   * including `n_eff = 1`. Anything that displays or serialises must read `published`
   * instead — `PROB-004` will need the ungated numbers to compute edge, which is why
   * both are here.
   */
  readonly frequencies: OutcomeFrequencies
  /**
   * The same surface after the evidence gate (PROB-003, `METHODOLOGY.md §7`). Below
   * `n_eff = 10` the probabilities, the intervals and the score are **absent** from
   * this object, so a consumer cannot render what it was never given.
   */
  readonly published: PublishedAnalysis
  /**
   * THE PUBLISHED CLAIM SINCE `ADR-018`: the point-in-time base rate for every cell of
   * this horizon, each with `n`, `n_eff` and its interval (`PROD-002`, `ADR-020`).
   *
   * `n_eff` here is the **disjoint-window** count `⌊N/H⌋`, not an episode count — the
   * eligible pool is contiguous, so clustering it returns 1. `unit` says so on every
   * cell, because two different quantities now reach a reader as "n_eff".
   *
   * `baseRates.rates` is the bare subtrahend `publishAnalysis` and `edgeOf` take, carried
   * on the same object so the published figure and the one edge is measured against
   * cannot come from different computations.
   */
  readonly baseRates: PublishableBaseRates
  /**
   * The mean feature vector of the SELECTED analogues, or `null` when none were.
   *
   * Carried because `matchQuality` (`API.md §4`, `METHODOLOGY.md §3.2`) is
   * `1 − |f(query) − mean(f(analogues))|` per feature, and the analogues' vectors exist
   * only inside this function. Computing it here costs one pass over at most `k` rows;
   * making the API re-fetch them would be a second load of the same data and a second
   * chance to pair a date with another date's vector.
   */
  readonly analogueMeanFeatures: FeatureVector | null
}

/** Returns null when the query date has no feature vector — not an empty result. */
export async function searchAnalogues(
  pool: pg.Pool, request: AnalogueQuery,
): Promise<AnalogueLookup | null> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active AND status = 'OK'`, [request.ticker])
  if (!stock) return null

  const { rows: [queryRow] } = await pool.query<CandidateRow>(
    `SELECT ${SELECT_FEATURES} FROM features f
      WHERE f.stock_id = $1 AND f.date = $2 AND f.feature_version = $3`,
    [stock.id, request.queryDate, FEATURE_VERSION])
  // A date with no feature row is not eligible for analysis at all. Returning an empty
  // analogue set instead would present "no similar days found" for what is really
  // "this date cannot be analysed" (METHODOLOGY.md §2 warm-up).
  if (!queryRow) return null

  const { rows } = await pool.query<CandidateRow>(
    `SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
            to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
            ${SELECT_OUTCOME_FLAGS}, ${SELECT_FEATURES}
       FROM features f
       JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
      WHERE f.stock_id = $1 AND f.feature_version = $2
        AND f.bar_index >= 500
        AND o.end_date < $4::date
      ORDER BY f.date`,
    [stock.id, FEATURE_VERSION, request.horizon, request.queryDate])

  // Mapped ONCE. The base rate and the analogue search must be the same population —
  // `METHODOLOGY.md §10`, "over the same eligible history" — and two `.map()` calls over
  // the same rows would be two populations that happen to agree today.
  const candidates = rows.map(rowToCandidate)

  // Search and clustering, in the ONE function the backtest also calls (BACK-001).
  // Clustered over the analogues the search RETURNED, not the whole pool, and the stored
  // outcome row travels in attached to its own candidate — which cell reads which flag
  // is `probability.ts`'s decision and is made once.
  const analysis = analyseQuery(
    toFeatureVector(queryRow as unknown as FeatureVector),
    candidates,
    request.queryDate,
    request.horizon,
  )

  // The published claim (`ADR-018`), from the pool the analogues were drawn from and the
  // same `eligibleCandidates` predicate — no second query, no view, no second filter to
  // fall out of step (`ADR-020`). It throws on an empty eligible pool rather than
  // reporting zero, which is `ADR-012`'s requirement met more strictly than the old
  // "no base_rates row" branch met it: there is no path here that yields a probability
  // without its base rate, because they are computed from one array.
  const baseRates = publishableBaseRates(candidates, request.queryDate, request.horizon)

  // Mean over the analogues the search RETURNED, looked up by their own dates through
  // the same map `analyseQuery` pairs outcomes with — not by position, which would drift
  // the moment the sort changed.
  const byDate = new Map(candidates.map((c) => [c.date, c]))
  const selected = analysis.search.analogues
    .map((a) => byDate.get(a.date))
    .filter((c): c is NonNullable<typeof c> => c !== undefined)
  const analogueMeanFeatures = selected.length === 0 ? null : meanVector(selected.map((c) => c.features))

  return {
    ...analysis.search,
    frequencies: analysis.frequencies,
    published: publishAnalysis(analysis.frequencies, baseRates.rates),
    baseRates,
    analogueMeanFeatures,
    ticker: request.ticker,
    queryDate: request.queryDate,
    horizon: request.horizon,
    query: toFeatureVector(queryRow as unknown as FeatureVector),
    poolSize: rows.length,
  }
}

/** Per-feature mean over a non-empty set of vectors. */
function meanVector(vectors: readonly FeatureVector[]): FeatureVector {
  const sums = {} as Record<FeatureKey, number>
  for (const key of FEATURE_KEYS) sums[key] = 0
  for (const v of vectors) for (const key of FEATURE_KEYS) sums[key] += v[key]
  for (const key of FEATURE_KEYS) sums[key] /= vectors.length
  return sums
}

export interface AnalogueSurface {
  readonly ticker: string
  readonly queryDate: string
  /** One entry per horizon, each its own search over its own candidate pool. */
  readonly byHorizon: readonly AnalogueLookup[]
}

/**
 * The full horizon x target x metric surface for one query date.
 *
 * Returns null on the same condition `searchAnalogues` does — an unanalysable date is
 * unanalysable at every horizon, so there is no partial surface to report.
 */
export async function searchAnalogueSurface(
  pool: pg.Pool, request: { ticker: string; queryDate: string; horizons?: readonly number[] },
): Promise<AnalogueSurface | null> {
  const byHorizon: AnalogueLookup[] = []
  for (const horizon of request.horizons ?? HORIZONS) {
    const lookup = await searchAnalogues(pool, { ...request, horizon })
    if (!lookup) return null
    byHorizon.push(lookup)
  }
  return { ticker: request.ticker, queryDate: request.queryDate, byHorizon }
}

