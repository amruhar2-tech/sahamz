import { episodeStatistics, type AnalogueOutcome, type EpisodeStatistics } from './episodes.js'
import { episodeInterval, type Interval } from './wilson.js'

/**
 * Outcome frequency over the whole horizon x target x metric surface (PROB-001).
 * docs/METHODOLOGY.md §5.1 and §5.2.
 *
 * `packages/jobs/src/analogues.ts` already clustered two flags as a demonstration that
 * HIST-004 runs on real data. This is that generalised: every target, both metrics, one
 * pass over one set of analogue days.
 *
 * THE RULE THIS MODULE IS SHAPED BY. Touch and ending are different questions with
 * different answers, and METHODOLOGY.md §5.1 forbids showing one where the other is
 * implied — a touch number presented as an ending number always overstates the result,
 * because touch is the larger of the two by construction. So they share no code path
 * and no field name here:
 *
 *   - two target tables, written out separately rather than generated from one list
 *   - two cell types, discriminated by a `metric` literal, so TypeScript refuses to put
 *     an ending cell where a touch cell is expected
 *   - two arrays on the result, `touch` and `endAbove`. There is no merged
 *     `probability` field for a caller to read without deciding which question it asked
 *   - two flag interfaces, whose keys (`touchUp5` / `endUp5`) cannot collide
 *
 * WHAT IS SHARED, DELIBERATELY, IS THE EPISODE PARTITION. Episodes depend only on the
 * analogue dates and the horizon (§5.2) — never on whether the outcome occurred — so
 * every cell of one horizon has the same `n` and the same `n_eff`. That is a property
 * worth stating: if two cells of the same horizon ever disagree on `n_eff`, the
 * clustering has been fed a different day set for one of them, and the numbers are not
 * comparable. `assertTouchDominates` checks the other invariant on every call.
 *
 * DIRECTION. For a negative target the ending question reads in the target's own
 * direction — "did it finish at or below −5%" — because that is what `outcomes.end_dn5`
 * stores (DATA_MODEL.md §4) and it is the only pairing under which touch dominates.
 * `metric` stays `'end_above'` because that is the vocabulary of `predictions.metric`;
 * `direction` is carried on every cell so nothing has to infer it from a sign.
 */

/** The touch flags of one stored `outcomes` row, and nothing else. */
export interface TouchFlags {
  readonly touchUp5: boolean
  readonly touchUp10: boolean
  readonly touchDn5: boolean
  readonly touchDn10: boolean
}

/** The ending flags of one stored `outcomes` row, and nothing else. */
export interface EndAboveFlags {
  readonly endUp0: boolean
  readonly endUp5: boolean
  readonly endUp10: boolean
  readonly endDn5: boolean
  readonly endDn10: boolean
}

/**
 * One analogue day paired with the outcome row that followed it.
 *
 * `OutcomeRow` from `indicators/compute.ts` satisfies `outcome` structurally, so the
 * stored row travels here unpacked and unrenamed — a rename between the column and the
 * question is exactly where a touch number would get to wear an ending label.
 */
export interface AnalogueDay {
  readonly date: string
  /** 1-based ordinal in the stock's history. Episode gaps are measured in THESE. */
  readonly barIndex: number
  readonly outcome: TouchFlags & EndAboveFlags
}

export type Direction = 'up' | 'down'

/** Targets on the touch surface. No 0 — "did it touch 0%" is not a question. */
export const TOUCH_CELLS = Object.freeze([
  { target: 0.05, direction: 'up', flag: 'touchUp5' },
  { target: 0.10, direction: 'up', flag: 'touchUp10' },
  { target: -0.05, direction: 'down', flag: 'touchDn5' },
  { target: -0.10, direction: 'down', flag: 'touchDn10' },
] as const satisfies readonly { target: number; direction: Direction; flag: keyof TouchFlags }[])

/**
 * Targets on the ending surface. `0` is here and not above: `end_up0` is the flag the
 * direction score is built on (§6), and it is stored as a STRICT `close[d+H] > close[d]`
 * — an unchanged close is not an up day. The other four are inclusive. That asymmetry
 * is `computeOutcomes`', preserved rather than tidied.
 */
export const END_ABOVE_CELLS = Object.freeze([
  { target: 0, direction: 'up', flag: 'endUp0' },
  { target: 0.05, direction: 'up', flag: 'endUp5' },
  { target: 0.10, direction: 'up', flag: 'endUp10' },
  { target: -0.05, direction: 'down', flag: 'endDn5' },
  { target: -0.10, direction: 'down', flag: 'endDn10' },
] as const satisfies readonly { target: number; direction: Direction; flag: keyof EndAboveFlags }[])

/** "Did it get there at any point." Never assignable to `EndAboveFrequency`. */
export interface TouchFrequency extends EpisodeStatistics {
  readonly metric: 'touch'
  readonly horizon: number
  readonly target: number
  readonly direction: Direction
  /** The stored flag this number was counted from. The audit trail back to the column. */
  readonly flag: keyof TouchFlags
  /** 95% Wilson on `nEff` (PROB-002). `null` when there are no episodes. */
  readonly ci: Interval | null
}

/** "Was it there at the end." Never assignable to `TouchFrequency`. */
export interface EndAboveFrequency extends EpisodeStatistics {
  readonly metric: 'end_above'
  readonly horizon: number
  readonly target: number
  readonly direction: Direction
  readonly flag: keyof EndAboveFlags
  /** 95% Wilson on `nEff` (PROB-002). `null` when there are no episodes. */
  readonly ci: Interval | null
}

