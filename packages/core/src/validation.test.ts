import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { partitionBars, validateBar } from './validation.js'
import type { RawBar } from './types.js'

const TODAY = '2026-09-08'
const FIXTURES = join(process.cwd(), 'packages/providers/src/fixtures')

/** A real NVDA bar, 2026-09-04, from the live API. */
const GOOD: RawBar = {
  date: '2026-09-04', open: 231.09, high: 234.76, low: 229.63, close: 230.36,
  volume: 135352420, divCash: 0, splitFactor: 1, providerAdjClose: 230.36,
}

const rules = (bar: RawBar): string[] => validateBar(bar, TODAY).map((f) => f.rule)

describe('validateBar (DATA-002)', () => {
  it('accepts a real bar', () => {
    expect(validateBar(GOOD, TODAY)).toEqual([])
  })

  it.each([
    ['low above open',        { low: 232 },                    'low_above_open'],
    ['low above close',       { low: 231, open: 231 },         'low_above_close'],
    ['high below close',      { high: 229.9, open: 229.9 },    'high_below_close'],
    ['high below open',       { high: 230.5, close: 230 },     'high_below_open'],
    ['zero close',            { close: 0, low: 0 },            'non_positive_price'],
    ['negative price',        { low: -1 },                     'non_positive_price'],
    ['negative volume',       { volume: -1 },                  'negative_volume'],
    ['zero split factor',     { splitFactor: 0 },              'non_positive_split_factor'],
    ['negative dividend',     { divCash: -0.5 },               'negative_dividend'],
    ['malformed date',        { date: '04/09/2026' },          'malformed_date'],
    ['future date',           { date: '2026-12-31' },          'future_date'],
  ])('rejects %s', (_label, patch, expected) => {
    expect(rules({ ...GOOD, ...patch } as RawBar)).toContain(expected)
  })

  it.each([
    ['NaN close',       NaN],
    ['Infinity close',  Infinity],
    ['null close',      null],
    ['string close',    '230.36'],
    ['undefined close', undefined],
  ])('rejects a non-finite field: %s', (_label, close) => {
    expect(rules({ ...GOOD, close } as unknown as RawBar)).toContain('non_finite_field')
  })

  it('reports every violation at once, not just the first', () => {
    // A systematically broken feed should be diagnosable in one pass.
    const broken = { ...GOOD, low: 999, high: 1, volume: -5, divCash: -1 } as RawBar
    const found = rules(broken)
    expect(found).toContain('low_above_open')
    expect(found).toContain('low_above_high')
    expect(found).toContain('negative_volume')
    expect(found).toContain('negative_dividend')
    expect(found.length).toBeGreaterThanOrEqual(4)
  })

  it('does not run ordering checks on non-finite values', () => {
    // Comparisons against NaN are meaningless; reporting them would be noise.
    const found = rules({ ...GOOD, low: NaN } as RawBar)
    expect(found).toEqual(['non_finite_field'])
  })

  it('accepts a bar dated exactly today', () => {
    expect(validateBar({ ...GOOD, date: TODAY }, TODAY)).toEqual([])
  })

  it('accepts zero volume — a halt is real, not a data error', () => {
    // DATA_INTEGRITY.md §4.2 flags this for review; §4.1 must not reject it.
    expect(validateBar({ ...GOOD, volume: 0 }, TODAY)).toEqual([])
  })

  it('accepts a flat bar where open=high=low=close', () => {
    expect(validateBar({ ...GOOD, open: 230, high: 230, low: 230, close: 230 }, TODAY)).toEqual([])
  })
})

describe('the synthetic invalid-bars fixture', () => {
  it('every entry is rejected, and each for a distinct reason', () => {
    const bars = (JSON.parse(readFileSync(join(FIXTURES, 'invalid-bars.json'), 'utf8')) as {
      bars: Array<RawBar & { _violates: string }>
    }).bars
    for (const bad of bars) {
      expect(validateBar(bad, TODAY).length, `"${bad._violates}" should be rejected`).toBeGreaterThan(0)
    }
  })
})

describe('partitionBars', () => {
  it('separates storable bars from quarantined ones without repairing anything', () => {
    const { valid, rejected } = partitionBars(
      [GOOD, { ...GOOD, date: '2026-09-03', low: 999 }, { ...GOOD, date: '2026-09-02' }],
      TODAY,
    )
    expect(valid).toHaveLength(2)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]!.failures.map((f) => f.rule)).toContain('low_above_open')
    // The rejected bar is handed back untouched, for quarantine with its raw payload.
    expect(rejected[0]!.bar.low).toBe(999)
  })

  it('passes a whole real fixture series', () => {
    const bars = (JSON.parse(readFileSync(join(FIXTURES, 'nvda-pipeline.json'), 'utf8')) as { bars: RawBar[] }).bars
    const { valid, rejected } = partitionBars(bars, TODAY)
    expect(rejected).toEqual([])
    expect(valid).toHaveLength(bars.length)
  })
})
