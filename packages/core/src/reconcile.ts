import type { RawBar } from './types.js'

/**
 * Reconciliation against an independent source (DATA-007).
 * See docs/DATA_INTEGRITY.md §5.
 *
 * This is what turns "Tiingo says so" into "we checked". Pure comparison logic: the
 * fetching lives in the job, the judgement lives here and is fully testable.
 */

export interface ReconciliationTolerances {
  readonly close: number
  readonly ohl: number
  readonly volume: number
  readonly adjustedRatio: number
  /**
   * Fraction of RECENT dates that may diverge on close before the ticker FAILS.
   * The recent window is a census — every trading day — so its rate is unbiased.
   */
  readonly maxDivergenceRate: number
  /**
   * Fraction of the OLDER SAMPLE that may diverge before the ticker FAILS.
   *
   * Deliberately looser, and the reason is the sampling design: the sample is ~500
   * recent days plus 200 drawn from decades of history, so an old bar is roughly 40x
   * over-represented. Judging it at the recent threshold turns a handful of 1990s
   * vendor disagreements into a failing grade — WDC has 8 bad bars from 1994-96, which
   * is 4% of its older sample but 0.08% of its 9,995-bar history.
   *
   * Only SYSTEMATIC old divergence should condemn a ticker. GOOGL's convention
   * difference hits 55% of its older sample; WDC's noise hits 4%.
   */
  readonly maxOlderDivergenceRate: number
  /** A single date worse than this is a blocking flag on its own. */
  readonly singleDateBlocking: number
}

export const DEFAULT_TOLERANCES: ReconciliationTolerances = {
  // Same consolidated tape; closes should be near-exact.
  close: 0.001,
  // Slightly looser: intraday extremes are venue-dependent.
  ohl: 0.002,
  // Feeds legitimately differ on what they count as consolidated volume.
  volume: 0.02,
  adjustedRatio: 0.001,
  maxDivergenceRate: 0.005,
  maxOlderDivergenceRate: 0.10,
  singleDateBlocking: 0.05,
}

export interface Divergence {
  readonly date: string
  readonly field: 'close' | 'open' | 'high' | 'low' | 'volume' | 'adjustedRatio'
  readonly ours: number
  readonly theirs: number
  readonly relative: number
}

export interface ReconciliationResult {
  readonly ticker: string
  readonly sampleSize: number
  readonly comparedDates: number
  readonly divergences: readonly Divergence[]
  readonly closeDivergences: number
  readonly volumeDivergences: number
  readonly worst: Divergence | null
  readonly divergenceRate: number
  readonly recentDivergenceRate: number
  readonly olderDivergenceRate: number
  readonly status: 'PASSED' | 'FAILED' | 'SKIPPED'
  readonly blocking: readonly Divergence[]
}

/** Deterministic PRNG (mulberry32) so a sample is reproducible across runs and machines. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Every trading day in the recent window, plus a seeded sample of older history.
 *
 * The seed is fixed so two runs a month apart compare the same historical dates — a
 * rising divergence rate then means the feed is degrading, not that the sample moved.
 */
export function selectSample(
  dates: readonly string[],
  recentFrom: string,
  olderSampleSize = 200,
  seed = 20260908,
): string[] {
  const recent = dates.filter((d) => d >= recentFrom)
  const older = dates.filter((d) => d < recentFrom)
  if (older.length <= olderSampleSize) return [...older, ...recent].sort()

  const rng = seededRandom(seed)
  const picked = new Set<string>()
  // Reservoir-free: draw indices until we have enough. Deterministic given the seed.
  let guard = 0
  while (picked.size < olderSampleSize && guard++ < olderSampleSize * 50) {
    picked.add(older[Math.floor(rng() * older.length)]!)
  }
  return [...picked, ...recent].sort()
}

const relative = (a: number, b: number): number => (b === 0 ? (a === 0 ? 0 : 1) : Math.abs(a - b) / Math.abs(b))

/**
 * Compares our stored bars against a reference source on the sampled dates.
 *
 * The adjusted-close comparison deliberately uses the day-over-day RATIO of adjusted to
 * raw, not the absolute adjusted close. Two vendors anchor and round adjustments
 * differently, so comparing absolute values produces constant false alarms; the ratio
 * isolates the corporate-action handling, which is the thing actually worth checking.
 */
