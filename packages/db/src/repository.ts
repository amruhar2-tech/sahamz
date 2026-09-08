import type { AdjustedBar, RawBar, SymbolRef } from '@sahamz/core'
import type { Anomaly } from '@sahamz/core'
import type { ValidationFailure } from '@sahamz/core'

/**
 * Storage boundary for ingestion (DATA-005).
 *
 * The pipeline is written against this interface, not against pg. That lets the
 * orchestration — which is where the subtle rules live (atomicity, idempotency, the
 * full-history re-derivation on a new split) — be tested exhaustively without a
 * database, while the SQL is tested separately against a real one.
 */

export interface StockRow {
  readonly id: number
  readonly ticker: string
  readonly exchange: 'US' | 'JK'
  readonly status: string
  readonly firstBar: string | null
  readonly lastBar: string | null
}

export interface IngestionRun {
  readonly id: number
  readonly datasetVersion: string
}

export interface QuarantineEntry {
  readonly stockId: number
  readonly bar: RawBar
  readonly failures: readonly ValidationFailure[]
}

export interface IngestRepository {
  listActiveStocks(): Promise<StockRow[]>
  findStock(symbol: SymbolRef): Promise<StockRow | null>

  startRun(provider: string, mode: 'full' | 'daily', datasetVersion: string): Promise<IngestionRun>
  finishRun(runId: number, status: 'COMPLETED' | 'FAILED', counts: RunCounts, error?: string): Promise<void>

  /** Newest stored bar date for a stock, or null if it has none. */
  latestBarDate(stockId: number): Promise<string | null>

  /** All stored bars ascending. Needed for full-history re-derivation. */
  loadBars(stockId: number): Promise<RawBar[]>

  /**
   * Replaces a stock's bars for the covered date range, atomically.
   * Must be a single transaction: an interrupted run leaves no partial ticker.
   * Returns how many rows were inserted vs updated vs left byte-identical.
   */
  upsertBars(stockId: number, bars: readonly AdjustedBar[], runId: number, source: string): Promise<UpsertCounts>

  /** Stable digest of a stock's stored series, for the idempotency assertion. */
  seriesChecksum(stockId: number): Promise<string>

  quarantine(entries: readonly QuarantineEntry[], provider: string): Promise<void>
  recordAnomalies(stockId: number, anomalies: readonly Anomaly[]): Promise<void>
  hasUnacknowledgedBlocking(stockId: number): Promise<boolean>

  updateStockCoverage(stockId: number, firstBar: string, lastBar: string, status: string): Promise<void>
}

export interface UpsertCounts {
  readonly inserted: number
  readonly updated: number
  readonly unchanged: number
}

export interface RunCounts {
  readonly stocksProcessed: number
  readonly barsInserted: number
  readonly barsUpdated: number
  readonly rowsQuarantined: number
}
