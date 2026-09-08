import { describe, expect, it } from 'vitest'
import {
  FEATURE_WEIGHTS_V1, SEARCH_K, SEARCH_MIN_BAR_INDEX, SEARCH_MIN_SIMILARITY,
  featureDistance, findAnalogues, similarityFromDistance, toFeatureVector,
  type Candidate, type FeatureVector,
} from './similarity.js'
import { FEATURE_KEYS } from './features.js'

const vec = (fill: number, overrides: Partial<Record<string, number>> = {}): FeatureVector =>
  Object.fromEntries(FEATURE_KEYS.map((k) => [k, overrides[k] ?? fill])) as FeatureVector

/** A candidate whose outcome window closed well before any query date used below. */
const cand = (
  date: string, features: FeatureVector,
  { endDate = date, barIndex = 1000 }: { endDate?: string; barIndex?: number } = {},
): Candidate => ({ date, endDate, barIndex, features })

describe('distance and similarity (METHODOLOGY.md §4)', () => {
  it('is 0 for an identical vector and √10 for opposite corners of the cube', () => {
    expect(featureDistance(vec(0.5), vec(0.5))).toBe(0)
    expect(featureDistance(vec(0), vec(1))).toBeCloseTo(Math.sqrt(10), 12)
  })

  it('maps distance to similarity on [0,1]', () => {
    expect(similarityFromDistance(0)).toBe(1)
    expect(similarityFromDistance(Math.sqrt(10))).toBeCloseTo(0, 12)
    // The published form, 1 - d/sqrt(10), for a mid-range distance.
    expect(similarityFromDistance(0.5)).toBeCloseTo(1 - 0.5 / Math.sqrt(10), 12)
  })

  it('normalises by √(Σw), which is √10 for features-v1', () => {
    // Guards the v2 case: unequal weights must not push similarity outside [0,1].
    const heavy = { ...FEATURE_WEIGHTS_V1, fMomentum: 4 }
    const far = featureDistance(vec(0), vec(1), heavy)
    expect(far).toBeCloseTo(Math.sqrt(13), 12)
    expect(similarityFromDistance(far, heavy)).toBeCloseTo(0, 12)
    // v1 is untouched by the generalisation.
    expect(similarityFromDistance(featureDistance(vec(0.2), vec(0.7))))
      .toBeCloseTo(1 - featureDistance(vec(0.2), vec(0.7)) / Math.sqrt(10), 15)
  })

  it('weights each feature independently', () => {
    const a = vec(0.5), b = vec(0.5, { fMomentum: 0.6 })
    expect(featureDistance(a, b)).toBeCloseTo(0.1, 12)
    expect(featureDistance(a, b, { ...FEATURE_WEIGHTS_V1, fMomentum: 4 })).toBeCloseTo(0.2, 12)
  })

  it('uses equal weights in v1 — no invented numbers (ADR-008)', () => {
    expect(Object.values(FEATURE_WEIGHTS_V1)).toEqual(new Array(10).fill(1))
  })
})

describe('condition 4: d + H < q — the leak this task exists to prevent', () => {
  const query = vec(0.5)

  it('drops an analogue whose outcome window has not closed', () => {
    const result = findAnalogues(query, [
      cand('2020-01-02', vec(0.5), { endDate: '2020-02-14' }),   // closed before q
      cand('2020-03-02', vec(0.5), { endDate: '2020-04-15' }),   // still open at q
    ], '2020-03-10')
    expect(result.analogues.map((a) => a.date)).toEqual(['2020-01-02'])
    expect(result.rejectedNotClosed).toBe(1)
  })

  it('drops an analogue whose window closes ON the query date, not just after it', () => {
    // The boundary. `d + H < q` is strict: a window closing on q is describing the very
    // day being asked about. `<=` here would be the off-by-one version of the same leak.
    const result = findAnalogues(query, [
      cand('2020-01-02', vec(0.5), { endDate: '2020-03-10' }),
    ], '2020-03-10')
    expect(result.analogues).toEqual([])
    expect(result.rejectedNotClosed).toBe(1)
  })

  it('is NOT satisfied by the obvious `d < q` — the whole point of condition 4', () => {
    // This candidate STARTED three days before the query and would pass `d < q`. Its
    // outcome window runs a month past it, so it knows the future.
    const leaky = cand('2020-03-07', vec(0.5), { endDate: '2020-04-20' })
    expect(leaky.date < '2020-03-10').toBe(true)                       // passes `d < q`
    expect(findAnalogues(query, [leaky], '2020-03-10').analogues).toEqual([])
  })

  it('never returns an analogue with endDate >= queryDate, over a large mixed pool', () => {
    // The acceptance criterion, asserted as a property rather than on one example.
    const pool: Candidate[] = []
    for (let i = 0; i < 2000; i++) {
      const day = String(i % 28 + 1).padStart(2, '0')
      const month = String(i % 12 + 1).padStart(2, '0')
      const year = 2000 + (i % 20)
      pool.push(cand(`${year}-${month}-${day}`, vec(0.5 + (i % 100) / 1000),
        { endDate: `${year + (i % 3)}-${month}-${day}` }))
    }
    for (const queryDate of ['2005-06-15', '2012-01-01', '2019-12-31']) {
      const result = findAnalogues(query, pool, queryDate)
      expect(result.analogues.length).toBeGreaterThan(0)
      for (const a of result.analogues) expect(a.endDate < queryDate).toBe(true)
    }
  })
})

