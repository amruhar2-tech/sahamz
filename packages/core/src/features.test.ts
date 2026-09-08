import { describe, expect, it } from 'vitest'
import { computeIndicators } from './indicators/compute.js'
import { computeFeatures, expandingPercentileRank, FEATURE_KEYS } from './features.js'
import type { AdjustedBar } from './types.js'

/**
 * A deterministic pseudo-random walk. Seeded arithmetic rather than Math.random so the
 * series is identical on every run — a flaky fixture would make the leakage assertions
 * below meaningless.
 */
function walk(n: number, seed = 12345): AdjustedBar[] {
  let state = seed
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const bars: AdjustedBar[] = []
  let price = 100
  for (let i = 0; i < n; i++) {
    price *= 1 + (next() - 0.5) * 0.06
    const high = price * (1 + next() * 0.02)
    const low = price * (1 - next() * 0.02)
    const volume = Math.round(1_000_000 * (0.5 + next()))
    bars.push({
      date: `2000-01-${String(i).padStart(5, '0')}`,
      open: price, high, low, close: price, volume,
      divCash: 0, splitFactor: 1, providerAdjClose: price,
      saOpen: price, saHigh: high, saLow: low, saClose: price, saVolume: volume,
      taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
    })
  }
  return bars
}

const featuresOf = (bars: readonly AdjustedBar[]) => computeFeatures(bars, computeIndicators(bars))

describe('expandingPercentileRank (METHODOLOGY.md §3.1)', () => {
  it('ranks each value only against values at or before it', () => {
    // 30 is the largest so far at index 1, so it ranks 1.0 there — even though a larger
    // value appears later. Ranking against the whole series would give it 2/3.
    expect(expandingPercentileRank([10, 30, 20])).toEqual([1, 1, 2 / 3])
  })

  it('includes the current value in its own pool, so output is never 0', () => {
    // First observation is 1/1. A descending series keeps hitting the pool minimum,
    // which is 1/k, never 0 — 0 would be indistinguishable from a real minimum.
    const out = expandingPercentileRank([5, 4, 3, 2, 1])
    expect(out).toEqual([1, 1 / 2, 1 / 3, 1 / 4, 1 / 5])
    expect(out.every((v) => v !== null && v > 0 && v <= 1)).toBe(true)
  })

  it('gives tied values the same rank regardless of order', () => {
    expect(expandingPercentileRank([7, 7, 7])).toEqual([1, 1, 1])
    expect(expandingPercentileRank([7, 3, 7])).toEqual([1, 1 / 2, 1])
  })

  it('excludes nulls from the pool and emits null for them', () => {
    // The pool at index 3 is {10, 20} plus 15 itself, not four dates.
    expect(expandingPercentileRank([10, null, 20, 15])).toEqual([1, null, 1, 2 / 3])
  })

  it('is unaffected by anything appended after the truncation point', () => {
    const values = Array.from({ length: 400 }, (_, i) => Math.sin(i) * 100)
    const full = expandingPercentileRank(values)
    for (const t of [1, 17, 100, 251, 399]) {
      const truncated = expandingPercentileRank(values.slice(0, t + 1))
      expect(truncated[t]).toBe(full[t])
    }
  })

  it('FAILS for a full-history ranker — the leak this test exists to catch', () => {
    // The leaky implementation ranks every value against the entire series, including
    // the future. Demonstrated rather than assumed, per HIST-006's standard.
    const leaky = (values: readonly number[]): number[] =>
      values.map((v) => values.filter((x) => x <= v).length / values.length)
    const values = [10, 30, 20]
    expect(leaky(values)[0]).not.toBe(expandingPercentileRank(values)[0])
    expect(leaky(values)[0]).toBe(1 / 3)   // knows 30 and 20 are coming
    expect(expandingPercentileRank(values)[0]).toBe(1)
  })
})

