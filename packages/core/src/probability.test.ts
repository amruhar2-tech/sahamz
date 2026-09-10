import { describe, expect, it } from 'vitest'
import { computeOutcomes, HORIZONS, type OutcomeRow } from './indicators/compute.js'
import {
  assertTouchDominates, endAboveFrequency, END_ABOVE_CELLS, outcomeFrequencies,
  touchFrequency, TOUCH_CELLS,
  type AnalogueDay, type EndAboveFrequency, type OutcomeFrequencies, type TouchFrequency,
} from './probability.js'
import { wilsonInterval } from './wilson.js'
import type { AdjustedBar } from './types.js'

/**
 * PROB-001 acceptance:
 *   - touch and end-above never share a code path or a field name
 *   - touch >= end-above always holds
 *
 * The second one is only worth as much as the data it is checked on, so it is checked
 * on outcome rows produced by `computeOutcomes` from real price paths rather than on
 * flags typed out by hand. Hand-written flags would only prove that this file and this
 * module agree with each other.
 */

/** Deterministic walk — the same construction the leakage suite uses. */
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
    const volume = Math.round(1_000_000 * (0.4 + next()))
    bars.push({
      date: `b${String(i).padStart(5, '0')}`,
      open: price, high, low, close: price, volume,
      divCash: 0, splitFactor: 1, providerAdjClose: price,
      saOpen: price, saHigh: high, saLow: low, saClose: price, saVolume: volume,
      taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
    })
  }
  return bars
}

/** Analogue days drawn from a real outcome series, at the given bar offsets. */
function daysFrom(rows: readonly OutcomeRow[], pick: readonly number[]): AnalogueDay[] {
  return pick.map((i) => {
    const row = rows[i]
    if (!row) throw new Error(`test fixture: no outcome row at index ${i}`)
    return { date: row.date, barIndex: i + 1, outcome: row }
  })
}

const BARS = walk(900, 4242)
const ROWS_BY_HORIZON = new Map(HORIZONS.map((h) => [h, computeOutcomes(BARS, h)]))
const rowsFor = (h: number): readonly OutcomeRow[] => ROWS_BY_HORIZON.get(h as 7 | 14 | 30 | 60)!

/** A day set with several runs and several isolated days, so n and n_eff differ. */
const SPREAD = [
  ...Array.from({ length: 12 }, (_, i) => 100 + i),
  ...Array.from({ length: 5 }, (_, i) => 300 + i),
  480, 620, 700,
]

describe('the surface is horizon x target x metric (PROB-001)', () => {
  it('covers the four touch targets of METHODOLOGY.md §5.1', () => {
    expect(TOUCH_CELLS.map((c) => c.target)).toEqual([0.05, 0.10, -0.05, -0.10])
  })

  it('covers the same four on the ending surface, plus 0 for the direction score', () => {
    expect(END_ABOVE_CELLS.map((c) => c.target)).toEqual([0, 0.05, 0.10, -0.05, -0.10])
  })

  it('has no touch cell at 0 — "did it touch 0%" is not a question', () => {
    const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)
    expect(touchFrequency(f, 0)).toBeUndefined()
    expect(endAboveFrequency(f, 0)?.flag).toBe('endUp0')
  })

  it('produces every cell at every horizon', () => {
    for (const h of HORIZONS) {
      const f = outcomeFrequencies(daysFrom(rowsFor(h), SPREAD), h)
      expect(f.touch).toHaveLength(4)
      expect(f.endAbove).toHaveLength(5)
      expect(f.horizon).toBe(h)
      for (const cell of [...f.touch, ...f.endAbove]) expect(cell.horizon).toBe(h)
    }
  })

  it('carries the direction on every cell rather than leaving it to be inferred', () => {
    const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)
    for (const cell of [...f.touch, ...f.endAbove]) {
      expect(cell.direction).toBe(cell.target < 0 ? 'down' : 'up')
    }
  })
})

