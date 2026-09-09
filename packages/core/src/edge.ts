import type { EndAboveFlags, TouchFlags } from './probability.js'
import type { Interval } from './wilson.js'

/**
 * Base rate and edge (PROB-004). See docs/METHODOLOGY.md §10 and ADR-012.
 *
 *     edge = p̂_conditional − p̂_base_rate
 *
 * The base rate is the UNCONDITIONAL frequency of the same outcome for the same stock —
 * what you would say knowing nothing about today's conditions. If edge is ~0 across the
 * product, the similarity engine adds nothing and the central claim is empty.
 *
 * **This number is allowed to be bad. It is not allowed to be hidden** (`ADR-012`). It
 * has a database column, an API field, a UI slot and `PERF-003` specifically so that
 * dropping it requires four deliberate deletions. That is also why `BaseRates` is a
 * REQUIRED argument to `publishAnalysis` rather than an optional one: a published
 * probability without its base rate beside it is unrepresentable, not merely discouraged.
 *
 * KEYED BY THE FLAG NAMES, deliberately. `BaseRates` uses the same nine keys as the
 * stored outcome row, so a cell reads its own base rate with `baseRates[cell.flag]` and
 * there is no mapping table between the two to get out of step. A touch cell's `flag` is
 * `keyof TouchFlags`, so it cannot index an ending base rate (`METHODOLOGY.md §5.1`).
 *
 * TWO THINGS THIS IS NOT:
 *
 *  1. **Not for the backtest.** The `base_rates` view spans all history, so it includes
 *     the future relative to older analogues. Descriptive and fine for display; a
 *     look-ahead leak inside a walk-forward run. `BACK-004` asserts the backtest
 *     computes its base rate point-in-time instead (`DATA_MODEL.md §8`).
 *  2. **Not a significance test.** A `ci` that straddles zero means the evidence does not
 *     establish an edge in either direction. That is a real, publishable result
 *     (`API.md §4`) and it is reported, not suppressed.
 */

/**
 * Unconditional outcome frequency for one stock at one horizon — a row of the
 * `base_rates` materialised view, under the names `core` uses for the flags.
 */
export interface BaseRates extends Record<keyof TouchFlags | keyof EndAboveFlags, number> {
  /** Outcome rows the averages were taken over. Context for how solid the base is. */
  readonly n: number
}

export interface Edge {
  /** `p̂ − base_rate`. Negative is a real answer: the conditions looked worse than usual. */
  readonly value: number
  readonly baseRate: number
  /**
   * The conditional interval shifted by the base rate.
   *
   * EXACT under one stated assumption: that the base rate is a known constant. Then
   * `P(p ∈ [lo,hi]) = P(p − c ∈ [lo−c, hi−c])` identically — this is a change of
   * variable, not an approximation of one.
   *
   * The assumption is defensible here and its cost is understatement, which is the safe
   * direction: the base rate is averaged over thousands of outcome rows while `p̂` rests
   * on `n_eff` episodes — 4 to 50 in production — so essentially all of the uncertainty
   * in the difference is `p̂`'s. Newcombe's square-and-add interval for the difference of
   * two proportions was rejected because it assumes the two samples are INDEPENDENT, and
   * the analogue set is a subset of the very history the base rate averages over. It
   * would be a more elaborate formula resting on an assumption that is plainly false
   * here, rather than a simple one resting on an assumption that is stated.
   *
   * `METHODOLOGY.md §10` requires edge to carry "its own confidence interval" and does
   * not specify how it is computed. Flagged for the planner in `TASKS.md`.
   */
  readonly ci: Interval
}

/** `p̂ − base_rate`, with the conditional interval carried across. */
export function edgeOf(probability: number, ci: Interval, baseRate: number): Edge {
  if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
    throw new Error(`edgeOf: probability must be in [0,1], got ${probability}`)
  }
  if (!Number.isFinite(baseRate) || baseRate < 0 || baseRate > 1) {
    // A base rate outside [0,1] means the view is not what it claims to be. Publishing
    // an edge computed from it would launder a broken input into a plausible number.
    throw new Error(`edgeOf: baseRate must be in [0,1], got ${baseRate}`)
  }
  return {
    value: probability - baseRate,
    baseRate,
    ci: { low: ci.low - baseRate, high: ci.high - baseRate },
  }
}

/** True when the interval admits no edge in either direction. Reported, never hidden. */
export function edgeStraddlesZero(edge: Edge): boolean {
  return edge.ci.low <= 0 && edge.ci.high >= 0
}
