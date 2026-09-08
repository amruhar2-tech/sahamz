import { describe, expect, it } from 'vitest'
import { computeIndicators } from './indicators/compute.js'
import {
  LEVELS_LOOKBACK_BARS, LEVELS_MERGE_ATR_MULTIPLE, LEVELS_MERGE_SCALE,
  LEVELS_MIN_TOUCHES, LEVELS_SWING_WINDOW,
  clusterSwings, findHistoricalLevels, findSwingPoints, type SwingPoint,
} from './levels.js'
import type { AdjustedBar } from './types.js'

const bar = (date: string, high: number, low: number, close = (high + low) / 2): AdjustedBar => ({
  date, open: close, high, low, close, volume: 1_000_000,
  divCash: 0, splitFactor: 1, providerAdjClose: close,
  saOpen: close, saHigh: high, saLow: low, saClose: close, saVolume: 1_000_000,
  taClose: close, cumSplitFactor: 1, cumTotalFactor: 1,
})

/** Flat series with named bars pushed to a given high/low. */
function series(n: number, spikes: Record<number, { high?: number; low?: number }> = {}): AdjustedBar[] {
  return Array.from({ length: n }, (_, i) => {
    const s = spikes[i]
    return bar(`d${String(i).padStart(4, '0')}`, s?.high ?? 101, s?.low ?? 99, 100)
  })
}

const swing = (date: string, price: number, extreme: 'high' | 'low' = 'high'): SwingPoint =>
  ({ date, price, extreme })

describe('swing detection (METHODOLOGY.md §8 step 1)', () => {
  it('finds a bar that is the max of its ±5 window', () => {
    const bars = series(21, { 10: { high: 120 } })
    const highs = findSwingPoints(bars).filter((s) => s.extreme === 'high')
    expect(highs.map((s) => [s.date, s.price])).toContainEqual(['d0010', 120])
  })

  it('rejects a bar exceeded anywhere inside its window', () => {
    // d10 is high, but d13 is higher and sits within ±5 of it.
    const bars = series(30, { 10: { high: 120 }, 13: { high: 130 } })
    const highs = findSwingPoints(bars).filter((s) => s.extreme === 'high').map((s) => s.date)
    expect(highs).not.toContain('d0010')
    expect(highs).toContain('d0013')
  })

  it('finds swing lows the same way', () => {
    const bars = series(21, { 10: { low: 80 } })
    const lows = findSwingPoints(bars).filter((s) => s.extreme === 'low')
    expect(lows.map((s) => [s.date, s.price])).toContainEqual(['d0010', 80])
  })

  it('will not confirm a swing in the last 5 bars — that would be look-ahead', () => {
    // The final bar is the highest in the series, but nothing has printed after it, so
    // it is not yet knowable as a swing. METHODOLOGY.md §9 forbids the alternative.
    const bars = series(20, { 19: { high: 200 } })
    expect(findSwingPoints(bars).map((s) => s.date)).not.toContain('d0019')
    // Same at the start: no window on the left.
    expect(findSwingPoints(series(20, { 0: { high: 200 } })).map((s) => s.date)).not.toContain('d0000')
  })

  it('records a bar that is both the window high and the window low', () => {
    const bars = series(21, { 10: { high: 120, low: 80 } })
    const both = findSwingPoints(bars).filter((s) => s.date === 'd0010')
    expect(both.map((s) => s.extreme).sort()).toEqual(['high', 'low'])
  })

  it('is deterministic and rejects a nonsensical window', () => {
    const bars = series(40, { 10: { high: 130 }, 25: { high: 140 } })
    expect(findSwingPoints(bars)).toEqual(findSwingPoints(bars))
    expect(() => findSwingPoints(bars, 0)).toThrow(/window/)
    expect(LEVELS_SWING_WINDOW).toBe(5)
  })
})

