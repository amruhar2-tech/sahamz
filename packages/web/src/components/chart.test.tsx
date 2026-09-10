import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { render } from '@testing-library/react'
import { PriceChart, type ChartBar } from './PriceChart.js'

/**
 * Lightweight Charts paints to a canvas, and jsdom has none — `createChart` throws here.
 *
 * Mocked rather than worked around, because what this file asserts does not depend on
 * pixels: the `<figcaption>` is React output, and the styling contract is checked against
 * the source. **The real chart is rendered in headless Chromium by `fold.test.ts`**, which
 * is where a canvas exists and where a broken chart would actually show.
 *
 * A `jsdom-canvas` shim was the alternative and buys nothing: it would let the library run
 * and still produce no visual anyone could assert on.
 */
vi.mock('lightweight-charts', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('lightweight-charts')
  const series = { setData: () => undefined, applyOptions: () => undefined }
  return {
    ...actual,
    createChart: () => ({
      addCandlestickSeries: () => series,
      addHistogramSeries: () => series,
      addLineSeries: () => series,
      priceScale: () => ({ applyOptions: () => undefined }),
      timeScale: () => ({ fitContent: () => undefined, applyOptions: () => undefined }),
      applyOptions: () => undefined,
      remove: () => undefined,
    }),
  }
})

/**
 * UI-006 acceptance: **volume NOT direction-coloured** · **analogue dates as axis ticks
 * only** · **`<figcaption>` alternative present**.
 *
 * jsdom has no canvas, so Lightweight Charts cannot paint here — `createChart` throws and
 * the effect does not complete. That is fine for what is being asserted: the text
 * alternative and the styling contract are what must hold, and the styling contract is
 * checked on the source rather than on pixels a canvas would have produced.
 * `fold.test.ts` renders the real thing in headless Chromium.
 */

const BARS: ChartBar[] = [
  { date: '2026-09-01', open: 220, high: 232, low: 219, close: 228, volume: 400_000_000 },
  { date: '2026-09-02', open: 228, high: 235, low: 226, close: 230, volume: 380_000_000 },
  { date: '2026-09-04', open: 230, high: 236, low: 228, close: 230.36, volume: 536_894_897 },
]

const source = readFileSync('packages/web/src/components/PriceChart.tsx', 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('the text alternative (DESIGN_SYSTEM.md §6)', () => {
  const caption = (props: Partial<Parameters<typeof PriceChart>[0]> = {}): string => {
    const { container } = render(
      <PriceChart ticker="NVDA" bars={BARS} basis="split_adj" {...props} />)
    return container.querySelector('figcaption')?.textContent ?? ''
  }

  it('states the range and the net change, not just that a chart exists', () => {
    const text = caption()
    expect(text).toContain('NVDA')
    expect(text).toContain('2026-09-01')
    expect(text).toContain('2026-09-04')
    // 220 open, 228 -> 230.36 close: +1,0%. A chart is not the only carrier of any fact.
    expect(text).toContain('+1,0%')
    // Prices are FORMATTED. In `id-ID` the thousands separator is a full stop, so a bare
    // `22.688` reads as twenty-two thousand — which is what this caption printed before.
    expect(text).toContain('230,36')
    expect(text).not.toContain('230.36')
    expect(text).toContain('disesuaikan split')
  })

  it('is visually hidden but present in the accessibility tree', () => {
    const { container } = render(<PriceChart ticker="NVDA" bars={BARS} basis="split_adj" />)
    const figcaption = container.querySelector('figcaption')
    expect(figcaption?.className).toContain('sr-only')
    expect(figcaption?.getAttribute('aria-hidden')).toBeNull()
  })

  it('names the series, so raw and adjusted are never confused (ADR-021)', () => {
    expect(caption({ basis: 'raw' })).toContain('harga mentah')
  })

  it('says how many analogue dates are marked', () => {
    expect(caption({ analogueDates: ['2026-09-01', '2026-09-02'] })).toContain('2 tanggal analog')
  })

  it('says so when there are no bars, rather than describing an empty chart', () => {
    expect(caption({ bars: [] })).toContain('Tidak ada bar')
  })

  it('is a <figure>/<figcaption> pair, not a div with a label', () => {
    const { container } = render(<PriceChart ticker="NVDA" bars={BARS} basis="split_adj" />)
    expect(container.querySelector('figure > figcaption')).not.toBeNull()
  })
})

describe('volume is not direction-coloured (DESIGN_SYSTEM.md §6)', () => {
  it('gives the histogram ONE colour, and it is not up/down', () => {
    // Direction is already in the candle; colouring the histogram too doubles one fact
    // and spends the up/down channel on redundancy.
    const histogram = /addHistogramSeries\(\{[\s\S]*?\}\)/.exec(code)?.[0] ?? ''
    expect(histogram).toContain("token('--border-strong')")
    expect(histogram).not.toContain('--up')
    expect(histogram).not.toContain('--down')
  })

  it('holds the histogram to 15% of the pane', () => {
    expect(code).toContain('scaleMargins: { top: 0.85, bottom: 0 }')
  })

  it('uses up/down ONLY on the candles', () => {
    const upUses = [...code.matchAll(/--up/g)].length
    const downUses = [...code.matchAll(/--down/g)].length
    // upColor + wickUpColor, and nothing else.
    expect(upUses).toBe(2)
    expect(downUses).toBe(2)
  })
})

describe('the chart obeys the rest of §6', () => {
  it('draws horizontal grid lines only', () => {
    expect(code).toContain('vertLines: { visible: false }')
  })

  it('gives candles no border and no wick colour variation', () => {
    expect(code).toContain('borderVisible: false')
  })

  it('uses one hue at three opacities for the SMAs, never three hues', () => {
    expect(code).toContain('withOpacity(token(\'--text-secondary\')')
    expect(code).toMatch(/opacity: 0\.2/)
    expect(code).toMatch(/opacity: 0\.4/)
    expect(code).toMatch(/opacity: 0\.6/)
  })

  it('marks analogues on the TIME AXIS, never as flags on the price pane', () => {
    // A marker on the price pane reads as "something happened here", which is a claim
    // about that bar. A tick under the axis says only "an analogue is around here".
    expect(code).toContain('tickMarkFormatter')
    expect(code).not.toContain('setMarkers')
    expect(code).not.toContain('createPriceLine')
  })

  it('reads every colour from the tokens, never a literal', () => {
    expect(code).not.toMatch(/#[0-9a-fA-F]{6}/)
    // `withOpacity` is the one place a token is transformed, and it produces rgba from
    // the token rather than introducing a colour.
    expect(code).toContain('function withOpacity')
  })
})

describe('overlays never reach the raw series (ADR-021)', () => {
  it('draws them only when the basis is split_adj', () => {
    // An SMA200 of 65.80 over an NVDA candle at 1208.88 is what the other combination
    // produces. The API omits overlays for `raw`; this refuses to draw them regardless.
    expect(code).toContain("overlays !== undefined && basis === 'split_adj'")
  })
})
