import { describe, expect, it } from 'vitest'
import type pg from 'pg'
import { FEATURE_VERSION, MODEL_VERSION } from '@sahamz/core'
import { predictions, predictionsQueryOf, PREDICTIONS_LIMIT, PREDICTIONS_SCHEMA } from './predictions.js'

/**
 * API-006, `/predictions`: stored history with realised outcomes. What is tested beyond
 * the mapping: **every probability is labelled conditional** (`PRD.md §6` rule 6) · **a
 * capped history says it is capped** · only the current versions · bad dates refused.
 */

const ROW = {
  predictionDate: '2026-08-25', horizon: 30, target: 0.05, metric: 'touch', probability: 0.687,
  ciLow: 0.51, ciHigh: 0.82, sampleSize: 250, effectiveSampleSize: 28,
  baseRate: 0.783, edge: -0.096, runId: 2, targetReached: true, evaluationDate: '2026-09-04',
}

interface Call { sql: string; params: unknown[] }
function fakePool(options: { stock?: boolean; total?: number; rows?: unknown[] } = {}) {
  const calls: Call[] = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      if (sql.includes('FROM stocks')) return { rows: options.stock === false ? [] : [{ id: 7 }] }
      if (sql.includes('count(*)')) return { rows: [{ total: options.total ?? 1 }] }
      return { rows: options.rows ?? [ROW] }
    },
  } as unknown as pg.Pool
  return { pool, calls }
}

describe('the conditional figure cannot be read as the claim (PRD.md §6 rule 6)', () => {
  it('sits in `conditional` with `basis: "conditional"` and the episode unit', async () => {
    const { pool } = fakePool()
    const [p] = (await predictions(pool, { ticker: 'NVDA' })).predictions
    expect(p!.conditional).toEqual({
      basis: 'conditional', value: 0.687, ci: { low: 0.51, high: 0.82 },
      sampleSize: 250, effectiveSampleSize: 28, nEffUnit: 'episode',
    })
    expect('probability' in p!).toBe(false)
    expect(PREDICTIONS_SCHEMA.properties.predictions.items.properties.conditional.properties.basis.enum)
      .toEqual(['conditional'])
  })

  it('serves no direction score (ADR-019)', async () => {
    const { pool } = fakePool()
    expect(JSON.stringify(await predictions(pool, { ticker: 'NVDA' }))).not.toMatch(/direction/i)
    expect(JSON.stringify(PREDICTIONS_SCHEMA)).not.toMatch(/direction/i)
  })
})

describe('outcomes', () => {
  it('attaches the realised outcome when scored', async () => {
    const { pool } = fakePool()
    const [p] = (await predictions(pool, { ticker: 'NVDA' })).predictions
    expect(p!.outcome).toEqual({ targetReached: true, evaluationDate: '2026-09-04' })
    expect(p!.runId).toBe(2)
  })

  it('omits the outcome — not false, not null — while the horizon is open', async () => {
    const { pool } = fakePool({ rows: [{ ...ROW, targetReached: null, evaluationDate: null, runId: null }] })
    const [p] = (await predictions(pool, { ticker: 'NVDA' })).predictions
    expect('outcome' in p!).toBe(false)
    expect('runId' in p!).toBe(false)
  })
})

describe('a capped history says it is capped', () => {
  it('reports total, returned and truncated', async () => {
    const { pool, calls } = fakePool({ total: 65000 })
    const h = await predictions(pool, { ticker: 'AAPL' })
    expect(h).toMatchObject({ total: 65000, returned: 1, truncated: true, limit: PREDICTIONS_LIMIT })
    expect(calls.at(-1)!.params.at(-1)).toBe(PREDICTIONS_LIMIT)
    expect(calls.at(-1)!.sql).toContain('ORDER BY p.prediction_date DESC')
  })

  it('is not truncated when everything fits', async () => {
    const { pool } = fakePool({ total: 1 })
    expect((await predictions(pool, { ticker: 'AAPL' })).truncated).toBe(false)
  })
})

describe('what is asked for', () => {
  it('filters to the current model and feature versions, and the date range', async () => {
    const { pool, calls } = fakePool()
    await predictions(pool, { ticker: 'NVDA', from: '2020-01-01', to: '2020-12-31' })
    expect(calls[1]!.params).toEqual([7, MODEL_VERSION, FEATURE_VERSION, '2020-01-01', '2020-12-31'])
  })

  it('is NOT_FOUND for an unknown ticker', async () => {
    const { pool } = fakePool({ stock: false })
    await expect(predictions(pool, { ticker: 'ZZZ' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses a date that is not on the calendar, naming the field', async () => {
    const { pool } = fakePool()
    await expect(predictions(pool, { ticker: 'NVDA', from: '2026-02-30' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', detail: { field: 'from' } })
  })

  it('refuses a range that runs backwards', async () => {
    const { pool } = fakePool()
    await expect(predictions(pool, { ticker: 'NVDA', from: '2021-01-01', to: '2020-01-01' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('parses the query with no invented defaults', () => {
    expect(predictionsQueryOf({ ticker: 'NVDA' })).toEqual({ ticker: 'NVDA' })
    expect(predictionsQueryOf({ ticker: 'NVDA', to: '2020-01-01' })).toEqual({ ticker: 'NVDA', to: '2020-01-01' })
  })
})
