import { describe, expect, it } from 'vitest'
import { mulberry32 } from './benchmarks.js'
import { EVIDENCE_PUBLISH_MIN } from './evidence.js'
import {
  baseRateDependence, horizonVerdict, BASE_RATE_CHECK_MIN_BLOCKS, BASE_RATE_CHECK_MULTIPLIERS,
  BASE_RATE_CHECK_REPLICATES, BASE_RATE_CHECK_SEED, type BaseRateDependence,
} from './baserate-dependence.js'

/**
 * BACK-011. Each fixture has a known answer:
 *   - iid returns turned into touch flags have dependence that ENDS at `H` — the case
 *     `ADR-020` assumes — so the published interval must NOT be called too narrow;
 *   - flags driven by regimes eight windows long have dependence far beyond `H`, so it
 *     must be, and by roughly how much.
 * A check that fired on the first or stayed quiet on the second would be no check.
 */

/** Standard normal draws from the pinned PRNG (Box–Muller). */
function normals(count: number, seed: number): number[] {
  const next = mulberry32(seed)
  const out: number[] = []
  while (out.length < count) {
    const u = Math.max(next(), 1e-12)
    const v = next()
    out.push(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v))
  }
  return out
}

/** "Did the price touch +`threshold` within `H` bars", from iid log returns. */
function iidTouchFlags(days: number, horizon: number, threshold: number, seed: number): boolean[] {
  const returns = normals(days + horizon, seed).map((z) => 0.02 * z)
  const level = [0]
  for (const r of returns) level.push(level[level.length - 1]! + r)
  return Array.from({ length: days }, (_, d) => {
    let best = -Infinity
    for (let k = 1; k <= horizon; k++) best = Math.max(best, level[d + k]! - level[d]!)
    return best >= threshold
  })
}

/** Flags whose probability switches between 0.8 and 0.2 in regimes `regime` days long. */
function regimeFlags(days: number, regime: number, seed: number): boolean[] {
  const next = mulberry32(seed)
  let p = 0.5
  return Array.from({ length: days }, (_, d) => {
    if (d % regime === 0) p = next() < 0.5 ? 0.8 : 0.2
    return next() < p
  })
}

describe('the pre-registration is pinned (R5)', () => {
  it('fixes the constants committed before the run', () => {
    expect(BASE_RATE_CHECK_REPLICATES).toBe(10_000)
    expect(BASE_RATE_CHECK_SEED).toBe(0)
    expect(BASE_RATE_CHECK_MULTIPLIERS).toEqual([1, 2, 4])
    expect(BASE_RATE_CHECK_MIN_BLOCKS).toBe(EVIDENCE_PUBLISH_MIN)
  })
})

describe('what it measures', () => {
  it('reproduces the published arithmetic exactly: p̂ = hits / n, n_eff = ⌊n/H⌋', () => {
    const flags = [true, false, false, true, true, false, false, false, true, false, true]
    const r = baseRateDependence(flags, 5, 0, 200)
    expect(r.n).toBe(11)
    expect(r.nEff).toBe(2)
    expect(r.pHat).toBe(5 / 11)
    expect(r.sePublished).toBe(Math.sqrt((5 / 11) * (6 / 11) / 2))
  })

  it('cuts blocks of H, 2H and 4H in bar order', () => {
    const r = baseRateDependence(Array.from({ length: 400 }, (_, i) => i % 3 === 0), 10, 0, 200)
    expect(r.points.map((p) => [p.blockLength, p.blocks])).toEqual([[10, 40], [20, 20], [40, 10]])
  })

  it('refuses what has no answer', () => {
    expect(() => baseRateDependence([], 10)).toThrow(/empty pool/)
    expect(() => baseRateDependence([true], 0)).toThrow(/positive integer/)
  })
})

describe('the case ADR-020 assumes: dependence ends at H', () => {
  it('does NOT call the published interval too narrow for iid-return touch flags', () => {
    const r = baseRateDependence(iidTouchFlags(6000, 20, 0.05, 11), 20, 0, 2000)
    expect(r.pHat).toBeGreaterThan(0.2)
    expect(r.pHat).toBeLessThan(0.8)
    expect(r.publishedTooNarrow).toBe(false)
    expect(r.dependenceBeyondH).toBe(false)
    // Blocks of H reproduce the published unit, give or take within-block correlation.
    expect(r.points[0]!.se! / r.sePublished!).toBeLessThan(1.1)
  })
})

describe('the case it exists for: regimes far longer than H', () => {
  it('calls the published interval too narrow — and what it reports is a LOWER bound', () => {
    // Regimes of 160 days at H = 20: the independent unit is the regime, not the window.
    const r = baseRateDependence(regimeFlags(8000, 160, 5), 20, 0, 2000)
    expect(r.dependenceBeyondH).toBe(true)
    expect(r.publishedTooNarrow).toBe(true)
    // The truth, worked out: 50 regimes whose p is 0.8 or 0.2 give var(mean) ≈ 0.09/50,
    // so SE ≈ 0.042 against SE_pub = √(0.25/400) = 0.025 — about 1.7×. A 4H block is 80
    // days, HALF a regime, so neighbouring blocks share a regime and the bootstrap can
    // only see about √(0.092/100) ≈ 0.030, i.e. ~1.2×. The check fires, and the size it
    // reports understates the size of the problem — a lower bound, as in BACK-010.
    const truth = Math.sqrt(0.09 / 50 + 0.16 / 8000) / Math.sqrt(0.25 / 400)
    expect(r.understatement!).toBeGreaterThan(1.1)
    expect(r.understatement!).toBeLessThan(truth)
  })
})

describe('the gate', () => {
  it('is not measurable with fewer than ten 4H blocks — reported, not dropped', () => {
    const r = baseRateDependence(regimeFlags(700, 50, 3), 20, 0, 200)
    expect(r.points[2]!.blocks).toBe(9)
    expect(r.points[2]!.se).toBeNull()
    expect(r.publishedTooNarrow).toBeNull()
    expect(r.dependenceBeyondH).toBeNull()
  })

  it('has no understatement ratio when the rate is 0 or 1', () => {
    const r = baseRateDependence(Array.from({ length: 900 }, () => true), 10, 0, 200)
    expect(r.sePublished).toBe(0)
    expect(r.understatement).toBeNull()
    expect(r.publishedTooNarrow).toBeNull()
  })
})

describe('R3 — a majority, per horizon', () => {
  const surface = (tooNarrow: boolean | null, understatement: number | null): BaseRateDependence => ({
    horizon: 30, n: 3000, nEff: 100, pHat: 0.5, sePublished: 0.05, points: [], beyondRatio: null,
    understatement, noise: 0.2, dependenceBeyondH: tooNarrow, publishedTooNarrow: tooNarrow,
  })

  it('declares when more than half of the measurable surfaces are too narrow', () => {
    const v = horizonVerdict(30, [surface(true, 1.6), surface(true, 1.5), surface(false, 1.1), surface(null, null)])
    expect(v).toMatchObject({ surfaces: 4, measurable: 3, tooNarrow: 2, declared: true, medianUnderstatement: 1.5 })
  })

  it('does not declare on exactly half', () => {
    expect(horizonVerdict(30, [surface(true, 1.6), surface(false, 1.0)]).declared).toBe(false)
  })

  it('does not declare on nothing measurable', () => {
    const v = horizonVerdict(30, [surface(null, null)])
    expect(v.declared).toBe(false)
    expect(v.medianUnderstatement).toBeNull()
  })
})
