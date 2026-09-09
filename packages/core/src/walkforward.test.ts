import { describe, expect, it } from 'vitest'
import {
  BACKTEST_START_BAR, BACKTEST_STEP_BARS, MODEL_VERSION,
  canonicalAnalysis, predictionRows, walkForwardSchedule, type ScheduleEntry,
} from './walkforward.js'
import { analyseQuery, type EvidenceCandidate, type QueryAnalysis } from './analysis.js'
import { publishAnalysis } from './evidence.js'
import { FEATURE_KEYS, type FeatureKey } from './features.js'
import type { FeatureVector } from './similarity.js'
import { computeOutcomes } from './indicators/compute.js'
import type { BaseRates } from './edge.js'
import type { AdjustedBar } from './types.js'

/**
 * BACK-001: the schedule of METHODOLOGY.md §9, the row a prediction becomes, and the
 * canonical form the reproducibility digest is taken over.
 *
 * Every fixture here is clustered — runs of consecutive matching days — so `n` and
 * `n_eff` never coincide and a test cannot pass by confusing them.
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
const vector = (v: number): FeatureVector =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, v])) as Record<FeatureKey, number>
const MATCH = vector(0.5)
const MISS = vector(0.95)

/** `runs` runs of `daysPerRun` consecutive bars, 200 bars apart. n = runs × days, n_eff = runs. */
const clustered = (runs: number, daysPerRun: number, first = 600): number[] =>
  Array.from({ length: runs }, (_, r) =>
    Array.from({ length: daysPerRun }, (_, d) => first + r * 200 + d)).flat()

function candidates(horizon: number, matching: readonly number[]): EvidenceCandidate[] {
  const match = new Set(matching)
  const byDate = new Map(BARS.map((b, i) => [b.date, i + 1]))
  return computeOutcomes(BARS, horizon).map((row) => {
    const barIndex = byDate.get(row.date)!
    return {
      date: row.date, endDate: row.endDate, barIndex,
      features: match.has(barIndex) ? MATCH : MISS,
      outcome: row,
    }
  })
}

const QUERY_DATE = BARS[2900]!.date
const analysisOf = (runs: number, daysPerRun: number, horizon = 30): QueryAnalysis =>
  analyseQuery(MATCH, candidates(horizon, clustered(runs, daysPerRun)), QUERY_DATE, horizon)

/** Distinct per flag, so a row reading the wrong base rate is visible in the value. */
const BASE: BaseRates = {
  touchUp5: 0.41, touchUp10: 0.22, touchDn5: 0.38, touchDn10: 0.19,
  endUp0: 0.57, endUp5: 0.31, endUp10: 0.17, endDn5: 0.24, endDn10: 0.11, n: 6418,
}

const entries = (...barIndices: number[]): ScheduleEntry[] =>
  barIndices.map((barIndex) => ({ date: `b${String(barIndex - 1).padStart(5, '0')}`, barIndex }))

describe('the protocol constants are the document (METHODOLOGY.md §9, §12)', () => {
  it('starts at bar 1000 and steps 5 trading bars', () => {
    expect(BACKTEST_START_BAR).toBe(1000)
    expect(BACKTEST_STEP_BARS).toBe(5)
  })

  it('records the model version METHODOLOGY.md names', () => {
    expect(MODEL_VERSION).toBe('model-v1')
  })
})

