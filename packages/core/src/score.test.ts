import { describe, expect, it } from 'vitest'
import {
  directionScore, directionScoreFor, evidenceShrink, pUpFromScore,
  DIRECTION_SCORE_HORIZON, SCORE_SHRINK_CONSTANT,
} from './score.js'
import { outcomeFrequencies, type AnalogueDay } from './probability.js'
import { computeOutcomes, type OutcomeRow } from './indicators/compute.js'
import type { AdjustedBar } from './types.js'

/**
 * PROB-002 acceptance, part 2:
 *   - score example (0.64, 41) → 59
 *   - n_eff = 0 → 50
 *   - score reversible
 */

describe("the worked examples in METHODOLOGY.md §6, reproduced not paraphrased", () => {
  it('p_up = 0.64, n_eff = 41 → 59', () => {
    expect(evidenceShrink(41)).toBeCloseTo(0.672131, 6)
    expect(directionScore(0.64, 41)).toBe(59)
  })

  it('90% on 3 episodes scores 55, not 90 — small samples cannot shout', () => {
    expect(directionScore(0.9, 3)).toBe(55)
  })

  it('no evidence scores exactly 50, so it cannot be confidently wrong', () => {
    expect(directionScore(null, 0)).toBe(50)
    expect(directionScore(0.9, 0)).toBe(50)
    expect(directionScore(0.0, 0)).toBe(50)
    // p_up = null and n_eff = 0 are the same answer for the same reason.
    expect(directionScore(null, 41)).toBe(50)
  })

  it('shrinks toward neutral as evidence thins, monotonically', () => {
    const scores = [1, 2, 5, 10, 20, 41, 100, 1000].map((nEff) => directionScore(0.9, nEff))
    for (let i = 1; i < scores.length; i++) expect(scores[i]!).toBeGreaterThan(scores[i - 1]!)
    expect(scores[0]!).toBeLessThan(55)      // one episode says almost nothing
    expect(scores.at(-1)!).toBeGreaterThan(88)
  })

  it('reaches half its shrinkage at the constant the doc names', () => {
    expect(SCORE_SHRINK_CONSTANT).toBe(20)
    expect(evidenceShrink(SCORE_SHRINK_CONSTANT)).toBe(0.5)
  })
})

describe('the score is symmetric and bounded', () => {
  it('mirrors around 50', () => {
    for (const nEff of [1, 3, 10, 41, 200]) {
      for (const p of [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 1]) {
        expect(directionScore(p, nEff) + directionScore(1 - p, nEff)).toBe(100)
      }
    }
  })

  it('never needs the clamp §6 specifies', () => {
    // The offset is at most 50 × shrink and shrink < 1, so the value being rounded is
    // strictly inside (0,100) for every valid p_up and the clamp has nothing to do.
    // Checked against the unclamped formula rather than the output, because the output
    // cannot tell you whether the clamp fired.
    //
    // The SCORE does reach 0 and 100 — at n_eff = 1,000,000 the unrounded value is
    // 0.001 and rounds to 0. That is rounding, not clamping, and it is correct: with a
    // million independent episodes at p_up = 0, 0 is the honest headline.
    for (const nEff of [1, 2, 5, 20, 100, 10_000, 1_000_000]) {
      for (const pUp of [0, 0.25, 0.5, 0.75, 1]) {
        const unclamped = 50 + (pUp - 0.5) * 100 * evidenceShrink(nEff)
        expect(unclamped).toBeGreaterThan(0)
        expect(unclamped).toBeLessThan(100)
        expect(directionScore(pUp, nEff)).toBe(Math.round(unclamped))
      }
    }
  })

  it('refuses a p_up that is not a probability', () => {
    expect(() => directionScore(1.2, 10)).toThrow(/pUp must be in \[0,1\]/)
    expect(() => directionScore(-0.1, 10)).toThrow(/pUp must be in \[0,1\]/)
    expect(() => evidenceShrink(-1)).toThrow(/non-negative integer/)
    expect(() => evidenceShrink(2.5)).toThrow(/non-negative integer/)
  })
})

describe('the score is reversible (acceptance)', () => {
  it('recovers p_up to within the band the rounding leaves', () => {
    for (const nEff of [1, 2, 3, 5, 10, 20, 41, 100, 500]) {
      const shrink = evidenceShrink(nEff)
      // Half a score unit, expressed in p_up. The bound is ATTAINED — a p_up sitting
      // exactly on the rounding boundary lands exactly here — so it is compared with an
      // ulp of slack rather than strictly, or the comparison tests floating point
      // rather than the inversion.
      const tolerance = (0.5 / (100 * shrink)) * (1 + 1e-9)
      for (let i = 0; i <= 100; i++) {
        const pUp = i / 100
        const recovered = pUpFromScore(directionScore(pUp, nEff), nEff)!
        expect(Math.abs(recovered - pUp)).toBeLessThanOrEqual(tolerance)
      }
    }
  })

  it('round-trips the doc\'s example', () => {
    const recovered = pUpFromScore(59, 41)!
    expect(recovered).toBeCloseTo(0.6339, 4)
    // 0.64 and 0.6339 both score 59 — the band is real and it is the honest width.
    expect(directionScore(recovered, 41)).toBe(59)
  })

  it('is exactly reversible when the score lands on an integer with no rounding', () => {
    // shrink = 0.5 at n_eff = 20, so p_up = 0.64 gives exactly 57.
    expect(directionScore(0.64, 20)).toBe(57)
    expect(pUpFromScore(57, 20)).toBeCloseTo(0.64, 12)
  })

  it('returns null at n_eff = 0, because 50 there carries no information', () => {
    // Every p_up maps to 50 when there is no evidence. Returning 0.5 would invent one.
    expect(pUpFromScore(50, 0)).toBeNull()
  })

  it('widens the recoverable band as evidence thins, and says so', () => {
    const band = (nEff: number): number => 0.5 / (100 * evidenceShrink(nEff))
    expect(band(1)).toBeGreaterThan(0.1)        // one episode: a score covers >10pp
    expect(band(41)).toBeLessThan(0.01)
    expect(band(1)).toBeGreaterThan(band(41))
  })
})

