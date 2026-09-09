import { DECISION_THRESHOLD } from './evaluation.js'

/**
 * Backtest metrics (BACK-005). docs/METHODOLOGY.md §10, docs/DATA_MODEL.md §6.
 *
 * **Calibration is the primary metric, not accuracy.** §10 is unusually blunt about it:
 * "a model that says 70% and is right 70% of the time is useful and honest. A model that
 * says 90% and is right 60% of the time is dangerous, even though it sounds better."
 * Accuracy cannot tell those apart — and on this surface it is worse than uninformative,
 * because most targets are rarely reached, so a model that always answered "no" scores
 * well. Every function here that returns an accuracy-family number is therefore defined
 * alongside the reason it is not the scoreboard.
 *
 * WHAT COUNTS AS "HAND-COMPUTABLE" HERE. `BACK-005`'s acceptance is that each metric is
 * verified against a hand-computed small example, so the fixtures in `metrics.test.ts`
 * use probabilities that are EXACT in binary — 0.25, 0.5, 0.75 — and the expected values
 * are written out as arithmetic in the test. A fixture using 0.8 would make
 * `(0.8 - 1)^2` inexact and force a tolerance, and a tolerance is where an off-by-a-bit
 * definition hides.
 *
 * NOTHING HERE KNOWS ABOUT PREDICTIONS, TICKERS OR DATES. It takes `(probability,
 * outcome)` pairs and returns numbers, so the same functions score the whole surface, one
 * cell of it, one ticker or one era — which is what `BACK-008` needs and why the
 * partitioning is the caller's business.
 */

/** One scored prediction: what was claimed, and what happened. */
export interface ScoredPrediction {
  readonly probability: number
  readonly targetReached: boolean
}

/**
 * The threshold is IMPORTED, not restated. `prediction_outcomes.correct` is defined as
 * `(probability > 0.5) == target_reached` (`DATA_MODEL.md §5`) and `evaluation.ts` owns
 * that definition — so accuracy computed here and `correct` computed there cannot drift
 * apart, which they would the first time one of the two constants was tuned.
 */
export { DECISION_THRESHOLD }
/** `METHODOLOGY.md §10`: "bin predictions by decile of predicted probability". */
export const CALIBRATION_BINS = 10

function requireNonEmpty(predictions: readonly ScoredPrediction[], what: string): void {
  if (predictions.length === 0) {
    // Zero would be a claim — a perfect Brier score, a perfectly calibrated model — from
    // no evidence at all. Every metric here refuses instead (README rule 1).
    throw new Error(`${what}: no predictions to score`)
  }
}

function requireProbability(p: number): number {
  if (!Number.isFinite(p) || p < 0 || p > 1) {
    throw new Error(`metrics: probability must be in [0,1], got ${p}`)
  }
  return p
}

/**
 * Brier score: `(1/N) Σ (pᵢ − oᵢ)²`, with `oᵢ ∈ {0,1}`.
 *
 * Lower is better; 0 is perfect. Worth knowing what it does NOT tell you: it mixes
 * calibration and resolution, so a model can improve its Brier score by being less
 * confident rather than more right. That is why §10 asks for the curve and ECE beside it
 * rather than a single figure.
 */
export function brierScore(predictions: readonly ScoredPrediction[]): number {
  requireNonEmpty(predictions, 'brierScore')
  let total = 0
  for (const { probability, targetReached } of predictions) {
    const error = requireProbability(probability) - (targetReached ? 1 : 0)
    total += error * error
  }
  return total / predictions.length
}

/**
 * One decile of the reliability curve. Stored as `backtest_metrics.calibration_bins`,
 * whose documented shape is `[{bin,pred,obs,n}]` (`DATA_MODEL.md §6`).
 *
 * An EMPTY bin is kept, with `n = 0` and `pred`/`obs` `null`. A decile the model never
 * used is a fact about the model — v1 shrinks its scores toward neutral, so the extreme
 * bins may genuinely be empty — and dropping it would silently redraw the curve's x-axis.
 * `null` rather than `0`: nothing was predicted, which is not the same as predicting 0.
 */
export interface CalibrationBin {
  /** 0-based decile index. Bin `b` is `[b/10, (b+1)/10)`, and bin 9 includes 1.0. */
  readonly bin: number
  /** Mean predicted probability in the bin. `null` when the bin is empty. */
  readonly pred: number | null
  /** Realised frequency in the bin. `null` when the bin is empty. */
  readonly obs: number | null
  readonly n: number
}

/**
 * The reliability curve: mean prediction against realised frequency, per decile.
 *
 * EQUAL-WIDTH BINS, AND THE CHOICE IS RECORDED RATHER THAN ASSUMED. "Decile" can mean a
 * tenth of the probability RANGE or a tenth of the SAMPLE, and §10 does not say which.
 * Equal width is taken because it is what the ECE formula §10 prints is defined over, and
 * because it is the reading a reader of the curve will make: "when it said 70–80%, it
 * happened X% of the time" is a statement about a probability band, not about a quantile
 * of our own output. The sensitivity of the answer to that choice is measured rather than
 * argued — see `BACK-005` in `TASKS.md`.
 *
 * The upper edge is exclusive except in the last bin, so `p = 1` scores in bin 9 rather
 * than falling off the end.
 */
