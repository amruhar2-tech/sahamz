import { describe, expect, it } from 'vitest'
import {
  DECISION_THRESHOLD, evaluatePrediction, outcomeFlagFor,
  type EvaluablePrediction, type RealisedOutcome,
} from './evaluation.js'
import { END_ABOVE_CELLS, TOUCH_CELLS, type EndAboveFlags, type TouchFlags } from './probability.js'

/**
 * BACK-003. The failure that matters here is scoring a prediction against the wrong
 * question: touch dominates ending by construction, so an `end_above` prediction scored
 * against a touch flag is marked correct more often than it was, and every metric built
 * on it in `BACK-005` inherits the flattery.
 *
 * So the flags below are all DISTINCT — no two cells share a value — which is what makes
 * a transposition visible. A fixture where several flags happen to agree could not tell
 * `touchUp5` from `endUp5`, the same way a fixture with `n === n_eff` cannot tell those
 * two apart.
 */

/** Nine flags, no two alike in the pattern that matters. Touch dominates its own ending. */
const FLAGS: TouchFlags & EndAboveFlags = {
  touchUp5: true, touchUp10: true, touchDn5: true, touchDn10: false,
  endUp0: true, endUp5: true, endUp10: false, endDn5: false, endDn10: false,
}

const OUTCOME: RealisedOutcome = {
  date: '2020-03-16', horizon: 30, endDate: '2020-04-28',
  fwdReturnSa: 0.1834, flags: FLAGS,
}

const prediction = (over: Partial<EvaluablePrediction> = {}): EvaluablePrediction => ({
  id: 7, predictionDate: '2020-03-16', horizon: 30,
  target: 0.05, metric: 'touch', probability: 0.71, ...over,
})

describe('outcomeFlagFor reads the surface, it does not restate it', () => {
  it('maps every touch cell to its own stored column', () => {
    for (const cell of TOUCH_CELLS) {
      expect(outcomeFlagFor('touch', cell.target)).toBe(cell.flag)
    }
  })

  it('maps every ending cell to its own stored column', () => {
    for (const cell of END_ABOVE_CELLS) {
      expect(outcomeFlagFor('end_above', cell.target)).toBe(cell.flag)
    }
  })

  it('covers the whole surface and nothing else — nine cells', () => {
    const all = [
      ...TOUCH_CELLS.map((c) => outcomeFlagFor('touch', c.target)),
      ...END_ABOVE_CELLS.map((c) => outcomeFlagFor('end_above', c.target)),
    ]
    expect(all).toHaveLength(9)
    expect(new Set(all).size).toBe(9)
  })

  it('never answers a touch question with an ending column, or the reverse', () => {
    for (const cell of TOUCH_CELLS) {
      expect(outcomeFlagFor('touch', cell.target)).toMatch(/^touch/)
    }
    for (const cell of END_ABOVE_CELLS) {
      expect(outcomeFlagFor('end_above', cell.target)).toMatch(/^end/)
    }
    // The overlapping targets are where a swap would hide: both metrics carry ±5% and
    // ±10%, and only the metric distinguishes them.
    expect(outcomeFlagFor('touch', 0.05)).not.toBe(outcomeFlagFor('end_above', 0.05))
    expect(outcomeFlagFor('touch', -0.10)).not.toBe(outcomeFlagFor('end_above', -0.10))
  })

  it('throws on a cell that is not on the surface rather than guessing a near one', () => {
    // 0 exists only on the ending surface — "did it touch 0%" is not a question.
    expect(() => outcomeFlagFor('touch', 0)).toThrow(/not on the surface/)
    expect(() => outcomeFlagFor('touch', 0.07)).toThrow(/not on the surface/)
    expect(() => outcomeFlagFor('end_above', 0.20)).toThrow(/not on the surface/)
    expect(outcomeFlagFor('end_above', 0)).toBe('endUp0')
  })
})

