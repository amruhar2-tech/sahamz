import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { adjustSeries, crossCheckAgainstProvider, verifyAdjustment } from './adjust.js'
import type { RawBar } from './types.js'

// Tests may read fixtures; the module under test may not. Purity applies to src, and
// scripts/check-purity.mjs scans only non-test sources.
const FIXTURES = join(process.cwd(), 'packages/providers/src/fixtures')
const load = (f: string): RawBar[] =>
  (JSON.parse(readFileSync(join(FIXTURES, f), 'utf8')) as { bars: RawBar[] }).bars

const bar = (over: Partial<RawBar> & { date: string; close: number }): RawBar => ({
  open: over.close, high: over.close, low: over.close, volume: 1000,
  divCash: 0, splitFactor: 1, providerAdjClose: null, ...over,
})

/**
 * DATA-004. Every number asserted here was verified against the live Tiingo API on
 * 2026-09-08 before being written down.
 */
describe('adjustSeries — golden split fixtures', () => {
  it('NVDA 2024-06-10 10:1 — raw is discontinuous, split-adjusted is not', () => {
    const adjusted = adjustSeries(load('nvda-split-2024.json'))
    const before = adjusted.find((b) => b.date === '2024-06-07')!
    const split = adjusted.find((b) => b.date === '2024-06-10')!

    expect(split.splitFactor).toBe(10)
    // Raw keeps the -89.93% discontinuity that actually printed.
    expect(split.close / before.close - 1).toBeCloseTo(-0.8993, 3)
    // Split-adjusted shows the real +0.75% day.
    expect(split.saClose / before.saClose - 1).toBeCloseTo(0.0075, 3)
    // Verified live: 1208.88 / 10 = 120.888
    expect(before.saClose).toBeCloseTo(120.888, 6)
    expect(split.saClose).toBeCloseTo(121.79, 6)
  })

  it('AAPL 2014-06-09 uses splitFactor 7.000007 without rounding it', () => {
    const adjusted = adjustSeries(load('aapl-split-2014.json'))
    const split = adjusted.find((b) => b.date === '2014-06-09')!
    const before = adjusted.find((b) => b.date === '2014-06-06')!
    expect(split.splitFactor).toBe(7.000007)
    expect(before.saClose).toBeCloseTo(before.close / 7.000007, 9)
    // Rounding to 7 would shift the adjusted price by ~1e-6 relative — small, but it
    // compounds across every earlier bar and breaks factor continuity.
    expect(before.saClose).not.toBeCloseTo(before.close / 7, 9)
  })

  it('the newest bar is never scaled (anchoring)', () => {
    for (const f of ['nvda-split-2024.json', 'aapl-split-2014.json', 'amzn-nodiv-2021.json']) {
      const adjusted = adjustSeries(load(f))
      const last = adjusted[adjusted.length - 1]!
      expect(last.saClose).toBeCloseTo(last.close, 9)
      expect(last.taClose).toBeCloseTo(last.close, 9)
      expect(last.cumSplitFactor).toBeCloseTo(1, 12)
    }
  })
})

describe('verifyAdjustment — the five assertions on real data', () => {
  it.each(['nvda-split-2024.json', 'aapl-split-2014.json', 'amzn-nodiv-2021.json', 'nvda-pipeline.json'])(
    '%s passes every assertion at 1e-9', (file) => {
      expect(verifyAdjustment(adjustSeries(load(file)))).toEqual([])
    })

  it('catches a multiply-instead-of-divide implementation', () => {
    // The exact bug that was in the spec before it was tested against live data.
    const raw = load('nvda-split-2024.json')
    let f = 1
    const wrong = [...raw].reverse().map((b) => {
      const out = { ...b, saOpen: b.open * f, saHigh: b.high * f, saLow: b.low * f,
        saClose: b.close * f, saVolume: b.volume, taClose: b.close * f,
        cumSplitFactor: f, cumTotalFactor: f }
      f = f * b.splitFactor          // WRONG: should be f / b.splitFactor
      return out
    }).reverse()
    const violations = verifyAdjustment(wrong)
    expect(violations.length).toBeGreaterThan(0)
    expect(violations.map((v) => v.assertion)).toContain('monotone_factor')
  })

  it('catches an off-by-one applied before the split row instead of after', () => {
    const raw = load('nvda-split-2024.json')
    let f = 1
    const wrong = [...raw].reverse().map((b) => {
      f = f / b.splitFactor          // WRONG: applied BEFORE writing the row
      return { ...b, saOpen: b.open * f, saHigh: b.high * f, saLow: b.low * f,
        saClose: b.close * f, saVolume: b.volume, taClose: b.close * f,
        cumSplitFactor: f, cumTotalFactor: f }
    }).reverse()
    expect(verifyAdjustment(wrong).length).toBeGreaterThan(0)
  })
})

