import { describe, expect, it } from 'vitest'
import {
  accuracy, brierScore, calibrationBins, classify, DECISION_THRESHOLD,
  expectedCalibrationError, precisionPositive, realisedFrequency, recallPositive,
  scorePredictions, type ScoredPrediction,
} from './metrics.js'

/**
 * BACK-005 acceptance: **each metric verified against a hand-computed small example.**
 *
 * Every probability below is EXACT in binary — 0.25, 0.5, 0.75, 0.125 — so every expected
 * value is exact too and is asserted with `toBe`, not `toBeCloseTo`. That is deliberate:
 * a tolerance is where an off-by-a-definition error hides, and these are the definitions
 * `METHODOLOGY.md §10` prints. The arithmetic is written out above each assertion so the
 * expected number can be checked by reading rather than by trusting.
 */

const p = (probability: number, targetReached: boolean): ScoredPrediction =>
  ({ probability, targetReached })

describe('Brier score — (1/N) Σ (pᵢ − oᵢ)² (METHODOLOGY.md §10)', () => {
  it('matches a hand-computed three-prediction example exactly', () => {
    //   0.75 → reached : (0.75 − 1)² = 0.0625
    //   0.25 → missed  : (0.25 − 0)² = 0.0625
    //   0.5  → reached : (0.5  − 1)² = 0.25
    //   sum = 0.375, / 3 = 0.125
    expect(brierScore([p(0.75, true), p(0.25, false), p(0.5, true)])).toBe(0.125)
  })

  it('is 0 for a model that is always certain and always right', () => {
    expect(brierScore([p(1, true), p(0, false), p(1, true)])).toBe(0)
  })

  it('is 1 for a model that is always certain and always wrong', () => {
    expect(brierScore([p(1, false), p(0, true)])).toBe(1)
  })

  it('is 0.25 for a model that always says 0.5, whatever happens', () => {
    // (0.5 − 1)² = (0.5 − 0)² = 0.25 for every prediction, so the mean is 0.25 —
    // the score to beat before any skill is being claimed.
    expect(brierScore([p(0.5, true), p(0.5, false), p(0.5, true), p(0.5, false)])).toBe(0.25)
  })

  it('rewards a hedge over a confident error — the property §10 cares about', () => {
    // Same direction, different confidence, and the wrong one is punished harder.
    expect(brierScore([p(0.75, false)])).toBe(0.5625)   // (0.75)²
    expect(brierScore([p(0.5, false)])).toBe(0.25)      // (0.5)²
  })

  it('refuses an empty set rather than reporting a perfect score', () => {
    expect(() => brierScore([])).toThrow(/no predictions to score/)
  })

  it('refuses a probability outside [0,1] instead of scoring it', () => {
    expect(() => brierScore([p(1.5, true)])).toThrow(/must be in \[0,1\]/)
  })
})

describe('calibration bins — the reliability curve (METHODOLOGY.md §10)', () => {
  it('places each prediction in its decile, upper edge exclusive', () => {
    const bins = calibrationBins([p(0, false), p(0.25, false), p(0.5, false), p(0.75, false)])
    expect(bins.filter((b) => b.n > 0).map((b) => b.bin)).toEqual([0, 2, 5, 7])
  })

  it('puts p = 1 in the last bin rather than off the end', () => {
    const bins = calibrationBins([p(1, true)])
    expect(bins[9]).toEqual({ bin: 9, pred: 1, obs: 1, n: 1 })
  })

  it('computes mean predicted and realised frequency per bin, by hand', () => {
    //   bin 2 [0.2,0.3): 0.25, 0.25, 0.25, 0.25 with outcomes T,F,F,F
    //     pred = 0.25 ; obs = 1/4 = 0.25
    //   bin 7 [0.7,0.8): 0.75, 0.75, 0.75, 0.75 with outcomes T,T,T,F
    //     pred = 0.75 ; obs = 3/4 = 0.75
    const bins = calibrationBins([
      p(0.25, true), p(0.25, false), p(0.25, false), p(0.25, false),
      p(0.75, true), p(0.75, true), p(0.75, true), p(0.75, false),
    ])
    expect(bins[2]).toEqual({ bin: 2, pred: 0.25, obs: 0.25, n: 4 })
    expect(bins[7]).toEqual({ bin: 7, pred: 0.75, obs: 0.75, n: 4 })
  })

  it('averages a bin that holds two different probabilities', () => {
    //   bin 5 [0.5,0.6): 0.5 and 0.5625 → pred = 1.0625 / 2 = 0.53125
    const bins = calibrationBins([p(0.5, true), p(0.5625, false)])
    expect(bins[5]).toEqual({ bin: 5, pred: 0.53125, obs: 0.5, n: 2 })
  })

  it('keeps empty bins with n = 0 and null values, not zeroes', () => {
    // A decile the model never used is a fact about the model. `0` would read as
    // "predicted 0%, happened 0% of the time", which is a claim about nothing.
    const bins = calibrationBins([p(0.55, true)])
    expect(bins).toHaveLength(10)
    expect(bins[0]).toEqual({ bin: 0, pred: null, obs: null, n: 0 })
    expect(bins.filter((b) => b.n > 0)).toHaveLength(1)
  })

  it('always returns the full curve, so the x-axis cannot be silently redrawn', () => {
    expect(calibrationBins([p(0.5, true)]).map((b) => b.bin))
      .toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })
})

