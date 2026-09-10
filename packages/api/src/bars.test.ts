import { describe, expect, it } from 'vitest'
import {
  downsample, BARS_SCHEMA, BARS_REQUEST_SCHEMA, INDICATORS_SCHEMA,
  MAX_BARS, TIMEFRAMES, type Bar,
} from './bars.js'
import { STOCKS_SCHEMA, STOCK_HEADER_SCHEMA } from './stocks.js'
import { ANALYSIS_SCHEMA } from './analysis.js'

/**
 * API-005 acceptance: **`raw` for candles, `sa_*` for overlays, each labelled** ·
 * **downsampled > 2000 bars**.
 *
 * ⚠ The first half of that criterion was **amended by `ADR-021`** while this was built.
 * `raw` candles under `split_adj` overlays draw an SMA200 of 65.80 against an NVDA candle
 * at 1208.88, and put a −89.9% crash that never happened into the chart. The chart is now
 * `split_adj` throughout and the response states its basis; `raw` is reachable only by
 * asking for it. "Each labelled" is met more strongly than before — the payload names both
 * its own basis and the one overlays are valid against.
 */

const bar = (date: string, o: number, h: number, l: number, c: number, v = 100): Bar =>
  ({ date, open: o, high: h, low: l, close: c, volume: v })

describe('downsampling AGGREGATES — it never decimates (API-005)', () => {
  it('returns the input untouched below the cap', () => {
    const rows = [bar('2026-01-01', 1, 2, 0.5, 1.5), bar('2026-01-02', 1.5, 3, 1, 2)]
    expect(downsample(rows, 2000)).toEqual({ bars: rows, barsPerPoint: 1 })
  })

  it('keeps the TRUE high and low of each bucket — the values decimation drops', () => {
    // The spike is in the middle of the bucket, which is exactly where "every Nth bar"
    // would lose it. A chart that loses it under-reports the range it is summarising.
    const rows = [
      bar('2026-01-01', 10, 11, 9, 10),
      bar('2026-01-02', 10, 50, 2, 10),   // the day that mattered
      bar('2026-01-03', 10, 11, 9, 12),
    ]
    const { bars } = downsample(rows, 1)
    expect(bars).toHaveLength(1)
    expect(bars[0]!.high).toBe(50)
    expect(bars[0]!.low).toBe(2)
  })

  it('takes open from the first bar and close from the last', () => {
    const rows = [
      bar('2026-01-01', 10, 12, 9, 11),
      bar('2026-01-02', 11, 13, 10, 12),
      bar('2026-01-03', 12, 14, 11, 13),
    ]
    const { bars } = downsample(rows, 1)
    expect(bars[0]!.open).toBe(10)
    expect(bars[0]!.close).toBe(13)
  })

  it('sums volume rather than sampling it', () => {
    const rows = [bar('a', 1, 1, 1, 1, 100), bar('b', 1, 1, 1, 1, 250), bar('c', 1, 1, 1, 1, 50)]
    expect(downsample(rows, 1).bars[0]!.volume).toBe(400)
  })

  it('dates each point by its LAST trading day, never a day that has not closed', () => {
    const rows = [bar('2026-01-01', 1, 1, 1, 1), bar('2026-01-02', 1, 1, 1, 1)]
    expect(downsample(rows, 1).bars[0]!.date).toBe('2026-01-02')
  })

  it('never exceeds the cap, and says how many days each point covers', () => {
    const rows = Array.from({ length: 11_000 }, (_, i) =>
      bar(`d${i}`, i, i + 5, i - 5, i + 1))
    const { bars, barsPerPoint } = downsample(rows, MAX_BARS)
    expect(bars.length).toBeLessThanOrEqual(MAX_BARS)
    expect(barsPerPoint).toBe(Math.ceil(11_000 / MAX_BARS))
  })

  it('loses no bar — every input day is inside exactly one bucket', () => {
    const rows = Array.from({ length: 5003 }, (_, i) => bar(`d${i}`, 1, 1, 1, 1, 1))
    const { bars } = downsample(rows, MAX_BARS)
    // Volume is 1 per day, so the total is the day count. A dropped or double-counted
    // bucket shows here and nowhere else.
    expect(bars.reduce((t, b) => t + b.volume, 0)).toBe(5003)
  })

  it('preserves the extremes of the WHOLE series, not just of a bucket', () => {
    const rows = Array.from({ length: 5000 }, (_, i) =>
      bar(`d${i}`, 10, i === 3111 ? 999 : 11, i === 4222 ? 0.1 : 9, 10))
    const { bars } = downsample(rows, MAX_BARS)
    expect(Math.max(...bars.map((b) => b.high))).toBe(999)
    expect(Math.min(...bars.map((b) => b.low))).toBe(0.1)
  })
})

