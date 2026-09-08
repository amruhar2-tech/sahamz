import { describe, expect, it } from 'vitest'
import { computeIndicators } from './indicators/compute.js'
import {
  computeFeatures, expandingPercentileRank, FEATURE_KEYS, type PercentileRanker,
} from './features.js'
import type { AdjustedBar } from './types.js'

/**
 * HIST-002 — the point-in-time percentile ranking, and the tests that prove it.
 *
 * WHY THIS FILE EXISTS SEPARATELY FROM features.test.ts. Ranking a value against the
 * full history instead of the history up to its own date is a look-ahead leak with no
 * symptom: every output stays inside [0,1], the database CHECK passes, the charts look
 * right, and apparent backtest results IMPROVE — so it reads as success. There is no
 * test you would write by default that catches it. These are the tests written on
 * purpose, and each one is checked against a deliberately leaky implementation to prove
 * it can actually fail (docs/AI_DEVELOPMENT.md §3, docs/METHODOLOGY.md §3.1).
 *
 * The leaky variants come first, before the assertions, because a test suite that has
 * never been seen to fail is not evidence of anything.
 */

// ---------------------------------------------------------------------------
// The reference: a direct, obviously-correct transcription of METHODOLOGY.md §3.1.
// O(n^2) and slow, which is fine — its job is to be readable, not fast. The shipped
// ranker is a sorted-array optimisation of exactly this, and `agrees exactly with the
// obviously-correct reference` below is what licenses that optimisation.
// ---------------------------------------------------------------------------
const referenceRank: PercentileRanker = (values) =>
  values.map((v, t) => {
    if (v == null || !Number.isFinite(v)) return null
    const pool = values.slice(0, t + 1).filter((x): x is number => x != null && Number.isFinite(x))
    return pool.filter((x) => x <= v).length / pool.length
  })

// ---------------------------------------------------------------------------
// The leaks. Every one produces output in [0,1] and passes the database CHECK.
// ---------------------------------------------------------------------------

/** Ranks against the ENTIRE series, future included. The classic mistake. */
const leakFullHistory: PercentileRanker = (values) => {
  const pool = values.filter((x): x is number => x != null && Number.isFinite(x))
  return values.map((v) =>
    v == null || !Number.isFinite(v) ? null : pool.filter((x) => x <= v).length / pool.length)
}

/**
 * Window of `<= t+1` instead of `<= t`. Tomorrow's bar, and nothing more.
 *
 * The nastiest of the three: it is one character's worth of difference, it is right
 * about 99.99% of the values, and in a backtest it hands the model one bar of the
 * future on every single prediction date.
 */
const leakOneBarAhead: PercentileRanker = (values) =>
  values.map((v, t) => {
    if (v == null || !Number.isFinite(v)) return null
    const pool = values.slice(0, t + 2).filter((x): x is number => x != null && Number.isFinite(x))
    return pool.filter((x) => x <= v).length / pool.length
  })

/** Min-max normalisation against the full history. Not a rank at all, and still [0,1]. */
const leakGlobalMinMax: PercentileRanker = (values) => {
  const pool = values.filter((x): x is number => x != null && Number.isFinite(x))
  const lo = Math.min(...pool), hi = Math.max(...pool)
  return values.map((v) =>
    v == null || !Number.isFinite(v) ? null : hi === lo ? 1 : (v - lo) / (hi - lo))
}

const LEAKY: ReadonlyArray<readonly [string, PercentileRanker]> = [
  ['full-history rank', leakFullHistory],
  ['one bar ahead', leakOneBarAhead],
  ['global min-max', leakGlobalMinMax],
]

// ---------------------------------------------------------------------------

function walk(n: number, seed = 20260909): AdjustedBar[] {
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
      date: `b${String(i).padStart(5, '0')}`,
      open: price, high, low, close: price, volume,
      divCash: 0, splitFactor: 1, providerAdjClose: price,
      saOpen: price, saHigh: high, saLow: low, saClose: price, saVolume: volume,
      taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
    })
  }
  return bars
}

