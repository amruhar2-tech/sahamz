import {
  adjustSeries, detectAnomalies, hasBlocking, partitionBars, verifyAdjustment,
  type AdjustedBar, type Anomaly, type RawBar, type SymbolRef,
} from '@sahamz/core'
import type { IngestRepository, RunCounts, StockRow } from '@sahamz/db'
import type { MarketDataProvider } from '@sahamz/providers'

/**
 * Ingestion pipeline (DATA-005). See docs/DATA_INTEGRITY.md §3.
 *
 *   fetch -> validate(row) -> derive(sa, ta) -> verify -> detect anomalies -> upsert
 *
 * Every stage is idempotent. Re-running a completed ingestion must change zero rows,
 * which is asserted by comparing a checksum of the stored series before and after —
 * not assumed.
 */

export type IngestMode = 'full' | 'daily'

export interface IngestOptions {
  readonly mode: IngestMode
  /** YYYY-MM-DD. Injected rather than read from a clock so runs are reproducible. */
  readonly today: string
  readonly tickers?: readonly string[]
  /** Refuse to write if the derivation assertions fail. Default true; never turn off. */
  readonly verifyAdjustments?: boolean
  readonly log?: (message: string) => void
}

export interface TickerResult {
  readonly ticker: string
  readonly status: 'ok' | 'skipped' | 'failed'
  readonly barsFetched: number
  readonly inserted: number
  readonly updated: number
  readonly unchanged: number
  readonly quarantined: number
  readonly anomalies: number
  /** True when a newly-arrived split forced a full-history re-derivation. */
  readonly rederived: boolean
  readonly reason?: string
}

export interface IngestResult {
  readonly runId: number
  readonly datasetVersion: string
  readonly results: readonly TickerResult[]
  readonly counts: RunCounts
}

export async function runIngestion(
  provider: MarketDataProvider,
  repo: IngestRepository,
  options: IngestOptions,
): Promise<IngestResult> {
  const log = options.log ?? (() => {})
  const datasetVersion = `ingest-${options.today}-${options.mode}`
  const run = await repo.startRun(provider.id, options.mode, datasetVersion)

  const all = await repo.listActiveStocks()
  const stocks = options.tickers
    ? all.filter((s) => options.tickers!.includes(s.ticker))
    : all

  const results: TickerResult[] = []
  try {
    for (const stock of stocks) {
      results.push(await ingestOne(provider, repo, stock, run.id, options, log))
    }
    const counts = tally(results)
    await repo.finishRun(run.id, 'COMPLETED', counts)
    return { runId: run.id, datasetVersion, results, counts }
  } catch (error) {
    await repo.finishRun(run.id, 'FAILED', tally(results), (error as Error).message)
    throw error
  }
}

async function ingestOne(
  provider: MarketDataProvider,
  repo: IngestRepository,
  stock: StockRow,
  runId: number,
  options: IngestOptions,
  log: (m: string) => void,
): Promise<TickerResult> {
  const symbol: SymbolRef = { ticker: stock.ticker, exchange: stock.exchange }
  const empty = { barsFetched: 0, inserted: 0, updated: 0, unchanged: 0, quarantined: 0, anomalies: 0, rederived: false }

  const { bars: fetched, rederived } = await fetchForMode(provider, repo, stock, symbol, options)
  if (fetched.length === 0) {
    return { ticker: stock.ticker, status: 'skipped', ...empty, reason: 'provider returned no bars' }
  }

  // 1. Row validation. Failures are quarantined with their raw payload, never repaired.
  const { valid, rejected } = partitionBars(fetched, options.today)
  if (rejected.length > 0) {
    await repo.quarantine(
      rejected.map((r) => ({ stockId: stock.id, bar: r.bar, failures: r.failures })),
      provider.id,
    )
    log(`  ${stock.ticker}: quarantined ${rejected.length} row(s)`)
  }
  if (valid.length === 0) {
    return { ticker: stock.ticker, status: 'failed', ...empty, barsFetched: fetched.length,
      quarantined: rejected.length, reason: 'every fetched row failed validation' }
  }

  // 2. Derive the three series.
  const adjusted = adjustSeries(valid)

  // 3. Verify the derivation BEFORE writing. A failure here is a real bug, not float
  //    noise — measured precision on real histories is ~1e-17 against a 1e-9 tolerance.
  if (options.verifyAdjustments !== false) {
    const violations = verifyAdjustment(adjusted)
    if (violations.length > 0) {
      const first = violations[0]!
      throw new Error(
        `${stock.ticker}: adjustment verification failed (${violations.length} violation(s)); ` +
        `first: ${first.assertion} on ${first.date} — ${first.detail}. ` +
        `Refusing to write. Do not loosen the tolerance; see docs/DATA_INTEGRITY.md §4.3.`,
      )
    }
  }

  // 4. Anomalies. Recorded either way; a BLOCKING one stops this ticker before writing.
  const anomalies: Anomaly[] = detectAnomalies(valid)
  if (anomalies.length > 0) await repo.recordAnomalies(stock.id, anomalies)
  if (hasBlocking(anomalies)) {
    const blocking = anomalies.filter((a) => a.severity === 'BLOCKING')
    return {
      ticker: stock.ticker, status: 'failed', ...empty,
      barsFetched: fetched.length, quarantined: rejected.length, anomalies: anomalies.length, rederived,
      reason: `${blocking.length} blocking anomaly on ${blocking[0]!.date} (${blocking[0]!.rule})`,
    }
  }

  // 5. Write, atomically for this ticker.
  const counts = await repo.upsertBars(stock.id, adjusted, runId, provider.id)
  await repo.updateStockCoverage(
    stock.id, adjusted[0]!.date, adjusted[adjusted.length - 1]!.date, 'OK',
  )

  return {
    ticker: stock.ticker, status: 'ok',
    barsFetched: fetched.length, inserted: counts.inserted, updated: counts.updated,
    unchanged: counts.unchanged, quarantined: rejected.length, anomalies: anomalies.length, rederived,
  }
}

