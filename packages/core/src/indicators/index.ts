/**
 * Technical indicators (IND-001). Exact variants pinned in docs/METHODOLOGY.md §2.
 *
 * THE VARIANT IS THE WHOLE POINT.
 *
 * The most common way this class of system goes quietly wrong is smoothing choice. RSI
 * built on an EMA instead of Wilder's RMA produces entirely reasonable-looking numbers
 * that sit 3-5% off every chart the user will compare against, forever, with no symptom.
 * Same for Bollinger built on a sample rather than a population standard deviation.
 *
 * Every function here is pure and returns an array aligned 1:1 with its input, with
 * `null` during warm-up. `null` means "not computable yet" — never 0, never a
 * forward-filled previous value. A zero would flow into the feature vector and be
 * indistinguishable from a real reading.
 */

type Series = readonly number[]
type Result = (number | null)[]

const filled = (n: number): Result => new Array<number | null>(n).fill(null)

/** Simple moving average. Defined from index n-1. */
export function sma(values: Series, n: number): Result {
  const out = filled(values.length)
  if (n <= 0 || values.length < n) return out
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!
    if (i >= n) sum -= values[i - n]!
    if (i >= n - 1) out[i] = sum / n
  }
  return out
}

/**
 * Exponential moving average, alpha = 2/(n+1).
 *
 * SEEDED WITH SMA(n) AT INDEX n-1, not with the first value. Seeding from the first
 * observation leaves a transient that takes several n to decay and shifts every early
 * reading. This is what TradingView's ta.ema does.
 */
export function ema(values: Series, n: number): Result {
  const out = filled(values.length)
  if (n <= 0 || values.length < n) return out
  const alpha = 2 / (n + 1)
  let seed = 0
  for (let i = 0; i < n; i++) seed += values[i]!
  let prev = seed / n
  out[n - 1] = prev
  for (let i = n; i < values.length; i++) {
    prev = alpha * values[i]! + (1 - alpha) * prev
    out[i] = prev
  }
  return out
}

/**
 * Wilder's smoothing (RMA): alpha = 1/n, seeded with SMA(n).
 *
 * NOT an EMA. Wilder's RMA with period n behaves like an EMA of period 2n-1, so
 * substituting one for the other is not a rounding difference — it is a different
 * indicator wearing the same name.
 */
export function rma(values: Series, n: number): Result {
  const out = filled(values.length)
  if (n <= 0 || values.length < n) return out
  let seed = 0
  for (let i = 0; i < n; i++) seed += values[i]!
  let prev = seed / n
  out[n - 1] = prev
  for (let i = n; i < values.length; i++) {
    prev = (prev * (n - 1) + values[i]!) / n
    out[i] = prev
  }
  return out
}

/**
 * Relative Strength Index, Wilder's method.
 *
 * Gains and losses begin at index 1 (each needs a predecessor), and the RMA seeds on the
 * first n of those, so RSI is first defined at index n. All-gains gives 100; all-losses
 * gives 0.
 */
export function rsi(closes: Series, n = 14): Result {
  const out = filled(closes.length)
  if (closes.length <= n) return out

  const gains: number[] = []
  const losses: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i]! - closes[i - 1]!
    gains.push(Math.max(change, 0))
    losses.push(Math.max(-change, 0))
  }

  const avgGain = rma(gains, n)
  const avgLoss = rma(losses, n)
  for (let i = 0; i < gains.length; i++) {
    const g = avgGain[i], l = avgLoss[i]
    if (g === null || g === undefined || l === null || l === undefined) continue
    // A zero average loss means no down-closes in the window: RSI is 100 by definition,
    // not a division by zero.
    out[i + 1] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
  }
  return out
}

/** True Range. The first bar has no predecessor, so it is high - low. */
export function trueRange(high: Series, low: Series, close: Series): number[] {
  const out = new Array<number>(high.length)
  out[0] = high[0]! - low[0]!
  for (let i = 1; i < high.length; i++) {
    const prevClose = close[i - 1]!
    out[i] = Math.max(
      high[i]! - low[i]!,
      Math.abs(high[i]! - prevClose),
      Math.abs(low[i]! - prevClose),
    )
  }
  return out
}

/** Average True Range — Wilder's RMA of True Range. Defined from index n-1. */
export function atr(high: Series, low: Series, close: Series, n = 14): Result {
  if (high.length === 0) return []
  return rma(trueRange(high, low, close), n)
}

export interface MacdResult {
  readonly macd: Result
  readonly signal: Result
  readonly histogram: Result
}

/**
 * MACD(12, 26, 9).
 *
 * The signal line is an EMA of the MACD line, which does not exist before index 25. So
 * the signal EMA seeds on the first 9 REAL MACD values and is first defined at index 33
 * — running it over a null-padded array would seed it with garbage.
 */
