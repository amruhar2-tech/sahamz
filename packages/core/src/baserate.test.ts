import { describe, expect, it } from 'vitest'
import { pointInTimeBaseRates, publishableBaseRates } from './baserate.js'
import { episodeStatistics } from './episodes.js'
import { EVIDENCE_PUBLISH_MIN } from './evidence.js'
import { analyseQuery, type EvidenceCandidate } from './analysis.js'
import { eligibleCandidates, SEARCH_MIN_BAR_INDEX, type FeatureVector } from './similarity.js'
import { FEATURE_KEYS, type FeatureKey } from './features.js'
import { edgeOf } from './edge.js'
import { wilsonInterval } from './wilson.js'
import { computeOutcomes, type OutcomeRow } from './indicators/compute.js'
import type { AdjustedBar } from './types.js'

/**
 * BACK-004 — the base rate a walk-forward run measures edge against.
 *
 * Two things have to be true and each has a failure that looks like a discovery:
 *
 *   1. IT USES ONLY DATA <= t. The `base_rates` view averages over all history, so at a
 *      prediction date it already knows the future. Edge computed against it moves in an
 *      unpredictable direction, which is worse than a flattering one — no sign test
 *      catches it.
 *   2. IT IS THE SAME POPULATION THE ANALOGUES CAME FROM. `METHODOLOGY.md §10` says
 *      "over the same eligible history". If the base rate spans a wider history than the
 *      candidate pool, part of `p̂ − base_rate` is a difference of population rather than
 *      of conditioning — and that part would be reported as edge.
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

const HORIZON = 30
const BARS = walk(3000, 20260909)
const ROWS = computeOutcomes(BARS, HORIZON)
const BAR_INDEX = new Map(BARS.map((b, i) => [b.date, i + 1]))

const vector = (v: number): FeatureVector =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, v])) as Record<FeatureKey, number>
const MATCH = vector(0.5)
const MISS = vector(0.95)

/** The whole eligible history as candidates; `matching` carry the query's own vector. */
function pool(matching: readonly number[] = []): EvidenceCandidate[] {
  const match = new Set(matching)
  return ROWS.map((row): EvidenceCandidate => {
    const barIndex = BAR_INDEX.get(row.date)!
    return {
      date: row.date, endDate: row.endDate, barIndex,
      features: match.has(barIndex) ? MATCH : MISS,
      outcome: row,
    }
  })
}

const clustered = (runs: number, daysPerRun: number, first = 600): number[] =>
  Array.from({ length: runs }, (_, r) =>
    Array.from({ length: daysPerRun }, (_, d) => first + r * 200 + d)).flat()

const QUERY_DATE = BARS[2900]!.date
const POOL = pool()

/** The obviously-correct transcription: average the flag over the eligible set. */
const byHand = (flag: keyof OutcomeRow & string, queryDate: string, minBarIndex?: number): number => {
  const kept = POOL.filter((c) =>
    c.barIndex >= (minBarIndex ?? SEARCH_MIN_BAR_INDEX) && c.endDate < queryDate)
  return kept.filter((c) => c.outcome[flag as keyof typeof c.outcome]).length / kept.length
}

