import { clusterBootstrap, type EdgeCluster } from './edgeinterval.js'
import { EVIDENCE_PUBLISH_MIN } from './evidence.js'

/**
 * Does the published base rate's `n_eff = ⌊N/H⌋` hold for its outcomes? (BACK-011)
 * `ADR-020`, `ADR-022`, `METHODOLOGY.md §5.2`. **PRE-REGISTERED — every constant and every
 * reading rule below was committed before the first run against production outcomes.**
 *
 * WHY. The base rate is the product's headline number (`ADR-018`), and its interval is a
 * Wilson interval on `⌊N/H⌋` disjoint outcome windows. `ADR-020` justified that unit by
 * overlap: two `H`-bar windows `H` bars apart share no bar. `BACK-010` then found the
 * same unit too short for EDGE, because an edge has no outcome window. Outcomes do have
 * one, so `ADR-020`'s argument applies to them — but not completely. Disjoint windows can
 * still be dependent when the process that generates them persists: volatility regimes,
 * which make a ±5% touch more likely for months at a time, are the known mechanism.
 * `ADR-020` names this exact measurement as what would change `⌊N/H⌋`.
 *
 * WHAT IS MEASURED, per stock × horizon × outcome flag, over the eligible pool the
 * product publishes from (same `eligibleCandidates`, same query date):
 *
 *   - `sePublished = √(p̂(1 − p̂) / ⌊N/H⌋)`, the standard error the published Wilson
 *     interval's width rests on;
 *   - the block-bootstrap SE of the day-weighted mean, with the pool cut in bar order into
 *     disjoint blocks of `L = H, 2H, 4H` days — the `clusterBootstrap` `BACK-010` uses, so
 *     there is one bootstrap in this repository, not two.
 *
 * Blocks of `H` reproduce `ADR-020`'s own unit. If outcomes are independent beyond `H`,
 * the SE stops growing past `L = H` and stays at or below `sePublished`; if they are not,
 * it keeps growing, and `SE(4H) / sePublished` is by how much the published interval is
 * too narrow — at least.
 *
 * THE READING RULES, FIXED BEFORE THE RUN:
 *   R1. **Nothing published changes in this task.** The point estimates are checked to
 *       be identical to `publishableBaseRates`, and no interval is altered.
 *   R2. Per surface, with `G₄` the number of `4H` blocks and `noise = 2/√(2(G₄ − 1))` —
 *       two standard errors of an SE estimated from `G₄` blocks, `BACK-010`'s yardstick:
 *         · the published interval is TOO NARROW when `SE(4H)/sePublished − 1 > noise`;
 *         · dependence extends BEYOND H when `SE(4H)/SE(H) − 1 > noise`.
 *       Fewer than `BASE_RATE_CHECK_MIN_BLOCKS` blocks at `4H` and the surface is not
 *       measurable. It is reported as such, never dropped.
 *   R3. Per horizon, the finding is DECLARED when more than half of that horizon's
 *       measurable surfaces are too narrow. A majority, not a count against a chosen
 *       threshold: with 108 surfaces per horizon, one test in ~40 fires by chance alone,
 *       and a majority is far outside that.
 *   R4. A declared horizon goes to an ADR, and **how** to widen the published interval is
 *       the owner's decision — this task measures, it does not change the product. An
 *       undeclared horizon keeps `⌊N/H⌋`, and that is published as a negative result.
 *   R5. One pass, seed `BASE_RATE_CHECK_SEED`, `BASE_RATE_CHECK_REPLICATES` replicates.
 *       Changing any constant after the result is the search `G3` exists to catch;
 *       `baserate-dependence.test.ts` pins them.
 */

export const BASE_RATE_CHECK_REPLICATES = 10_000
export const BASE_RATE_CHECK_SEED = 0
/** Block lengths as multiples of `H`. The first is `ADR-020`'s unit; R2 reads the last. */
export const BASE_RATE_CHECK_MULTIPLIERS: readonly number[] = Object.freeze([1, 2, 4])
/** `METHODOLOGY.md §7`: nothing is estimated from fewer than ten independent units. */
export const BASE_RATE_CHECK_MIN_BLOCKS = EVIDENCE_PUBLISH_MIN

export interface BlockPoint {
  readonly multiplier: number
  readonly blockLength: number
  readonly blocks: number
  /** `null` below `BASE_RATE_CHECK_MIN_BLOCKS`. */
  readonly se: number | null
}