export function reconcile(
  ticker: string,
  ours: readonly RawBar[],
  theirs: readonly RawBar[],
  sample: readonly string[],
  tolerances: ReconciliationTolerances = DEFAULT_TOLERANCES,
  recentFrom?: string,
): ReconciliationResult {
  const ourByDate = new Map(ours.map((b) => [b.date, b]))
  const theirByDate = new Map(theirs.map((b) => [b.date, b]))
  const divergences: Divergence[] = []
  let compared = 0

  const prevAdjRatio = { ours: null as number | null, theirs: null as number | null }

  for (const date of sample) {
    const a = ourByDate.get(date)
    const b = theirByDate.get(date)
    // A date the reference simply lacks is not evidence of disagreement — its coverage
    // is its own problem, and treating absence as a divergence would flag constantly.
    if (!a || !b) continue
    compared++

    const check = (field: Divergence['field'], x: number, y: number, tol: number): void => {
      const rel = relative(x, y)
      if (rel > tol) divergences.push({ date, field, ours: x, theirs: y, relative: rel })
    }
    check('close', a.close, b.close, tolerances.close)
    check('open', a.open, b.open, tolerances.ohl)
    check('high', a.high, b.high, tolerances.ohl)
    check('low', a.low, b.low, tolerances.ohl)
    if (a.volume > 0 && b.volume > 0) check('volume', a.volume, b.volume, tolerances.volume)

    if (a.providerAdjClose != null && b.providerAdjClose != null && a.close > 0 && b.close > 0) {
      const ourRatio = a.providerAdjClose / a.close
      const theirRatio = b.providerAdjClose / b.close
      if (prevAdjRatio.ours !== null && prevAdjRatio.theirs !== null) {
        const ourChange = ourRatio / prevAdjRatio.ours
        const theirChange = theirRatio / prevAdjRatio.theirs
        check('adjustedRatio', ourChange, theirChange, tolerances.adjustedRatio)
      }
      prevAdjRatio.ours = ourRatio
      prevAdjRatio.theirs = theirRatio
    }
  }

  const closeDivs = divergences.filter((d) => d.field === 'close')
  const closeDivergences = closeDivs.length
  const volumeDivergences = divergences.filter((d) => d.field === 'volume').length
  const rate = compared === 0 ? 0 : closeDivergences / compared

  // Split the verdict by regime. The recent window is a census and must be near-perfect;
  // the older sample is over-weighted by design, so only systematic divergence counts.
  const cutoff = recentFrom ?? ''
  const comparedRecent = sample.filter((d) => d >= cutoff && ourByDate.has(d) && theirByDate.has(d)).length
  const comparedOlder = compared - comparedRecent
  const recentDivs = closeDivs.filter((d) => d.date >= cutoff).length
  const olderDivs = closeDivergences - recentDivs
  const recentRate = comparedRecent === 0 ? 0 : recentDivs / comparedRecent
  const olderRate = comparedOlder === 0 ? 0 : olderDivs / comparedOlder
  const worst = divergences.reduce<Divergence | null>(
    (w, d) => (w === null || d.relative > w.relative ? d : w), null,
  )
  const blocking = divergences.filter(
    (d) => d.field !== 'volume' && d.relative > tolerances.singleDateBlocking,
  )

  return {
    ticker,
    sampleSize: sample.length,
    comparedDates: compared,
    divergences,
    closeDivergences,
    volumeDivergences,
    worst,
    divergenceRate: rate,
    recentDivergenceRate: recentRate,
    olderDivergenceRate: olderRate,
    // Two different problems, two different responses.
    //
    // A SYSTEMATIC divergence — many dates, usually a constant ratio — means the feed's
    // convention differs from ours or the series is wrong. That justifies distrusting
    // the whole ticker.
    //
    // An ISOLATED bad bar does not. Tiingo has a phantom 135.60 high for META on
    // 2016-06-02 (the day closed at 118.93); disabling META's entire 3,595-bar history
    // over one bad bar would be a wildly disproportionate response. Those become
    // date-level blocking events instead, recorded in `blocking` and handled per bar.
    //
    // Nothing compared is NOT a pass. Silence is not agreement.
    status: compared === 0 ? 'SKIPPED'
      : recentRate > tolerances.maxDivergenceRate
        || olderRate > tolerances.maxOlderDivergenceRate ? 'FAILED'
      : 'PASSED',
    blocking,
  }
}
