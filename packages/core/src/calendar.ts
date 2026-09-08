/**
 * Trading calendar and coverage (DATA-006). See docs/DATA_INTEGRITY.md §4.4.
 *
 * The calendar is DERIVED from the data rather than maintained as a holiday table:
 *
 *   expected trading days = the union of dates observed across the whole universe.
 *
 * If 11 of 12 tickers have a bar for a date and one does not, that one has a gap. If no
 * ticker has it, it was a market holiday. This is self-correcting, needs no maintenance,
 * and will be automatically right for IDX in Phase 2 without anyone writing an
 * Indonesian holiday calendar.
 *
 * The obvious alternative — a hardcoded holiday list — rots silently: it is correct on
 * the day it is written and wrong after the next exchange rule change, with no signal.
 */

export interface TickerDates {
  readonly ticker: string
  /** Ascending, unique, YYYY-MM-DD. */
  readonly dates: readonly string[]
}

export interface Coverage {
  readonly ticker: string
  readonly firstBar: string
  readonly lastBar: string
  readonly barCount: number
  /** Expected trading days between this ticker's own first and last bar. */
  readonly expectedInRange: number
  /** Expected days with no bar for this ticker. */
  readonly missing: readonly string[]
  readonly coverageRatio: number
  readonly status: 'OK' | 'INCOMPLETE'
}

/** Minimum fraction of expected trading days a ticker must have to be analysed. */
export const MIN_COVERAGE = 0.995

/**
 * The universe's observed trading calendar: every date on which ANY ticker traded.
 *
 * A date is only "expected" if at least `quorum` tickers that were already listed on
 * that date actually traded. Without a quorum a single ticker's bad bar — a date the
 * provider invented, or a stale row — would define a trading day for everyone and make
 * every other ticker look like it had a gap.
 */
export function deriveTradingDays(universe: readonly TickerDates[], quorum = 2): string[] {
  const counts = new Map<string, number>()
  for (const t of universe) {
    for (const d of new Set(t.dates)) counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  // Tickers listed on a date = those whose own history brackets it. A date early in
  // AAPL's life should not need a quorum that only later listings could supply.
  const spans = universe
    .filter((t) => t.dates.length > 0)
    .map((t) => ({ first: t.dates[0]!, last: t.dates[t.dates.length - 1]! }))

  const days: string[] = []
  for (const [date, count] of counts) {
    const listed = spans.filter((s) => s.first <= date && date <= s.last).length
    if (count >= Math.min(quorum, listed)) days.push(date)
  }
  return days.sort()
}

/** Coverage for one ticker against the derived calendar, over its own listed span. */
export function computeCoverage(
  ticker: TickerDates,
  tradingDays: readonly string[],
  minCoverage = MIN_COVERAGE,
): Coverage | null {
  if (ticker.dates.length === 0) return null

  const first = ticker.dates[0]!
  const last = ticker.dates[ticker.dates.length - 1]!
  const own = new Set(ticker.dates)

  // Only the span this ticker was actually listed for. Counting days before its IPO as
  // "missing" would mark every young company INCOMPLETE for the crime of being young.
  const expected = tradingDays.filter((d) => d >= first && d <= last)
  const missing = expected.filter((d) => !own.has(d))
  const ratio = expected.length === 0 ? 1 : (expected.length - missing.length) / expected.length

  return {
    ticker: ticker.ticker,
    firstBar: first,
    lastBar: last,
    barCount: ticker.dates.length,
    expectedInRange: expected.length,
    missing,
    coverageRatio: ratio,
    status: ratio >= minCoverage ? 'OK' : 'INCOMPLETE',
  }
}

export function computeAllCoverage(
  universe: readonly TickerDates[],
  minCoverage = MIN_COVERAGE,
): Coverage[] {
  const days = deriveTradingDays(universe)
  return universe
    .map((t) => computeCoverage(t, days, minCoverage))
    .filter((c): c is Coverage => c !== null)
}

/**
 * Sanity cross-check against fixed US market holidays (DATA_INTEGRITY.md §4.4).
 *
 * Disagreement is a FLAG, not an error: the data wins and the list is the suspect. This
 * exists to notice when the derived calendar drifts, not to override it.
 */
const FIXED_US_HOLIDAYS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],   // New Year's Day
  [7, 4],   // Independence Day
  [12, 25], // Christmas
]

export function crossCheckHolidays(tradingDays: readonly string[]): string[] {
  const suspicious: string[] = []
  for (const d of tradingDays) {
    const [, m, day] = d.split('-').map(Number) as [number, number, number]
    // Observed holidays shift when they fall on a weekend, so only flag an exact match.
    if (FIXED_US_HOLIDAYS.some(([hm, hd]) => hm === m && hd === day)) suspicious.push(d)
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay()
    if (weekday === 0 || weekday === 6) suspicious.push(d)
  }
  return suspicious
}
