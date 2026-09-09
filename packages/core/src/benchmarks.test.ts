import { describe, expect, it } from 'vitest'
import { benchmarkScores, mulberry32, type BenchmarkInput } from './benchmarks.js'
import { brierScore } from './metrics.js'

/**
 * BACK-006 acceptance: **all computed on identical prediction dates**, and **the base rate
 * is the stated bar, not 50%**.
 *
 * As in `metrics.test.ts`, every probability is exact in binary so every expectation is
 * asserted with `toBe`.
 */

const input = (
  probability: number, targetReached: boolean, baseRate: number, forwardReturnTotal = 0,
): BenchmarkInput => ({ probability, targetReached, baseRate, forwardReturnTotal })

/**
 * Sixteen predictions, the target reached on four — a realised frequency of 0.25, and a
 * base rate that happens to be right. The model says 0.75 every time: confidently and
 * consistently wrong, which is the case where the benchmarks have to separate cleanly.
 */
const OVERCONFIDENT: BenchmarkInput[] = [
  // Returns are dyadic too — 1/8 and −1/32 — so the mean is exact and order-independent.
  ...Array.from({ length: 4 }, () => input(0.75, true, 0.25, 0.125)),
  ...Array.from({ length: 12 }, () => input(0.75, false, 0.25, -0.03125)),
]

describe('the base rate is the bar (METHODOLOGY.md §10)', () => {
  const b = benchmarkScores(OVERCONFIDENT, 0)

  it('scores the base rate benchmark by hand', () => {
    //   predicting 0.25 every time, 4 reached of 16:
    //   4×(0.25 − 1)² + 12×(0.25)² = 4(0.5625) + 12(0.0625) = 2.25 + 0.75 = 3.0
    //   / 16 = 0.1875
    expect(b.baseRate).toBe(0.1875)
  })

  it('scores the model by hand, and it loses to the base rate here', () => {
    //   predicting 0.75 every time, 4 reached of 16:
    //   4×(0.75 − 1)² + 12×(0.75)² = 4(0.0625) + 12(0.5625) = 0.25 + 6.75 = 7.0
    //   / 16 = 0.4375
    expect(b.model).toBe(0.4375)
    expect(b.model).toBeGreaterThan(b.baseRate)
  })

  it('reports skill against the base rate, negative when the model is worse', () => {
    //   1 − 0.4375 / 0.1875 = 1 − 2.3333… = −1.3333…
    expect(b.skillVsBaseRate).toBeCloseTo(1 - 0.4375 / 0.1875, 15)
    expect(b.skillVsBaseRate!).toBeLessThan(0)
  })

  it('is exactly 0 when the model IS the base rate — adding nothing scores nothing', () => {
    const same = OVERCONFIDENT.map((p) => ({ ...p, probability: p.baseRate }))
    const scored = benchmarkScores(same, 0)
    expect(scored.model).toBe(scored.baseRate)
    expect(scored.skillVsBaseRate).toBe(0)
  })

  it('is positive when the model beats the base rate', () => {
    // A model that separates the four hits from the twelve misses perfectly.
    const skilled = [
      ...Array.from({ length: 4 }, () => input(1, true, 0.25)),
      ...Array.from({ length: 12 }, () => input(0, false, 0.25)),
    ]
    const scored = benchmarkScores(skilled, 0)
    expect(scored.model).toBe(0)
    expect(scored.skillVsBaseRate).toBe(1)
  })

  it('returns null rather than dividing by a perfect reference', () => {
    const certain = [input(0.5, true, 1), input(0.5, false, 0)]
    expect(benchmarkScores(certain, 0).baseRate).toBe(0)
    expect(benchmarkScores(certain, 0).skillVsBaseRate).toBeNull()
  })
})

describe('always-reached and always-not-reached', () => {
  const b = benchmarkScores(OVERCONFIDENT, 0)

  it('scores p = 1 as 1 − realised frequency, by hand', () => {
    //   4×(1 − 1)² + 12×(1 − 0)² = 12, / 16 = 0.75 = 1 − 0.25
    expect(b.alwaysReached).toBe(0.75)
  })

  it('scores p = 0 as the realised frequency, by hand', () => {
    //   4×(0 − 1)² + 12×(0 − 0)² = 4, / 16 = 0.25
    expect(b.alwaysNotReached).toBe(0.25)
  })

  it('proves the identity the schema relies on: the two sum to exactly 1', () => {
    // DATA_MODEL.md §6 has four baseline columns for five benchmarks. This is why the
    // missing one is not a gap: either value recovers the other, exactly.
    for (const predictions of [OVERCONFIDENT, [input(0.5, true, 0.5)], [input(0.125, false, 0.3)]]) {
      const scored = benchmarkScores(predictions, 0)
      expect(scored.alwaysReached + scored.alwaysNotReached).toBe(1)
    }
  })

  it('beats the model here, which is the point of computing it', () => {
    // A model worse than "assume it never happens" is a model saying nothing useful.
    expect(b.alwaysNotReached).toBeLessThan(b.model)
  })
})

