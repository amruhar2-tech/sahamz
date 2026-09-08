import { describe, expect, it } from 'vitest'
import { atr, bollinger, ema, historicalVolatility, macd, obv, relativeVolume, rma, roc, rollingMax, rollingMin, rsi, sma, trueRange } from './index.js'

/**
 * IND-002 — reference vectors.
 *
 * The RSI block below is the canonical Wilder / StockCharts worked example, reproduced
 * in countless texts and used by TradingView's own documentation. It is EXTERNAL to
 * everything in this repository, which is what makes it evidence rather than a
 * restatement of our own assumptions.
 */
const WILDER_CLOSES = [
  44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
  45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64,
  46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57,
  43.42, 42.66, 43.13,
]

/**
 * Full-precision RSI(14) from index 14 onward, computed by an INDEPENDENT
 * implementation written straight from Wilder's definition in a different language.
 * This is the committed reference vector — IND-002 requires a 1e-6 match.
 */
const WILDER_RSI_EXACT = [
  70.4641350211, 66.2496185536, 66.4809418347, 69.3468531629,
  66.2947126589, 57.9150206701, 62.8807183100, 63.2087887183,
  56.0115847895, 62.3399293109, 54.6709713777, 50.3868151951,
  40.0194237913, 41.4926354042, 41.9024296785, 45.4994972387,
  37.3227783134, 33.0904825727, 37.7887719821,
]

/**
 * The same values as they appear in published tables, rounded. Kept as a SEPARATE,
 * external sanity check: it guards against both implementations sharing a conceptual
 * error, which a self-written reference cannot catch on its own.
 *
 * Tolerance is 0.05 because published tables round at intermediate steps, so late values
 * drift by up to ~0.04 from an unrounded computation. That drift is the tables', not ours.
 */
const WILDER_RSI_PUBLISHED = [
  70.464, 66.249, 66.480, 69.346, 66.295, 57.915, 62.880, 63.209,
  56.012, 62.348, 54.711, 50.428, 39.989, 41.487, 41.887, 45.463,
  37.316, 33.099, 37.783,
]

describe('RSI against the canonical Wilder example (IND-002)', () => {
  const out = rsi(WILDER_CLOSES, 14)

  it('is undefined before index 14', () => {
    for (let i = 0; i < 14; i++) expect(out[i], `index ${i}`).toBeNull()
  })

  it('matches the reference vector to 1e-6 (IND-002 acceptance)', () => {
    for (let i = 0; i < WILDER_RSI_EXACT.length; i++) {
      expect(out[14 + i], `index ${14 + i}`).toBeCloseTo(WILDER_RSI_EXACT[i]!, 6)
    }
  })

  it('agrees with the externally published table within its rounding', () => {
    for (let i = 0; i < WILDER_RSI_PUBLISHED.length; i++) {
      expect(Math.abs(out[14 + i]! - WILDER_RSI_PUBLISHED[i]!), `index ${14 + i}`).toBeLessThan(0.05)
    }
  })

  /**
   * The trap this whole task exists for. Wilder's RMA(n) behaves like an EMA of period
   * 2n-1, so an EMA-based RSI is not slightly off — it is a different indicator. This
   * asserts the difference is large enough to notice, so a regression to EMA cannot
   * hide inside a loose tolerance.
   */
  it('is materially different from an EMA-based RSI', () => {
    const gains: number[] = [], losses: number[] = []
    for (let i = 1; i < WILDER_CLOSES.length; i++) {
      const d = WILDER_CLOSES[i]! - WILDER_CLOSES[i - 1]!
      gains.push(Math.max(d, 0)); losses.push(Math.max(-d, 0))
    }
    const eg = ema(gains, 14), el = ema(losses, 14)
    const emaRsi = eg.map((g, i) => (g == null || el[i] == null || el[i] === 0 ? null : 100 - 100 / (1 + g / el[i]!)))
    const last = emaRsi[emaRsi.length - 1]!
    const ours = out[out.length - 1]!
    expect(Math.abs(ours - last)).toBeGreaterThan(1)
  })
})

