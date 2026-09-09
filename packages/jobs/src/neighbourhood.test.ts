import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  decideNeighbourhood, MIN_COVERAGE, type NeighbourhoodSummary,
} from './neighbourhood.js'
import { assertUsableNeighbourhood, NEIGHBOURHOOD_CANDIDATES, SEARCH_K, SEARCH_MIN_SIMILARITY } from '@sahamz/core'

/**
 * BACK-009's PRE-REGISTRATION. These tests exist so the grid and the decision rule are
 * fixed and demonstrably strict **before the harness is ever run** — the same standard
 * `BACK-007` was held to, and the reason its refusal could be trusted.
 *
 * The rule must be shown to REFUSE on every branch, including the ones that reject a
 * configuration which genuinely beat the shipped one.
 */

const source = readFileSync('packages/jobs/src/neighbourhood.ts', 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

const score = (over: Partial<NeighbourhoodSummary['results'][number]['test']> = {}) => ({
  n: 1000, brier: 0.19, ece: 0.03, baseRateBrier: 0.18, skill: -0.05,
  v1BrierHere: 0.19, v1EceHere: 0.03, ...over,
})

const summaryOf = (
  rows: readonly { name: string; fitBrier: number; test: Partial<ReturnType<typeof score>>; coverage: number }[],
): NeighbourhoodSummary => ({
  splitDate: '2017-01-01', tickers: ['NVDA'], horizons: [30],
  results: rows.map((r) => ({
    name: r.name, rationale: 'fixture', k: 250, minSimilarity: 0.8,
    fit: score({ brier: r.fitBrier }), test: score(r.test), coverageVsV1: r.coverage,
  })),
})

describe('the grid is pre-registered and frozen', () => {
  it('is five configurations, with the shipped one first', () => {
    expect(NEIGHBOURHOOD_CANDIDATES).toHaveLength(5)
    expect(NEIGHBOURHOOD_CANDIDATES[0]!.k).toBe(SEARCH_K)
    expect(NEIGHBOURHOOD_CANDIDATES[0]!.minSimilarity).toBe(SEARCH_MIN_SIMILARITY)
  })

  it('varies k on one axis and the floor on exactly one control', () => {
    const byFloor = NEIGHBOURHOOD_CANDIDATES.filter((c) => c.minSimilarity !== SEARCH_MIN_SIMILARITY)
    expect(byFloor).toHaveLength(1)
    expect(byFloor[0]!.k).toBe(SEARCH_K)
    expect(NEIGHBOURHOOD_CANDIDATES.map((c) => c.k)).toEqual([250, 150, 100, 50, 250])
  })

  it('stops at k = 50, where the evidence gate would suppress everything below', () => {
    // n_eff is about k/10 on this data and METHODOLOGY.md §7 publishes nothing below 10.
    expect(Math.min(...NEIGHBOURHOOD_CANDIDATES.map((c) => c.k))).toBe(50)
  })

  it('is frozen, and every candidate is usable', () => {
    expect(Object.isFrozen(NEIGHBOURHOOD_CANDIDATES)).toBe(true)
    for (const c of NEIGHBOURHOOD_CANDIDATES) {
      expect(() => assertUsableNeighbourhood(c)).not.toThrow()
      expect(c.rationale.length).toBeGreaterThan(20)
    }
  })

  it('refuses a degenerate configuration', () => {
    const base = NEIGHBOURHOOD_CANDIDATES[0]!
    expect(() => assertUsableNeighbourhood({ ...base, k: 0 })).toThrow(/positive integer/)
    expect(() => assertUsableNeighbourhood({ ...base, minSimilarity: 1 })).toThrow(/\[0,1\)/)
  })
})

describe('the decision rule refuses on every branch', () => {
  it('refuses when the shipped configuration wins the fit period', () => {
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.18, test: {}, coverage: 1 },
      { name: 'k100', fitBrier: 0.19, test: {}, coverage: 0.9 },
    ]))
    expect(v.adopts).toBe(false)
    expect(v.reason).toMatch(/nothing to adopt/)
  })

  it('refuses a fit winner that does not beat v1 on test Brier', () => {
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.19, test: {}, coverage: 1 },
      { name: 'k100', fitBrier: 0.18, test: { brier: 0.20, v1BrierHere: 0.19 }, coverage: 0.9 },
    ]))
    expect(v.adopts).toBe(false)
    expect(v.reason).toMatch(/did NOT beat v1 on test Brier/)
  })

  it('refuses a Brier win that is not also an ECE win', () => {
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.19, test: {}, coverage: 1 },
      { name: 'k100', fitBrier: 0.18, test: { brier: 0.17, ece: 0.05, v1EceHere: 0.03 }, coverage: 0.9 },
    ]))
    expect(v.adopts).toBe(false)
    expect(v.reason).toMatch(/not on ECE/)
  })

  it('refuses when it beats v1 but still LOSES to the base rate — the real bar', () => {
    // METHODOLOGY.md §10: beating the base rate is the bar. Losing by less is not a claim,
    // and this is the branch BACK-006's result makes most likely.
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.19, test: {}, coverage: 1 },
      { name: 'k100', fitBrier: 0.18,
        test: { brier: 0.185, ece: 0.02, v1BrierHere: 0.19, v1EceHere: 0.03, skill: -0.02 },
        coverage: 0.9 },
    ]))
    expect(v.beatsV1OnTestBrier).toBe(true)
    expect(v.beatsV1OnTestEce).toBe(true)
    expect(v.positiveSkillVsBaseRate).toBe(false)
    expect(v.adopts).toBe(false)
    expect(v.reason).toMatch(/loses by less, which is not a claim/)
  })

  it('refuses a win bought by publishing far less', () => {
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.19, test: {}, coverage: 1 },
      { name: 'k50', fitBrier: 0.18,
        test: { brier: 0.15, ece: 0.01, v1BrierHere: 0.19, v1EceHere: 0.03, skill: 0.10 },
        coverage: 0.05 },
    ]))
    expect(v.positiveSkillVsBaseRate).toBe(true)
    expect(v.keepsCoverage).toBe(false)
    expect(v.adopts).toBe(false)
    expect(v.reason).toMatch(/narrower product, not a better one/)
  })

  it('refuses an empty fit or test period rather than sorting NaN', () => {
    // The bug BACK-007 found the hard way, guarded here before the first run.
    const empty = summaryOf([{ name: 'v1', fitBrier: Number.NaN, test: {}, coverage: 1 }])
    expect(decideNeighbourhood(empty).reason).toMatch(/nothing to choose on/)
  })

  it('adopts only when all four conditions hold together', () => {
    const v = decideNeighbourhood(summaryOf([
      { name: 'v1', fitBrier: 0.19, test: {}, coverage: 1 },
      { name: 'k100', fitBrier: 0.17,
        test: { brier: 0.16, ece: 0.02, v1BrierHere: 0.19, v1EceHere: 0.03, skill: 0.06 },
        coverage: 0.8 },
    ]))
    expect(v.adopts).toBe(true)
  })

  it('sets the coverage floor at half of what the shipped configuration publishes', () => {
    expect(MIN_COVERAGE).toBe(0.5)
  })
})

