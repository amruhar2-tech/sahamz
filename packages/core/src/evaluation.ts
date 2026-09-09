import {
  END_ABOVE_CELLS, TOUCH_CELLS,
  type EndAboveFlags, type TouchFlags,
} from './probability.js'

/**
 * Scoring a stored prediction against what actually happened (BACK-003).
 * docs/METHODOLOGY.md §9 and §10, docs/DATA_MODEL.md §5.
 *
 *     later:
 *       outcome(t)  <- evaluated at t + H, from data that existed by then
 *
 * TWO RULES, AND EACH HAS A QUIET WAY OF GOING WRONG.
 *
 * 1. **A prediction is scored against its OWN question.** The surface has two metrics at
 *    overlapping targets, and `METHODOLOGY.md §5.1` forbids answering one with the other:
 *    touch dominates ending by construction, so scoring an `end_above` prediction against
 *    a touch flag marks it correct more often than it was. The mapping from
 *    `(metric, target)` to a stored column is therefore not written here — it is READ OFF
 *    `TOUCH_CELLS` and `END_ABOVE_CELLS`, the same two tables that define the surface in
 *    the first place. There is no `CASE` expression anywhere to drift from them, and an
 *    unknown pair throws rather than falling through to a default.
 *
 * 2. **Only after the horizon closes.** `outcomes` rows exist only where the full horizon
 *    is realised (`DATA_MODEL.md §4`), so the join that finds an outcome IS the rule —
 *    but a join is a thing a caller writes, and this function is handed the result. So it
 *    re-checks what it can see: the outcome must be the prediction's own date and horizon,
 *    and its window must close after the prediction date. A prediction scored against
 *    another date's outcome, or against a window that had not closed, is refused.
 *
 * WHY `correct` IS A WEAK MEASURE, STATED SO NOBODY LEANS ON IT. `DATA_MODEL.md §5`
 * defines it as `(probability > 0.5) == target_reached`, and it is computed here because
 * the schema has the column. `METHODOLOGY.md §10` is explicit that **calibration is the
 * primary metric, not accuracy**: a model saying 70% and being right 70% of the time is
 * useful and honest, while one saying 90% and being right 60% of the time is dangerous
 * and scores better on nothing that matters. `BACK-005` computes Brier and ECE from
 * `probability` and `target_reached`; `correct` is a convenience column and a headline
 * trap, and thresholding at 0.5 throws away exactly the information calibration is about.
 */

/** `DATA_MODEL.md §5`: `correct` is `(probability > 0.5) == target_reached`. Strict `>`. */
export const DECISION_THRESHOLD = 0.5

export type PredictionMetric = 'touch' | 'end_above'
export type OutcomeFlag = keyof TouchFlags | keyof EndAboveFlags

/** One stored `predictions` row, in the fields scoring needs. */
export interface EvaluablePrediction {
  readonly id: number
  readonly predictionDate: string
  readonly horizon: number
  readonly target: number
  readonly metric: PredictionMetric
  readonly probability: number
}

/** The `outcomes` row for that stock, date and horizon. Its existence is rule 2. */
export interface RealisedOutcome {
  readonly date: string
  readonly horizon: number
  /** The bar the horizon actually landed on — `evaluation_date`, stored not re-derived. */
  readonly endDate: string
  /** Split-adjusted close-to-close. See `evaluatePrediction` for why this one. */
  readonly fwdReturnSa: number
  readonly flags: TouchFlags & EndAboveFlags
}

/** One `prediction_outcomes` row (`DATA_MODEL.md §5`). Append-only once written. */
export interface PredictionOutcome {
  readonly predictionId: number
  readonly actualReturn: number
  readonly targetReached: boolean
  /** `(probability > 0.5) == target_reached`. A convenience column — see the header. */
  readonly correct: boolean
  /** The trading date the horizon closed on. Never "today". */
  readonly evaluationDate: string
}

/**
 * The stored column that answers a given `(metric, target)`, or a throw.
 *
 * Built from the cell tables rather than spelled out, so the surface and its scoring
 * cannot disagree: adding a target to `probability.ts` makes it evaluable here with no
 * second edit, and removing one makes evaluating it an error rather than a silent miss.
 */
const FLAG_BY_CELL: ReadonlyMap<string, OutcomeFlag> = new Map<string, OutcomeFlag>([
  ...TOUCH_CELLS.map((c) => [`touch|${c.target}`, c.flag] as const),
  ...END_ABOVE_CELLS.map((c) => [`end_above|${c.target}`, c.flag] as const),
])

export function outcomeFlagFor(metric: PredictionMetric, target: number): OutcomeFlag {
  const flag = FLAG_BY_CELL.get(`${metric}|${target}`)
  if (flag === undefined) {
    // No default, and deliberately no nearest-match. A prediction whose cell is not on
    // the surface cannot be scored, and guessing which column meant it is how a touch
    // number comes to answer an ending question (METHODOLOGY.md §5.1).
    throw new Error(
      `outcomeFlagFor: no stored flag for metric=${metric} target=${target} — ` +
      `that cell is not on the surface (METHODOLOGY.md §5.1)`)
  }
  return flag
}

/**
 * Scores one prediction against the outcome that followed it.
 *
 * `actualReturn` IS THE SPLIT-ADJUSTED RETURN, and the choice is worth stating.
 * `METHODOLOGY.md §1` reserves `total_adj` for return statistics and `split_adj` for
 * path-based outcomes — and this row contains both kinds of thing. `target_reached` is
 * path-based for `touch` and close-based for `end_above`, and BOTH are computed on
 * `split_adj`. Storing a dividend-adjusted return beside them would produce rows that
 * contradict themselves: `actual_return` of +4.9% next to `end_up5 = true`. So this field
 * is the return OF THE SERIES THE PREDICTION WAS MADE ON, and the two always agree.
 *
 * `outcomes.fwd_return_ta` is untouched and remains the right column for a genuine return
 * statistic — `BACK-006`'s buy-and-hold benchmark is the one that needs it. Flagged for
 * the planner in `TASKS.md`, because `DATA_MODEL.md §5` names the field and not its series.
 */
export function evaluatePrediction(
  prediction: EvaluablePrediction, outcome: RealisedOutcome,
): PredictionOutcome {
  if (outcome.date !== prediction.predictionDate) {
    throw new Error(
      `evaluatePrediction: prediction ${prediction.id} is for ${prediction.predictionDate} ` +
      `but the outcome is for ${outcome.date}`)
  }
  if (outcome.horizon !== prediction.horizon) {
    throw new Error(
      `evaluatePrediction: prediction ${prediction.id} is H=${prediction.horizon} ` +
      `but the outcome is H=${outcome.horizon}`)
  }
  if (!(outcome.endDate > prediction.predictionDate)) {
    // A window that closes on or before the day it opened has not closed after it, and
    // scoring against it would be scoring against the present (METHODOLOGY.md §9).
    throw new Error(
      `evaluatePrediction: prediction ${prediction.id} at ${prediction.predictionDate} ` +
      `has an outcome window closing ${outcome.endDate}, which is not after it`)
  }

  const targetReached = outcome.flags[outcomeFlagFor(prediction.metric, prediction.target)]
  return {
    predictionId: prediction.id,
    actualReturn: outcome.fwdReturnSa,
    targetReached,
    correct: (prediction.probability > DECISION_THRESHOLD) === targetReached,
    evaluationDate: outcome.endDate,
  }
}
