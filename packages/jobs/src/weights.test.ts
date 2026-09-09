import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { decide, formatWeights, SPLIT_DATE, type WeightsSummary } from './weights.js'
import { WEIGHT_CANDIDATES } from '@sahamz/core'

/**
 * BACK-007's decision rule, and the guards around the comparison.
 *
 * **The rule must be shown to REFUSE.** `ADR-008` says non-equal weights ship only if they
 * improve out-of-sample calibration, and a rule that has only ever been seen to say yes
 * is not a rule. Every branch below is exercised, including the ones that reject a
 * candidate which genuinely won on the fit period.
 */

const source = readFileSync('packages/jobs/src/weights.ts', 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

const score = (brier: number, ece: number, n = 1000) => ({ n, brier, ece })

/** A summary with `v1-equal` plus however many alternatives the test needs. */
const summaryOf = (
  rows: readonly { name: string; fitBrier: number; testBrier: number; testEce: number }[],
): WeightsSummary => ({
  splitDate: SPLIT_DATE, tickers: ['NVDA'], horizons: [30],
  commonFit: 1000, commonTest: 1000,
  results: rows.map((r) => ({
    name: r.name, rationale: 'fixture',
    fit: score(r.fitBrier, 0.05), test: score(r.testBrier, r.testEce),
    publishedOwn: 1000,
  })),
})

describe('the decision rule refuses (ADR-008)', () => {
  it('refuses when equal weights simply won the fit period', () => {
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.10, testEce: 0.02 },
      { name: 'drop-fMomentum', fitBrier: 0.11, testBrier: 0.11, testEce: 0.03 },
    ]))
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/nothing to validate/)
  })

  it('refuses a candidate that won on fit and lost on test — the whole point of the split', () => {
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.10, testEce: 0.02 },
      { name: 'drop-fMomentum', fitBrier: 0.09, testBrier: 0.12, testEce: 0.03 },
    ]))
    expect(verdict.fitWinner).toBe('drop-fMomentum')
    expect(verdict.beatsV1OnTestBrier).toBe(false)
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/did NOT beat equal weights on test/)
  })

  it('refuses a Brier win that is not also an ECE win — §3.2 names calibration', () => {
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.10, testEce: 0.02 },
      { name: 'drop-fMomentum', fitBrier: 0.09, testBrier: 0.05, testEce: 0.09 },
      { name: 'drop-fVolume', fitBrier: 0.11, testBrier: 0.101, testEce: 0.03 },
    ]))
    expect(verdict.beatsV1OnTestBrier).toBe(true)
    expect(verdict.beatsV1OnTestEce).toBe(false)
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/not on ECE/)
  })

  it('refuses a margin inside the spread — the best of sixteen is a maximum, not a finding', () => {
    // Wins on both, but by less than the alternatives differ from each other, which is
    // what METHODOLOGY.md §11.4 says a handful of comparisons produces by chance.
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.1000, testEce: 0.020 },
      { name: 'drop-fMomentum', fitBrier: 0.09, testBrier: 0.0999, testEce: 0.019 },
      { name: 'drop-fVolume', fitBrier: 0.12, testBrier: 0.1500, testEce: 0.030 },
      { name: 'drop-fRetMid', fitBrier: 0.13, testBrier: 0.1200, testEce: 0.031 },
    ]))
    expect(verdict.beatsV1OnTestBrier).toBe(true)
    expect(verdict.beatsV1OnTestEce).toBe(true)
    expect(verdict.marginExceedsSpread).toBe(false)
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/indistinguishable from chance/)
  })

  it('refuses when there is no field to measure the noise against', () => {
    // Two candidates is not a field. Refusing is the safe direction.
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.1000, testEce: 0.020 },
      { name: 'drop-fMomentum', fitBrier: 0.05, testBrier: 0.0500, testEce: 0.010 },
    ]))
    expect(verdict.beatsV1OnTestBrier).toBe(true)
    expect(verdict.marginExceedsSpread).toBe(false)
    expect(verdict.shipsV2).toBe(false)
  })

  it('ships only when all three conditions hold together', () => {
    const verdict = decide(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.1000, testEce: 0.020 },
      { name: 'drop-fMomentum', fitBrier: 0.05, testBrier: 0.0500, testEce: 0.010 },
      { name: 'drop-fVolume', fitBrier: 0.12, testBrier: 0.1010, testEce: 0.021 },
      { name: 'drop-fRetMid', fitBrier: 0.13, testBrier: 0.1020, testEce: 0.022 },
    ]))
    expect(verdict.shipsV2).toBe(true)
    expect(verdict.reason).toMatch(/beat equal weights out of sample/)
  })

  it('reports the verdict in words, and names features-v1 when it stands', () => {
    const text = formatWeights(summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.10, testEce: 0.02 },
      { name: 'drop-fMomentum', fitBrier: 0.09, testBrier: 0.12, testEce: 0.03 },
    ]))
    expect(text).toContain('features-v1 STANDS')
    expect(text).toContain('DECISIONS.md')
  })
})