describe('crossCheckAgainstProvider — two independent computations must agree', () => {
  it('AMZN (no dividends ever, range reaches the present) matches Tiingo CRSP to 1e-8', () => {
    const adjusted = adjustSeries(load('amzn-nodiv-2021.json'))
    expect(adjusted.every((b) => b.divCash === 0)).toBe(true)

    const result = crossCheckAgainstProvider(adjusted)!
    // Ours is derived from splitFactor; Tiingo's from CRSP. Different routes, same answer.
    expect(result.worstRelative).toBeLessThan(1e-8)
  })

  it('a truncated range CANNOT match — adjusted values depend on later splits', () => {
    // The documented trap (DATA_INTEGRITY.md §3): AMZN's 2021 bars carry the factor of
    // the 2022-06-06 20:1 split. Derive from 2021 alone and you are off by exactly 20.
    const only2021 = load('amzn-nodiv-2021.json').filter((b) => b.date < '2022-01-01')
    const result = crossCheckAgainstProvider(adjustSeries(only2021))!
    expect(result.worstRelative).toBeCloseTo(19, 0)   // (20x - 1x) / 1x
  })
})

/**
 * ADR-013. Alphabet's 2014 Class C distribution is reported by Tiingo as
 * divCash = 567.97 against a 1135.10 close — a stock distribution wearing a dividend's
 * clothing. Adjusting only for splitFactor left a phantom -49.65% day in the
 * split-adjusted series, which indicators and touch-probabilities read as a real crash.
 *
 * Found by reconciliation against Yahoo, which treats the same event as a 2:1 split.
 */
describe('stock distributions reported as large dividends', () => {
  it('removes the phantom crash from the split-adjusted series', () => {
    const series = adjustSeries([
      bar({ date: '2014-04-02', close: 1135.10 }),
      bar({ date: '2014-04-03', close: 571.50, divCash: 567.97166850 }),
      bar({ date: '2014-04-04', close: 545.25 }),
    ])
    const before = series[0]!, event = series[1]!
    // The economic return is (571.50 + 567.97) / 1135.10 - 1 = +0.38%, not -49.65%.
    expect(event.saClose / before.saClose - 1).toBeCloseTo(0.0038, 3)
  })

  it('leaves an ordinary cash dividend out of the split-adjusted series', () => {
    // 1% of price: a real dividend, and a real (small) price drop the market saw.
    const series = adjustSeries([
      bar({ date: '2026-01-02', close: 100 }),
      bar({ date: '2026-01-05', close: 99, divCash: 1 }),
    ])
    expect(series[0]!.saClose).toBeCloseTo(100, 9)      // untouched by the dividend
    expect(series[0]!.taClose).toBeCloseTo(99, 9)       // total-return series adjusts it
  })

  it('does not adjust the same event twice', () => {
    const series = adjustSeries([
      bar({ date: '2014-04-02', close: 1135.10 }),
      bar({ date: '2014-04-03', close: 571.50, divCash: 567.97166850 }),
    ])
    // saClose and taClose must land on the same factor: the distribution is a
    // share-count event, so the total-return series must not also apply it as a dividend.
    expect(series[0]!.saClose).toBeCloseTo(series[0]!.taClose, 6)
  })

  it('passes verification — the distribution is not a continuity break', () => {
    const series = adjustSeries([
      bar({ date: '2014-04-01', close: 1134.89 }),
      bar({ date: '2014-04-02', close: 1135.10 }),
      bar({ date: '2014-04-03', close: 571.50, divCash: 567.97166850 }),
      bar({ date: '2014-04-04', close: 545.25 }),
    ])
    expect(verifyAdjustment(series)).toEqual([])
  })

  /**
   * The threshold is calibrated against the whole dataset, and this is the case that
   * proves it must be: MSFT's November 2004 special dividend was $3.08 on a $27.39
   * close — 11% of price, and unambiguously CASH. An earlier 10%-of-prior-close
   * threshold swept it up and rescaled MSFT's entire 1986-2004 history by 0.8989.
   */
  it('treats MSFT 2004 $3.08 special dividend as cash, not a share-count event', () => {
    const series = adjustSeries([
      bar({ date: '2004-11-12', close: 27.39 }),
      bar({ date: '2004-11-15', close: 27.39, divCash: 3.08 }),
    ])
    expect(series[0]!.saClose).toBeCloseTo(27.39, 9)   // split-adjusted: untouched
    expect(series[0]!.taClose).toBeLessThan(27.39)     // total-return: adjusted
  })

  it('separates the three real regimes with margin', () => {
    // ordinary dividend (<=1.7% observed) -> cash
    const ordinary = adjustSeries([bar({ date: '2026-01-02', close: 100 }), bar({ date: '2026-01-05', close: 100, divCash: 1.7 })])
    expect(ordinary[0]!.saClose).toBeCloseTo(100, 9)
    // special cash dividend (11% observed) -> still cash
    const special = adjustSeries([bar({ date: '2026-01-02', close: 100 }), bar({ date: '2026-01-05', close: 100, divCash: 11 })])
    expect(special[0]!.saClose).toBeCloseTo(100, 9)
    // 1-for-1 stock distribution (99% observed) -> share-count event
    const distribution = adjustSeries([bar({ date: '2026-01-02', close: 200 }), bar({ date: '2026-01-05', close: 100, divCash: 99 })])
    expect(distribution[0]!.saClose).toBeLessThan(200)
  })
})

