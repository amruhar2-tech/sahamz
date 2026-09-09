import type { EpisodeStatistics } from './episodes.js'

/**
 * Wilson score interval (PROB-002). See docs/METHODOLOGY.md §5.3.
 *
 * WHY WILSON AND NOT THE NORMAL APPROXIMATION. The textbook `p̂ ± z√(p̂(1−p̂)/n)`
 * leaves `[0,1]` at the edges and collapses to zero width when `p̂` is 0 or 1 — it says
 * "0%, and I am certain" from four observations. Our regime is exactly that regime:
 * `METHODOLOGY.md §4` expects `n` in the 40–250 range, and PLTR returns `n_eff = 4`.
 *
 * THE FAILURE THIS FILE EXISTS TO PREVENT is not getting the algebra wrong — that shows
 * up immediately. It is computing the interval on `n` instead of `n_eff`. The result is
 * a narrower interval, on the same point estimate, that looks more authoritative and is
 * wrong by roughly √H. `METHODOLOGY.md §5.3` prints both for the same data:
 *
 *     n_eff = 41  →  48,7% – 76,9%     "between a coin flip and quite likely"
 *     n     = 187 →  56,9% – 70,5%     "confidently better than even"
 *
 * The second is the one almost every retail tool prints. Both are committed as test
 * vectors so a regression toward it fails loudly rather than silently narrowing every
 * claim in the product.
 *
 * `episodeInterval` is what the product calls, and it takes no sample-size parameter at
 * all — it reads `nEff` off the statistics itself, so there is nothing for `n` to be
 * passed into. `wilsonInterval` is the bare formula, kept general because a reference
 * table is stated in terms of `n`, and it is not on the publishing path.
 */

export interface Interval {
  readonly low: number
  readonly high: number
}

/**
 * 95%, and pinned at exactly 1.96 because `METHODOLOGY.md §5.3` pins it — not at the
 * true normal quantile 1.959964. The difference is ~4e-5 on a bound; using the sharper
 * value would make the doc's printed intervals unreproducible, and the doc is the
 * contract that the public `/methodology` page is a translation of.
 */
export const Z_95 = 1.96

/**
 * The interval as printed in `METHODOLOGY.md §5.3`:
 *
 *     center = (p̂ + z²/2n) / (1 + z²/n)
 *     half   = z/(1 + z²/n) · √( p̂(1−p̂)/n + z²/4n² )
 *
 * `pHat` need not be `k/n`. Ours is the mean over episode success rates (§5.2), which
 * is generally not a ratio of integers, and the formula does not require it to be.
 */
export function wilsonInterval(pHat: number, n: number, z: number = Z_95): Interval {
  if (!Number.isFinite(pHat) || pHat < 0 || pHat > 1) {
    throw new Error(`wilsonInterval: pHat must be in [0,1], got ${pHat}`)
  }
  if (!Number.isFinite(n) || n <= 0) {
    // Not an interval of width 1 and not [0,0] — with no observations there is no
    // interval, and inventing one would be inventing evidence.
    throw new Error(`wilsonInterval: n must be positive, got ${n}`)
  }
  if (!Number.isFinite(z) || z <= 0) {
    throw new Error(`wilsonInterval: z must be positive, got ${z}`)
  }

  const zz = z * z
  const denominator = 1 + zz / n
  const center = (pHat + zz / (2 * n)) / denominator
  const half = (z / denominator) * Math.sqrt((pHat * (1 - pHat)) / n + zz / (4 * n * n))

  // TWO PROPERTIES HOLD EXACTLY IN REAL ARITHMETIC and only to within an ulp in doubles:
  // the bounds lie inside [0,1], and the interval contains p̂ (the score statistic is 0
  // at p₀ = p̂, so p̂ can never be excluded). Both are violated in the last bit at the
  // edges, in both directions, because `centre` and `half` are algebraically equal there
  // but are computed down different expression trees. Measured at p̂ = 0:
  //
  //     n = 1     low = -5.6e-17        n = 41    low = +6.9e-18
  //     n = 21    high(p̂=1) = 0.9999999999999999      n = 5  high(p̂=1) = 1.0000000000000002
  //
  // So the bounds are snapped to the properties they are guaranteed to have. This moves
  // a value by at most an ulp and only ever toward the guarantee; a discrepancy larger
  // than `ARTEFACT` is not rounding and is refused rather than quietly tidied into
  // looking correct. Downstream can then rely on `low ≤ p̂ ≤ high` without a tolerance.
  return {
    low: bound(center - half, pHat, 'low'),
    high: bound(center + half, pHat, 'high'),
  }
}

const ARTEFACT = 1e-9

function bound(value: number, pHat: number, which: 'low' | 'high'): number {
  if (value < -ARTEFACT || value > 1 + ARTEFACT) {
    throw new Error(`wilsonInterval: ${which} bound ${value} is outside [0,1] by more than rounding`)
  }
  const contains = which === 'low' ? value <= pHat + ARTEFACT : value >= pHat - ARTEFACT
  if (!contains) {
    throw new Error(`wilsonInterval: ${which} bound ${value} excludes p̂ = ${pHat} by more than rounding`)
  }
  const inUnit = Math.min(1, Math.max(0, value))
  return which === 'low' ? Math.min(inUnit, pHat) : Math.max(inUnit, pHat)
}

/**
 * The interval the product publishes, on `n_eff`.
 *
 * There is deliberately no sample-size parameter. `n` and `n_eff` are both sitting on
 * `EpisodeStatistics`, and a function that accepted a number would accept the wrong one
 * — so this reads `nEff` itself and the choice is made once, here, rather than at every
 * call site (`ADR-007`, and `METHODOLOGY.md §5.2`: "Every confidence interval uses
 * `n_eff`, never `n`").
 *
 * `null` when there is nothing to estimate from. Not `[0,1]`, which would be a claim of
 * total ignorance dressed as a measurement, and not `[p̂,p̂]`.
 */
export function episodeInterval(statistics: EpisodeStatistics): Interval | null {
  if (statistics.pHat === null || statistics.nEff === 0) return null
  return wilsonInterval(statistics.pHat, statistics.nEff)
}
