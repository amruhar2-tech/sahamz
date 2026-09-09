import { describe, expect, it } from 'vitest'
import { computeIndicators, computeOutcomes } from './indicators/compute.js'
import { computeFeatures, FEATURE_KEYS, type FeatureRow, type PercentileRanker } from './features.js'
import { toFeatureVector } from './similarity.js'
import { analyseQuery, type EvidenceCandidate, type QueryAnalysis } from './analysis.js'
import { publishAnalysis } from './evidence.js'
import { canonicalAnalysis, predictionRows, walkForwardSchedule, type PredictionRow } from './walkforward.js'
import type { BaseRates } from './edge.js'
import type { AdjustedBar } from './types.js'

/**
 * BACK-002 — the four leakage tests of docs/METHODOLOGY.md §9, applied to what the
 * WALK-FORWARD HARNESS actually produces.
 *
 *   1. TRUNCATION.   Rebuild everything for date t from a dataset that ends at t. The
 *                    prediction must be bit-identical to the full dataset's.
 *   2. SHUFFLE.      Destroy every bar after t. Nothing about t may change.
 *   3. ANALOGUE DATES. No analogue `d` in any stored prediction has `d + H >= t`.
 *   4. SOURCE BARS.  Every feature's contributing bar index is `<= t`.
 *
 * WHY THIS IS NOT `leakage.test.ts` AGAIN. `HIST-006` asks the same questions of a
 * hand-written pipeline that ends at `episodeStatistics`, and it predates `BACK-001`.
 * This file asks them of the chain the harness runs and STORES:
 *
 *     bars -> indicators -> features -> candidates
 *          -> analyseQuery -> publishAnalysis -> predictionRows
 *
 * — the real outcome flags rather than a stand-in for them, the real evidence gate, the
 * real `analogue_dates`, at the real protocol constants (`bar 1000`, `step 5`, the 0.80
 * similarity floor, bar 500). Everything after `findAnalogues` is new since `HIST-006`
 * and none of it was under a leakage test until now. `runBacktest` itself is this plus
 * SQL, and the SQL is guarded separately in `packages/jobs/src/backtest.test.ts`, which
 * pins that it contains no candidate filter to leak through.
 *
 * TEST 4 IS MEASURED, NOT INFERRED. Truncation removes the whole future at once, so it
 * tells you *that* something reached forward, never *how far*. Test 4 perturbs bars one
 * at a time and reports the largest bar ordinal that changes the feature vector at `t`.
 * That is the doc's sentence — "every feature's contributing bar index is <= t" —
 * checked as the measurement it is written as.
 *
 * AND EVERY ONE OF THEM IS SHOWN TO FAIL. A leakage test that has never been red is
 * decoration (`G2`, `HIST-006`). The block at the bottom drives each test with a
 * deliberately broken pipeline; separately, five leaks were planted in the SHIPPED
 * source and the failure counts recorded under `BACK-002` in `TASKS.md`.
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
/** Long enough that the real constants — start bar 1000, step 5, floor 0.80 — bite. */
const BARS = walk(3200)

/**
 * A fixture base rate, and only that. `publishAnalysis` requires one (`ADR-012`) and
 * edge is `p̂ − base_rate`, a shift by a constant — so a constant here cannot mask or
 * manufacture a leak, and nothing computed from it is reported anywhere.
 */
const BASE: BaseRates = {
  touchUp5: 0.41, touchUp10: 0.22, touchDn5: 0.38, touchDn10: 0.19,
  endUp0: 0.57, endUp5: 0.31, endUp10: 0.17, endDn5: 0.24, endDn10: 0.11, n: 6418,
}

interface Prediction {
  /** The base-rate-free canonical form: analogue dates, n, n_eff, every p̂ and interval. */
  readonly canonical: string
  /** What would be written to `predictions`. Empty below the evidence gate. */
  readonly rows: readonly PredictionRow[]
  readonly analysis: QueryAnalysis
}

interface Options {
  /** Swapped for a leaky one in the "can fail" block. Production has no such caller. */
  readonly rank?: PercentileRanker
  /**
   * Rewrites every candidate's stored window-close date to its own date, which is what
   * a pool built under the leaky `d < q` rule looks like by the time it reaches the
   * core. `analyseQuery` takes no filter parameter, so this is how the leak is injected.
   */
  readonly leakyEndDates?: boolean
}

/**
 * The harness, minus SQL: the same core functions `runBacktest` calls, over `bars`.
 *
 * `bars` is whatever the caller hands over — the full series, a truncated one, or one
 * whose future has been vandalised. That is the entire experimental design: the only
 * thing that varies between runs is what exists after `t`.
 */
