/**
 * Provider abstraction. See docs/DATA_INTEGRITY.md §3.
 *
 * This interface is the ONLY place provider specifics may exist. No provider's field
 * names, quirks, or error shapes may escape its adapter — downstream code must be
 * unable to tell which provider ran.
 *
 * The data shapes themselves live in @sahamz/core (the pure domain model).
 */
export type {
  Exchange, SymbolRef, RawBar, AdjustedBar, CorporateAction, DelayedQuote,
} from '@sahamz/core'

import type { CorporateAction, DelayedQuote, RawBar, SymbolRef } from '@sahamz/core'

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
