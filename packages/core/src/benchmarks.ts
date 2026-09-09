import { brierScore, type ScoredPrediction } from './metrics.js'

/**
 * Benchmarks (BACK-006). docs/METHODOLOGY.md §10, docs/DATA_MODEL.md §6.
 *
 * > "Beating a coin flip is not an achievement; beating the base rate is the bar."
 *
 * That sentence is the whole design. Four of the five benchmarks are alternative
 * PROBABILITY FORECASTS, scored by the same Brier score as the model over the identical
 * predictions — so "did the engine beat X" is one subtraction rather than a comparison of
 * two differently-shaped numbers. The fifth, buy & hold, is a RETURN and is not a
 * forecast at all; it is reported beside them and never scored against them.
 *
 * IDENTICAL PREDICTION DATES IS STRUCTURAL, NOT CHECKED. Every benchmark is computed from
 * the same array the model's own score is computed from, in one pass. There is no second
 * query that could select a different set of dates and no join that could drop one.
 *
 * WHY THERE ARE FOUR COLUMNS FOR FIVE BENCHMARKS (`DATA_MODEL.md §6`). `always-down` has
 * no column and does not need one: for outcomes in {0,1},
 *
 *     Brier(p=1) = mean (1 − o)² = 1 − r        Brier(p=0) = mean o² = r
 *
 * where `r` is the realised frequency — so the two sum to exactly 1 and either recovers
 * the other. `alwaysNotReached` is computed and reported anyway, because a reader should
 * see it, and `benchmarks.test.ts` pins the identity rather than trusting the algebra.
 *
 * NAMING, FLAGGED. The columns say "up", but the positive class on this surface is "the
 * target was reached", and for a down target — `touch_dn5` — that means the price FELL 5%.
 * `baseline_always_up` therefore stores "always predict the target is reached", which is
 * what the row's own target means. The fields here are named for what they are.
 */

/** One prediction, its outcome, and everything the benchmarks need for the same date. */
export interface BenchmarkInput extends ScoredPrediction {
  /** The point-in-time unconditional frequency stored on the prediction (`BACK-004`). */
  readonly baseRate: number
  /**
   * Realised forward return over the same window, on the TOTAL-return series.
   *
   * `METHODOLOGY.md §1` reserves `total_adj` for return statistics, and buy & hold is the
   * only genuine return statistic in this project. It is deliberately NOT
   * `prediction_outcomes.actual_return`, which is split-adjusted so that it cannot
   * contradict the path-based flag beside it (`BACK-003`).
   */
  readonly forwardReturnTotal: number
}

export interface Benchmarks {
  readonly n: number
  /** Brier of the model's own probabilities. Lower is better. */
  readonly model: number
  /** Brier of predicting the point-in-time base rate every time. **This is the bar.** */
  readonly baseRate: number
  /** Brier of `p = 1`. */
  readonly alwaysReached: number
  /** Brier of `p = 0`. Exactly `1 − alwaysReached`. */
  readonly alwaysNotReached: number
  /** Brier of a seeded uniform draw on [0,1]. The coin flip §10 says is not the bar. */
  readonly random: number
  /** Mean total return over the same windows. A RETURN — never compared to a Brier. */
  readonly buyHold: number
  /**
   * Brier skill score against the base rate: `1 − Brier_model / Brier_baseRate`.
   *
   * Positive means the conditioning helped, 0 means it added nothing, negative means it
   * hurt. This is §10's "beating the base rate is the bar" as a single number, and it is
   * the one to read — `null` only if the base rate itself scored a perfect 0, which
   * cannot happen unless every outcome was known with certainty.
   */
  readonly skillVsBaseRate: number | null
}

/**
 * `mulberry32` — a small, well-known, fully specified PRNG.
 *
 * Named and pinned rather than left to `Math.random`, which `packages/core` cannot call
 * anyway (`FOUND-005`): §9 requires that any randomness carry an explicit seed and that
 * the same dataset and model version reproduce byte-identically. The seed a run used is
 * recorded in `backtest_runs.config` (`BACK-001` put it there for exactly this).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Every benchmark, over the identical predictions, in one pass.
 *
 * `seed` makes the random benchmark reproducible: the same input array and the same seed
 * always produce the same number, and the order of the array is part of that — callers
 * pass predictions in a stable order (by id) for the reason §9 gives.
 */
export function benchmarkScores(
  predictions: readonly BenchmarkInput[], seed: number,
): Benchmarks {
  if (predictions.length === 0) {
    throw new Error('benchmarkScores: no predictions to benchmark')
  }
  if (!Number.isInteger(seed)) {
    throw new Error(`benchmarkScores: seed must be an integer, got ${seed}`)
  }

  const at = (probability: (p: BenchmarkInput) => number): readonly ScoredPrediction[] =>
    predictions.map((p) => ({ probability: probability(p), targetReached: p.targetReached }))

  const next = mulberry32(seed)
  const random = predictions.map((p) => ({
    probability: next(), targetReached: p.targetReached,
  }))

  const model = brierScore(predictions)
  const baseRate = brierScore(at((p) => p.baseRate))

  return {
    n: predictions.length,
    model,
    baseRate,
    alwaysReached: brierScore(at(() => 1)),
    alwaysNotReached: brierScore(at(() => 0)),
    random: brierScore(random),
    buyHold: predictions.reduce((total, p) => total + p.forwardReturnTotal, 0) / predictions.length,
    // A perfect reference leaves no room to improve on it; dividing would be 0/0.
    skillVsBaseRate: baseRate === 0 ? null : 1 - model / baseRate,
  }
}