describe('it is measured over the eligible pool, and nothing wider', () => {
  const rates = pointInTimeBaseRates(POOL, QUERY_DATE)

  it('agrees with a direct average over the same filtered set, flag by flag', () => {
    expect(rates.touchUp5).toBe(byHand('touchUp5', QUERY_DATE))
    expect(rates.touchUp10).toBe(byHand('touchUp10', QUERY_DATE))
    expect(rates.touchDn5).toBe(byHand('touchDn5', QUERY_DATE))
    expect(rates.touchDn10).toBe(byHand('touchDn10', QUERY_DATE))
    expect(rates.endUp0).toBe(byHand('endUp0', QUERY_DATE))
    expect(rates.endUp5).toBe(byHand('endUp5', QUERY_DATE))
    expect(rates.endUp10).toBe(byHand('endUp10', QUERY_DATE))
    expect(rates.endDn5).toBe(byHand('endDn5', QUERY_DATE))
    expect(rates.endDn10).toBe(byHand('endDn10', QUERY_DATE))
  })

  it('reads a distinct value per flag — a transposed column would show', () => {
    const values = [rates.touchUp5, rates.touchUp10, rates.touchDn5, rates.touchDn10,
      rates.endUp0, rates.endUp5, rates.endUp10, rates.endDn5, rates.endDn10]
    expect(new Set(values).size).toBe(values.length)
    // Touch dominates its own ending flag at every shared target, as it must: a day that
    // closed beyond the target traded there. A swapped pair would invert one of these.
    expect(rates.touchUp5).toBeGreaterThan(rates.endUp5)
    expect(rates.touchUp10).toBeGreaterThan(rates.endUp10)
    expect(rates.touchDn5).toBeGreaterThan(rates.endDn5)
    expect(rates.touchDn10).toBeGreaterThan(rates.endDn10)
  })

  it('counts exactly the eligible candidates, and says so in n', () => {
    expect(rates.n).toBe(eligibleCandidates(POOL, QUERY_DATE).eligible.length)
    expect(rates.n).toBeGreaterThan(2000)
  })

  it('produces rates edgeOf will accept — the range check is not a formality', () => {
    const ci = wilsonInterval(0.6, 20)
    for (const value of Object.values(rates)) {
      if (value === rates.n) continue
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
    expect(() => edgeOf(0.6, ci, rates.touchUp5)).not.toThrow()
  })
})

describe('it uses only data <= t (METHODOLOGY.md §9, DATA_MODEL.md §8)', () => {
  it('ignores every candidate whose outcome window had not closed', () => {
    // The candidates condition 4 rejects are given the OPPOSITE of every flag. If any of
    // them reached the average, the numbers move; they do not.
    const inverted = POOL.map((c) => c.endDate < QUERY_DATE ? c : {
      ...c,
      outcome: Object.fromEntries(
        Object.entries(c.outcome).map(([k, v]) => [k, typeof v === 'boolean' ? !v : v]),
      ) as OutcomeRow,
    })
    expect(pointInTimeBaseRates(inverted, QUERY_DATE)).toEqual(pointInTimeBaseRates(POOL, QUERY_DATE))
  })

  it('is unchanged when everything after t is deleted outright', () => {
    const truncated = POOL.filter((c) => c.date < QUERY_DATE)
    expect(pointInTimeBaseRates(truncated, QUERY_DATE)).toEqual(pointInTimeBaseRates(POOL, QUERY_DATE))
  })

  it('and it really is discarding something — the test is not vacuous', () => {
    const { rejectedNotClosed } = eligibleCandidates(POOL, QUERY_DATE)
    expect(rejectedNotClosed).toBeGreaterThan(0)
  })

  it('grows as the walk advances, so an early prediction has a thinner base', () => {
    const early = pointInTimeBaseRates(POOL, BARS[1000]!.date)
    const late = pointInTimeBaseRates(POOL, BARS[2900]!.date)
    expect(early.n).toBeLessThan(late.n)
    expect(early.n).toBeGreaterThan(0)
    // Different data, so different numbers — a base rate that did not move with t would
    // be the all-history one wearing a parameter.
    expect(early.endUp0).not.toBe(late.endUp0)
  })

  it('excludes candidates before bar 500, exactly as the search does', () => {
    expect(pointInTimeBaseRates(POOL, QUERY_DATE).n)
      .toBe(POOL.filter((c) => c.barIndex >= 500 && c.endDate < QUERY_DATE).length)
    const relaxed = pointInTimeBaseRates(POOL, QUERY_DATE, { minBarIndex: 1 })
    expect(relaxed.n).toBeGreaterThan(pointInTimeBaseRates(POOL, QUERY_DATE).n)
    expect(relaxed.endUp0).not.toBe(byHand('endUp0', QUERY_DATE))
  })
})

describe('conditional and unconditional are the SAME population (METHODOLOGY.md §10)', () => {
  /**
   * The sharpest statement available: let the search select everything it is allowed to
   * select — no top-k cut, no similarity floor — and the analogue set becomes the
   * eligible pool exactly. The day-weighted rate over that set must then equal the base
   * rate to the last bit. If the two were drawn from different histories it could not.
   */
  it('an unrestricted search reproduces the base rate exactly, day for day', () => {
    const analysis = analyseQuery(MATCH, POOL, QUERY_DATE, HORIZON,
      { k: Number.MAX_SAFE_INTEGER, minSimilarity: 0 })
    const rates = pointInTimeBaseRates(POOL, QUERY_DATE)
    expect(analysis.search.n).toBe(rates.n)
    for (const cell of analysis.frequencies.touch) {
      expect(cell.pHatDayWeighted, cell.flag).toBe(rates[cell.flag])
    }
    for (const cell of analysis.frequencies.endAbove) {
      expect(cell.pHatDayWeighted, cell.flag).toBe(rates[cell.flag])
    }
  })

  it('and edge is then EXACTLY zero, on every cell of the surface', () => {
    // The definition working as intended, stated as sharply as it can be. Selecting the
    // whole eligible pool selects a contiguous run of dates, which is ONE episode, so the
    // episode-weighted p̂ collapses onto the day-weighted rate — which is the base rate.
    // A search that conditions on nothing has no edge, to the last bit. Any tolerance
    // here would hide a population mismatch of exactly the size of the tolerance.
    const analysis = analyseQuery(MATCH, POOL, QUERY_DATE, HORIZON,
      { k: Number.MAX_SAFE_INTEGER, minSimilarity: 0 })
    const rates = pointInTimeBaseRates(POOL, QUERY_DATE)
    expect(analysis.frequencies.nEff).toBe(1)
    for (const cell of [...analysis.frequencies.touch, ...analysis.frequencies.endAbove]) {
      expect(edgeOf(cell.pHat!, cell.ci!, rates[cell.flag]).value, cell.flag).toBe(0)
    }
  })

  it('a real, restricted search moves p̂ off the base rate — otherwise edge is empty', () => {
    const analysis = analyseQuery(MATCH, pool(clustered(14, 9)), QUERY_DATE, HORIZON)
    const rates = pointInTimeBaseRates(POOL, QUERY_DATE)
    expect(analysis.frequencies.nEff).toBe(12)
    const moved = analysis.frequencies.touch.filter((c) => c.pHat !== rates[c.flag])
    expect(moved).toHaveLength(analysis.frequencies.touch.length)
  })
})

describe('it is day-weighted, and that is the one place that is right', () => {
  it('weights every eligible day once — episodes are a property of a SELECTION', () => {
    // Build a pool whose eligible set is one long run of consecutive days. Episode
    // weighting would collapse it to a single vote; the base rate must not, because
    // "what you would say knowing nothing" is the frequency over every day.
    const rates = pointInTimeBaseRates(POOL, QUERY_DATE)
    const eligible = eligibleCandidates(POOL, QUERY_DATE).eligible
    const hits = eligible.filter((c) => c.outcome.endUp0).length
    expect(rates.endUp0).toBe(hits / eligible.length)
    expect(rates.n).toBe(eligible.length)
  })

  it('carries no interval and no n_eff — nothing here is a claim with a confidence', () => {
    const rates = pointInTimeBaseRates(POOL, QUERY_DATE)
    expect(Object.keys(rates).sort()).toEqual([
      'endDn10', 'endDn5', 'endUp0', 'endUp10', 'endUp5',
      'n', 'touchDn10', 'touchDn5', 'touchUp10', 'touchUp5',
    ])
  })
})

describe('it refuses rather than inventing a number', () => {
  it('throws on an empty eligible pool instead of reporting zero', () => {
    // Zero is a claim — that every outcome never happened — and `edgeOf` would turn it
    // into a large positive edge without complaint.
    expect(() => pointInTimeBaseRates(POOL, BARS[0]!.date))
      .toThrow(/no eligible candidate/)
    expect(() => pointInTimeBaseRates([], QUERY_DATE)).toThrow(/no eligible candidate/)
  })

  it('is reachable only above the evidence gate, where the pool cannot be empty', () => {
    const analysis = analyseQuery(MATCH, pool(clustered(14, 9)), QUERY_DATE, HORIZON)
    expect(analysis.frequencies.nEff).toBeGreaterThanOrEqual(10)
    expect(() => pointInTimeBaseRates(pool(clustered(14, 9)), QUERY_DATE)).not.toThrow()
  })
})

/**
 * PROD-002 — the base rate as a publishable claim. `ADR-020`, `METHODOLOGY.md §5.2`.
 *
 * `ADR-018` made this number the product. `PRD.md §6` rule 1 then requires it to carry an
 * effective sample size and an interval, and the block above pins that
 * `pointInTimeBaseRates` deliberately carries neither.
 *
 * ONE FAILURE MATTERS MORE THAN EVERY OTHER IN THIS FILE: publishing the day count as
 * `n_eff`. It does not throw, it does not look wrong, and it narrows the interval on the
 * product's headline number by about √H. The first describe block below exists to make
 * that specific mistake fail, and to state its size in the assertion rather than in a
 * comment.
 */

const WINDOWS = (n: number, horizon: number): number => Math.floor(n / horizon)

describe('n_eff is the disjoint-window count, and the alternatives are wrong (PROD-002)', () => {
  const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)
  const rates = pointInTimeBaseRates(POOL, QUERY_DATE)

  it('is ⌊N/H⌋, not the day count', () => {
    expect(published.n).toBe(rates.n)
    expect(published.nEff).toBe(WINDOWS(rates.n, HORIZON))
    expect(published.nEff).toBeLessThan(published.n)
    // Not a near miss that a tolerance could absorb: the two differ by a factor of H.
    expect(published.n / published.nEff).toBeGreaterThan(HORIZON - 1)
  })

  it('is NOT what episode clustering returns — that is 1, for every horizon', () => {
    // The pathology `ADR-020` was written for, restated as a test rather than a claim.
    // The eligible pool is every consecutive bar, so `clusterEpisodes` never sees a gap
    // and the whole history is one episode. `n_eff = 1` is below the publish gate, so
    // this route would suppress the entire product.
    const eligible = eligibleCandidates(POOL, QUERY_DATE).eligible
    for (const horizon of [7, 14, 30, 60]) {
      const clustered = episodeStatistics(
        eligible.map((c) => ({ date: c.date, barIndex: c.barIndex, success: c.outcome.endUp0 })),
        horizon)
      expect(clustered.nEff, `H=${horizon}`).toBe(1)
      expect(clustered.nEff).toBeLessThan(EVIDENCE_PUBLISH_MIN)
    }
    expect(published.nEff).toBeGreaterThan(1)
  })

  it('scales with the horizon — a longer window means fewer independent ones', () => {
    const counts = [7, 14, 30, 60].map((h) => publishableBaseRates(POOL, QUERY_DATE, h).nEff)
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]!, `${i}`).toBeLessThan(counts[i - 1]!)
    }
  })

  it('is identical on every cell — eligibility depends on the date, never the outcome', () => {
    for (const cell of [...published.touch, ...published.endAbove]) {
      expect(cell.n, cell.flag).toBe(published.n)
      expect(cell.nEff, cell.flag).toBe(published.nEff)
    }
  })
})

