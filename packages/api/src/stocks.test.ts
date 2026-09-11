import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dashboard, stockHeader, DASHBOARD_HORIZON, STOCKS_SCHEMA, STOCK_HEADER_SCHEMA } from './stocks.js'
import { publishableBaseRates, type BaseRateCandidate } from '@sahamz/core'
import type pg from 'pg'

/**
 * API-003 acceptance: **one request renders the dashboard** · **`INSUFFICIENT` omits the
 * probability entirely** · **`signal.probability` is the base rate with
 * `basis: "base_rate"`** · **no `directionScore`, no `headline`, no conditional figure**.
 *
 * The last one is the reason this endpoint is worth testing carefully. `ADR-018` retired
 * the conditional claim, and the most likely way it survives into the shipped product is
 * a dashboard column that still has a slot for it.
 */

const TODAY = '2026-09-14'

/** A contiguous eligible history: bar 500 upward, windows all closed before TODAY. */
function pool(days: number, hitEvery: number): BaseRateCandidate[] {
  return Array.from({ length: days }, (_, i) => ({
    barIndex: 500 + i,
    endDate: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    outcome: {
      touchUp5: i % hitEvery === 0, touchUp10: false, touchDn5: false, touchDn10: false,
      endUp0: i % 2 === 0, endUp5: false, endUp10: false, endDn5: false, endDn10: false,
    },
  }))
}

interface FakeRows { stocks: unknown[]; bars: unknown[]; outcomes: unknown[]; recon?: unknown[] }

function fakePool(rows: FakeRows): pg.Pool {
  let call = 0
  return {
    query: async (sql: string) => {
      // Dispatched by content, not by position: the reconciliation lookup (`UI-008`) is
      // its own query and must not shift the others.
      if (sql.includes('reconciliation_runs')) return { rows: rows.recon ?? [] }
      call++
      if (call === 1) return { rows: rows.stocks }
      if (call === 2) return { rows: rows.bars }
      if (call === 3) return { rows: rows.outcomes }
      // Each stock's own latest feature date — see `dashboard`. Both fixture stocks
      // carry one so the base rate is anchored the way the detail page anchors it.
      return { rows: (rows.stocks as { id: number }[]).map((s) => ({ stockId: s.id, asOf: TODAY })) }
    },
  } as unknown as pg.Pool
}

const STOCK = {
  id: 1, ticker: 'NVDA', name: 'NVIDIA Corporation',
  exchange: 'US', currency: 'USD', status: 'OK',
}

const BARS = [
  { stockId: 1, date: '2026-09-10', saClose: 180, rawClose: 180 },
  { stockId: 1, date: '2026-09-11', saClose: 184.5, rawClose: 184.5 },
]

const outcomeRows = (candidates: BaseRateCandidate[]) =>
  candidates.map((c) => ({ stockId: 1, ...c.outcome, barIndex: c.barIndex, endDate: c.endDate }))

async function rowsFor(candidates: BaseRateCandidate[], stock = STOCK, bars = BARS) {
  return dashboard(fakePool({
    stocks: [stock], bars, outcomes: outcomeRows(candidates),
  }), TODAY)
}

describe('the probability is the BASE RATE (API-003, ADR-018)', () => {
  it('serves the base rate, labelled `base_rate`, with its horizon and interval', async () => {
    const [row] = await rowsFor(pool(900, 4))
    const p = row!.signal!.probability!
    expect(p.basis).toBe('base_rate')
    expect(p.horizonDays).toBe(DASHBOARD_HORIZON)
    expect(p.target).toBe(0.05)
    expect(p.metric).toBe('touch')
    expect(p.ci.low).toBeLessThanOrEqual(p.value)
    expect(p.ci.high).toBeGreaterThanOrEqual(p.value)
  })

  it('agrees exactly with `publishableBaseRates` — it is not recomputed here', async () => {
    // The number that IS the product has one implementation. Aggregating it in SQL would
    // be a second one, which is what `ADR-020` retired the materialised view for.
    const candidates = pool(900, 4)
    const expected = publishableBaseRates(candidates, TODAY, DASHBOARD_HORIZON)
      .touch.find((c) => c.flag === 'touchUp5')!
    const [row] = await rowsFor(candidates)
    expect(row!.signal!.probability!.value).toBe(expected.pHat)
    expect(row!.signal!.probability!.ci).toEqual(expected.ci)
  })

  it('reports n_eff as disjoint windows, and says which unit that is', async () => {
    const [row] = await rowsFor(pool(900, 4))
    const p = row!.signal!.probability!
    expect(p.sampleSize).toBe(900)
    expect(p.effectiveSampleSize).toBe(Math.floor(900 / DASHBOARD_HORIZON))
    expect(p.nEffUnit).toBe('disjoint_window')
    // The failure that would ship a `√H` too narrow interval on the headline number.
    expect(p.effectiveSampleSize).not.toBe(p.sampleSize)
  })
})

