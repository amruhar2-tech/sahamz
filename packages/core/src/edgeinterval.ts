import { mulberry32 } from './benchmarks.js'
import { EVIDENCE_PUBLISH_MIN } from './evidence.js'
import { Z_95 } from './wilson.js'

/**
 * The interval around a backtest's MEAN edge (BACK-010). docs/METHODOLOGY.md §10,
 * `ADR-020` §3. **PRE-REGISTERED — every constant and every reading rule below was fixed
 * in source and committed before the first run against stored predictions.**
 *
 * WHY THIS NEEDS ITS OWN MACHINERY. `backtest_metrics.mean_edge` is a plain mean over
 * hundreds of thousands of stored predictions, and those are not independent
 * observations: prediction dates are five bars apart (`§9`) while horizons run to sixty,
 * the nine cells of one date share one analogue set, and the twelve tickers co-move
 * (`§11.3`). An interval computed as if every row were independent is the `n` versus
 * `n_eff` error of `§5.2` committed one level up — which is why the columns were left
 * `NULL` rather than filled with it (`BACK-005`).
 *
 * THE UNIT IS `ADR-020`'s AND IS NOT RE-DECIDED HERE: the disjoint `H`-bar window within a
 * ticker. Three implementation details the ADR did not address are fixed here instead:
 *
 *   1. **The time axis is the union of the run's own tickers' bar dates**, and a block is
 *      `⌊dayIndex / L⌋` on it — a pure function of the date, like the era grid, so blocks
 *      never re-cut as bars are appended. The union rather than the quorum calendar so
 *      that every prediction date is on the axis by construction: nothing is dropped.
 *   2. **A row pooling several horizons uses the LONGEST one**, `L = max H`. A 60-bar
 *      outcome window at `t` overlaps every shorter-horizon prediction inside it, so a
 *      shorter block would split one dependent stretch into several "independent" ones.
 *   3. **A block is shared across tickers.** Each ticker's slice of a block is still its
 *      own disjoint `L`-bar window, as `ADR-020` says; they are resampled TOGETHER because
 *      `§11.3` documents that these names co-move, and resampling them independently
 *      would treat twelve correlated series as twelve independent ones. The
 *      ticker-independent variant is computed anyway and reported, so the size of that
 *      choice is visible rather than argued.
 *
 * THE METHOD. A cluster (block) bootstrap: draw `G` blocks with replacement, take
 * `Σ edge / Σ count` over the draw, repeat `EDGE_CI_REPLICATES` times, and read the 2.5th
 * and 97.5th percentiles. Percentile, not normal-theory, so a skewed replicate
 * distribution is reported as skewed. The draw is `mulberry32` seeded from
 * `backtest_runs.config.seed`, so the interval is reproducible from stored configuration
 * alone (`§9`), exactly as `BACK-006`'s random benchmark is.
 *
 * THE GATE. Fewer than `EDGE_CI_MIN_CLUSTERS` blocks and no interval is published: the
 * columns stay `NULL` and the report says why. It is `METHODOLOGY.md §7`'s own threshold,
 * reused rather than invented — a bootstrap over nine blocks is a claim from nine
 * observations, and `§7` publishes nothing on fewer than ten.
 *
 * WHAT IS REPORTED BESIDE THE INTERVAL, AND NEVER STORED IN ITS PLACE:
 *   - the naive interval on `N` (`mean ± 1.96·s/√N`), and the width ratio against it —
 *     `BACK-010`'s acceptance is that the honest interval is wider and the ratio printed;
 *   - the bootstrap SE at `2L` and `4L`. **Why this is here.** `ADR-020` justified the
 *     unit by outcome windows that stop sharing a bar after `H` bars. An edge has no
 *     outcome window — `p̂ − base rate` is computed entirely from data before `t` — so its
 *     dependence comes from how slowly the features move, which nothing bounds at `H`.
 *     `ADR-020` names exactly this as what would change its answer: *"a measured
 *     demonstration that ⌊N/H⌋ is the wrong design effect for this data."* This is that
 *     measurement, pre-registered, so it cannot be chosen after the fact;
 *   - the same interval with blocks resampled per ticker (detail 3 above).
 *
 * THE READING RULES, FIXED BEFORE THE RUN:
 *   R1. The stored interval is the percentile bootstrap at `L` (the `ADR-020` unit). No
 *       diagnostic replaces it in this task.
 *   R2. An interval NARROWER than the naive one, or one that excludes its own point
 *       estimate, is treated as a defect until explained, and the job refuses to store.
 *   R3. Dependence beyond the block is declared when `SE(4L) / SE(L) − 1` exceeds
 *       `2 / √(2·(G₄ₗ − 1))` — two standard errors of an SE estimated from `G₄ₗ` blocks,
 *       the noise yardstick of the coarser estimate, not a chosen threshold. When it
 *       fires on the pooled row, the stored interval understates the uncertainty and that
 *       is published as a finding, with the `4L` SE beside it; amending `ADR-020` is the
 *       owner's decision, not this job's.
 *   R4. An interval excluding zero means the conditional estimate sits systematically
 *       above or below the base rate. **It is not evidence of information** — that is
 *       skill's job (`§10`), and a first-moment offset can arise from episode-weighting
 *       `p̂` against a day-weighted base rate alone. **No result here reopens `ADR-018`.**
 *   R5. Across the 63 partition rows, the count whose interval excludes zero is reported
 *       against the ~5% a 95% interval excludes by chance. No single cell doing so is
 *       reported as a finding (`§11.4`).
 *   R6. One pass, published whatever it says. Changing any constant below after seeing a
 *       result is the search `G3` exists to catch.
 *
 * Nothing here knows about the database or the calendar source: it takes observations
 * carrying a day index and returns numbers, so `edgeinterval.test.ts` can prove each
 * property on fixtures where the right answer is known.
 */

