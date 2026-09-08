import type { RawBar, SymbolRef } from '@sahamz/core'
import { ProviderError } from './types.js'
import { type Clock, perSecond, systemClock, type TokenBucket, withRetry } from './rate-limit.js'

/**
 * Yahoo Finance, used ONLY as an independent reconciliation source (DATA-007).
 * See docs/DATA_INTEGRITY.md §5.
 *
 * It never writes a price row and no analysis reads from it. Its entire job is to
 * disagree with Tiingo so a human can find out who is wrong.
 *
 * It is an undocumented endpoint with personal-use terms that breaks without notice.
 * That is acceptable for a checker and disqualifying for a primary — which is exactly
 * why it is not the primary. If it breaks, reconciliation degrades to SKIPPED and says
 * so; it never blocks ingestion and never counts as a pass.
 */
export class YahooReferenceSource {
  readonly id = 'yahoo'
  private readonly bucket: TokenBucket
  private readonly clock: Clock
  private readonly doFetch: typeof fetch
  private readonly baseUrl: string

  constructor(options: { clock?: Clock; fetchImpl?: typeof fetch; baseUrl?: string } = {}) {
    this.clock = options.clock ?? systemClock
    this.bucket = perSecond(1, this.clock)
    this.doFetch = options.fetchImpl ?? fetch
    this.baseUrl = options.baseUrl ?? 'https://query1.finance.yahoo.com'
  }

  private static suffix(exchange: SymbolRef['exchange']): string {
    return exchange === 'JK' ? '.JK' : ''
  }

  /** Daily bars over a period. `providerAdjClose` carries Yahoo's own adjusted close. */
  async getDailyBars(symbol: SymbolRef, from: string, to: string): Promise<RawBar[]> {
    const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000)
    const p2 = Math.floor(Date.parse(`${to}T23:59:59Z`) / 1000)
    const url = `${this.baseUrl}/v8/finance/chart/${symbol.ticker}${YahooReferenceSource.suffix(symbol.exchange)}` +
      `?period1=${p1}&period2=${p2}&interval=1d&events=div,split`

    const payload = await withRetry(
      async () => {
        await this.bucket.acquire()
        const response = await this.doFetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; sahamz-reconciliation/1.0)' },
        })
        if (!response.ok) throw new ProviderError(this.id, `HTTP ${response.status} for ${symbol.ticker}`)
        return (await response.json()) as YahooChart
      },
      (error) => error instanceof ProviderError && /HTTP (429|5\d\d)/.test(error.message),
      this.clock,
    )

    const result = payload.chart?.result?.[0]
    if (!result) {
      throw new ProviderError(this.id, `no chart result for ${symbol.ticker}: ${payload.chart?.error?.description ?? 'unknown'}`)
    }
    const quote = result.indicators?.quote?.[0]
    const adj = result.indicators?.adjclose?.[0]?.adjclose
    if (!quote || !result.timestamp) throw new ProviderError(this.id, `malformed payload for ${symbol.ticker}`)

    const bars: RawBar[] = []
    for (let i = 0; i < result.timestamp.length; i++) {
      const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i]
      const c = quote.close?.[i], v = quote.volume?.[i]
      // Yahoo emits nulls for halted or missing days. Skipping them is correct here:
      // this is a checker, and a null is not evidence of disagreement.
      if (o == null || h == null || l == null || c == null) continue
      bars.push({
        date: new Date(result.timestamp[i]! * 1000).toISOString().slice(0, 10),
        open: o, high: h, low: l, close: c, volume: v ?? 0,
        divCash: 0, splitFactor: 1,
        providerAdjClose: adj?.[i] ?? null,
      })
    }
    return bars
  }
}

interface YahooChart {
  chart?: {
    error?: { description?: string }
    result?: Array<{
      timestamp?: number[]
      indicators?: {
        quote?: Array<{ open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]
                        close?: (number | null)[]; volume?: (number | null)[] }>
        adjclose?: Array<{ adjclose?: (number | null)[] }>
      }
    }>
  }
}
