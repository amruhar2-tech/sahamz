import type { IndicatorRow } from './indicators/compute.js'
import type { AdjustedBar } from './types.js'

/**
 * Historical levels (HIST-005). docs/METHODOLOGY.md §8, docs/PRD.md §4.2, ADR-011.
 *
 * THIS MODULE DESCRIBES; IT NEVER INSTRUCTS. PRD1 asked for an entry zone, a preferred
 * entry price, a target, an invalidation level and a risk/reward ratio. All of that is
 * trade advice and none of it ships. What ships is the observation underneath it: prices
 * where this stock has actually stopped before, how many times, and when.
 *
 * The distinction is enforced in the vocabulary. A level has a `position` — `below` or
 * `above` the current price, which is a fact about arithmetic — not a role. There is no
 * `entry`, no `target`, no `stop`, no `signal`, and no field whose name answers "what
 * should I do". `API.md §4` renders `position: 'below'` as `kind: "support"` at the
 * boundary; that is a rendering choice made once, in one place, rather than a judgement
 * baked into the engine.
 *
 * PRICE SCALE, which matters and is easy to get wrong later. Everything here is computed
 * on the SPLIT-ADJUSTED series per §8, and `cum_split_factor` is 1 at the most recent
 * bar, so a level price is expressed in TODAY'S money — the same scale as the current
 * price, which is what makes `distancePercent` meaningful. But `API.md §5` sends RAW
 * prices for the candles. Drawing one of these levels on a raw chart that spans a split
 * will put the line in the wrong place for every pre-split bar. `UI-006` has to convert,
 * or plot levels against the adjusted overlay series rather than the candles.
 */

/** Bars either side of a candidate that must not exceed it. `±5` per §8. */
export const LEVELS_SWING_WINDOW = 5
/**
 * Lookback, in TRADING BARS. §8 says "3 years"; §2 pins the convention that periods are
 * counted in bars rather than calendar days ("252 trading bars, not 365 calendar days"),
 * so three years is 3 × 252. Using calendar dates would make the window length vary with
 * holidays and stop the result being reproducible from a bar count alone.
 */
export const LEVELS_LOOKBACK_BARS = 756
export const LEVELS_MERGE_ATR_MULTIPLE = 1.5
export const LEVELS_MIN_TOUCHES = 3

/**
 * How the merge threshold scales with price. See ADR-015.
 *
 * `relative` (the default) turns `1.5 x ATR14` into the PROPORTION it represents at the
 * current price and applies that proportion at every price level. `absolute` is the
 * original reading of METHODOLOGY.md §8 — one fixed distance in currency for the whole
 * lookback — kept because the decision that replaced it is only meaningful if the losing
 * option can still be run and measured.
 *
 * The two agree exactly at the current price, by construction. They diverge only for
 * swings far from it, which is where the absolute form was measured to fail.
 */
export type MergeScale = 'relative' | 'absolute'
export const LEVELS_MERGE_SCALE: MergeScale = 'relative'

export interface SwingPoint {
  readonly date: string
  readonly price: number
  /** Which extreme this bar was. Descriptive of the bar, not of what to do about it. */
  readonly extreme: 'high' | 'low'
}

export interface HistoricalLevel {
  /** Cluster centroid, split-adjusted, in today's price scale. */
  readonly price: number
  /** Purely positional. `API.md §4` maps below → "support", above → "resistance". */
  readonly position: 'below' | 'above'
  readonly touchCount: number
  readonly firstTouch: string
  readonly lastTouch: string
  /** `(price − current) / current`. Negative below, positive above. */
  readonly distancePercent: number
  /** Every swing that formed this level, so the count is auditable rather than asserted. */
  readonly touches: readonly SwingPoint[]
}

export interface LevelsOptions {
  readonly swingWindow?: number
  readonly lookbackBars?: number
  readonly mergeAtrMultiple?: number
  readonly minTouches?: number
  readonly mergeScale?: MergeScale
}

/**
 * Swing points: a bar whose high is the maximum of its ±`window` neighbourhood, or whose
 * low is the minimum.
 *
 * Bars without a full window on BOTH sides are not swings. That excludes the last
 * `window` bars of the series, which is not an oversight — a swing high is not knowable
 * until enough bars have printed after it to show nothing exceeded it. Treating a recent
 * bar as a confirmed swing would be a small look-ahead of exactly the kind §9 forbids.
 */
export function findSwingPoints(
  bars: readonly AdjustedBar[], window = LEVELS_SWING_WINDOW,
): SwingPoint[] {
  const swings: SwingPoint[] = []
  if (window < 1) throw new Error(`findSwingPoints: window must be >= 1, got ${window}`)

  for (let i = window; i < bars.length - window; i++) {
    const bar = bars[i]!
    let isHigh = true
    let isLow = true
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue
      if (bars[j]!.saHigh > bar.saHigh) isHigh = false
      if (bars[j]!.saLow < bar.saLow) isLow = false
      if (!isHigh && !isLow) break
    }
    // A single bar can be both, on an outside day that dominates its whole window.
    // Both are real touches at different prices, so both are recorded.
    if (isHigh) swings.push({ date: bar.date, price: bar.saHigh, extreme: 'high' })
    if (isLow) swings.push({ date: bar.date, price: bar.saLow, extreme: 'low' })
  }
  return swings
}

interface Cluster {
  readonly members: SwingPoint[]
  centroid: number
}