/** Bootstrap replicates. Monte-Carlo error on an SE is ~1/√(2B) ≈ 0.7% at this size. */
export const EDGE_CI_REPLICATES = 10_000
/** Two-sided coverage of the stored interval, matching every other interval here. */
export const EDGE_CI_LEVEL = 0.95
/** `METHODOLOGY.md §7`: nothing is published on fewer than ten independent units. */
export const EDGE_CI_MIN_CLUSTERS = EVIDENCE_PUBLISH_MIN
/** Coarser blocks for the dependence check (R3). The rule reads the LAST one. */
export const EDGE_CI_SENSITIVITY_MULTIPLIERS: readonly number[] = Object.freeze([2, 4])

/** One stored prediction, reduced to what the interval needs. */
export interface EdgeObservation {
  readonly edge: number
  readonly horizon: number
  readonly ticker: string
  /** Position of the prediction date on the time axis — see `tradingDayIndex`. */
  readonly dayIndex: number
}

/**
 * `'calendar'` resamples a block across every ticker together (the stored interval);
 * `'ticker'` resamples each ticker's slice of a block on its own (a diagnostic).
 */
export type ClusterScheme = 'calendar' | 'ticker'

export interface EdgeCluster {
  readonly block: number
  /** `null` under the calendar scheme, where a block holds every ticker. */
  readonly ticker: string | null
  readonly sum: number
  readonly count: number
}

/**
 * The time axis: date → position. Refuses a date that is not on it, rather than rounding
 * it to a neighbour — a prediction with no position would otherwise land in some block
 * by accident.
 */
export function tradingDayIndex(tradingDays: readonly string[]): (date: string) => number {
  const index = new Map<string, number>()
  tradingDays.forEach((day, i) => {
    if (i > 0 && day <= tradingDays[i - 1]!) {
      throw new Error(`tradingDayIndex: the axis must be ascending and unique, got ${day} after ${tradingDays[i - 1]}`)
    }
    index.set(day, i)
  })
  return (date) => {
    const position = index.get(date)
    if (position === undefined) {
      throw new Error(`tradingDayIndex: ${date} is not on the time axis`)
    }
    return position
  }
}

/** `L` for a partition: its longest horizon (detail 2 above). */
export function blockLengthOf(observations: readonly EdgeObservation[]): number {
  if (observations.length === 0) throw new Error('blockLengthOf: no observations')
  let longest = 0
  for (const { horizon } of observations) {
    if (!Number.isInteger(horizon) || horizon < 1) {
      throw new Error(`blockLengthOf: horizon must be a positive integer, got ${horizon}`)
    }
    if (horizon > longest) longest = horizon
  }
  return longest
}