describe('walkForwardSchedule', () => {
  it('starts at bar 1000 and takes every fifth bar after it', () => {
    const schedule = walkForwardSchedule(entries(...Array.from({ length: 40 }, (_, i) => 990 + i)))
    expect(schedule.map((e) => e.barIndex)).toEqual([1000, 1005, 1010, 1015, 1020, 1025])
  })

  it('excludes everything before the start bar, including bar 999', () => {
    const schedule = walkForwardSchedule(entries(500, 995, 999, 1000))
    expect(schedule.map((e) => e.barIndex)).toEqual([1000])
  })

  it('steps in BAR ORDINALS, not in positions within the eligible array', () => {
    // 1001–1004 are missing. On array positions the grid would shift and pick 1005's
    // neighbour; on bar ordinals it lands on 1005 exactly, which is the doc's rule.
    const schedule = walkForwardSchedule(entries(1000, 1005, 1006, 1007, 1010, 1011))
    expect(schedule.map((e) => e.barIndex)).toEqual([1000, 1005, 1010])
  })

  it('leaves the grid unshifted when a grid point has no eligible date', () => {
    const schedule = walkForwardSchedule(entries(1000, 1006, 1010))
    expect(schedule.map((e) => e.barIndex)).toEqual([1000, 1010])
  })

  it('returns ascending order whatever order it was given', () => {
    const schedule = walkForwardSchedule(entries(1015, 1000, 1010, 1005))
    expect(schedule.map((e) => e.barIndex)).toEqual([1000, 1005, 1010, 1015])
  })

  it('honours an explicit start and step, which a run records in its config', () => {
    const schedule = walkForwardSchedule(
      entries(...Array.from({ length: 12 }, (_, i) => 100 + i)), { startBar: 103, step: 3 })
    expect(schedule.map((e) => e.barIndex)).toEqual([103, 106, 109])
  })

  it('refuses a pool carrying two stocks, where one walk would interleave two histories', () => {
    expect(() => walkForwardSchedule([
      { date: 'b01000', barIndex: 1000 }, { date: 'x01000', barIndex: 1000 },
    ])).toThrow(/duplicate bar index 1000/)
  })

  it.each([
    ['step 0', { step: 0 }], ['negative step', { step: -5 }], ['fractional step', { step: 2.5 }],
    ['start bar 0', { startBar: 0 }], ['fractional start', { startBar: 1000.5 }],
  ])('refuses %s rather than producing a strange grid', (_label, config) => {
    expect(() => walkForwardSchedule(entries(1000, 1005), config)).toThrow()
  })

  it('is empty when no date reaches the start bar', () => {
    expect(walkForwardSchedule(entries(500, 700, 999))).toEqual([])
  })
})

describe('predictionRows — what a prediction becomes (DATA_MODEL.md §5)', () => {
  const analysis = analysisOf(14, 9)
  const rows = predictionRows(analysis, publishAnalysis(analysis.frequencies, BASE))

  it('is nine rows: four touch targets and five ending targets', () => {
    expect(analysis.frequencies.nEff).toBe(12)
    expect(rows).toHaveLength(9)
    expect(rows.filter((r) => r.metric === 'touch')).toHaveLength(4)
    expect(rows.filter((r) => r.metric === 'end_above')).toHaveLength(5)
  })

  it('stores the analogue dates the search returned, in its order', () => {
    for (const row of rows) {
      expect(row.analogueDates).toEqual(analysis.search.analogues.map((a) => a.date))
    }
  })

  it('satisfies the database check that the audit trail matches n', () => {
    for (const row of rows) {
      expect(row.analogueDates).toHaveLength(row.sampleSize)
      expect(row.sampleSize).toBe(108)
    }
  })

  it('stores n_eff separately from n, and every interval was computed on n_eff', () => {
    for (const row of rows) {
      expect(row.effectiveSampleSize).toBe(12)
      expect(row.effectiveSampleSize).toBeLessThan(row.sampleSize)
      expect(row.ciLow).toBeLessThanOrEqual(row.probability)
      expect(row.probability).toBeLessThanOrEqual(row.ciHigh)
    }
  })

  it('gives each cell its own base rate and edge, keyed by its own flag', () => {
    const touchUp5 = rows.find((r) => r.metric === 'touch' && r.target === 0.05)!
    const endUp5 = rows.find((r) => r.metric === 'end_above' && r.target === 0.05)!
    expect(touchUp5.baseRate).toBe(BASE.touchUp5)
    expect(endUp5.baseRate).toBe(BASE.endUp5)
    for (const row of rows) {
      expect(row.edge).toBeCloseTo(row.probability - row.baseRate, 15)
    }
  })

  it('carries the direction score at H=30 and nothing at the other horizons', () => {
    for (const row of rows) expect(row.directionScore).not.toBeNull()
    const h7 = analysisOf(14, 9, 7)
    for (const row of predictionRows(h7, publishAnalysis(h7.frequencies, BASE))) {
      expect(row.directionScore).toBeNull()
    }
  })

  it('stores nothing at all below the evidence gate (METHODOLOGY.md §7)', () => {
    const thin = analysisOf(4, 9)
    expect(thin.frequencies.nEff).toBe(4)
    const published = publishAnalysis(thin.frequencies, BASE)
    expect(published.evidence).toBe('INSUFFICIENT')
    expect(predictionRows(thin, published)).toEqual([])
  })

  it('stores rows at exactly n_eff = 10, the first publishable value', () => {
    const edgeOfGate = analysisOf(10, 9)
    expect(edgeOfGate.frequencies.nEff).toBe(10)
    expect(predictionRows(edgeOfGate, publishAnalysis(edgeOfGate.frequencies, BASE))).toHaveLength(9)
  })

  it('refuses a payload that does not belong to the analysis', () => {
    const other = analysisOf(14, 9, 7)
    expect(() => predictionRows(analysis, publishAnalysis(other.frequencies, BASE)))
      .toThrow(/H=30 but the payload is H=7/)
    // 11 runs instead of 14: the last two of the 14 are rejected by condition 4 anyway,
    // so they are not a different prediction — 11 is.
    expect(() => predictionRows(analysis, publishAnalysis(analysisOf(11, 9).frequencies, BASE)))
      .toThrow(/but the search returned/)
  })
})

