import { eligibleCandidates, type EligibilityInput } from './similarity.js'
import { evidenceLevel, type EvidenceLevel } from './evidence.js'
import { episodeInterval, type Interval } from './wilson.js'
import type { BaseRates } from './edge.js'
import {
  END_ABOVE_CELLS, TOUCH_CELLS,
  type Direction, type EndAboveFlags, type TouchFlags,
} from './probability.js'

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

/**
 * The minimum a base rate needs: what decides eligibility, plus the stored outcome row.
 *
 * No feature vector. The base rate is the UNCONDITIONAL frequency — it does not look at
 * what a day looked like, only at what followed it — so requiring the ten feature columns
 * would make every caller carry the one thing this computation provably ignores.
 * `EvidenceCandidate` satisfies this structurally, so the backtest and the live analysis
 * path are unchanged; `API-003` uses it to load ~82,000 narrow rows instead of wide ones.
 */
export interface BaseRateCandidate extends EligibilityInput {
  readonly outcome: TouchFlags & EndAboveFlags
}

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
  candidates: readonly BaseRateCandidate[], queryDate: string,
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

/**
 * ────────────────────────────────────────────────────────────────────────────────────
 * PROD-002 — making the base rate publishable. `ADR-020`, `METHODOLOGY.md §5.2`.
 * ────────────────────────────────────────────────────────────────────────────────────
 *
 * WHY ANYTHING HAD TO BE ADDED. `ADR-018` made the base rate the product's published
 * claim. `pointInTimeBaseRates` above returns nine point estimates and an `n`, and that
 * was sufficient while the base rate was only ever a constant subtracted from `p̂`. It is
 * not sufficient for a claim: `PRD.md §6` rule 1 requires an effective sample size and an
 * interval, and the README's second overriding rule says a bare percentage is not a claim.
 *
 * WHY THE OBVIOUS ROUTE DOES NOT WORK, AND THIS IS THE WHOLE POINT OF THE FILE.
 * `episodeStatistics` is how every other probability here gets its `n_eff`. Pointed at a
 * base rate it returns **`n_eff = 1`**. Not approximately, not usually — exactly 1, for
 * every ticker and every horizon. `clusterEpisodes` opens a new episode when the gap
 * between selected days EXCEEDS `H`, and the eligible pool is not a selection: it is
 * every consecutive trading bar from the eligibility floor onward, so the gap is always
 * 1 and the whole history collapses into one episode. Measured on production at H=30,
 * all twelve tickers: `n_eff = 1`. Under `PRD.md §6` rule 3 that suppresses the entire
 * product.
 *
 * That is not a bug in clustering. Clustering answers "how many independent events did
 * this SELECTION of days touch?", which is the right question for scattered analogues
 * and the wrong SHAPE of question for a contiguous population.
 *
 * THE UNIT OF INDEPENDENCE FOR A CONTIGUOUS POOL is the disjoint outcome window:
 *
 *     n_eff = ⌊N / H⌋
 *
 * which is `clusterEpisodes`' own boundary rule — at a gap of `H` two windows no longer
 * share a bar, so they are independent — applied to the LENGTH OF A RUN instead of to
 * the gaps between runs. One principle, two computations, because the two populations
 * have different shapes. `METHODOLOGY.md §5.2` states both.
 *
 * THE POINT ESTIMATE DOES NOT CHANGE AND MUST NOT. `publishableBaseRates` DELEGATES to
 * `pointInTimeBaseRates` rather than recomputing — it cannot drift, because there is
 * only one implementation and this calls it. The day-weighted number is what 423,657
 * stored `predictions.base_rate` values hold and what the entire `G3` evidence rests on;
 * re-weighting it would silently restate Phase 5. Only an interval is added beside it.
 *
 * The pairing — a point estimate over `N` correlated days with its variance taken on
 * `n_eff` independent units — is the same design-effect correction `§5.2` already uses
 * everywhere else. It is written differently only because the population is contiguous.
 *
 * NO COUNT IS EVER AN ARGUMENT HERE. `publishableBaseRates` takes the candidate pool and
 * the horizon and derives `n_eff` itself. There is no parameter a day count could be
 * passed into, which is the same protection `episodeInterval` gets from having no
 * sample-size parameter — and it is the protection that matters, because publishing `N`
 * as `n_eff` at H=30 would produce an interval about **√30 ≈ 5.5×** too narrow on the
 * number that is now the entire product. `baserate.test.ts` pins that failure direction.
 */

/**
 * What an `n_eff` counts. Carried on every published figure, because since `ADR-018` two
 * different quantities both reach a reader as "n_eff" and neither is the day count:
 * the base rate counts disjoint windows, the conditional figure counts episodes.
 * `API.md §4` requires this on the wire for the same reason.
 */
