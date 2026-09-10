import type pg from 'pg'
import {
  adjustSeries, computeFeatures, computeIndicators, computeOutcomes, FEATURE_VERSION, HORIZONS,
  type AdjustedBar, type FeatureRow, type RawBar,
} from '@sahamz/core'

/**
 * Computes and stores indicators, forward outcomes and similarity features
 * (IND-003, IND-004, HIST-001).
 *
 * Reads RAW bars and re-derives the adjusted series in memory rather than reading the
 * stored sa_* columns. Same reason as everywhere else: the raw tape is the source of
 * truth, and this way a derivation change reaches the indicators without a re-ingest.
 */

/**
 * Re-exported. The definition moved to `@sahamz/core` (`features.ts`) so the serving
 * layer can name the feature set without depending on the ingestion stack; every
 * existing importer keeps working through this line.
 */
export { FEATURE_VERSION }

export interface ComputeResult {
  readonly ticker: string
  readonly bars: number
  readonly indicatorRows: number
  readonly outcomeRows: number
  readonly featureRows: number
}

export async function runCompute(
  pool: pg.Pool,
  options: { tickers?: readonly string[]; log?: (m: string) => void } = {},
): Promise<ComputeResult[]> {
  const log = options.log ?? (() => {})
  const { rows: stocks } = await pool.query<{ id: number; ticker: string }>(
    `SELECT id, ticker FROM stocks WHERE active AND status = 'OK' ORDER BY ticker`,
  )
  const selected = options.tickers ? stocks.filter((s) => options.tickers!.includes(s.ticker)) : stocks
  const results: ComputeResult[] = []

  for (const stock of selected) {
    const { rows } = await pool.query<RawBar & { volume: string }>(
      `SELECT to_char(date,'YYYY-MM-DD') AS date,
              open::float8, high::float8, low::float8, close::float8, volume::bigint,
              div_cash::float8 AS "divCash", split_factor::float8 AS "splitFactor",
              NULL::float8 AS "providerAdjClose"
         FROM price_bars WHERE stock_id = $1 ORDER BY date`, [stock.id],
    )
    if (rows.length === 0) continue
    const bars: AdjustedBar[] = adjustSeries(rows.map((r) => ({ ...r, volume: Number(r.volume) })))

    const indicators = computeIndicators(bars)
    const outcomes = HORIZONS.flatMap((h) => computeOutcomes(bars, h))
    // The SAME indicator rows that get stored, so the two tables cannot disagree.
    const features = computeFeatures(bars, indicators)

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await writeIndicators(client, stock.id, indicators)
      await writeOutcomes(client, stock.id, outcomes)
      await writeFeatures(client, stock.id, features)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw new Error(`${stock.ticker}: ${(error as Error).message}`, { cause: error })
    } finally {
      client.release()
    }

    log(`  ${stock.ticker.padEnd(6)} ${String(bars.length).padStart(6)} bars  ` +
        `${String(indicators.length).padStart(6)} indicator rows  ${String(outcomes.length).padStart(7)} outcome rows  ` +
        `${String(features.length).padStart(6)} feature rows`)
    results.push({
      ticker: stock.ticker, bars: bars.length, indicatorRows: indicators.length,
      outcomeRows: outcomes.length, featureRows: features.length,
    })
  }
  return results
}

