import type { RawBar } from './types.js'

/**
 * Row validation (DATA-002). See docs/DATA_INTEGRITY.md §4.1.
 *
 * A row failing any rule here is REJECTED and quarantined with its raw payload.
 * It is never stored, and it is never repaired.
 *
 * Repairing a bad row by interpolation is forbidden: a hole is honest, an invented bar
 * is not, and an invented bar silently poisons every statistic computed downstream.
 */

export type ValidationRule =
  | 'non_finite_field'
  | 'malformed_date'
  | 'future_date'
  | 'non_positive_price'
  | 'negative_volume'
  | 'low_above_open'
  | 'low_above_close'
  | 'high_below_open'
  | 'high_below_close'
  | 'low_above_high'
  | 'non_positive_split_factor'
  | 'negative_dividend'

export interface ValidationFailure {
  readonly rule: ValidationRule
  readonly detail: string
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Returns every rule the bar violates — all of them, not just the first.
 *
 * Reporting one failure at a time turns a systematically broken feed into a slow
 * one-at-a-time discovery. An empty array means the bar is valid.
 *
 * `today` is a parameter rather than a clock read because this module is pure
 * (docs/ARCHITECTURE.md §2).
 */
export function validateBar(bar: RawBar, today: string): ValidationFailure[] {
  const failures: ValidationFailure[] = []
  const fail = (rule: ValidationRule, detail: string): void => { failures.push({ rule, detail }) }

  const numeric: ReadonlyArray<readonly [string, unknown]> = [
    ['open', bar.open], ['high', bar.high], ['low', bar.low], ['close', bar.close],
    ['volume', bar.volume], ['divCash', bar.divCash], ['splitFactor', bar.splitFactor],
  ]
  let allFinite = true
  for (const [name, value] of numeric) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail('non_finite_field', `${name} is ${JSON.stringify(value)}`)
      allFinite = false
    }
  }

  if (typeof bar.date !== 'string' || !DATE_RE.test(bar.date)) {
    fail('malformed_date', `date is ${JSON.stringify(bar.date)}, expected YYYY-MM-DD`)
  } else if (bar.date > today) {
    fail('future_date', `date ${bar.date} is after ${today}`)
  }

  // The comparisons below are meaningless on non-finite values, so stop here.
  if (!allFinite) return failures

  for (const [name, value] of [['open', bar.open], ['high', bar.high], ['low', bar.low], ['close', bar.close]] as const) {
    if (value <= 0) fail('non_positive_price', `${name} is ${value}`)
  }
  if (bar.volume < 0) fail('negative_volume', `volume is ${bar.volume}`)
  if (bar.splitFactor <= 0) fail('non_positive_split_factor', `splitFactor is ${bar.splitFactor}`)
  if (bar.divCash < 0) fail('negative_dividend', `divCash is ${bar.divCash}`)

  if (bar.low > bar.open) fail('low_above_open', `low ${bar.low} > open ${bar.open}`)
  if (bar.low > bar.close) fail('low_above_close', `low ${bar.low} > close ${bar.close}`)
  if (bar.high < bar.open) fail('high_below_open', `high ${bar.high} < open ${bar.open}`)
  if (bar.high < bar.close) fail('high_below_close', `high ${bar.high} < close ${bar.close}`)
  if (bar.low > bar.high) fail('low_above_high', `low ${bar.low} > high ${bar.high}`)

  return failures
}

export function isValidBar(bar: RawBar, today: string): boolean {
  return validateBar(bar, today).length === 0
}

export interface PartitionedBars {
  readonly valid: RawBar[]
  readonly rejected: Array<{ readonly bar: RawBar; readonly failures: ValidationFailure[] }>
}

/** Splits a series into what may be stored and what must be quarantined. */
export function partitionBars(bars: readonly RawBar[], today: string): PartitionedBars {
  const valid: RawBar[] = []
  const rejected: PartitionedBars['rejected'] = []
  for (const bar of bars) {
    const failures = validateBar(bar, today)
    if (failures.length === 0) valid.push(bar)
    else rejected.push({ bar, failures })
  }
  return { valid, rejected }
}
