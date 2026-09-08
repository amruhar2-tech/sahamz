import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectAnomalies, hasBlocking } from './anomaly.js'
import type { RawBar } from './types.js'

const FIXTURES = join(process.cwd(), 'packages/providers/src/fixtures')
const load = (f: string): RawBar[] =>
  (JSON.parse(readFileSync(join(FIXTURES, f), 'utf8')) as { bars: RawBar[] }).bars

const bar = (date: string, close: number, over: Partial<RawBar> = {}): RawBar => ({
  date, open: close, high: close, low: close, close, volume: 1_000_000,
  divCash: 0, splitFactor: 1, providerAdjClose: null, ...over,
})

describe('detectAnomalies (DATA-003)', () => {
  it('blocks a 3:1-scale drop with no reported split', () => {
    // -66.7% is the signature of an unrecorded 3:1. No real single-day move in this
    // universe's 46-year history comes close.
    const found = detectAnomalies([bar('2026-01-02', 300), bar('2026-01-05', 100)])
    const blocking = found.filter((a) => a.rule === 'probable_unrecorded_split')
    expect(blocking).toHaveLength(1)
    expect(blocking[0]!.severity).toBe('BLOCKING')
    expect(hasBlocking(found)).toBe(true)
  })

  /**
   * Calibration evidence. These are REAL days that the original 0.4 threshold blocked on
   * the first live backfill. Blocking a genuine market crash makes ingestion impossible,
   * so they must flag for review and let the run proceed.
   */
  it.each([
    ['AAPL 2000-09-29 profit warning', 53.50, 25.75],
    ['AMD 1987-10-19 Black Monday',    18.00, 11.50],
    ['NVDA 2004-08-06 guidance miss',  14.56,  9.43],
  ])('does not block a real market crash: %s', (_label, before, after) => {
    const found = detectAnomalies([bar('2026-01-02', before), bar('2026-01-05', after)])
    expect(hasBlocking(found)).toBe(false)
    expect(found.map((a) => a.rule)).toContain('large_move')   // still surfaced for review
  })

  /**
   * Alphabet's 2014 Class C distribution arrives as divCash, not splitFactor. Ignoring
   * divCash made this read as a -49.65% crash and blocked GOOGL's entire backfill.
   */
  it('treats a large corporate-action dividend as the non-event it is', () => {
    const found = detectAnomalies([
      bar('2014-04-02', 1135.10),
      bar('2014-04-03', 571.50, { divCash: 567.972 }),
    ])
    expect(hasBlocking(found)).toBe(false)
    // (571.50 + 567.972) / 1135.10 = +0.38%, so not even a large_move.
    expect(found.filter((a) => a.rule === 'large_move')).toEqual([])
  })

  it('still catches a REAL unrecorded split, where no dividend explains the gap', () => {
    const found = detectAnomalies([bar('2026-01-02', 1000), bar('2026-01-05', 100)])
    expect(hasBlocking(found)).toBe(true)
  })

  it('flags a 25% earnings move without blocking', () => {
    const found = detectAnomalies([bar('2026-01-02', 100), bar('2026-01-05', 125)])
    expect(found.map((a) => a.rule)).toContain('large_move')
    expect(hasBlocking(found)).toBe(false)
  })

  it('does NOT flag a real reported split as a large move', () => {
    // A genuine 10:1 is not a -90% day. Flagging it would bury real signals in noise.
    const found = detectAnomalies([
      bar('2024-06-07', 1208.88),
      bar('2024-06-10', 121.79, { splitFactor: 10 }),
    ])
    expect(found.filter((a) => a.rule === 'large_move' || a.rule === 'probable_unrecorded_split')).toEqual([])
  })

  it('flags zero volume as a warning, not a rejection', () => {
    const found = detectAnomalies([bar('2026-01-02', 100, { volume: 0 })])
    expect(found[0]!.rule).toBe('zero_volume')
    expect(found[0]!.severity).toBe('WARNING')
  })

  it('flags a frozen feed after 3 identical consecutive bars', () => {
    const found = detectAnomalies([
      bar('2026-01-02', 100), bar('2026-01-05', 100), bar('2026-01-06', 100), bar('2026-01-07', 100),
    ])
    const stale = found.filter((a) => a.rule === 'stale_repeat')
    expect(stale.length).toBeGreaterThan(0)
    expect(stale[0]!.detail['consecutiveIdenticalDays']).toBe(3)
  })

  it('does not flag two identical days', () => {
    const found = detectAnomalies([bar('2026-01-02', 100), bar('2026-01-05', 100)])
    expect(found.filter((a) => a.rule === 'stale_repeat')).toEqual([])
  })

  it('computes the volume average point-in-time, never looking forward', () => {
    // 51 quiet bars then a huge one. The spike must be detected from PRIOR bars only.
    const bars = [...Array(51)].map((_, i) => bar(`2026-01-${String(i + 1).padStart(2, '0')}`, 100, { volume: 1000 }))
    bars.push(bar('2026-03-01', 100, { volume: 100_000 }))
    const found = detectAnomalies(bars)
    expect(found.filter((a) => a.rule === 'volume_spike')).toHaveLength(1)
  })

  it('reports nothing for an empty or single-bar series', () => {
    expect(detectAnomalies([])).toEqual([])
    expect(detectAnomalies([bar('2026-01-02', 100)]).filter((a) => a.severity === 'BLOCKING')).toEqual([])
  })
})

describe('real recorded data', () => {
  it('the NVDA split fixture produces NO blocking anomaly', () => {
    // The 10:1 is reported, so it must pass cleanly. If this ever blocks, the
    // split-adjusted comparison in detectAnomalies has regressed.
    expect(hasBlocking(detectAnomalies(load('nvda-split-2024.json')))).toBe(false)
  })

  it('the AAPL 7.000007 split fixture produces NO blocking anomaly', () => {
    expect(hasBlocking(detectAnomalies(load('aapl-split-2014.json')))).toBe(false)
  })

  it('AMZN 2021-2026, including its 20:1 split, is completely clean', () => {
    const found = detectAnomalies(load('amzn-nodiv-2021.json'))
    expect(hasBlocking(found)).toBe(false)

    // Zero large_move flags across 1,425 bars is the RIGHT answer and is evidence the
    // threshold is calibrated: AMZN's worst day in this window is -14.05% (2022-04-29,
    // post-earnings), comfortably under the 20% flag line. A threshold that fired here
    // would bury real anomalies under normal mega-cap earnings volatility.
    expect(found.filter((a) => a.rule === 'large_move')).toEqual([])
  })

  it('the flag threshold sits above real earnings volatility, with headroom', () => {
    const bars = load('amzn-nodiv-2021.json')
    let worst = 0
    for (let i = 1; i < bars.length; i++) {
      const lr = Math.abs(Math.log((bars[i]!.close * bars[i]!.splitFactor) / bars[i - 1]!.close))
      if (lr > worst) worst = lr
    }
    expect(worst).toBeCloseTo(0.1514, 3)   // 2022-04-29, -14.05%
    expect(worst).toBeLessThan(0.2)        // under the large_move line
    expect(worst).toBeLessThan(0.4)        // far under the blocking line
  })
})