describe('ECE — Σ (nᵦ/N)·|pred_ᵦ − obs_ᵦ| (METHODOLOGY.md §10)', () => {
  it('is 0 for a perfectly calibrated hand-computed example', () => {
    //   bin 2: pred 0.25, obs 1/4 = 0.25 → |diff| 0, weight 4/8
    //   bin 7: pred 0.75, obs 3/4 = 0.75 → |diff| 0, weight 4/8
    const predictions = [
      p(0.25, true), p(0.25, false), p(0.25, false), p(0.25, false),
      p(0.75, true), p(0.75, true), p(0.75, true), p(0.75, false),
    ]
    expect(expectedCalibrationError(calibrationBins(predictions))).toBe(0)
  })

  it('matches a hand-computed miscalibrated example exactly', () => {
    //   bin 2: pred 0.25, obs 1/4 = 0.25 → |diff| 0.00, weight 4/8 → 0
    //   bin 7: pred 0.75, obs 1/4 = 0.25 → |diff| 0.50, weight 4/8 → 0.25
    //   ECE = 0.25
    const predictions = [
      p(0.25, true), p(0.25, false), p(0.25, false), p(0.25, false),
      p(0.75, true), p(0.75, false), p(0.75, false), p(0.75, false),
    ]
    expect(expectedCalibrationError(calibrationBins(predictions))).toBe(0.25)
  })

  it('weights by bin population, not by bin', () => {
    //   bin 1: pred 0.125, obs 0 → |diff| 0.125, weight 1/5 → 0.025
    //   bin 7: pred 0.75,  obs 1 → |diff| 0.25,  weight 4/5 → 0.2
    //   ECE = 0.225.  Averaging the two bins equally would give 0.1875 — a different
    //   number, and the one a naive implementation produces.
    const predictions = [
      p(0.125, false),
      p(0.75, true), p(0.75, true), p(0.75, true), p(0.75, true),
    ]
    expect(expectedCalibrationError(calibrationBins(predictions))).toBe(0.225)
  })

  it('is 1 for a model that is confidently and completely wrong', () => {
    expect(expectedCalibrationError(calibrationBins([p(1, false), p(1, false)]))).toBe(1)
  })

  it('ignores empty bins rather than counting them as perfect', () => {
    // Nine of ten bins are empty. Treating them as |0 − 0| = 0 and averaging over ten
    // would divide the answer by ten.
    expect(expectedCalibrationError(calibrationBins([p(0.75, false), p(0.75, false)])))
      .toBe(0.75)
  })

  it('recomputes N from the bins, so a caller cannot shrink it', () => {
    expect(() => expectedCalibrationError([{ bin: 0, pred: null, obs: null, n: 0 }]))
      .toThrow(/no predictions in any bin/)
  })
})

describe('accuracy, precision and recall (DATA_MODEL.md §6)', () => {
  //   0.75 → reached     : true positive
  //   0.75 → not reached : false positive
  //   0.25 → reached     : false negative
  //   0.25 → not reached : true negative
  //   0.25 → not reached : true negative
  const MIXED = [p(0.75, true), p(0.75, false), p(0.25, true), p(0.25, false), p(0.25, false)]

  it('counts the 2×2 table by hand', () => {
    expect(classify(MIXED)).toEqual({
      truePositive: 1, falsePositive: 1, trueNegative: 2, falseNegative: 1, n: 5,
    })
  })

  it('accuracy = (TP + TN)/N = (1 + 2)/5 = 0.6', () => {
    expect(accuracy(classify(MIXED))).toBe(0.6)
  })

  it('precision = TP/(TP + FP) = 1/2 = 0.5', () => {
    expect(precisionPositive(classify(MIXED))).toBe(0.5)
  })

  it('recall = TP/(TP + FN) = 1/2 = 0.5', () => {
    expect(recallPositive(classify(MIXED))).toBe(0.5)
  })

  it('realised frequency = (TP + FN)/N = 2/5 = 0.4 — what "always say no" scores against', () => {
    expect(realisedFrequency(classify(MIXED))).toBe(0.4)
  })

  it('thresholds strictly at 0.5, matching prediction_outcomes.correct', () => {
    expect(DECISION_THRESHOLD).toBe(0.5)
    // Exactly 0.5 predicts "not reached", so it is a false negative here.
    expect(classify([p(0.5, true)]))
      .toEqual({ truePositive: 0, falsePositive: 0, trueNegative: 0, falseNegative: 1, n: 1 })
  })

  it('returns null, not 0, when it never predicted the positive class', () => {
    // 0/0. Returning 0 would report a model that made no positive claims as one whose
    // positive claims were all wrong.
    const counts = classify([p(0.25, true), p(0.25, false)])
    expect(precisionPositive(counts)).toBeNull()
    expect(recallPositive(counts)).toBe(0)
  })

  it('returns null for recall when the target was never reached', () => {
    const counts = classify([p(0.75, false), p(0.25, false)])
    expect(recallPositive(counts)).toBeNull()
    expect(precisionPositive(counts)).toBe(0)
  })
})