describe('THE REGRESSION: an interval on N instead of n_eff (PROD-002)', () => {
  const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)

  it('would be about √H too narrow, and here is the measurement', () => {
    const cell = published.touch.find((c) => c.flag === 'touchUp5')!
    const honest = cell.ci!
    // What a naive implementation prints: the same point estimate, on the day count.
    const naive = wilsonInterval(cell.pHat, cell.n)

    const width = (i: { low: number; high: number }): number => i.high - i.low
    const ratio = width(honest) / width(naive)

    expect(ratio).toBeGreaterThan(Math.sqrt(HORIZON) * 0.95)
    expect(ratio).toBeLessThan(Math.sqrt(HORIZON) * 1.05)
    // Stated the other way round, because this is the direction that ships by accident:
    // the wrong interval is roughly five and a half times more confident than the data.
    expect(width(naive)).toBeLessThan(width(honest))
  })

  it('the honest interval is wide enough to read as uncertain', () => {
    const cell = published.touch.find((c) => c.flag === 'touchUp5')!
    expect(cell.ci!.high - cell.ci!.low).toBeGreaterThan(0.1)
  })

  it('every published interval contains its own point estimate, with no tolerance', () => {
    for (const cell of [...published.touch, ...published.endAbove]) {
      expect(cell.ci!.low, cell.flag).toBeLessThanOrEqual(cell.pHat)
      expect(cell.ci!.high, cell.flag).toBeGreaterThanOrEqual(cell.pHat)
      expect(cell.ci!.low).toBeGreaterThanOrEqual(0)
      expect(cell.ci!.high).toBeLessThanOrEqual(1)
    }
  })
})

