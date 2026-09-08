import { createHash } from 'node:crypto'
import type { AdjustedBar, Anomaly, RawBar, SymbolRef } from '@sahamz/core'
import type {
  IngestRepository, IngestionRun, QuarantineEntry, RunCounts, StockRow, UpsertCounts,
} from './repository.js'

/**
 * In-memory IngestRepository — a test double, not a fallback.
 *
 * It exists so the ingestion pipeline's rules (atomicity, idempotency, the
 * full-history re-derivation on a new split) can be tested exhaustively without a
 * database. The SQL implementation is verified separately against a real Postgres.
 *
 * It deliberately mirrors the real constraints: same upsert semantics, same
 * unchanged-row detection. A double that is more permissive than production proves
 * nothing.
 */
export class InMemoryIngestRepository implements IngestRepository {
  private readonly stocks: StockRow[]
  private readonly bars = new Map<number, Map<string, AdjustedBar>>()
  readonly quarantined: Array<QuarantineEntry & { provider: string }> = []
  readonly anomalies = new Map<number, Anomaly[]>()
  readonly runs: Array<{ id: number; status: string; counts?: RunCounts; error?: string }> = []
  private blocking = new Set<number>()
  private nextRunId = 1

  constructor(stocks: Array<Partial<StockRow> & { id: number; ticker: string }>) {
    this.stocks = stocks.map((s) => ({
      exchange: 'US', status: 'OK', firstBar: null, lastBar: null, ...s,
    })) as StockRow[]
  }

  listActiveStocks(): Promise<StockRow[]> { return Promise.resolve([...this.stocks]) }

  findStock(symbol: SymbolRef): Promise<StockRow | null> {
    return Promise.resolve(this.stocks.find((s) => s.ticker === symbol.ticker) ?? null)
  }

  startRun(_p: string, _m: 'full' | 'daily', datasetVersion: string): Promise<IngestionRun> {
    const id = this.nextRunId++
    this.runs.push({ id, status: 'RUNNING' })
    return Promise.resolve({ id, datasetVersion })
  }

  finishRun(runId: number, status: 'COMPLETED' | 'FAILED', counts: RunCounts, error?: string): Promise<void> {
    const run = this.runs.find((r) => r.id === runId)
    if (run) Object.assign(run, { status, counts, error })
    return Promise.resolve()
  }

  latestBarDate(stockId: number): Promise<string | null> {
    const dates = [...(this.bars.get(stockId)?.keys() ?? [])].sort()
    return Promise.resolve(dates.at(-1) ?? null)
  }

  loadBars(stockId: number): Promise<RawBar[]> {
    const stored = [...(this.bars.get(stockId)?.values() ?? [])].sort((a, b) => a.date.localeCompare(b.date))
    // Returns RAW fields only. The derived series must be recomputed, never round-tripped
    // back in as if it were raw — that is the double-adjustment bug.
    return Promise.resolve(stored.map((b) => ({
      date: b.date, open: b.open, high: b.high, low: b.low, close: b.close,
      volume: b.volume, divCash: b.divCash, splitFactor: b.splitFactor,
      providerAdjClose: b.providerAdjClose,
    })))
  }

  upsertBars(stockId: number, incoming: readonly AdjustedBar[]): Promise<UpsertCounts> {
    const existing = this.bars.get(stockId) ?? new Map<string, AdjustedBar>()
    let inserted = 0, updated = 0, unchanged = 0
    for (const bar of incoming) {
      const prior = existing.get(bar.date)
      if (prior === undefined) { inserted++ }
      else if (digest(prior) === digest(bar)) { unchanged++; continue }
      else { updated++ }
      existing.set(bar.date, bar)
    }
    this.bars.set(stockId, existing)
    return Promise.resolve({ inserted, updated, unchanged })
  }

  seriesChecksum(stockId: number): Promise<string> {
    const stored = [...(this.bars.get(stockId)?.values() ?? [])].sort((a, b) => a.date.localeCompare(b.date))
    return Promise.resolve(createHash('sha256').update(stored.map(digest).join('|')).digest('hex').slice(0, 16))
  }

  quarantine(entries: readonly QuarantineEntry[], provider: string): Promise<void> {
    for (const e of entries) this.quarantined.push({ ...e, provider })
    return Promise.resolve()
  }

  recordAnomalies(stockId: number, anomalies: readonly Anomaly[]): Promise<void> {
    this.anomalies.set(stockId, [...(this.anomalies.get(stockId) ?? []), ...anomalies])
    return Promise.resolve()
  }

  hasUnacknowledgedBlocking(stockId: number): Promise<boolean> {
    return Promise.resolve(this.blocking.has(stockId))
  }

  updateStockCoverage(stockId: number, firstBar: string, lastBar: string, status: string): Promise<void> {
    const stock = this.stocks.find((s) => s.id === stockId)
    if (stock) Object.assign(stock, { firstBar, lastBar, status })
    return Promise.resolve()
  }

  /** Test helper: how many bars are stored for a stock. */
  barCount(stockId: number): number { return this.bars.get(stockId)?.size ?? 0 }
  storedBar(stockId: number, date: string): AdjustedBar | undefined { return this.bars.get(stockId)?.get(date) }
}

function digest(b: AdjustedBar): string {
  return [b.date, b.open, b.high, b.low, b.close, b.volume,
    b.saOpen, b.saHigh, b.saLow, b.saClose, b.saVolume, b.taClose,
    b.divCash, b.splitFactor, b.cumSplitFactor, b.cumTotalFactor].join(',')
}
