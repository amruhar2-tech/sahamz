import { describe, expect, it } from 'vitest'
import type pg from 'pg'
import { performance, PERFORMANCE_SCHEMA, FINDING_DECISIONS } from './performance.js'

/**
 * API-006, `/performance`. The acceptance that matters: **it leads with Brier skill vs the
 * base rate** (`PERF-003`) · **`edgeCi` is labelled a lower bound and is absent below the
 * gate, and the naive interval is never served** (`ADR-022`) · **`baseline_always_up` is
 * exposed as `alwaysReached`** · small partitions are served with their `n`.
 */

const base = {
  scope: 'overall', scopeKey: null, horizon: null, target: null, metric: null,
  n: 421659, brier: 0.1987, ece: 0.0295, meanEdge: -0.003,
  edgeCiLow: -0.0067, edgeCiHigh: 0.0008,
  baselineBaseRate: 0.1890, baselineAlwaysReached: 0.6425, baselineRandom: 0.3329, baselineBuyHold: 0.029,
  calibrationBins: [
    { bin: 0, pred: 0.055, obs: 0.072, n: 40564 },
    { bin: 9, pred: null, obs: null, n: 0 },
  ],
}

const METRICS = [
  base,
  { ...base, horizon: 60, target: 0.05, metric: 'touch', n: 9263, brier: 0.1583, baselineBaseRate: 0.1468, calibrationBins: null },
  { ...base, horizon: 7, target: 0.1, metric: 'touch', n: 13657, brier: 0.1240, baselineBaseRate: 0.1258, calibrationBins: null },
  { ...base, scope: 'ticker', scopeKey: 'NVDA', n: 32031, brier: 0.2141, baselineBaseRate: 0.1973, calibrationBins: null },
  { ...base, scope: 'ticker', scopeKey: 'PLTR', n: 333, brier: 0.2049, baselineBaseRate: 0.1913, calibrationBins: null },
  { ...base, scope: 'era', scopeKey: '2025-2027', n: 29772, edgeCiLow: null, edgeCiHigh: null, calibrationBins: null },
  { ...base, scope: 'era', scopeKey: '1983-1985', n: 378, calibrationBins: null },
]

function fakePool(options: { run?: boolean; metrics?: unknown[] } = {}): pg.Pool {
  return {
    query: async (sql: string) => {
      if (sql.includes('FROM backtest_runs')) {
        return { rows: options.run === false ? [] : [{ id: 2, modelVersion: 'model-v1', featureVersion: 'features-v1' }] }
      }
      return { rows: options.metrics ?? METRICS }
    },
  } as unknown as pg.Pool
}

describe('it opens with the negative finding (PERF-003)', () => {
  it('puts `finding` first in the object and in the schema', async () => {
    const p = await performance(fakePool())
    expect(Object.keys(p)[0]).toBe('finding')
    // Fastify serialises in schema order, so this is what reaches the wire first.
    expect(Object.keys(PERFORMANCE_SCHEMA.properties)[0]).toBe('finding')
  })

  it('is Brier skill against the base rate, by the fixed rule, with its verdict', async () => {
    const p = await performance(fakePool())
    expect(p.finding.brierSkillScore).toBe(1 - 0.1987 / 0.1890)
    expect(p.finding.brierSkillScore).toBeLessThan(0)
    expect(p.finding.verdict).toBe('no_skill')
    expect(p.finding.decisions).toEqual([...FINDING_DECISIONS])
  })

  it('counts partitions with POSITIVE skill, out of all of them', async () => {
    const p = await performance(fakePool())
    // H=7 touch +10%: 1 − 0.1240/0.1258 > 0, the one positive cell in the fixture.
    expect(p.finding.cells).toEqual({ positive: 1, of: 2 })
    expect(p.finding.tickers).toEqual({ positive: 0, of: 2 })
    expect(p.finding.eras).toEqual({ positive: 0, of: 2 })
  })

  it('declares skill before Brier and edge inside every row', () => {
    const keys = Object.keys(PERFORMANCE_SCHEMA.properties.overall.properties)
    expect(keys.indexOf('brierSkillScore')).toBeLessThan(keys.indexOf('brier'))
    expect(keys.indexOf('brierSkillScore')).toBeLessThan(keys.indexOf('meanEdge'))
  })
})

