import { describe, expect, it } from 'vitest'
import type pg from 'pg'
import { FEATURE_VERSION, MODEL_VERSION } from '@sahamz/core'
import {
  decodeCursor, encodeCursor, predictions, predictionsKeyParams, predictionsQueryOf,
  PREDICTIONS_LIMIT, PREDICTIONS_REQUEST_SCHEMA, PREDICTIONS_SCHEMA, type Keyset,
} from './predictions.js'

/**
 * API-006 / API-009, `/predictions`: stored history with realised outcomes. What is tested
 * beyond the mapping: **every probability is labelled conditional** (`PRD.md §6` rule 6) ·
 * **the full history is reachable by keyset pages** — `nextCursor` present while rows
 * remain and absent on the last page, no duplicates, no gaps, never `OFFSET` · a cursor is
 * validated, not trusted · the cache key carries the cursor · only the current versions ·
 * bad dates refused.
 *
 * The keyset SQL itself is verified on production by walking every page of NVDA — a fake
 * pool can only check that the code chains pages correctly, not that Postgres orders them
 * the way the predicate assumes.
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

type Row = typeof ROW

/** `ORDER BY prediction_date DESC, horizon, metric, target`, in JavaScript. */
const byOrder = (a: Row, b: Row): number =>
  (a.predictionDate < b.predictionDate ? 1 : a.predictionDate > b.predictionDate ? -1 : 0)
  || a.horizon - b.horizon
  || (a.metric < b.metric ? -1 : a.metric > b.metric ? 1 : 0)
  || a.target - b.target

/**
 * A pool that answers the page query the way the keyset predicate says Postgres will, over
 * a mutable table — so a walk can be tested end to end, including a write mid-walk.
 */
function tablePool(table: Row[]) {
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM stocks')) return { rows: [{ id: 7 }] }
      if (sql.includes('count(*)')) return { rows: [{ total: table.length }] }
      const sorted = [...table].sort(byOrder)
      const limit = params.at(-1) as number
      if (!sql.includes('$6::date')) return { rows: sorted.slice(0, limit) }
      const [date, horizon, metric, target] = params.slice(5, 9) as [string, number, string, number]
      const cursor = { ...ROW, predictionDate: date, horizon, metric, target }
      return { rows: sorted.filter((r) => byOrder(r, cursor) > 0).slice(0, limit) }
    },
  } as unknown as pg.Pool
  return pool
}

/** Three dates × the 36 cells a date can hold, so a page boundary lands inside a date. */
function history(dates: readonly string[]): Row[] {
  const rows: Row[] = []
  for (const predictionDate of dates) {
    for (const horizon of [7, 14, 30, 60]) {
      for (const target of [-0.1, -0.05, 0.05, 0.1]) rows.push({ ...ROW, predictionDate, horizon, metric: 'touch', target })
      for (const target of [-0.1, -0.05, 0, 0.05, 0.1]) rows.push({ ...ROW, predictionDate, horizon, metric: 'end_above', target })
    }
  }
  return rows
}

const keyOf = (p: { predictionDate: string; horizon: number; metric: string; target: number }): string =>
  `${p.predictionDate}|${p.horizon}|${p.metric}|${p.target}`

