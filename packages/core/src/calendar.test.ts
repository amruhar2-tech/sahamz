import { describe, expect, it } from 'vitest'
import {
  computeAllCoverage, computeCoverage, crossCheckHolidays, deriveTradingDays,
  freshness, weekdaysBetween, STALE_AFTER_CLOSES,
} from './calendar.js'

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

/**
 * Data freshness (API-001). `ARCHITECTURE.md §7`, `API.md §5`.
 *
 * The claim that has to hold, and that `/api/health` returning 503 rests on: a market
 * holiday cannot on its own push the weekday gap past the threshold. If it could, every
 * US holiday would take the site down and roll back a good deploy (`DEPLOY-006`).
 */
describe('freshness — weekday gap as an upper bound on closes (API-001)', () => {
  it('counts weekdays strictly between, excluding BOTH endpoints', () => {
    // 2026-09-07 is a Monday. Today's close has not necessarily happened, and the bar
    // for `from` already exists, so neither end is a close this check is waiting on.
    expect(weekdaysBetween('2026-09-07', '2026-09-08')).toBe(0)
    expect(weekdaysBetween('2026-09-07', '2026-09-11')).toBe(3)
  })

  it('skips weekends — Friday to Monday is no completed weekday at all', () => {
    expect(weekdaysBetween('2026-09-11', '2026-09-14')).toBe(0)  // Fri → Mon
    expect(weekdaysBetween('2026-09-11', '2026-09-16')).toBe(2)  // Fri → Wed: Mon and Tue
  })

  it('is 0 for the same day and for a bar dated in the future', () => {
    expect(weekdaysBetween('2026-09-08', '2026-09-08')).toBe(0)
    // Not negative: a future bar is a DATA_INTEGRITY problem, and returning a negative
    // age here would launder it into a confidently fresh answer.
    expect(weekdaysBetween('2026-09-30', '2026-09-08')).toBe(0)
  })

  it('refuses a malformed date rather than parsing something else', () => {
    expect(() => weekdaysBetween('08-09-2026', '2026-09-08')).toThrow(/YYYY-MM-DD/)
    expect(() => weekdaysBetween('2026-09-08', 'yesterday')).toThrow(/YYYY-MM-DD/)
  })

  it('is fresh through a normal weekend, with the full margin intact', () => {
    // Friday's bar, checked Monday before that day's ingestion. Nothing has been missed.
    expect(freshness('2026-09-11', '2026-09-14').weekdaysSince).toBe(0)
    expect(freshness('2026-09-11', '2026-09-14').stale).toBe(false)
  })

  /**
   * The load-bearing case, and the one that caught a real bug. Each row is a US market
   * closure with the last bar before it and the next day a check could run.
   *
   * With `to` counted inclusively — the first implementation — every one of these
   * produced a gap of exactly 2, sitting ON the threshold with no margin, so any late
   * ingestion the following morning would have returned 503 and, via `DEPLOY-006`'s
   * health gate, rolled back a good deploy. Excluding today drops them all to 1.
   */
  it.each([
    ['Christmas 2025 (Thu)',       '2025-12-24', '2025-12-26'],
    ['Thanksgiving 2025 (Thu)',    '2025-11-26', '2025-11-28'],
    ['Good Friday 2026',           '2026-04-02', '2026-04-06'],
    ['July 4 2025 (observed Fri)', '2025-07-03', '2025-07-07'],
    ['New Year 2026 (Thu)',        '2025-12-31', '2026-01-02'],
    ['Memorial Day 2026 (Mon)',    '2026-05-22', '2026-05-26'],
  ])('is NOT stale across %s, and keeps a weekday of margin', (_label, lastBar, checked) => {
    const f = freshness(lastBar, checked)
    expect(f.weekdaysSince).toBe(1)
    expect(f.weekdaysSince).toBeLessThan(STALE_AFTER_CLOSES)
    expect(f.stale).toBe(false)
  })

  /**
   * The limitation, pinned rather than left to be rediscovered. Found by running
   * `/api/health` against production on 2026-09-10.
   *
   * Monday 7 September 2026 was Labor Day, so only Tue 8 and Wed 9 actually closed — two
   * closes, which is NOT "older than two". The weekday count includes the holiday and
   * reports three, so the check fires one close early. It cannot be fixed from our own
   * data: the derived calendar identifies a holiday by nobody having traded, and the days
   * in question are exactly the days we have no bars for.
   *
   * The bound is one-directional and that is the whole guarantee: **never late, and
   * during a holiday week possibly one close early.**
   */
  it('fires ONE CLOSE EARLY when a holiday sits in the span — a known limitation', () => {
    const f = freshness('2026-09-04', '2026-09-10')
    expect(f.weekdaysSince).toBe(3)            // Mon 7 (Labor Day), Tue 8, Wed 9
    expect(f.stale).toBe(true)                 // ...but only two closes were missed
  })

  it('never fires late — the count is an upper bound on closes, always', () => {
    // With no holiday in the span the count is exact; with one it is high by one. It is
    // never low, which is the direction that would serve stale data as current.
    const noHoliday = freshness('2026-09-14', '2026-09-17')   // Mon → Thu, all traded
    expect(noHoliday.weekdaysSince).toBe(2)
    expect(noHoliday.stale).toBe(false)
  })

  it('IS stale when ingestion has actually stopped — the check is not vacuous', () => {
    // Monday's bar still newest on Friday: Tue, Wed and Thu closed without producing one.
    expect(freshness('2026-09-07', '2026-09-11').weekdaysSince).toBe(3)
    expect(freshness('2026-09-07', '2026-09-11').stale).toBe(true)
  })

  it('turns over at exactly two completed closes, not one either side', () => {
    // Mon bar. Wed: Tue closed → 1. Thu: Tue+Wed → 2, still fresh. Fri: three → stale.
    expect(freshness('2026-09-07', '2026-09-09').weekdaysSince).toBe(1)
    expect(freshness('2026-09-07', '2026-09-09').stale).toBe(false)
    expect(freshness('2026-09-07', '2026-09-10').weekdaysSince).toBe(2)
    expect(freshness('2026-09-07', '2026-09-10').stale).toBe(false)
    expect(freshness('2026-09-07', '2026-09-11').stale).toBe(true)
  })

  it('carries the dates it judged, so a banner can state the age (PRD.md §6 rule 4)', () => {
    expect(freshness('2026-09-07', '2026-09-11')).toEqual({
      newestBar: '2026-09-07', asOf: '2026-09-11', weekdaysSince: 3, stale: true,
    })
  })
})