function harness(
  bars: readonly AdjustedBar[], dates: readonly string[], options: Options = {},
): Map<string, Prediction> {
  const indicators = computeIndicators(bars)
  const features = computeFeatures(bars, indicators, options.rank ? { rank: options.rank } : {})
  const outcomes = new Map(computeOutcomes(bars, HORIZON).map((o) => [o.date, o]))

  const candidates: EvidenceCandidate[] = features
    .filter((f) => outcomes.has(f.date))
    .map((f) => {
      const outcome = outcomes.get(f.date)!
      return {
        date: f.date,
        endDate: options.leakyEndDates ? f.date : outcome.endDate,
        barIndex: f.barIndex,
        features: toFeatureVector(f),
        outcome,
      }
    })

  const vectors = new Map(features.map((f) => [f.date, toFeatureVector(f)]))
  const wanted = new Set(dates)
  const out = new Map<string, Prediction>()
  for (const entry of schedule(features)) {
    if (!wanted.has(entry.date)) continue
    const analysis = analyseQuery(vectors.get(entry.date)!, candidates, entry.date, HORIZON)
    out.set(entry.date, {
      canonical: canonicalAnalysis('FIXTURE', analysis),
      rows: predictionRows(analysis, publishAnalysis(analysis.frequencies, BASE)),
      analysis,
    })
  }
  return out
}

/** The real protocol grid — bar 1000, step 5. No relaxed constants anywhere here. */
const schedule = (features: readonly FeatureRow[]) =>
  walkForwardSchedule(features.map((f) => ({ date: f.date, barIndex: f.barIndex })))

const FULL_FEATURES = computeFeatures(BARS, computeIndicators(BARS))
const SCHEDULE = schedule(FULL_FEATURES)

/**
 * The whole walk over the full dataset, computed once and shared: 441 prediction dates
 * on the real grid. Test 3 scans all of it, and the probes below are drawn from it.
 */
const WALK = harness(BARS, SCHEDULE.map((e) => e.date))

/**
 * Five probes spread across the walk, all with `n_eff >= 10` so a real claim is at
 * stake. A probe that publishes nothing would pass every test below vacuously.
 */
const PROBES = (() => {
  const published = SCHEDULE.filter((e) => WALK.get(e.date)!.rows.length > 0)
  return [0.05, 0.3, 0.5, 0.7, 0.95].map((f) =>
    published[Math.round(f * (published.length - 1))]!)
})()

const barIndexOf = new Map(BARS.map((b, i) => [b.date, i + 1]))

describe('the probes are worth probing', () => {
  it('all publish, and n is far larger than n_eff on every one', () => {
    expect(PROBES).toHaveLength(5)
    for (const probe of PROBES) {
      const { analysis, rows } = WALK.get(probe.date)!
      expect(rows, probe.date).toHaveLength(9)
      expect(analysis.frequencies.nEff).toBeGreaterThanOrEqual(10)
      // A fixture where n === n_eff cannot test anything that distinguishes them.
      expect(analysis.search.n).toBeGreaterThan(analysis.frequencies.nEff * 3)
    }
  })

  it('sits on the real protocol grid, not a relaxed one', () => {
    for (const probe of PROBES) {
      expect(probe.barIndex).toBeGreaterThanOrEqual(1000)
      expect((probe.barIndex - 1000) % 5).toBe(0)
    }
  })
})

describe('test 1 — truncation (METHODOLOGY.md §9)', () => {
  it('the prediction at t is bit-identical when the dataset ends at t', () => {
    for (const probe of PROBES) {
      const t = barIndexOf.get(probe.date)! - 1
      const full = WALK.get(probe.date)!
      const truncated = harness(BARS.slice(0, t + 1), [probe.date]).get(probe.date)!
      expect(truncated.canonical, `truncated at ${probe.date}`).toBe(full.canonical)
    }
  })

  it('and so is every row that would be stored, field for field', () => {
    for (const probe of PROBES) {
      const t = barIndexOf.get(probe.date)! - 1
      const full = WALK.get(probe.date)!
      const truncated = harness(BARS.slice(0, t + 1), [probe.date]).get(probe.date)!
      expect(truncated.rows).toEqual(full.rows)
      expect(full.rows.length).toBeGreaterThan(0)
    }
  })

  it('including the analogue dates themselves, not merely their count', () => {
    // A count can match by coincidence. The identity of every analogue cannot.
    for (const probe of PROBES) {
      const t = barIndexOf.get(probe.date)! - 1
      const full = WALK.get(probe.date)!
      const truncated = harness(BARS.slice(0, t + 1), [probe.date]).get(probe.date)!
      expect(truncated.rows[0]!.analogueDates).toEqual(full.rows[0]!.analogueDates)
      expect(full.rows[0]!.analogueDates.length).toBeGreaterThan(30)
    }
  })
})