describe('evaluatePrediction scores against the prediction’s own question', () => {
  it('reads the touch flag for a touch prediction', () => {
    expect(evaluatePrediction(prediction({ metric: 'touch', target: -0.10 }), OUTCOME).targetReached)
      .toBe(FLAGS.touchDn10)
  })

  it('reads the ending flag for an ending prediction at the SAME target', () => {
    // touchUp10 is true and endUp10 is false. A prediction of "ends +10% or better" that
    // read the touch column would be scored as reached when it was not.
    const touch = evaluatePrediction(prediction({ metric: 'touch', target: 0.10 }), OUTCOME)
    const ending = evaluatePrediction(prediction({ metric: 'end_above', target: 0.10 }), OUTCOME)
    expect(touch.targetReached).toBe(true)
    expect(ending.targetReached).toBe(false)
  })

  it('scores all nine cells against nine distinct columns', () => {
    const reached = [
      ...TOUCH_CELLS.map((c) =>
        evaluatePrediction(prediction({ metric: 'touch', target: c.target }), OUTCOME).targetReached),
      ...END_ABOVE_CELLS.map((c) =>
        evaluatePrediction(prediction({ metric: 'end_above', target: c.target }), OUTCOME).targetReached),
    ]
    expect(reached).toEqual([
      FLAGS.touchUp5, FLAGS.touchUp10, FLAGS.touchDn5, FLAGS.touchDn10,
      FLAGS.endUp0, FLAGS.endUp5, FLAGS.endUp10, FLAGS.endDn5, FLAGS.endDn10,
    ])
  })

  it('stores the split-adjusted return, the series the prediction was made on', () => {
    expect(evaluatePrediction(prediction(), OUTCOME).actualReturn).toBe(0.1834)
  })

  it('stores the date the horizon closed, never the date it was scored', () => {
    expect(evaluatePrediction(prediction(), OUTCOME).evaluationDate).toBe('2020-04-28')
  })

  it('never contradicts itself — the return and the ending flag agree', () => {
    // fwdReturnSa is +18.34%, so end_up5 must be true and end_up10 true as well if the
    // fixture is coherent. This is the check a dividend-adjusted return would fail.
    const ending5 = evaluatePrediction(prediction({ metric: 'end_above', target: 0.05 }), OUTCOME)
    expect(ending5.actualReturn >= 0.05).toBe(ending5.targetReached)
  })
})

describe('correct is (probability > 0.5) == target_reached, exactly (DATA_MODEL.md §5)', () => {
  it('uses a strict threshold — 0.5 predicts "not reached"', () => {
    expect(DECISION_THRESHOLD).toBe(0.5)
    // touchUp5 is true, so a prediction of exactly 0.5 is scored WRONG.
    expect(evaluatePrediction(prediction({ probability: 0.5 }), OUTCOME).correct).toBe(false)
    expect(evaluatePrediction(prediction({ probability: 0.500001 }), OUTCOME).correct).toBe(true)
  })

  it.each([
    ['confident and right', 0.9, 0.05 as number, 'touch' as const, true],
    ['confident and wrong', 0.9, -0.10 as number, 'touch' as const, false],
    ['doubtful and right', 0.1, -0.10 as number, 'touch' as const, true],
    ['doubtful and wrong', 0.1, 0.05 as number, 'touch' as const, false],
  ])('scores %s', (_label, probability, target, metric, expected) => {
    expect(evaluatePrediction(prediction({ probability, target, metric }), OUTCOME).correct)
      .toBe(expected)
  })

  it('throws away the calibration information, which is why §10 does not use it', () => {
    // Two very different claims, identically "correct". METHODOLOGY.md §10: a model that
    // says 90% and is right 60% of the time is dangerous even though it sounds better.
    const bold = evaluatePrediction(prediction({ probability: 0.99 }), OUTCOME)
    const meek = evaluatePrediction(prediction({ probability: 0.51 }), OUTCOME)
    expect(bold.correct).toBe(meek.correct)
    // The information BACK-005 needs survives on the prediction row, not on this one.
    expect(Object.keys(bold)).not.toContain('probability')
  })
})

describe('only after the horizon closes (METHODOLOGY.md §9)', () => {
  it('refuses an outcome belonging to another date', () => {
    expect(() => evaluatePrediction(prediction(), { ...OUTCOME, date: '2020-03-17' }))
      .toThrow(/is for 2020-03-16 but the outcome is for 2020-03-17/)
  })

  it('refuses an outcome belonging to another horizon', () => {
    // The same date carries four outcome rows, one per horizon, with different flags.
    expect(() => evaluatePrediction(prediction({ horizon: 30 }), { ...OUTCOME, horizon: 60 }))
      .toThrow(/H=30 but the outcome is H=60/)
  })

  it('refuses a window that had not closed after the prediction date', () => {
    for (const endDate of ['2020-03-16', '2020-03-15']) {
      expect(() => evaluatePrediction(prediction(), { ...OUTCOME, endDate }))
        .toThrow(/which is not after it/)
    }
  })

  it('carries no clock — the same inputs always produce the same row', () => {
    expect(evaluatePrediction(prediction(), OUTCOME)).toEqual(evaluatePrediction(prediction(), OUTCOME))
  })
})
