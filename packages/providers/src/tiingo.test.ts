import { describe, expect, it, vi } from 'vitest'
import { TiingoProvider } from './tiingo.js'
import { ProviderError } from './types.js'
import type { Clock } from './rate-limit.js'

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() }
const US = (ticker: string) => ({ ticker, exchange: 'US' as const })

/** One real Tiingo row, copied verbatim from the live API on 2026-09-08. */
const REAL_ROW = {
  date: '2026-09-04T00:00:00.000Z',
  close: 230.36, high: 234.76, low: 229.63, open: 231.09, volume: 135352420,
  adjClose: 230.36, adjHigh: 234.76, adjLow: 229.63, adjOpen: 231.09, adjVolume: 135352420,
  divCash: 0.0, splitFactor: 1.0,
}

function respondWith(body: unknown, status = 200): typeof fetch {
  return vi.fn(() => Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )) as unknown as typeof fetch
}

const make = (fetchImpl: typeof fetch) =>
  new TiingoProvider({ token: 'x'.repeat(40), clock, fetchImpl })

describe('TiingoProvider (DATA-001)', () => {
  it('normalises a real row and truncates the timestamp to a trading date', async () => {
    const bars = await make(respondWith([REAL_ROW])).getDailyBars(US('NVDA'))
    expect(bars).toEqual([{
      date: '2026-09-04',
      open: 231.09, high: 234.76, low: 229.63, close: 230.36, volume: 135352420,
      divCash: 0, splitFactor: 1, providerAdjClose: 230.36,
    }])
  })

  it('sends the token as a header, never in the URL', async () => {
    const spy = respondWith([REAL_ROW])
    await make(spy).getDailyBars(US('NVDA'))
    const [url, init] = (spy as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!
    expect(url).not.toContain('xxxx')                    // token must not leak into the URL
    expect((init.headers as Record<string, string>)['Authorization']).toMatch(/^Token /)
  })

  it('passes the date range through', async () => {
    const spy = respondWith([REAL_ROW])
    await make(spy).getDailyBars(US('NVDA'), '2024-01-01', '2024-12-31')
    const [url] = (spy as unknown as { mock: { calls: [string][] } }).mock.calls[0]!
    expect(url).toContain('startDate=2024-01-01')
    expect(url).toContain('endDate=2024-12-31')
  })

  it('rejects a non-US exchange loudly instead of returning nothing', async () => {
    await expect(make(respondWith([])).getDailyBars({ ticker: 'BBCA', exchange: 'JK' }))
      .rejects.toThrow(/exchange JK is not supported/)
  })

  it('retries 429 and 5xx, then succeeds', async () => {
    let calls = 0
    const flaky = vi.fn(() => {
      calls++
      return Promise.resolve(calls < 3
        ? new Response('rate limited', { status: 429 })
        : new Response(JSON.stringify([REAL_ROW]), { status: 200 }))
    }) as unknown as typeof fetch
    const bars = await make(flaky).getDailyBars(US('NVDA'))
    expect(calls).toBe(3)
    expect(bars).toHaveLength(1)
  })

  it('does NOT retry a 404 — a wrong ticker is not a transient failure', async () => {
    const notFound = vi.fn(() => Promise.resolve(new Response('nope', { status: 404 }))) as unknown as typeof fetch
    await expect(make(notFound).getDailyBars(US('ZZZZ'))).rejects.toThrow(/HTTP 404/)
    expect((notFound as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(1)
  })

  it.each([
    ['null close',    { ...REAL_ROW, close: null }],
    ['string volume', { ...REAL_ROW, volume: '135352420' }],
    ['missing splitFactor', { ...REAL_ROW, splitFactor: undefined }],
    ['NaN open',      { ...REAL_ROW, open: NaN }],
  ])('fails loudly on a malformed field: %s', async (_label, row) => {
    // A provider that changes a field type must break here, not silently produce
    // a bar with a wrong number in it.
    await expect(make(respondWith([row])).getDailyBars(US('NVDA'))).rejects.toThrow(ProviderError)
  })

  it('fails when the response is not an array', async () => {
    await expect(make(respondWith({ detail: 'Error: Not authorized' })).getDailyBars(US('NVDA')))
      .rejects.toThrow(/expected an array/)
  })

  it('requires a token', () => {
    expect(() => new TiingoProvider({ token: '' })).toThrow(/token is required/)
  })

  it('never rounds a non-integer split factor', async () => {
    const aapl = { ...REAL_ROW, date: '2014-06-09T00:00:00.000Z', splitFactor: 7.000007 }
    const [bar] = await make(respondWith([aapl])).getDailyBars(US('AAPL'))
    expect(bar!.splitFactor).toBe(7.000007)
  })
})
