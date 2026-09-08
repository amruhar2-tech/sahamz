import { describe, expect, it } from 'vitest'
import { MockProvider, loadInvalidBars } from './index.js'

const provider = new MockProvider()
const US = (ticker: string) => ({ ticker, exchange: 'US' as const })

describe('MockProvider (FOUND-008)', () => {
  it('exposes the recorded tickers', async () => {
    expect(provider.tickers).toEqual(['AAPL', 'AMZN', 'NVDA'])
  })

  it('returns bars in ascending date order with no duplicates', async () => {
    const bars = await provider.getDailyBars(US('NVDA'))
    const dates = bars.map((b) => b.date)
    expect(dates).toEqual([...dates].sort())
    expect(new Set(dates).size).toBe(dates.length)
  })

  it('filters by date range inclusively', async () => {
    const bars = await provider.getDailyBars(US('NVDA'), '2024-06-10', '2024-06-12')
    expect(bars.map((b) => b.date)).toEqual(['2024-06-10', '2024-06-11', '2024-06-12'])
  })

  it('throws a named error for an unknown ticker rather than returning empty', async () => {
    await expect(provider.getDailyBars(US('ZZZZ'))).rejects.toThrow(/no fixture for ZZZZ/)
  })
})

/**
 * The fixtures are real recorded Tiingo data. These assertions restate the facts
 * verified against the live API on 2026-09-08 (see docs/DATA_INTEGRITY.md §4.3), so a
 * silently re-recorded or hand-edited fixture fails here.
 */
describe('golden split fixtures', () => {
  it('NVDA 2024-06-10 is a 10:1 split with a raw discontinuity', async () => {
    const bars = await provider.getDailyBars(US('NVDA'), '2024-06-01', '2024-06-30')
    const split = bars.find((b) => b.date === '2024-06-10')
    const before = bars.find((b) => b.date === '2024-06-07')

    expect(split?.splitFactor).toBe(10)
    expect(before?.splitFactor).toBe(1)
    expect(before!.close).toBeCloseTo(1208.88, 2)
    expect(split!.close).toBeCloseTo(121.79, 2)
    // Raw series must show the ~-89.9% discontinuity; correcting it is DATA-004's job.
    expect(split!.close / before!.close - 1).toBeCloseTo(-0.8993, 3)
  })

  it('AAPL 2014-06-09 reports splitFactor 7.000007, not 7', async () => {
    const bars = await provider.getDailyBars(US('AAPL'), '2014-06-01', '2014-06-30')
    const split = bars.find((b) => b.date === '2014-06-09')
    expect(split?.splitFactor).toBe(7.000007)
    // The guard this fixture exists for: a naive integer assumption must be wrong.
    expect(Number.isInteger(split!.splitFactor)).toBe(false)
  })

  it('AMZN paid no dividends in 2021, enabling the DATA-004 cross-check', async () => {
    const bars = await provider.getDailyBars(US('AMZN'), '2021-01-01', '2021-12-31')
    expect(bars.length).toBeGreaterThan(200)
    expect(bars.every((b) => b.divCash === 0)).toBe(true)
    expect(bars.every((b) => b.splitFactor === 1)).toBe(true)

    // The provider's adjusted close is back-adjusted for AMZN's 20:1 split on
    // 2022-06-06 — which is AFTER every bar in this range. So close/adjClose is a
    // constant 20, not 1.
    //
    // This is the crucial property for DATA-004/DATA-005: an adjusted series depends on
    // corporate actions that happen LATER than the bar, so it cannot be derived from a
    // date-limited fetch. See docs/DATA_INTEGRITY.md §3.
    const ratios = new Set(bars.map((b) => Number((b.close / b.providerAdjClose!).toFixed(6))))
    expect(ratios).toEqual(new Set([20]))
  })
})

describe('recorded fixtures are internally valid market data', () => {
  it.each(['NVDA', 'AAPL', 'AMZN'])('%s satisfies every OHLC invariant', async (ticker) => {
    for (const b of await provider.getDailyBars(US(ticker))) {
      expect(b.low, `${b.date} low<=open`).toBeLessThanOrEqual(b.open)
      expect(b.low, `${b.date} low<=close`).toBeLessThanOrEqual(b.close)
      expect(b.high, `${b.date} high>=open`).toBeGreaterThanOrEqual(b.open)
      expect(b.high, `${b.date} high>=close`).toBeGreaterThanOrEqual(b.close)
      expect(b.low).toBeLessThanOrEqual(b.high)
      expect(b.low).toBeGreaterThan(0)
      expect(b.volume).toBeGreaterThanOrEqual(0)
      expect(b.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })
})

describe('invalid-bars fixture (for DATA-002)', () => {
  it('supplies one deliberately corrupted bar per validation rule', () => {
    const bars = loadInvalidBars()
    expect(bars.length).toBe(7)
    expect(new Set(bars.map((b) => b._violates)).size).toBe(7)
  })

  it('every entry genuinely violates something, so the validator has real work', () => {
    for (const b of loadInvalidBars()) {
      const structurallyValid =
        typeof b.close === 'number' && Number.isFinite(b.close) &&
        /^\d{4}-\d{2}-\d{2}$/.test(b.date) &&
        b.low <= b.open && b.low <= b.close &&
        b.high >= b.open && b.high >= b.close &&
        b.low <= b.high && b.low > 0 && b.volume >= 0
      expect(structurallyValid, `${b._violates} should not pass validation`).toBe(false)
    }
  })
})
