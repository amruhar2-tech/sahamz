import { FEATURE_KEYS, type FeatureKey } from './features.js'
import { FEATURE_WEIGHTS_V1, type FeatureWeights } from './similarity.js'

/**
 * Candidate feature weights for out-of-sample validation (BACK-007).
 * docs/METHODOLOGY.md §3.2, `ADR-008`.
 *
 * > "Non-equal weights ship only if `BACK-007` shows they improve **out-of-sample**
 * > calibration." — `ADR-008`
 *
 * THE FAILURE MODE THIS FILE IS SHAPED AGAINST. Searching a weight space and reporting
 * the best result is not validation, it is fitting — and after `BACK-006` returned a
 * skill of −5.09% there is real pressure to go looking for a setting that rescues the
 * number. Three things are therefore fixed here, in source, BEFORE any result is seen:
 *
 *  1. **The candidate set is enumerated and small.** Sixteen vectors, each with a reason
 *     to exist, rather than a continuous optimiser whose reach is unbounded and whose
 *     best result is a maximum over an unknown number of implicit comparisons.
 *  2. **Every candidate is a fixed function of `FEATURE_KEYS`**, so none of them can be
 *     quietly hand-tuned toward an answer once the answer is known.
 *  3. **`FEATURE_WEIGHTS_V1` is in the list, by identity.** The comparison is against the
 *     shipped model, not against a re-derivation of it that might differ.
 *
 * The decision rule and the fit/test split live in `packages/jobs/src/weights.ts`, next to
 * the data they run over. `features-v1` is never edited by any of this (`ADR-008`).
 */

/** One weight vector under test, with the reason it is on the list. */
export interface WeightCandidate {
  readonly name: string
  /** Why this vector is worth a look, recorded so the set reads as a hypothesis. */
  readonly rationale: string
  readonly weights: FeatureWeights
}

const vector = (of: (key: FeatureKey) => number): FeatureWeights =>
  Object.freeze(Object.fromEntries(FEATURE_KEYS.map((k) => [k, of(k)])) as FeatureWeights)

/**
 * The ten features grouped by what they measure (`METHODOLOGY.md §3`). A group is a
 * hypothesis about which KIND of similarity matters, which is a more meaningful thing to
 * test than an arbitrary direction in ten dimensions.
 */
export const FEATURE_GROUPS: Readonly<Record<string, readonly FeatureKey[]>> = Object.freeze({
  momentum: ['fMomentum'],
  trend: ['fTrendMid', 'fTrendLong', 'fTrendStruct'],
  returns: ['fRetShort', 'fRetMid'],
  regime: ['fVolume', 'fVolatility'],
  position: ['fPos52w', 'fBbPos'],
})

/**
 * The pre-registered candidates: v1, ten leave-one-outs, five group emphases.
 *
 * **Leave-one-out** asks the sharpest question available without a search: is any single
 * feature actively harmful? A feature whose removal improves out-of-sample calibration is
 * evidence about the feature set, and it is the one result here that would be worth
 * acting on.
 *
 * **Group emphasis** doubles one group and leaves the rest at 1. Doubling rather than
 * fitting a coefficient keeps the vector a hypothesis rather than a parameter.
 *
 * Note what is NOT here: any vector chosen after seeing a result, and any continuous
 * optimiser. With 16 candidates and 36 cells, a handful of out-of-sample wins is what
 * chance produces (`METHODOLOGY.md §11.4`), and the decision rule in the job accounts
 * for it. Adding candidates later, after seeing these results, would invalidate that.
 */
export const WEIGHT_CANDIDATES: readonly WeightCandidate[] = Object.freeze([
  {
    name: 'v1-equal',
    rationale: 'The shipped model. ADR-008: equal weights until validation says otherwise.',
    weights: FEATURE_WEIGHTS_V1,
  },
  ...FEATURE_KEYS.map((dropped): WeightCandidate => ({
    name: `drop-${dropped}`,
    rationale: `Is ${dropped} actively harmful? Its weight is 0, the other nine are 1.`,
    weights: vector((k) => (k === dropped ? 0 : 1)),
  })),
  ...Object.entries(FEATURE_GROUPS).map(([group, keys]): WeightCandidate => ({
    name: `double-${group}`,
    rationale: `Does ${group} similarity matter more than the rest? Those weights are 2.`,
    weights: vector((k) => (keys.includes(k) ? 2 : 1)),
  })),
])

/** A weight vector is valid if it is finite, non-negative, and not all zero. */
export function assertUsableWeights(weights: FeatureWeights, name: string): void {
  let total = 0
  for (const key of FEATURE_KEYS) {
    const w = weights[key]
    if (!Number.isFinite(w) || w < 0) {
      throw new Error(`${name}: weight for ${key} must be finite and non-negative, got ${w}`)
    }
    total += w
  }
  // All-zero collapses every distance to 0, so every candidate ties and the "nearest 250"
  // becomes the first 250 by date — a search that has stopped searching.
  if (total === 0) throw new Error(`${name}: all ten weights are zero, which is not a search`)
}