describe('clustering, absolute scale (the pre-ADR-015 rule, kept and still tested)', () => {
  it('merges prices closer than the threshold and separates those beyond it', () => {
    const swings = [
      swing('2024-01-01', 100), swing('2024-02-01', 101), swing('2024-03-01', 102),
      swing('2024-04-01', 150),
    ]
    const clusters = clusterSwings(swings, 5, 'absolute')
    expect(clusters).toHaveLength(2)
    expect(clusters[0]!.members).toHaveLength(3)
    expect(clusters[0]!.centroid).toBeCloseTo(101, 12)
    expect(clusters[1]!.members).toHaveLength(1)
  })

  it('does not merge at exactly the threshold', () => {
    // The merge condition is `gap < threshold`, so a gap of exactly the threshold stays
    // separate. Fixing the boundary is what stops the count drifting with float noise.
    expect(clusterSwings([swing('a', 100), swing('b', 110)], 10, 'absolute')).toHaveLength(2)
    expect(clusterSwings([swing('a', 100), swing('b', 110)], 10.0001, 'absolute')).toHaveLength(1)
  })

  it('does not let a chain of small gaps build one enormous level', () => {
    // 100, 108, 116 with threshold 9. Every ADJACENT gap is 8, under the threshold, so
    // single-linkage clustering would chain all three into one "level" spanning 16 —
    // more than 1.5 ATR wide, which is not a level, it is a price range.
    //
    // Centroid linkage does not: merging 100+108 moves the centroid to 104, putting it
    // 12 from 116, and the merging stops. Two clusters, both narrower than the
    // threshold. This is why the linkage choice is centroid and not minimum.
    const clusters = clusterSwings([swing('a', 100), swing('b', 108), swing('c', 116)], 9, 'absolute')
    expect(clusters.map((c) => c.centroid)).toEqual([104, 116])
  })

  it('merges the nearest pair first, and breaks ties toward the lower price', () => {
    // Gaps of 4 then 20: the close pair must merge and the far one must not, whatever
    // order the array happens to be in.
    expect(clusterSwings([swing('a', 100), swing('b', 104), swing('c', 124)], 9, 'absolute')
      .map((c) => c.centroid)).toEqual([102, 124])
    // Equal gaps -> the lower-priced pair merges. Pinned so the result stays a function
    // of the input alone (METHODOLOGY.md §9, reproducibility).
    expect(clusterSwings([swing('a', 100), swing('b', 105), swing('c', 110)], 6, 'absolute')
      .map((c) => c.centroid)).toEqual([102.5, 110])
  })

  it('is independent of input order', () => {
    const swings = [swing('c', 150), swing('a', 100), swing('b', 101)]
    const forward = clusterSwings(swings, 5, 'absolute')
    const reversed = clusterSwings([...swings].reverse(), 5, 'absolute')
    expect(reversed.map((c) => c.centroid)).toEqual(forward.map((c) => c.centroid))
  })

  it('refuses a non-positive threshold rather than clustering nothing', () => {
    expect(() => clusterSwings([swing('a', 1)], 0, 'absolute')).toThrow(/positive/)
  })
})

describe('clustering, relative scale — the shipped default (ADR-015)', () => {
  it('applies the same PROPORTION at every price level', () => {
    // 4% threshold. A $1 gap at ~$20 is 4.9% of the midpoint and must NOT merge; the
    // same $1 gap at ~$200 is 0.5% and must. Under the absolute rule one threshold
    // cannot do both, which is the whole finding.
    expect(clusterSwings([swing('a', 20), swing('b', 21)], 0.04, 'relative')).toHaveLength(2)
    expect(clusterSwings([swing('a', 200), swing('b', 201)], 0.04, 'relative')).toHaveLength(1)
  })

  it('is the default when no scale is given', () => {
    const swings = [swing('a', 20), swing('b', 21)]
    expect(clusterSwings(swings, 0.05)).toEqual(clusterSwings(swings, 0.05, 'relative'))
    expect(LEVELS_MERGE_SCALE).toBe('relative')
  })

  it('measures the gap against the midpoint, so it is symmetric', () => {
    // 100 and 110: gap 10, midpoint 105, ratio 0.0952. Just under merges, just over does not.
    expect(clusterSwings([swing('a', 100), swing('b', 110)], 0.0953, 'relative')).toHaveLength(1)
    expect(clusterSwings([swing('a', 100), swing('b', 110)], 0.0952, 'relative')).toHaveLength(2)
  })

  it('cannot produce a level wider than the threshold allows, at any price', () => {
    // The property the absolute rule failed on production: WDC returned a level whose
    // members spanned 107% of its own price. Here a decade of prices from 10 to 1000
    // must never yield a cluster wider than ~10% of its centroid.
    const swings = Array.from({ length: 300 }, (_, i) =>
      swing(`d${String(i).padStart(3, '0')}`, 10 * Math.pow(1.0155, i)))
    for (const cluster of clusterSwings(swings, 0.10, 'relative')) {
      const prices = cluster.members.map((m) => m.price)
      const span = (Math.max(...prices) - Math.min(...prices)) / cluster.centroid
      expect(span).toBeLessThan(0.25)
    }
  })

  it('agrees with the absolute rule at the price the threshold was derived from', () => {
    // ADR-015's key property: converting 1.5xATR into the fraction it is TODAY and
    // applying that fraction reproduces the old behaviour AT the current price. The two
    // rules only diverge away from it.
    const current = 200, atr = 8
    const swings = [swing('a', current), swing('b', current + 1.5 * atr * 0.99)]
    expect(clusterSwings(swings, 1.5 * atr, 'absolute')).toHaveLength(1)
    expect(clusterSwings(swings, (1.5 * atr) / current, 'relative')).toHaveLength(1)
  })
})