describe('touch and end-above share no field name (acceptance)', () => {
  it('reads disjoint stored flags', () => {
    const touchFlags = TOUCH_CELLS.map((c) => c.flag as string)
    const endFlags = END_ABOVE_CELLS.map((c) => c.flag as string)
    expect(touchFlags.filter((f) => endFlags.includes(f))).toEqual([])
  })

  it('lands in two separate arrays, with no merged probability field', () => {
    const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)
    expect(Object.keys(f).sort()).toEqual(['endAbove', 'horizon', 'n', 'nEff', 'touch'])
    // Nothing a caller could read without having decided which question it asked.
    expect(f).not.toHaveProperty('probability')
    expect(f).not.toHaveProperty('pHat')
  })

  it('tags every cell with the metric it answers', () => {
    const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)
    expect(new Set(f.touch.map((c) => c.metric))).toEqual(new Set(['touch']))
    expect(new Set(f.endAbove.map((c) => c.metric))).toEqual(new Set(['end_above']))
  })

  it('will not let the two types substitute for each other', () => {
    const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)
    const touchCell: TouchFrequency = f.touch[0]!
    // @ts-expect-error a touch cell is not an ending cell, and the compiler says so
    const wrong: EndAboveFrequency = touchCell
    expect(wrong.metric).toBe('touch')       // it is what it says it is, at runtime too
  })
})

describe('touch >= end-above, always (acceptance)', () => {
  const check = (f: OutcomeFrequencies): void => {
    for (const t of f.touch) {
      const e = endAboveFrequency(f, t.target)!
      if (t.pHat === null || e.pHat === null) continue
      expect(t.pHat).toBeGreaterThanOrEqual(e.pHat)
      expect(t.pHatDayWeighted!).toBeGreaterThanOrEqual(e.pHatDayWeighted!)
    }
  }

  it('holds on 40 independent walks at every horizon', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const bars = walk(900, seed * 7919)
      for (const h of HORIZONS) {
        const rows = computeOutcomes(bars, h)
        check(outcomeFrequencies(daysFrom(rows, SPREAD), h))
      }
    }
  })

  it('holds for a single analogue day, where each rate is 0 or 1', () => {
    for (let i = 100; i < 400; i++) {
      check(outcomeFrequencies(daysFrom(rowsFor(30), [i]), 30))
    }
  })

  it('is not satisfied by touch merely COPYING end-above', () => {
    // The dominance guard passes on equality, and it must — a flat series or a single
    // episode can legitimately make the two identical. So equality everywhere is what a
    // substitution error looks like to it, and this is the check that sees that instead:
    // over real outcome rows, each target must produce a STRICT gap somewhere. Touch is
    // the larger question; if it never answers larger, it is not being asked.
    // Keys typed as `number`: `TOUCH_CELLS` narrows them to a literal union, and
    // `TouchFrequency.target` is a plain number.
    const strict = new Map<number, number>(TOUCH_CELLS.map((c) => [c.target, 0]))
    for (let seed = 1; seed <= 40; seed++) {
      const rows = computeOutcomes(walk(900, seed * 7919), 30)
      const f = outcomeFrequencies(daysFrom(rows, SPREAD), 30)
      for (const t of f.touch) {
        const e = endAboveFrequency(f, t.target)!
        if (t.pHat! > e.pHat!) strict.set(t.target, strict.get(t.target)! + 1)
      }
    }
    // Measured: 38, 40, 40, 40 of 40 — equality does occur, so 40/40 is not the claim.
    // Under the substitution every one of these is 0, which is the gap that matters.
    for (const [target, count] of strict) {
      expect({ target, strictGapInWalks: count >= 20 }).toEqual({ target, strictGapInWalks: true })
    }
  })

  it('holds on a strongly trending series, where the rates are extreme', () => {
    // Monotone rise: every ending flag on the upside fires, so touch has no slack.
    const rising: AdjustedBar[] = Array.from({ length: 400 }, (_, i) => {
      const price = 100 * 1.01 ** i
      return {
        date: `r${String(i).padStart(4, '0')}`,
        open: price, high: price, low: price, close: price, volume: 1000,
        divCash: 0, splitFactor: 1, providerAdjClose: price,
        saOpen: price, saHigh: price, saLow: price, saClose: price, saVolume: 1000,
        taClose: price, cumSplitFactor: 1, cumTotalFactor: 1,
      }
    })
    const rows = computeOutcomes(rising, 30)
    const f = outcomeFrequencies(daysFrom(rows, SPREAD.filter((i) => i < rows.length)), 30)
    expect(touchFrequency(f, 0.10)!.pHat).toBe(1)
    expect(endAboveFrequency(f, 0.10)!.pHat).toBe(1)
    check(f)
  })
})