describe('test 2 — the future may be destroyed and nothing about t moves', () => {
  /** Every way of vandalising what comes after t, applied to the same series. */
  const destructions = {
    /** The doc's own wording: "shuffle all bars after t". Seeded, so runs compare. */
    shuffle: (bars: readonly AdjustedBar[], t: number): AdjustedBar[] => {
      const tail = bars.slice(t + 1)
      let state = 987654321
      for (let i = tail.length - 1; i > 0; i--) {
        state = (state * 1103515245 + 12345) % 2147483648
        const j = state % (i + 1)
        ;[tail[i], tail[j]] = [tail[j]!, tail[i]!]
      }
      // Dates stay in place — only the bars behind them move, which is the point.
      return [...bars.slice(0, t + 1), ...tail.map((b, i) => ({ ...b, date: bars[t + 1 + i]!.date }))]
    },
    scale: (bars: readonly AdjustedBar[], t: number): AdjustedBar[] => bars.map((b, i) => i <= t ? b
      : { ...b, saClose: b.saClose * 5, saHigh: b.saHigh * 5, saLow: b.saLow * 5, taClose: b.taClose * 5 }),
    flatten: (bars: readonly AdjustedBar[], t: number): AdjustedBar[] => bars.map((b, i) => i <= t ? b
      : { ...b, saClose: 1, saHigh: 1, saLow: 1, taClose: 1, saVolume: 1 }),
  }

  for (const [name, destroy] of Object.entries(destructions)) {
    it(`is bit-identical when the future is ${name}d`, () => {
      for (const probe of PROBES) {
        const t = barIndexOf.get(probe.date)! - 1
        const full = WALK.get(probe.date)!
        const damaged = harness(destroy(BARS, t), [probe.date]).get(probe.date)!
        expect(damaged.canonical, `${name} at ${probe.date}`).toBe(full.canonical)
        expect(damaged.rows).toEqual(full.rows)
      }
    })
  }

  it('the destructions really do destroy something — they are not no-ops', () => {
    const t = barIndexOf.get(PROBES[2]!.date)! - 1
    for (const [name, destroy] of Object.entries(destructions)) {
      expect(destroy(BARS, t).slice(t + 1), name).not.toEqual(BARS.slice(t + 1))
      // and they leave the past exactly alone, or the test would prove nothing
      expect(destroy(BARS, t).slice(0, t + 1), name).toEqual(BARS.slice(0, t + 1))
    }
  })
})