describe('the point estimate is delegated, not recomputed (PROD-002)', () => {
  it('carries `pointInTimeBaseRates` through unchanged, field for field', () => {
    const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)
    // Not `toEqual` against a hand-written expectation — against the function whose
    // output 423,657 stored `predictions.base_rate` values were computed by. If these
    // ever diverge, Phase 5's evidence and the published number are different quantities.
    expect(published.rates).toEqual(pointInTimeBaseRates(POOL, QUERY_DATE))
  })

  it('and every cell reads its own flag out of it — a transposition would show', () => {
    const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)
    for (const cell of [...published.touch, ...published.endAbove]) {
      expect(cell.pHat, cell.flag).toBe(published.rates[cell.flag])
    }
    const flags = [...published.touch, ...published.endAbove].map((c) => c.flag)
    expect(new Set(flags).size).toBe(flags.length)
  })

  it('is unaffected by the horizon, which changes only n_eff', () => {
    const at30 = publishableBaseRates(POOL, QUERY_DATE, 30)
    const at60 = publishableBaseRates(POOL, QUERY_DATE, 60)
    // Same pool, same query date, so the same point estimates — the horizon here is the
    // window LENGTH used to count independent observations, not a different population.
    // (A caller that builds one pool per horizon gets different pools; this one does not.)
    expect(at60.rates).toEqual(at30.rates)
    expect(at60.nEff).toBeLessThan(at30.nEff)
  })

  it('inherits the look-ahead guarantee rather than restating it', () => {
    const truncated = POOL.filter((c) => c.date < QUERY_DATE)
    expect(publishableBaseRates(truncated, QUERY_DATE, HORIZON).rates)
      .toEqual(publishableBaseRates(POOL, QUERY_DATE, HORIZON).rates)
  })
})