describe('an empty period is refused, not resolved by sorting NaN', () => {
  // Found by running a ticker whose history starts after the split date: every fit Brier
  // was NaN, and `sort` returned whichever candidate came first — a winner chosen at
  // random and presented as one.
  const empty = { n: 0, brier: Number.NaN, ece: Number.NaN }

  it('refuses when the fit period scored nothing', () => {
    const summary: WeightsSummary = {
      ...summaryOf([
        { name: 'v1-equal', fitBrier: 0, testBrier: 0.10, testEce: 0.02 },
        { name: 'drop-fMomentum', fitBrier: 0, testBrier: 0.09, testEce: 0.01 },
      ]),
      commonFit: 0,
    }
    const withNaN = { ...summary, results: summary.results.map((r) => ({ ...r, fit: empty })) }
    const verdict = decide(withNaN)
    expect(verdict.fitWinner).toBe('none')
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/nothing to choose weights on/)
  })

  it('refuses when the test period scored nothing', () => {
    const summary = summaryOf([
      { name: 'v1-equal', fitBrier: 0.10, testBrier: 0.10, testEce: 0.02 },
      { name: 'drop-fMomentum', fitBrier: 0.09, testBrier: 0.09, testEce: 0.01 },
    ])
    const verdict = decide({
      ...summary, commonTest: 0,
      results: summary.results.map((r) => ({ ...r, test: empty })),
    })
    expect(verdict.shipsV2).toBe(false)
    expect(verdict.reason).toMatch(/nothing to validate against/)
  })
})

describe('the comparison is guarded where it can go silently wrong', () => {
  it('scores every candidate on the set they ALL published', () => {
    // Weights change n_eff, so they change which predictions clear the gate. A candidate
    // that suppresses its hard cases would otherwise score better on an easier set.
    expect(code).toMatch(/const commonFit = common\('fit'\)/)
    expect(code).toMatch(/const commonTest = common\('test'\)/)
    expect(code).toContain('subset = cells.filter((c) => keys.has(c.key))')
  })

  it('intersects by key rather than trusting parallel arrays', () => {
    expect(code).toMatch(/key: `\$\{stock\.ticker\}\|\$\{entry\.date\}\|\$\{horizon\}\|\$\{cell\.metric\}\|\$\{cell\.target\}`/)
  })

  it('splits by time, not at random', () => {
    expect(code).toMatch(/entry\.date < splitDate \? 'fit' : 'test'/)
    expect(code).not.toMatch(/Math\.random|shuffle/)
    expect(SPLIT_DATE).toBe('2017-01-01')
  })

  it('computes the base rate once per date, independent of the weights', () => {
    // It is unconditional, so it must not move between candidates — if it did, the
    // comparison would be partly a comparison of base rates.
    const loop = code.slice(code.indexOf('for (const entry of schedule)'))
    expect(loop.indexOf('pointInTimeBaseRates')).toBeLessThan(loop.indexOf('for (const candidate of WEIGHT_CANDIDATES)'))
  })

  it('takes the candidates from core, and validates each before running', () => {
    expect(code).toContain('WEIGHT_CANDIDATES')
    expect(code).toContain('assertUsableWeights(candidate.weights, candidate.name)')
    expect(WEIGHT_CANDIDATES).toHaveLength(16)
  })

  it('writes nothing — features-v1 is untouched and no table is modified', () => {
    expect(code).not.toMatch(/INSERT INTO|UPDATE |DELETE FROM/i)
  })
})