/** Deterministic walk — the construction the leakage and probability suites use. */
function walk(n: number, seed: number): AdjustedBar[] {
  let state = seed
  const next = (): number => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const bars: AdjustedBar[] = []
  let price = 100
  for (let i = 0; i < n; i++) {
    price *= 1 + (next() - 0.5) * 0.06
    const high = price * (1 + next() * 0.025)
    const low = price * (1 - next() * 0.025)
    bars.push({
      date: `b${String(i).padStart(5, '0')}`,
      open: price, high, low, close: price, volume: 1000,
      divCash: 0, splitFactor: 1, providerAdjClose: price,
      saOpen: price, saHigh: high, saLow: low, saClose: price, saVolume: 1000,
      taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
    })
  }
  return bars
}

const BARS = walk(900, 4242)
const daysFrom = (rows: readonly OutcomeRow[], pick: readonly number[]): AnalogueDay[] =>
  pick.map((i) => ({ date: rows[i]!.date, barIndex: i + 1, outcome: rows[i]! }))
const SPREAD = [
  ...Array.from({ length: 12 }, (_, i) => 100 + i),
  ...Array.from({ length: 5 }, (_, i) => 300 + i),
  480, 620, 700,
]

describe('reading p_up off the surface (METHODOLOGY.md §6)', () => {
  const at = (horizon: number) =>
    outcomeFrequencies(daysFrom(computeOutcomes(BARS, horizon), SPREAD), horizon)

  it('takes the ENDING cell at target 0, never a touch cell', () => {
    const frequencies = at(30)
    const endUp0 = frequencies.endAbove.find((c) => c.target === 0)!
    expect(endUp0.flag).toBe('endUp0')
    expect(directionScoreFor(frequencies)).toBe(directionScore(endUp0.pHat, endUp0.nEff))

    // A touch cell would answer a different, always-larger question and would inflate
    // the headline. Pinned by showing the two genuinely differ on this data.
    const touchUp5 = frequencies.touch.find((c) => c.target === 0.05)!
    expect(directionScore(touchUp5.pHat, touchUp5.nEff)).not.toBe(directionScoreFor(frequencies))
  })

  it('equals the end_up0 cell on every one of 40 independent datasets', () => {
    // One dataset can let a wrong cell coincide. Forty will not: on each, the score
    // must equal the ending cell at target 0, and must differ from at least one touch
    // cell — otherwise "it reads end_up0" is a claim this suite never actually tests.
    let differsFromTouch = 0
    for (let seed = 1; seed <= 40; seed++) {
      const rows = computeOutcomes(walk(900, seed * 7919), 30)
      const frequencies = outcomeFrequencies(daysFrom(rows, SPREAD), 30)
      const endUp0 = frequencies.endAbove.find((c) => c.target === 0)!
      expect(endUp0.flag).toBe('endUp0')
      expect(directionScoreFor(frequencies)).toBe(directionScore(endUp0.pHat, endUp0.nEff))
      const touchScores = frequencies.touch.map((c) => directionScore(c.pHat, c.nEff))
      if (touchScores.some((score) => score !== directionScoreFor(frequencies))) differsFromTouch++
    }
    expect(differsFromTouch).toBe(40)
  })

  it('refuses any horizon but the one §6 defines it on', () => {
    expect(DIRECTION_SCORE_HORIZON).toBe(30)
    for (const horizon of [7, 14, 60]) {
      expect(() => directionScoreFor(at(horizon))).toThrow(/30-bar horizon, got/)
    }
    expect(() => directionScoreFor(at(30))).not.toThrow()
  })

  it('scores an empty surface at 50', () => {
    expect(directionScoreFor(outcomeFrequencies([], 30))).toBe(50)
  })

  it('shrinks by n_eff, not by n', () => {
    const frequencies = at(30)
    expect(frequencies.n).toBeGreaterThan(frequencies.nEff)
    const endUp0 = frequencies.endAbove.find((c) => c.target === 0)!
    const onN = directionScore(endUp0.pHat, frequencies.n)
    // n = 20 vs n_eff = 5 here: shrinking by n would pull the score away from neutral
    // and overstate the evidence, exactly as computing the interval on n would.
    expect(Math.abs(directionScoreFor(frequencies) - 50))
      .toBeLessThan(Math.abs(onN - 50))
  })
})