export interface BaseRateDependence {
  readonly horizon: number
  readonly n: number
  readonly nEff: number
  /** Day-weighted: true flags / `n`, the same arithmetic as `pointInTimeBaseRates`. */
  readonly pHat: number
  /** `√(p̂(1 − p̂)/n_eff)`. `null` when `n_eff` is 0. */
  readonly sePublished: number | null
  readonly points: readonly BlockPoint[]
  /** `SE(4H) / SE(H)`. */
  readonly beyondRatio: number | null
  /** `SE(4H) / sePublished`. Above 1 + noise: the published interval is too narrow. */
  readonly understatement: number | null
  readonly noise: number | null
  readonly dependenceBeyondH: boolean | null
  readonly publishedTooNarrow: boolean | null
}

/** Disjoint blocks of `blockLength` consecutive pool days, in bar order. */
function blocksOf(flags: readonly boolean[], blockLength: number): EdgeCluster[] {
  const clusters: EdgeCluster[] = []
  for (let start = 0; start < flags.length; start += blockLength) {
    let sum = 0
    const end = Math.min(flags.length, start + blockLength)
    for (let i = start; i < end; i++) if (flags[i]) sum++
    clusters.push({ block: clusters.length, ticker: null, sum, count: end - start })
  }
  return clusters
}

/**
 * The whole pre-registered measurement for one surface.
 *
 * `flags` must be the eligible pool's outcome flags IN BAR ORDER — block position is
 * the only thing this function knows about time.
 */
export function baseRateDependence(
  flags: readonly boolean[], horizon: number,
  seed: number = BASE_RATE_CHECK_SEED, replicates: number = BASE_RATE_CHECK_REPLICATES,
): BaseRateDependence {
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new Error(`baseRateDependence: horizon must be a positive integer, got ${horizon}`)
  }
  if (flags.length === 0) throw new Error('baseRateDependence: an empty pool has no base rate')

  const n = flags.length
  let hits = 0
  for (const flag of flags) if (flag) hits++
  const pHat = hits / n
  const nEff = Math.floor(n / horizon)
  const sePublished = nEff === 0 ? null : Math.sqrt((pHat * (1 - pHat)) / nEff)

  const points = BASE_RATE_CHECK_MULTIPLIERS.map((multiplier): BlockPoint => {
    const blockLength = horizon * multiplier
    const clusters = blocksOf(flags, blockLength)
    return {
      multiplier, blockLength, blocks: clusters.length,
      se: clusters.length >= BASE_RATE_CHECK_MIN_BLOCKS
        ? clusterBootstrap(clusters, seed, replicates).se : null,
    }
  })

  const atH = points[0]!
  const coarsest = points[points.length - 1]!
  const noise = coarsest.se === null ? null : 2 / Math.sqrt(2 * (coarsest.blocks - 1))
  const beyondRatio = coarsest.se !== null && atH.se !== null && atH.se > 0 ? coarsest.se / atH.se : null
  const understatement = coarsest.se !== null && sePublished !== null && sePublished > 0
    ? coarsest.se / sePublished : null

  return {
    horizon, n, nEff, pHat, sePublished, points, beyondRatio, understatement, noise,
    dependenceBeyondH: beyondRatio === null || noise === null ? null : beyondRatio - 1 > noise,
    publishedTooNarrow: understatement === null || noise === null ? null : understatement - 1 > noise,
  }
}

export interface HorizonVerdict {
  readonly horizon: number
  readonly surfaces: number
  readonly measurable: number
  readonly tooNarrow: number
  readonly beyondH: number
  readonly medianUnderstatement: number | null
  /** R3: more than half of the measurable surfaces are too narrow. */
  readonly declared: boolean
}

/** R3, over every surface of one horizon. */
export function horizonVerdict(horizon: number, results: readonly BaseRateDependence[]): HorizonVerdict {
  const measurable = results.filter((r) => r.publishedTooNarrow !== null)
  const tooNarrow = measurable.filter((r) => r.publishedTooNarrow === true).length
  const ratios = measurable.map((r) => r.understatement!).sort((a, b) => a - b)
  const median = ratios.length === 0 ? null
    : ratios.length % 2 === 1 ? ratios[(ratios.length - 1) / 2]!
      : (ratios[ratios.length / 2 - 1]! + ratios[ratios.length / 2]!) / 2
  return {
    horizon,
    surfaces: results.length,
    measurable: measurable.length,
    tooNarrow,
    beyondH: results.filter((r) => r.dependenceBeyondH === true).length,
    medianUnderstatement: median,
    declared: measurable.length > 0 && tooNarrow > measurable.length / 2,
  }
}
