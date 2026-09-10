import type pg from 'pg'
import {
  adjustSeries, computeIndicators, findHistoricalLevels,
  LEVELS_LOOKBACK_BARS, LEVELS_MERGE_ATR_MULTIPLE, LEVELS_MIN_TOUCHES, LEVELS_SWING_WINDOW,
  type HistoricalLevel, type RawBar,
} from '@sahamz/core'

/**
 * Historical levels for one ticker, from stored raw bars (HIST-005).
 *
 * Output is observation only — a price, how many times the stock stopped near it, and
 * when. No level is presented as somewhere to act (docs/PRD.md §4.2, ADR-011).
 */

export interface LevelsReport {
  readonly ticker: string
  readonly asOf: string
  readonly currentPrice: number
  readonly atr14: number | null
  readonly levels: readonly HistoricalLevel[]
}

export async function computeLevels(pool: pg.Pool, ticker: string): Promise<LevelsReport | null> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active AND status = 'OK'`, [ticker])
  if (!stock) return null

  const { rows } = await pool.query<RawBar & { volume: string }>(
    `SELECT to_char(date,'YYYY-MM-DD') AS date,
            open::float8, high::float8, low::float8, close::float8, volume::bigint,
            div_cash::float8 AS "divCash", split_factor::float8 AS "splitFactor",
            NULL::float8 AS "providerAdjClose"
       FROM price_bars WHERE stock_id = $1 ORDER BY date`, [stock.id])
  if (rows.length === 0) return null

  const bars = adjustSeries(rows.map((r) => ({ ...r, volume: Number(r.volume) })))
  const indicators = computeIndicators(bars)
  const last = bars[bars.length - 1]!
  return {
    ticker,
    asOf: last.date,
    currentPrice: last.saClose,
    atr14: indicators[indicators.length - 1]!.atr14,
    levels: findHistoricalLevels(bars, indicators),
  }
}

/**
 * Writes one report's levels (`DATA-011`).
 *
 * THE TABLE EXISTED FROM `DATA_MODEL.md` AND NOTHING EVER WROTE TO IT. `HIST-005` built
 * the engine and the CLI printed the result; persistence was in no task's scope, so
 * production held **0 rows** and `/api/stocks/:t/analysis` returned `levels: []` for every
 * stock while `PRD.md §4.2` shipped a "Level historis" section. Found by `API-004`.
 *
 * IDEMPOTENT, VIA THE UNIQUE KEY RATHER THAN AROUND IT. `(stock_id, as_of, price)` is
 * unique, so a re-run of the same day upserts in place and changes nothing; a new `as_of`
 * adds a new day's snapshot beside the old one rather than replacing it. Levels are an
 * observation about a date — `DATA_MODEL.md` gives the table an `as_of` column precisely
 * so yesterday's answer stays readable — so nothing is deleted here.
 *
 * `position` maps to `kind` at THIS boundary and nowhere else. `HIST-005` deliberately
 * emits `below` / `above`, a fact about arithmetic, and the connotation of "support" and
 * "resistance" is applied once, on the way into storage (`ADR-011`, `API.md §4`).
 */
export async function storeLevels(
  pool: pg.Pool, report: LevelsReport,
): Promise<{ ticker: string; asOf: string; written: number }> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1`, [report.ticker])
  if (!stock) throw new Error(`storeLevels: unknown ticker ${report.ticker}`)
  if (report.levels.length === 0) return { ticker: report.ticker, asOf: report.asOf, written: 0 }

  // One statement, seven placeholders per level. Built as a list rather than looped
  // because a per-level `INSERT` would be one round trip per row for no gain.
  const rows = report.levels.map((_level, i) => {
    const b = i * 7
    return `($${b + 1}, $${b + 2}::date, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}::date, $${b + 7}::date)`
  })
  const params = report.levels.flatMap((level) => [
    stock.id, report.asOf, level.price,
    level.position === 'below' ? 'support' : 'resistance',
    level.touchCount, level.firstTouch, level.lastTouch,
  ])

  const { rowCount } = await pool.query(
    `INSERT INTO levels (stock_id, as_of, price, kind, touch_count, first_touch, last_touch)
     VALUES ${rows.join(', ')}
     ON CONFLICT (stock_id, as_of, price) DO UPDATE SET
       kind = EXCLUDED.kind,
       touch_count = EXCLUDED.touch_count,
       first_touch = EXCLUDED.first_touch,
       last_touch = EXCLUDED.last_touch,
       computed_at = now()`,
    params)

  return { ticker: report.ticker, asOf: report.asOf, written: rowCount ?? 0 }
}

export function formatLevels(report: LevelsReport): string {
  const { currentPrice, atr14 } = report
  // The threshold is PROPORTIONAL (ADR-015), so it is reported as the fraction it is
  // rather than as a currency amount — printing "49.99" would describe a rule that is
  // no longer the one being applied.
  const absolute = atr14 === null ? null : LEVELS_MERGE_ATR_MULTIPLE * atr14
  const relative = absolute === null ? null : absolute / currentPrice
  const lines = [
    `${report.ticker} — historical levels as of ${report.asOf}`,
    `  current ${currentPrice.toFixed(2)} · ATR14 ${atr14 === null ? 'n/a' : atr14.toFixed(2)} · ` +
    `merge threshold ${relative === null ? 'n/a' : `${(relative * 100).toFixed(2)}% of price`} ` +
    `(${LEVELS_MERGE_ATR_MULTIPLE}×ATR at the current price, applied proportionally — ADR-015) · ` +
    `lookback ${LEVELS_LOOKBACK_BARS} bars · min ${LEVELS_MIN_TOUCHES} touches · swing window ±${LEVELS_SWING_WINDOW}`,
  ]
  if (report.levels.length === 0) {
    lines.push('  no price cluster reached the minimum touch count — reported as absent, not filled in')
    return lines.join('\n')
  }
  lines.push('     price   position  touches   first touch   last touch   distance')
  for (const level of report.levels) {
    lines.push(
      `  ${level.price.toFixed(2).padStart(8)}   ${level.position.padEnd(8)} ` +
      `${String(level.touchCount).padStart(7)}   ${level.firstTouch}    ${level.lastTouch}   ` +
      `${(level.distancePercent * 100).toFixed(2).padStart(7)}%`)
  }
  return lines.join('\n')
}