describe('the seeded random benchmark (METHODOLOGY.md §9 reproducibility)', () => {
  it('is identical for the same seed and input, every time', () => {
    expect(benchmarkScores(OVERCONFIDENT, 42).random)
      .toBe(benchmarkScores(OVERCONFIDENT, 42).random)
  })

  it('differs for a different seed — it really is drawing', () => {
    expect(benchmarkScores(OVERCONFIDENT, 42).random)
      .not.toBe(benchmarkScores(OVERCONFIDENT, 43).random)
  })

  it('depends on the order of the predictions, which is why callers order by id', () => {
    const reversed = [...OVERCONFIDENT].reverse()
    expect(benchmarkScores(reversed, 42).random).not.toBe(benchmarkScores(OVERCONFIDENT, 42).random)
    // Everything that is not the random draw is order-independent, as it must be.
    const a = benchmarkScores(OVERCONFIDENT, 42), b = benchmarkScores(reversed, 42)
    expect([a.model, a.baseRate, a.alwaysReached, a.buyHold])
      .toEqual([b.model, b.baseRate, b.alwaysReached, b.buyHold])
  })

  it('draws from [0,1) and lands near the expected Brier of a uniform guess', () => {
    // For o ∈ {0,1} and U uniform, E[(U − o)²] = 1/3 either way. With 4,000 draws the
    // sample mean should be close, and a generator stuck on a constant would not be.
    const many = Array.from({ length: 4000 }, (_, i) => input(0.5, i % 4 === 0, 0.25))
    expect(benchmarkScores(many, 7).random).toBeCloseTo(1 / 3, 2)
  })

  it('mulberry32 is deterministic and stays inside [0,1)', () => {
    const first = Array.from({ length: 5 }, mulberry32(2026))
    expect(Array.from({ length: 5 }, mulberry32(2026))).toEqual(first)
    for (const value of first) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
    expect(new Set(first).size).toBe(5)
  })
})

describe('buy & hold is a return, not a score', () => {
  it('is the mean total return over the same windows, by hand', () => {
    //   4×0.125 + 12×(−0.03125) = 0.5 − 0.375 = 0.125, / 16 = 0.0078125
    expect(benchmarkScores(OVERCONFIDENT, 0).buyHold).toBe(0.0078125)
  })

  it('is untouched by the probabilities — it does not depend on the model at all', () => {
    const different = OVERCONFIDENT.map((p) => ({ ...p, probability: 0.5 }))
    expect(benchmarkScores(different, 0).buyHold).toBe(benchmarkScores(OVERCONFIDENT, 0).buyHold)
  })

  it('can be negative, and is reported as measured', () => {
    expect(benchmarkScores([input(0.5, false, 0.5, -0.25)], 0).buyHold).toBe(-0.25)
  })

  it('is order-sensitive in the last bit on real returns — which is why runs order by id', () => {
    // Floating-point addition is not associative, so the mean of the same returns summed
    // in a different order can differ in the final ulp. Real returns are not dyadic, so
    // this is the production case, and METHODOLOGY.md §9 asks for byte-identical output.
    // The harness loads predictions `ORDER BY p.id`, which is what makes a run
    // reproducible; this test exists so that ordering is understood as load-bearing
    // rather than incidental.
    const returns = [0.1, -0.02, 0.37, -0.113, 0.0007, -0.29]
    const messy = returns.map((r, i) => input(0.5, i % 2 === 0, 0.25, r))
    const forward = benchmarkScores(messy, 0).buyHold
    const backward = benchmarkScores([...messy].reverse(), 0).buyHold
    expect(forward).toBeCloseTo(backward, 15)
    expect(forward).not.toBe(backward)
  })
})

describe('every benchmark scores the identical predictions', () => {
  it('reports the same n as the model, from one array', () => {
    const b = benchmarkScores(OVERCONFIDENT, 0)
    expect(b.n).toBe(OVERCONFIDENT.length)
    // Each benchmark is the model's own Brier with the probabilities replaced, so the
    // outcome sequence they score against is the same object in every case.
    expect(b.model).toBe(brierScore(OVERCONFIDENT))
  })

  it('refuses an empty set rather than reporting a perfect benchmark', () => {
    expect(() => benchmarkScores([], 0)).toThrow(/no predictions to benchmark/)
  })

  it('refuses a non-integer seed rather than silently truncating it', () => {
    expect(() => benchmarkScores(OVERCONFIDENT, 1.5)).toThrow(/seed must be an integer/)
  })
})