describe('computeFeatures (HIST-001)', () => {
  const bars = walk(900)
  const rows = featuresOf(bars)

  it('emits every feature in [0,1]', () => {
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      for (const key of FEATURE_KEYS) {
        expect(Number.isFinite(row[key])).toBe(true)
        expect(row[key]).toBeGreaterThanOrEqual(0)
        expect(row[key]).toBeLessThanOrEqual(1)
      }
    }
  })

  it('emits a row only where every one of the ten is computable', () => {
    // sma200 needs 200 bars and the 252-bar range needs 252, so the first eligible bar
    // is index 251 -> barIndex 252. Nothing is defaulted to make an earlier row appear.
    expect(rows[0]!.barIndex).toBe(252)
    expect(rows).toHaveLength(bars.length - 251)
  })

  it('produces no rows at all when the history is shorter than the warm-up', () => {
    expect(featuresOf(walk(251))).toEqual([])
    expect(featuresOf(walk(252))).toHaveLength(1)
  })

  it('numbers bars 1-based over the full history, so "the 500th bar" is bar_index >= 500', () => {
    // METHODOLOGY.md §4 condition 2 is an integer comparison at query time, so the
    // convention has to be exactly this: the 500th bar the stock ever printed is 500.
    // Counting feature rows instead, or counting from 0, silently shifts the candidate
    // pool's start date by a year.
    const bar500 = rows.find((r) => r.barIndex === 500)!
    expect(bar500.date).toBe(bars[499]!.date)
    expect(rows.every((r) => r.barIndex >= 1 && r.barIndex <= bars.length)).toBe(true)
    expect(rows.map((r) => r.barIndex)).toEqual(rows.map((r) => bars.findIndex((b) => b.date === r.date) + 1))
  })

  it('maps momentum as RSI/100, not a percentile', () => {
    const indicators = computeIndicators(bars)
    const i = 300
    const row = rows.find((r) => r.date === bars[i]!.date)!
    expect(row.fMomentum).toBeCloseTo(indicators[i]!.rsi14! / 100, 12)
  })

  it('computes the direct features from the indicator row it was given', () => {
    const indicators = computeIndicators(bars)
    const i = 400
    const ind = indicators[i]!
    const row = rows.find((r) => r.date === bars[i]!.date)!
    const close = bars[i]!.saClose
    expect(row.fPos52w).toBeCloseTo((close - ind.low252!) / (ind.high252! - ind.low252!), 12)
    expect(row.fBbPos).toBeCloseTo((close - ind.bbLower!) / (ind.bbUpper! - ind.bbLower!), 12)
  })

  it('clamps band position when the close sits outside the bands', () => {
    // A sharp breakout puts the close above the upper band, giving a raw value > 1.
    const breakout = walk(400)
    const spiked = breakout.map((b, i) =>
      i < 399 ? b : { ...b, saClose: b.saClose * 1.5, saHigh: b.saHigh * 1.5 })
    const last = featuresOf(spiked).at(-1)!
    expect(last.fBbPos).toBe(1)
  })

  it('is deterministic — recomputing gives identical rows', () => {
    expect(featuresOf(bars)).toEqual(rows)
  })

  it('rejects indicator rows that do not align with the bars', () => {
    expect(() => computeFeatures(bars, computeIndicators(bars).slice(0, 100)))
      .toThrow(/900 bars but 100 indicator rows/)
  })
})

describe('point-in-time construction (the leak point, METHODOLOGY.md §3.1)', () => {
  const bars = walk(800)
  const full = featuresOf(bars)

  it('yields a bit-identical vector for t when the dataset is truncated at t', () => {
    // THE test for this task. If any feature at t depends on a bar after t, the
    // truncated run differs — and toEqual on doubles is exact, not approximate.
    for (const t of [251, 252, 300, 499, 500, 655, 799]) {
      const truncated = featuresOf(bars.slice(0, t + 1))
      const fromTruncated = truncated.at(-1)!
      const fromFull = full.find((r) => r.date === bars[t]!.date)!
      expect(fromTruncated.date).toBe(bars[t]!.date)
      expect(fromTruncated).toEqual(fromFull)
    }
  })

  it('is unchanged by replacing every bar after t with different data', () => {
    // Stronger than truncation: the future exists, it is just different. A ranker that
    // reads it produces a different percentile; one that cannot, does not.
    const t = 400
    const altered = bars.map((b, i) => i <= t ? b : { ...b, saClose: b.saClose * 3, saHigh: b.saHigh * 3, saLow: b.saLow * 3 })
    const rowsAltered = featuresOf(altered)
    for (let i = 251; i <= t; i++) {
      const a = rowsAltered.find((r) => r.date === bars[i]!.date)!
      const f = full.find((r) => r.date === bars[i]!.date)!
      expect(a).toEqual(f)
    }
  })
})
