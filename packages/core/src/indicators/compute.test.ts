import { describe, expect, it } from 'vitest'
import { computeIndicators, computeOutcomes, HORIZONS } from './compute.js'
import type { AdjustedBar } from '../types.js'

const mk = (date: string, o: number, h: number, l: number, c: number, ta = c): AdjustedBar => ({
  date, open: o, high: h, low: l, close: c, volume: 1_000_000,
  divCash: 0, splitFactor: 1, providerAdjClose: c,
  saOpen: o, saHigh: h, saLow: l, saClose: c, saVolume: 1_000_000,
  taClose: ta, cumSplitFactor: 1, cumTotalFactor: 1,
})

const flat = (n: number): AdjustedBar[] =>
  Array.from({ length: n }, (_, i) => mk(`d${String(i).padStart(4, '0')}`, 100, 101, 99, 100))

describe('computeIndicators (IND-003)', () => {
  it('returns one row per bar, aligned by date', () => {
    const bars = flat(300)
    const rows = computeIndicators(bars)
    expect(rows).toHaveLength(300)
    expect(rows.map((r) => r.date)).toEqual(bars.map((b) => b.date))
  })

  it('leaves warm-up as null, never zero', () => {
    const rows = computeIndicators(flat(300))
    expect(rows[198]!.sma200).toBeNull()
    expect(rows[199]!.sma200).not.toBeNull()
    expect(rows[250]!.high252).toBeNull()     // needs 252 bars
    expect(rows[251]!.high252).not.toBeNull()
  })

  it('computes on the SPLIT-ADJUSTED series, not the raw one', () => {
    // Raw prices carry a 10:1 discontinuity; the adjusted series does not. If the
    // indicators read `close` instead of `saClose`, sma20 would follow the raw jump.
    const bars: AdjustedBar[] = Array.from({ length: 40 }, (_, i) => {
      const raw = i < 20 ? 1000 : 100
      return { ...mk(`d${i}`, raw, raw, raw, raw), saOpen: 100, saHigh: 100, saLow: 100, saClose: 100 }
    })
    const rows = computeIndicators(bars)
    expect(rows[39]!.sma20).toBeCloseTo(100, 9)
  })

  it('uses intraday extremes for the 52-week range, not closes', () => {
    const bars = flat(300)
    const rows = computeIndicators(bars)
    expect(rows[299]!.high252).toBeCloseTo(101, 9)   // the high, not the 100 close
    expect(rows[299]!.low252).toBeCloseTo(99, 9)
  })
})

describe('computeOutcomes (IND-004)', () => {
  const rising = Array.from({ length: 50 }, (_, i) => mk(`d${String(i).padStart(3, '0')}`, 100 + i, 100 + i + 1, 100 + i - 1, 100 + i))

  it('produces a row ONLY when the full horizon is realised', () => {
    // 50 bars, horizon 30 -> the last 30 start dates have no complete window.
    expect(computeOutcomes(rising, 30)).toHaveLength(20)
    expect(computeOutcomes(rising.slice(0, 10), 30)).toEqual([])
  })

  it('stores the bar the horizon actually landed on', () => {
    const rows = computeOutcomes(rising, 7)
    expect(rows[0]!.date).toBe('d000')
    expect(rows[0]!.endDate).toBe('d007')
  })

  it('separates touch from ending — they are different questions', () => {
    // Rises 6% intraday mid-window, then falls back to flat by the close.
    const bars = [
      mk('d0', 100, 100, 100, 100),
      mk('d1', 100, 106, 100, 100),
      mk('d2', 100, 100, 100, 100),
    ]
    const [row] = computeOutcomes(bars, 2)
    expect(row!.touchUp5).toBe(true)    // it got there
    expect(row!.endUp5).toBe(false)     // it did not stay
    expect(row!.endUp0).toBe(false)
  })

  it('touch is implied by ending above — the database CHECK depends on this', () => {
    for (const h of HORIZONS) {
      for (const r of computeOutcomes(rising, h)) {
        if (r.endUp5) expect(r.touchUp5).toBe(true)
        if (r.endUp10) expect(r.touchUp10).toBe(true)
      }
    }
  })

  it('never reports a negative max gain or a positive max drawdown', () => {
    // A gap down on the first forward bar can leave the running max below the start.
    const gapped = [mk('d0', 100, 100, 100, 100), mk('d1', 80, 81, 79, 80), mk('d2', 80, 81, 79, 80)]
    const [row] = computeOutcomes(gapped, 2)
    expect(row!.maxFwdGain).toBeGreaterThanOrEqual(0)
    expect(row!.maxFwdDraw).toBeLessThanOrEqual(0)
  })

  it('uses the total-return series ONLY for fwdReturnTa', () => {
    const bars = [
      mk('d0', 100, 100, 100, 100, 50),   // taClose deliberately half of saClose
      mk('d1', 110, 110, 110, 110, 60),
    ]
    const [row] = computeOutcomes(bars, 1)
    expect(row!.fwdReturnSa).toBeCloseTo(0.10, 9)
    expect(row!.fwdReturnTa).toBeCloseTo(0.20, 9)
  })

  it('looks only forward, never at the bar itself', () => {
    // A huge high on the START bar must not count as a touch.
    const bars = [mk('d0', 100, 200, 100, 100), mk('d1', 100, 100, 100, 100)]
    const [row] = computeOutcomes(bars, 1)
    expect(row!.touchUp5).toBe(false)
  })
})
