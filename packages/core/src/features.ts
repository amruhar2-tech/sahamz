import type { AdjustedBar } from './types.js'
import type { IndicatorRow } from './indicators/compute.js'

/**
 * The ten similarity features (HIST-001). See docs/METHODOLOGY.md §3.
 *
 * Two things here decide whether the whole product is honest.
 *
 * ONE — the percentile mapping is POINT-IN-TIME. The percentile of a value at date t is
 * its rank among that same stock's values on dates <= t ONLY. Ranking against the full
 * history includes the future, and that leak is invisible: the numbers stay in [0,1],
 * the charts look right, and apparent backtest results IMPROVE. `expandingPercentileRank`
 * streams strictly forward so a future value cannot be reached, structurally rather than
 * by discipline. HIST-002 hardens and proves this; HIST-006 tries to break it.
 *
 * TWO — a feature row exists only where every one of the ten is computable. A missing
 * row means "not eligible", which is exactly the semantics the similarity search needs,
 * so there is no null handling in the hot path (docs/DATA_MODEL.md §3). Nothing is
 * defaulted, forward-filled, or zeroed to make a row appear.
 *
 * All inputs are the SPLIT-ADJUSTED series, matching the indicators (METHODOLOGY.md §1).
 */

/** The ten features of METHODOLOGY.md §3, each in [0,1], plus its bar ordinal. */
export interface FeatureRow {
  readonly date: string
  /** RSI(14)/100 */
  readonly fMomentum: number
  /** percentile of close/SMA50 - 1 */
  readonly fTrendMid: number
  /** percentile of close/SMA200 - 1 */
  readonly fTrendLong: number
  /** percentile of SMA50/SMA200 - 1 */
  readonly fTrendStruct: number
  /** percentile of ROC(21) */
  readonly fRetShort: number
  /** percentile of ROC(63) */
  readonly fRetMid: number
  /** percentile of ln(RVOL) */
  readonly fVolume: number
  /** percentile of ATR(14)/close */
  readonly fVolatility: number
  /** (close - low252)/(high252 - low252), clamped */
  readonly fPos52w: number
  /** (close - BB_lower)/(BB_upper - BB_lower), clamped */
  readonly fBbPos: number
  /**
   * ORDINAL OF THIS BAR IN THE STOCK'S FULL HISTORY, 1-BASED. The first bar ever
   * recorded for the stock is 1, so METHODOLOGY.md §4 condition 2 — "at least the 500th
   * bar" — is literally `bar_index >= 500`. It counts price bars, not feature rows:
   * the 500 exists to give the expanding percentile window enough history to be stable,
   * and that history is bars, not eligible dates.
   */
  readonly barIndex: number
}

/** The seven features that are percentile-ranked, in vector order. */
export const RANKED_FEATURES = [
  'fTrendMid', 'fTrendLong', 'fTrendStruct', 'fRetShort', 'fRetMid', 'fVolume', 'fVolatility',
] as const

/** All ten, in the order the distance metric uses them (METHODOLOGY.md §3). */
export const FEATURE_KEYS = [
  'fMomentum', 'fTrendMid', 'fTrendLong', 'fTrendStruct', 'fRetShort',
  'fRetMid', 'fVolume', 'fVolatility', 'fPos52w', 'fBbPos',
] as const

export type FeatureKey = (typeof FEATURE_KEYS)[number]

/**
 * The version stamped on every stored feature row, and part of every cache key
 * (`ARCHITECTURE.md §4`) and every stored prediction (`METHODOLOGY.md §12`).
 *
 * It lives HERE, beside `FEATURE_KEYS` and `FEATURE_WEIGHTS_V1`, because it versions
 * them: `§12` says to bump it "when the feature set, mapping, or weights change", all
 * three of which are defined in this package. It used to live in `packages/jobs`, which
 * meant `packages/api` had to depend on the whole ingestion stack — providers, `pg`, the
 * CLI — to name the feature set in a response. `ADR-016` kept it at `features-v1`.
 */
export const FEATURE_VERSION = 'features-v1'

