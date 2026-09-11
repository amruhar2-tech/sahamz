import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { eraOf } from './metrics-job.js'

/**
 * BACK-005 and BACK-008. The scoring itself is `packages/core/src/metrics.test.ts` and
 * `benchmarks.test.ts`; what is testable here is the era convention and the shape of the
 * job — chiefly that the three scopes are written together and that the report cannot
 * quote a flattering figure on its own.
 */

const source = readFileSync('packages/jobs/src/metrics-job.ts', 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('the 3-year era convention (METHODOLOGY.md §10)', () => {
  it('buckets three calendar years, inclusive, on the floor(year/3) grid', () => {
    // 2013 = 671 x 3, so the boundary falls there rather than on a round decade.
    expect(eraOf('2013-01-01')).toBe('2013-2015')
    expect(eraOf('2015-12-31')).toBe('2013-2015')
    expect(eraOf('2016-01-01')).toBe('2016-2018')
    expect(eraOf('2018-12-31')).toBe('2016-2018')
    expect(eraOf('2019-01-01')).toBe('2019-2021')
  })

  it('is a pure function of the year, so eras never move as data arrives', () => {
    // Anchoring to the first or last year in the dataset would re-cut every era each
    // time a year of bars is ingested, and two runs would disagree about what an era is.
    expect(eraOf('1984-12-26')).toBe('1983-1985')
    expect(eraOf('2026-09-04')).toBe('2025-2027')
    expect(eraOf('2020-03-16')).toBe('2019-2021')
  })

  it('covers the walk without gaps or overlaps', () => {
    const years = Array.from({ length: 43 }, (_, i) => 1984 + i)
    const eras = years.map((y) => eraOf(`${y}-06-01`))
    for (const era of new Set(eras)) {
      const [from, to] = era.split('-').map(Number)
      expect(to! - from!).toBe(2)
      expect(years.filter((y) => eraOf(`${y}-06-01`) === era).every((y) => y >= from! && y <= to!))
        .toBe(true)
    }
  })

  it('refuses something that is not a date', () => {
    expect(() => eraOf('not-a-date')).toThrow(/not a date/)
  })
})

describe('the job writes all three scopes together', () => {
  it('computes ticker and era partitions from the same rows as the pooled one', () => {
    expect(code).toContain("const byTicker = partition('ticker'")
    expect(code).toContain("const byEra = partition('era'")
    // Same `rows`, same `toRow`, so a partition figure cannot disagree with the pooled
    // one for any reason except the partition.
    expect(code).toMatch(/partition = \([\s\S]{0,200}for \(const row of rows\)/)
  })

  it('replaces every scope for the run, not just one of them', () => {
    // A partial replace would leave a previous run's era rows beside this one's.
    expect(code).toContain('DELETE FROM backtest_metrics WHERE run_id = $1')
    expect(code).not.toMatch(/DELETE FROM backtest_metrics[^`]*scope =/)
  })

  it('stores all three scopes in one transaction', () => {
    expect(code).toContain('[overall, ...cells, ...byTicker, ...byEra]')
  })
})

describe('the report cannot quote a flattering figure alone', () => {
  it('prints the per-cell spread beside the pooled ECE', () => {
    expect(code).toContain('pooling cancels opposite biases and flatters the model')
  })

  it('prints accuracy with the score "always say no" would get', () => {
    expect(code).toContain('always say no')
    expect(code).toContain('CALIBRATION')
  })

  it('names the base rate as the bar and the random benchmark as not the bar', () => {
    expect(code).toContain('← THE BAR')
    expect(code).toContain('beating this is not an achievement')
  })

  it('leads the stability tables with how many partitions have POSITIVE skill', () => {
    // §10's question is whether the result is the same everywhere, not what it averages.
    expect(code).toContain('positive skill in ${positive.length} of ${group.length}')
    expect(code).toContain('published whatever it says')
  })

  it('says buy & hold is not comparable to a Brier score', () => {
    expect(code).toContain('not comparable to the rows above')
  })
})

describe('the edge interval (BACK-010)', () => {
  it('is computed from the same rows as the mean stored beside it', () => {
    expect(code).toMatch(/meanEdge: rows\.reduce[\s\S]{0,300}edgeInterval: edgeInterval\(rows\.map/)
  })

  it('writes both columns, NULL below the gate rather than a number', () => {
    expect(code).toContain('mean_edge, edge_ci_low, edge_ci_high')
    expect(code).toContain('row.edgeInterval.interval?.low ?? null')
    expect(code).toContain('row.edgeInterval.interval?.high ?? null')
  })

  it('refuses to store an interval that fails rule R2', () => {
    expect(code).toMatch(/const anomalies = edgeAnomalies\(all\)[\s\S]{0,200}throw new Error/)
    expect(code.indexOf('edgeAnomalies(all)')).toBeLessThan(code.indexOf('await writeMetrics('))
  })

  it('blocks on the run\'s own tickers, on a union axis that drops no prediction date', () => {
    expect(code).toContain('WHERE s.id IN (SELECT DISTINCT stock_id FROM predictions WHERE backtest_run_id = $1)')
    expect(code).toContain('deriveTradingDays(axis, 1)')
  })

  it('never prints a mean edge without its interval, the naive one, or the reason there is none', () => {
    expect(code).not.toContain('interval NOT computed')
    expect(code).toContain('the honest interval is')
    expect(code).toContain('fewer than ${EDGE_CI_MIN_CLUSTERS} (METHODOLOGY.md §7)')
  })

  it('prints the reading rules with the numbers', () => {
    expect(code).toContain('would by chance (R5)')
    expect(code).toContain('nothing here reopens ADR-018 (R4)')
    expect(code).toContain('the stored interval UNDERSTATES the uncertainty')
  })
})