describe('smoothing variants are not interchangeable', () => {
  const v = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 10)

  it('RMA(n) tracks EMA(2n-1), confirming Wilder is implemented not approximated', () => {
    const a = rma(v, 14), b = ema(v, 27)
    // Same family, so they converge; identical would mean one is mislabelled.
    expect(Math.abs(a[59]! - b[59]!)).toBeLessThan(0.5)
    expect(a[59]).not.toBe(b[59])
  })

  it('EMA is seeded with SMA(n), not with the first value', () => {
    const e = sma(v, 10), m = ema(v, 10)
    expect(m[9]).toBeCloseTo(e[9]!, 12)     // first EMA value IS the SMA
    expect(m[8]).toBeNull()
  })

  it('RMA is seeded with SMA(n) too', () => {
    expect(rma(v, 10)[9]).toBeCloseTo(sma(v, 10)[9]!, 12)
  })
})

describe('Bollinger uses POPULATION standard deviation', () => {
  const closes = [10, 12, 11, 13, 14, 12, 11, 15, 16, 14, 13, 12, 11, 13, 15, 16, 17, 15, 14, 13]

  it('matches a hand-computed population sigma', () => {
    const { middle, upper, lower } = bollinger(closes, 20, 2)
    const mean = closes.reduce((a, b) => a + b, 0) / 20
    const pop = Math.sqrt(closes.reduce((a, c) => a + (c - mean) ** 2, 0) / 20)
    expect(middle[19]).toBeCloseTo(mean, 10)
    expect(upper[19]).toBeCloseTo(mean + 2 * pop, 10)
    expect(lower[19]).toBeCloseTo(mean - 2 * pop, 10)
  })

  it('is NOT the sample form — the difference is ~2.6% of band width at n=20', () => {
    const { upper, middle } = bollinger(closes, 20, 2)
    const mean = closes.reduce((a, b) => a + b, 0) / 20
    const sample = Math.sqrt(closes.reduce((a, c) => a + (c - mean) ** 2, 0) / 19)
    const sampleUpper = mean + 2 * sample
    expect(upper[19]).not.toBeCloseTo(sampleUpper, 6)
    const widthRatio = (sampleUpper - middle[19]!) / (upper[19]! - middle[19]!)
    expect(widthRatio).toBeCloseTo(Math.sqrt(20 / 19), 6)
  })
})

describe('historical volatility uses the SAMPLE form, deliberately unlike Bollinger', () => {
  it('matches a hand computation on log returns, annualised', () => {
    const closes = [100, 102, 101, 103, 105, 104]
    const hv = historicalVolatility(closes, 5)
    const lr: number[] = []
    for (let i = 1; i < closes.length; i++) lr.push(Math.log(closes[i]! / closes[i - 1]!))
    const mean = lr.reduce((a, b) => a + b, 0) / 5
    const sd = Math.sqrt(lr.reduce((a, x) => a + (x - mean) ** 2, 0) / 4)
    expect(hv[5]).toBeCloseTo(sd * Math.sqrt(252), 10)
  })
})