/**
 * A percentile mapping: raw series in, `[0,1]` series out, aligned 1:1, nulls preserved.
 *
 * Exists as a named type ONLY so the leakage tests can drive a deliberately leaky
 * implementation through the whole feature pipeline and watch it fail (HIST-002). No
 * production caller passes one — `computeFeatures` defaults to the correct ranker and
 * `features.test.ts` asserts that default. If you are reaching for this parameter
 * outside a test, you are about to leak the future into the feature vector.
 */
export type PercentileRanker = (values: readonly (number | null)[]) => (number | null)[]

/**
 * Expanding-window percentile rank: `count(values <= v among dates <= t) / count(dates <= t)`,
 * exactly as specified in METHODOLOGY.md §3.1.
 *
 * THE WINDOW ENDS AT t AND INCLUDES IT. Including t is what makes the result well
 * defined on the very first observation (rank 1/1 = 1.0) and keeps every output in
 * (0, 1] — never 0, which would be indistinguishable from a genuine minimum.
 *
 * NULL INPUTS DO NOT JOIN THE POOL and produce a null output. The pool for a feature is
 * every date <= t at which that raw quantity exists — not every date, and not only the
 * dates that end up eligible. Ranking only among eligible dates would make the first
 * eligible row's percentile 1.0 for every feature by construction, which is an artefact,
 * not a measurement.
 *
 * IMPLEMENTATION: a sorted array with binary insertion. Chosen over a Fenwick tree for
 * auditability, not by accident. A Fenwick tree needs its value space coordinate-
 * compressed up front, which means touching every value in the series before ranking
 * any of them — the exact shape of a look-ahead leak, even though the counts it
 * produces are identical. This version can be read once and seen to be forward-only:
 * `seen` holds only values already streamed past, so there is no code path by which a
 * value from t+1 can influence the rank at t.
 *
 * Complexity, stated honestly: the binary search is O(log n) but the insertion shifts
 * the tail, so the total is O(n^2) element moves — asymptotically the same as a naive
 * rescan, with a constant several orders of magnitude smaller because the shift is a
 * memmove rather than an interpreted filter. Measured: 7 features over 6,000 bars in
 * 6ms against 500ms for the rescan; 24ms at 12,000 bars, 46ms on a strictly descending
 * series, which is the worst case for insertion.
 *
 * That is comfortably inside budget and it is why the Fenwick trade never arises: the
 * deepest history in the universe is INTC at 11,713 bars, and the ranker runs once per
 * full series at compute time, never per request. Revisit only if a single ticker's
 * history passes roughly 100k bars. The two tests under `efficiency` in
 * features.leakage.test.ts hold this.
 */
export function expandingPercentileRank(values: readonly (number | null)[]): (number | null)[] {
  const out = new Array<number | null>(values.length).fill(null)
  const seen: number[] = []
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (v == null || !Number.isFinite(v)) continue
    // Upper bound: the count of stored values <= v. Ties count as "<=", so identical
    // readings share the same rank rather than depending on insertion order.
    let lo = 0
    let hi = seen.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (seen[mid]! <= v) lo = mid + 1
      else hi = mid
    }
    seen.splice(lo, 0, v)
    // After the insertion, `lo + 1` values are <= v and `seen.length` is the pool size.
    out[i] = (lo + 1) / seen.length
  }
  return out
}

/** Raw, pre-mapping values of the seven ranked features, aligned 1:1 with the bars. */
interface RawSeries {
  readonly fTrendMid: (number | null)[]
  readonly fTrendLong: (number | null)[]
  readonly fTrendStruct: (number | null)[]
  readonly fRetShort: (number | null)[]
  readonly fRetMid: (number | null)[]
  readonly fVolume: (number | null)[]
  readonly fVolatility: (number | null)[]
}

/** Guards every division and every logarithm. A non-finite feature is not a feature. */
function ratio(numerator: number | null, denominator: number | null): number | null {
  if (numerator == null || denominator == null || denominator === 0) return null
  const v = numerator / denominator
  return Number.isFinite(v) ? v : null
}

