/**
 * Market data provider abstraction. See docs/DATA_INTEGRITY.md §3.
 *
 * This interface is the ONLY place provider specifics may exist. No provider's field
 * names, quirks, or error shapes may escape its adapter — downstream code must be
 * unable to tell which provider ran.
 */

export type Exchange = 'US' | 'JK'

export interface SymbolRef {
  readonly ticker: string
  readonly exchange: Exchange
}

/**
 * One daily bar, normalised. Prices are exactly as printed on the day (raw) — the
 * split- and dividend-adjusted series are DERIVED by us, not taken from the provider.
 * See docs/METHODOLOGY.md §1.
 */
export interface RawBar {
  /** Trading date, YYYY-MM-DD. Never a timestamp. */
  readonly date: string
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
  /** Cash dividend with this bar as ex-date, in the stock's currency. 0 if none. */
  readonly divCash: number
  /**
   * Split ratio reported ON the split date — the first day trading at the new price.
   * New shares per old share: 10.0 for a 10:1. NOT always an integer: Tiingo reports
   * AAPL's 2014 7:1 as 7.000007. Never round it. See docs/METHODOLOGY.md §1.
   */
  readonly splitFactor: number
  /**
   * The provider's own split+dividend adjusted close, retained ONLY for the
   * cross-check in docs/DATA_INTEGRITY.md §4.3. Never used as an input to analysis.
   */
  readonly providerAdjClose: number | null
}

export interface CorporateAction {
  readonly date: string
  readonly kind: 'split' | 'dividend'
  readonly value: number
}

export interface DelayedQuote {
  readonly price: number
  readonly previousClose: number
  /** When the provider says this price was observed. Used to compute and DISPLAY age. */
  readonly asOf: Date
  readonly source: string
}

export interface MarketDataProvider {
  readonly id: string
  getDailyBars(symbol: SymbolRef, from?: string, to?: string): Promise<RawBar[]>
  getCorporateActions?(symbol: SymbolRef): Promise<CorporateAction[]>
  getDelayedQuote?(symbol: SymbolRef): Promise<DelayedQuote>
}

/** Thrown when a provider is unreachable or returns an unusable response. */
export class ProviderError extends Error {
  constructor(
    readonly providerId: string,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(`[${providerId}] ${message}`)
    this.name = 'ProviderError'
  }
}