export function calibrationBins(
  predictions: readonly ScoredPrediction[], bins: number = CALIBRATION_BINS,
): CalibrationBin[] {
  if (!Number.isInteger(bins) || bins < 1) {
    throw new Error(`calibrationBins: bins must be a positive integer, got ${bins}`)
  }
  const sum = new Array<number>(bins).fill(0)
  const hits = new Array<number>(bins).fill(0)
  const count = new Array<number>(bins).fill(0)

  for (const { probability, targetReached } of predictions) {
    const p = requireProbability(probability)
    const index = Math.min(bins - 1, Math.floor(p * bins))
    sum[index] = sum[index]! + p
    count[index] = count[index]! + 1
    if (targetReached) hits[index] = hits[index]! + 1
  }

  return Array.from({ length: bins }, (_, bin): CalibrationBin => count[bin] === 0
    ? { bin, pred: null, obs: null, n: 0 }
    : { bin, pred: sum[bin]! / count[bin]!, obs: hits[bin]! / count[bin]!, n: count[bin]! })
}

/**
 * Expected calibration error: `Σ (nᵦ/N) · |pred_ᵦ − obs_ᵦ|`.
 *
 * Empty bins contribute nothing — `nᵦ = 0` — rather than contributing a `|null|` or being
 * treated as perfectly calibrated, which are the two ways this goes wrong quietly.
 *
 * `N` is recomputed from the bins rather than taken as a parameter, so a caller cannot
 * pass a total that disagrees with the bins it also passed and shrink the answer.
 */
export function expectedCalibrationError(bins: readonly CalibrationBin[]): number {
  const total = bins.reduce((n, b) => n + b.n, 0)
  if (total === 0) throw new Error('expectedCalibrationError: no predictions in any bin')
  let error = 0
  for (const bin of bins) {
    if (bin.n === 0 || bin.pred === null || bin.obs === null) continue
    error += (bin.n / total) * Math.abs(bin.pred - bin.obs)
  }
  return error
}

/** The 2×2 table at `DECISION_THRESHOLD`. Positive class = the target was reached. */
export interface ClassificationCounts {
  /** Said reached, and it was. */
  readonly truePositive: number
  /** Said reached, and it was not. */
  readonly falsePositive: number
  /** Said not reached, and it was not. */
  readonly trueNegative: number
  /** Said not reached, and it was. */
  readonly falseNegative: number
  readonly n: number
}

export function classify(
  predictions: readonly ScoredPrediction[], threshold: number = DECISION_THRESHOLD,
): ClassificationCounts {
  let truePositive = 0, falsePositive = 0, trueNegative = 0, falseNegative = 0
  for (const { probability, targetReached } of predictions) {
    // Strict `>`, matching `prediction_outcomes.correct` exactly (DATA_MODEL.md §5). At
    // 0.5 the model is not claiming the target is reached, so 0.5 predicts "no".
    const said = requireProbability(probability) > threshold
    if (said && targetReached) truePositive++
    else if (said) falsePositive++
    else if (targetReached) falseNegative++
    else trueNegative++
  }
  return {
    truePositive, falsePositive, trueNegative, falseNegative, n: predictions.length,
  }
}

/**
 * `(TP + TN) / N`.
 *
 * ⚠ On this surface accuracy is close to meaningless and is computed only because
 * `backtest_metrics` has the column. Most targets are rarely reached, so answering "no"
 * to everything scores well — the realised base rate is the number to compare it against,
 * and `BACK-006` makes that comparison explicit. §10: calibration is the primary metric.
 */
export function accuracy(counts: ClassificationCounts): number {
  if (counts.n === 0) throw new Error('accuracy: no predictions to score')
  return (counts.truePositive + counts.trueNegative) / counts.n
}

/**
 * `TP / (TP + FP)` — of the times it said the target would be reached, how often it was.
 *
 * **`null` when it never said so**, because `0/0` is undefined and returning `0` would
 * report a model that made no positive claims as a model whose positive claims were all
 * wrong. `DATA_MODEL.md §6` leaves the column nullable, which is why.
 */
export function precisionPositive(counts: ClassificationCounts): number | null {
  const said = counts.truePositive + counts.falsePositive
  return said === 0 ? null : counts.truePositive / said
}

/**
 * `TP / (TP + FN)` — of the times the target was reached, how often it said so.
 *
 * `null` when the target was never reached, for the same reason.
 */
export function recallPositive(counts: ClassificationCounts): number | null {
  const happened = counts.truePositive + counts.falseNegative
  return happened === 0 ? null : counts.truePositive / happened
}

/** The realised frequency of the positive class — what "always say no" scores against. */
export function realisedFrequency(counts: ClassificationCounts): number {
  if (counts.n === 0) throw new Error('realisedFrequency: no predictions to score')
  return (counts.truePositive + counts.falseNegative) / counts.n
}

/** Every metric of one partition, in one pass. `BACK-008` calls this per ticker and era. */
export interface MetricSet {
  readonly n: number
  readonly accuracy: number
  readonly precisionPositive: number | null
  readonly recallPositive: number | null
  readonly realisedFrequency: number
  readonly brier: number
  readonly ece: number
  readonly bins: readonly CalibrationBin[]
}

export function scorePredictions(predictions: readonly ScoredPrediction[]): MetricSet {
  requireNonEmpty(predictions, 'scorePredictions')
  const counts = classify(predictions)
  const bins = calibrationBins(predictions)
  return {
    n: predictions.length,
    accuracy: accuracy(counts),
    precisionPositive: precisionPositive(counts),
    recallPositive: recallPositive(counts),
    realisedFrequency: realisedFrequency(counts),
    brier: brierScore(predictions),
    ece: expectedCalibrationError(bins),
    bins,
  }
}