describe('the response schema can actually serialise what it declares', () => {
  /**
   * 🔴 A JSON-Schema TYPE ARRAY silently drops the value.
   *
   * `overlays` was declared with `items: { type: ['number', 'null'] }` — valid JSON
   * Schema — and Fastify serialises through fast-json-stringify, which does not honour
   * it. The whole `overlays` object vanished from the response: **HTTP 200, no error, no
   * log line, no failing test.** Found only by reading the live payload.
   *
   * `nullable: true` is the form that works. This walks every schema in the package so
   * the next one cannot reintroduce it.
   */
  it('uses `nullable: true`, never a JSON-Schema type array', () => {
    const walk = (node: unknown, path: string): string[] => {
      if (node === null || typeof node !== 'object') return []
      if (Array.isArray(node)) return node.flatMap((n, i) => walk(n, `${path}[${i}]`))
      const out: string[] = []
      for (const [key, value] of Object.entries(node)) {
        if (key === 'type' && Array.isArray(value)) out.push(`${path}.type = ${value.join('|')}`)
        out.push(...walk(value, `${path}.${key}`))
      }
      return out
    }
    for (const [name, schema] of [
      ['BARS_SCHEMA', BARS_SCHEMA],
      ['INDICATORS_SCHEMA', INDICATORS_SCHEMA],
      ['STOCKS_SCHEMA', STOCKS_SCHEMA],
      ['STOCK_HEADER_SCHEMA', STOCK_HEADER_SCHEMA],
      ['ANALYSIS_SCHEMA', ANALYSIS_SCHEMA],
    ] as const) {
      expect(walk(schema, name), name).toEqual([])
    }
  })

  it('declares overlays, so they are not stripped from a split_adj response', () => {
    expect(BARS_SCHEMA.properties.overlays.required).toEqual(['sma20', 'sma50', 'sma200'])
    expect(BARS_SCHEMA.properties.overlays.properties.sma200.items.nullable).toBe(true)
  })
})

describe('the chart is one basis, and the payload says which (ADR-021)', () => {
  it('states its own basis and the basis overlays are valid against', () => {
    expect(BARS_SCHEMA.required).toContain('basis')
    expect(BARS_SCHEMA.required).toContain('overlayBasis')
    // Overlays are computed on split_adj and there is no other legal value.
    expect(BARS_SCHEMA.properties.overlayBasis.enum).toEqual(['split_adj'])
  })

  it('offers raw, but only to a caller that asks for it explicitly', () => {
    expect(BARS_SCHEMA.properties.basis.enum).toEqual(['split_adj', 'raw'])
    expect(BARS_REQUEST_SCHEMA.querystring.properties.basis.enum).toEqual(['split_adj', 'raw'])
    // Not required at all — the schema declares no `required` list, and `main.ts`
    // defaults it to split_adj. Asserted as absence rather than as `undefined`, which is
    // the same distinction `API.md §7` draws on the wire.
    expect('required' in BARS_REQUEST_SCHEMA.querystring).toBe(false)
  })

  it('reports how much aggregation happened, so a client can label the chart', () => {
    for (const key of ['count', 'sourceBars', 'barsPerPoint']) {
      expect(BARS_SCHEMA.required).toContain(key)
    }
  })

  it('validates the ticker at the boundary and rejects unknown parameters', () => {
    expect(BARS_REQUEST_SCHEMA.params.properties.ticker.pattern).toBe('^[A-Z]{1,6}$')
    expect(BARS_REQUEST_SCHEMA.querystring.additionalProperties).toBe(false)
  })

  it('offers exactly the documented timeframes (API.md §5)', () => {
    expect(Object.keys(TIMEFRAMES)).toEqual(['1M', '3M', '6M', '1Y', '5Y', 'MAX'])
    expect(TIMEFRAMES.MAX).toBeNull()
  })
})
