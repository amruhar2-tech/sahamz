import { describe, expect, it } from 'vitest'
import { analyseQuery, type EvidenceCandidate } from './analysis.js'
import { FEATURE_KEYS, type FeatureKey } from './features.js'
import { findAnalogues, similarityFromDistance, type FeatureVector } from './similarity.js'
import { outcomeFrequencies, type AnalogueDay } from './probability.js'
import { computeOutcomes, type OutcomeRow } from './indicators/compute.js'
import type { AdjustedBar } from './types.js'

/**
 * BACK-001: the live path and the backtest run the SAME function, and the join it
 * contains — analogue to outcome row — is the part with a wrong answer available.
 *
 * The fixture is built so that `n` and `n_eff` are never equal. A fixture where they
 * agree cannot test anything that distinguishes them, and that blind spot has already
 * let a wrong gate pass 34 tests once (`PROB-003`).
 */

function walk(n: number, seed: number): AdjustedBar[] {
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
    bars.push({
      date: `b${String(i).padStart(5, '0')}`,
      open: price, high, low, close: price, volume: 1000,
      divCash: 0, splitFactor: 1, providerAdjClose: price,
      saOpen: price, saHigh: high, saLow: low, saClose: price, saVolume: 1000,
      taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
    })
  }
  return bars
}

const BARS = walk(3000, 20260909)

const vector = (value: number): FeatureVector =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, value])) as Record<FeatureKey, number>

/** Distance 0 from the query, so similarity is exactly 1. */
const MATCH = vector(0.5)
/** √(10 × 0.45²) ≈ 1.423 → sim ≈ 0.55, well under the 0.80 floor. Never selected. */
const MISS = vector(0.95)
/** √(10 × 0.05²) ≈ 0.158 → sim ≈ 0.95. Selected, but always after every MATCH. */
const NEAR = vector(0.55)

interface Pool {
  readonly candidates: EvidenceCandidate[]
  readonly rows: readonly OutcomeRow[]
}

/**
 * A same-stock pool where `matching` bar ordinals carry the query's own vector.
 *
 * `barIndex` is 1-based, matching `features.bar_index`, and `endDate` comes from the
 * computed outcome row rather than being re-derived — as it does in production.
 */
function pool(horizon: number, matching: readonly number[], near: readonly number[] = []): Pool {
  const rows = computeOutcomes(BARS, horizon)
  const match = new Set(matching)
  const close = new Set(near)
  const byDate = new Map(BARS.map((b, i) => [b.date, i + 1]))
  const candidates = rows.map((row): EvidenceCandidate => {
    const barIndex = byDate.get(row.date)!
    return {
      date: row.date,
      endDate: row.endDate,
      barIndex,
      features: match.has(barIndex) ? MATCH : close.has(barIndex) ? NEAR : MISS,
      outcome: row,
    }
  })
  return { candidates, rows }
}

/** `runs` runs of `daysPerRun` consecutive bars, `apart` bars between runs. n ≫ n_eff. */
const clustered = (runs: number, daysPerRun: number, apart = 200, first = 600): number[] =>
  Array.from({ length: runs }, (_, r) =>
    Array.from({ length: daysPerRun }, (_, d) => first + r * apart + d)).flat()

const QUERY_DATE = BARS[2900]!.date

describe('analyseQuery composes the one path (BACK-001)', () => {
  const { candidates } = pool(30, clustered(14, 9))

  it('is exactly findAnalogues + the outcome join + outcomeFrequencies', () => {
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)

    const search = findAnalogues(MATCH, candidates, QUERY_DATE)
    const byDate = new Map(candidates.map((c) => [c.date, c]))
    const days: AnalogueDay[] = search.analogues.map((a) => ({
      date: a.date, barIndex: a.barIndex, outcome: byDate.get(a.date)!.outcome,
    }))

    expect(analysis.search).toEqual(search)
    expect(analysis.days).toEqual(days)
    expect(analysis.frequencies).toEqual(outcomeFrequencies(days, 30))
  })

  it('carries the query date and horizon so a result identifies itself', () => {
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    expect(analysis.queryDate).toBe(QUERY_DATE)
    expect(analysis.horizon).toBe(30)
    expect(analysis.frequencies.horizon).toBe(30)
  })

  it('passes search options through rather than pinning v1 defaults', () => {
    const wide = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    const narrow = analyseQuery(MATCH, candidates, QUERY_DATE, 30, { k: 12 })
    expect(wide.search.n).toBe(108)
    expect(narrow.search.n).toBe(12)
    // The floor is applied AFTER the k cut, so raising it can only shrink the set.
    expect(analyseQuery(MATCH, candidates, QUERY_DATE, 30, { minSimilarity: 0.999 }).search.n)
      .toBe(108)
    expect(analyseQuery(NEAR, candidates, QUERY_DATE, 30, { minSimilarity: 0.999 }).search.n)
      .toBe(0)
  })
})