const featuresOf = (bars: readonly AdjustedBar[], rank?: PercentileRanker) =>
  computeFeatures(bars, computeIndicators(bars), rank ? { rank } : {})

/** True when features for date t survive truncating the dataset at t, bit for bit. */
function survivesTruncation(bars: readonly AdjustedBar[], t: number, rank?: PercentileRanker): boolean {
  const truncated = featuresOf(bars.slice(0, t + 1), rank).at(-1)
  const full = featuresOf(bars, rank).find((r) => r.date === bars[t]!.date)
  if (!truncated || !full || truncated.date !== bars[t]!.date) return false
  return FEATURE_KEYS.every((k) => truncated[k] === full[k]) && truncated.barIndex === full.barIndex
}

describe('the truncation test can fail (HIST-002 — proved before it is relied on)', () => {
  const bars = walk(500)

  for (const [name, rank] of LEAKY) {
    it(`catches the "${name}" leak`, () => {
      // If this ever passes, the truncation test has stopped testing anything and
      // every point-in-time guarantee in this project rests on nothing.
      const leaked = [300, 350, 400, 450].filter((t) => !survivesTruncation(bars, t, rank))
      expect(leaked.length).toBeGreaterThan(0)
    })

    it(`"${name}" still produces values inside [0,1] — which is why the CHECK cannot catch it`, () => {
      // The point of the whole exercise. The schema constraint is not a leak detector.
      const rows = featuresOf(bars, rank)
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        for (const key of FEATURE_KEYS) {
          expect(row[key]).toBeGreaterThanOrEqual(0)
          expect(row[key]).toBeLessThanOrEqual(1)
        }
      }
    })
  }
})

describe('expandingPercentileRank is the correct ranker', () => {
  it('agrees exactly with the obviously-correct reference', () => {
    // Exact equality, not toBeCloseTo: both compute the same quotient of integers.
    let state = 4242
    const rnd = (): number => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648 }
    for (const n of [1, 2, 3, 17, 200, 1000]) {
      const values = Array.from({ length: n }, () => (rnd() - 0.5) * 1000)
      expect(expandingPercentileRank(values)).toEqual(referenceRank(values))
    }
  })

  it('agrees with the reference on the cases that break naive implementations', () => {
    const cases: (number | null)[][] = [
      [],
      [5],
      [7, 7, 7, 7],                                    // all ties
      [1, 2, 3, 4, 5, 6, 7, 8],                        // strictly ascending
      [8, 7, 6, 5, 4, 3, 2, 1],                        // strictly descending — worst case for insertion
      [null, null, 3, null, 1, 2],                     // leading and interior nulls
      [-5, -5, 0, 5, -10],                             // negatives and zero
      [0.1, 0.1 + Number.EPSILON, 0.1],                // adjacent doubles
      [1e300, -1e300, 0],                              // extreme magnitudes
    ]
    for (const values of cases) {
      expect(expandingPercentileRank(values)).toEqual(referenceRank(values))
    }
  })

  it('is the default — no production caller can be silently using another ranker', () => {
    const bars = walk(400)
    expect(featuresOf(bars)).toEqual(featuresOf(bars, expandingPercentileRank))
    expect(featuresOf(bars)).toEqual(featuresOf(bars, referenceRank))
  })

  it('the reference itself is not vacuous — it disagrees with every leak', () => {
    const values = Array.from({ length: 60 }, (_, i) => Math.cos(i * 1.7) * 40)
    for (const [name, leak] of LEAKY) {
      expect(referenceRank(values), name).not.toEqual(leak(values))
    }
  })
})