/**
 * 1-D agglomerative clustering of swing prices, merging while the nearest pair of
 * cluster centroids is closer than `threshold`.
 *
 * In one dimension with centroid linkage the nearest pair is always adjacent once
 * sorted, so the search is over adjacent gaps. Ties merge the lower-priced pair first,
 * which makes the result a function of the input alone — §9 requires the same dataset
 * and model version to produce byte-identical output, and "whichever pair the sort
 * happened to visit first" would not.
 *
 * LINKAGE IS CENTROID, DELIBERATELY. §8 specifies agglomerative clustering with a merge
 * threshold but not the linkage, and the choice is load-bearing. Under single (minimum)
 * linkage a run of prices each just under the threshold apart chains into one cluster
 * spanning many multiples of it — a "level" 16 wide from a threshold of 9, which is a
 * price range wearing a level's clothing and would report a touch count nothing actually
 * earned. Merging to the centroid moves it away from the next candidate and the chain
 * stops on its own. `does not let a chain of small gaps build one enormous level` holds
 * this.
 */
export function clusterSwings(
  swings: readonly SwingPoint[], threshold: number, scale: MergeScale = LEVELS_MERGE_SCALE,
): Cluster[] {
  if (threshold <= 0 || !Number.isFinite(threshold)) {
    throw new Error(`clusterSwings: threshold must be a positive number, got ${threshold}`)
  }
  const clusters: Cluster[] = [...swings]
    .sort((a, b) => a.price - b.price || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((s) => ({ members: [s], centroid: s.price }))

  for (;;) {
    let bestIndex = -1
    let bestGap = Infinity
    for (let i = 0; i + 1 < clusters.length; i++) {
      const low = clusters[i]!.centroid
      const high = clusters[i + 1]!.centroid
      // Under `relative`, the gap is expressed as a fraction of where the two sit, so
      // the same proportion applies at $20 and at $200. Under `absolute` it is currency.
      const gap = scale === 'relative' ? (high - low) / ((high + low) / 2) : high - low
      if (gap < bestGap) { bestGap = gap; bestIndex = i }
    }
    if (bestIndex === -1 || bestGap >= threshold) break

    const left = clusters[bestIndex]!
    const right = clusters[bestIndex + 1]!
    const members = [...left.members, ...right.members]
    clusters.splice(bestIndex, 2, {
      members,
      centroid: members.reduce((total, m) => total + m.price, 0) / members.length,
    })
  }
  return clusters
}

/**
 * Finds the historical levels for a stock.
 *
 * `indicators` must be `computeIndicators(bars)` for the same bars — the merge threshold
 * is `1.5 × ATR14 at the current price`, so it reads the last bar's ATR rather than a
 * long-run average. Returns `[]` rather than guessing when ATR is not yet defined.
 */
export function findHistoricalLevels(
  bars: readonly AdjustedBar[],
  indicators: readonly IndicatorRow[],
  options: LevelsOptions = {},
): HistoricalLevel[] {
  if (bars.length !== indicators.length) {
    throw new Error(`levels: ${bars.length} bars but ${indicators.length} indicator rows`)
  }
  const swingWindow = options.swingWindow ?? LEVELS_SWING_WINDOW
  const lookbackBars = options.lookbackBars ?? LEVELS_LOOKBACK_BARS
  const mergeMultiple = options.mergeAtrMultiple ?? LEVELS_MERGE_ATR_MULTIPLE
  const minTouches = options.minTouches ?? LEVELS_MIN_TOUCHES

  if (bars.length === 0) return []
  const atr14 = indicators[indicators.length - 1]!.atr14
  const currentPrice = bars[bars.length - 1]!.saClose
  // No ATR means no defensible merge threshold. An arbitrary fallback would produce
  // levels that look identical to real ones and are not.
  if (atr14 == null || atr14 <= 0 || currentPrice <= 0) return []

  // Swings are detected over the whole series so that a bar at the start of the lookback
  // window still gets its full ±5 context, then filtered to the window. Detecting only
  // within the window would silently drop the first five bars of it.
  const firstIncluded = Math.max(0, bars.length - lookbackBars)
  const cutoff = bars[firstIncluded]!.date
  const swings = findSwingPoints(bars, swingWindow).filter((s) => s.date >= cutoff)

  // `relative` converts "1.5 x ATR14" into the fraction of price it represents TODAY,
  // then applies that fraction everywhere. At the current price the two forms are the
  // same number; away from it, only the relative one stays a level rather than a region.
  const mergeScale = options.mergeScale ?? LEVELS_MERGE_SCALE
  const absolute = mergeMultiple * atr14
  const clusters = clusterSwings(
    swings, mergeScale === 'relative' ? absolute / currentPrice : absolute, mergeScale)

  return clusters
    .filter((c) => c.members.length >= minTouches)
    .map((c): HistoricalLevel => {
      const dates = c.members.map((m) => m.date).sort()
      return {
        price: c.centroid,
        position: c.centroid < currentPrice ? 'below' : 'above',
        touchCount: c.members.length,
        firstTouch: dates[0]!,
        lastTouch: dates[dates.length - 1]!,
        distancePercent: (c.centroid - currentPrice) / currentPrice,
        touches: [...c.members].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      }
    })
    // §8 step 3: rank by touch count, then recency. Price breaks the remaining ties so
    // the ordering is total and the output is reproducible.
    .sort((a, b) =>
      b.touchCount - a.touchCount ||
      (a.lastTouch < b.lastTouch ? 1 : a.lastTouch > b.lastTouch ? -1 : 0) ||
      a.price - b.price)
}