async function walk(pool: pg.Pool, limit: number, between?: (page: number) => void) {
  const seen: string[] = []
  let cursor: string | undefined
  let pages = 0
  for (;;) {
    const page = await predictions(pool, { ticker: 'NVDA', limit, ...(cursor === undefined ? {} : { cursor }) })
    pages++
    seen.push(...page.predictions.map(keyOf))
    if (page.nextCursor === undefined) return { seen, pages, total: page.total }
    cursor = page.nextCursor
    between?.(pages)
    if (pages > 1000) throw new Error('walk did not terminate')
  }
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

describe('the full history, by keyset pages (API-009)', () => {
  it('asks for one row more than the page, and never uses OFFSET', async () => {
    const { pool, calls } = fakePool()
    await predictions(pool, { ticker: 'NVDA', cursor: encodeCursor({ date: '2020-01-02', horizon: 30, metric: 'touch', target: 0.05 }) })
    const page = calls.at(-1)!
    expect(page.params.at(-1)).toBe(PREDICTIONS_LIMIT + 1)
    expect(page.sql).not.toMatch(/\bOFFSET\b/i)
    expect(page.sql).toContain('ORDER BY p.prediction_date DESC, p.horizon, p.metric, p.target')
    // STRICTLY after the cursor. `>=` would serve the boundary row twice.
    expect(page.sql).toContain('(p.horizon, p.metric, p.target) > ($7::int, $8::text, $9::float8)')
    expect(page.params.slice(5, 9)).toEqual(['2020-01-02', 30, 'touch', 0.05])
  })

  it('carries nextCursor while rows remain, and OMITS it on the last page', async () => {
    const rows = [ROW, { ...ROW, horizon: 60 }, { ...ROW, predictionDate: '2026-08-24' }]
    const more = await predictions(fakePool({ rows, total: 3 }).pool, { ticker: 'NVDA', limit: 2 })
    expect(more).toMatchObject({ returned: 2, limit: 2, total: 3 })
    expect(more.predictions).toHaveLength(2)
    expect(decodeCursor(more.nextCursor!)).toEqual({ date: '2026-08-25', horizon: 60, metric: 'touch', target: 0.05 })

    const last = await predictions(fakePool({ rows: rows.slice(0, 2), total: 3 }).pool, { ticker: 'NVDA', limit: 2 })
    expect('nextCursor' in last).toBe(false)
    // `truncated` is gone: every page but the last is "truncated", so it said nothing.
    expect('truncated' in last).toBe(false)
  })

  it.each([1, 7, 36, 37, 50, 108, 2000])(
    'a walk at limit %i returns exactly `total` rows, in order, with no duplicate and no gap', async (limit) => {
      const table = history(['2026-08-27', '2026-08-26', '2026-08-25'])
      const { seen, total } = await walk(tablePool(table), limit)
      expect(seen).toHaveLength(total)
      expect(new Set(seen).size).toBe(total)
      expect(seen).toEqual([...table].sort(byOrder).map(keyOf))
    })

  it('a row written mid-walk does not make the walk repeat or skip one', async () => {
    // The failure `OFFSET` has and a keyset does not: a newer prediction lands AHEAD of the
    // cursor, which would shift every later row by one under an offset.
    const table = history(['2026-08-26', '2026-08-25'])
    const original = [...table].sort(byOrder).map(keyOf)
    const { seen } = await walk(tablePool(table), 10, (page) => {
      if (page === 1) table.push({ ...ROW, predictionDate: '2026-08-27' })
    })
    expect(seen).toEqual(original)
  })

  it('refuses a cursor it did not issue, naming the field', async () => {
    const { pool } = fakePool()
    const forged = [
      'not-base64-json',
      Buffer.from('[1,2,3]').toString('base64url'),
      Buffer.from('["2026-02-30",30,"touch",0.05]').toString('base64url'),
      Buffer.from('["2026-08-25",30,"direction",0.05]').toString('base64url'),
      Buffer.from('["2026-08-25",30.5,"touch",0.05]').toString('base64url'),
      Buffer.from('["2026-08-25; DROP TABLE predictions",30,"touch",0.05]').toString('base64url'),
    ]
    for (const cursor of forged) {
      await expect(predictions(pool, { ticker: 'NVDA', cursor }), cursor)
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', detail: { field: 'cursor' } })
    }
  })

  it('round-trips a cursor exactly, including a float target', () => {
    const k: Keyset = { date: '1999-12-31', horizon: 7, metric: 'end_above', target: -0.1 }
    expect(decodeCursor(encodeCursor(k))).toEqual(k)
    expect(encodeCursor(k)).toMatch(new RegExp(PREDICTIONS_REQUEST_SCHEMA.querystring.properties.cursor.pattern))
  })

  it('refuses a limit outside 1 to 2,000', async () => {
    const { pool } = fakePool()
    for (const limit of [0, -1, PREDICTIONS_LIMIT + 1, 1.5]) {
      await expect(predictions(pool, { ticker: 'NVDA', limit }), String(limit))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', detail: { field: 'limit' } })
    }
    expect(PREDICTIONS_REQUEST_SCHEMA.querystring.properties.limit.maximum).toBe(PREDICTIONS_LIMIT)
  })

  it('keeps `total` as the whole filtered history, whatever page is asked for', async () => {
    const { pool, calls } = fakePool({ total: 32229 })
    const h = await predictions(pool, { ticker: 'NVDA', cursor: encodeCursor({ date: '2020-01-02', horizon: 7, metric: 'touch', target: 0.1 }) })
    expect(h.total).toBe(32229)
    const count = calls.find((c) => c.sql.includes('count(*)'))!
    expect(count.sql).not.toContain('$6')
  })
})

describe('the cache key carries every parameter that changes the answer (API-002)', () => {
  it('two pages of one query never share a key', () => {
    const cursor = encodeCursor({ date: '2020-01-02', horizon: 7, metric: 'touch', target: 0.1 })
    const first = predictionsKeyParams(predictionsQueryOf({ ticker: 'NVDA' }))
    const second = predictionsKeyParams(predictionsQueryOf({ ticker: 'NVDA', cursor }))
    const small = predictionsKeyParams(predictionsQueryOf({ ticker: 'NVDA', limit: 50 }))
    expect(JSON.stringify(first)).not.toBe(JSON.stringify(second))
    expect(JSON.stringify(first)).not.toBe(JSON.stringify(small))
  })

  it('an absent limit and the largest limit are the same answer, and share a key', () => {
    expect(predictionsKeyParams(predictionsQueryOf({ ticker: 'NVDA' })))
      .toEqual(predictionsKeyParams(predictionsQueryOf({ ticker: 'NVDA', limit: PREDICTIONS_LIMIT })))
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
    expect(predictionsQueryOf({ ticker: 'NVDA', cursor: 'abc', limit: 5 }))
      .toEqual({ ticker: 'NVDA', cursor: 'abc', limit: 5 })
  })
})
