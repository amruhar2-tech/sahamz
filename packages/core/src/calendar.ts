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

/**
 * ────────────────────────────────────────────────────────────────────────────────────
 * Data freshness (API-001). `ARCHITECTURE.md §7`, `API.md §5`, `PRD.md §6` rule 4.
 * ────────────────────────────────────────────────────────────────────────────────────
 *
 * `/api/health` returns 503 when "the newest bar is older than two expected trading
 * closes". That phrase needs a forward-looking calendar, and this module's whole premise
 * is that there isn't one: the calendar is DERIVED from observed data, so it knows which
 * days traded in the past and nothing about which days will.
 *
 * WHAT IS KNOWABLE WITHOUT ONE. Holidays only ever REMOVE closes from a span of weekdays,
 * never add them. So the weekday count between two dates is an upper bound on the number
 * of closes in it, and a weekday gap of 2 or less PROVES that at most two closes have
 * happened. The bound is one-directional, which normally means it can only be trusted in
 * one direction — but see the next paragraph, which is why it is trustworthy in both here.
 *
 * TODAY IS NOT COUNTED, AND GETTING THIS WRONG COSTS THE WHOLE MARGIN. The span is
 * STRICTLY between the two dates. `PRD.md §2`: analysis is recomputed once per trading day
 * **after** the US close, so on any given day the newest bar is legitimately yesterday's
 * until today's close happens and ingestion runs. Counting today as an elapsed close
 * charges the check for a close that has not occurred — it inflates every gap by one, and
 * a threshold of two then leaves a single weekday of real slack. Measured, before this was
 * fixed: every US holiday below produced a gap of exactly 2, sitting on the threshold with
 * no margin at all, so any late ingestion the next morning would have returned 503.
 *
 *     Christmas 2025    last bar Wed 24 Dec · Thu 25 closed · checked Fri 26 → gap 1
 *     Thanksgiving 2025 last bar Wed 26 Nov · Thu 27 closed · checked Fri 28 → gap 1
 *     Good Friday 2026  last bar Thu  2 Apr · Fri  3 closed · checked Mon  6 → gap 1
 *     July 4 2025       last bar Thu  3 Jul · Fri  4 closed · checked Mon  7 → gap 1
 *     New Year 2026     last bar Wed 31 Dec · Thu  1 closed · checked Fri  2 → gap 1
 *     Memorial Day 2026 last bar Fri 22 May · Mon 25 closed · checked Tue 26 → gap 1
 *
 * ⚠ **A HOLIDAY IN THE SPAN MAKES THIS FIRE ONE CLOSE EARLY, AND THAT CANNOT BE FIXED
 * FROM OUR OWN DATA.** The rows above are the best case — checked on the next trading
 * day. The holiday's weekday stays inside the span for as long as the bar stays old, so
 * once ingestion is genuinely behind, the count runs one ahead of the true number of
 * closes. Found by running the endpoint against production on 2026-09-10:
 *
 *     newest bar Fri 4 Sep · Mon 7 Sep was Labor Day · Tue 8 and Wed 9 closed
 *     true closes missed 2 — not stale · weekday count 3 — reported stale
 *
 * **It cannot be made exact.** The derived calendar classifies a day as a holiday by
 * observing that nobody traded, and the days in question are precisely the days we have
 * no bars for. A holiday table would resolve it and would rot silently instead, which is
 * the trade this file's header refuses. So the bound is one-directional and stated:
 * **the check never fires late, and during a week containing a holiday it can fire one
 * close early.**
 *
 * The deploy gate is not at risk from this. Firing early needs ingestion to already be
 * two closes behind AND a holiday in the span; with ingestion healthy the gap is 0 or 1.
 * `DEPLOY-006` should still treat `dataFreshness` separately from `database` — a data
 * pipeline that is behind is not a reason to roll back an API deploy.
 *
 * ERRING LOUD IS THE RIGHT DIRECTION ANYWAY (`PRD.md §6` rule 4): serving stale data as
 * current is a correctness failure, while a freshness banner that is occasionally early
 * is an inconvenience. A hardcoded holiday table would remove the ambiguity and rot
 * silently instead — the trade this file's header refuses to make.
 */

/** Expected closes before the newest bar is stale. `API.md §5`, `ARCHITECTURE.md §7`. */
export const STALE_AFTER_CLOSES = 2

/**
 * Weekdays STRICTLY between two `YYYY-MM-DD` dates — both endpoints excluded.
 *
 * An upper bound on the completed trading closes in the span, because every holiday is a
 * weekday that did not trade. Both ends are excluded on purpose: `from` is the day a bar
 * already exists for, and `to` is today, whose close has not necessarily happened yet —
 * see the header, where counting it was measured to consume the entire threshold.
 *
 * Returns 0 when `to <= from`. A bar dated in the future is a data problem for
 * `DATA_INTEGRITY.md` to catch, not a staleness one, and reporting a negative age here
 * would turn it into a silently fresh answer.
 *
 * NO CLOCK IS READ. `to` is a parameter, because `packages/core` is pure
 * (`ARCHITECTURE.md §2`, enforced by `check:purity`). The caller supplies the date.
 */
export function weekdaysBetween(from: string, to: string): number {
  if (!DATE.test(from) || !DATE.test(to)) {
    throw new Error(`weekdaysBetween: dates must be YYYY-MM-DD, got ${from} and ${to}`)
  }
  if (to <= from) return 0

  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  let count = 0
  for (let t = start + DAY_MS; t < end; t += DAY_MS) {
    const weekday = new Date(t).getUTCDay()
    if (weekday !== 0 && weekday !== 6) count++
  }
  return count
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

export interface Freshness {
  readonly newestBar: string
  readonly asOf: string
  /**
   * Completed weekdays strictly between the newest bar and `asOf` — an upper bound on
   * the closes that have happened without producing a bar. Today is not counted; see
   * the header.
   */
  readonly weekdaysSince: number
  readonly stale: boolean
}

/**
 * Is the newest bar older than `STALE_AFTER_CLOSES` expected closes.
 *
 * `asOf` is the caller's date. `PRD.md §6` rule 4: when this is true the banner is loud
 * and the analysis still renders, dated — staleness suppresses nothing.
 */
export function freshness(newestBar: string, asOf: string): Freshness {
  const weekdaysSince = weekdaysBetween(newestBar, asOf)
  return { newestBar, asOf, weekdaysSince, stale: weekdaysSince > STALE_AFTER_CLOSES }
}
