import { describe, expect, it } from 'vitest'
import {
  assertSuppressed, evidenceLevel, publishAnalysis,
  EVIDENCE_PUBLISH_MIN, EVIDENCE_STRONG_MIN, SUPPRESSED_KEYS,
  type PublishedAnalysis,
} from './evidence.js'
import { outcomeFrequencies, type AnalogueDay } from './probability.js'
import { edgeOf, edgeStraddlesZero, type BaseRates } from './edge.js'
import { directionScore } from './score.js'
import { computeOutcomes, type OutcomeRow } from './indicators/compute.js'
import type { AdjustedBar } from './types.js'

/**
 * PROB-003 acceptance:
 *   n_eff < 10 → probability and score ABSENT FROM THE PAYLOAD,
 *   not nulled and not hidden by CSS.
 *
 * The tests that matter here are the ones that look at the serialised bytes rather than
 * at the object, because "absent" is a claim about what a client receives.
 */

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

// 2,000 bars so that 30 isolated episodes, 40 bars apart, still fit inside the series.
const BARS = walk(2000, 4242)
const rowsAt = (horizon: number): readonly OutcomeRow[] => computeOutcomes(BARS, horizon)
const daysFrom = (rows: readonly OutcomeRow[], pick: readonly number[]): AnalogueDay[] =>
  pick.map((i) => ({ date: rows[i]!.date, barIndex: i + 1, outcome: rows[i]! }))

/** `episodes` isolated days → n_eff = episodes, because each is more than H apart. */
const isolated = (episodes: number): number[] =>
  Array.from({ length: episodes }, (_, i) => 100 + i * 40)

/** A base-rate row. Distinct values per flag, so a cell reading the wrong one shows. */
const BASE: BaseRates = {
  touchUp5: 0.41, touchUp10: 0.22, touchDn5: 0.38, touchDn10: 0.19,
  endUp0: 0.57, endUp5: 0.31, endUp10: 0.17, endDn5: 0.24, endDn10: 0.11, n: 6418,
}

const analysisWith = (episodes: number, horizon = 30): PublishedAnalysis =>
  publishAnalysis(outcomeFrequencies(daysFrom(rowsAt(horizon), isolated(episodes)), horizon), BASE)

/**
 * `runs` clustered runs of consecutive days, so `n` is far larger than `n_eff`.
 * `isolated()` above cannot distinguish the two — every day is its own episode there —
 * which is exactly the blind spot that let a gate on `n` pass this suite unchanged.
 */
const clustered = (runs: number, daysPerRun: number): number[] =>
  Array.from({ length: runs }, (_, r) =>
    Array.from({ length: daysPerRun }, (_, d) => 100 + r * 60 + d)).flat()

const analysisClustered = (runs: number, daysPerRun: number, horizon = 30): PublishedAnalysis =>
  publishAnalysis(outcomeFrequencies(daysFrom(rowsAt(horizon), clustered(runs, daysPerRun)), horizon), BASE)

describe('the three bands of METHODOLOGY.md §7', () => {
  it('uses the thresholds the doc names', () => {
    expect(EVIDENCE_STRONG_MIN).toBe(30)
    expect(EVIDENCE_PUBLISH_MIN).toBe(10)
  })

  it.each([
    [0, 'INSUFFICIENT'], [1, 'INSUFFICIENT'], [9, 'INSUFFICIENT'],
    [10, 'LIMITED'], [11, 'LIMITED'], [29, 'LIMITED'],
    [30, 'STRONG'], [31, 'STRONG'], [500, 'STRONG'],
  ])('n_eff = %s → %s', (nEff, level) => {
    expect(evidenceLevel(nEff)).toBe(level)
  })

  it('puts the boundaries where the doc puts them, not one off either way', () => {
    expect(evidenceLevel(EVIDENCE_PUBLISH_MIN - 1)).toBe('INSUFFICIENT')
    expect(evidenceLevel(EVIDENCE_PUBLISH_MIN)).toBe('LIMITED')
    expect(evidenceLevel(EVIDENCE_STRONG_MIN - 1)).toBe('LIMITED')
    expect(evidenceLevel(EVIDENCE_STRONG_MIN)).toBe('STRONG')
  })

  it('refuses a sample size that is not one', () => {
    expect(() => evidenceLevel(-1)).toThrow(/non-negative integer/)
    expect(() => evidenceLevel(4.5)).toThrow(/non-negative integer/)
  })
})