describe('every eligible date survives truncation (HIST-002 acceptance)', () => {
  it('is bit-identical for EVERY eligible date, not a sample of them', () => {
    // 600 bars -> 349 eligible dates, each recomputed from its own truncated dataset.
    // Probing a handful of dates can miss a leak that only fires near a split, a gap,
    // or a running extreme; this does not.
    const bars = walk(600)
    const full = featuresOf(bars)
    expect(full.length).toBeGreaterThan(300)

    const failures: string[] = []
    for (const row of full) {
      const t = bars.findIndex((b) => b.date === row.date)
      const truncated = featuresOf(bars.slice(0, t + 1)).at(-1)!
      if (FEATURE_KEYS.some((k) => truncated[k] !== row[k]) || truncated.barIndex !== row.barIndex) {
        failures.push(row.date)
      }
    }
    expect(failures).toEqual([])
  })

  it('is unchanged when the future is replaced, shuffled, or deleted', () => {
    // Three different ways of destroying the future. A ranker that cannot see it is
    // indifferent to all three; one that can is not.
    const bars = walk(600)
    const t = 400
    const full = featuresOf(bars).filter((r) => r.date <= bars[t]!.date)

    const scaled = bars.map((b, i) => i <= t ? b
      : { ...b, saClose: b.saClose * 4, saHigh: b.saHigh * 4, saLow: b.saLow * 4 })
    const reversed = [...bars.slice(0, t + 1), ...bars.slice(t + 1).reverse()
      .map((b, i) => ({ ...b, date: bars[t + 1 + i]!.date }))]
    const truncated = bars.slice(0, t + 1)

    for (const [name, variant] of [['scaled', scaled], ['shuffled', reversed], ['truncated', truncated]] as const) {
      const rows = featuresOf(variant).filter((r) => r.date <= bars[t]!.date)
      expect(rows, name).toEqual(full)
    }
  })
})

describe('efficiency (HIST-002 acceptance)', () => {
  it('ranks the longest realistic history well inside budget', () => {
    // INTC, the deepest history in the universe, is 11,713 bars. The bound is ~20x the
    // measured cost (7 features over 12,000 bars: ~24ms, and ~46ms on the descending
    // worst case), so this is not a stopwatch on CI noise — it is a tripwire for
    // somebody replacing the ranker with a per-element rescan, which measures 2,084ms
    // on the same input and would blow through it by 2x.
    const values = Array.from({ length: 12_000 }, (_, i) => Math.sin(i * 0.37) * 100 + i * 0.01)
    const descending = [...values].sort((a, b) => b - a)

    const started = performance.now()
    for (let k = 0; k < 7; k++) { expandingPercentileRank(values); expandingPercentileRank(descending) }
    const elapsed = performance.now() - started

    expect(elapsed).toBeLessThan(1000)
  })

  it('stays far ahead of the rescan it would be "simplified" into', () => {
    // Machine-independent, which the absolute bound above is not: both implementations
    // are timed on the same input on the same machine in the same run.
    //
    // This is the regression that actually threatens the ranker. `values.slice(0, t+1)
    // .filter(x => x <= v).length` is shorter, reads more like the specification, and
    // is point-in-time CORRECT — so it would survive every other test in this file and
    // arrive as a tidy-up. It is also ~87x slower here, and quadratic with a large
    // constant rather than a small one.
    const values = Array.from({ length: 8_000 }, (_, i) => Math.sin(i * 0.911) * 1000)
    const rescan = (v: readonly number[]): number[] =>
      v.map((x, t) => v.slice(0, t + 1).filter((y) => y <= x).length / (t + 1))

    expandingPercentileRank(values)                    // warm the JIT before either is timed
    rescan(values)

    let t0 = performance.now()
    for (let k = 0; k < 3; k++) expandingPercentileRank(values)
    const fast = Math.max(performance.now() - t0, 0.1)

    t0 = performance.now()
    for (let k = 0; k < 3; k++) rescan(values)
    const slow = performance.now() - t0

    expect(slow / fast).toBeGreaterThan(10)
  })
})
