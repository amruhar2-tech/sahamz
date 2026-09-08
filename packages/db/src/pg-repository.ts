import type pg from 'pg'
import type { AdjustedBar, Anomaly, RawBar, SymbolRef } from '@sahamz/core'
import type {
  IngestRepository, IngestionRun, QuarantineEntry, RunCounts, StockRow, UpsertCounts,
} from './repository.js'

/** PostgreSQL IngestRepository (DATA-005). */
export class PgIngestRepository implements IngestRepository {
  constructor(private readonly pool: pg.Pool) {}

  async listActiveStocks(): Promise<StockRow[]> {
    const { rows } = await this.pool.query(
      `SELECT id, ticker, exchange, status,
              to_char(first_bar,'YYYY-MM-DD') AS "firstBar",
              to_char(last_bar,'YYYY-MM-DD')  AS "lastBar"
         FROM stocks WHERE active ORDER BY ticker`,
    )
    return rows as StockRow[]
  }

  async findStock(symbol: SymbolRef): Promise<StockRow | null> {
    const { rows } = await this.pool.query(
      `SELECT id, ticker, exchange, status,
              to_char(first_bar,'YYYY-MM-DD') AS "firstBar",
              to_char(last_bar,'YYYY-MM-DD')  AS "lastBar"
         FROM stocks WHERE ticker = $1 AND exchange = $2`,
      [symbol.ticker, symbol.exchange],
    )
    return (rows[0] as StockRow | undefined) ?? null
  }

  async startRun(provider: string, mode: 'full' | 'daily', datasetVersion: string): Promise<IngestionRun> {
    const { rows } = await this.pool.query(
      `INSERT INTO ingestion_runs (provider, mode, dataset_version) VALUES ($1,$2,$3) RETURNING id`,
      [provider, mode, datasetVersion],
    )
    return { id: (rows[0] as { id: number }).id, datasetVersion }
  }

  async finishRun(runId: number, status: 'COMPLETED' | 'FAILED', c: RunCounts, error?: string): Promise<void> {
    await this.pool.query(
      `UPDATE ingestion_runs
          SET finished_at = now(), status = $2, stocks_processed = $3,
              bars_inserted = $4, bars_updated = $5, rows_quarantined = $6, error = $7
        WHERE id = $1`,
      [runId, status, c.stocksProcessed, c.barsInserted, c.barsUpdated, c.rowsQuarantined, error ?? null],
    )
  }

  async latestBarDate(stockId: number): Promise<string | null> {
    const { rows } = await this.pool.query(
      `SELECT to_char(max(date),'YYYY-MM-DD') AS d FROM price_bars WHERE stock_id = $1`, [stockId],
    )
    return (rows[0] as { d: string | null }).d
  }

  async loadBars(stockId: number): Promise<RawBar[]> {
    // Returns RAW fields only. The derived series is always recomputed — feeding
    // adjusted values back in as raw is the double-adjustment bug.
    const { rows } = await this.pool.query(
      `SELECT to_char(date,'YYYY-MM-DD') AS date,
              open::float8, high::float8, low::float8, close::float8, volume::bigint,
              div_cash::float8 AS "divCash", split_factor::float8 AS "splitFactor",
              NULL::float8 AS "providerAdjClose"
         FROM price_bars WHERE stock_id = $1 ORDER BY date`, [stockId],
    )
    return (rows as Array<RawBar & { volume: string }>).map((r) => ({ ...r, volume: Number(r.volume) }))
  }

