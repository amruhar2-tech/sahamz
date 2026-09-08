import type { MarketDataProvider, RawBar, SymbolRef } from './types.js'
import { ProviderError } from './types.js'
import type { Clock, TokenBucket } from './rate-limit.js'
import { perHour, systemClock, withRetry } from './rate-limit.js'

/** Exactly the fields Tiingo returns. Verified against the live API 2026-09-08. */
interface TiingoRow {
  date: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  adjOpen: number
  adjHigh: number
  adjLow: number
  adjClose: number
  adjVolume: number
  divCash: number
  splitFactor: number
}

export interface TiingoOptions {
  token: string
  /** Below the published 50/hour. See rate-limit.ts. */
  requestsPerHour?: number
  baseUrl?: string
  clock?: Clock
  fetchImpl?: typeof fetch
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'HttpError'
  }
}

/**
 * Tiingo adapter (DATA-001). See docs/DATA_INTEGRITY.md §1.
 *
 * Chosen because it returns raw OHLCV *and* adjusted OHLCV *and* the per-row divCash
 * and splitFactor that produced the adjustment — which is what makes the provider
 * auditable. We derive our own adjusted series and check their arithmetic against
 * their own inputs (ADR-001).
 *
 * No Tiingo field name, quirk, or error shape may escape this file.
 */
export class TiingoProvider implements MarketDataProvider {
  readonly id = 'tiingo'
  private readonly token: string
  private readonly baseUrl: string
  private readonly bucket: TokenBucket
  private readonly clock: Clock
  private readonly doFetch: typeof fetch

  constructor(options: TiingoOptions) {
    if (!options.token) throw new ProviderError('tiingo', 'token is required')
    this.token = options.token
    this.baseUrl = options.baseUrl ?? 'https://api.tiingo.com'
    this.clock = options.clock ?? systemClock
    this.bucket = perHour(options.requestsPerHour ?? 40, this.clock)
    this.doFetch = options.fetchImpl ?? fetch
  }

  async getDailyBars(symbol: SymbolRef, from?: string, to?: string): Promise<RawBar[]> {
    if (symbol.exchange !== 'US') {
      // Tiingo's daily endpoint is US equities. IDX arrives via EODHD in Phase 2
      // (ADR-002) — failing loudly beats returning a silently empty series.
      throw new ProviderError(this.id, `exchange ${symbol.exchange} is not supported by Tiingo`)
    }

    const url = new URL(`/tiingo/daily/${encodeURIComponent(symbol.ticker)}/prices`, this.baseUrl)
    url.searchParams.set('startDate', from ?? '1900-01-01')
    if (to !== undefined) url.searchParams.set('endDate', to)

    const rows = await withRetry(
      async () => {
        await this.bucket.acquire()
        // Token goes in the header, never the query string: query strings end up in
        // proxy logs, browser history, and error messages.
        const response = await this.doFetch(url.toString(), {
          headers: { 'Content-Type': 'application/json', Authorization: `Token ${this.token}` },
        })
        if (!response.ok) {
          throw new HttpError(response.status, `HTTP ${response.status} for ${symbol.ticker}`)
        }
        return (await response.json()) as unknown
      },
      (error) => error instanceof HttpError && (error.status === 429 || error.status >= 500),
      this.clock,
    )

    if (!Array.isArray(rows)) {
      throw new ProviderError(this.id, `expected an array for ${symbol.ticker}, got ${typeof rows}`)
    }
    return rows.map((row, i) => this.normalise(row as TiingoRow, symbol, i))
  }

  /** Maps a Tiingo row to a provider-neutral RawBar. Shape errors fail here, loudly. */
  private normalise(row: TiingoRow, symbol: SymbolRef, index: number): RawBar {
    const need = (value: unknown, field: string): number => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ProviderError(
          this.id,
          `${symbol.ticker} row ${index}: field '${field}' is ${JSON.stringify(value)}, expected a finite number`,
        )
      }
      return value
    }
    if (typeof row.date !== 'string' || row.date.length < 10) {
      throw new ProviderError(this.id, `${symbol.ticker} row ${index}: malformed date ${JSON.stringify(row.date)}`)
    }
    return {
      date: row.date.slice(0, 10),
      open: need(row.open, 'open'),
      high: need(row.high, 'high'),
      low: need(row.low, 'low'),
      close: need(row.close, 'close'),
      volume: need(row.volume, 'volume'),
      divCash: need(row.divCash, 'divCash'),
      // Never rounded: Tiingo reports AAPL's 2014 7:1 as 7.000007.
      splitFactor: need(row.splitFactor, 'splitFactor'),
      providerAdjClose: need(row.adjClose, 'adjClose'),
    }
  }
}