describe('the analogue-to-outcome join', () => {
  const { candidates } = pool(30, clustered(14, 9))
  const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)

  it('pairs every analogue with its OWN date, not a neighbour', () => {
    const byDate = new Map(candidates.map((c) => [c.date, c.outcome]))
    for (const day of analysis.days) {
      expect(day.outcome).toBe(byDate.get(day.date))
    }
  })

  it('pairs every analogue with its own bar ordinal — episodes are measured in these', () => {
    const byDate = new Map(candidates.map((c) => [c.date, c.barIndex]))
    for (const day of analysis.days) {
      expect(day.barIndex).toBe(byDate.get(day.date))
    }
  })

  it('produces one day per returned analogue and no more', () => {
    expect(analysis.days).toHaveLength(analysis.search.n)
    expect(analysis.days.map((d) => d.date)).toEqual(analysis.search.analogues.map((a) => a.date))
  })

  it('refuses a pool that is not one stock, where the join would silently collapse', () => {
    const doubled = [...candidates, ...candidates]
    expect(() => analyseQuery(MATCH, doubled, QUERY_DATE, 30))
      .toThrow(/not a single stock's history/)
  })
})

describe('the fixture distinguishes n from n_eff — it has to', () => {
  it('clusters 108 matching days into 12 episodes at H=30', () => {
    // 14 runs are planted; the two nearest the query date are rejected by condition 4,
    // which is the filter doing its job and is asserted separately below.
    const analysis = analyseQuery(MATCH, pool(30, clustered(14, 9)).candidates, QUERY_DATE, 30)
    expect(analysis.search.n).toBe(108)
    expect(analysis.frequencies.nEff).toBe(12)
    expect(analysis.frequencies.n).toBe(108)
  })

  it('splits the same days into more episodes at a shorter horizon', () => {
    // Days 10 bars apart: one episode at H=30 (10 <= 30), three at H=7 (10 > 7). Same
    // matching days, same n, different n_eff — the episode partition is a function of
    // H, and a day-weighted p̂ would report the same number for both.
    const days = Array.from({ length: 12 }, (_, r) =>
      [0, 10, 20].map((d) => 600 + r * 200 + d)).flat()
    const long = analyseQuery(MATCH, pool(30, days).candidates, QUERY_DATE, 30)
    const short = analyseQuery(MATCH, pool(7, days).candidates, QUERY_DATE, 7)
    expect(long.search.n).toBe(36)
    expect(short.search.n).toBe(36)
    expect(long.frequencies.nEff).toBe(12)
    expect(short.frequencies.nEff).toBe(36)
  })

  it('every cell of one horizon reports the same n and n_eff', () => {
    const { frequencies } = analyseQuery(MATCH, pool(30, clustered(14, 9)).candidates, QUERY_DATE, 30)
    for (const cell of [...frequencies.touch, ...frequencies.endAbove]) {
      expect(cell.n).toBe(frequencies.n)
      expect(cell.nEff).toBe(frequencies.nEff)
    }
  })
})

describe('condition 4 still governs, through this function (METHODOLOGY.md §4)', () => {
  it('returns no analogue whose outcome window had not closed by the query date', () => {
    const { candidates } = pool(30, clustered(14, 9, 200, 600).concat(
      // Matching days immediately before the query date: their windows are still open.
      Array.from({ length: 20 }, (_, i) => 2880 + i)))
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    for (const analogue of analysis.search.analogues) {
      expect(analogue.endDate < QUERY_DATE).toBe(true)
    }
    expect(analysis.search.rejectedNotClosed).toBeGreaterThan(0)
  })

  it('rejects candidates before bar 500 even when they match perfectly', () => {
    const { candidates } = pool(30, Array.from({ length: 40 }, (_, i) => 100 + i))
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    expect(analysis.search.n).toBe(0)
    expect(analysis.search.rejectedTooEarly).toBeGreaterThan(0)
  })

  it('reports no evidence as no evidence rather than as a probability', () => {
    const { candidates } = pool(30, [])
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    expect(analysis.search.n).toBe(0)
    expect(analysis.frequencies.nEff).toBe(0)
    for (const cell of analysis.frequencies.touch) {
      expect(cell.pHat).toBeNull()
      expect(cell.ci).toBeNull()
    }
  })
})

describe('the ordering it inherits is total (METHODOLOGY.md §9, reproducibility)', () => {
  it('returns the identical analogue list when the pool is shuffled', () => {
    const { candidates } = pool(30, clustered(14, 9), clustered(6, 5, 250, 700))
    const shuffled = [...candidates].reverse()
    const a = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    const b = analyseQuery(MATCH, shuffled, QUERY_DATE, 30)
    expect(b.search.analogues).toEqual(a.search.analogues)
    expect(b.frequencies).toEqual(a.frequencies)
  })

  it('places every exact match ahead of every near one', () => {
    const { candidates } = pool(30, clustered(4, 9), clustered(4, 9, 200, 1700))
    const analysis = analyseQuery(MATCH, candidates, QUERY_DATE, 30)
    const exact = analysis.search.analogues.filter((a) => a.distance === 0).length
    expect(exact).toBe(36)
    expect(analysis.search.analogues.slice(0, exact).every((a) => a.similarity === 1)).toBe(true)
    expect(analysis.search.similarityMin)
      .toBeCloseTo(similarityFromDistance(Math.sqrt(10 * 0.05 ** 2)), 12)
  })
})