/**
 * Decides what to fetch, and handles the trap documented in DATA_INTEGRITY.md §3.
 *
 * An adjusted series depends on splits that occur AFTER a bar. So when a daily run
 * brings in a new split, every older bar's cumulative factor is now wrong — appending
 * alone would leave `raw` correct while every return statistic silently breaks.
 * The fix is to refetch and re-derive the entire history.
 */
async function fetchForMode(
  provider: MarketDataProvider,
  repo: IngestRepository,
  stock: StockRow,
  symbol: SymbolRef,
  options: IngestOptions,
): Promise<{ bars: RawBar[]; rederived: boolean }> {
  if (options.mode === 'full') {
    return { bars: await provider.getDailyBars(symbol), rederived: false }
  }

  const latest = await repo.latestBarDate(stock.id)
  if (latest === null) {
    // Nothing stored yet: a daily run on an empty ticker is a full backfill.
    return { bars: await provider.getDailyBars(symbol), rederived: false }
  }

  // Overlap by including the last stored bar, so a revised close is picked up.
  const incoming = await provider.getDailyBars(symbol, latest)

  if (incoming.some((b) => b.splitFactor !== 1)) {
    return { bars: await provider.getDailyBars(symbol), rederived: true }
  }

  // No new split: existing cumulative factors remain valid. Merge stored history with
  // the new tail and derive over the whole series, which keeps one code path.
  const stored = await repo.loadBars(stock.id)
  return { bars: mergeByDate(stored, incoming), rederived: false }
}

/** Union by date, ascending. Incoming wins on collision — providers revise closes. */
export function mergeByDate(existing: readonly RawBar[], incoming: readonly RawBar[]): RawBar[] {
  const map = new Map<string, RawBar>()
  for (const b of existing) map.set(b.date, b)
  for (const b of incoming) map.set(b.date, b)
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function tally(results: readonly TickerResult[]): RunCounts {
  return {
    stocksProcessed: results.filter((r) => r.status === 'ok').length,
    barsInserted: results.reduce((n, r) => n + r.inserted, 0),
    barsUpdated: results.reduce((n, r) => n + r.updated, 0),
    rowsQuarantined: results.reduce((n, r) => n + r.quarantined, 0),
  }
}

/**
 * Re-derives the stored series from the RAW bars already in the database, without
 * touching the provider.
 *
 * The raw tape is the source of truth; sa_*, ta_close and the cumulative factors are all
 * derived from it. So any change to the derivation — a bug fix, a precision widening —
 * can be applied to existing data directly. That matters practically: a provider's rate
 * limit should never stand between a derivation fix and correct stored data.
 *
 * It cannot substitute for a refetch when a NEW corporate action arrives; that genuinely
 * requires new information. See fetchForMode.
 */
export async function rederiveStored(
  repo: IngestRepository,
  runId: number,
  source: string,
  options: { tickers?: readonly string[]; log?: (m: string) => void } = {},
): Promise<TickerResult[]> {
  const log = options.log ?? (() => {})
  const all = await repo.listActiveStocks()
  const stocks = options.tickers ? all.filter((s) => options.tickers!.includes(s.ticker)) : all
  const results: TickerResult[] = []

  for (const stock of stocks) {
    const raw = await repo.loadBars(stock.id)
    if (raw.length === 0) {
      results.push({ ticker: stock.ticker, status: 'skipped', barsFetched: 0, inserted: 0,
        updated: 0, unchanged: 0, quarantined: 0, anomalies: 0, rederived: false,
        reason: 'no stored bars' })
      continue
    }
    const adjusted = adjustSeries(raw)
    const violations = verifyAdjustment(adjusted)
    if (violations.length > 0) {
      const first = violations[0]!
      throw new Error(
        `${stock.ticker}: re-derivation failed verification — ${first.assertion} on ${first.date}: ${first.detail}`,
      )
    }
    const counts = await repo.upsertBars(stock.id, adjusted, runId, source)
    log(`  ${stock.ticker}: ${counts.updated} updated, ${counts.unchanged} unchanged`)
    results.push({ ticker: stock.ticker, status: 'ok', barsFetched: raw.length,
      inserted: counts.inserted, updated: counts.updated, unchanged: counts.unchanged,
      quarantined: 0, anomalies: 0, rederived: true })
  }
  return results
}

export type { AdjustedBar }