  /** One transaction for the whole ticker: an interrupted run leaves no partial history. */
  async upsertBars(stockId: number, bars: readonly AdjustedBar[], runId: number, source: string): Promise<UpsertCounts> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      let inserted = 0, updated = 0
      const CHUNK = 500
      for (let i = 0; i < bars.length; i += CHUNK) {
        const chunk = bars.slice(i, i + CHUNK)
        const COLS = 17
        // runId and source are shared by every row, so they are appended once and
        // referenced by FIXED positions past the per-row block. Computing them from
        // values.length inside the map is wrong -- the array is still growing, so the
        // placeholders point at the NEXT row's columns.
        const runIdPos = chunk.length * COLS + 1
        const sourcePos = runIdPos + 1

        const values: unknown[] = []
        const tuples = chunk.map((b, j) => {
          const o = j * COLS
          values.push(stockId, b.date, b.open, b.high, b.low, b.close, b.volume,
            b.saOpen, b.saHigh, b.saLow, b.saClose, b.saVolume, b.taClose,
            b.divCash, b.splitFactor, b.cumSplitFactor, b.cumTotalFactor)
          return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},` +
                 `$${o + 8},$${o + 9},$${o + 10},$${o + 11},$${o + 12},$${o + 13},` +
                 `$${o + 14},$${o + 15},$${o + 16},$${o + 17},$${runIdPos},$${sourcePos})`
        })
        values.push(runId, source)
        const { rows } = await client.query(
          `INSERT INTO price_bars (
             stock_id, date, open, high, low, close, volume,
             sa_open, sa_high, sa_low, sa_close, sa_volume, ta_close,
             div_cash, split_factor, cum_split_factor, cum_total_factor,
             ingestion_run_id, source)
           VALUES ${tuples.join(',')}
           ON CONFLICT (stock_id, date) DO UPDATE SET
             open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
             close = EXCLUDED.close, volume = EXCLUDED.volume,
             sa_open = EXCLUDED.sa_open, sa_high = EXCLUDED.sa_high, sa_low = EXCLUDED.sa_low,
             sa_close = EXCLUDED.sa_close, sa_volume = EXCLUDED.sa_volume,
             ta_close = EXCLUDED.ta_close, div_cash = EXCLUDED.div_cash,
             split_factor = EXCLUDED.split_factor,
             cum_split_factor = EXCLUDED.cum_split_factor,
             cum_total_factor = EXCLUDED.cum_total_factor,
             ingestion_run_id = EXCLUDED.ingestion_run_id
           -- Unchanged rows are not written at all, so a re-run genuinely touches
           -- nothing. This is what makes the idempotency assertion meaningful.
           WHERE (price_bars.open, price_bars.high, price_bars.low, price_bars.close,
                  price_bars.volume, price_bars.sa_close, price_bars.ta_close,
                  price_bars.cum_split_factor, price_bars.cum_total_factor)
                 IS DISTINCT FROM
                 (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close,
                  EXCLUDED.volume, EXCLUDED.sa_close, EXCLUDED.ta_close,
                  EXCLUDED.cum_split_factor, EXCLUDED.cum_total_factor)
           RETURNING (xmax = 0) AS was_insert`,
          values,
        )
        for (const r of rows as Array<{ was_insert: boolean }>) {
          if (r.was_insert) inserted++; else updated++
        }
      }
      await client.query('COMMIT')
      return { inserted, updated, unchanged: bars.length - inserted - updated }
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async seriesChecksum(stockId: number): Promise<string> {
    const { rows } = await this.pool.query(
      `SELECT md5(string_agg(
                to_char(date,'YYYY-MM-DD') || ':' || open || ',' || high || ',' || low || ','
                || close || ',' || volume || ',' || sa_close || ',' || ta_close || ','
                || cum_split_factor || ',' || cum_total_factor, '|' ORDER BY date)) AS sum
         FROM price_bars WHERE stock_id = $1`, [stockId],
    )
    return (rows[0] as { sum: string | null }).sum ?? 'empty'
  }

  async quarantine(entries: readonly QuarantineEntry[], provider: string): Promise<void> {
    for (const e of entries) {
      await this.pool.query(
        `INSERT INTO data_quarantine (stock_id, date, provider, raw_payload, rule, detail)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [e.stockId,
         /^\d{4}-\d{2}-\d{2}$/.test(e.bar.date) ? e.bar.date : null,
         provider, JSON.stringify(e.bar),
         e.failures.map((f) => f.rule).join(','),
         e.failures.map((f) => f.detail).join('; ')],
      )
    }
  }

  async recordAnomalies(stockId: number, anomalies: readonly Anomaly[]): Promise<void> {
    for (const a of anomalies) {
      // Idempotent: re-running ingestion must not duplicate findings. Severity and
      // detail are refreshed so a recalibrated detector corrects its own past output,
      // while any human acknowledgement on the row is preserved.
      await this.pool.query(
        `INSERT INTO data_quality_events (stock_id, date, severity, rule, detail)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (stock_id, date, rule)
         DO UPDATE SET severity = EXCLUDED.severity, detail = EXCLUDED.detail`,
        [stockId, a.date, a.severity, a.rule, JSON.stringify(a.detail)],
      )
    }
  }

  async hasUnacknowledgedBlocking(stockId: number): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM data_quality_events
        WHERE stock_id = $1 AND severity = 'BLOCKING' AND acknowledged_at IS NULL LIMIT 1`, [stockId],
    )
    return rows.length > 0
  }

  async updateStockCoverage(stockId: number, firstBar: string, lastBar: string, status: string): Promise<void> {
    await this.pool.query(
      `UPDATE stocks SET first_bar = $2, last_bar = $3, status = $4, updated_at = now() WHERE id = $1`,
      [stockId, firstBar, lastBar, status],
    )
  }
}