describe('the retired claim has no slot here (ADR-019, PRD.md §6 rule 6)', () => {
  it('carries no directionScore and no headline', async () => {
    const [row] = await rowsFor(pool(900, 4))
    expect('directionScore' in row!.signal!).toBe(false)
    expect('headline' in row!.signal!).toBe(false)
    expect(JSON.stringify(row)).not.toMatch(/directionScore|headline/)
  })

  it('carries no conditional figure and no edge', async () => {
    const [row] = await rowsFor(pool(900, 4))
    const json = JSON.stringify(row)
    expect(json).not.toMatch(/conditional/i)
    expect(json).not.toMatch(/"edge"/)
    expect(json).not.toMatch(/similarity/i)
  })

  it('the schema gives them nowhere to land even if something produced them', () => {
    const signal = STOCKS_SCHEMA.items.properties.signal
    expect(signal.additionalProperties).toBe(false)
    expect(Object.keys(signal.properties).sort()).toEqual(['evidence', 'probability'])
    expect(STOCKS_SCHEMA.items.additionalProperties).toBe(false)
  })

  it('the probability declares `basis: base_rate` as the only allowed value', () => {
    const basis = STOCKS_SCHEMA.items.properties.signal.properties.probability.properties.basis
    expect(basis.enum).toEqual(['base_rate'])
  })
})

describe('INSUFFICIENT omits the probability entirely (API-003 acceptance)', () => {
  it('keeps `evidence` and drops `probability` — absent, not null', async () => {
    // 200 eligible days at H=30 is 6 windows: below the gate.
    const [row] = await rowsFor(pool(200, 4))
    expect(row!.signal!.evidence).toBe('INSUFFICIENT')
    expect(row!.signal!.probability).toBeUndefined()
    expect('probability' in row!.signal!).toBe(false)
    expect(JSON.stringify(row)).not.toContain('probability')
  })

  it('reports INSUFFICIENT rather than throwing when there is no eligible history', async () => {
    const [row] = await rowsFor([])
    expect(row!.signal!.evidence).toBe('INSUFFICIENT')
    expect(row!.signal!.probability).toBeUndefined()
  })

  it('still publishes when evidence is LIMITED — the gate is at 10, not at 30', async () => {
    const [row] = await rowsFor(pool(450, 4))   // 15 windows
    expect(row!.signal!.evidence).toBe('LIMITED')
    expect(row!.signal!.probability).toBeDefined()
  })
})

describe('a stock that is not analysable carries no signal at all', () => {
  it.each(['INCOMPLETE', 'RECONCILIATION_FAILED', 'PENDING'])('%s', async (status) => {
    const [row] = await rowsFor(pool(900, 4), { ...STOCK, status })
    expect(row!.status).toBe(status)
    expect(row!.signal).toBeUndefined()
    // The row still exists — the dashboard shows twelve rows and says why one is empty.
    expect(row!.ticker).toBe('NVDA')
  })
})

describe('the quote is the last close and does not pretend otherwise', () => {
  it('is labelled `eod_close`, CLOSED, and carries no delayMinutes', async () => {
    // No quote feed exists in this repository. `API.md §2`'s example has
    // `delayMinutes: 15` and `source: "tiingo"`; filling those from an end-of-day bar
    // would be inventing a number (`PRD.md` rule 1).
    const [row] = await rowsFor(pool(900, 4))
    expect(row!.quote!.source).toBe('eod_close')
    expect(row!.quote!.marketState).toBe('CLOSED')
    expect('delayMinutes' in row!.quote!).toBe(false)
    expect(row!.quote!.asOf).toBe('2026-09-11')
  })

  it('prices in RAW and changes in SPLIT_ADJ (ADR-021)', async () => {
    const [row] = await rowsFor(pool(900, 4))
    expect(row!.quote!.price).toBe(184.5)
    expect(row!.quote!.change).toBeCloseTo(4.5, 10)
    expect(row!.quote!.changePercent).toBeCloseTo(4.5 / 180, 10)
  })

  it('does NOT report a split as a −90% day — the failure ADR-021 was written for', async () => {
    // NVDA's 2024-06-10 10:1, as it sits in production: raw goes 1208.88 → 121.79 while
    // split_adj moves 120.888 → 121.79. A raw comparison calls that a −89.9% collapse.
    const bars = [
      { stockId: 1, date: '2024-06-07', saClose: 120.888, rawClose: 1208.88 },
      { stockId: 1, date: '2024-06-10', saClose: 121.79, rawClose: 121.79 },
    ]
    const [row] = await rowsFor(pool(900, 4), STOCK, bars)
    expect(row!.quote!.price).toBe(121.79)                       // raw: what it trades at
    expect(row!.quote!.changePercent).toBeCloseTo(0.00746, 4)    // +0.75%, not −89.9%
    expect(row!.quote!.changePercent).toBeGreaterThan(0)
  })

  it('is absent when the stock has no bars, rather than zero', async () => {
    const [row] = await dashboard(fakePool({ stocks: [STOCK], bars: [], outcomes: [] }), TODAY)
    expect(row!.quote).toBeUndefined()
    expect(row!.sparkline).toEqual([])
  })

  it('takes the sparkline from `sa_close`, not from the quote series', async () => {
    const bars = [
      { stockId: 1, date: '2026-09-10', saClose: 90, rawClose: 180 },
      { stockId: 1, date: '2026-09-11', saClose: 92, rawClose: 184.5 },
    ]
    const [row] = await rowsFor(pool(900, 4), STOCK, bars)
    // `METHODOLOGY.md §1` keeps the three series apart; a split makes them differ.
    expect(row!.sparkline).toEqual([90, 92])
    expect(row!.quote!.price).toBe(184.5)
  })
})

