import { eligibleCandidates } from './similarity.js'
import type { EvidenceCandidate } from './analysis.js'
import type { BaseRates } from './edge.js'
import { END_ABOVE_CELLS, TOUCH_CELLS, type EndAboveFlags, type TouchFlags } from './probability.js'

/**
 * The point-in-time base rate (BACK-004). docs/METHODOLOGY.md §10, docs/DATA_MODEL.md §8.
 *
 *     edge = p̂_conditional − p̂_base_rate
 *
 * THE VIEW CANNOT BE USED HERE AND THIS IS NOT A STYLE PREFERENCE. `base_rates` averages
 * over ALL history, so at a prediction date `t` it already knows what happened after `t`.
 * Comparing a point-in-time probability against a future-informed reference is a
 * look-ahead leak in the one number `METHODOLOGY.md §10` calls the acid test, and it
 * moves that number in an unpredictable direction — which is worse than moving it in a
 * flattering one, because there is no sign test that would catch it.
 *
 * WHAT "UNCONDITIONAL" MEANS HERE. §10: "the unconditional frequency of that same outcome
 * for that stock **over the same eligible history**". Taken literally, and the literal
 * reading is the only leak-free one:
 *
 *   - **The same eligible history** is the candidate pool — conditions 1–4 of §4. Not the
 *     whole `outcomes` table: that includes dates before bar 500 and dates with no
 *     feature vector, which no analogue could ever be drawn from, so the difference
 *     between conditional and unconditional would partly be a difference of population
 *     rather than of conditioning.
 *   - **At `t`**, which is condition 4 doing double duty. A date `d` with `d + H >= t` has
 *     an outcome nobody could have observed on `t`, so it is not in the base either.
 *
 * Both fall out of calling `eligibleCandidates`, the same function `findAnalogues` calls.
 * The numerator and the denominator of edge are therefore drawn from ONE population by
 * ONE predicate — not from two filters that agree today. That is the whole design: the
 * base rate is not fetched, it is the pool the analogues were chosen from, unconditioned.
 *
 * IT READS NOTHING. No pool, no client, no `stock_id`. A source that cannot be handed a
 * database connection cannot query the view, which is a stronger statement than any test
 * that greps for one — and `BACK-004`'s other assertion, the runtime guard in
 * `packages/jobs/src/backtest.ts`, covers the rest of a run.
 *
 * WHAT IT IS NOT. Not a significance test, and not a promise that edge will be positive.
 * `ADR-012`: this number is allowed to be bad and is not allowed to be hidden.
 */

/** Every stored outcome flag, from the two cell tables, so the two cannot fall out of step. */
const TOUCH_FLAGS = TOUCH_CELLS.map((c) => c.flag)
const END_ABOVE_FLAGS = END_ABOVE_CELLS.map((c) => c.flag)

/**
 * The unconditional outcome frequency at `queryDate`, over the eligible pool.
 *
 * DAY-WEIGHTED, DELIBERATELY, AND THIS IS THE ONE PLACE THAT IS RIGHT. Everywhere else
 * the product weights by episode, because a probability computed from 250 overlapping
 * days claims evidence it does not have (`ADR-007`). The base rate is a different
 * quantity: "what you would say knowing nothing about today" is the frequency over every
 * eligible day, and every eligible day is in it exactly once — there is no selection to
 * cluster, no `n_eff`, and no interval is ever computed on this number. It enters the
 * product only as a constant subtracted from `p̂` (`edgeOf`), whose interval is `p̂`'s.
 *
 * `options.minBarIndex` exists for the same reason it does on the search: so a test can
 * work with a shorter history. Production never passes it, and passing a different value
 * here than to the search would break the shared-population guarantee above.
 */
export function pointInTimeBaseRates(
  candidates: readonly EvidenceCandidate[], queryDate: string,
  options: { readonly minBarIndex?: number } = {},
): BaseRates {
  const { eligible } = eligibleCandidates(candidates, queryDate, options)

  const totals: Record<string, number> = {}
  for (const flag of [...TOUCH_FLAGS, ...END_ABOVE_FLAGS]) totals[flag] = 0
  for (const candidate of eligible) {
    for (const flag of TOUCH_FLAGS) if (candidate.outcome[flag]) totals[flag]!++
    for (const flag of END_ABOVE_FLAGS) if (candidate.outcome[flag]) totals[flag]!++
  }

  const n = eligible.length
  // An empty pool has no frequency, and `0` would be a claim — every outcome never
  // happened — that `edgeOf` would then launder into a large positive edge. There is no
  // honest number here, so it refuses. Callers reach this only above the evidence gate,
  // where `n_eff >= 10` guarantees the pool is not empty.
  if (n === 0) {
    throw new Error(
      `pointInTimeBaseRates: no eligible candidate at ${queryDate} — there is no ` +
      `unconditional frequency to report (METHODOLOGY.md §10)`)
  }

  const rate = (flag: keyof TouchFlags | keyof EndAboveFlags): number => totals[flag]! / n
  return {
    touchUp5: rate('touchUp5'), touchUp10: rate('touchUp10'),
    touchDn5: rate('touchDn5'), touchDn10: rate('touchDn10'),
    endUp0: rate('endUp0'), endUp5: rate('endUp5'), endUp10: rate('endUp10'),
    endDn5: rate('endDn5'), endDn10: rate('endDn10'),
    // The eligible days the averages were taken over. Grows as the walk advances, which
    // is the point — an early prediction has a thinner base and says so.
    n,
  }
}