function clamp01(value: number | null): number | null {
  if (value == null || !Number.isFinite(value)) return null
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/**
 * Builds the feature rows for one stock's full history.
 *
 * `indicators` must be the output of `computeIndicators` for the SAME bars, aligned by
 * index — passing them in rather than recomputing guarantees the numbers stored in
 * `features` are the numbers stored in `indicators`, not a second, subtly different
 * evaluation of the same definitions.
 *
 * `options.rank` is a test seam and nothing else — see `PercentileRanker`.
 */
export function computeFeatures(
  bars: readonly AdjustedBar[],
  indicators: readonly IndicatorRow[],
  options: { readonly rank?: PercentileRanker } = {},
): FeatureRow[] {
  const rank = options.rank ?? expandingPercentileRank
  if (bars.length !== indicators.length) {
    throw new Error(`features: ${bars.length} bars but ${indicators.length} indicator rows`)
  }

  const n = bars.length
  const raw: RawSeries = {
    fTrendMid: new Array<number | null>(n).fill(null),
    fTrendLong: new Array<number | null>(n).fill(null),
    fTrendStruct: new Array<number | null>(n).fill(null),
    fRetShort: new Array<number | null>(n).fill(null),
    fRetMid: new Array<number | null>(n).fill(null),
    fVolume: new Array<number | null>(n).fill(null),
    fVolatility: new Array<number | null>(n).fill(null),
  }
  const pos52w = new Array<number | null>(n).fill(null)
  const bbPos = new Array<number | null>(n).fill(null)
  const momentum = new Array<number | null>(n).fill(null)

  for (let i = 0; i < n; i++) {
    const ind = indicators[i]!
    const close = bars[i]!.saClose
    if (close <= 0 || !Number.isFinite(close)) continue

    const rsi = ind.rsi14
    momentum[i] = rsi == null ? null : rsi / 100

    const r1 = ratio(close, ind.sma50)
    raw.fTrendMid[i] = r1 == null ? null : r1 - 1
    const r2 = ratio(close, ind.sma200)
    raw.fTrendLong[i] = r2 == null ? null : r2 - 1
    const r3 = ratio(ind.sma50, ind.sma200)
    raw.fTrendStruct[i] = r3 == null ? null : r3 - 1

    raw.fRetShort[i] = ind.roc21
    raw.fRetMid[i] = ind.roc63

    // ln(RVOL). RVOL is a ratio of volumes, so it is 0 only on a zero-volume bar and
    // ln(0) is not a volume regime — it is a halted session.
    const rvol = ind.rvol
    raw.fVolume[i] = rvol == null || rvol <= 0 ? null : Math.log(rvol)

    raw.fVolatility[i] = ratio(ind.atr14, close)

    // A zero-width 52-week range or a zero-width Bollinger band means position within it
    // is undefined. Undefined is a missing row, not 0.5 — inventing a midpoint would
    // put a fabricated number into the distance metric.
    const { high252, low252, bbUpper, bbLower } = ind
    pos52w[i] = high252 == null || low252 == null
      ? null
      : clamp01(ratio(close - low252, high252 - low252))
    bbPos[i] = bbUpper == null || bbLower == null
      ? null
      : clamp01(ratio(close - bbLower, bbUpper - bbLower))
  }

  const ranked = {
    fTrendMid: rank(raw.fTrendMid),
    fTrendLong: rank(raw.fTrendLong),
    fTrendStruct: rank(raw.fTrendStruct),
    fRetShort: rank(raw.fRetShort),
    fRetMid: rank(raw.fRetMid),
    fVolume: rank(raw.fVolume),
    fVolatility: rank(raw.fVolatility),
  }

  const out: FeatureRow[] = []
  for (let i = 0; i < n; i++) {
    const row = {
      fMomentum: momentum[i],
      fTrendMid: ranked.fTrendMid[i],
      fTrendLong: ranked.fTrendLong[i],
      fTrendStruct: ranked.fTrendStruct[i],
      fRetShort: ranked.fRetShort[i],
      fRetMid: ranked.fRetMid[i],
      fVolume: ranked.fVolume[i],
      fVolatility: ranked.fVolatility[i],
      fPos52w: pos52w[i],
      fBbPos: bbPos[i],
    }
    // Every feature or no row. This is the eligibility rule of METHODOLOGY.md §2/§3 and
    // it is the only place it is applied.
    if (FEATURE_KEYS.some((k) => row[k] == null)) continue
    out.push({
      date: bars[i]!.date,
      ...(row as { [K in FeatureKey]: number }),
      barIndex: i + 1,
    })
  }
  return out
}
