import type { AdjustedBar, RawBar } from './types.js'

/**
 * Split and dividend adjustment (DATA-004). See docs/METHODOLOGY.md §1 and ADR-006.
 *
 * THE HIGHEST-RISK FUNCTION IN THIS REPOSITORY.
 *
 * A wrong implementation here produces a series that looks entirely plausible on a
 * chart while every return statistic computed from it is wrong. There is no visual
 * symptom. The assertions in verifyAdjustment() are the only thing standing between a
 * subtle error and a year of confidently wrong output.
 *
 * Three series, three jobs, never mixed:
 *   raw      -> display only
 *   sa_*     -> indicators, features, price-path outcomes   (split adjusted)
 *   ta_close -> return statistics only                      (split + dividend adjusted)
 */

/** Bars must be ascending by date and cover the full history to the present. */
export function adjustSeries(bars: readonly RawBar[]): AdjustedBar[] {
  if (bars.length === 0) return []

  const out = new Array<AdjustedBar>(bars.length)

  // Walk NEWEST -> OLDEST carrying cumulative factors.
  //
  // Two details that are easy to get backwards, both verified against live Tiingo data:
  //
  //  1. DIVIDE, do not multiply. splitFactor is new shares per old share (10.0 for a
  //     10:1), so older prices are divided to reach today's scale. Multiplying gives a
  //     plausible-looking series wrong by orders of magnitude in early history.
  //
  //  2. Apply AFTER the row, not before. splitFactor is reported ON the split date --
  //     the first day trading at the new price. That bar is already post-split and must
  //     not be scaled; only strictly older bars are.
  let splitF = 1
  let totalF = 1

  for (let i = bars.length - 1; i >= 0; i--) {
    const bar = bars[i]!

    out[i] = {
      ...bar,
      saOpen: bar.open * splitF,
      saHigh: bar.high * splitF,
      saLow: bar.low * splitF,
      saClose: bar.close * splitF,
      // Volume moves inversely to price: a 10:1 split multiplies share count by 10.
      saVolume: Math.round(bar.volume / splitF),
      taClose: bar.close * totalF,
      cumSplitFactor: splitF,
      cumTotalFactor: totalF,
    }

    // Update for the NEXT (older) bar.
    splitF = splitF / bar.splitFactor

    // Dividend adjustment, applied to bars strictly older than the ex-date. The
    // standard back-adjustment scales prior prices by (1 - div/prevClose): a holder of
    // older shares also received the cash, so the price series alone understates the
    // return they experienced.
    //
    // prevClose is the close of the bar BEFORE the ex-date, which in a newest->oldest
    // walk is the bar we are about to visit.
    const prev = i > 0 ? bars[i - 1]! : undefined
    if (bar.divCash > 0 && prev !== undefined && prev.close > 0) {
      totalF = (totalF / bar.splitFactor) * (1 - bar.divCash / (prev.close * bar.splitFactor))
    } else {
      totalF = totalF / bar.splitFactor
    }
  }

  return out
}

export type AdjustmentAssertion =
  | 'factor_continuity'
  | 'split_magnitude'
  | 'anchoring'
  | 'monotone_factor'
  | 'sa_ohlc_invariant'

export interface AdjustmentViolation {
  readonly assertion: AdjustmentAssertion
  readonly date: string
  readonly detail: string
}

/**
 * The five assertions from docs/DATA_INTEGRITY.md §4.3.
 *
 * Measured precision on real full histories (NVDA, AAPL, TSLA, AMZN, GOOGL, ~38k bars)
 * is 2.8e-17 — machine epsilon. The 1e-9 tolerance is therefore generous, and a failure
 * means a real derivation bug rather than accumulated float error.
 *
 * DO NOT LOOSEN THIS TOLERANCE TO MAKE A FAILURE GO AWAY.
 */
export function verifyAdjustment(bars: readonly AdjustedBar[], tolerance = 1e-9): AdjustmentViolation[] {
  const violations: AdjustmentViolation[] = []
  if (bars.length === 0) return violations

  const push = (assertion: AdjustmentAssertion, date: string, detail: string): void => {
    violations.push({ assertion, date, detail })
  }

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!
    const ratio = bar.saClose / bar.close

    if (i > 0) {
      const prev = bars[i - 1]!
      const prevRatio = prev.saClose / prev.close

      if (bar.splitFactor === 1) {
        // 1. Factor continuity: the ratio may change ONLY on a split date.
        //    This single assertion catches nearly every adjustment bug.
        if (Math.abs(ratio - prevRatio) > tolerance) {
          push('factor_continuity', bar.date,
            `ratio moved ${prevRatio} -> ${ratio} on a non-split bar`)
        }
      } else {
        // 2. Split magnitude: on a split bar the ratio changes by exactly splitFactor.
        const jump = ratio / prevRatio
        if (Math.abs(jump - bar.splitFactor) > 1e-6) {
          push('split_magnitude', bar.date,
            `ratio jumped ${jump}, expected splitFactor ${bar.splitFactor}`)
        }
      }
    }

    // 4. Monotone factor: cumulative factors rise toward 1.0 and never exceed it.
    //    A factor above 1 means the series was adjusted twice.
    if (bar.cumSplitFactor > 1 + tolerance) {
      push('monotone_factor', bar.date, `cumSplitFactor ${bar.cumSplitFactor} > 1 (double-adjusted?)`)
    }
    if (bar.cumTotalFactor > 1 + tolerance) {
      push('monotone_factor', bar.date, `cumTotalFactor ${bar.cumTotalFactor} > 1 (double-adjusted?)`)
    }

    // 5. Adjusting must preserve the OHLC relationships. It scales; it cannot reorder.
    if (!(bar.saLow <= bar.saOpen && bar.saLow <= bar.saClose &&
          bar.saHigh >= bar.saOpen && bar.saHigh >= bar.saClose && bar.saLow <= bar.saHigh)) {
      push('sa_ohlc_invariant', bar.date, 'adjusted OHLC violates its own ordering')
    }
  }

  // 3. Anchoring: adjusted series converge to raw at the most recent bar.
  const last = bars[bars.length - 1]!
  if (Math.abs(last.saClose - last.close) > tolerance) {
    push('anchoring', last.date, `saClose ${last.saClose} != close ${last.close} on the newest bar`)
  }
  if (Math.abs(last.taClose - last.close) > tolerance) {
    push('anchoring', last.date, `taClose ${last.taClose} != close ${last.close} on the newest bar`)
  }

  return violations
}

/**
 * Cross-check against the provider's own adjusted close (docs/DATA_INTEGRITY.md §4.3).
 *
 * For a stock with NO dividends in the covered range, our derived saClose must equal
 * the provider's adjClose: two completely different computations (ours from splitFactor,
 * Tiingo's from CRSP) arriving at the same number. Measured agreement on AMZN and TSLA
 * is 4.8e-10 and 3.2e-11.
 *
 * Tolerance is relative and 1e-8, not 1e-9, because providers round adjClose to four
 * decimals.
 *
 * Returns the worst relative divergence, or null if the provider supplied nothing.
 */
export function crossCheckAgainstProvider(
  bars: readonly AdjustedBar[],
): { worstRelative: number; date: string } | null {
  let worst = 0
  let worstDate = ''
  let compared = 0

  for (const bar of bars) {
    if (bar.providerAdjClose === null || bar.providerAdjClose <= 0) continue
    compared++
    const rel = Math.abs(bar.saClose - bar.providerAdjClose) / bar.providerAdjClose
    if (rel > worst) { worst = rel; worstDate = bar.date }
  }
  return compared === 0 ? null : { worstRelative: worst, date: worstDate }
}