describe('below the gate the probability is ABSENT, not null (acceptance)', () => {
  const suppressed = analysisWith(4)

  it('is INSUFFICIENT at n_eff = 4', () => {
    expect(suppressed.nEff).toBe(4)
    expect(suppressed.evidence).toBe('INSUFFICIENT')
  })

  it('has no probability key on any cell — checked with `in`, not for null', () => {
    for (const cell of [...suppressed.touch, ...suppressed.endAbove]) {
      expect('probability' in cell).toBe(false)
      expect('ci' in cell).toBe(false)
      // `toBeNull` would PASS on a nulled field. This is the distinction the
      // acceptance criterion draws, so it is tested the way the criterion words it.
      expect(Object.keys(cell).sort()).toEqual(
        ['direction', 'evidence', 'flag', 'horizon', 'n', 'nEff', 'metric', 'target'].sort())
      // baseRate and edge are absent too: the edge contains p̂, so publishing it would
      // publish the suppressed claim by subtraction (ADR-012 does not override §7).
      expect('baseRate' in cell).toBe(false)
      expect('edge' in cell).toBe(false)
    }
  })

  it('has no directionScore key at all', () => {
    expect('directionScore' in suppressed).toBe(false)
  })

  it('does not survive JSON serialisation, which is where "the payload" actually is', () => {
    const json = JSON.stringify(suppressed)
    for (const key of SUPPRESSED_KEYS) expect(json).not.toContain(`"${key}"`)
    // And nothing that a client could read as a suppressed number under another name.
    expect(json).not.toContain('null')
    expect(JSON.parse(json)).toEqual(suppressed)
  })

  it('still reports the analogue count, because §7 says show it and stop', () => {
    expect(suppressed.n).toBeGreaterThan(0)
    expect(suppressed.nEff).toBe(4)
    for (const cell of [...suppressed.touch, ...suppressed.endAbove]) {
      expect(cell.n).toBe(suppressed.n)
      expect(cell.nEff).toBe(suppressed.nEff)
      expect(cell.target).toBeTypeOf('number')
    }
  })

  it('keeps every target on the surface, so the reader sees what was asked', () => {
    expect(suppressed.touch).toHaveLength(4)
    expect(suppressed.endAbove).toHaveLength(5)
  })

  it('suppresses at every horizon, not only where the score lives', () => {
    for (const horizon of [7, 14, 30, 60]) {
      const analysis = analysisWith(4, horizon)
      expect(analysis.evidence).toBe('INSUFFICIENT')
      expect(JSON.stringify(analysis)).not.toContain('"probability"')
      expect(JSON.stringify(analysis)).not.toContain('"directionScore"')
    }
  })

  it('suppresses an empty analogue set the same way', () => {
    const empty = publishAnalysis(outcomeFrequencies([], 30), BASE)
    expect(empty.evidence).toBe('INSUFFICIENT')
    expect(empty.n).toBe(0)
    expect(JSON.stringify(empty)).not.toContain('"probability"')
    expect(() => assertSuppressed(empty)).not.toThrow()
  })
})

describe('above the gate the claim is complete', () => {
  it('carries a probability and an interval on every cell at LIMITED', () => {
    const limited = analysisWith(12)
    expect(limited.evidence).toBe('LIMITED')
    if (limited.evidence === 'INSUFFICIENT') throw new Error('unreachable')
    for (const cell of [...limited.touch, ...limited.endAbove]) {
      expect(cell.probability).toBeTypeOf('number')
      expect(cell.ci.low).toBeLessThanOrEqual(cell.probability)
      expect(cell.ci.high).toBeGreaterThanOrEqual(cell.probability)
    }
  })

  it('carries them at STRONG too', () => {
    const strong = analysisWith(30)
    expect(strong.evidence).toBe('STRONG')
    if (strong.evidence === 'INSUFFICIENT') throw new Error('unreachable')
    expect(strong.touch.every((c) => typeof c.probability === 'number')).toBe(true)
  })

  it('publishes the direction score at H=30 and nowhere else', () => {
    const at30 = analysisWith(12, 30)
    expect('directionScore' in at30).toBe(true)
    for (const horizon of [7, 14, 60]) {
      expect('directionScore' in analysisWith(12, horizon)).toBe(false)
    }
  })

  it('publishes the score METHODOLOGY.md §6 defines, not a recomputed one', () => {
    const analysis = analysisWith(12, 30)
    if (analysis.evidence === 'INSUFFICIENT') throw new Error('unreachable')
    const endUp0 = analysis.endAbove.find((c) => c.target === 0)!
    expect(analysis.directionScore).toBe(directionScore(endUp0.probability, analysis.nEff))
  })
})