describe('the dominance guard is shown to fail (it is not decoration)', () => {
  const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)

  it('the real result passes it', () => {
    expect(() => assertTouchDominates(f)).not.toThrow()
  })

  it('catches an ending flag wired into a touch cell', () => {
    // The exact mistake PROB-001's acceptance criterion exists to make impossible:
    // `touch_up10` served from `end_up10`. The numbers stay plausible; the claim
    // silently overstates. Here it is planted, and it throws.
    const endUp5 = endAboveFrequency(f, 0.05)!
    const broken: OutcomeFrequencies = {
      ...f,
      touch: f.touch.map((c) => (c.target === 0.05 ? { ...c, pHat: endUp5.pHat! - 0.01 } : c)),
    }
    expect(() => assertTouchDominates(broken)).toThrow(/touch must dominate ending/)
  })

  it('names the horizon, the target and both flags when it fires', () => {
    const broken: OutcomeFrequencies = {
      ...f, touch: f.touch.map((c) => (c.target === -0.05 ? { ...c, pHat: -1 } : c)),
    }
    expect(() => assertTouchDominates(broken)).toThrow(/H=30 target=-0.05 touchDn5=-1 < endDn5=/)
  })

  it('says nothing when a cell has no estimate to compare', () => {
    expect(() => assertTouchDominates(outcomeFrequencies([], 30))).not.toThrow()
  })
})

describe('every cell is episode-weighted (METHODOLOGY.md §5.2, ADR-007)', () => {
  const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)

  it('reports n and n_eff, and they differ on this day set', () => {
    expect(f.n).toBe(SPREAD.length)
    expect(f.nEff).toBe(5)                       // 12-day run, 5-day run, and three singles
    expect(f.n).toBeGreaterThan(f.nEff)
  })

  it('gives every cell of the horizon the same n and n_eff', () => {
    // Episodes depend on the dates and H, never on the outcome. If this ever fails, two
    // cells were clustered over different day sets and are not comparable.
    for (const cell of [...f.touch, ...f.endAbove]) {
      expect(cell.n).toBe(f.n)
      expect(cell.nEff).toBe(f.nEff)
      expect(cell.episodes).toHaveLength(f.nEff)
    }
  })

  it('averages episodes, not days', () => {
    for (const cell of [...f.touch, ...f.endAbove]) {
      if (cell.pHat === null) continue
      const mean = cell.episodes.reduce((t, e) => t + e.successRate, 0) / cell.episodes.length
      expect(cell.pHat).toBe(mean)
    }
  })

  it('keeps the day-weighted number visible without ever using it as the estimate', () => {
    // METHODOLOGY.md §5.2: the naive number is carried so it stays comparable, and the
    // two must actually be able to disagree — otherwise this test proves nothing.
    const differs = [...f.touch, ...f.endAbove].filter((c) => c.pHat !== c.pHatDayWeighted)
    expect(differs.length).toBeGreaterThan(0)
  })

  it('lets one long run outvote the rest only under the day-weighted number', () => {
    // A 40-day run plus four isolated days. Under episode weighting the run is one
    // vote in five; day-weighted it is 40 of 44. This is the failure ADR-007 names.
    const rows = rowsFor(30)
    const run = Array.from({ length: 40 }, (_, i) => 200 + i)
    const singles = [400, 500, 600, 700]
    const many = outcomeFrequencies(daysFrom(rows, [...run, ...singles]), 30)
    expect(many.n).toBe(44)
    expect(many.nEff).toBe(5)
    for (const cell of many.touch) {
      expect(cell.episodes[0]!.days).toBe(40)
      expect(cell.pHat).toBe(cell.episodes.reduce((t, e) => t + e.successRate, 0) / 5)
    }
  })
})

