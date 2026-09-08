import { computeAllCoverage, crossCheckHolidays, deriveTradingDays, type Coverage, type TickerDates } from '@sahamz/core'

/**
 * Coverage assessment (DATA-006).
 *
 * A ticker below the coverage floor is marked INCOMPLETE, and analysis queries filter on
 * status='OK' — so a ticker with holes stops being analysed automatically rather than by
 * anyone remembering to exclude it.
 */

export interface CoverageReport {
  readonly tradingDays: number
  readonly calendarFirst: string
  readonly calendarLast: string
  /** Derived trading days that look like weekends or fixed holidays. Data wins; this flags. */
  readonly suspiciousDays: readonly string[]
  readonly coverage: readonly Coverage[]
}

export function assessCoverage(universe: readonly TickerDates[]): CoverageReport {
  const days = deriveTradingDays(universe)
  return {
    tradingDays: days.length,
    calendarFirst: days[0] ?? '',
    calendarLast: days[days.length - 1] ?? '',
    suspiciousDays: crossCheckHolidays(days),
    coverage: computeAllCoverage(universe),
  }
}

export function formatCoverage(report: CoverageReport): string {
  const lines: string[] = []
  lines.push(`derived trading calendar: ${report.tradingDays} days (${report.calendarFirst} .. ${report.calendarLast})`)
  lines.push(report.suspiciousDays.length === 0
    ? 'holiday/weekend cross-check: clean'
    : `holiday/weekend cross-check: ${report.suspiciousDays.length} flagged — ${report.suspiciousDays.slice(0, 6).join(', ')}`)
  lines.push('')
  lines.push(`${'ticker'.padEnd(8)}${'bars'.padStart(7)}${'expected'.padStart(10)}${'missing'.padStart(9)}${'coverage'.padStart(10)}  status`)
  for (const c of report.coverage) {
    lines.push(
      `${c.ticker.padEnd(8)}${String(c.barCount).padStart(7)}${String(c.expectedInRange).padStart(10)}` +
      `${String(c.missing.length).padStart(9)}${(c.coverageRatio * 100).toFixed(3).padStart(9)}%  ${c.status}` +
      (c.missing.length > 0 && c.missing.length <= 6 ? `   ${c.missing.join(', ')}` : ''),
    )
  }
  return lines.join('\n')
}
