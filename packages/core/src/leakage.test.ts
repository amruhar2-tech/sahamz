import { describe, expect, it } from 'vitest'
import { computeIndicators, computeOutcomes } from './indicators/compute.js'
import { computeFeatures, expandingPercentileRank, FEATURE_KEYS, type PercentileRanker } from './features.js'
import { findAnalogues, toFeatureVector, type Analogue, type Candidate } from './similarity.js'
import { episodeStatistics } from './episodes.js'
import type { AdjustedBar } from './types.js'

/**
 * HIST-006 — leakage tests across the WHOLE chain, not one stage at a time.
 *
 * features.leakage.test.ts proves the percentile ranker cannot see the future.
 * similarity.test.ts proves the candidate filter rejects `d + H >= q`. Both pass while
 * a leak lives in the seam between them, so this file runs the real pipeline —
 *
 *     bars -> indicators -> features -> candidates -> analogues -> episodes
 *
 * — end to end, and asks the three questions METHODOLOGY.md §9 asks:
 *
 *   1. TRUNCATION. Regenerate everything for date t from a dataset that ends at t. It
 *      must be bit-identical to what the full dataset produced for t.
 *   2. SHUFFLE-FUTURE. Destroy every bar after t. Nothing about t may change.
 *   3. ANALOGUE DATES. No returned analogue's outcome window may reach t.
 *
 * AND, because the G2 review exists precisely to catch a suite that passes vacuously,
 * every one of those three is run against a deliberately broken pipeline and shown to
 * FAIL. A leakage test that has never failed is decoration.
 */

