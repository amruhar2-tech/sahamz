import { describe, expect, it } from 'vitest'
import { computeAllCoverage, computeCoverage, crossCheckHolidays, deriveTradingDays } from './calendar.js'

const t = (ticker: string, dates: string[]) => ({ ticker, dates })

describe('deriveTradingDays (DATA-006)', () => {
  it('is the union of dates the universe actually traded', () => {
    expect(deriveTradingDays([
      t('A', ['2026-01-02', '2026-01-05', '2026-01-06']),
      t('B', ['2026-01-02', '2026-01-05', '2026-01-06']),
    ])).toEqual(['2026-01-02', '2026-01-05', '2026-01-06'])
  })

  it('treats a day nobody traded as a holiday, not a gap', () => {
    // 2026-01-01 appears nowhere, so it is simply not a trading day.
    const days = deriveTradingDays([
      t('A', ['2025-12-31', '2026-01-02']),
      t('B', ['2025-12-31', '2026-01-02']),
    ])
    expect(days).not.toContain('2026-01-01')
  })

  /**
   * The quorum is what stops one ticker's bad bar from defining a trading day for
   * everyone — which would make every other ticker look like it had a gap.
   * Verified against real data: INTC has a lone bar on 1981-08-10 while AAPL was
   * already listed, and it is correctly excluded.
   */
  it('refuses to let a single ticker define a trading day for the rest', () => {
    const days = deriveTradingDays([
      t('A', ['2026-01-02', '2026-01-05', '2026-01-06']),
      t('B', ['2026-01-02', '2026-01-06']),
      t('C', ['2026-01-02', '2026-01-06']),
    ])
    expect(days).not.toContain('2026-01-05')   // only A had it
  })

  it('lowers the quorum to what was actually listed at the time', () => {
    // Before B lists, A is the only source. Requiring two would erase A's early history.
    const days = deriveTradingDays([
      t('A', ['2020-01-02', '2020-01-03', '2026-01-02']),
      t('B', ['2026-01-02']),
    ])
    expect(days).toContain('2020-01-02')
    expect(days).toContain('2020-01-03')
  })

  it('returns days sorted ascending', () => {
    const days = deriveTradingDays([
      t('A', ['2026-03-02', '2026-01-05']), t('B', ['2026-03-02', '2026-01-05']),
    ])
    expect(days).toEqual([...days].sort())
  })
})

describe('computeCoverage (DATA-006)', () => {
  const universe = [
    t('A', ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07']),
    t('B', ['2026-01-02', '2026-01-05', '2026-01-06', '2026-01-07']),
    t('C', ['2026-01-02', '2026-01-06', '2026-01-07']),
  ]
  const days = deriveTradingDays(universe)

  it('reports a real gap', () => {
    const c = computeCoverage(universe[2]!, days)!
    expect(c.missing).toEqual(['2026-01-05'])
    expect(c.coverageRatio).toBeCloseTo(3 / 4, 6)
  })

  it('marks a ticker INCOMPLETE below the floor', () => {
    const c = computeCoverage(universe[2]!, days)!
    expect(c.status).toBe('INCOMPLETE')          // 75% is far under 99.5%
  })

  /**
   * Only the span the ticker was actually listed for. Counting pre-IPO days as missing
   * would mark every young company INCOMPLETE for the crime of being young — PLTR
   * (listed 2020) against a calendar starting in 1980.
   */
  it('does not penalise a ticker for days before it listed', () => {
    const withYoung = [...universe, t('YOUNG', ['2026-01-06', '2026-01-07'])]
    const c = computeAllCoverage(withYoung).find((x) => x.ticker === 'YOUNG')!
    expect(c.missing).toEqual([])
    expect(c.coverageRatio).toBe(1)
    expect(c.status).toBe('OK')
  })

  it('does not penalise a ticker for days after it delisted', () => {
    const withOld = [...universe, t('OLD', ['2026-01-02', '2026-01-05'])]
    const c = computeAllCoverage(withOld).find((x) => x.ticker === 'OLD')!
    expect(c.missing).toEqual([])
    expect(c.status).toBe('OK')
  })

  it('returns null for a ticker with no bars rather than dividing by zero', () => {
    expect(computeCoverage(t('EMPTY', []), days)).toBeNull()
  })

  it('a single missing day in a long history stays OK', () => {
    // AAPL's real case: 1 gap in 11,524 expected days = 99.991%.
    const many = Array.from({ length: 11_524 }, (_, i) => `d${String(i).padStart(6, '0')}`)
    const c = computeCoverage(t('AAPL', many.filter((_, i) => i !== 5000)), many)!
    expect(c.coverageRatio).toBeGreaterThan(0.995)
    expect(c.status).toBe('OK')
  })
})

describe('crossCheckHolidays', () => {
  it('flags a derived trading day that falls on a weekend', () => {
    expect(crossCheckHolidays(['2026-01-03'])).toContain('2026-01-03')   // Saturday
  })

  it('flags Christmas and New Year', () => {
    expect(crossCheckHolidays(['2026-12-25'])).toContain('2026-12-25')
    expect(crossCheckHolidays(['2026-01-01'])).toContain('2026-01-01')
  })

  it('passes an ordinary weekday', () => {
    expect(crossCheckHolidays(['2026-09-04'])).toEqual([])   // a Friday
  })
})
