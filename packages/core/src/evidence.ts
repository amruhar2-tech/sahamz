import { directionScoreFor, DIRECTION_SCORE_HORIZON } from './score.js'
import { edgeOf, type BaseRates, type Edge } from './edge.js'
import type { EndAboveFlags, OutcomeFrequencies, TouchFlags, Direction } from './probability.js'
import type { Interval } from './wilson.js'

/**
 * Evidence gates (PROB-003). See docs/METHODOLOGY.md §7 and §6, docs/PRD.md §6 rule 3.
 *
 *     n_eff ≥ 30   Bukti kuat        full display
 *     n_eff 10–29  Bukti terbatas    shown, with a widened-CI warning
 *     n_eff < 10   Bukti tidak cukup probability and score SUPPRESSED
 *
 * SUPPRESSION IS NOT A STYLING STATE, and it is not a null either. §7 puts it plainly:
 * "the number does not reach the DOM". A `null` reaches it — a client writes
 * `score ?? 50` or `value || 0` and the suppressed claim is back, wearing a default.
 * So the suppressed variants below **do not have the field at all**: not optional, not
 * nullable, absent from the type and absent from the object. `JSON.stringify` cannot
 * emit a key that does not exist, and TypeScript will not let you read one without
 * narrowing on `evidence` first.
 *
 * That is the whole design. Everything else here is bookkeeping.
 *
 * WHAT SURVIVES SUPPRESSION: the target, the horizon, `n`, `n_eff`, and the evidence
 * level. §7 says "show the analogue count and stop", and a reader who is told
 * "31 similar days, 4 independent episodes, not enough to claim anything" has been told
 * something true and useful. A reader shown nothing has been told the query failed.
 *
 * WHAT IS NEVER PUBLISHED AT ANY LEVEL: `pHatDayWeighted`. It exists in `episodes.ts`
 * only so the wrong number stays visible in tests and on `/methodology`, and nothing
 * may present it as a probability (`ADR-007`). It has no field here.
 *
 * EVERY PUBLISHED PROBABILITY CARRIES ITS BASE RATE AND EDGE (`ADR-012`, PROB-004).
 * `BaseRates` is a required argument, not an optional one, so a probability without the
 * unconditional frequency beside it is unrepresentable rather than merely discouraged.
 * Below the gate neither appears, because both branches of the union are built
 * separately and the suppressed one has no such fields — the edge contains `p̂`, and
 * publishing it would publish the suppressed claim by subtraction.
 *
 * NOT IN THIS FILE: the headline key (`PRD.md §4.1`, e.g. `sedikit_cenderung_naik`).
 * That is a display mapping over the score and it belongs with the API and the locale
 * file. What the gate guarantees is that it cannot be derived wrongly — when evidence is
 * `INSUFFICIENT` there is no score to map, so a client must branch on `evidence` and
 * arrive at "Bukti tidak cukup", which is what §4.1 requires.
 */

export type EvidenceLevel = 'STRONG' | 'LIMITED' | 'INSUFFICIENT'

/** `METHODOLOGY.md §7`. At or above this, evidence is `STRONG`. */
export const EVIDENCE_STRONG_MIN = 30
/** Below this, nothing is published. `METHODOLOGY.md §6` and §7, `PRD.md §6` rule 3. */
export const EVIDENCE_PUBLISH_MIN = 10

export function evidenceLevel(nEff: number): EvidenceLevel {
  if (!Number.isInteger(nEff) || nEff < 0) {
    throw new Error(`evidenceLevel: nEff must be a non-negative integer, got ${nEff}`)
  }
  if (nEff >= EVIDENCE_STRONG_MIN) return 'STRONG'
  if (nEff >= EVIDENCE_PUBLISH_MIN) return 'LIMITED'
  return 'INSUFFICIENT'
}

/** Everything a cell carries regardless of whether the claim survives the gate. */
interface CellIdentity {
  readonly horizon: number
  readonly target: number
  readonly direction: Direction
  /** n — matching days. §7: "show the analogue count and stop." */
  readonly n: number
  /** n_eff — independent episodes. The number the gate is applied to. */
  readonly nEff: number
}

/** A touch claim that cleared the gate. Never assignable to an ending cell. */
export interface PublishedTouch extends CellIdentity {
  readonly metric: 'touch'
  readonly flag: keyof TouchFlags
  readonly evidence: 'STRONG' | 'LIMITED'
  readonly probability: number
  readonly ci: Interval
  /** Unconditional frequency of this same outcome. `METHODOLOGY.md §10`. */
  readonly baseRate: number
  /** `p̂ − base_rate`, with its own interval. Allowed to be bad; never hidden. */
  readonly edge: Edge
}

/** A touch cell that did not. No `probability`, no `ci` — not null, absent. */
export interface SuppressedTouch extends CellIdentity {
  readonly metric: 'touch'
  readonly flag: keyof TouchFlags
  readonly evidence: 'INSUFFICIENT'
}

/** An ending claim that cleared the gate. Never assignable to a touch cell. */
export interface PublishedEndAbove extends CellIdentity {
  readonly metric: 'end_above'
  readonly flag: keyof EndAboveFlags
  readonly evidence: 'STRONG' | 'LIMITED'
  readonly probability: number
  readonly ci: Interval
  /** Unconditional frequency of this same outcome. `METHODOLOGY.md §10`. */
  readonly baseRate: number
  /** `p̂ − base_rate`, with its own interval. Allowed to be bad; never hidden. */
  readonly edge: Edge
}

/** An ending cell that did not. */
export interface SuppressedEndAbove extends CellIdentity {
  readonly metric: 'end_above'
  readonly flag: keyof EndAboveFlags
  readonly evidence: 'INSUFFICIENT'
}