/**
 * Group observations into disjoint blocks of `blockLength` days. Sorted by block, then
 * ticker, so the bootstrap's draw is a function of the data and the seed only — the order
 * the rows arrived in cannot change which block a draw picks.
 */
export function edgeClusters(
  observations: readonly EdgeObservation[], blockLength: number, scheme: ClusterScheme,
): EdgeCluster[] {
  if (!Number.isInteger(blockLength) || blockLength < 1) {
    throw new Error(`edgeClusters: blockLength must be a positive integer, got ${blockLength}`)
  }
  const groups = new Map<string, { block: number; ticker: string | null; sum: number; count: number }>()
  for (const o of observations) {
    if (!Number.isFinite(o.edge)) throw new Error(`edgeClusters: edge must be finite, got ${o.edge}`)
    if (!Number.isInteger(o.dayIndex) || o.dayIndex < 0) {
      throw new Error(`edgeClusters: dayIndex must be a non-negative integer, got ${o.dayIndex}`)
    }
    const block = Math.floor(o.dayIndex / blockLength)
    const ticker = scheme === 'ticker' ? o.ticker : null
    const key = ticker === null ? String(block) : `${block} ${ticker}`
    const group = groups.get(key)
    if (group) {
      group.sum += o.edge
      group.count += 1
    } else {
      groups.set(key, { block, ticker, sum: o.edge, count: 1 })
    }
  }
  return [...groups.values()].sort((a, b) =>
    a.block - b.block || ((a.ticker ?? '') < (b.ticker ?? '') ? -1 : (a.ticker ?? '') > (b.ticker ?? '') ? 1 : 0))
}

export interface BootstrapInterval {
  readonly low: number
  readonly high: number
  /** Standard deviation of the replicate means. */
  readonly se: number
}

/**
 * Percentile cluster bootstrap of `Σ sum / Σ count`.
 *
 * The percentile convention is nearest-rank and symmetric: with `B` replicates sorted
 * ascending and `tail = round(B · (1 − level) / 2)`, the bounds are replicates `tail` and
 * `B − 1 − tail` (0-based) — 250 and 9,749 at the pre-registered size.
 */
export function clusterBootstrap(
  clusters: readonly EdgeCluster[], seed: number,
  replicates: number = EDGE_CI_REPLICATES, level: number = EDGE_CI_LEVEL,
): BootstrapInterval {
  if (clusters.length === 0) throw new Error('clusterBootstrap: no clusters to resample')
  if (!Number.isInteger(seed)) throw new Error(`clusterBootstrap: seed must be an integer, got ${seed}`)
  if (!Number.isInteger(replicates) || replicates < 2) {
    throw new Error(`clusterBootstrap: replicates must be an integer ≥ 2, got ${replicates}`)
  }
  const tail = Math.round((replicates * (1 - level)) / 2)
  if (tail < 1 || 2 * tail >= replicates) {
    throw new Error(`clusterBootstrap: ${replicates} replicates cannot resolve a ${level} interval`)
  }

  const g = clusters.length
  const sums = Float64Array.from(clusters, (c) => c.sum)
  const counts = Float64Array.from(clusters, (c) => c.count)
  const next = mulberry32(seed)
  const stats = new Float64Array(replicates)
  for (let r = 0; r < replicates; r++) {
    let sum = 0
    let count = 0
    for (let i = 0; i < g; i++) {
      const pick = Math.floor(next() * g)
      sum += sums[pick]!
      count += counts[pick]!
    }
    stats[r] = sum / count
  }

  let mean = 0
  for (let r = 0; r < replicates; r++) mean += stats[r]!
  mean /= replicates
  let squares = 0
  for (let r = 0; r < replicates; r++) squares += (stats[r]! - mean) ** 2

  stats.sort()
  return { low: stats[tail]!, high: stats[replicates - 1 - tail]!, se: Math.sqrt(squares / (replicates - 1)) }
}

/**
 * The interval every retail backtest would print: `mean ± 1.96 · s / √N`, every row an
 * independent observation. **Computed only to be compared against** — it is the wrong
 * interval, and the ratio to it is how much the independence assumption would overstate.
 */