describe('condition 2: at least the 500th bar', () => {
  it('drops candidates from before the percentile base is stable', () => {
    const result = findAnalogues(vec(0.5), [
      cand('2001-01-02', vec(0.5), { barIndex: 499 }),
      cand('2001-01-03', vec(0.5), { barIndex: 500 }),
    ], '2020-01-01')
    expect(result.analogues.map((a) => a.date)).toEqual(['2001-01-03'])
    expect(result.rejectedTooEarly).toBe(1)
    // 1-based, so bar_index >= 500 IS "at least the 500th bar" (DATA_MODEL.md §3).
    expect(SEARCH_MIN_BAR_INDEX).toBe(500)
  })

  it('enforces both conditions in core even when the caller pre-filtered in SQL', () => {
    // A caller that forgot a WHERE clause must not be able to widen the pool.
    const result = findAnalogues(vec(0.5), [
      cand('2001-01-02', vec(0.5), { barIndex: 10, endDate: '2001-02-02' }),
      cand('2019-01-02', vec(0.5), { barIndex: 900, endDate: '2021-01-01' }),
    ], '2020-01-01')
    expect(result.analogues).toEqual([])
    expect(result.rejectedTooEarly).toBe(1)
    expect(result.rejectedNotClosed).toBe(1)
  })
})

describe('selection (METHODOLOGY.md §4)', () => {
  const query = vec(0.5)
  const near = (i: number) => vec(0.5, { fMomentum: 0.5 + i * 0.0001 })

  // Unique, well-formed, ordered dates. The pool only ever needs them to be distinct
  // and sortable, but malformed ones would make a failure unreadable.
  const day = (i: number) => `2001-${String(i % 12 + 1).padStart(2, '0')}-${String(i % 28 + 1).padStart(2, '0')}T${i}`

  it('caps n at k, so a huge close pool cannot inflate the sample', () => {
    const pool = Array.from({ length: 400 }, (_, i) => cand(day(i), near(i)))
    expect(findAnalogues(query, pool, '2020-01-01').n).toBe(SEARCH_K)
    expect(findAnalogues(query, pool, '2020-01-01').eligible).toBe(400)
  })

  it('returns fewer than k when only some matches clear the floor — n is not padded', () => {
    // 100 close matches plus 400 far ones. n = 100: the far ones are inside the k
    // nearest but below the floor, and they are not counted.
    //
    // Take-then-drop and drop-then-take give the same 100 here, and in fact always
    // agree: similarity is strictly decreasing in distance, so the distance sort
    // already separates above-floor from below-floor. There is no input that
    // distinguishes the two orders, which is why no test claims to.
    const pool = [
      ...Array.from({ length: 100 }, (_, i) => cand(day(i), near(i))),
      ...Array.from({ length: 400 }, (_, i) => cand(`2002-01-01T${i}`, vec(0.5, { fMomentum: 1, fBbPos: 0, fVolume: 1 }))),
    ]
    const result = findAnalogues(query, pool, '2020-01-01')
    expect(result.n).toBe(100)
    expect(result.eligible).toBe(500)
    for (const a of result.analogues) expect(a.similarity).toBeGreaterThanOrEqual(SEARCH_MIN_SIMILARITY)
  })

  it('reports the real n, including zero, rather than relaxing the floor', () => {
    // A pool with nothing similar returns nothing. There is no fallback that widens the
    // threshold to manufacture evidence — METHODOLOGY.md §4 and the PLTR note in
    // plans/current-plan.md both forbid it.
    const opposite = Array.from({ length: 50 }, (_, i) => cand(`2001-01-${i}`, vec(1)))
    const result = findAnalogues(vec(0), opposite, '2020-01-01')
    expect(result.n).toBe(0)
    expect(result.eligible).toBe(50)
    expect(result.similarityMin).toBeNull()
  })

  it('orders by distance ascending and reports the weakest similarity used', () => {
    const pool = [
      cand('2001-03-01', vec(0.5, { fMomentum: 0.53 })),
      cand('2001-01-01', vec(0.5, { fMomentum: 0.51 })),
      cand('2001-02-01', vec(0.5, { fMomentum: 0.52 })),
    ]
    const result = findAnalogues(vec(0.5), pool, '2020-01-01')
    expect(result.analogues.map((a) => a.date)).toEqual(['2001-01-01', '2001-02-01', '2001-03-01'])
    const sims = result.analogues.map((a) => a.similarity)
    expect(sims[0]).toBeGreaterThan(sims[2]!)
    expect(result.similarityMin).toBe(sims[2])
  })

  it('breaks distance ties by date, so output is reproducible', () => {
    const pool = [
      cand('2003-05-05', vec(0.5, { fMomentum: 0.6 })),
      cand('2001-01-01', vec(0.5, { fMomentum: 0.6 })),
      cand('2002-02-02', vec(0.5, { fMomentum: 0.6 })),
    ]
    const dates = findAnalogues(vec(0.5), pool, '2020-01-01').analogues.map((a) => a.date)
    expect(dates).toEqual(['2001-01-01', '2002-02-02', '2003-05-05'])
    // Independent of input order.
    expect(findAnalogues(vec(0.5), [...pool].reverse(), '2020-01-01').analogues.map((a) => a.date))
      .toEqual(dates)
  })

  it('uses the same-stock pool it is given and invents nothing', () => {
    const result = findAnalogues(vec(0.5), [], '2020-01-01')
    expect(result).toEqual({
      analogues: [], n: 0, eligible: 0, rejectedNotClosed: 0, rejectedTooEarly: 0, similarityMin: null,
    })
  })
})

describe('toFeatureVector', () => {
  it('keeps exactly the ten features and drops the row metadata', () => {
    const row = { ...vec(0.3), date: '2020-01-01', barIndex: 700 }
    expect(Object.keys(toFeatureVector(row)).sort()).toEqual([...FEATURE_KEYS].sort())
  })
})