describe('the whole dashboard comes back in one call', () => {
  it('returns every active stock, ordered, each with its own numbers', async () => {
    const stocks = [
      { ...STOCK, id: 1, ticker: 'AMD' },
      { ...STOCK, id: 2, ticker: 'NVDA' },
    ]
    const rows = await dashboard(fakePool({
      stocks,
      bars: [
        { stockId: 1, date: '2026-09-11', saClose: 10, rawClose: 10 },
        { stockId: 2, date: '2026-09-11', saClose: 20, rawClose: 20 },
      ],
      outcomes: [
        ...pool(900, 4).map((c) => ({ stockId: 1, ...c.outcome, barIndex: c.barIndex, endDate: c.endDate })),
        ...pool(900, 2).map((c) => ({ stockId: 2, ...c.outcome, barIndex: c.barIndex, endDate: c.endDate })),
      ],
    }), TODAY)

    expect(rows.map((r) => r.ticker)).toEqual(['AMD', 'NVDA'])
    // Different histories, different base rates — a shared or transposed pool would show.
    expect(rows[0]!.signal!.probability!.value)
      .not.toBe(rows[1]!.signal!.probability!.value)
    expect(rows[0]!.quote!.price).toBe(10)
    expect(rows[1]!.quote!.price).toBe(20)
  })

  it('returns an empty list rather than failing when there are no stocks', async () => {
    expect(await dashboard(fakePool({ stocks: [], bars: [], outcomes: [] }), TODAY)).toEqual([])
  })
})

describe('the latest reconciliation travels with the stock (UI-008, ADR-014)', () => {
  const FAILED = { stockId: 1, status: 'FAILED', runAt: '2026-09-08T18:38:35Z' }
  const withRecon = (recon: unknown[], stock = STOCK) => dashboard(fakePool({
    stocks: [stock], bars: BARS, outcomes: outcomeRows(pool(900, 4)), recon,
  }), TODAY)

  it('carries { status, runAt } — and nothing more', async () => {
    const [row] = await withRecon([FAILED])
    expect(row!.reconciliation).toEqual({ status: 'FAILED', runAt: '2026-09-08T18:38:35Z' })
  })

  it('is absent — not null — when the stock has never been reconciled', async () => {
    const [row] = await withRecon([])
    expect('reconciliation' in row!).toBe(false)
  })

  it('does NOT suppress the base rate: status OK still gates analysis (ADR-014)', async () => {
    // GOOGL on production: latest reconciliation FAILED, status OK. The failure has to be
    // confirmed before it is acted on, so it is reported beside the number, not instead of it.
    const [row] = await withRecon([FAILED])
    expect(row!.status).toBe('OK')
    expect(row!.signal!.probability).toBeDefined()
  })

  it('the schemas allow exactly status and runAt, on both routes', () => {
    for (const schema of [STOCKS_SCHEMA.items.properties.reconciliation, STOCK_HEADER_SCHEMA.properties.reconciliation]) {
      expect(schema.additionalProperties).toBe(false)
      expect(Object.keys(schema.properties).sort()).toEqual(['runAt', 'status'])
    }
  })

  it('the header endpoint carries the same summary', async () => {
    const header = await stockHeader({
      query: async (sql: string) => {
        if (sql.includes('reconciliation_runs')) return { rows: [FAILED] }
        if (sql.includes('FROM stocks')) return { rows: [{ ...STOCK, firstBar: '1999-01-22', lastBar: '2026-09-11' }] }
        if (sql.includes('count(*)')) return { rows: [{ barCount: 2 }] }
        return { rows: BARS }
      },
    } as unknown as pg.Pool, 'NVDA')
    expect(header.reconciliation).toEqual({ status: 'FAILED', runAt: '2026-09-08T18:38:35Z' })
  })

  it('"latest" has ONE definition, shared with /api/data-status', () => {
    // If each route spelled the ordering, the badge and the page it links to could name
    // two different runs.
    for (const file of ['packages/api/src/stocks.ts', 'packages/api/src/datastatus.ts']) {
      const source = readFileSync(file, 'utf8')
      expect(source, file).toMatch(/LATEST_RECONCILIATION|latestReconciliations/)
      expect(source, file).not.toContain('DISTINCT ON')
    }
    expect(readFileSync('packages/api/src/reconciliation.ts', 'utf8')).toContain('run_at DESC, id DESC')
  })
})
