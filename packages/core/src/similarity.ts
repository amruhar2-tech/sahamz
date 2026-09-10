import { FEATURE_KEYS, type FeatureKey, type FeatureRow } from './features.js'

/**
 * Similarity search (HIST-003). See docs/METHODOLOGY.md §4.
 *
 * THE CANDIDATE FILTER IS THE WHOLE TASK. The distance metric is a square root over ten
 * numbers and nothing about it can go quietly wrong. Condition 4 can, and does:
 *
 *     d + H < q      correct — the analogue's outcome window CLOSED before the query
 *     d < q          wrong   — and it passes every test you would think to write
 *
 * Under `d < q` an analogue from ten days ago still has an outcome window running past
 * the query date. Live, that means quoting a "historical" outcome that has not happened
 * yet. In a backtest it is a direct leak of the future, it inflates apparent accuracy,
 * and every returned date still looks reassuringly historical.
 *
 * WHERE THE FILTER LIVES IS ALSO A DECISION. Conditions 2 and 4 are enforced HERE, in
 * the pure core, not in the SQL that loads candidates. `BACK-001` requires the live path
 * and the backtest to call the same core functions; a leak-critical predicate written in
 * a WHERE clause would have to be written twice, and the second one is where the leak
 * gets in. Callers may pre-filter in SQL for speed — that is an optimisation which
 * cannot weaken the guarantee, because this function re-asserts it on everything it is
 * handed.
 */

/** The ten features as a bare vector. `FeatureRow` satisfies this structurally. */
export type FeatureVector = { readonly [K in FeatureKey]: number }

/** Per-feature weights. `features-v1` is all 1.0 — see METHODOLOGY.md §3.2 and ADR-008. */
export type FeatureWeights = { readonly [K in FeatureKey]: number }

/**
 * Equal weights, deliberately. PRD2 §16 forbids inventing weights and there is no
 * out-of-sample validation that would justify any other number yet. `BACK-007` may
 * produce `features-v2`; it never edits this.
 */
export const FEATURE_WEIGHTS_V1: FeatureWeights = Object.freeze(
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, 1])) as FeatureWeights,
)

/** Engine parameters, exported so `/methodology` can report the live values (API-006). */
export const SEARCH_K = 250
export const SEARCH_MIN_SIMILARITY = 0.80
/** METHODOLOGY.md §4 condition 2 — percentile stability. `features.bar_index` is 1-based. */
export const SEARCH_MIN_BAR_INDEX = 500

/**
 * The minimum an eligibility decision needs: conditions 2 and 4 read these two fields
 * and nothing else.
 *
 * `endDate` is REQUIRED and comes from the stored `outcomes` row, so nothing carrying
 * this shape can exist for a date whose horizon has not fully closed — condition 3 is
 * structural rather than a filter someone can forget (docs/DATA_MODEL.md §4). It is
 * stored, never re-derived here: deriving "the bar H steps ahead" at query time is
 * exactly where off-by-one leakage lives.
 *
 * Separated from `Candidate` so a caller that does not need a feature vector does not
 * have to carry one. The dashboard (`API-003`) computes twelve base rates over ~82,000
 * eligible rows per cold request; requiring ten `double precision` columns per row to
 * decide a predicate that reads neither of them would be a large cost for nothing.
 * `Candidate` satisfies this structurally, so nothing about the search changes.
 */
export interface EligibilityInput {
  readonly endDate: string
  readonly barIndex: number
}

/** One eligible historical date, with the feature vector the search ranks it by. */
export interface Candidate extends EligibilityInput {
  readonly date: string
  readonly features: FeatureVector
}

export interface Analogue {
  readonly date: string
  /** The date this analogue's outcome window CLOSED. Not the episode boundary. */
  readonly endDate: string
  /**
   * 1-based ordinal in the stock's bar history. Carried through because episode
   * clustering measures gaps in TRADING BARS, not calendar days (METHODOLOGY.md §5.2)
   * — see `clusterEpisodes`, where using dates instead is a real and costly mistake.
   */
  readonly barIndex: number
  readonly distance: number
  readonly similarity: number
}

export interface AnalogueSearchResult {
  readonly analogues: readonly Analogue[]
  /** n — matching days actually used. NOT the effective sample size; see HIST-004. */
  readonly n: number
  /** Candidates that passed conditions 1–4, before the top-k cut. Context for how thin n is. */
  readonly eligible: number
  /** Rejected by condition 4. Non-zero is the filter working, not a problem. */
  readonly rejectedNotClosed: number
  /** Rejected by condition 2. */
  readonly rejectedTooEarly: number
  /** The weakest similarity actually returned. `predictions.similarity_min`. */
  readonly similarityMin: number | null
}

export interface SearchOptions {
  readonly weights?: FeatureWeights
  readonly k?: number
  readonly minSimilarity?: number
  readonly minBarIndex?: number
}

/** What survived conditions 2 and 4, and how much did not. */
export interface Eligibility<C extends EligibilityInput> {
  /** The candidate pool the query may be answered from. Not yet ranked or cut. */
  readonly eligible: readonly C[]
  /** Rejected by condition 2 — earlier than the `minBarIndex`th bar. */
  readonly rejectedTooEarly: number
  /** Rejected by condition 4 — the outcome window had not closed. */
  readonly rejectedNotClosed: number
}

/**
 * Conditions 2 and 4 of METHODOLOGY.md §4, and the ONLY place either one is written.
 *
 * Extracted from `findAnalogues` by `BACK-004`, which needs the same population for a
 * different reason. Edge is `p̂_conditional − p̂_base_rate` (§10), and §10 says the base
 * rate is measured "over the same eligible history" — so the numerator and the
 * denominator of edge must be drawn from the SAME set, or the difference between them
 * is partly an artefact of two different populations. Sharing this function is what
 * makes that true by construction rather than by two filters agreeing.
 *
 * Generic in the candidate type, so a caller carrying outcome rows on its candidates
 * (`EvidenceCandidate`) gets them back and does not have to join them again by date.
 */
