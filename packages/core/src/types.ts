/**
 * Domain model. Pure data shapes, no behaviour, no IO.
 *
 * These live in core rather than in providers because they are what the whole system
 * speaks — providers produce them, the pipeline validates them, the analytics consume
 * them. Putting them in a provider package would point the dependency arrow the wrong
 * way: the pure core would depend on the impure edge.
 */

export type Exchange = 'US' | 'JK'

export interface SymbolRef {
  readonly ticker: string
  readonly exchange: Exchange
}

/**
 * One daily bar as reported, normalised across providers.
 *
 * Prices are exactly as printed on the day. The split- and dividend-adjusted series are
 * DERIVED by us (see adjust.ts), never taken from the provider — that is what makes the
 * provider auditable. See docs/METHODOLOGY.md §1.
 */
export interface RawBar {
  /** Trading date, YYYY-MM-DD. Never a timestamp. */
  readonly date: string
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
  /** Cash dividend with this bar as ex-date. 0 if none. */
  readonly divCash: number
  /**
   * New shares per old share, reported ON the split date: 10.0 for a 10:1.
   * NOT always an integer — Tiingo reports AAPL's 2014 7:1 as 7.000007. Never round it.
   */
  readonly splitFactor: number
  /**
   * The provider's own split+dividend adjusted close. Retained ONLY for the
   * cross-check in docs/DATA_INTEGRITY.md §4.3. Never an input to analysis.
   */
  readonly providerAdjClose: number | null
}

/** A bar with our derived series attached. What actually gets stored. */
export interface AdjustedBar extends RawBar {
  /** Split-adjusted. Indicators, features, price-path outcomes. */
  readonly saOpen: number
  readonly saHigh: number
  readonly saLow: number
  readonly saClose: number
  readonly saVolume: number
  /** Split + dividend adjusted. Return statistics only. */
  readonly taClose: number
  /** Stored so the derivation is auditable against production data. */
  readonly cumSplitFactor: number
  readonly cumTotalFactor: number
}

export interface CorporateAction {
  readonly date: string
  readonly kind: 'split' | 'dividend'
  readonly value: number
}

export interface DelayedQuote {
  readonly price: number
  readonly previousClose: number
  readonly asOf: Date
  readonly source: string
}