describe('accuracy cannot see the difference that matters (METHODOLOGY.md §10)', () => {
  // Sixteen predictions, the target reached on four — a 25% base rate, which is the
  // regime this surface lives in (35.8% realised across the stored run).
  const outcomes = [true, true, true, true, ...Array.from({ length: 12 }, () => false)]
  const at = (probability: number): ScoredPrediction[] =>
    outcomes.map((reached) => p(probability, reached))

  //   A: says 0.25 every time. Perfectly calibrated — obs is 4/16 = 0.25.
  //   B: says 0.4375 every time. Same direction, overstated by 0.1875.
  //   Both are below the 0.5 threshold, so BOTH predict "not reached" on all sixteen and
  //   score the identical accuracy. Nothing in the accuracy family separates them.
  const honest = at(0.25)
  const overstated = at(0.4375)

  it('scores the honest and the overstated model identically', () => {
    expect(accuracy(classify(honest))).toBe(0.75)          // 12 true negatives / 16
    expect(accuracy(classify(overstated))).toBe(0.75)      // the same 12
    expect(classify(honest)).toEqual(classify(overstated))
  })

  it('and that is exactly the accuracy of a model that has learned nothing', () => {
    // "Always say no" is right on every miss and wrong on every hit: 1 − base rate.
    expect(realisedFrequency(classify(honest))).toBe(0.25)
    expect(accuracy(classify(honest))).toBe(1 - realisedFrequency(classify(honest)))
    // Neither model ever claims the target will be reached, so precision is undefined
    // rather than 0 — there is nothing to be precise about.
    expect(precisionPositive(classify(honest))).toBeNull()
    expect(recallPositive(classify(honest))).toBe(0)
  })

  it('ECE tells them apart, by hand', () => {
    //   A: pred 0.25, obs 0.25 → |diff| 0
    //   B: pred 0.4375, obs 0.25 → |diff| 0.1875, one bin, weight 1
    expect(expectedCalibrationError(calibrationBins(honest))).toBe(0)
    expect(expectedCalibrationError(calibrationBins(overstated))).toBe(0.1875)
  })

  it('Brier tells them apart too, by hand', () => {
    //   A: 4×(0.25 − 1)² + 12×(0.25)²   = 4(0.5625) + 12(0.0625) = 3.0      / 16 = 0.1875
    //   B: 4×(0.4375 − 1)² + 12×(0.4375)² = 4(0.31640625) + 12(0.19140625)
    //                                     = 1.265625 + 2.296875 = 3.5625   / 16 = 0.22265625
    expect(brierScore(honest)).toBe(0.1875)
    expect(brierScore(overstated)).toBe(0.22265625)
  })
})

describe('scorePredictions runs every metric over one partition', () => {
  it('agrees with the individual functions on the same input', () => {
    const predictions = [p(0.75, true), p(0.75, false), p(0.25, true), p(0.25, false)]
    const set = scorePredictions(predictions)
    const counts = classify(predictions)
    expect(set.n).toBe(4)
    expect(set.accuracy).toBe(accuracy(counts))
    expect(set.precisionPositive).toBe(precisionPositive(counts))
    expect(set.recallPositive).toBe(recallPositive(counts))
    expect(set.realisedFrequency).toBe(realisedFrequency(counts))
    expect(set.brier).toBe(brierScore(predictions))
    expect(set.bins).toEqual(calibrationBins(predictions))
    expect(set.ece).toBe(expectedCalibrationError(calibrationBins(predictions)))
  })

  it('refuses an empty partition', () => {
    expect(() => scorePredictions([])).toThrow(/no predictions to score/)
  })
})