describe('the harness is honest by construction', () => {
  it('pairs each candidate against v1 on the candidate’s OWN published set', () => {
    // An intersection would collapse to whatever the tightest configuration publishes and
    // let the smallest candidate decide the comparison for everyone.
    expect(code).toContain('const paired = own.filter((c) => v1Lookup.has(c.key))')
    expect(code).toContain('v1BrierHere: brierScore(v1Here)')
  })

  it('scores skill against the point-in-time base rate on the same cells', () => {
    expect(code).toContain('probability: c.baseRate')
    expect(code).toContain('skill: baseRateBrier === 0 ? null : 1 - brier / baseRateBrier')
  })

  it('computes the base rate once per date, independent of the configuration', () => {
    const loop = code.slice(code.indexOf('for (const entry of schedule)'))
    expect(loop.indexOf('pointInTimeBaseRates'))
      .toBeLessThan(loop.indexOf('for (const candidate of NEIGHBOURHOOD_CANDIDATES)'))
  })

  it('splits by time and reuses BACK-007’s already-registered split date', () => {
    expect(code).toContain("entry.date < splitDate ? 'fit' : 'test'")
    expect(code).toContain("import { SPLIT_DATE } from './weights.js'")
  })

  it('reports coverage before the scores', () => {
    const header = code.slice(code.indexOf('candidate            k   floor'))
    expect(header.indexOf('coverage')).toBeLessThan(header.indexOf('fit Brier'))
  })

  it('writes nothing — no table is modified and features-v1 is untouched', () => {
    expect(code).not.toMatch(/INSERT INTO|UPDATE |DELETE FROM/i)
  })
})
