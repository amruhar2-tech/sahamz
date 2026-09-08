import type { AdjustedBar } from '../types.js'
import {
  atr, bollinger, ema, historicalVolatility, macd, obv,
  relativeVolume, roc, rollingMax, rollingMin, rsi, sma,
} from './index.js'

/**
 * Computes every indicator for a series (IND-003).
 *
 * ALL ON THE SPLIT-ADJUSTED SERIES (docs/METHODOLOGY.md §1). Running these on raw prices
 * would put a 10:1 split discontinuity through every moving average and momentum reading.
 */

export interface IndicatorRow {
  readonly date: string
  readonly sma20: number | null
  readonly sma50: number | null
  readonly sma200: number | null
  readonly ema20: number | null
  readonly ema50: number | null
  readonly rsi14: number | null
  readonly macd: number | null
  readonly macdSignal: number | null
  readonly macdHist: number | null
  readonly atr14: number | null
  readonly hv30: number | null
  readonly bbUpper: number | null
  readonly bbMiddle: number | null
  readonly bbLower: number | null
  readonly obv: number | null
  readonly rvol: number | null
  readonly roc21: number | null
  readonly roc63: number | null
  readonly high252: number | null
  readonly low252: number | null
}

export function computeIndicators(bars: readonly AdjustedBar[]): IndicatorRow[] {
  const close = bars.map((b) => b.saClose)
  const high = bars.map((b) => b.saHigh)
  const low = bars.map((b) => b.saLow)
  const volume = bars.map((b) => b.saVolume)

  const s20 = sma(close, 20), s50 = sma(close, 50), s200 = sma(close, 200)
  const e20 = ema(close, 20), e50 = ema(close, 50)
  const r14 = rsi(close, 14)
  const m = macd(close)
  const a14 = atr(high, low, close, 14)
  const hv = historicalVolatility(close, 30)
  const bb = bollinger(close, 20, 2)
  const o = obv(close, volume)
  const rv = relativeVolume(volume, 50)
  const r21 = roc(close, 21), r63 = roc(close, 63)
  // 52-week extremes use the true intraday range, not closes: a high the price touched
  // is a high, whether or not it closed there.
  const h252 = rollingMax(high, 252), l252 = rollingMin(low, 252)

  return bars.map((bar, i) => ({
    date: bar.date,
    sma20: s20[i] ?? null, sma50: s50[i] ?? null, sma200: s200[i] ?? null,
    ema20: e20[i] ?? null, ema50: e50[i] ?? null,
    rsi14: r14[i] ?? null,
    macd: m.macd[i] ?? null, macdSignal: m.signal[i] ?? null, macdHist: m.histogram[i] ?? null,
    atr14: a14[i] ?? null, hv30: hv[i] ?? null,
    bbUpper: bb.upper[i] ?? null, bbMiddle: bb.middle[i] ?? null, bbLower: bb.lower[i] ?? null,
    obv: o[i] ?? null, rvol: rv[i] ?? null,
    roc21: r21[i] ?? null, roc63: r63[i] ?? null,
    high252: h252[i] ?? null, low252: l252[i] ?? null,
  }))
}

export interface OutcomeRow {
  readonly date: string
  readonly horizon: number
  readonly fwdReturnSa: number
  readonly fwdReturnTa: number
  readonly maxFwdGain: number
  readonly maxFwdDraw: number
  readonly touchUp5: boolean
  readonly touchUp10: boolean
  readonly touchDn5: boolean
  readonly touchDn10: boolean
  readonly endUp0: boolean
  readonly endUp5: boolean
  readonly endUp10: boolean
  readonly endDn5: boolean
  readonly endDn10: boolean
  readonly endDate: string
}

/**
 * Forward outcomes (IND-004). See docs/METHODOLOGY.md §5.1 and DATA_MODEL.md §4.
 *
 * A row is produced ONLY when the full horizon is realised in the data. Its existence is
 * therefore the implementation of "the outcome is fully realised" — a join downstream,
 * not a filter someone has to remember.
 *
 * TOUCH uses the split-adjusted intraday high/low: "did it get there at any point".
 * ENDING uses the close at t+H: "was it there at the end". These are different questions
 * with different answers and are never interchangeable.
 *
 * Only fwdReturnTa uses the total-return series.
 */
export function computeOutcomes(bars: readonly AdjustedBar[], horizon: number): OutcomeRow[] {
  const out: OutcomeRow[] = []
  for (let i = 0; i + horizon < bars.length; i++) {
    const start = bars[i]!
    const end = bars[i + horizon]!
    if (start.saClose <= 0 || start.taClose <= 0) continue

    let maxHigh = -Infinity
    let minLow = Infinity
    for (let j = i + 1; j <= i + horizon; j++) {
      const b = bars[j]!
      if (b.saHigh > maxHigh) maxHigh = b.saHigh
      if (b.saLow < minLow) minLow = b.saLow
    }

    const maxGain = maxHigh / start.saClose - 1
    const maxDraw = minLow / start.saClose - 1
    const endRet = end.saClose / start.saClose - 1

    out.push({
      date: start.date,
      horizon,
      fwdReturnSa: endRet,
      fwdReturnTa: end.taClose / start.taClose - 1,
      // Clamped at 0: the forward window starts the day AFTER, so a gap can leave the
      // running max below the start price. A negative "max gain" would violate the
      // database CHECK and, more importantly, is not what the field means.
      maxFwdGain: Math.max(maxGain, 0),
      maxFwdDraw: Math.min(maxDraw, 0),
      touchUp5: maxGain >= 0.05,
      touchUp10: maxGain >= 0.10,
      touchDn5: maxDraw <= -0.05,
      touchDn10: maxDraw <= -0.10,
      endUp0: endRet > 0,
      endUp5: endRet >= 0.05,
      endUp10: endRet >= 0.10,
      endDn5: endRet <= -0.05,
      endDn10: endRet <= -0.10,
      endDate: end.date,
    })
  }
  return out
}

export const HORIZONS = [7, 14, 30, 60] as const