export type NEffUnit = 'disjoint_window' | 'episode'

/**
 * A base rate shaped so `episodeInterval` can read it — the same two fields
 * `EpisodeStatistics` exposes, and `n` sitting beside them where it cannot be mistaken
 * for the other. Satisfies `IntervalBasis` structurally; neither type imports the other.
 */
export interface BaseRateStatistics {
  /** Eligible days the average was taken over. Context, never the interval's basis. */
  readonly n: number
  /** `⌊n / horizon⌋` disjoint outcome windows. What every interval here is computed on. */
  readonly nEff: number
  /** Day-weighted, and identical to the matching field of `pointInTimeBaseRates`. */
  readonly pHat: number
  readonly unit: 'disjoint_window'
}

/** One published base-rate cell: the frequency, its interval, and its audit trail. */
export interface PublishedBaseRate extends BaseRateStatistics {
  readonly metric: 'touch' | 'end_above'
  readonly horizon: number
  readonly target: number
  readonly direction: Direction
  /** The stored flag this number was counted from. */
  readonly flag: keyof TouchFlags | keyof EndAboveFlags
  /** 95% Wilson on `nEff`. `null` only when the pool is shorter than one window. */
  readonly ci: Interval | null
  readonly evidence: EvidenceLevel
}

/**
 * The base rate as a publishable claim: every cell of one horizon, each with `n`,
 * `n_eff`, an interval and its evidence level.
 *
 * `rates` is the untouched `pointInTimeBaseRates` result, carried whole so that callers
 * which need the bare subtrahend — `publishAnalysis`, `edgeOf`, the backtest — keep
 * taking exactly what they took before, from the same object.
 */
export interface PublishableBaseRates {
  readonly horizon: number
  /** Identical on every cell: eligibility depends on the date, never on the outcome. */
  readonly n: number
  readonly nEff: number
  readonly unit: 'disjoint_window'
  readonly evidence: EvidenceLevel
  /** The point estimates, unchanged. See the header: this is delegated, not recomputed. */
  readonly rates: BaseRates
  readonly touch: readonly PublishedBaseRate[]
  readonly endAbove: readonly PublishedBaseRate[]
}

/**
 * The publishable base rate for one stock at one horizon, at `queryDate`.
 *
 * `horizon` must be the one the candidates' `endDate`s were computed under — the same H
 * governs condition 4 in `eligibleCandidates` and the window length `n_eff` is measured
 * in. There is no way to check that from here, which is why callers build one pool per
 * horizon (`analyseQuery` says the same thing for the same reason).
 *
 * Throws on an empty eligible pool, because `pointInTimeBaseRates` does: there is no
 * honest frequency to report and `0` would be a claim. A date with no eligible history
 * is not an analysable date, which is a different answer from "not enough evidence" and
 * `API.md §1` gives it a different code.
 */
export function publishableBaseRates(
  candidates: readonly BaseRateCandidate[], queryDate: string, horizon: number,
  options: { readonly minBarIndex?: number } = {},
): PublishableBaseRates {
  if (!Number.isInteger(horizon) || horizon <= 0) {
    throw new Error(`publishableBaseRates: horizon must be a positive integer, got ${horizon}`)
  }

  // Delegated, never recomputed — the point estimate cannot drift from the measured one.
  const rates = pointInTimeBaseRates(candidates, queryDate, options)

  const n = rates.n
  // ⌊N/H⌋. Derived here from the pool and the horizon; no caller can hand in a count.
  const nEff = Math.floor(n / horizon)
  const evidence = evidenceLevel(nEff)

  const cell = (
    metric: 'touch' | 'end_above',
    spec: { target: number; direction: Direction; flag: keyof TouchFlags | keyof EndAboveFlags },
  ): PublishedBaseRate => {
    const statistics: BaseRateStatistics = {
      n, nEff, pHat: rates[spec.flag], unit: 'disjoint_window',
    }
    return {
      ...statistics,
      metric, horizon, target: spec.target, direction: spec.direction, flag: spec.flag,
      // The interval is built by the SAME function the conditional surface uses, reading
      // `nEff` off the statistics. No second decision about n versus n_eff exists.
      ci: episodeInterval(statistics),
      evidence,
    }
  }

  return {
    horizon, n, nEff, unit: 'disjoint_window', evidence, rates,
    touch: TOUCH_CELLS.map((c) => cell('touch', c)),
    endAbove: END_ABOVE_CELLS.map((c) => cell('end_above', c)),
  }
}