describe('canonicalAnalysis — the reproducibility digest input (METHODOLOGY.md §9)', () => {
  const analysis = analysisOf(14, 9)

  it('is byte-identical for a repeated computation', () => {
    expect(canonicalAnalysis('NVDA', analysisOf(14, 9))).toBe(canonicalAnalysis('NVDA', analysis))
  })

  it('names the ticker, the date, the horizon, n and n_eff on its first line', () => {
    const [header] = canonicalAnalysis('NVDA', analysis).split('\n')
    expect(header!.split('\t')).toEqual(['Q', 'NVDA', QUERY_DATE, '30', '108', '12', '1'])
  })

  it('lists every analogue date — the audit trail is part of the prediction', () => {
    const dates = canonicalAnalysis('NVDA', analysis).split('\n')[1]!.split('\t').slice(1)
    expect(dates).toEqual(analysis.search.analogues.map((a) => a.date))
  })

  it('changes when n_eff changes at identical n', () => {
    // Same 36 matching days; at H=7 the 10-bar gaps split them into 36 episodes.
    const days = Array.from({ length: 12 }, (_, r) => [0, 10, 20].map((d) => 600 + r * 200 + d)).flat()
    const long = analyseQuery(MATCH, candidates(30, days), QUERY_DATE, 30)
    const short = analyseQuery(MATCH, candidates(7, days), QUERY_DATE, 7)
    expect(long.search.n).toBe(short.search.n)
    expect(canonicalAnalysis('NVDA', long)).not.toBe(canonicalAnalysis('NVDA', short))
  })

  it('changes when any cell moves', () => {
    expect(canonicalAnalysis('NVDA', analysisOf(11, 9))).not.toBe(canonicalAnalysis('NVDA', analysis))
    expect(canonicalAnalysis('AMD', analysis)).not.toBe(canonicalAnalysis('NVDA', analysis))
  })

  it('does NOT change when the caller pre-filters the pool for speed', () => {
    // A caller may hand the search a subset, as long as the subset still contains
    // everything conditions 2 and 4 admit. The predictions are then identical, and a
    // digest that moved would report an optimisation as an unreproducible run.
    const all = candidates(30, clustered(14, 9))
    const prefiltered = all.filter((c) => c.barIndex < 2901)
    const a = analyseQuery(MATCH, all, QUERY_DATE, 30)
    const b = analyseQuery(MATCH, prefiltered, QUERY_DATE, 30)
    expect(a.search.rejectedNotClosed).not.toBe(b.search.rejectedNotClosed)
    expect(canonicalAnalysis('NVDA', b)).toBe(canonicalAnalysis('NVDA', a))
  })

  it('writes a missing number as a name, never as an empty field', () => {
    const empty = analyseQuery(MATCH, candidates(30, []), QUERY_DATE, 30)
    const canonical = canonicalAnalysis('NVDA', empty)
    expect(canonical.split('\n')[0]).toBe(['Q', 'NVDA', QUERY_DATE, '30', '0', '0', 'null'].join('\t'))
    expect(canonical).toContain('null')
    expect(canonical).not.toContain('\t\t')
  })

  it('does not carry the base rate — that is an input to the run, not an output', () => {
    expect(canonicalAnalysis('NVDA', analysis)).not.toContain('0.41')
  })
})