export function macd(closes: Series, fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const emaFast = ema(closes, fast)
  const emaSlow = ema(closes, slow)
  const macdLine: Result = filled(closes.length)
  for (let i = 0; i < closes.length; i++) {
    const f = emaFast[i], s = emaSlow[i]
    if (f == null || s == null) continue
    macdLine[i] = f - s
  }

  const firstReal = macdLine.findIndex((v) => v !== null)
  const signal: Result = filled(closes.length)
  const histogram: Result = filled(closes.length)
  if (firstReal !== -1) {
    const compact = macdLine.slice(firstReal) as number[]
    const sig = ema(compact, signalPeriod)
    for (let i = 0; i < sig.length; i++) {
      const v = sig[i]
      if (v == null) continue
      signal[firstReal + i] = v
      histogram[firstReal + i] = compact[i]! - v
    }
  }
  return { macd: macdLine, signal, histogram }
}

export interface BollingerResult {
  readonly upper: Result
  readonly middle: Result
  readonly lower: Result
}

/**
 * Bollinger Bands(20, 2).
 *
 * POPULATION standard deviation — divide by N, not N-1. TradingView uses population;
 * using the sample form widens every band by a factor of sqrt(N/(N-1)), about 2.6% at
 * N=20. Visible on a chart, and enough to move any band-position feature.
 */
export function bollinger(closes: Series, n = 20, k = 2): BollingerResult {
  const middle = sma(closes, n)
  const upper: Result = filled(closes.length)
  const lower: Result = filled(closes.length)

  for (let i = n - 1; i < closes.length; i++) {
    const mean = middle[i]
    if (mean == null) continue
    let sumSq = 0
    for (let j = i - n + 1; j <= i; j++) sumSq += (closes[j]! - mean) ** 2
    const sd = Math.sqrt(sumSq / n)          // population: / n
    upper[i] = mean + k * sd
    lower[i] = mean - k * sd
  }
  return { upper, middle, lower }
}

/**
 * Annualised historical volatility over n bars.
 *
 * SAMPLE standard deviation (N-1) of daily LOG returns, times sqrt(252). Sample rather
 * than population here because this estimates the volatility of a process from a
 * sample of it — the opposite of Bollinger, where the window IS the population being
 * described. The two conventions are genuinely different and both are deliberate.
 */
export function historicalVolatility(closes: Series, n = 30, annualise = 252): Result {
  const out = filled(closes.length)
  const logReturns: number[] = []
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1]! <= 0 || closes[i]! <= 0) { logReturns.push(0); continue }
    logReturns.push(Math.log(closes[i]! / closes[i - 1]!))
  }
  if (logReturns.length < n) return out

  for (let i = n - 1; i < logReturns.length; i++) {
    let sum = 0
    for (let j = i - n + 1; j <= i; j++) sum += logReturns[j]!
    const mean = sum / n
    let sumSq = 0
    for (let j = i - n + 1; j <= i; j++) sumSq += (logReturns[j]! - mean) ** 2
    out[i + 1] = Math.sqrt(sumSq / (n - 1)) * Math.sqrt(annualise)   // sample: / (n-1)
  }
  return out
}

/** On-Balance Volume. Cumulative from the first bar; unchanged on an unchanged close. */
export function obv(closes: Series, volumes: Series): Result {
  const out = filled(closes.length)
  if (closes.length === 0) return out
  let total = 0
  out[0] = 0
  for (let i = 1; i < closes.length; i++) {
    if (closes[i]! > closes[i - 1]!) total += volumes[i]!
    else if (closes[i]! < closes[i - 1]!) total -= volumes[i]!
    out[i] = total
  }
  return out
}

/** Relative volume: volume divided by its own n-bar simple average. */
export function relativeVolume(volumes: Series, n = 50): Result {
  const avg = sma(volumes, n)
  const out = filled(volumes.length)
  for (let i = 0; i < volumes.length; i++) {
    const a = avg[i]
    if (a == null || a === 0) continue
    out[i] = volumes[i]! / a
  }
  return out
}

/** Rate of change over n bars: close/close[n] - 1. Defined from index n. */
export function roc(closes: Series, n: number): Result {
  const out = filled(closes.length)
  for (let i = n; i < closes.length; i++) {
    const base = closes[i - n]!
    if (base === 0) continue
    out[i] = closes[i]! / base - 1
  }
  return out
}

/**
 * Rolling extreme over n TRADING BARS — not 365 calendar days.
 *
 * 252 bars is the convention for "52-week", and using calendar days instead would make
 * the window length vary with holidays.
 */
export function rollingMax(values: Series, n: number): Result {
  return rollingExtreme(values, n, true)
}

export function rollingMin(values: Series, n: number): Result {
  return rollingExtreme(values, n, false)
}

function rollingExtreme(values: Series, n: number, wantMax: boolean): Result {
  const out = filled(values.length)
  if (n <= 0) return out
  // Monotonic deque of indices: O(1) amortised per bar rather than O(n).
  const deque: number[] = []
  for (let i = 0; i < values.length; i++) {
    while (deque.length > 0 && deque[0]! <= i - n) deque.shift()
    const v = values[i]!
    while (deque.length > 0) {
      const back = values[deque[deque.length - 1]!]!
      if (wantMax ? back <= v : back >= v) deque.pop()
      else break
    }
    deque.push(i)
    if (i >= n - 1) out[i] = values[deque[0]!]!
  }
  return out
}
