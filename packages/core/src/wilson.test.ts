import { describe, expect, it } from 'vitest'
import { episodeInterval, wilsonInterval, Z_95, type Interval } from './wilson.js'
import type { Episode, EpisodeStatistics } from './episodes.js'

/**
 * PROB-002 acceptance, part 1:
 *   - Wilson matches a reference table
 *   - the CI uses `n_eff`, never `n`
 *
 * ON THE REFERENCE TABLE. Checking a closed form against numbers produced by the same
 * closed form proves only that it is self-consistent, so the table below is computed a
 * different way: by bisection on the interval's DEFINING inequality
 *
 *     (p̂ − p₀)²  ≤  z² · p₀(1 − p₀) / n
 *
 * in 60-digit decimal arithmetic, which knows nothing about `METHODOLOGY.md §5.3`'s
 * algebra. The two agreed to better than 1e-40 on every row — so the doc's formula is
 * right, not merely transcribed correctly. `agreesWithTheDefinition` below runs that
 * same check in CI over a sweep, so the property is maintained rather than witnessed
 * once. The bisection is also how these vectors can be regenerated.
 *
 * Two rows are anchors from outside this repository: `METHODOLOGY.md §5.3` printed
 * 48,7%–76,9% and 56,9%–70,5% before any of this code existed, and `81/263` is the
 * standard worked example for this interval.
 */
const REFERENCE: readonly (readonly [pHat: number, n: number, low: number, high: number, label: string])[] = [
  [0.64, 41, 0.4870014416150466, 0.7690108327016593, 'METHODOLOGY §5.3 — the CORRECT row, on n_eff'],
  [0.64, 187, 0.5690214013226994, 0.7053422594305117, 'METHODOLOGY §5.3 — the WRONG row, on n'],
  [81 / 263, 263, 0.25528761306366965, 0.36621068405342155, 'the standard worked example'],
  [15 / 148, 148, 0.06238584514033463, 0.16048851867037336, 'small proportion'],
  [0, 20, 0, 0.16113012549493322, 'p̂ = 0 — the normal approximation gives [0,0] here'],
  [1 / 29, 29, 0.006113056614032269, 0.17175891064700252, 'one success in 29'],
  [1, 5, 0.565508505247919, 1, 'p̂ = 1, tiny n'],
  [0, 1, 0, 0.7934567085261071, 'a single observation, failed'],
  [1, 1, 0.20654329147389291, 1, 'a single observation, succeeded'],
  [0.5, 1, 0.054619065145883494, 0.9453809348541165, 'a single observation, split'],
  [0.75, 4, 0.30063605244263664, 0.9544139373553637, 'PLTR-shaped: n_eff = 4'],
  [0.7333333333333333, 15, 0.48049110342313245, 0.8910272389681718, 'p̂ that is not k/n — ours never is'],
  [0.5, 10000, 0.49020188184182106, 0.5097981181581789, 'large n'],
]

/**
 * The interval by its definition: the set of p₀ for which the score statistic does not
 * exceed z. Independent of the closed form under test.
 */
function byDefinition(pHat: number, n: number, z = Z_95): Interval {
  const f = (p0: number): number => (pHat - p0) ** 2 - z * z * p0 * (1 - p0) / n
  const root = (lo: number, hi: number): number => {
    // f is an upward parabola and f(pHat) <= 0, so exactly one root lies in each half.
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2
      if ((f(mid) <= 0) === (f(hi) <= 0)) hi = mid
      else lo = mid
    }
    return (lo + hi) / 2
  }
  return {
    low: f(0) <= 0 ? 0 : root(0, pHat),
    high: f(1) <= 0 ? 1 : root(pHat, 1),
  }
}

describe('Wilson matches the reference table (acceptance)', () => {
  it.each(REFERENCE)('p̂=%s n=%s → [%s, %s]  · %s', (pHat, n, low, high) => {
    const ci = wilsonInterval(pHat, n)
    expect(ci.low).toBeCloseTo(low, 12)
    expect(ci.high).toBeCloseTo(high, 12)
  })

  it('reproduces the two intervals METHODOLOGY.md §5.3 prints, to the displayed digit', () => {
    const asShown = (ci: Interval): string =>
      `${(ci.low * 100).toFixed(1)}% – ${(ci.high * 100).toFixed(1)}%`
    expect(asShown(wilsonInterval(0.64, 41))).toBe('48.7% – 76.9%')
    expect(asShown(wilsonInterval(0.64, 187))).toBe('56.9% – 70.5%')
  })
})

describe('the closed form agrees with the interval it claims to be', () => {
  it('agreesWithTheDefinition across the whole surface of p̂ and n', () => {
    // If METHODOLOGY.md §5.3's algebra were mis-transcribed, the reference table alone
    // could still pass by having been generated from the same mistake. This cannot.
    for (const n of [1, 2, 3, 4, 5, 8, 13, 21, 41, 60, 100, 187, 500, 2000]) {
      for (let i = 0; i <= 40; i++) {
        const pHat = i / 40
        const closed = wilsonInterval(pHat, n)
        const defined = byDefinition(pHat, n)
        expect(closed.low).toBeCloseTo(defined.low, 12)
        expect(closed.high).toBeCloseTo(defined.high, 12)
      }
    }
  })
})

