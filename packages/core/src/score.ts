import { endAboveFrequency, type OutcomeFrequencies } from './probability.js'

/**
 * Direction Score (PROB-002). See docs/METHODOLOGY.md §6 and ADR-008.
 *
 *     p_up   = P(close[d+30] > close[d])        over episodes, per §5.2
 *     shrink = n_eff / (n_eff + 20)
 *     score  = round( 50 + (p_up − 0.5) × 100 × shrink )     clamped to [0,100]
 *
 * IT CONTAINS NO INVENTED WEIGHTS. PRD2 §16 forbade them, so rather than pick some and
 * label them provisional, the score is a transformation of one measured quantity shrunk
 * by how much evidence stands behind it. There is nothing here to tune, which is the
 * property that makes it defensible on `/methodology`.
 *
 * The shrinkage is the whole design. A 90% rate on 3 episodes scores 55, not 90 — small
 * samples cannot shout. No evidence scores 50, so the score cannot be confidently wrong.
 *
 * WHAT THIS FILE DOES NOT DO. Below `n_eff = 10` the score is suppressed entirely and
 * the headline becomes "Bukti tidak cukup" (§7, `PRD.md §4.1`). That is `PROB-003`, and
 * it is suppression from the payload rather than a value computed here — so this
 * function still returns a number at `n_eff = 3`, and it is `PROB-003`'s job that the
 * number never reaches anyone. Do not add the gate here as well: two places that both
 * "handle" it is how one of them ends up being the only one.
 */

/** `METHODOLOGY.md §6`. 20 episodes is where shrinkage reaches half. */
export const SCORE_SHRINK_CONSTANT = 20

/** §6 pins the direction score to the 30-bar horizon. It is not a free parameter. */
export const DIRECTION_SCORE_HORIZON = 30

/** `n_eff / (n_eff + 20)` — 0 at no evidence, → 1 as evidence accumulates. */
export function evidenceShrink(nEff: number): number {
  if (!Number.isInteger(nEff) || nEff < 0) {
    throw new Error(`evidenceShrink: nEff must be a non-negative integer, got ${nEff}`)
  }
  return nEff / (nEff + SCORE_SHRINK_CONSTANT)
}

/**
 * The 0–100 headline.
 *
 * `pUp` is `null` when there are no episodes, and `nEff = 0` gives `shrink = 0`; both
 * routes arrive at exactly 50, which is the neutral reading — "this says nothing", not
 * "this says even odds". They are the same answer for the same reason.
 */
export function directionScore(pUp: number | null, nEff: number): number {
  const shrink = evidenceShrink(nEff)
  if (pUp === null || nEff === 0) return 50
  if (!Number.isFinite(pUp) || pUp < 0 || pUp > 1) {
    throw new Error(`directionScore: pUp must be in [0,1], got ${pUp}`)
  }
  const raw = 50 + (pUp - 0.5) * 100 * shrink
  // §6 specifies the clamp. It provably cannot bind for a valid `pUp`: the offset is at
  // most 50 × shrink and shrink < 1, so `raw` stays strictly inside (0,100). It is kept
  // because the doc specifies it, and because it is the last line of defence if the
  // `pUp` validation above is ever loosened. A test pins that it never binds.
  return Math.min(100, Math.max(0, Math.round(raw)))
}

/**
 * Recovers `p_up` from a published score — §6 lists reversibility as a property, and a
 * score you cannot invert is a number the reader has to take on trust.
 *
 * Exact inversion is impossible by construction: the score is rounded to an integer, so
 * this returns the `p_up` at the centre of the half-unit band the score came from. The
 * recovered value is within `0.5 / (100 · shrink)` of the original, which widens as
 * evidence thins — at `n_eff = 1` a single score covers a tenth of the probability
 * range. That is a true statement about how little a score carries at small `n_eff`,
 * not a defect in the inversion.
 *
 * `null` at `n_eff = 0`: every `p_up` maps to 50 there, so 50 carries no information
 * about it, and returning 0.5 would invent one.
 */
export function pUpFromScore(score: number, nEff: number): number | null {
  const shrink = evidenceShrink(nEff)
  if (shrink === 0) return null
  if (!Number.isFinite(score)) throw new Error(`pUpFromScore: score must be finite, got ${score}`)
  return 0.5 + (score - 50) / (100 * shrink)
}

/**
 * The score for a query, read off the surface `PROB-001` produced.
 *
 * `p_up` is `P(close[d+30] > close[d])`, which is the `endUp0` cell at the 30-bar
 * horizon — the ENDING metric at target 0, never a touch cell. Wired here so that the
 * one place §6's "close[d+30] > close[d]" becomes a field name is this line, checked,
 * rather than repeated at every call site.
 */
export function directionScoreFor(frequencies: OutcomeFrequencies): number {
  if (frequencies.horizon !== DIRECTION_SCORE_HORIZON) {
    throw new Error(
      `directionScoreFor: METHODOLOGY.md §6 defines the direction score on the ` +
      `${DIRECTION_SCORE_HORIZON}-bar horizon, got ${frequencies.horizon}`,
    )
  }
  const cell = endAboveFrequency(frequencies, 0)
  if (!cell) throw new Error('directionScoreFor: no end_above cell at target 0')
  return directionScore(cell.pHat, cell.nEff)
}