describe('the day-weighted number is never published, at any evidence level', () => {
  it.each([4, 12, 30])('n_eff = %s', (episodes) => {
    // ADR-007: it exists so the wrong number stays visible in tests. Nothing may ship it.
    const json = JSON.stringify(analysisWith(episodes))
    expect(json).not.toContain('pHatDayWeighted')
    expect(json).not.toContain('dayWeighted')
  })
})

describe('the runtime guard is shown to fail (it is not decoration)', () => {
  const suppressed = analysisWith(4)

  it('passes on the real suppressed payload', () => {
    expect(() => assertSuppressed(suppressed)).not.toThrow()
  })

  it('catches a probability nulled instead of removed — the exact rejected fix', () => {
    const nulled = {
      ...suppressed,
      touch: suppressed.touch.map((c) => ({ ...c, probability: null, ci: null })),
    } as unknown as PublishedAnalysis
    expect(() => assertSuppressed(nulled)).toThrow(/still carries .*probability/)
  })

  it('catches a directionScore that survived', () => {
    const scored = { ...suppressed, directionScore: 49 } as unknown as PublishedAnalysis
    expect(() => assertSuppressed(scored)).toThrow(/still carries analysis\.directionScore/)
  })

  it('catches a suppressed number hiding deeper in the object', () => {
    const nested = {
      ...suppressed,
      endAbove: suppressed.endAbove.map((c) => ({ ...c, ci: { low: 0, high: 1 } })),
    } as unknown as PublishedAnalysis
    expect(() => assertSuppressed(nested)).toThrow(/endAbove\[0\]\.ci/)
  })

  it('says nothing about a payload that is above the gate', () => {
    expect(() => assertSuppressed(analysisWith(12))).not.toThrow()
    expect(() => assertSuppressed(analysisWith(30))).not.toThrow()
  })
})

describe('the gate is decided once per horizon, never per cell', () => {
  it('gives every cell of a horizon the same evidence level', () => {
    for (const episodes of [4, 12, 30]) {
      const analysis = analysisWith(episodes)
      for (const cell of [...analysis.touch, ...analysis.endAbove]) {
        expect(cell.evidence).toBe(analysis.evidence)
        expect(cell.nEff).toBe(analysis.nEff)
      }
    }
  })

  it('cannot produce a surface where some cells are suppressed and others are not', () => {
    // n_eff is identical across a horizon by construction (PROB-001), so a mixed
    // surface is unrepresentable rather than merely unlikely.
    for (const episodes of [1, 9, 10, 29, 30]) {
      const analysis = analysisWith(episodes)
      const levels = new Set([...analysis.touch, ...analysis.endAbove].map((c) => c.evidence))
      expect(levels.size).toBe(1)
    }
  })
})

describe('the gate is applied to n_eff, not to n', () => {
  /**
   * THE REASON THIS BLOCK EXISTS. Every other fixture here spaces its analogue days far
   * enough apart that each is its own episode, so `n === n_eff` and a gate computed on
   * either one behaves identically. Changing `evidenceLevel(nEff)` to `evidenceLevel(n)`
   * passed all 34 tests. That is the same failure `PROB-002` guards the interval
   * against, arrived at one layer later, and it is not hypothetical: PLTR at H=30 has
   * n = 31 and n_eff = 5 in production, so a gate on `n` would publish it as LIMITED.
   */
  it('suppresses one long run, however many days it contains', () => {
    const analysis = analysisClustered(1, 30)
    expect(analysis.n).toBe(30)
    expect(analysis.nEff).toBe(1)
    // A gate on n would read 30 and publish this as STRONG.
    expect(analysis.evidence).toBe('INSUFFICIENT')
    expect(JSON.stringify(analysis)).not.toContain('"probability"')
    expect('directionScore' in analysis).toBe(false)
  })

  it('suppresses several runs whose days add up but whose episodes do not', () => {
    const analysis = analysisClustered(3, 12)
    expect(analysis.n).toBe(36)
    expect(analysis.nEff).toBe(3)
    expect(analysis.evidence).toBe('INSUFFICIENT')
    expect(JSON.stringify(analysis)).not.toContain('"ci"')
  })

  it('reproduces the PLTR shape from production: n = 31, n_eff = 5', () => {
    const analysis = analysisClustered(5, 6)
    expect(analysis.n).toBe(30)
    expect(analysis.nEff).toBe(5)
    expect(analysis.evidence).toBe('INSUFFICIENT')
  })

  it('publishes when the EPISODES clear the gate, not merely the days', () => {
    const analysis = analysisClustered(12, 3)
    expect(analysis.n).toBe(36)
    expect(analysis.nEff).toBe(12)
    expect(analysis.evidence).toBe('LIMITED')
    expect(JSON.stringify(analysis)).toContain('"probability"')
  })

  it('is INSUFFICIENT and LIMITED for the same n, decided only by n_eff', () => {
    // Same 36 matching days either way. The only difference is how they cluster.
    const suppressed = analysisClustered(3, 12)
    const published = analysisClustered(12, 3)
    expect(suppressed.n).toBe(published.n)
    expect(suppressed.evidence).toBe('INSUFFICIENT')
    expect(published.evidence).toBe('LIMITED')
  })
})