describe('the properties Wilson was chosen for (METHODOLOGY.md §5.3)', () => {
  const grid: [number, number][] = []
  for (const n of [1, 2, 3, 5, 10, 41, 187, 1000]) {
    for (let i = 0; i <= 20; i++) grid.push([i / 20, n])
  }

  it('never leaves [0,1]', () => {
    for (const [pHat, n] of grid) {
      const ci = wilsonInterval(pHat, n)
      expect(ci.low).toBeGreaterThanOrEqual(0)
      expect(ci.high).toBeLessThanOrEqual(1)
    }
  })

  it('always contains p̂', () => {
    // True by construction — the score statistic is 0 at p₀ = p̂ — and worth pinning,
    // because swapping the sign of `half` or the roles of centre and half would still
    // produce two plausible numbers in [0,1].
    for (const [pHat, n] of grid) {
      const ci = wilsonInterval(pHat, n)
      expect(ci.low).toBeLessThanOrEqual(pHat)
      expect(ci.high).toBeGreaterThanOrEqual(pHat)
    }
  })

  it('does not collapse at p̂ = 0 or p̂ = 1, which is where the normal approximation fails', () => {
    // p̂ ± z√(p̂(1−p̂)/n) is [0,0] at p̂ = 0: "0%, and I am certain", from 4 observations.
    for (const n of [1, 4, 20, 100]) {
      expect(wilsonInterval(0, n).high).toBeGreaterThan(0)
      expect(wilsonInterval(1, n).low).toBeLessThan(1)
    }
  })

  it('places the edge bound exactly at the edge, for every n', () => {
    // Not decoration: unsnapped, this lands at -5.6e-17 (n=1), +6.9e-18 (n=41), and
    // 0.9999999999999999 (n=21) — the last of which is an interval that excludes its
    // own point estimate. Pinned with toBe, not toBeCloseTo, because the whole claim
    // is that it is exact.
    for (const n of [1, 2, 3, 4, 5, 8, 10, 13, 20, 21, 41, 60, 100, 187, 500, 1000, 2000]) {
      expect(wilsonInterval(0, n).low).toBe(0)
      expect(wilsonInterval(1, n).high).toBe(1)
    }
  })

  it('narrows as evidence accumulates, and never the other way', () => {
    let previous = Infinity
    for (const n of [1, 2, 5, 10, 20, 41, 100, 187, 1000, 10000]) {
      const ci = wilsonInterval(0.64, n)
      const width = ci.high - ci.low
      expect(width).toBeLessThan(previous)
      previous = width
    }
  })

  it('refuses inputs that have no interval rather than inventing one', () => {
    expect(() => wilsonInterval(0.5, 0)).toThrow(/n must be positive/)
    expect(() => wilsonInterval(0.5, -1)).toThrow(/n must be positive/)
    expect(() => wilsonInterval(1.5, 10)).toThrow(/pHat must be in \[0,1\]/)
    expect(() => wilsonInterval(-0.01, 10)).toThrow(/pHat must be in \[0,1\]/)
    expect(() => wilsonInterval(Number.NaN, 10)).toThrow(/pHat must be in \[0,1\]/)
  })
})

/** An `EpisodeStatistics` with n and n_eff that differ, which is the normal case. */
function statistics(pHat: number | null, nEff: number, n: number): EpisodeStatistics {
  const episodes: Episode[] = Array.from({ length: nEff }, (_, i) => ({
    startDate: `e${i}`, endDate: `e${i}`, days: 1, successes: 0, successRate: 0, dates: [`e${i}`],
  }))
  return { episodes, n, nEff, pHat, pHatDayWeighted: pHat }
}

describe('the CI uses n_eff, never n (acceptance)', () => {
  // The doc's own worked example: 187 matching days clustering into 41 episodes.
  const stats = statistics(0.64, 41, 187)

  it('computes the interval on the 41 episodes', () => {
    const ci = episodeInterval(stats)!
    expect(ci.low).toBeCloseTo(0.4870014416150466, 12)
    expect(ci.high).toBeCloseTo(0.7690108327016593, 12)
  })

  it('does not produce the interval computed on n — and that interval is real', () => {
    const ci = episodeInterval(stats)!
    const onN = wilsonInterval(0.64, stats.n)
    // The wrong vector is not an arbitrary pair of numbers: it is exactly what this
    // same data yields when the sample size is taken as n. That is what makes it a
    // regression target worth guarding.
    expect(onN.low).toBeCloseTo(0.5690214013226994, 12)
    expect(onN.high).toBeCloseTo(0.7053422594305117, 12)
    expect(ci.low).not.toBeCloseTo(onN.low, 3)
    expect(ci.high).not.toBeCloseTo(onN.high, 3)
  })

  it('is more than twice as wide as the wrong answer, on the same point estimate', () => {
    const correct = episodeInterval(stats)!
    const wrong = wilsonInterval(0.64, stats.n)
    const ratio = (correct.high - correct.low) / (wrong.high - wrong.low)
    expect(ratio).toBeGreaterThan(2)
    // Same p̂, same data. Only the claimed sample size differs.
    expect(wrong.low).toBeGreaterThan(0.5)     // "confidently better than even"
    expect(correct.low).toBeLessThan(0.5)      // "between a coin flip and quite likely"
  })

  it('takes no sample-size argument for n to be passed into', () => {
    // Structural, not a convention: the only input is the statistics object, and the
    // function reads nEff off it. There is no second parameter to get wrong.
    expect(episodeInterval).toHaveLength(1)
  })

  it('reports no interval when there is no evidence, rather than [0,1]', () => {
    expect(episodeInterval(statistics(null, 0, 0))).toBeNull()
    expect(episodeInterval(statistics(0.5, 0, 12))).toBeNull()
  })
})