describe('no evidence is reported as no evidence', () => {
  it('returns null estimates rather than 0 or 0.5 on an empty day set', () => {
    const f = outcomeFrequencies([], 30)
    expect(f.n).toBe(0)
    expect(f.nEff).toBe(0)
    expect(f.touch).toHaveLength(4)
    expect(f.endAbove).toHaveLength(5)
    for (const cell of [...f.touch, ...f.endAbove]) {
      expect(cell.pHat).toBeNull()
      expect(cell.pHatDayWeighted).toBeNull()
      expect(cell.episodes).toEqual([])
    }
  })
})

describe('the flag on each cell is the audit trail back to the stored column', () => {
  it('counts exactly the days whose stored flag is true', () => {
    const days = daysFrom(rowsFor(30), SPREAD)
    const f = outcomeFrequencies(days, 30)
    for (const cell of [...f.touch, ...f.endAbove]) {
      const expected = days.filter((d) => d.outcome[cell.flag]).length
      const counted = cell.episodes.reduce((t, e) => t + e.successes, 0)
      expect(counted).toBe(expected)
    }
  })

  it('preserves the strictness of end_up0 — an unchanged close is not an up day', () => {
    const flat: AdjustedBar[] = Array.from({ length: 60 }, (_, i) => ({
      date: `f${String(i).padStart(4, '0')}`,
      open: 50, high: 50, low: 50, close: 50, volume: 100,
      divCash: 0, splitFactor: 1, providerAdjClose: 50,
      saOpen: 50, saHigh: 50, saLow: 50, saClose: 50, saVolume: 100,
      taClose: 50, cumSplitFactor: 1, cumTotalFactor: 1,
    }))
    const f = outcomeFrequencies(daysFrom(computeOutcomes(flat, 7), [0, 20, 40]), 7)
    expect(endAboveFrequency(f, 0)!.pHat).toBe(0)
    expect(touchFrequency(f, 0.05)!.pHat).toBe(0)
  })
})

describe('every cell carries its interval, computed on n_eff (PROB-002)', () => {
  const f = outcomeFrequencies(daysFrom(rowsFor(30), SPREAD), 30)

  it('attaches a Wilson interval on nEff to every cell', () => {
    for (const cell of [...f.touch, ...f.endAbove]) {
      expect(cell.ci).not.toBeNull()
      expect(cell.ci).toEqual(wilsonInterval(cell.pHat!, cell.nEff))
    }
  })

  it('is never the interval computed on n', () => {
    // n = 20, n_eff = 5 here, so the two differ substantially on every cell. A
    // probability published with the n-interval would claim roughly twice the
    // precision the evidence supports (METHODOLOGY.md §5.3).
    expect(f.n).toBeGreaterThan(f.nEff)
    for (const cell of [...f.touch, ...f.endAbove]) {
      if (cell.pHat === 0 || cell.pHat === 1) continue    // both bounds pin to the edge
      const onN = wilsonInterval(cell.pHat!, cell.n)
      expect(cell.ci!.high - cell.ci!.low).toBeGreaterThan(onN.high - onN.low)
    }
  })

  it('contains its own point estimate, on every cell', () => {
    for (const cell of [...f.touch, ...f.endAbove]) {
      expect(cell.ci!.low).toBeLessThanOrEqual(cell.pHat!)
      expect(cell.ci!.high).toBeGreaterThanOrEqual(cell.pHat!)
    }
  })

  it('reports no interval where there is no estimate', () => {
    for (const cell of [...outcomeFrequencies([], 30).touch, ...outcomeFrequencies([], 30).endAbove]) {
      expect(cell.ci).toBeNull()
    }
  })
})