export function naiveEdgeInterval(edges: readonly number[]): BootstrapInterval {
  if (edges.length < 2) throw new Error('naiveEdgeInterval: needs at least two observations')
  const n = edges.length
  const mean = edges.reduce((t, e) => t + e, 0) / n
  const variance = edges.reduce((t, e) => t + (e - mean) ** 2, 0) / (n - 1)
  const se = Math.sqrt(variance / n)
  return { low: mean - Z_95 * se, high: mean + Z_95 * se, se }
}

export interface SensitivityPoint {
  readonly multiplier: number
  readonly blockLength: number
  readonly clusters: number
  /** `null` when this block length leaves fewer than `EDGE_CI_MIN_CLUSTERS` blocks. */
  readonly se: number | null
}

export interface EdgeIntervalReport {
  readonly n: number
  readonly mean: number
  readonly blockLength: number
  readonly clusters: number
  /** What `edge_ci_low` / `edge_ci_high` hold. `null` below the gate. */
  readonly interval: { readonly low: number; readonly high: number } | null
  readonly se: number | null
  readonly naive: BootstrapInterval
  /** Width of the stored interval over the naive one's. */
  readonly widthRatio: number | null
  readonly containsZero: boolean | null
  readonly containsMean: boolean | null
  readonly sensitivity: readonly SensitivityPoint[]
  /** `SE` at the coarsest block over `SE` at `L` (R3). */
  readonly sensitivityRatio: number | null
  /** `2 / √(2·(G − 1))` at the coarsest block — what the ratio must beat (R3). */
  readonly sensitivityNoise: number | null
  readonly dependenceBeyondBlock: boolean | null
  /** Blocks resampled per ticker rather than together (detail 3). */
  readonly tickerIndependent: { readonly clusters: number; readonly se: number | null }
}

/** The whole pre-registered procedure for one partition. */
export function edgeInterval(
  observations: readonly EdgeObservation[], seed: number,
  replicates: number = EDGE_CI_REPLICATES,
): EdgeIntervalReport {
  if (observations.length < 2) throw new Error('edgeInterval: needs at least two observations')
  const edges = observations.map((o) => o.edge)
  const mean = edges.reduce((t, e) => t + e, 0) / edges.length
  const blockLength = blockLengthOf(observations)

  const seOf = (clusters: readonly EdgeCluster[]): number | null =>
    clusters.length >= EDGE_CI_MIN_CLUSTERS ? clusterBootstrap(clusters, seed, replicates).se : null

  const primary = edgeClusters(observations, blockLength, 'calendar')
  const boot = primary.length >= EDGE_CI_MIN_CLUSTERS
    ? clusterBootstrap(primary, seed, replicates) : null
  const naive = naiveEdgeInterval(edges)
  const naiveWidth = naive.high - naive.low

  const sensitivity = EDGE_CI_SENSITIVITY_MULTIPLIERS.map((multiplier): SensitivityPoint => {
    const clusters = edgeClusters(observations, blockLength * multiplier, 'calendar')
    return { multiplier, blockLength: blockLength * multiplier, clusters: clusters.length, se: seOf(clusters) }
  })
  const coarsest = sensitivity[sensitivity.length - 1]!
  const sensitivityRatio = boot !== null && boot.se > 0 && coarsest.se !== null
    ? coarsest.se / boot.se : null
  const sensitivityNoise = coarsest.se !== null ? 2 / Math.sqrt(2 * (coarsest.clusters - 1)) : null

  const perTicker = edgeClusters(observations, blockLength, 'ticker')

  return {
    n: observations.length,
    mean,
    blockLength,
    clusters: primary.length,
    interval: boot === null ? null : { low: boot.low, high: boot.high },
    se: boot === null ? null : boot.se,
    naive,
    widthRatio: boot === null || naiveWidth === 0 ? null : (boot.high - boot.low) / naiveWidth,
    containsZero: boot === null ? null : boot.low <= 0 && 0 <= boot.high,
    containsMean: boot === null ? null : boot.low <= mean && mean <= boot.high,
    sensitivity,
    sensitivityRatio,
    sensitivityNoise,
    dependenceBeyondBlock: sensitivityRatio === null || sensitivityNoise === null
      ? null : sensitivityRatio - 1 > sensitivityNoise,
    tickerIndependent: { clusters: perTicker.length, se: seOf(perTicker) },
  }
}