export function eligibleCandidates<C extends EligibilityInput>(
  candidates: readonly C[], queryDate: string, options: { readonly minBarIndex?: number } = {},
): Eligibility<C> {
  const minBarIndex = options.minBarIndex ?? SEARCH_MIN_BAR_INDEX
  const eligible: C[] = []
  let rejectedTooEarly = 0
  let rejectedNotClosed = 0

  for (const candidate of candidates) {
    // Condition 2 — at least the 500th bar, so the expanding percentile base is stable.
    if (candidate.barIndex < minBarIndex) { rejectedTooEarly++; continue }
    // Condition 4 — the outcome window closed BEFORE the query date. Strictly before:
    // an analogue whose window closes ON the query date is still telling us something
    // about the day we are standing on. Dates are YYYY-MM-DD, so this compares correctly
    // as a string and needs no clock (docs/ARCHITECTURE.md §2).
    if (!(candidate.endDate < queryDate)) { rejectedNotClosed++; continue }
    eligible.push(candidate)
  }
  return { eligible, rejectedTooEarly, rejectedNotClosed }
}

/**
 * Weighted Euclidean distance over the ten `[0,1]` features.
 * `d(q,c) = √( Σ wᵢ (fᵢ(q) − fᵢ(c))² )`
 */
export function featureDistance(
  a: FeatureVector, b: FeatureVector, weights: FeatureWeights = FEATURE_WEIGHTS_V1,
): number {
  let sum = 0
  for (const key of FEATURE_KEYS) {
    const delta = a[key] - b[key]
    sum += weights[key] * delta * delta
  }
  return Math.sqrt(sum)
}

/**
 * `sim = 1 − d / d_max`, where `d_max` is the largest distance possible in the weighted
 * unit 10-cube: `√(Σ wᵢ)`.
 *
 * METHODOLOGY.md §4 writes this as `1 − d/√10`, which is the same number for
 * `features-v1` because all ten weights are 1 and `Σw = 10` exactly. It is written as
 * `√(Σw)` rather than hardcoded so that a future `features-v2` with unequal weights
 * cannot silently produce a "similarity" outside [0,1]. v1 output is bit-identical
 * either way — this is not a methodology change.
 */
export function similarityFromDistance(
  distance: number, weights: FeatureWeights = FEATURE_WEIGHTS_V1,
): number {
  let total = 0
  for (const key of FEATURE_KEYS) total += weights[key]
  if (total <= 0) return 0
  return 1 - distance / Math.sqrt(total)
}

/**
 * Finds the historical analogues of `query` on the same stock.
 *
 * `queryDate` is the date being asked about. Every candidate whose outcome window had
 * not closed strictly before it is discarded — see the header. The caller passes a
 * same-stock candidate pool; v1 never mixes tickers (METHODOLOGY.md §4, "Pool scope"),
 * and a cross-stock pool would multiply n with days that are substantially the same
 * market wearing different names.
 *
 * SELECTION ORDER IS TAKE-THEN-DROP, as specified: the k nearest first, then drop
 * anything below the similarity floor. Worth knowing that the two orders cannot
 * disagree — `sim = 1 − d/√(Σw)` is strictly decreasing in `d`, so sorting by distance
 * already places every above-floor candidate ahead of every below-floor one, and
 * dropping first would select the same set. The doc's order is followed anyway because
 * it is the doc's order, and because that stops being true the moment a future version
 * makes the floor depend on anything but distance.
 */
export function findAnalogues(
  query: FeatureVector,
  candidates: readonly Candidate[],
  queryDate: string,
  options: SearchOptions = {},
): AnalogueSearchResult {
  const weights = options.weights ?? FEATURE_WEIGHTS_V1
  const k = options.k ?? SEARCH_K
  const minSimilarity = options.minSimilarity ?? SEARCH_MIN_SIMILARITY

  // Conditions 2 and 4 are `eligibleCandidates`' and nobody else's — see its header.
  const { eligible: pool, rejectedTooEarly, rejectedNotClosed } = eligibleCandidates(
    candidates, queryDate,
    options.minBarIndex === undefined ? {} : { minBarIndex: options.minBarIndex })

  const eligible: Analogue[] = pool.map((candidate) => {
    const distance = featureDistance(query, candidate.features, weights)
    return {
      date: candidate.date,
      endDate: candidate.endDate,
      barIndex: candidate.barIndex,
      distance,
      similarity: similarityFromDistance(distance, weights),
    }
  })

  // Ties broken by date ascending so the same dataset and model version always produce
  // byte-identical output (METHODOLOGY.md §9, "Reproducibility"). Array.prototype.sort
  // is not required to be stable across engines for large arrays, so the order is made
  // total here rather than assumed.
  eligible.sort((a, b) => a.distance - b.distance || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const analogues = eligible.slice(0, k).filter((a) => a.similarity >= minSimilarity)

  return {
    analogues,
    n: analogues.length,
    eligible: eligible.length,
    rejectedNotClosed,
    rejectedTooEarly,
    // The weakest match actually used. Reported rather than the mean, because it is the
    // number that says how far "similar" was stretched to reach n.
    similarityMin: analogues.length === 0 ? null : analogues[analogues.length - 1]!.similarity,
  }
}

/** Narrows a stored feature row to the bare vector the distance metric consumes. */
export function toFeatureVector(row: FeatureRow | FeatureVector): FeatureVector {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, row[k]])) as FeatureVector
}