/**
 * The gated analysis for one query at one horizon.
 *
 * `n_eff` is the same on every cell of a horizon (`PROB-001`), so the gate is decided
 * once for the whole horizon rather than per cell — there is no way to end up with a
 * surface where some cells are suppressed and others are not.
 */
export type PublishedAnalysis =
  | {
      readonly horizon: number
      readonly n: number
      readonly nEff: number
      readonly evidence: 'STRONG' | 'LIMITED'
      readonly touch: readonly PublishedTouch[]
      readonly endAbove: readonly PublishedEndAbove[]
      /** Present only at the 30-bar horizon — `METHODOLOGY.md §6` defines it there. */
      readonly directionScore?: number
    }
  | {
      readonly horizon: number
      readonly n: number
      readonly nEff: number
      readonly evidence: 'INSUFFICIENT'
      readonly touch: readonly SuppressedTouch[]
      readonly endAbove: readonly SuppressedEndAbove[]
    }

/**
 * Applies the gate to a `PROB-001` surface.
 *
 * The suppressed branch is BUILT WITHOUT the fields, not built with them and then
 * deleted. Deleting is a step that can be skipped, and a partially-applied deletion
 * looks exactly like a successful one.
 */
export function publishAnalysis(
  frequencies: OutcomeFrequencies, baseRates: BaseRates,
): PublishedAnalysis {
  const { horizon, n, nEff } = frequencies
  const evidence = evidenceLevel(nEff)

  if (evidence === 'INSUFFICIENT') {
    return {
      horizon,
      n,
      nEff,
      evidence,
      touch: frequencies.touch.map((cell) => ({
        metric: 'touch', flag: cell.flag, horizon, target: cell.target,
        direction: cell.direction, n: cell.n, nEff: cell.nEff, evidence,
      })),
      endAbove: frequencies.endAbove.map((cell) => ({
        metric: 'end_above', flag: cell.flag, horizon, target: cell.target,
        direction: cell.direction, n: cell.n, nEff: cell.nEff, evidence,
      })),
    }
  }

  return {
    horizon,
    n,
    nEff,
    evidence,
    touch: frequencies.touch.map((cell) => {
      const probability = required(cell.pHat, cell.flag, nEff)
      const ci = requiredInterval(cell.ci, cell.flag, nEff)
      // `cell.flag` is `keyof TouchFlags`, so this cannot reach an ending base rate.
      const baseRate = baseRates[cell.flag]
      return {
        metric: 'touch' as const, flag: cell.flag, horizon, target: cell.target,
        direction: cell.direction, n: cell.n, nEff: cell.nEff, evidence,
        probability, ci, baseRate, edge: edgeOf(probability, ci, baseRate),
      }
    }),
    endAbove: frequencies.endAbove.map((cell) => {
      const probability = required(cell.pHat, cell.flag, nEff)
      const ci = requiredInterval(cell.ci, cell.flag, nEff)
      const baseRate = baseRates[cell.flag]
      return {
        metric: 'end_above' as const, flag: cell.flag, horizon, target: cell.target,
        direction: cell.direction, n: cell.n, nEff: cell.nEff, evidence,
        probability, ci, baseRate, edge: edgeOf(probability, ci, baseRate),
      }
    }),
    // Spread rather than assigned, so at any other horizon the KEY is absent — not
    // present and undefined, which `'directionScore' in payload` would still see.
    ...(horizon === DIRECTION_SCORE_HORIZON ? { directionScore: directionScoreFor(frequencies) } : {}),
  }
}

/**
 * Above the gate, `pHat` and `ci` cannot be null — `nEff ≥ 10` means there are episodes.
 * If one is, the surface and the gate disagree about how much evidence exists, and
 * publishing `0` or omitting the field would each hide that. It throws instead.
 */
function required(pHat: number | null, flag: string, nEff: number): number {
  if (pHat === null) {
    throw new Error(`publishAnalysis: ${flag} has no probability at n_eff = ${nEff}, which is above the gate`)
  }
  return pHat
}

function requiredInterval(ci: Interval | null, flag: string, nEff: number): Interval {
  if (ci === null) {
    throw new Error(`publishAnalysis: ${flag} has no interval at n_eff = ${nEff}, which is above the gate`)
  }
  return ci
}

/**
 * Every key a suppressed payload must not contain, checked at runtime.
 *
 * Types are gone by the time a payload is serialised, and the acceptance criterion is
 * about the bytes on the wire. This walks the object and throws if a suppressed claim
 * survived in any form — present-and-null included, since "not nulled" is the explicit
 * requirement (`TASKS.md`, `PROB-003`).
 */
export const SUPPRESSED_KEYS = Object.freeze([
  'probability', 'ci', 'directionScore', 'pHat', 'pHatDayWeighted', 'baseRate', 'edge',
])

export function assertSuppressed(analysis: PublishedAnalysis): void {
  if (analysis.evidence !== 'INSUFFICIENT') return
  const offenders: string[] = []
  const walk = (value: unknown, path: string): void => {
    if (value === null || typeof value !== 'object') return
    if (Array.isArray(value)) {
      value.forEach((item, i) => { walk(item, `${path}[${i}]`) })
      return
    }
    for (const [key, child] of Object.entries(value)) {
      if (SUPPRESSED_KEYS.includes(key)) offenders.push(`${path}.${key}`)
      walk(child, `${path}.${key}`)
    }
  }
  walk(analysis, 'analysis')
  if (offenders.length > 0) {
    throw new Error(
      `assertSuppressed: n_eff = ${analysis.nEff} is below ${EVIDENCE_PUBLISH_MIN}, but the ` +
      `payload still carries ${offenders.join(', ')} (METHODOLOGY.md §7)`,
    )
  }
}