describe('adjustSeries — properties', () => {
  it('is idempotent in the sense that re-deriving from raw gives the same answer', () => {
    const raw = load('nvda-split-2024.json')
    expect(adjustSeries(raw)).toEqual(adjustSeries(raw))
  })

  it('re-adjusting an already-adjusted series is detected as double adjustment', () => {
    const once = adjustSeries(load('nvda-split-2024.json'))
    // Feed the derived split-adjusted prices back in as if they were raw.
    const asRaw: RawBar[] = once.map((b) => ({
      date: b.date, open: b.saOpen, high: b.saHigh, low: b.saLow, close: b.saClose,
      volume: b.saVolume, divCash: b.divCash, splitFactor: b.splitFactor,
      providerAdjClose: b.providerAdjClose,
    }))
    const twice = adjustSeries(asRaw)
    // A correct pipeline must never do this: the pre-split bars get scaled a second time.
    const before = twice.find((b) => b.date === '2024-06-07')!
    expect(before.saClose).toBeCloseTo(120.888 / 10, 6)
    expect(before.saClose).not.toBeCloseTo(120.888, 6)
  })

  it('scales volume inversely to price', () => {
    const adjusted = adjustSeries(load('nvda-split-2024.json'))
    const before = adjusted.find((b) => b.date === '2024-06-07')!
    expect(before.saVolume).toBe(Math.round(before.volume * 10))
  })

  it('handles an empty series and a single bar', () => {
    expect(adjustSeries([])).toEqual([])
    const one = adjustSeries([bar({ date: '2026-01-02', close: 100 })])
    expect(one[0]!.saClose).toBe(100)
    expect(one[0]!.cumSplitFactor).toBe(1)
  })

  it('applies a dividend only to bars strictly older than the ex-date', () => {
    const series = adjustSeries([
      bar({ date: '2026-01-02', close: 100 }),
      bar({ date: '2026-01-03', close: 100, divCash: 1 }),   // ex-date
      bar({ date: '2026-01-06', close: 100 }),
    ])
    expect(series[2]!.taClose).toBeCloseTo(100, 9)   // newest: untouched
    expect(series[1]!.taClose).toBeCloseTo(100, 9)   // ex-date bar itself: untouched
    expect(series[0]!.taClose).toBeCloseTo(99, 9)    // older: scaled by (1 - 1/100)
    // The split-adjusted series must ignore dividends entirely.
    expect(series[0]!.saClose).toBeCloseTo(100, 9)
  })
})