describe('ATR', () => {
  const high = [48.70, 48.72, 48.90, 48.87, 48.82, 49.05, 49.20, 49.35, 49.92, 50.19, 50.12, 49.66, 49.88, 50.19, 50.36]
  const low = [47.79, 48.14, 48.39, 48.37, 48.24, 48.64, 48.94, 48.86, 49.50, 49.87, 49.20, 48.90, 49.43, 49.73, 49.26]
  const close = [48.16, 48.61, 48.75, 48.63, 48.74, 49.03, 49.07, 49.32, 49.91, 50.13, 49.53, 49.50, 49.75, 50.03, 50.31]

  it('uses high-low for the first True Range, having no predecessor', () => {
    expect(trueRange(high, low, close)[0]).toBeCloseTo(48.70 - 47.79, 10)
  })

  it('includes the previous close in later True Ranges', () => {
    const tr = trueRange(high, low, close)
    expect(tr[1]).toBeCloseTo(Math.max(48.72 - 48.14, Math.abs(48.72 - 48.16), Math.abs(48.14 - 48.16)), 10)
  })

  it('seeds with the mean of the first n True Ranges', () => {
    const tr = trueRange(high, low, close)
    const seed = tr.slice(0, 14).reduce((a, b) => a + b, 0) / 14
    expect(atr(high, low, close, 14)[13]).toBeCloseTo(seed, 10)
  })

  it('is null before it has a full window', () => {
    const a = atr(high, low, close, 14)
    for (let i = 0; i < 13; i++) expect(a[i]).toBeNull()
  })
})

describe('MACD', () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 5) * 8 + i * 0.1)

  it('is null until the slow EMA exists, then equals fast minus slow', () => {
    const { macd: line } = macd(closes)
    expect(line[24]).toBeNull()
    expect(line[25]).not.toBeNull()
    expect(line[40]).toBeCloseTo(ema(closes, 12)[40]! - ema(closes, 26)[40]!, 10)
  })

  /** Seeding the signal EMA over a null-padded array would feed it garbage. */
  it('seeds the signal on the first 9 REAL MACD values, not on padding', () => {
    const { macd: line, signal, histogram } = macd(closes)
    expect(signal[32]).toBeNull()
    expect(signal[33]).not.toBeNull()
    const first9 = line.slice(25, 34).map((v) => v!)
    expect(signal[33]).toBeCloseTo(first9.reduce((a, b) => a + b, 0) / 9, 10)
    expect(histogram[33]).toBeCloseTo(line[33]! - signal[33]!, 10)
  })
})

describe('volume and position indicators', () => {
  it('OBV accumulates by direction and ignores unchanged closes', () => {
    const o = obv([10, 11, 11, 9, 12], [100, 200, 300, 400, 500])
    expect(o).toEqual([0, 200, 200, -200, 300])
  })

  it('relative volume is volume over its own average', () => {
    const v = [100, 100, 100, 100, 300]
    expect(relativeVolume(v, 4)![4]).toBeCloseTo(300 / 150, 10)
  })

  it('ROC is a fractional change over n bars', () => {
    expect(roc([100, 110, 121], 2)[2]).toBeCloseTo(0.21, 10)
    expect(roc([100, 110, 121], 2)[1]).toBeNull()
  })

  it('rolling extremes span exactly n bars', () => {
    const v = [5, 3, 8, 1, 9, 2]
    expect(rollingMax(v, 3)).toEqual([null, null, 8, 8, 9, 9])
    expect(rollingMin(v, 3)).toEqual([null, null, 3, 1, 1, 1])
  })

  it('the rolling window drops values that age out', () => {
    // The 9 at index 0 must not survive past index 2 with n=3.
    expect(rollingMax([9, 1, 1, 1], 3)).toEqual([null, null, 9, 1])
  })
})

describe('warm-up is null, never zero and never forward-filled', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i)
  it.each([
    ['sma', sma(closes, 20), 19],
    ['ema', ema(closes, 20), 19],
    ['rsi', rsi(closes, 14), 14],
    ['roc', roc(closes, 21), 21],
  ])('%s is null up to its first defined index', (_n, series, first) => {
    for (let i = 0; i < first; i++) expect(series[i]).toBeNull()
    expect(series[first]).not.toBeNull()
  })

  it('returns all-null rather than throwing when the series is too short', () => {
    expect(sma([1, 2], 20).every((v) => v === null)).toBe(true)
    expect(rsi([1, 2], 14).every((v) => v === null)).toBe(true)
    expect(ema([], 20)).toEqual([])
  })
})
