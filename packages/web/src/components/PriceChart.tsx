import { useEffect, useRef } from 'react'
import {
  createChart, ColorType, CrosshairMode, LineStyle,
  type IChartApi, type Time, type UTCTimestamp,
} from 'lightweight-charts'
import { count, price, signedPercent } from '../format.js'

/**
 * `<PriceChart>` (`UI-006`). `DESIGN_SYSTEM.md §6`, `ADR-003`, `ADR-021`.
 *
 * TradingView Lightweight Charts, RESTYLED — "its defaults are not ours". Every colour
 * below is read from the CSS custom properties at mount, so the chart and the rest of the
 * page cannot drift: a token change moves both, and `scripts/check-contrast.mjs` still
 * governs the values.
 *
 * VOLUME IS NOT DIRECTION-COLOURED (`§6`). Direction is already in the candle; colouring
 * the histogram too doubles one fact and spends the up/down channel on redundancy — and
 * `<Delta>` is supposed to be the only place those colours mean something.
 *
 * ANALOGUE DATES ARE AXIS TICKS, NOT FLAGS (`§6`). They are context, not annotation: a
 * marker on the price pane reads as "something happened here", which is a claim about
 * that bar. A tick under the axis says only "one of the analogues is around here".
 *
 * THE CHART IS `split_adj` AND SO ARE THE OVERLAYS (`ADR-021`). The payload states both
 * its `basis` and its `overlayBasis`; if a caller asks for `raw` the API returns no
 * overlays at all, and this refuses to draw any — an SMA200 of 65.80 over an NVDA candle
 * at 1208.88 is what that combination produces.
 *
 * EVERY CHART HAS A TEXT ALTERNATIVE (`§6`): a visually hidden `<figcaption>` stating the
 * range and the net change. A chart is not the only carrier of any fact — and this one is
 * the fact a reader would otherwise have to read off pixels.
 */

export interface ChartBar {
  readonly date: string
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
  readonly volume: number
}

export interface PriceChartProps {
  readonly ticker: string
  readonly bars: readonly ChartBar[]
  readonly basis: 'split_adj' | 'raw'
  readonly overlays?: {
    readonly sma20: readonly (number | null)[]
    readonly sma50: readonly (number | null)[]
    readonly sma200: readonly (number | null)[]
  } | undefined
  /** Episode start dates, marked as ticks on the time axis. */
  readonly analogueDates?: readonly string[]
  readonly height?: number
}

/** `YYYY-MM-DD` to the library's UTC timestamp. No clock is read. */
const toTime = (date: string): UTCTimestamp =>
  (Date.parse(`${date}T00:00:00Z`) / 1000) as UTCTimestamp

const token = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/**
 * `DESIGN_SYSTEM.md §9`: "the chart drops to 240px" on a phone (`UX-005`). Read once at
 * mount, at the same breakpoint the stacked tables use. jsdom has no `matchMedia`, so its
 * absence means desktop.
 */
const defaultHeight = (): number =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 767px)').matches ? 240 : 320

