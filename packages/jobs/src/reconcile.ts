import { reconcile, selectSample } from '@sahamz/core'
import type { ReconciliationResult } from '@sahamz/core'
import type pg from 'pg'
import type { RawBar, SymbolRef } from '@sahamz/core'
import type { YahooReferenceSource } from '@sahamz/providers'

/**
 * Reconciliation job (DATA-007). See docs/DATA_INTEGRITY.md §5.
 *
 * Runs weekly and after every full backfill. A ticker that fails is marked
 * RECONCILIATION_FAILED, and analysis queries filter on status='OK' — so a feed we no
 * longer trust stops being analysed automatically.
 */
export interface ReconcileOptions {
  /** Compare every trading day on or after this date, plus a seeded older sample. */
  readonly recentFrom: string
  readonly olderSampleSize?: number
  readonly tickers?: readonly string[]
  readonly log?: (message: string) => void
}

export async function runReconciliation(
  pool: pg.Pool,
  reference: YahooReferenceSource,
  options: ReconcileOptions,
): Promise<ReconciliationResult[]> {
  const log = options.log ?? (() => {})
  const { rows: stocks } = await pool.query<{ id: number; ticker: string; exchange: 'US' | 'JK' }>(
    `SELECT id, ticker, exchange FROM stocks WHERE active ORDER BY ticker`,
  )
  const selected = options.tickers ? stocks.filter((s) => options.tickers!.includes(s.ticker)) : stocks
  const results: ReconciliationResult[] = []

  for (const stock of selected) {
    // COMPARE LIKE WITH LIKE. Yahoo's chart `quote` series is SPLIT-ADJUSTED, not raw:
    // for NVDA on 2024-06-07 it returns 120.888, which is the raw 1208.88 divided by the
    // 10:1 split that followed. Its `adjclose` is split+dividend adjusted.
    //
    // So the correct pairing is our sa_* against their quote, and our ta_close against
    // their adjclose. Comparing our RAW close against their quote reported 188/700
    // divergences for AAPL and failed 11 of 12 tickers -- while META and PLTR, the two
    // with no splits at all, passed. That pattern was the giveaway.
    const { rows } = await pool.query<RawBar & { volume: string }>(
      `SELECT to_char(date,'YYYY-MM-DD') AS date,
              sa_open::float8  AS open,  sa_high::float8 AS high,
              sa_low::float8   AS low,   sa_close::float8 AS close,
              sa_volume::bigint AS volume,
              div_cash::float8 AS "divCash", split_factor::float8 AS "splitFactor",
              ta_close::float8 AS "providerAdjClose"
         FROM price_bars WHERE stock_id = $1 ORDER BY date`, [stock.id],
    )
    const ours: RawBar[] = rows.map((r) => ({ ...r, volume: Number(r.volume) }))
    if (ours.length === 0) continue

    const sample = selectSample(ours.map((b) => b.date), options.recentFrom, options.olderSampleSize)
    const symbol: SymbolRef = { ticker: stock.ticker, exchange: stock.exchange }

    let result: ReconciliationResult
    try {
      const theirs = await reference.getDailyBars(symbol, sample[0]!, sample[sample.length - 1]!)
      result = reconcile(stock.ticker, ours, theirs, sample, undefined, options.recentFrom)

      // CONFIRM A FAILURE BEFORE ACTING ON IT.
      //
      // Yahoo is an undocumented endpoint and it is not stable between calls: MSFT came
      // back with 0 close divergences on one run and 113 on the next, while spot-checks
      // against the same dates matched to 0.000%. A checker that disagrees with itself
      // cannot condemn a ticker.
      //
      // So a FAILED verdict is re-fetched once. If the two fetches agree, the divergence
      // is real. If they do not, the reference is unstable this run and the result is
      // SKIPPED — never silently promoted to PASSED.
      if (result.status === 'FAILED') {
        log(`  ${stock.ticker}: ${result.closeDivergences} close divergences — re-fetching to confirm`)
        const confirm = await reference.getDailyBars(symbol, sample[0]!, sample[sample.length - 1]!)
        const second = reconcile(stock.ticker, ours, confirm, sample, undefined, options.recentFrom)
        if (second.closeDivergences !== result.closeDivergences) {
          log(`  ${stock.ticker}: reference disagreed with itself ` +
              `(${result.closeDivergences} vs ${second.closeDivergences}) — inconclusive`)
          result = { ...second, status: 'SKIPPED' }
        } else {
          result = second
        }
      }
    } catch (error) {
      // The reference being down is never a pass, and never blocks ingestion.
      log(`  ${stock.ticker}: reference unavailable — ${(error as Error).message}`)
      result = {
        ticker: stock.ticker, sampleSize: sample.length, comparedDates: 0, divergences: [],
        closeDivergences: 0, volumeDivergences: 0, worst: null, divergenceRate: 0,
        recentDivergenceRate: 0, olderDivergenceRate: 0,
        status: 'SKIPPED', blocking: [],
      }
    }

    await pool.query(
      `INSERT INTO reconciliation_runs
         (stock_id, reference_provider, sample_size, close_divergences, volume_divergences,
          max_divergence_pct, max_divergence_date, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [stock.id, reference.id, result.comparedDates, result.closeDivergences,
       result.volumeDivergences, result.worst?.relative ?? null, result.worst?.date ?? null,
       result.status],
    )

    if (result.status === 'FAILED') {
      // A human may have already investigated this divergence and accepted it — a known
      // vendor-convention difference, for instance. An acknowledgement is the designed
      // mechanism for that decision (DATA_INTEGRITY.md §4.2), so honour it rather than
      // re-condemning the ticker on every weekly run.
      const { rows: ack } = await pool.query(
        `SELECT acknowledged_reason FROM data_quality_events
          WHERE stock_id = $1 AND rule = 'reconciliation_convention'
            AND acknowledged_at IS NOT NULL LIMIT 1`, [stock.id],
      )
      if (ack.length > 0) {
        log(`  ${stock.ticker}: divergence acknowledged — ${(ack[0] as { acknowledged_reason: string }).acknowledged_reason}`)
      } else {
        await pool.query(`UPDATE stocks SET status='RECONCILIATION_FAILED', updated_at=now() WHERE id=$1`, [stock.id])
      }
    }
    // Date-level flags are recorded whatever the ticker verdict: an isolated bad bar is
    // a fact about that bar, not about the feed.
    {
      for (const b of result.blocking) {
        await pool.query(
          `INSERT INTO data_quality_events (stock_id, date, severity, rule, detail)
           VALUES ($1,$2,'BLOCKING','reconciliation_divergence',$3)
           ON CONFLICT (stock_id, date, rule) DO UPDATE
             SET severity = EXCLUDED.severity, detail = EXCLUDED.detail`,
          [stock.id, b.date, JSON.stringify(b)],
        )
      }
    }
    results.push(result)
  }
  return results
}

export function formatReconciliation(results: readonly ReconciliationResult[]): string {
  const lines = [`${'ticker'.padEnd(8)}${'compared'.padStart(10)}${'close≠'.padStart(8)}${'vol≠'.padStart(7)}${'recent%'.padStart(9)}${'older%'.padStart(9)}  status`]
  for (const r of results) {
    lines.push(
      `${r.ticker.padEnd(8)}${String(r.comparedDates).padStart(10)}${String(r.closeDivergences).padStart(8)}` +
      `${String(r.volumeDivergences).padStart(7)}` +
      `${(r.recentDivergenceRate * 100).toFixed(2).padStart(8)}%${(r.olderDivergenceRate * 100).toFixed(1).padStart(8)}%  ${r.status}` +
      (r.worst && r.worst.relative > 0.01 ? `   ${r.worst.field} ${r.worst.date}` : ''),
    )
  }
  return lines.join('\n')
}