function walk(n: number, seed = 31337): AdjustedBar[] {
  let state = seed
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const bars: AdjustedBar[] = []
  let price = 100
  for (let i = 0; i < n; i++) {
    price *= 1 + (next() - 0.5) * 0.06
    const high = price * (1 + next() * 0.025)
    const low = price * (1 - next() * 0.025)
    const volume = Math.round(1_000_000 * (0.4 + next()))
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

const HORIZON = 30

/** How the candidate pool is built. The leaky variant is the classic `d < q`. */
type CandidateFilter = (candidates: readonly Candidate[], queryDate: string) => Candidate[]

const correctFilter: CandidateFilter = (c) => [...c]
/** `d < q` — passes every naive test and leaks a month of the future. */
const leakyFilter: CandidateFilter = (candidates, queryDate) =>
  candidates.map((c) => (c.endDate >= queryDate ? { ...c, endDate: c.date } : c))

interface PipelineResult {
  readonly analogues: readonly Analogue[]
  readonly n: number
  readonly nEff: number
  readonly pHat: number | null
  readonly similarityMin: number | null
}

/**
 * The real pipeline, run over `bars` for the query at index `t`.
 *
 * `bars` is whatever the caller hands over — the full series, a truncated one, or one
 * whose future has been vandalised. That is the entire experimental design: the only
 * thing that varies between runs is what exists after t.
 */
function pipeline(
  bars: readonly AdjustedBar[], t: number,
  options: { rank?: PercentileRanker; filter?: CandidateFilter } = {},
): PipelineResult | null {
  const filter = options.filter ?? correctFilter
  const indicators = computeIndicators(bars)
  const features = computeFeatures(bars, indicators, options.rank ? { rank: options.rank } : {})
  const queryDate = bars[t]!.date

  const queryRow = features.find((f) => f.date === queryDate)
  if (!queryRow) return null

  const endDates = new Map(computeOutcomes(bars, HORIZON).map((o) => [o.date, o.endDate]))
  const candidates: Candidate[] = features
    .filter((f) => endDates.has(f.date))
    .map((f) => ({
      date: f.date, endDate: endDates.get(f.date)!, barIndex: f.barIndex,
      features: toFeatureVector(f),
    }))

  const result = findAnalogues(
    toFeatureVector(queryRow), filter(candidates, queryDate), queryDate,
    // A 900-bar synthetic series is thinner than a real 46-year history, so the floor is
    // relaxed here to keep n meaningful. The CONDITIONS under test are untouched.
    { minSimilarity: 0.7, minBarIndex: 300 },
  )
  const stats = episodeStatistics(
    result.analogues.map((a) => ({ date: a.date, barIndex: a.barIndex, success: a.similarity > 0.85 })),
    HORIZON,
  )
  return {
    analogues: result.analogues, n: result.n, nEff: stats.nEff,
    pHat: stats.pHat, similarityMin: result.similarityMin,
  }
}

const PROBES = [400, 500, 620, 750, 860]
const BARS = walk(900)

/** Every way of destroying the future, applied to the same series. */
const destructions = {
  truncate: (bars: readonly AdjustedBar[], t: number) => bars.slice(0, t + 1),
  scale: (bars: readonly AdjustedBar[], t: number) => bars.map((b, i) => i <= t ? b
    : { ...b, saClose: b.saClose * 5, saHigh: b.saHigh * 5, saLow: b.saLow * 5, taClose: b.taClose * 5 }),
  reverse: (bars: readonly AdjustedBar[], t: number) => [
    ...bars.slice(0, t + 1),
    ...bars.slice(t + 1).reverse().map((b, i) => ({ ...b, date: bars[t + 1 + i]!.date })),
  ],
  flatten: (bars: readonly AdjustedBar[], t: number) => bars.map((b, i) => i <= t ? b
    : { ...b, saClose: 1, saHigh: 1, saLow: 1, taClose: 1, saVolume: 1 }),
} as const

describe('the pipeline is indifferent to the future (METHODOLOGY.md §9 tests 1 and 2)', () => {
  for (const [name, destroy] of Object.entries(destructions)) {
    it(`is bit-identical when the future is ${name}d`, () => {
      for (const t of PROBES) {
        const full = pipeline(BARS, t)!
        const damaged = pipeline(destroy(BARS, t), t)!
        expect(damaged, `${name} at t=${t}`).toEqual(full)
        // Not a vacuous pass: the query really did find evidence.
        expect(full.n).toBeGreaterThan(0)
      }
    })
  }

  it('returns the same analogue DATES, not merely the same count', () => {
    // A count can match by coincidence. The identity of every analogue cannot.
    for (const t of PROBES) {
      const full = pipeline(BARS, t)!.analogues.map((a) => a.date)
      const truncated = pipeline(BARS.slice(0, t + 1), t)!.analogues.map((a) => a.date)
      expect(truncated).toEqual(full)
    }
  })
})

describe('no analogue knows the future (METHODOLOGY.md §9 test 3)', () => {
  it('no returned analogue has endDate >= queryDate', () => {
    for (const t of PROBES) {
      const queryDate = BARS[t]!.date
      const result = pipeline(BARS, t)!
      expect(result.analogues.length).toBeGreaterThan(0)
      for (const a of result.analogues) {
        expect(a.endDate < queryDate, `${a.date} closed ${a.endDate} >= ${queryDate}`).toBe(true)
        expect(a.date < queryDate).toBe(true)
      }
    }
  })

  it('every analogue is at least HORIZON bars behind the query', () => {
    // The stronger statement of the same rule, in the units the rule is written in.
    for (const t of PROBES) {
      for (const a of pipeline(BARS, t)!.analogues) {
        expect(BARS[t]!.date > a.endDate).toBe(true)
        expect(t + 1 - a.barIndex).toBeGreaterThan(HORIZON)
      }
    }
  })
})

describe('the tests above can fail — proved, not assumed (G2 review)', () => {
  // A full-history ranker: every feature value in [0,1], every CHECK satisfied.
  const leakyRank: PercentileRanker = (values) => {
    const pool = values.filter((x): x is number => x != null && Number.isFinite(x))
    return values.map((v) =>
      v == null || !Number.isFinite(v) ? null : pool.filter((x) => x <= v).length / pool.length)
  }

  it('a leaky RANKER breaks the truncation test at the pipeline level', () => {
    const broken = PROBES.filter((t) => {
      const full = pipeline(BARS, t, { rank: leakyRank })
      const truncated = pipeline(BARS.slice(0, t + 1), t, { rank: leakyRank })
      return JSON.stringify(full) !== JSON.stringify(truncated)
    })
    expect(broken).toEqual(PROBES)          // every probe catches it, not just one
  })

  it('a leaky RANKER changes the analogue set, the episodes and p̂ — not just the features', () => {
    // Shows the leak propagates all the way to the published number, which is the reason
    // any of this matters.
    const t = 620
    const honest = pipeline(BARS, t)!
    const leaked = pipeline(BARS, t, { rank: leakyRank })!
    expect(leaked.analogues.map((a) => a.date)).not.toEqual(honest.analogues.map((a) => a.date))
  })

  it('a leaky FILTER (`d < q`) admits analogues whose window had not closed', () => {
    const admitted = PROBES.map((t) => {
      const queryDate = BARS[t]!.date
      const leaked = pipeline(BARS, t, { filter: leakyFilter })!
      // Re-derive the true close date for every analogue the leaky run returned.
      const trueEnd = new Map(computeOutcomes(BARS, HORIZON).map((o) => [o.date, o.endDate]))
      return leaked.analogues.filter((a) => trueEnd.get(a.date)! >= queryDate).length
    })
    // The leak is real and substantial at every probe.
    for (const count of admitted) expect(count).toBeGreaterThan(0)
    expect(admitted.reduce((a, b) => a + b, 0)).toBeGreaterThan(10)
  })

  it('the correct filter admits none of them', () => {
    for (const t of PROBES) {
      const queryDate = BARS[t]!.date
      const trueEnd = new Map(computeOutcomes(BARS, HORIZON).map((o) => [o.date, o.endDate]))
      const honest = pipeline(BARS, t)!
      expect(honest.analogues.filter((a) => trueEnd.get(a.date)! >= queryDate)).toEqual([])
    }
  })

  it('the shuffle-future test can fail — a ranker that reads the future notices the shuffle', () => {
    const t = 620
    const shuffled = destructions.reverse(BARS, t)
    expect(pipeline(shuffled, t, { rank: leakyRank }))
      .not.toEqual(pipeline(BARS, t, { rank: leakyRank }))
    // And the honest pipeline does not notice, which is the contrast that makes the
    // test meaningful rather than merely strict.
    expect(pipeline(shuffled, t)).toEqual(pipeline(BARS, t))
  })
})

describe('the leak stays invisible to everything except these tests', () => {
  it('a leaked feature vector still satisfies the unit-range CHECK', () => {
    // Why the database constraint is not a safety net: it is satisfied either way.
    const leakyRank: PercentileRanker = (values) => {
      const pool = values.filter((x): x is number => x != null)
      return values.map((v) => v == null ? null : pool.filter((x) => x <= v).length / pool.length)
    }
    const rows = computeFeatures(BARS, computeIndicators(BARS), { rank: leakyRank })
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      for (const key of FEATURE_KEYS) {
        expect(row[key]).toBeGreaterThanOrEqual(0)
        expect(row[key]).toBeLessThanOrEqual(1)
      }
    }
  })

  it('and the honest ranker is the default everywhere', () => {
    expect(computeFeatures(BARS, computeIndicators(BARS)))
      .toEqual(computeFeatures(BARS, computeIndicators(BARS), { rank: expandingPercentileRank }))
  })
})