describe('test 3 — no analogue in a stored prediction knows the future', () => {
  const walked = WALK

  it('scans a walk that actually stored something', () => {
    const stored = [...walked.values()].reduce((n, p) => n + p.rows.length, 0)
    expect(walked.size).toBe(SCHEDULE.length)
    expect(stored).toBeGreaterThan(1000)
  })

  it('no analogue date d in any stored prediction satisfies d + H >= t', () => {
    const trueEnd = new Map(computeOutcomes(BARS, HORIZON).map((o) => [o.date, o.endDate]))
    const offenders: string[] = []
    for (const [date, prediction] of walked) {
      for (const row of prediction.rows) {
        for (const analogue of row.analogueDates) {
          // Measured against the horizon's own stored close date, re-derived here from
          // the full dataset rather than taken from the prediction — a leak that also
          // corrupted the stored `endDate` would otherwise agree with itself.
          if (!(trueEnd.get(analogue)! < date)) offenders.push(`${date} <- ${analogue}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('and says the same thing in trading bars, which is the unit the rule is written in', () => {
    // Collected and asserted once. The same statement as above in the units
    // METHODOLOGY.md §5.2 uses, so a date-arithmetic mistake cannot satisfy both.
    const offenders: string[] = []
    for (const [date, prediction] of walked) {
      const t = barIndexOf.get(date)!
      for (const analogue of prediction.rows[0]?.analogueDates ?? []) {
        if (t - barIndexOf.get(analogue)! <= HORIZON) offenders.push(`${date} <- ${analogue}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('every stored analogue is a real date of this stock, in the search’s own order', () => {
    const mismatched: string[] = []
    for (const [date, prediction] of walked) {
      const expected = prediction.analysis.search.analogues.map((a) => a.date)
      for (const row of prediction.rows) {
        // The nine rows of one prediction share ONE array — they are one prediction, and
        // nine copies could drift. Identity first, then the contents once.
        if (row.analogueDates !== prediction.rows[0]!.analogueDates) mismatched.push(`${date} split`)
        if (row.analogueDates.length !== row.sampleSize) mismatched.push(`${date} cardinality`)
      }
      const stored = prediction.rows[0]?.analogueDates
      if (stored && stored.join() !== expected.join()) mismatched.push(`${date} order`)
    }
    expect(mismatched).toEqual([])
  })
})

describe('test 4 — every feature’s contributing bar index is <= t', () => {
  /**
   * Truncation says "the future did not change the answer". This says something the
   * truncation test structurally cannot: WHICH bars changed it. Each bar is perturbed
   * on its own and the feature vector at `t` is recomputed, so the largest contributing
   * ordinal is measured rather than inferred.
   *
   * A shorter series here, and only bars near and after `t` — the cost is one full
   * feature recomputation per perturbed bar, and a leak reaching past `t` reaches the
   * bars just past it first.
   */
  const SERIES = walk(1600, 4242)
  const T = 1499                    // 0-based; bar ordinal 1500, which is on the grid
  const QUERY = SERIES[T]!.date

  const featuresAt = (bars: readonly AdjustedBar[]): FeatureRow | undefined =>
    computeFeatures(bars, computeIndicators(bars)).find((f) => f.date === QUERY)

  const perturb = (index: number): AdjustedBar[] =>
    SERIES.map((b, i) => i !== index ? b
      : { ...b, saClose: b.saClose * 1.5, saHigh: b.saHigh * 1.6, saLow: b.saLow * 1.4,
          taClose: b.taClose * 1.5, saVolume: b.saVolume * 3 })

  const baseline = featuresAt(SERIES)!
  const changes = (row: FeatureRow | undefined): boolean =>
    row === undefined || FEATURE_KEYS.some((k) => row[k] !== baseline[k])

  /** Bar ordinals (1-based) whose perturbation moves the feature vector at t. */
  const contributing = (() => {
    const found: number[] = []
    for (let i = T - 60; i < SERIES.length; i++) {
      if (changes(featuresAt(perturb(i)))) found.push(i + 1)
    }
    return found
  })()

  it('the query date is on the real grid and has a feature vector', () => {
    expect((T + 1 - 1000) % 5).toBe(0)
    expect(baseline.barIndex).toBe(T + 1)
  })

  it('no bar after t contributes to the feature vector at t', () => {
    expect(contributing.filter((barIndex) => barIndex > T + 1)).toEqual([])
  })

  it('the maximum contributing bar ordinal is exactly t', () => {
    // Not merely "<= t": the bar AT t must contribute, or the probe is measuring
    // nothing and the assertion above would hold for a function of no bars at all.
    expect(Math.max(...contributing)).toBe(T + 1)
  })

  it('the probe is sharp — most of the recent past contributes, so a change is detectable', () => {
    expect(contributing.length).toBeGreaterThan(50)
  })

  it('and the far future is covered too: perturbing every bar after t at once changes nothing', () => {
    const vandalised = SERIES.map((b, i) => i <= T ? b
      : { ...b, saClose: b.saClose * 9, saHigh: b.saHigh * 9, saLow: b.saLow * 9, taClose: b.taClose * 9 })
    expect(featuresAt(vandalised)).toEqual(baseline)
  })
})

describe('all four tests can fail — proved, not assumed (G2 standard)', () => {
  /**
   * Ranks against the ENTIRE series, future included. Output stays inside [0,1], so the
   * database CHECK passes and nothing downstream notices.
   *
   * Written as a sorted array plus a binary search rather than the obvious O(n²) filter,
   * for speed only — it computes the identical numbers. The leak is that the pool is the
   * whole series; it is not that the implementation is slow.
   */
  const leakyRank: PercentileRanker = (values) => {
    const pool = values.filter((x): x is number => x != null && Number.isFinite(x))
      .sort((a, b) => a - b)
    const countAtMost = (v: number): number => {
      let low = 0, high = pool.length
      while (low < high) {
        const mid = (low + high) >> 1
        if (pool[mid]! <= v) low = mid + 1; else high = mid
      }
      return low
    }
    return values.map((v) =>
      v == null || !Number.isFinite(v) ? null : countAtMost(v) / pool.length)
  }

  it('test 1 fails at EVERY probe against a full-history ranker', () => {
    const broken = PROBES.filter((probe) => {
      const t = barIndexOf.get(probe.date)! - 1
      const full = harness(BARS, [probe.date], { rank: leakyRank }).get(probe.date)!
      const truncated = harness(BARS.slice(0, t + 1), [probe.date], { rank: leakyRank }).get(probe.date)!
      return truncated.canonical !== full.canonical
    })
    expect(broken).toEqual(PROBES)
  })

  it('test 1 fails on the STORED ROWS too, not only on the canonical form', () => {
    const probe = PROBES[2]!
    const t = barIndexOf.get(probe.date)! - 1
    const full = harness(BARS, [probe.date], { rank: leakyRank }).get(probe.date)!
    const truncated = harness(BARS.slice(0, t + 1), [probe.date], { rank: leakyRank }).get(probe.date)!
    expect(truncated.rows).not.toEqual(full.rows)
  })

  it('test 2 fails against a full-history ranker — the shuffle is visible to it', () => {
    const probe = PROBES[2]!
    const t = barIndexOf.get(probe.date)! - 1
    const shuffledTail = [...BARS.slice(0, t + 1), ...BARS.slice(t + 1).reverse()
      .map((b, i) => ({ ...b, date: BARS[t + 1 + i]!.date }))]
    expect(harness(shuffledTail, [probe.date], { rank: leakyRank }).get(probe.date)!.canonical)
      .not.toBe(harness(BARS, [probe.date], { rank: leakyRank }).get(probe.date)!.canonical)
  })

  it('test 3 fails against a pool built under the leaky `d < q` rule', () => {
    const trueEnd = new Map(computeOutcomes(BARS, HORIZON).map((o) => [o.date, o.endDate]))
    const dates = PROBES.map((p) => p.date)
    const leaked = harness(BARS, dates, { leakyEndDates: true })
    let admitted = 0
    for (const [date, prediction] of leaked) {
      for (const analogue of prediction.rows[0]?.analogueDates ?? []) {
        if (!(trueEnd.get(analogue)! < date)) admitted++
      }
    }
    // Substantial, not a single boundary case — and every one of them is a day whose
    // outcome window was still open on the date being predicted.
    expect(admitted).toBeGreaterThan(50)

    for (const date of dates) {
      const prediction = WALK.get(date)!
      for (const analogue of prediction.rows[0]?.analogueDates ?? []) {
        expect(trueEnd.get(analogue)! < date).toBe(true)
      }
    }
  })

  it('test 4 fails against a full-history ranker — and names a bar after t', () => {
    const SERIES = walk(1600, 4242)
    const T = 1499
    const QUERY = SERIES[T]!.date
    const featuresAt = (bars: readonly AdjustedBar[]): FeatureRow | undefined =>
      computeFeatures(bars, computeIndicators(bars), { rank: leakyRank }).find((f) => f.date === QUERY)
    const baseline = featuresAt(SERIES)!

    const future: number[] = []
    for (let i = T + 1; i < SERIES.length; i += 7) {
      const perturbed = SERIES.map((b, j) => j !== i ? b
        : { ...b, saClose: b.saClose * 1.5, saHigh: b.saHigh * 1.6, saLow: b.saLow * 1.4,
            taClose: b.taClose * 1.5, saVolume: b.saVolume * 3 })
      const row = featuresAt(perturbed)!
      if (FEATURE_KEYS.some((k) => row[k] !== baseline[k])) future.push(i + 1)
    }
    expect(future.length).toBeGreaterThan(0)
    expect(Math.min(...future)).toBeGreaterThan(T + 1)
  })

  it('the leaks stay invisible to everything else — that is why these tests exist', () => {
    // Every leaked feature is still inside [0,1], so the database CHECK passes; the
    // gate still fires; the payload still has a probability, an interval and an edge.
    const probe = PROBES[2]!
    const leaked = harness(BARS, [probe.date], { rank: leakyRank }).get(probe.date)!
    expect(leaked.rows).toHaveLength(9)
    for (const row of leaked.rows) {
      expect(row.probability).toBeGreaterThanOrEqual(0)
      expect(row.probability).toBeLessThanOrEqual(1)
      expect(row.ciLow).toBeLessThanOrEqual(row.probability)
      expect(row.probability).toBeLessThanOrEqual(row.ciHigh)
      expect(row.analogueDates).toHaveLength(row.sampleSize)
    }
  })
})