describe('it says what its n_eff counts, and gates on it (PROD-002)', () => {
  it('labels the unit on the surface and on every cell', () => {
    const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)
    expect(published.unit).toBe('disjoint_window')
    for (const cell of [...published.touch, ...published.endAbove]) {
      expect(cell.unit, cell.flag).toBe('disjoint_window')
    }
  })

  it('applies the same evidence gate the conditional surface does', () => {
    const published = publishableBaseRates(POOL, QUERY_DATE, HORIZON)
    expect(published.nEff).toBeGreaterThanOrEqual(EVIDENCE_PUBLISH_MIN)
    expect(published.evidence).not.toBe('INSUFFICIENT')
    for (const cell of [...published.touch, ...published.endAbove]) {
      expect(cell.evidence).toBe(published.evidence)
    }
  })

  it('suppresses when the eligible history is shorter than the gate — not vacuous', () => {
    // An early query date: a real base rate exists, but not enough independent windows
    // to claim one. PLTR at H=60 sits near here on production (15 windows).
    const early = publishableBaseRates(POOL, BARS[800]!.date, HORIZON)
    expect(early.n).toBeGreaterThan(0)
    expect(early.nEff).toBeLessThan(EVIDENCE_PUBLISH_MIN)
    expect(early.evidence).toBe('INSUFFICIENT')
  })

  it('has no interval at all when the pool is shorter than one window', () => {
    const early = publishableBaseRates(POOL, BARS[540]!.date, HORIZON)
    expect(early.n).toBeGreaterThan(0)
    expect(early.n).toBeLessThan(HORIZON)
    expect(early.nEff).toBe(0)
    // `null`, not a wide interval. There is no interval to report and inventing one
    // would be inventing evidence — the same rule `episodeInterval` already applies.
    for (const cell of [...early.touch, ...early.endAbove]) {
      expect(cell.ci, cell.flag).toBeNull()
    }
  })

  it('refuses a horizon that is not a positive integer', () => {
    expect(() => publishableBaseRates(POOL, QUERY_DATE, 0)).toThrow(/positive integer/)
    expect(() => publishableBaseRates(POOL, QUERY_DATE, 30.5)).toThrow(/positive integer/)
    expect(() => publishableBaseRates(POOL, QUERY_DATE, -30)).toThrow(/positive integer/)
  })

  it('refuses an empty eligible pool rather than reporting zero, as the source does', () => {
    expect(() => publishableBaseRates(POOL, BARS[0]!.date, HORIZON))
      .toThrow(/no eligible candidate/)
  })
})