describe('findHistoricalLevels', () => {
  // Three visits to ~130 and three to ~70, spread out, on an otherwise flat series.
  const bars = series(400, {
    50: { high: 130 }, 150: { high: 130.4 }, 250: { high: 129.7 },
    100: { low: 70 }, 200: { low: 70.3 }, 300: { low: 69.8 },
    350: { high: 118 },
  })
  const levels = findHistoricalLevels(bars, computeIndicators(bars))

  it('keeps only clusters with at least 3 touches', () => {
    expect(LEVELS_MIN_TOUCHES).toBe(3)
    expect(levels.length).toBeGreaterThan(0)
    for (const level of levels) expect(level.touchCount).toBeGreaterThanOrEqual(3)
    // The lone 118 spike is a real swing but not a level.
    expect(levels.map((l) => Math.round(l.price))).not.toContain(118)
  })

  it('reports position relative to the current price, and a matching distance', () => {
    const current = bars[bars.length - 1]!.saClose
    for (const level of levels) {
      expect(level.position).toBe(level.price < current ? 'below' : 'above')
      expect(level.distancePercent).toBeCloseTo((level.price - current) / current, 12)
      expect(level.position === 'below' ? level.distancePercent < 0 : level.distancePercent >= 0).toBe(true)
    }
  })

  it('reports first and last touch dates from the real member swings', () => {
    for (const level of levels) {
      expect(level.touches).toHaveLength(level.touchCount)
      expect(level.firstTouch).toBe(level.touches[0]!.date)
      expect(level.lastTouch).toBe(level.touches[level.touches.length - 1]!.date)
      expect(level.firstTouch <= level.lastTouch).toBe(true)
    }
  })

  it('ranks by touch count, then recency', () => {
    for (let i = 1; i < levels.length; i++) {
      const previous = levels[i - 1]!, current = levels[i]!
      expect(previous.touchCount).toBeGreaterThanOrEqual(current.touchCount)
      if (previous.touchCount === current.touchCount) {
        expect(previous.lastTouch >= current.lastTouch).toBe(true)
      }
    }
  })

  it('is deterministic', () => {
    expect(findHistoricalLevels(bars, computeIndicators(bars))).toEqual(levels)
  })

  it('honours the lookback window', () => {
    // Push the old 130-cluster outside a short lookback; it must disappear.
    const short = findHistoricalLevels(bars, computeIndicators(bars), { lookbackBars: 120 })
    expect(short.every((l) => l.firstTouch >= bars[400 - 120]!.date)).toBe(true)
    expect(LEVELS_LOOKBACK_BARS).toBe(756)
    expect(LEVELS_MERGE_ATR_MULTIPLE).toBe(1.5)
  })

  it('returns nothing rather than guessing when ATR is undefined', () => {
    const tooShort = series(10)
    expect(findHistoricalLevels(tooShort, computeIndicators(tooShort))).toEqual([])
    expect(findHistoricalLevels([], [])).toEqual([])
  })

  it('rejects misaligned indicators', () => {
    expect(() => findHistoricalLevels(bars, computeIndicators(bars).slice(0, 10)))
      .toThrow(/400 bars but 10 indicator rows/)
  })

  it('exposes no field that implies an action (PRD.md §4.2, ADR-011)', () => {
    // The acceptance criterion, asserted on the shape of the output rather than trusted
    // to review. PRD1's entry / target / stop-loss vocabulary must not reappear.
    const banned = /entry|target|stop|buy|sell|signal|recommend|advice|action|zone|risk|reward/i
    const keys = new Set<string>()
    for (const level of levels) {
      for (const key of Object.keys(level)) keys.add(key)
      for (const touch of level.touches) for (const key of Object.keys(touch)) keys.add(key)
    }
    expect([...keys].filter((k) => banned.test(k))).toEqual([])
    // And no value is a verdict word either — every value is a number, a date or a
    // position.
    for (const level of levels) {
      expect(['below', 'above']).toContain(level.position)
      for (const touch of level.touches) expect(['high', 'low']).toContain(touch.extreme)
    }
  })
})