export function PriceChart({
  ticker, bars, basis, overlays, analogueDates = [], height,
}: PriceChartProps): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const chartHeight = height ?? defaultHeight()

  useEffect(() => {
    const element = host.current
    if (element === null || bars.length === 0) return

    const api = createChart(element, {
      height: chartHeight,
      layout: {
        background: { type: ColorType.Solid, color: token('--bg') },
        textColor: token('--text-muted'),
        fontFamily: token('--font-num'),
        fontSize: 11,
      },
      // Horizontal lines only, no verticals (`§6`).
      grid: {
        horzLines: { color: token('--border') },
        vertLines: { visible: false },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: token('--text-muted'), width: 1, style: LineStyle.Dashed, labelBackgroundColor: token('--surface-raised') },
        horzLine: { color: token('--text-muted'), width: 1, style: LineStyle.Dashed, labelBackgroundColor: token('--surface-raised') },
      },
      rightPriceScale: { borderColor: token('--border') },
      timeScale: { borderColor: token('--border') },
    })
    chart.current = api

    const candles = api.addCandlestickSeries({
      upColor: token('--up'),
      downColor: token('--down'),
      // No border, no wick colour variation (`§6`).
      borderVisible: false,
      wickUpColor: token('--up'),
      wickDownColor: token('--down'),
    })
    candles.setData(bars.map((b) => ({
      time: toTime(b.date), open: b.open, high: b.high, low: b.low, close: b.close,
    })))

    const volume = api.addHistogramSeries({
      // ONE colour. See the header: direction is already in the candle.
      color: token('--border-strong'),
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    })
    // 15% of the pane (`§6`).
    api.priceScale('volume').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } })
    volume.setData(bars.map((b) => ({ time: toTime(b.date), value: b.volume })))

    // Overlays only on `split_adj`, and only if the API sent them (`ADR-021`).
    if (overlays !== undefined && basis === 'split_adj') {
      const series = [
        { values: overlays.sma20, opacity: 0.2 },
        { values: overlays.sma50, opacity: 0.4 },
        { values: overlays.sma200, opacity: 0.6 },
      ]
      for (const { values, opacity } of series) {
        // One hue at three opacities, never three hues (`§6`).
        const line = api.addLineSeries({
          color: withOpacity(token('--text-secondary'), opacity),
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        })
        line.setData(
          bars
            .map((b, i) => ({ time: toTime(b.date), value: values[i] }))
            .filter((p): p is { time: UTCTimestamp; value: number } =>
              p.value !== null && p.value !== undefined),
        )
      }
    }

    if (analogueDates.length > 0) {
      const marked = new Set(analogueDates)
      // Chart-level, because `tickMarkFormatter` lives on `TimeScaleOptions` rather than
      // on the `HorzScaleOptions` that `timeScale().applyOptions()` accepts.
      api.applyOptions({
        timeScale: {
          tickMarkFormatter: (time: Time): string => {
            const iso = typeof time === 'number'
              ? new Date(time * 1000).toISOString().slice(0, 10)
              : String(time)
            // A tick, not a flag: the axis says "an analogue is around here" and claims
            // nothing about the bar above it.
            return marked.has(iso) ? `|${iso.slice(0, 7)}` : iso.slice(0, 7)
          },
        },
      })
    }

    api.timeScale().fitContent()
    return () => { api.remove(); chart.current = null }
  }, [bars, basis, overlays, analogueDates, chartHeight])

  const first = bars[0]
  const last = bars[bars.length - 1]
  return (
    <figure className="m-0">
      <div ref={host} className="w-full" data-testid="chart" />
      {/*
        The text alternative (`§6`). Visually hidden, because a sighted reader has the
        chart — but the range and the net change are facts, and a chart is not the only
        carrier of any fact.
      */}
      <figcaption className="sr-only">
        {first === undefined || last === undefined
          ? `Tidak ada bar untuk ${ticker}.`
          : `Grafik ${ticker}, ${count(bars.length)} bar dari ${first.date} sampai ` +
            `${last.date}, seri ${basis === 'raw' ? 'harga mentah' : 'disesuaikan split'}. ` +
            `Tutup ${price(first.close)} menjadi ${price(last.close)}, perubahan bersih ` +
            // Signed, like every other change in this product: a net change with no sign
            // makes the reader infer direction from two prices they have just been told
            // once, in prose.
            `${signedPercent((last.close - first.close) / first.close, 1)}.` +
            (analogueDates.length === 0
              ? ''
              : ` ${count(analogueDates.length)} tanggal analog ditandai pada sumbu waktu.`)}
      </figcaption>
    </figure>
  )
}

/**
 * A token colour at reduced opacity.
 *
 * The tokens are hex, and Lightweight Charts takes any CSS colour string, so this returns
 * `rgba(...)` rather than adding three more tokens for what is one hue at three
 * strengths — `DESIGN_SYSTEM.md §2` keeps the palette closed, and "SMA at 20/40/60%
 * opacity" is a rendering detail, not a new colour.
 */
function withOpacity(hex: string, alpha: number): string {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return hex
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16))
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