describe('edgeCi is a lower bound, absent below the gate, never naive (ADR-022)', () => {
  it('carries `uncertainty: "lower_bound"` with the stored bounds', async () => {
    const p = await performance(fakePool())
    expect(p.overall.edgeCi).toEqual({ low: -0.0067, high: 0.0008, uncertainty: 'lower_bound' })
    expect(PERFORMANCE_SCHEMA.properties.overall.properties.edgeCi.properties.uncertainty.enum)
      .toEqual(['lower_bound'])
  })

  it('is absent — not null — where the column is NULL', async () => {
    const p = await performance(fakePool())
    const era = p.byEra.find((r) => r.key === '2025-2027')!
    expect('edgeCi' in era).toBe(false)
    expect(era.meanEdge).toBe(-0.003)
  })

  it('never serves a naive interval, and has no slot for one', async () => {
    const p = await performance(fakePool())
    expect(JSON.stringify(p)).not.toMatch(/naive/i)
    expect(JSON.stringify(PERFORMANCE_SCHEMA)).not.toMatch(/naive/i)
  })
})

describe('naming and units', () => {
  it('exposes baseline_always_up as `alwaysReached`, and never the column name', async () => {
    const p = await performance(fakePool())
    expect(p.overall.baselines!.brier.alwaysReached).toBe(0.6425)
    expect(JSON.stringify(p)).not.toMatch(/always_?up/i)
  })

  it('keeps buy & hold out of the Brier block — it is a return', async () => {
    const p = await performance(fakePool())
    expect('buyHold' in p.overall.baselines!.brier).toBe(false)
    expect(p.overall.baselines!.buyHoldReturn).toBe(0.029)
  })

  it('labels the calibration curve as the conditional engine\'s, empty bins kept as null', async () => {
    const p = await performance(fakePool())
    expect(p.calibration.basis).toBe('conditional')
    expect(p.calibration.bins[1]).toEqual({ bin: 9, pred: null, obs: null, n: 0 })
    const bin = PERFORMANCE_SCHEMA.properties.calibration.properties.bins.items.properties
    expect(bin.pred).toEqual({ type: 'number', nullable: true })
  })
})

describe('every partition, small ones included', () => {
  it('serves PLTR and the 1983–1985 era with their n', async () => {
    const p = await performance(fakePool())
    expect(p.byTicker.map((r) => [r.key, r.n])).toEqual([['NVDA', 32031], ['PLTR', 333]])
    expect(p.byEra.map((r) => r.key)).toEqual(['1983-1985', '2025-2027'])
  })

  it('orders cells by horizon, metric, target', async () => {
    const p = await performance(fakePool())
    expect(p.cells.map((c) => c.horizon)).toEqual([7, 60])
  })
})

describe('it refuses rather than invents', () => {
  it('is DATA_UNAVAILABLE with no scored run', async () => {
    await expect(performance(fakePool({ run: false }))).rejects.toMatchObject({ code: 'DATA_UNAVAILABLE' })
  })

  it('is DATA_UNAVAILABLE with no pooled row', async () => {
    await expect(performance(fakePool({ metrics: METRICS.slice(1) }))).rejects.toMatchObject({ code: 'DATA_UNAVAILABLE' })
  })

  it('omits skill rather than dividing by a zero base-rate Brier', async () => {
    const p = await performance(fakePool({ metrics: [base, { ...METRICS[3]!, baselineBaseRate: 0 }] }))
    expect('brierSkillScore' in p.byTicker[0]!).toBe(false)
  })
})