export interface OutcomeFrequencies {
  readonly horizon: number
  /** n — matching days. Identical on every cell; see the header. */
  readonly n: number
  /** n_eff — independent episodes. Identical on every cell. Every CI uses this. */
  readonly nEff: number
  readonly touch: readonly TouchFrequency[]
  readonly endAbove: readonly EndAboveFrequency[]
}

/**
 * Episode-weighted outcome frequency for every cell of one horizon.
 *
 * `days` is the analogue set the similarity search RETURNED, not the candidate pool.
 * The horizon must be the one those analogues were selected under — the same H governs
 * condition 4 in the search, which outcome row was joined, and the episode gap here.
 * Passing a different H produces episodes that do not correspond to the windows the
 * outcomes were measured over, so it is caught rather than trusted.
 */
export function outcomeFrequencies(
  days: readonly AnalogueDay[], horizon: number,
): OutcomeFrequencies {
  const touch = TOUCH_CELLS.map((cell): TouchFrequency => {
    const statistics = episodeStatistics(touchOutcomes(days, cell.flag), horizon)
    return {
      metric: 'touch',
      horizon,
      target: cell.target,
      direction: cell.direction,
      flag: cell.flag,
      ...statistics,
      // The ONE place in the product an interval is constructed. `episodeInterval`
      // takes no sample size — it reads `nEff` itself — so `n` has nowhere to get in.
      ci: episodeInterval(statistics),
    }
  })

  const endAbove = END_ABOVE_CELLS.map((cell): EndAboveFrequency => {
    const statistics = episodeStatistics(endAboveOutcomes(days, cell.flag), horizon)
    return {
      metric: 'end_above',
      horizon,
      target: cell.target,
      direction: cell.direction,
      flag: cell.flag,
      ...statistics,
      ci: episodeInterval(statistics),
    }
  })

  const stats = episodeStatistics(days.map(toBareDay), horizon)
  const frequencies: OutcomeFrequencies = { horizon, n: stats.n, nEff: stats.nEff, touch, endAbove }
  assertTouchDominates(frequencies)
  return frequencies
}

/**
 * Reads a touch flag, and only a touch flag. `flag` is `keyof TouchFlags`, so an
 * ending column cannot be passed to it — not by a typo, not by a refactor.
 */
function touchOutcomes(
  days: readonly AnalogueDay[], flag: keyof TouchFlags,
): AnalogueOutcome[] {
  return days.map((d) => ({ date: d.date, barIndex: d.barIndex, success: d.outcome[flag] }))
}

/** The same for the ending surface. Separate function, separate key type, on purpose. */
function endAboveOutcomes(
  days: readonly AnalogueDay[], flag: keyof EndAboveFlags,
): AnalogueOutcome[] {
  return days.map((d) => ({ date: d.date, barIndex: d.barIndex, success: d.outcome[flag] }))
}

/** The day set with no outcome attached — for the n and n_eff every cell shares. */
function toBareDay(day: AnalogueDay): AnalogueOutcome {
  return { date: day.date, barIndex: day.barIndex, success: false }
}

/** The touch cell for a target, or `undefined`. There is deliberately no `get(metric, …)`. */
export function touchFrequency(
  frequencies: OutcomeFrequencies, target: number,
): TouchFrequency | undefined {
  return frequencies.touch.find((c) => c.target === target)
}

/** The ending cell for a target, or `undefined`. */
export function endAboveFrequency(
  frequencies: OutcomeFrequencies, target: number,
): EndAboveFrequency | undefined {
  return frequencies.endAbove.find((c) => c.target === target)
}

/**
 * `p̂_touch ≥ p̂_end_above` at every shared target — PROB-001's acceptance criterion,
 * checked on every result rather than only in the tests.
 *
 * It holds for a reason, not by luck. A day that closed at or beyond the target must
 * have traded there, so the ending flag implies the touch flag on the SAME outcome row.
 * Both metrics are then clustered over the same episode partition, so each episode's
 * touch rate is ≥ its ending rate, and the mean over episodes inherits the ordering.
 *
 * No tolerance is used, and none is needed: the per-episode rates are `k/d` over a
 * shared denominator, IEEE addition and division are correctly rounded and therefore
 * monotone, so an ordering that holds term by term survives the sum. What this catches
 * is not a rounding artefact but a wire-up error — an ending flag read into a touch
 * cell — and that shows up as a gross violation, not a last-bit one.
 *
 * Target 0 is exempt because it exists only on the ending surface.
 *
 * WHAT IT CANNOT SEE, stated rather than left to be discovered. Equality is legal — a
 * flat series, or a single episode, can make the two identical — so a substitution that
 * serves a touch cell from its OWN paired ending flag reads as equality and passes here.
 * That one is caught in the tests instead, two ways: the per-cell count must match the
 * days whose named flag is true, and each target must answer strictly larger somewhere.
 */
export function assertTouchDominates(frequencies: OutcomeFrequencies): void {
  for (const touchCell of frequencies.touch) {
    const endCell = endAboveFrequency(frequencies, touchCell.target)
    if (!endCell || touchCell.pHat === null || endCell.pHat === null) continue
    if (touchCell.pHat < endCell.pHat) {
      throw new Error(
        `outcomeFrequencies: touch must dominate ending (METHODOLOGY.md §5.1) but at ` +
        `H=${frequencies.horizon} target=${touchCell.target} ` +
        `${touchCell.flag}=${touchCell.pHat} < ${endCell.flag}=${endCell.pHat}`,
      )
    }
  }
}
