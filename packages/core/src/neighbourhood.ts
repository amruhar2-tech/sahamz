import { SEARCH_K, SEARCH_MIN_SIMILARITY } from './similarity.js'

/**
 * Candidate neighbourhood configurations for out-of-sample validation (BACK-009).
 * docs/METHODOLOGY.md §4, §10. **PRE-REGISTERED — fixed before any result was seen.**
 *
 * WHY THIS TASK EXISTS. `BACK-006` measured a skill of −5.09% against the base rate,
 * uniform across 12 tickers and 15 eras. `BACK-008` closed Phase 5 on that. But a
 * diagnostic of the stored run shows the search is almost never selecting a tight
 * neighbourhood:
 *
 *     72.1% of predictions hit the k = 250 cap        (mean n = 224)
 *     the weakest analogue used averages sim 0.828    (the floor is 0.80)
 *     77.3% of predictions reach below sim 0.85
 *
 * At sim 0.828 an "analogue" differs by roughly 17 percentile points on every one of the
 * ten features at once. If the neighbourhood is loose enough the conditional distribution
 * converges on the unconditional one — and edge ≈ 0 is then exactly what one would
 * predict. **So what Phase 5 has measured is not "market conditions carry no
 * information"; it is "conditioning at k = 250 with a 0.80 floor carries no information."**
 * Publishing the stronger claim would be overclaiming a negative.
 *
 * WHAT MAKES THIS VALIDATION AND NOT TUNING. `AI_DEVELOPMENT.md §6` forbids tuning
 * parameters until the backtest looks good, and `METHODOLOGY.md §4` says in terms: "Do
 * not tune the threshold to make n look impressive." The difference is entirely process,
 * and it is the same process `BACK-007` used:
 *
 *   - the grid is enumerated here, in source, before the run;
 *   - the decision rule is written in `packages/jobs/src/neighbourhood.ts` before the run;
 *   - the split is by time, and the bar is the BASE RATE, not `v1`;
 *   - the result is published either way, in an ADR, and kept;
 *   - **one pass. If it fails, it fails.** A second grid chosen after seeing these
 *     results would be the search this is designed not to be.
 *
 * THE AXIS IS `k`, NOT THE FLOOR, AND THE DIAGNOSTIC SAYS WHY. The 0.80 floor is not the
 * binding constraint for 72% of predictions — `k` is. One configuration varies the floor
 * instead, so that the two mechanisms can be told apart.
 *
 * ⚠ **THE CONSTRAINT THAT MAY DECIDE THIS BEFORE CALIBRATION DOES.** Episode clustering
 * divides `n` by about 10 on this data (mean `n` 224 → mean `n_eff` 26), and
 * `METHODOLOGY.md §7` publishes nothing below `n_eff = 10`. So a neighbourhood tight
 * enough to be meaningful may be too small to clear the evidence gate. **Coverage is
 * therefore a first-class result here, not a footnote**: a configuration that has skill
 * on 5% of dates is a different product, not a better one.
 */

/** One neighbourhood configuration under test. */
export interface NeighbourhoodCandidate {
  readonly name: string
  readonly rationale: string
  /** Nearest neighbours taken before the similarity floor is applied (`§4`). */
  readonly k: number
  /** Analogues below this similarity are dropped (`§4`). */
  readonly minSimilarity: number
}

/**
 * The pre-registered grid: five configurations, one axis plus one control.
 *
 * `k` descends from the shipped 250. Each step roughly halves the neighbourhood, and the
 * expected `n_eff` beside it is `k / 10` on this data — which is why the grid stops at 50
 * rather than continuing to 10. Below 50 the evidence gate suppresses essentially
 * everything and there is nothing left to score.
 */
export const NEIGHBOURHOOD_CANDIDATES: readonly NeighbourhoodCandidate[] = Object.freeze([
  {
    name: 'v1-k250-f0.80',
    rationale: 'The shipped configuration (METHODOLOGY.md §4). The baseline, by identity.',
    k: SEARCH_K, minSimilarity: SEARCH_MIN_SIMILARITY,
  },
  {
    name: 'k150-f0.80',
    rationale: 'A modestly tighter neighbourhood; expected n_eff ~15, still above the gate.',
    k: 150, minSimilarity: SEARCH_MIN_SIMILARITY,
  },
  {
    name: 'k100-f0.80',
    rationale: 'Tighter again; expected n_eff ~10, at the gate. Coverage should start to fall.',
    k: 100, minSimilarity: SEARCH_MIN_SIMILARITY,
  },
  {
    name: 'k50-f0.80',
    rationale: 'Tight enough that the gate should suppress most dates — maps the cliff.',
    k: 50, minSimilarity: SEARCH_MIN_SIMILARITY,
  },
  {
    name: 'k250-f0.85',
    rationale: 'Tightens via the FLOOR instead of k, so the two mechanisms can be told apart. '
      + '77.3% of stored predictions reach below 0.85, so this binds on most of them.',
    k: SEARCH_K, minSimilarity: 0.85,
  },
])

/** `k` must be a positive integer and the floor must be a similarity in [0,1). */
export function assertUsableNeighbourhood(candidate: NeighbourhoodCandidate): void {
  if (!Number.isInteger(candidate.k) || candidate.k < 1) {
    throw new Error(`${candidate.name}: k must be a positive integer, got ${candidate.k}`)
  }
  if (!Number.isFinite(candidate.minSimilarity)
    || candidate.minSimilarity < 0 || candidate.minSimilarity >= 1) {
    // A floor of exactly 1 admits only a bit-identical day, which is a search that
    // returns the query itself or nothing.
    throw new Error(
      `${candidate.name}: minSimilarity must be in [0,1), got ${candidate.minSimilarity}`)
  }
}
