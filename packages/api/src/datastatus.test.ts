import { describe, expect, it } from 'vitest'
import type pg from 'pg'
import { dataStatus, DATA_STATUS_SCHEMA } from './datastatus.js'

/**
 * API-006, `/data-status`: per-ticker coverage, gaps, last ingest, reconciliation, open
 * flags — **reported as stored**. The fixture mirrors production: one ticker `OK` whose
 * latest reconciliation `FAILED`, and unacknowledged `BLOCKING` flags.
 */

const TODAY = '2026-09-11'
const STOCKS = [
  { id: 1, ticker: 'AAPL', status: 'OK' },
  { id: 2, ticker: 'GOOGL', status: 'OK' },
  { id: 4, ticker: 'MSFT', status: 'OK' },
  { id: 3, ticker: 'NEW', status: 'PENDING' },
]
const DAYS = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04']
// Three tickers, because the derived calendar needs a QUORUM of two to call a date a
// trading day: with only two, GOOGL's gap would be one ticker against one, and the
// calendar would rightly refuse to treat 09-02 as expected.
const DATES = [
  { stockId: 1, dates: DAYS },
  { stockId: 2, dates: ['2026-09-01', '2026-09-03', '2026-09-04'] },   // missing 09-02
  { stockId: 4, dates: DAYS },
]
const RECON = [
  { stockId: 1, status: 'PASSED', referenceProvider: 'yahoo', sampleSize: 700, closeDivergences: 0,
    volumeDivergences: 0, maxDivergencePct: null, maxDivergenceDate: null, runAt: '2026-09-08T10:00:00Z' },
  { stockId: 2, status: 'FAILED', referenceProvider: 'yahoo', sampleSize: 700, closeDivergences: 3,
    volumeDivergences: 1, maxDivergencePct: 0.021, maxDivergenceDate: '2014-04-03', runAt: '2026-09-08T10:00:00Z' },
]
const FLAGS = [
  { stockId: 1, severity: 'BLOCKING', rule: 'ohlc_consistency', date: '2001-01-02' },
  { stockId: 1, severity: 'WARNING', rule: 'jump', date: '2020-03-16' },
  { stockId: 1, severity: 'INFO', rule: 'zero_volume', date: '1999-12-31' },
]
const RUN = (id: number, status: string, finishedAt: string | null) => ({
  id, mode: 'full', status, datasetVersion: 'rederive-2026-09-08', startedAt: '2026-09-08T18:00:00Z', finishedAt,
})

const seen: string[] = []
function fakePool(): pg.Pool {
  return {
    query: async (sql: string) => {
      seen.push(sql)
      if (sql.includes('array_agg')) return { rows: DATES }
      if (sql.includes('reconciliation_runs')) return { rows: RECON }
      if (sql.includes('data_quality_events')) return { rows: FLAGS }
      if (sql.includes("status = 'COMPLETED'")) return { rows: [RUN(12, 'COMPLETED', '2026-09-08T18:33:33Z')] }
      if (sql.includes("status <> 'COMPLETED'")) return { rows: [{ n: 2 }] }
      if (sql.includes('ingestion_runs')) return { rows: [RUN(13, 'RUNNING', null)] }
      if (sql.includes('data_quarantine')) return { rows: [{ n: 0 }] }
      return { rows: STOCKS }
    },
  } as unknown as pg.Pool
}

describe('reported as stored, not smoothed', () => {
  it('shows a FAILED reconciliation beside an OK status — both, as they are', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    const googl = s.tickers.find((t) => t.ticker === 'GOOGL')!
    expect(googl.status).toBe('OK')
    expect(googl.reconciliation!.status).toBe('FAILED')
    expect(googl.reconciliation!.maxDivergencePct).toBe(0.021)
  })

  it('lists BLOCKING flags and counts every open flag by severity', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    const aapl = s.tickers.find((t) => t.ticker === 'AAPL')!
    expect(aapl.openFlags).toEqual({ blocking: 1, warning: 1, info: 1 })
    expect(aapl.blocking).toEqual([{ date: '2001-01-02', rule: 'ohlc_consistency' }])
  })

  it('reads only UNACKNOWLEDGED flags', async () => {
    seen.length = 0
    await dataStatus(fakePool(), TODAY)
    expect(seen.find((q) => q.includes('data_quality_events'))).toContain('acknowledged_at IS NULL')
  })

  it('omits absent reconciliation fields rather than nulling them', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    const aapl = s.tickers.find((t) => t.ticker === 'AAPL')!
    expect('maxDivergencePct' in aapl.reconciliation!).toBe(false)
  })
})

describe('coverage and gaps, by the coverage job\'s own function', () => {
  it('finds the missing day against the derived calendar', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    const googl = s.tickers.find((t) => t.ticker === 'GOOGL')!
    expect(googl.missing).toEqual(['2026-09-02'])
    expect(googl.expectedInRange).toBe(4)
    expect(googl.coverageRatio).toBe(0.75)
    expect(s.calendar).toEqual({ tradingDays: 4, first: '2026-09-01', last: '2026-09-04' })
  })

  it('reports a ticker with no bars without inventing coverage', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    const fresh = s.tickers.find((t) => t.ticker === 'NEW')!
    expect(fresh.barCount).toBe(0)
    expect(fresh.missing).toEqual([])
    expect('coverageRatio' in fresh).toBe(false)
    expect('lastBar' in fresh).toBe(false)
    expect('reconciliation' in fresh).toBe(false)
  })

  it('says each ticker is stale against its own newest bar', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    expect(s.tickers.find((t) => t.ticker === 'AAPL')!.stale).toBe(true)
  })
})

describe('ingestion', () => {
  it('names the last COMPLETED run and, separately, the newest run of any status', async () => {
    const s = await dataStatus(fakePool(), TODAY)
    expect(s.ingestion.lastCompleted!.id).toBe(12)
    expect(s.ingestion.lastRun).toEqual({
      id: 13, mode: 'full', status: 'RUNNING', datasetVersion: 'rederive-2026-09-08', startedAt: '2026-09-08T18:00:00Z',
    })
    expect(s.ingestion.unfinishedRuns).toBe(2)
    expect(s.quarantinedRows).toBe(0)
  })
})

describe('the schema', () => {
  it('is closed at every level a ticker row has', () => {
    const row = DATA_STATUS_SCHEMA.properties.tickers.items
    expect(row.additionalProperties).toBe(false)
    expect(row.properties.reconciliation.additionalProperties).toBe(false)
    expect(row.properties.openFlags.additionalProperties).toBe(false)
  })
})