async function writeIndicators(
  client: pg.PoolClient, stockId: number, rows: readonly ReturnType<typeof computeIndicators>[number][],
): Promise<void> {
  const CHUNK = 400
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const values: unknown[] = []
    const tuples = chunk.map((r, j) => {
      const o = j * 21
      values.push(stockId, r.date, FEATURE_VERSION, r.sma20, r.sma50, r.sma200, r.ema20, r.ema50,
        r.rsi14, r.macd, r.macdSignal, r.macdHist, r.atr14, r.hv30,
        r.bbUpper, r.bbMiddle, r.bbLower, r.obv, r.rvol, r.roc21, r.roc63)
      return `(${Array.from({ length: 21 }, (_, k) => `$${o + k + 1}`).join(',')})`
    })
    await client.query(
      `INSERT INTO indicators (stock_id, date, feature_version, sma20, sma50, sma200, ema20, ema50,
         rsi14, macd, macd_signal, macd_hist, atr14, hv30, bb_upper, bb_middle, bb_lower,
         obv, rvol, roc21, roc63)
       VALUES ${tuples.join(',')}
       ON CONFLICT (stock_id, date, feature_version) DO UPDATE SET
         sma20=EXCLUDED.sma20, sma50=EXCLUDED.sma50, sma200=EXCLUDED.sma200,
         ema20=EXCLUDED.ema20, ema50=EXCLUDED.ema50, rsi14=EXCLUDED.rsi14,
         macd=EXCLUDED.macd, macd_signal=EXCLUDED.macd_signal, macd_hist=EXCLUDED.macd_hist,
         atr14=EXCLUDED.atr14, hv30=EXCLUDED.hv30, bb_upper=EXCLUDED.bb_upper,
         bb_middle=EXCLUDED.bb_middle, bb_lower=EXCLUDED.bb_lower, obv=EXCLUDED.obv,
         rvol=EXCLUDED.rvol, roc21=EXCLUDED.roc21, roc63=EXCLUDED.roc63,
         computed_at = now()`,
      values,
    )
  }
  // high252/low252 are stored separately: they come from the intraday range rather than
  // the close, and keeping them in one statement pushed the tuple past readability.
  const CHUNK2 = 400
  for (let i = 0; i < rows.length; i += CHUNK2) {
    const chunk = rows.slice(i, i + CHUNK2)
    const values: unknown[] = []
    const tuples = chunk.map((r, j) => {
      const o = j * 5
      values.push(stockId, r.date, FEATURE_VERSION, r.high252, r.low252)
      return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5})`
    })
    await client.query(
      `INSERT INTO indicators (stock_id, date, feature_version, high252, low252)
       VALUES ${tuples.join(',')}
       ON CONFLICT (stock_id, date, feature_version)
       DO UPDATE SET high252=EXCLUDED.high252, low252=EXCLUDED.low252`,
      values,
    )
  }
}

async function writeOutcomes(
  client: pg.PoolClient, stockId: number, rows: readonly ReturnType<typeof computeOutcomes>[number][],
): Promise<void> {
  const CHUNK = 300
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const values: unknown[] = []
    const tuples = chunk.map((r, j) => {
      const o = j * 17
      values.push(stockId, r.date, r.horizon, r.fwdReturnSa, r.fwdReturnTa, r.maxFwdGain, r.maxFwdDraw,
        r.touchUp5, r.touchUp10, r.touchDn5, r.touchDn10,
        r.endUp0, r.endUp5, r.endUp10, r.endDn5, r.endDn10, r.endDate)
      return `(${Array.from({ length: 17 }, (_, k) => `$${o + k + 1}`).join(',')})`
    })
    await client.query(
      `INSERT INTO outcomes (stock_id, date, horizon, fwd_return_sa, fwd_return_ta,
         max_fwd_gain, max_fwd_draw, touch_up5, touch_up10, touch_dn5, touch_dn10,
         end_up0, end_up5, end_up10, end_dn5, end_dn10, end_date)
       VALUES ${tuples.join(',')}
       ON CONFLICT (stock_id, date, horizon) DO UPDATE SET
         fwd_return_sa=EXCLUDED.fwd_return_sa, fwd_return_ta=EXCLUDED.fwd_return_ta,
         max_fwd_gain=EXCLUDED.max_fwd_gain, max_fwd_draw=EXCLUDED.max_fwd_draw,
         touch_up5=EXCLUDED.touch_up5, touch_up10=EXCLUDED.touch_up10,
         touch_dn5=EXCLUDED.touch_dn5, touch_dn10=EXCLUDED.touch_dn10,
         end_up0=EXCLUDED.end_up0, end_up5=EXCLUDED.end_up5, end_up10=EXCLUDED.end_up10,
         end_dn5=EXCLUDED.end_dn5, end_dn10=EXCLUDED.end_dn10,
         end_date=EXCLUDED.end_date, computed_at=now()`,
      values,
    )
  }
}

/**
 * Stores the ten similarity features (HIST-001).
 *
 * There is deliberately no null handling: `computeFeatures` emits a row only when all
 * ten are computable, so the NOT NULL columns are the schema restating the eligibility
 * rule. The unit-range CHECK is the tripwire for a broken percentile mapping — this
 * writer does not clamp or sanitise on the way in, because a value outside [0,1] means
 * the ranking is wrong and the write must fail rather than round the evidence away.
 */
async function writeFeatures(
  client: pg.PoolClient, stockId: number, rows: readonly FeatureRow[],
): Promise<void> {
  const COLS = 14
  const CHUNK = 400
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK)
    const values: unknown[] = []
    const tuples = chunk.map((r, j) => {
      const o = j * COLS
      values.push(stockId, r.date, FEATURE_VERSION,
        r.fMomentum, r.fTrendMid, r.fTrendLong, r.fTrendStruct, r.fRetShort,
        r.fRetMid, r.fVolume, r.fVolatility, r.fPos52w, r.fBbPos, r.barIndex)
      return `(${Array.from({ length: COLS }, (_, k) => `$${o + k + 1}`).join(',')})`
    })
    await client.query(
      `INSERT INTO features (stock_id, date, feature_version,
         f_momentum, f_trend_mid, f_trend_long, f_trend_struct, f_ret_short,
         f_ret_mid, f_volume, f_volatility, f_pos_52w, f_bb_pos, bar_index)
       VALUES ${tuples.join(',')}
       ON CONFLICT (stock_id, date, feature_version) DO UPDATE SET
         f_momentum=EXCLUDED.f_momentum, f_trend_mid=EXCLUDED.f_trend_mid,
         f_trend_long=EXCLUDED.f_trend_long, f_trend_struct=EXCLUDED.f_trend_struct,
         f_ret_short=EXCLUDED.f_ret_short, f_ret_mid=EXCLUDED.f_ret_mid,
         f_volume=EXCLUDED.f_volume, f_volatility=EXCLUDED.f_volatility,
         f_pos_52w=EXCLUDED.f_pos_52w, f_bb_pos=EXCLUDED.f_bb_pos,
         bar_index=EXCLUDED.bar_index, computed_at=now()`,
      values,
    )
  }
}