describe('every published probability carries its base rate and edge (ADR-012)', () => {
  const analysis = analysisWith(30)
  if (analysis.evidence === 'INSUFFICIENT') throw new Error('fixture should publish')

  it('cannot be constructed without base rates at all', () => {
    // Required argument, not optional. ADR-012's point is that dropping edge should
    // take deliberate work; here it does not even compile.
    expect(publishAnalysis).toHaveLength(2)
  })

  it('gives every cell an edge of p̂ − base_rate', () => {
    for (const cell of [...analysis.touch, ...analysis.endAbove]) {
      expect(cell.baseRate).toBe(BASE[cell.flag])
      expect(cell.edge.value).toBeCloseTo(cell.probability - BASE[cell.flag], 12)
      expect(cell.edge.baseRate).toBe(BASE[cell.flag])
    }
  })

  it('reads the base rate of its own flag, never a neighbouring one', () => {
    // BASE has a distinct value per flag, so a cell wired to the wrong one shows up as
    // a wrong base rate rather than as a plausible number.
    const seen = [...analysis.touch, ...analysis.endAbove].map((c) => c.baseRate)
    expect(new Set(seen).size).toBe(9)
    expect(analysis.touch.find((c) => c.target === 0.05)!.baseRate).toBe(BASE.touchUp5)
    expect(analysis.endAbove.find((c) => c.target === 0.05)!.baseRate).toBe(BASE.endUp5)
  })

  it('shifts the conditional interval by the base rate, exactly', () => {
    for (const cell of [...analysis.touch, ...analysis.endAbove]) {
      expect(cell.edge.ci.low).toBeCloseTo(cell.ci.low - cell.baseRate, 12)
      expect(cell.edge.ci.high).toBeCloseTo(cell.ci.high - cell.baseRate, 12)
      // Width is preserved: a shift carries no extra or lost uncertainty.
      expect(cell.edge.ci.high - cell.edge.ci.low).toBeCloseTo(cell.ci.high - cell.ci.low, 12)
      // And the interval contains the edge, because the conditional one contains p̂.
      expect(cell.edge.ci.low).toBeLessThanOrEqual(cell.edge.value)
      expect(cell.edge.ci.high).toBeGreaterThanOrEqual(cell.edge.value)
    }
  })

  it('reports a negative edge rather than flooring it at zero', () => {
    const negatives = [...analysis.touch, ...analysis.endAbove].filter((c) => c.edge.value < 0)
    expect(negatives.length).toBeGreaterThan(0)
    for (const cell of negatives) expect(cell.edge.value).toBeLessThan(0)
  })

  it('reports an interval that straddles zero as the real result it is', () => {
    const straddling = [...analysis.touch, ...analysis.endAbove].filter((c) => edgeStraddlesZero(c.edge))
    // On this fixture most cells cannot establish an edge either way. That is the
    // honest reading at n_eff = 30 and it is published, not suppressed (API.md §4).
    expect(straddling.length).toBeGreaterThan(0)
  })

  it('refuses a base rate that is not a frequency', () => {
    expect(() => edgeOf(0.5, { low: 0.4, high: 0.6 }, 1.4)).toThrow(/baseRate must be in \[0,1\]/)
    expect(() => edgeOf(0.5, { low: 0.4, high: 0.6 }, -0.1)).toThrow(/baseRate must be in \[0,1\]/)
    expect(() => edgeOf(1.2, { low: 0.4, high: 0.6 }, 0.5)).toThrow(/probability must be in \[0,1\]/)
  })

  it('keeps edge out of the payload below the gate', () => {
    const json = JSON.stringify(analysisWith(4))
    expect(json).not.toContain('"edge"')
    expect(json).not.toContain('"baseRate"')
  })
})
